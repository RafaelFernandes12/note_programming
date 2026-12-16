// Package claude liga o app ao Claude Code (CLI `claude`): um chat dentro do
// app, que trabalha no cofre de notas (diretório atual = cofre).
//
// Cada mensagem roda `claude -p --output-format stream-json`, retomando a
// sessão da conversa (--resume). Os eventos chegam ao frontend em
// "claude:event" {chatId, event} (o JSON do Claude Code, linha a linha) e o fim
// em "claude:done" {chatId, error?}.
package claude

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"

	"notes_lab/internal/bus"
)

// Modos de permissão oferecidos no chat (os do Claude Code).
var modes = map[string]bool{"plan": true, "default": true, "acceptEdits": true, "bypassPermissions": true}

type Service struct {
	bus   *bus.Bus
	vault string

	mu       sync.Mutex
	sessions map[string]string    // conversa -> sessão do Claude Code
	procs    map[string]*exec.Cmd // conversa -> processo em andamento
}

func NewService(b *bus.Bus, vault string) *Service {
	return &Service{bus: b, vault: vault, sessions: map[string]string{}, procs: map[string]*exec.Cmd{}}
}

// Status diz se o Claude Code está instalado (e onde).
type Status struct {
	Installed bool   `json:"installed"`
	Path      string `json:"path,omitempty"`
	Version   string `json:"version,omitempty"`
	Error     string `json:"error,omitempty"`
	Vault     string `json:"vault"`
}

// Bin acha o executável do Claude Code.
func (s *Service) Bin() (string, error) {
	if p := os.Getenv("NOTES_LAB_CLAUDE"); p != "" {
		return p, nil
	}
	if p, err := exec.LookPath("claude"); err == nil {
		return p, nil
	}
	// o app aberto pelo menu do sistema pode não ter ~/.local/bin no PATH
	if home, err := os.UserHomeDir(); err == nil {
		for _, p := range []string{filepath.Join(home, ".local", "bin", "claude"), filepath.Join(home, ".claude", "local", "claude")} {
			if st, err := os.Stat(p); err == nil && !st.IsDir() {
				return p, nil
			}
		}
	}
	return "", errors.New("Claude Code não encontrado: instale com `npm install -g @anthropic-ai/claude-code` (ou pelo instalador oficial)")
}

func (s *Service) Status() Status {
	st := Status{Vault: s.vault}
	p, err := s.Bin()
	if err != nil {
		st.Error = err.Error()
		return st
	}
	st.Installed, st.Path = true, p
	if out, err := exec.Command(p, "--version").Output(); err == nil {
		st.Version = strings.TrimSpace(string(out))
	}
	return st
}

// SendRequest é uma mensagem do chat.
type SendRequest struct {
	ChatID string `json:"chatId"`
	Prompt string `json:"prompt"`
	// Mode: plan (só lê), default, acceptEdits (edita arquivos sem perguntar), bypassPermissions (tudo).
	Mode string `json:"mode"`
	// Contexto da nota aberta (caminho relativo ao cofre e ambiente onde roda).
	NotePath string `json:"notePath"`
	NoteEnv  string `json:"noteEnv"`
	Model    string `json:"model"`
}

const systemPrompt = `Você está dentro do Notes Lab, um app de notas de estudo (programação, redes, Kubernetes, segurança).
O diretório atual é o cofre de notas: pastas e arquivos de verdade, como no Obsidian. Cada nota é um .md com
frontmatter (id, tags e, opcionalmente, env: <ambiente onde o código roda>; sem env roda no container "main").
Blocos de código executáveis são cercas como ` + "```python {id=abcd1234}" + ` (mantenha o {id=...} dos blocos existentes;
blocos novos podem omiti-lo, o app gera). Links entre notas usam [[Título]]; imagens ficam em assets/ e entram como ![[assets/x.png]].
Dois blocos de texto seguidos são separados por <!-- notes-lab:split -->. Responda em português do Brasil.`

