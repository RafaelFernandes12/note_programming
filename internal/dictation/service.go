// Package dictation é o ditado (fala para texto), no estilo do Wispr Flow:
// grava o microfone pelo PipeWire, transcreve no próprio computador com o
// Whisper (faster-whisper, num processo Python que fica com o modelo
// carregado) e, se ligado, passa o texto pelo Claude Haiku (CLI `claude`, com
// o login que o usuário já tem) para tirar os "ééé", "hum", repetições e
// autocorreções, sem mudar o que a pessoa quis dizer.
//
// Eventos: "dictation:state" {state: recording|transcribing|cleaning|idle}.
package dictation

import (
	"bufio"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"notes_lab/internal/bus"
)

//go:embed worker.py
var workerPy []byte

//go:embed limpar.txt
var cleanPrompt string

// Modelos do Whisper aceitos (os maiores erram menos e demoram mais).
var Models = []string{"tiny", "base", "small", "medium", "large-v3-turbo", "large-v3"}

// maxRecording para a gravação esquecida ligada.
const maxRecording = 15 * time.Minute

type Config struct {
	Model      string `json:"model"`      // modelo do Whisper
	Clean      bool   `json:"clean"`      // limpar com o Claude
	Language   string `json:"language"`   // "pt", "en"… ou "" para detectar
	CleanModel string `json:"cleanModel"` // "sonnet" (padrão, mais fiel) ou "haiku" (mais rápido)
}

// CleanModels são os modelos do Claude aceitos para a limpeza.
var CleanModels = []string{"haiku", "sonnet"}

func defaultConfig() Config {
	return Config{Model: "small", Clean: true, Language: "pt", CleanModel: "sonnet"}
}

// Status diz se o ditado pode ser usado e com o quê.
type Status struct {
	Ready       bool     `json:"ready"`
	Problem     string   `json:"problem,omitempty"` // por que não dá para usar
	Recorder    string   `json:"recorder,omitempty"`
	Python      string   `json:"python,omitempty"`
	Claude      bool     `json:"claude"` // dá para limpar com o Claude
	Recording   bool     `json:"recording"`
	Device      string   `json:"device,omitempty"` // cpu ou cuda, depois de carregar o modelo
	Config      Config   `json:"config"`
	Models      []string `json:"models"`
	CleanModels []string `json:"cleanModels"`
}

// Context ajuda a limpeza a acertar termos: nota aberta, o trecho perto do
// cursor e onde o texto vai entrar.
type Context struct {
	Note   string `json:"note"`
	Folder string `json:"folder"`
	Text   string `json:"text"`
	// Target: "nota" (bloco de texto, aceita Markdown), "linha" (campo de uma
	// linha, como o título) ou "chat" (mensagem para o Claude).
	Target string `json:"target"`
}

type Result struct {
	Raw     string  `json:"raw"`     // o que o Whisper ouviu
	Text    string  `json:"text"`    // o que vai para a nota
	Cleaned bool    `json:"cleaned"` // passou pelo Claude
	Seconds float64 `json:"seconds"` // duração da gravação
	Warning string  `json:"warning,omitempty"`
}

type Service struct {
	bus       *bus.Bus
	dir       string
	claudeBin func() (string, error)

	mu       sync.Mutex
	cfg      Config
	rec      *exec.Cmd
	recFile  string
	recStart time.Time
	recTimer *time.Timer

	wmu    sync.Mutex // um pedido por vez ao processo do Whisper
	worker *exec.Cmd
	win    io.WriteCloser
	wout   *bufio.Reader
	wlog   *tailBuffer
	device string
}

func NewService(b *bus.Bus, root string, claudeBin func() (string, error)) *Service {
	s := &Service{bus: b, dir: filepath.Join(root, "dictation"), claudeBin: claudeBin, cfg: defaultConfig()}
	if data, err := os.ReadFile(s.configFile()); err == nil {
		_ = json.Unmarshal(data, &s.cfg)
	}
	if !validModel(s.cfg.Model) {
		s.cfg.Model = defaultConfig().Model
	}
	if s.cfg.CleanModel != "haiku" {
		s.cfg.CleanModel = "sonnet"
	}
	return s
}

