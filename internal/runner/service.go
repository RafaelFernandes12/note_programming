package runner

import (
	"bufio"
	"fmt"
	"io"
	"path"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"notes_lab/internal/bus"
	"notes_lab/internal/env"
	"notes_lab/internal/vault"
)

// Service executa blocos de código e é exposto ao frontend (Wails).
//
// O código roda no ambiente da nota, com o diretório atual na pasta da nota
// (como o Jupyter faz com o notebook). Depois de cada execução, os arquivos
// do ambiente criados/alterados durante ela são registrados na nota.
//
// Eventos emitidos:
//   - "run:chunk" {runId, blockId, noteId, chunks}: saída parcial
//   - "run:done"  {runId, blockId, noteId, output}: resultado final
type Service struct {
	envs  *env.Manager
	vault *vault.Vault
	bus   *bus.Bus

	mu      sync.Mutex
	runs    map[string]*run
	kernels map[string]*pyKernel // id da nota -> kernel
}

type run struct {
	id        string
	env       string
	mu        sync.Mutex
	cancelled bool
	cancel    func() // definido quando a execução começa de fato
}

func NewService(envs *env.Manager, v *vault.Vault, b *bus.Bus) *Service {
	return &Service{envs: envs, vault: v, bus: b, runs: map[string]*run{}, kernels: map[string]*pyKernel{}}
}

func (s *Service) Languages() []Language { return languages }

// LanguageIDs lista as linguagens executáveis (o vault usa para reconhecer blocos).
func LanguageIDs() []string {
	out := make([]string, len(languages))
	for i, l := range languages {
		out[i] = l.ID
	}
	return out
}

type RunRequest struct {
	NoteID   string `json:"noteId"`
	BlockID  string `json:"blockId"`
	Language string `json:"language"`
	Code     string `json:"code"`
}

// Run inicia a execução em segundo plano e devolve o id da execução.
func (s *Service) Run(req RunRequest) (string, error) {
	lang, ok := findLanguage(req.Language)
	if !ok {
		return "", fmt.Errorf("linguagem desconhecida: %q", req.Language)
	}
	envID, _, err := s.vault.Locate(req.NoteID)
	if err != nil {
		return "", err
	}
	r := &run{id: uuid.NewString(), env: envID}
	s.mu.Lock()
	s.runs[r.id] = r
	s.mu.Unlock()
	go s.execute(r, req, lang)
	return r.id, nil
}

// BusyEnv diz se há execução em andamento no ambiente (ele não deve desligar sozinho).
func (s *Service) BusyEnv(envID string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, r := range s.runs {
		if r.env == envID {
			return true
		}
	}
	return false
}

func (s *Service) Cancel(runID string) {
	s.mu.Lock()
	r := s.runs[runID]
	s.mu.Unlock()
	if r == nil {
		return
	}
	r.mu.Lock()
	r.cancelled = true
	fn := r.cancel
	r.mu.Unlock()
	if fn != nil {
		go fn()
	}
}

// RestartKernel descarta o estado Python da nota.
func (s *Service) RestartKernel(noteID string) {
	s.mu.Lock()
	k := s.kernels[noteID]
	delete(s.kernels, noteID)
	s.mu.Unlock()
	if k != nil {
		k.shutdown()
	}
}

// Shutdown encerra todos os kernels (ao fechar o app).
func (s *Service) Shutdown() {
	s.mu.Lock()
	ks := s.kernels
	s.kernels = map[string]*pyKernel{}
	s.mu.Unlock()
	for _, k := range ks {
		k.shutdown()
	}
}

