// Package terminal abre terminais interativos (PTY) dentro dos ambientes.
package terminal

import (
	"encoding/base64"
	"errors"
	"fmt"
	"sync"

	"github.com/google/uuid"

	"notes_lab/internal/bus"
	"notes_lab/internal/env"
)

// Service é exposto ao frontend. A saída vai no evento "term:data"
// {id, data(base64)} e o fim da sessão em "term:exit" {id}.
type Service struct {
	envs *env.Manager
	bus  *bus.Bus

	mu       sync.Mutex
	sessions map[string]env.Shell
	envOf    map[string]string // sessão -> ambiente
}

func NewService(envs *env.Manager, b *bus.Bus) *Service {
	return &Service{envs: envs, bus: b, sessions: map[string]env.Shell{}, envOf: map[string]string{}}
}

// BusyEnv diz se há terminal aberto no ambiente (ele não deve desligar sozinho).
func (s *Service) BusyEnv(envID string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, e := range s.envOf {
		if e == envID {
			return true
		}
	}
	return false
}

// Open liga o ambiente se preciso e abre um shell em cwd (vazio = /workspace).
// Mensagens de progresso (ex.: boot da VM) aparecem no próprio terminal.
func (s *Service) Open(envID string, cols, rows int, cwd string) (string, error) {
	id := uuid.NewString()
	t, _, err := s.envs.Ensure(envID, func(msg string) {
		s.emit(id, []byte("\x1b[2m"+msg+"\x1b[0m\r\n"))
	})
	if err != nil {
		return "", err
	}
	if cwd == "" {
		cwd = t.Workdir()
	}
	sh, err := t.Shell(max(cols, 20), max(rows, 5), cwd)
	if err != nil {
		return "", err
	}
	s.attach(id, envID, sh)
	return id, nil
}

// OpenHost abre um programa do computador num terminal do app. Por enquanto só
// "claude": o Claude Code completo, rodando no cofre de notas.
func (s *Service) OpenHost(program string, cols, rows int) (string, error) {
	if program != "claude" {
		return "", fmt.Errorf("programa desconhecido: %q", program)
	}
	bin, err := s.claudeBin()
	if err != nil {
		return "", err
	}
	sh, err := env.HostShell([]string{bin}, s.envs.VaultPath(), cols, rows)
	if err != nil {
		return "", err
	}
	id := uuid.NewString()
	s.attach(id, "", sh)
	return id, nil
}

// ClaudeBin é definido pelo app (o pacote claude sabe achar o executável).
var ClaudeBin func() (string, error)

func (s *Service) claudeBin() (string, error) {
	if ClaudeBin == nil {
		return "", errors.New("Claude Code indisponível")
	}
	return ClaudeBin()
}

func (s *Service) attach(id, envID string, sh env.Shell) {
	s.mu.Lock()
	s.sessions[id] = sh
	if envID != "" {
		s.envOf[id] = envID
	}
	s.mu.Unlock()
	go func() {
		buf := make([]byte, 32*1024)
		for {
			n, err := sh.Read(buf)
			if n > 0 {
				s.emit(id, buf[:n])
			}
			if err != nil {
				break
			}
		}
		_ = sh.Wait()
		s.mu.Lock()
		delete(s.sessions, id)
		delete(s.envOf, id)
		s.mu.Unlock()
		s.bus.Emit("term:exit", map[string]string{"id": id})
	}()
}

func (s *Service) emit(id string, data []byte) {
	s.bus.Emit("term:data", map[string]string{"id": id, "data": base64.StdEncoding.EncodeToString(data)})
}

func (s *Service) get(id string) env.Shell {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.sessions[id]
}

func (s *Service) Write(id, data string) {
	if sh := s.get(id); sh != nil {
		_, _ = sh.Write([]byte(data))
	}
}

func (s *Service) Resize(id string, cols, rows int) {
	if sh := s.get(id); sh != nil && cols > 0 && rows > 0 {
		_ = sh.Resize(cols, rows)
	}
}

func (s *Service) Close(id string) {
	s.mu.Lock()
	sh := s.sessions[id]
	delete(s.sessions, id)
	delete(s.envOf, id)
	s.mu.Unlock()
	if sh != nil {
		_ = sh.Close()
	}
}

func (s *Service) Shutdown() {
	s.mu.Lock()
	all := s.sessions
	s.sessions = map[string]env.Shell{}
	s.mu.Unlock()
	for _, sh := range all {
		_ = sh.Close()
	}
}