func (s *Service) configFile() string { return filepath.Join(s.dir, "config.json") }

func validModel(m string) bool {
	for _, x := range Models {
		if x == m {
			return true
		}
	}
	return false
}

// ---------------------------------------------------------------- estado e opções

func (s *Service) Status() Status {
	s.mu.Lock()
	st := Status{Config: s.cfg, Recording: s.rec != nil, Models: Models, CleanModels: CleanModels}
	s.mu.Unlock()
	st.Device = s.device
	rec, _ := recorderCmd("x.wav")
	if rec != nil {
		st.Recorder = filepath.Base(rec.Path)
	}
	py, perr := pythonPath()
	st.Python = py
	if _, err := s.claudeBin(); err == nil {
		st.Claude = true
	}
	switch {
	case rec == nil:
		st.Problem = "Nenhum programa de gravação encontrado (pw-record, parecord ou arecord)."
	case perr != nil:
		st.Problem = perr.Error()
	default:
		st.Ready = true
	}
	return st
}

// SetOptions muda o modelo do Whisper, a limpeza (e com qual Claude) e o idioma.
func (s *Service) SetOptions(model string, clean bool, language string, cleanModel string) error {
	if !validModel(model) {
		return fmt.Errorf("modelo desconhecido: %s", model)
	}
	if cleanModel != "haiku" && cleanModel != "sonnet" {
		return fmt.Errorf("modelo de limpeza desconhecido: %s", cleanModel)
	}
	s.mu.Lock()
	s.cfg = Config{Model: model, Clean: clean, Language: strings.TrimSpace(language), CleanModel: cleanModel}
	cfg := s.cfg
	s.mu.Unlock()
	if err := os.MkdirAll(s.dir, 0o755); err != nil {
		return err
	}
	data, _ := json.MarshalIndent(cfg, "", "  ")
	return os.WriteFile(s.configFile(), data, 0o644)
}

func (s *Service) emit(state string) {
	s.bus.Emit("dictation:state", map[string]string{"state": state})
}

// ---------------------------------------------------------------- gravação

// recorderCmd monta o comando que grava o microfone em WAV 16 kHz mono.
func recorderCmd(file string) (*exec.Cmd, error) {
	if p, err := exec.LookPath("pw-record"); err == nil {
		return exec.Command(p, "--rate", "16000", "--channels", "1", "--format", "s16", file), nil
	}
	if p, err := exec.LookPath("parecord"); err == nil {
		return exec.Command(p, "--rate=16000", "--channels=1", "--format=s16le", "--file-format=wav", file), nil
	}
	if p, err := exec.LookPath("arecord"); err == nil {
		return exec.Command(p, "-q", "-f", "S16_LE", "-r", "16000", "-c", "1", "-t", "wav", file), nil
	}
	return nil, errors.New("nenhum programa de gravação encontrado (pw-record, parecord ou arecord)")
}

// RecorderOverride troca o comando de gravação (testes: um arquivo pronto no lugar do microfone).
var RecorderOverride func(file string) *exec.Cmd

