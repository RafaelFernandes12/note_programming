package env

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/creack/pty"

	"notes_lab/internal/store"
)

const (
	containerWorkdir = "/workspace"
	labelKey         = "notes-lab.env"
	layoutKey        = "notes-lab.layout"
	// layoutVersion 2: /workspace é um diretório do host (bind mount), não um volume Docker.
	// layoutVersion 3: o cofre de notas é montado em /workspace/notes.
	layoutVersion = "3"
	notesMount    = containerWorkdir + "/notes"
	PolyglotImage = "notes-lab/polyglot:latest"
)

// PolyglotDockerfile gera a imagem padrão: Debian com as linguagens mais comuns
// e ferramentas de rede/Kubernetes para estudo.
const PolyglotDockerfile = `FROM node:24-trixie
ENV DEBIAN_FRONTEND=noninteractive PIP_BREAK_SYSTEM_PACKAGES=1
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 python3-pip python3-venv \
      openjdk-21-jdk-headless golang-go gcc g++ make sqlite3 \
      iproute2 iputils-ping dnsutils net-tools tcpdump nmap netcat-openbsd \
      traceroute iptables curl wget ca-certificates \
      git vim less procps htop jq sudo \
    && rm -rf /var/lib/apt/lists/*
RUN npm install -g tsx typescript && npm cache clean --force
RUN curl -fsSL -o /usr/local/bin/kubectl \
      "https://dl.k8s.io/release/$(curl -fsSL https://dl.k8s.io/release/stable.txt)/bin/linux/amd64/kubectl" \
    && chmod +x /usr/local/bin/kubectl
WORKDIR /workspace
`

// Docker controla containers pelo CLI do docker (ou podman com alias).
type Docker struct {
	bin string
	// Vault é a pasta do cofre no host, montada em /workspace/notes.
	Vault string

	once    sync.Once
	relabel bool // docker com SELinux ativo: bind mounts precisam de :z
}

func NewDocker() *Docker {
	bin := os.Getenv("NOTES_LAB_DOCKER")
	if bin == "" {
		bin = "docker"
	}
	return &Docker{bin: bin}
}