// Send manda uma mensagem (retomando a conversa) e transmite a resposta.
func (s *Service) Send(req SendRequest) error {
	if strings.TrimSpace(req.Prompt) == "" {
		return errors.New("mensagem vazia")
	}
	if req.ChatID == "" {
		return errors.New("conversa sem id")
	}
	bin, err := s.Bin()
	if err != nil {
		return err
	}
	s.mu.Lock()
	if s.procs[req.ChatID] != nil {
		s.mu.Unlock()
		return errors.New("o Claude ainda está respondendo nesta conversa")
	}
	session := s.sessions[req.ChatID]
	s.mu.Unlock()

	mode := req.Mode
	if !modes[mode] {
		mode = "acceptEdits"
	}
	sys := systemPrompt
	if req.NotePath != "" {
		sys += fmt.Sprintf("\nA nota aberta agora no app é %q", req.NotePath)
		if req.NoteEnv != "" {
			sys += fmt.Sprintf(" (o código dela roda no ambiente %q)", req.NoteEnv)
		}
		sys += ". \"Esta nota\" se refere a ela."
	}
	args := []string{"-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
		"--permission-mode", mode, "--append-system-prompt", sys}
	if session != "" {
		args = append(args, "--resume", session)
	}
	if req.Model != "" {
		args = append(args, "--model", req.Model)
	}
	cmd := exec.Command(bin, args...)
	cmd.Dir = s.vault
	cmd.Stdin = strings.NewReader(req.Prompt)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Env = append(os.Environ(), "CLAUDE_CODE_ENTRYPOINT=notes-lab")
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	var stderr strings.Builder
	cmd.Stderr = &limited{w: &stderr, n: 8192}
	if err := cmd.Start(); err != nil {
		return err
	}
	s.mu.Lock()
	s.procs[req.ChatID] = cmd
	s.mu.Unlock()

	go func() {
		sc := bufio.NewScanner(stdout)
		sc.Buffer(make([]byte, 1024*1024), 16*1024*1024)
		for sc.Scan() {
			line := sc.Bytes()
			var ev struct {
				Type      string `json:"type"`
				SessionID string `json:"session_id"`
			}
			if json.Unmarshal(line, &ev) != nil {
				continue
			}
			if ev.SessionID != "" {
				s.mu.Lock()
				s.sessions[req.ChatID] = ev.SessionID
				s.mu.Unlock()
			}
			s.bus.Emit("claude:event", map[string]any{"chatId": req.ChatID, "event": json.RawMessage(append([]byte(nil), line...))})
		}
		err := cmd.Wait()
		s.mu.Lock()
		cancelled := s.procs[req.ChatID] == nil
		delete(s.procs, req.ChatID)
		s.mu.Unlock()
		done := map[string]any{"chatId": req.ChatID}
		if err != nil && !cancelled {
			msg := strings.TrimSpace(stderr.String())
			if msg == "" {
				msg = err.Error()
			}
			done["error"] = msg
		}
		if cancelled {
			done["cancelled"] = true
		}
		s.bus.Emit("claude:done", done)
	}()
	return nil
}

// Cancel interrompe a resposta em andamento.
func (s *Service) Cancel(chatID string) {
	s.mu.Lock()
	cmd := s.procs[chatID]
	delete(s.procs, chatID) // marca como cancelada
	s.mu.Unlock()
	if cmd != nil && cmd.Process != nil {
		_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGINT)
	}
}

// Forget esquece a sessão de uma conversa ("nova conversa").
func (s *Service) Forget(chatID string) {
	s.Cancel(chatID)
	s.mu.Lock()
	delete(s.sessions, chatID)
	s.mu.Unlock()
}

// Restore liga uma conversa a uma sessão já existente (conversas salvas no frontend).
func (s *Service) Restore(chatID, sessionID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if sessionID != "" {
		s.sessions[chatID] = sessionID
	}
}

// Shutdown interrompe as respostas em andamento (ao fechar o app).
func (s *Service) Shutdown() {
	s.mu.Lock()
	procs := s.procs
	s.procs = map[string]*exec.Cmd{}
	s.mu.Unlock()
	for _, cmd := range procs {
		if cmd.Process != nil {
			_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGTERM)
		}
	}
}

type limited struct {
	w io.Writer
	n int
}

func (l *limited) Write(p []byte) (int, error) {
	if l.n > 0 {
		k := min(len(p), l.n)
		_, _ = l.w.Write(p[:k])
		l.n -= k
	}
	return len(p), nil
}