// Start começa a gravar. O modelo do Whisper carrega enquanto a pessoa fala.
func (s *Service) Start() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.rec != nil {
		return errors.New("o ditado já está gravando")
	}
	if _, err := pythonPath(); err != nil {
		return err
	}
	if err := os.MkdirAll(s.dir, 0o700); err != nil {
		return err
	}
	file := filepath.Join(s.dir, fmt.Sprintf("gravacao-%d.wav", time.Now().UnixNano()))
	var cmd *exec.Cmd
	if fake := os.Getenv("NOTES_LAB_DICTATION_FAKE"); fake != "" {
		// testes do app: um WAV pronto faz o papel do microfone
		cmd = exec.Command("sh", "-c", `cp "$0" "$1" && exec sleep 600`, fake, file)
	} else if RecorderOverride != nil {
		cmd = RecorderOverride(file)
	} else {
		c, err := recorderCmd(file)
		if err != nil {
			return err
		}
		cmd = c
	}
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("não foi possível gravar: %w", err)
	}
	s.rec, s.recFile, s.recStart = cmd, file, time.Now()
	s.recTimer = time.AfterFunc(maxRecording, func() { s.Cancel() })
	s.emit("recording")
	model := s.cfg.Model
	go func() {
		if _, err := s.request(map[string]any{"op": "load", "model": model}, 5*time.Minute); err != nil {
			log.Printf("ditado: carregar o modelo: %v", err)
		}
	}()
	return nil
}

// stopRecorder para a gravação (SIGINT fecha o WAV direitinho) e devolve o arquivo.
func (s *Service) stopRecorder() (string, time.Duration, error) {
	s.mu.Lock()
	cmd, file, start := s.rec, s.recFile, s.recStart
	s.rec, s.recFile = nil, ""
	if s.recTimer != nil {
		s.recTimer.Stop()
	}
	s.mu.Unlock()
	if cmd == nil {
		return "", 0, errors.New("o ditado não está gravando")
	}
	_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGINT)
	done := make(chan struct{})
	go func() { _ = cmd.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
		<-done
	}
	return file, time.Since(start), nil
}

// Cancel descarta a gravação.
func (s *Service) Cancel() {
	if file, _, err := s.stopRecorder(); err == nil {
		_ = os.Remove(file)
	}
	s.emit("idle")
}

// Stop termina a gravação, transcreve e (se ligado) limpa com o Claude.
func (s *Service) Stop(ctx Context) (Result, error) {
	file, dur, err := s.stopRecorder()
	if err != nil {
		return Result{}, err
	}
	defer os.Remove(file)
	defer s.emit("idle")
	s.mu.Lock()
	cfg := s.cfg
	s.mu.Unlock()
	res := Result{Seconds: dur.Seconds()}

	s.emit("transcribing")
	out, err := s.request(map[string]any{"op": "transcribe", "wav": file, "model": cfg.Model, "language": cfg.Language, "prompt": whisperPrompt(ctx)}, 5*time.Minute)
	if err != nil {
		return res, err
	}
	var tr struct {
		Text string `json:"text"`
	}
	_ = json.Unmarshal(out, &tr)
	res.Raw = strings.TrimSpace(tr.Text)
	res.Text = res.Raw
	if res.Raw == "" {
		res.Warning = "Não ouvi nada. Confira o microfone e fale um pouco mais perto."
		return res, nil
	}
	if !cfg.Clean {
		return res, nil
	}
	s.emit("cleaning")
	cleaned, err := s.clean(ctx, res.Raw, cfg.CleanModel)
	if err != nil {
		res.Warning = "O texto foi inserido como foi ouvido: " + err.Error()
		return res, nil
	}
	res.Text, res.Cleaned = cleaned, true
	return res, nil
}

// ---------------------------------------------------------------- Whisper

// whisperPrompt dá ao Whisper o vocabulário do momento (título da nota e o fim
// do texto antes do cursor), o que ajuda com siglas, nomes e termos técnicos.
func whisperPrompt(c Context) string {
	t := strings.TrimSpace(c.Text)
	if r := []rune(t); len(r) > 300 {
		t = string(r[len(r)-300:])
	}
	return strings.TrimSpace(strings.TrimSpace(c.Note+".") + " " + t)
}

// cudaLibs acha as bibliotecas CUDA instaladas pelo pip no mesmo ambiente do
// Python (nvidia-cublas-cu12, nvidia-cudnn-cu12): o ctranslate2 só as encontra
// pelo LD_LIBRARY_PATH.
func cudaLibs(python string) []string {
	venv := filepath.Dir(filepath.Dir(python))
	dirs, _ := filepath.Glob(filepath.Join(venv, "lib", "python3*", "site-packages", "nvidia", "*", "lib"))
	return dirs
}