func (s *Service) execute(r *run, req RunRequest, lang Language) {
	out := newSink(s.bus, r.id, req.NoteID, req.BlockID)
	start := time.Now()
	result := &vault.RunOutput{ExitCode: -1, RanAt: start.UTC().Format(time.RFC3339)}
	marker := "/tmp/.notes-lab/" + r.id + ".mark"

	var target env.Target
	envID, notePath, err := s.vault.Locate(req.NoteID)
	if err == nil {
		t, ev, eerr := s.envs.Ensure(envID, func(msg string) { out.write("info", msg+"\n") })
		target, err = t, eerr
		if ev != nil {
			result.EnvName = ev.Name
		}
	}
	job := job{req: req, envID: envID, cwd: path.Dir(notePath), marker: marker}
	switch {
	case err != nil:
		result.Error = err.Error()
	case r.isCancelled():
		result.Error = "cancelado"
	case lang.Stateful:
		result.ExitCode, err = s.runKernel(r, job, target, out)
	default:
		result.ExitCode, err = s.runOnce(r, job, lang, target, out)
	}
	if err != nil && result.Error == "" {
		result.Error = err.Error()
	}
	result.Chunks = out.close()
	result.DurationMs = time.Since(start).Milliseconds()

	s.mu.Lock()
	delete(s.runs, r.id)
	s.mu.Unlock()

	_ = s.vault.SaveOutput(req.NoteID, req.BlockID, result)
	s.bus.Emit("run:done", map[string]any{"runId": r.id, "blockId": req.BlockID, "noteId": req.NoteID, "output": result})

	if target != nil {
		if paths, err := collectChanges(target, marker); err == nil {
			s.vault.RecordChanges(req.NoteID, req.BlockID, paths, start)
		}
	}
}

// job é uma execução já resolvida: ambiente, diretório e marcador de tempo.
type job struct {
	req    RunRequest
	envID  string
	cwd    string // pasta da nota dentro do ambiente
	marker string // arquivo tocado no início; o que mudou depois dele foi alterado pela execução
}

// changesScript lista arquivos com ctime mais novo que o marcador (instalar um
// pacote cria/renomeia arquivos, o que atualiza o ctime mesmo com mtime antigo).
// Usa sudo nas VMs para enxergar o sistema todo. /workspace/notes (o cofre) é
// listado à parte: nas VMs é outra montagem (9p) e o -xdev não entraria nele.
const changesScript = `m=%s
[ -e "$m" ] || exit 0
S=
if [ "$(id -u)" != 0 ] && command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then S="sudo -n"; fi
if find "$m" -cnewer "$m" >/dev/null 2>&1; then P=-cnewer; else P=-newer; fi
$S find / /workspace /workspace/notes -xdev \( -path /proc -o -path /sys -o -path /dev -o -path /run -o -path /tmp/.notes-lab \
  -o -path /var/log/journal -o -path /workspace/.notes-lab -o -path /workspace/notes/.notes-lab -o -path /workspace/notes/assets \
  -o -path '/workspace/notes/*.md' \) -prune \
  -o ! -type d $P "$m" -print 2>/dev/null | head -n %d
rm -f "$m"
`

const maxChangesPerRun = 5000

func collectChanges(t env.Target, marker string) ([]string, error) {
	p, err := t.Start(fmt.Sprintf(changesScript, env.ShellQuote(marker), maxChangesPerRun))
	if err != nil {
		return nil, err
	}
	_ = p.Stdin().Close()
	go func() { _, _ = io.Copy(io.Discard, p.Stderr()) }()
	seen := map[string]bool{}
	var out []string
	sc := bufio.NewScanner(p.Stdout())
	sc.Buffer(make([]byte, 64*1024), 1024*1024)
	for sc.Scan() {
		if l := sc.Text(); l != "" && !seen[l] {
			seen[l] = true
			out = append(out, l)
		}
	}
	_, err = p.Wait()
	return out, err
}

func (r *run) isCancelled() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.cancelled
}

func (r *run) setCancel(fn func()) {
	r.mu.Lock()
	r.cancel = fn
	cancelled := r.cancelled
	r.mu.Unlock()
	if cancelled {
		go fn()
	}
}