func (d *Docker) Available() error {
	if _, err := exec.LookPath(d.bin); err != nil {
		return fmt.Errorf("%s não encontrado no PATH", d.bin)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if out, err := exec.CommandContext(ctx, d.bin, "info", "--format", "{{.ServerVersion}}").CombinedOutput(); err != nil {
		return fmt.Errorf("docker indisponível: %s", strings.TrimSpace(string(out)))
	}
	return nil
}

// ContainerName usa só o id: o nome do ambiente pode mudar (ex.: migração do "main").
func ContainerName(e *store.Environment) string { return "notes-lab-" + e.ID[:8] }

// legacyContainerName é o nome usado pela primeira versão do app.
func legacyContainerName(e *store.Environment) string {
	return "notes-lab-" + slug(e.Name) + "-" + e.ID[:8]
}
func volumeName(e *store.Environment) string { return "notes-lab-" + e.ID[:8] + "-workspace" }
func dockerNetwork(name string) string       { return "notes-lab-" + slug(name) }

var nonSlug = regexp.MustCompile(`[^a-z0-9-]+`)

func slug(s string) string {
	s = nonSlug.ReplaceAllString(strings.ToLower(strings.TrimSpace(s)), "-")
	s = strings.Trim(s, "-")
	if len(s) > 40 {
		s = strings.Trim(s[:40], "-")
	}
	if s == "" {
		s = "env"
	}
	return s
}

func (d *Docker) run(args ...string) (string, error) {
	out, err := exec.Command(d.bin, args...).CombinedOutput()
	if err != nil {
		return string(out), fmt.Errorf("%s %s: %s", d.bin, args[0], strings.TrimSpace(string(out)))
	}
	return string(out), nil
}

// stream roda o comando repassando cada linha de saída para log.
func (d *Docker) stream(log func(string), stdin io.Reader, args ...string) error {
	cmd := exec.Command(d.bin, args...)
	cmd.Stdin = stdin
	pr, pw := io.Pipe()
	cmd.Stdout, cmd.Stderr = pw, pw
	if err := cmd.Start(); err != nil {
		return err
	}
	done := make(chan struct{})
	var tail []string
	go func() {
		sc := bufio.NewScanner(pr)
		sc.Buffer(make([]byte, 64*1024), 1024*1024)
		for sc.Scan() {
			line := sc.Text()
			log(line)
			tail = append(tail, line)
			if len(tail) > 5 {
				tail = tail[1:]
			}
		}
		close(done)
	}()
	err := cmd.Wait()
	pw.Close()
	<-done
	if err != nil {
		return fmt.Errorf("%s %s falhou: %s", d.bin, args[0], strings.Join(tail, " | "))
	}
	return nil
}

func (d *Docker) ImageExists(image string) bool {
	_, err := d.run("image", "inspect", "--format", "{{.Id}}", image)
	return err == nil
}

func (d *Docker) BuildPolyglot(log func(string)) error {
	return d.stream(log, strings.NewReader(PolyglotDockerfile), "build", "--progress=plain", "-t", PolyglotImage, "-")
}

func (d *Docker) mountSuffix() string {
	d.once.Do(func() {
		out, _ := d.run("info", "--format", "{{.SecurityOptions}}")
		d.relabel = strings.Contains(out, "selinux")
	})
	if d.relabel {
		return ":z"
	}
	return ""
}

// Create cria o container (e a rede) com o workspace do host em /workspace e o deixa rodando.
func (d *Docker) Create(e *store.Environment, workspace string, log func(string)) error {
	if !d.ImageExists(e.Image) {
		if e.Image == PolyglotImage {
			log("Construindo a imagem " + PolyglotImage + " (só na primeira vez; pode levar alguns minutos)…")
			if err := d.BuildPolyglot(log); err != nil {
				return err
			}
		} else {
			log("Baixando a imagem " + e.Image + "…")
			if err := d.stream(log, nil, "pull", e.Image); err != nil {
				return err
			}
		}
	}
	args := []string{"run", "-d", "--init",
		"--name", ContainerName(e),
		"--hostname", slug(e.Name),
		"--label", labelKey + "=" + e.ID,
		"--label", layoutKey + "=" + layoutVersion,
		"-v", workspace + ":" + containerWorkdir + d.mountSuffix(),
		"-v", d.Vault + ":" + notesMount + d.mountSuffix(),
		"-w", containerWorkdir,
		"-e", "TERM=xterm-256color",
	}
	if e.Network != "" {
		net := dockerNetwork(e.Network)
		if _, err := d.run("network", "inspect", net); err != nil {
			log("Criando a rede " + net + "…")
			if _, err := d.run("network", "create", "--label", labelKey+"=network", net); err != nil {
				return err
			}
		}
		args = append(args, "--network", net, "--network-alias", slug(e.Name))
	}
	if e.NetAdmin {
		args = append(args, "--cap-add", "NET_ADMIN", "--cap-add", "NET_RAW")
	}
	// tail -f /dev/null mantém o container vivo em qualquer imagem (inclusive busybox).
	args = append(args, e.Image, "tail", "-f", "/dev/null")
	log("Criando o container " + ContainerName(e) + "…")
	if _, err := d.run(args...); err != nil {
		return err
	}
	log("Container pronto.")
	return nil
}

func (d *Docker) Start(e *store.Environment, workspace string, log func(string)) error {
	if _, err := d.run("container", "inspect", ContainerName(e)); err != nil {
		return d.Create(e, workspace, log)
	}
	_, err := d.run("start", ContainerName(e))
	return err
}

// Outdated diz se o container foi criado por uma versão anterior do app (sem o
// cofre de notas em /workspace/notes) e precisa ser recriado.
func (d *Docker) Outdated(e *store.Environment) bool {
	out, err := d.run("container", "inspect", "--format", `{{index .Config.Labels "`+layoutKey+`"}}`, ContainerName(e))
	return err == nil && strings.TrimSpace(out) != layoutVersion
}

// Upgrade recria o container no formato atual sem perder o que foi instalado
// nele: salva o estado numa imagem (docker commit) e cria o novo a partir dela.
// Devolve a imagem a usar dali em diante.
func (d *Docker) Upgrade(e *store.Environment, workspace string, log func(string)) (string, error) {
	name := ContainerName(e)
	img := fmt.Sprintf("notes-lab/env-%s:v%s", e.ID[:8], layoutVersion)
	log("Atualizando o container " + e.Name + " para montar o cofre de notas em /workspace/notes…")
	log("Salvando o estado do container (pacotes instalados etc.) na imagem " + img + "…")
	_, _ = d.run("stop", "-t", "3", name)
	if _, err := d.run("commit", name, img); err != nil {
		return "", err
	}
	if _, err := d.run("rm", "-f", name); err != nil {
		return "", err
	}
	old := *e
	old.Image = img
	if err := d.Create(&old, workspace, log); err != nil {
		return "", err
	}
	return img, nil
}

// Exists diz se o container do ambiente já foi criado.
func (d *Docker) Exists(e *store.Environment) bool {
	_, err := d.run("container", "inspect", ContainerName(e))
	return err == nil
}

// Legacy diz se o ambiente ainda usa o container da primeira versão (volume
// Docker em /workspace), que precisa ser migrado para o workspace no host.
func (d *Docker) Legacy(e *store.Environment) bool {
	if _, err := d.run("container", "inspect", ContainerName(e)); err == nil {
		return false
	}
	_, err := d.run("container", "inspect", legacyContainerName(e))
	return err == nil
}

// Migrate converte o container antigo: salva o estado dele (pacotes instalados)
// numa imagem, copia o volume /workspace para o diretório do host e remove o
// container e o volume antigos. Devolve a imagem a usar dali em diante.
func (d *Docker) Migrate(e *store.Environment, workspace string, log func(string)) (string, error) {
	old := legacyContainerName(e)
	img := "notes-lab/env-" + e.ID[:8] + ":migrated"
	log("Atualizando o container para o novo formato (notas e /workspace num diretório do host)…")
	log("Salvando o estado do container (pacotes instalados etc.) na imagem " + img + "…")
	if _, err := d.run("commit", old, img); err != nil {
		return "", err
	}
	if _, err := d.run("volume", "inspect", volumeName(e)); err == nil {
		log("Copiando o volume /workspace antigo para " + workspace + "…")
		script := fmt.Sprintf("cp -a /from/. /to/ && chown -R %d:%d /to", os.Getuid(), os.Getgid())
		if _, err := d.run("run", "--rm", "--entrypoint", "sh", "-v", volumeName(e)+":/from", "-v", workspace+":/to"+d.mountSuffix(),
			img, "-c", script); err != nil {
			return "", err
		}
	}
	if _, err := d.run("rm", "-f", old); err != nil {
		return "", err
	}
	_, _ = d.run("volume", "rm", "-f", volumeName(e))
	return img, nil
}

// Exec roda um script como root no container e devolve a saída combinada.
func (d *Docker) Exec(e *store.Environment, script string) (string, error) {
	return d.run("exec", "-u", "0", ContainerName(e), "sh", "-c", script)
}

func (d *Docker) Stop(e *store.Environment) error {
	_, err := d.run("stop", "-t", "3", ContainerName(e))
	return err
}

func (d *Docker) Remove(e *store.Environment) error {
	for _, name := range []string{ContainerName(e), legacyContainerName(e)} {
		if _, err := d.run("rm", "-f", name); err != nil && !strings.Contains(err.Error(), "No such container") {
			return err
		}
	}
	_, _ = d.run("volume", "rm", "-f", volumeName(e))
	if e.Network != "" {
		// só remove se ninguém mais usa a rede; o docker recusa se houver containers.
		_, _ = d.run("network", "rm", dockerNetwork(e.Network))
	}
	return nil
}

// Statuses devolve o estado de todos os containers do app, indexado pelo id do ambiente.
func (d *Docker) Statuses() map[string]string {
	out, err := d.run("ps", "-a", "--filter", "label="+labelKey, "--format", `{{.Label "`+labelKey+`"}} {{.State}}`)
	res := map[string]string{}
	if err != nil {
		return res
	}
	for line := range strings.Lines(out) {
		f := strings.Fields(line)
		if len(f) == 2 {
			res[f[0]] = f[1]
		}
	}
	return res
}

func (d *Docker) Target(e *store.Environment) Target {
	return &containerTarget{d: d, name: ContainerName(e), label: e.Name}
}

type containerTarget struct {
	d     *Docker
	name  string
	label string
}

func (t *containerTarget) Name() string    { return t.label }
func (t *containerTarget) Workdir() string { return containerWorkdir }

func (t *containerTarget) Start(script string) (Proc, error) {
	cmd := exec.Command(t.d.bin, "exec", "-i", t.name, "sh", "-c", script)
	p := &cmdProc{cmd: cmd}
	var err error
	if p.stdin, err = cmd.StdinPipe(); err != nil {
		return nil, err
	}
	if p.stdout, err = cmd.StdoutPipe(); err != nil {
		return nil, err
	}
	if p.stderr, err = cmd.StderrPipe(); err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	return p, nil
}

func (t *containerTarget) Shell(cols, rows int, cwd string) (Shell, error) {
	cmd := exec.Command(t.d.bin, "exec", "-it", "-e", "TERM=xterm-256color", t.name,
		"sh", "-c", shellCmd(cwd))
	f, err := pty.StartWithSize(cmd, &pty.Winsize{Cols: uint16(cols), Rows: uint16(rows)})
	if err != nil {
		return nil, err
	}
	return &ptyShell{f: f, cmd: cmd}, nil
}

type cmdProc struct {
	cmd    *exec.Cmd
	stdin  io.WriteCloser
	stdout io.Reader
	stderr io.Reader
}

func (p *cmdProc) Stdin() io.WriteCloser { return p.stdin }
func (p *cmdProc) Stdout() io.Reader     { return p.stdout }
func (p *cmdProc) Stderr() io.Reader     { return p.stderr }
func (p *cmdProc) Close() error {
	if p.cmd.Process != nil {
		return p.cmd.Process.Kill()
	}
	return nil
}
func (p *cmdProc) Wait() (int, error) {
	err := p.cmd.Wait()
	var ee *exec.ExitError
	if errors.As(err, &ee) {
		return ee.ExitCode(), nil
	}
	if err != nil {
		return -1, err
	}
	return 0, nil
}

type ptyShell struct {
	f    *os.File
	cmd  *exec.Cmd
	once sync.Once
}

func (s *ptyShell) Read(p []byte) (int, error)  { return s.f.Read(p) }
func (s *ptyShell) Write(p []byte) (int, error) { return s.f.Write(p) }
func (s *ptyShell) Resize(cols, rows int) error {
	return pty.Setsize(s.f, &pty.Winsize{Cols: uint16(cols), Rows: uint16(rows)})
}
func (s *ptyShell) Wait() error { return s.cmd.Wait() }
func (s *ptyShell) Close() error {
	s.once.Do(func() {
		if s.cmd.Process != nil {
			_ = s.cmd.Process.Kill()
		}
		_ = s.f.Close()
	})
	return nil
}