// pythonPath acha um Python com o faster-whisper.
func pythonPath() (string, error) {
	if p := os.Getenv("NOTES_LAB_WHISPER_PYTHON"); p != "" {
		return p, nil
	}
	home, _ := os.UserHomeDir()
	for _, p := range []string{
		filepath.Join(home, ".local", "share", "whisper-venv", "bin", "python"),
		filepath.Join(home, ".local", "share", "notes_lab", "whisper-venv", "bin", "python"),
	} {
		if st, err := os.Stat(p); err == nil && !st.IsDir() {
			return p, nil
		}
	}
	if p, err := exec.LookPath("python3"); err == nil {
		if exec.Command(p, "-c", "import faster_whisper").Run() == nil {
			return p, nil
		}
	}
	return "", errors.New("O ditado precisa do faster-whisper. Instale com: python3 -m venv ~/.local/share/whisper-venv && ~/.local/share/whisper-venv/bin/pip install faster-whisper")
}

// request manda um pedido ao processo do Whisper (sobe o processo se preciso).
func (s *Service) request(req map[string]any, timeout time.Duration) (json.RawMessage, error) {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	if s.worker == nil {
		if err := s.startWorker(); err != nil {
			return nil, err
		}
	}
	line, _ := json.Marshal(req)
	if _, err := s.win.Write(append(line, '\n')); err != nil {
		s.killWorker()
		return nil, fmt.Errorf("o processo do Whisper parou: %w", err)
	}
	type reply struct {
		data []byte
		err  error
	}
	ch := make(chan reply, 1)
	go func() {
		b, err := s.wout.ReadBytes('\n')
		ch <- reply{b, err}
	}()
	select {
	case r := <-ch:
		if r.err != nil {
			msg := strings.TrimSpace(s.wlog.String())
			s.killWorker()
			if msg != "" {
				return nil, fmt.Errorf("o Whisper parou: %s", lastLine(msg))
			}
			return nil, fmt.Errorf("o Whisper parou: %w", r.err)
		}
		var out struct {
			Error  string `json:"error"`
			Device string `json:"device"`
		}
		_ = json.Unmarshal(r.data, &out)
		if out.Error != "" {
			return nil, errors.New(out.Error)
		}
		if out.Device != "" {
			s.device = out.Device
		}
		return r.data, nil
	case <-time.After(timeout):
		s.killWorker()
		return nil, errors.New("o Whisper demorou demais e foi parado")
	}
}

func (s *Service) startWorker() error {
	py, err := pythonPath()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(s.dir, 0o700); err != nil {
		return err
	}
	script := filepath.Join(s.dir, "worker.py")
	if err := os.WriteFile(script, workerPy, 0o644); err != nil {
		return err
	}
	cmd := exec.Command(py, "-u", script)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if libs := cudaLibs(py); len(libs) > 0 {
		ld := strings.Join(libs, ":")
		if old := os.Getenv("LD_LIBRARY_PATH"); old != "" {
			ld += ":" + old
		}
		cmd.Env = append(os.Environ(), "LD_LIBRARY_PATH="+ld)
	}
	in, err := cmd.StdinPipe()
	if err != nil {
		return err
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	s.wlog = &tailBuffer{max: 4000}
	cmd.Stderr = s.wlog
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("não foi possível iniciar o Whisper: %w", err)
	}
	s.worker, s.win, s.wout = cmd, in, bufio.NewReaderSize(out, 1<<20)
	return nil
}

func (s *Service) killWorker() {
	if s.worker != nil && s.worker.Process != nil {
		_ = syscall.Kill(-s.worker.Process.Pid, syscall.SIGKILL)
		_ = s.worker.Wait()
	}
	s.worker, s.win, s.wout = nil, nil, nil
}