// runOnce grava o código num arquivo temporário dentro do ambiente e o executa.
// O programa roda numa sessão própria (setsid) para que Cancelar mate o grupo
// inteiro de processos, inclusive filhos.
func (s *Service) runOnce(r *run, j job, lang Language, t env.Target, out *sink) (int, error) {
	req := j.req
	dir := "/tmp/.notes-lab/" + r.id
	cmd := lang.Run
	if lang.Requires != "" {
		cmd = fmt.Sprintf(`command -v %s >/dev/null 2>&1 || { echo "%s não está instalado neste ambiente" >&2; exit 127; }; %s`,
			lang.Requires, lang.Requires, cmd)
	}
	script := fmt.Sprintf(`d=%[1]s
mkdir -p "$d" && cat > "$d/main.%[2]s" || exit 90
export f="$d/main.%[2]s"
%[5]scd %[3]s 2>/dev/null || { echo "A pasta da nota (%[3]s) não existe no ambiente; rodando em %[6]s" >&2; cd %[6]s 2>/dev/null || cd; }
: > %[7]s
if command -v setsid >/dev/null 2>&1; then setsid sh -c %[4]s & else sh -c %[4]s & fi
p=$!
echo $p > "$d/pid"
wait $p
rc=$?
rm -rf "$d"
exit $rc
`, env.ShellQuote(dir), lang.Ext, env.ShellQuote(j.cwd), env.ShellQuote(cmd), env.RunEnv, env.ShellQuote(t.Workdir()), env.ShellQuote(j.marker))

	proc, err := t.Start(script)
	if err != nil {
		return -1, err
	}
	r.setCancel(func() {
		kill := fmt.Sprintf(`p=$(cat %[1]s/pid 2>/dev/null) || exit 0
kill -TERM -$p 2>/dev/null || kill -TERM $p 2>/dev/null
sleep 2
kill -KILL -$p 2>/dev/null || kill -KILL $p 2>/dev/null
true`, env.ShellQuote(dir))
		if p, err := t.Start(kill); err == nil {
			_ = p.Stdin().Close()
			_, _ = io.Copy(io.Discard, p.Stdout())
			_, _ = p.Wait()
		}
		time.Sleep(time.Second)
		_ = proc.Close()
	})

	var wg sync.WaitGroup
	wg.Add(2)
	go copyStream(&wg, proc.Stdout(), &streamWriter{s: out, stream: "stdout"})
	go copyStream(&wg, proc.Stderr(), &streamWriter{s: out, stream: "stderr"})
	_, werr := io.Copy(proc.Stdin(), strings.NewReader(req.Code))
	_ = proc.Stdin().Close()
	wg.Wait()
	code, err := proc.Wait()
	if err == nil && werr != nil && code != 0 {
		err = werr
	}
	if r.isCancelled() {
		out.write("info", "\n[execução cancelada]\n")
	}
	return code, err
}

func (s *Service) runKernel(r *run, j job, t env.Target, out *sink) (int, error) {
	key := j.req.NoteID
	s.mu.Lock()
	k := s.kernels[key]
	s.mu.Unlock()
	if k != nil && k.envID != j.envID { // a nota mudou de ambiente
		k.shutdown()
		k = nil
	}
	if k == nil || !k.alive() {
		out.write("info", "Iniciando kernel Python…\n")
		var err error
		k, err = startKernel(t, j.envID, j.cwd)
		if err != nil {
			return 127, err
		}
		s.mu.Lock()
		if old := s.kernels[key]; old != nil && old.alive() && old.envID == j.envID {
			k.shutdown() // outra execução criou um kernel ao mesmo tempo
			k = old
		} else {
			if old != nil {
				old.shutdown()
			}
			s.kernels[key] = k
		}
		s.mu.Unlock()
	}
	r.setCancel(k.interrupt)
	ok, err := k.execute(j.req.Code, j.marker, out)
	if err != nil {
		s.mu.Lock()
		if s.kernels[key] == k {
			delete(s.kernels, key)
		}
		s.mu.Unlock()
		return -1, err
	}
	if !ok {
		return 1, nil
	}
	return 0, nil
}
