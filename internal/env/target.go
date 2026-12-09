// Package env gerencia os ambientes isolados (containers Docker e VMs QEMU)
// onde o código das notas é executado.
package env

import (
	"github.com/creack/pty"
	"io"
	"os"
	"os/exec"
)

// Proc é um processo rodando dentro de um ambiente (via `docker exec` ou SSH).
type Proc interface {
	Stdin() io.WriteCloser
	Stdout() io.Reader
	Stderr() io.Reader
	// Wait espera o processo terminar e devolve o código de saída.
	Wait() (int, error)
	// Close encerra o lado do cliente (não garante matar o processo remoto).
	Close() error
}

// Shell é um terminal interativo (PTY) dentro de um ambiente.
type Shell interface {
	io.ReadWriteCloser
	Resize(cols, rows int) error
	Wait() error
}

// Target é um ambiente pronto para executar comandos.
type Target interface {
	Name() string
	// Workdir é o diretório compartilhado pelas notas do ambiente.
	Workdir() string
	// Start roda um script POSIX sh dentro do ambiente.
	Start(script string) (Proc, error)
	// Shell abre um terminal interativo; cwd vazio = diretório padrão.
	Shell(cols, rows int, cwd string) (Shell, error)
}

// shellCmd entra em cwd (se existir) e abre bash (ou sh, se não houver bash).
func shellCmd(cwd string) string {
	cd := ""
	if cwd != "" {
		cd = "cd " + ShellQuote(cwd) + " 2>/dev/null; "
	}
	return cd + "if command -v bash >/dev/null 2>&1; then exec bash -l; else exec sh -l; fi"
}

// PrepareScript configura o ambiente para rodar instalações sem interação
// (apt pergunta "Deseja continuar? [S/n]" e aborta sem terminal). Roda como root.
// O APT_CONFIG só é usado nas execuções das notas (o terminal continua interativo),
// e o sudo é configurado para não descartar essas variáveis.
const PrepareScript = `mkdir -p /etc/notes-lab /workspace
printf '%s
' 'APT::Get::Assume-Yes "true";' 'Dpkg::Use-Pty "0";' > /etc/notes-lab/apt.conf
if [ -d /etc/sudoers.d ]; then
  printf 'Defaults env_keep += "APT_CONFIG DEBIAN_FRONTEND PIP_BREAK_SYSTEM_PACKAGES PIP_ROOT_USER_ACTION"
' > /etc/sudoers.d/notes-lab
  chmod 0440 /etc/sudoers.d/notes-lab
fi
true
`

// RunEnv é o trecho de sh que as execuções das notas usam antes do código.
const RunEnv = `[ -f /etc/notes-lab/apt.conf ] && export APT_CONFIG=/etc/notes-lab/apt.conf
export DEBIAN_FRONTEND=noninteractive PIP_BREAK_SYSTEM_PACKAGES=1 PIP_ROOT_USER_ACTION=ignore PIP_DISABLE_PIP_VERSION_CHECK=1
`

// ShellQuote coloca s entre aspas simples para uso seguro em sh.
func ShellQuote(s string) string {
	out := []byte{'\''}
	for i := 0; i < len(s); i++ {
		if s[i] == '\'' {
			out = append(out, `'\''`...)
		} else {
			out = append(out, s[i])
		}
	}
	return string(append(out, '\''))
}

// HostShell abre um programa do próprio computador num PTY (ex.: o Claude Code
// no cofre de notas), com a mesma interface dos shells dos ambientes.
func HostShell(argv []string, cwd string, cols, rows int) (Shell, error) {
	cmd := exec.Command(argv[0], argv[1:]...)
	cmd.Dir = cwd
	cmd.Env = append(os.Environ(), "TERM=xterm-256color", "COLORTERM=truecolor")
	f, err := pty.StartWithSize(cmd, &pty.Winsize{Cols: uint16(max(cols, 20)), Rows: uint16(max(rows, 5))})
	if err != nil {
		return nil, err
	}
	return &ptyShell{f: f, cmd: cmd}, nil
}