// Shutdown descarta a gravação e encerra o processo do Whisper.
func (s *Service) Shutdown() {
	if file, _, err := s.stopRecorder(); err == nil {
		_ = os.Remove(file)
	}
	s.wmu.Lock()
	defer s.wmu.Unlock()
	if s.win != nil {
		_ = s.win.Close()
	}
	s.killWorker()
}

// ---------------------------------------------------------------- Claude

// clean pede ao Claude Haiku o texto que a pessoa quis dizer.
func (s *Service) clean(c Context, raw string, model string) (string, error) {
	bin, err := s.claudeBin()
	if err != nil {
		return "", errors.New("Claude Code não encontrado")
	}
	empty := filepath.Join(s.dir, "vazio") // sem CLAUDE.md nem arquivos do cofre por perto
	if err := os.MkdirAll(empty, 0o700); err != nil {
		return "", err
	}
	target := c.Target
	if target == "" {
		target = "nota"
	}
	ctxText := []string{"Destino: " + target + "."}
	if c.Note != "" {
		ctxText = append(ctxText, "Nota: "+c.Note+".")
	}
	if c.Folder != "" {
		ctxText = append(ctxText, "Pasta: "+c.Folder+".")
	}
	if t := strings.TrimSpace(c.Text); t != "" {
		if len(t) > 600 {
			t = t[len(t)-600:]
		}
		ctxText = append(ctxText, "Texto perto do cursor: "+t)
	}
	input := fmt.Sprintf("<contexto>%s</contexto>\nTranscrição: %q\n", strings.Join(ctxText, " "), raw)

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	// esforço médio: o Haiku pensa um pouco antes (notação, siglas, formatação) e continua rápido
	cmd := exec.CommandContext(ctx, bin, "-p", "--model", model, "--effort", "medium", "--output-format", "text",
		"--system-prompt", cleanPrompt, "--tools", "", "--strict-mcp-config", "--no-session-persistence")
	cmd.Dir = empty
	cmd.Stdin = strings.NewReader(input)
	var stderr strings.Builder
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if ctx.Err() != nil {
		return "", errors.New("o Claude demorou demais")
	}
	if err != nil {
		return "", fmt.Errorf("o Claude falhou (%s)", lastLine(stderr.String()))
	}
	text := strings.TrimSpace(string(out))
	text = strings.Trim(text, "\"“”")
	if text == "" {
		return "", errors.New("o Claude não devolveu texto")
	}
	// se vier muito maior que a fala, o Claude respondeu em vez de limpar
	// (a formatação em Markdown aumenta um pouco o texto)
	if len(text) > 2*len(raw)+300 {
		return "", errors.New("a resposta do Claude não parecia a sua fala")
	}
	// e se vier muito menor, ele cortou parte do que foi dito (tirar muletas
	// encurta, mas não pela metade)
	if len(raw) > 150 && float64(len(text)) < 0.55*float64(len(raw)) {
		return "", errors.New("o Claude cortou parte do que você disse")
	}
	return text, nil
}

// ---------------------------------------------------------------- utilidades

// tailBuffer guarda o fim da saída de erro do processo do Whisper.
type tailBuffer struct {
	mu  sync.Mutex
	b   []byte
	max int
}

func (t *tailBuffer) Write(p []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.b = append(t.b, p...)
	if len(t.b) > t.max {
		t.b = t.b[len(t.b)-t.max:]
	}
	return len(p), nil
}

func (t *tailBuffer) String() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return string(t.b)
}

func lastLine(s string) string {
	lines := strings.Split(strings.TrimSpace(s), "\n")
	for i := len(lines) - 1; i >= 0; i-- {
		if l := strings.TrimSpace(lines[i]); l != "" && !strings.HasPrefix(l, "Warning") {
			return l
		}
	}
	return strings.TrimSpace(s)
}
