package env

import (
	"bufio"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"

	"notes_lab/internal/config"
	"notes_lab/internal/store"
)

// VirtualBox: em vez de criar VMs, o app usa as que já existem no VirtualBox.
//
// Para cada VM escolhida, o app:
//   - liga/desliga pelo VBoxManage (sem janela; a tela abre no próprio VirtualBox);
//   - encaminha uma porta do host para o SSH da VM (regra "notes-lab-ssh" na placa NAT);
//   - entra por SSH com a chave do app (instalada uma vez com a senha do usuário);
//   - compartilha o cofre e o workspace como pastas do VirtualBox (vboxsf),
//     montadas em /workspace/notes e /workspace dentro da VM.
const (
	vboxRule        = "notes-lab-ssh"
	vboxShareNotes  = "notes-lab-notes"
	vboxShareWS     = "notes-lab-workspace"
	vboxSudoersFile = "/etc/sudoers.d/notes-lab-user"
)

// VBoxVM é uma VM do VirtualBox que pode virar um ambiente.
type VBoxVM struct {
	UUID  string `json:"uuid"`
	Name  string `json:"name"`
	OS    string `json:"os"`
	State string `json:"state"` // poweroff, running, saved, aborted…
	NAT   bool   `json:"nat"`   // a primeira placa de rede é NAT (o app encaminha o SSH por ela)
	// Windows: dá para ligar/desligar e ver a tela, mas o app não roda código nela.
	Windows bool `json:"windows"`
}

type VBox struct {
	bin    string
	paths  config.Paths
	signer ssh.Signer
	pubKey string

	mu      sync.Mutex
	clients map[string]*ssh.Client
	waiting map[string]bool
}

func NewVBox(p config.Paths) (*VBox, error) {
	signer, pub, err := loadOrCreateKey(p.SSHKey)
	if err != nil {
		return nil, fmt.Errorf("chave SSH: %w", err)
	}
	bin := os.Getenv("NOTES_LAB_VBOXMANAGE")
	if bin == "" {
		bin = "VBoxManage"
	}
	return &VBox{bin: bin, paths: p, signer: signer, pubKey: pub, clients: map[string]*ssh.Client{}, waiting: map[string]bool{}}, nil
}

func (v *VBox) run(args ...string) (string, error) {
	out, err := exec.Command(v.bin, args...).CombinedOutput()
	if err != nil {
		msg := strings.TrimSpace(string(out))
		if i := strings.LastIndex(msg, "VBoxManage: error: "); i >= 0 {
			msg = strings.SplitN(msg[i+len("VBoxManage: error: "):], "\n", 2)[0]
		}
		return string(out), fmt.Errorf("VBoxManage %s: %s", args[0], msg)
	}
	return string(out), nil
}

// Available diz se o VirtualBox está instalado.
func (v *VBox) Available() error {
	if _, err := exec.LookPath(v.bin); err != nil {
		return errors.New("VirtualBox não encontrado (VBoxManage não está no PATH)")
	}
	return nil
}

var vboxListRe = regexp.MustCompile(`^"(.*)" \{([0-9a-fA-F-]+)\}$`)

// List devolve as VMs registradas no VirtualBox.
func (v *VBox) List() ([]VBoxVM, error) {
	if err := v.Available(); err != nil {
		return nil, err
	}
	out, err := v.run("list", "vms")
	if err != nil {
		return nil, err
	}
	var vms []VBoxVM
	for line := range strings.Lines(out) {
		m := vboxListRe.FindStringSubmatch(strings.TrimSpace(line))
		if m == nil || m[1] == "<inaccessible>" {
			continue
		}
		info := v.info(m[2])
		vms = append(vms, VBoxVM{UUID: m[2], Name: m[1], OS: info["ostype"], State: info["VMState"], NAT: info["nic1"] == "nat",
			Windows: strings.Contains(strings.ToLower(info["ostype"]), "windows")})
	}
	sort.Slice(vms, func(i, j int) bool { return strings.ToLower(vms[i].Name) < strings.ToLower(vms[j].Name) })
	return vms, nil
}

// info lê o showvminfo --machinereadable (chave=valor).
func (v *VBox) info(uuid string) map[string]string {
	out, err := v.run("showvminfo", uuid, "--machinereadable")
	res := map[string]string{}
	if err != nil {
		return res
	}
	sc := bufio.NewScanner(strings.NewReader(out))
	sc.Buffer(make([]byte, 1024*1024), 1024*1024)
	for sc.Scan() {
		k, val, ok := strings.Cut(sc.Text(), "=")
		if !ok {
			continue
		}
		res[strings.Trim(k, `"`)] = strings.Trim(val, `"`)
	}
	return res
}

func (v *VBox) state(e *store.Environment) string { return v.info(e.Image)["VMState"] }

// registered diz se a VM está na lista do VirtualBox (o showvminfo falha por
// instantes durante transições, como ao salvar o estado).
func (v *VBox) registered(uuid string) bool {
	out, err := v.run("list", "vms")
	return err == nil && strings.Contains(out, "{"+uuid+"}")
}

// settle espera a VM sair de um estado de transição (salvando, desligando…).
func (v *VBox) settle(e *store.Environment) string {
	deadline := time.Now().Add(90 * time.Second)
	for {
		st := v.state(e)
		switch st {
		case "saving", "stopping", "restoring", "starting", "onlinesnapshotting", "livesnapshotting":
		case "":
			if !v.registered(e.Image) {
				return ""
			}
		default:
			return st
		}
		if time.Now().After(deadline) {
			return st
		}
		time.Sleep(time.Second)
	}
}

func vboxRunning(state string) bool {
	switch state {
	case "running", "paused", "starting", "restoring", "saving", "stopping", "onlinesnapshotting", "livesnapshotting":
		return true
	}
	return false
}

// Status: stopped | booting | running.
func (v *VBox) Status(e *store.Environment) string {
	if !vboxRunning(v.state(e)) {
		v.dropClient(e.ID)
		return StatusStopped
	}
	if v.client(e.ID) == nil {
		return StatusBooting
	}
	return StatusRunning
}

// Name devolve o nome da VM no VirtualBox (pode mudar lá).
func (v *VBox) Name(e *store.Environment) string { return v.info(e.Image)["name"] }

// Exists diz se a VM ainda está registrada no VirtualBox.
func (v *VBox) Exists(e *store.Environment) bool { return v.registered(e.Image) }

// NAT diz se a primeira placa de rede da VM é NAT.
func (v *VBox) NAT(e *store.Environment) bool { return v.info(e.Image)["nic1"] == "nat" }

// configure garante a regra de SSH e as pastas compartilhadas. Com a VM
// desligada as mudanças são permanentes; ligada, valem até ela desligar.
func (v *VBox) configure(e *store.Environment, workspace string, running bool) error {
	info := v.info(e.Image)
	if info["nic1"] == "nat" && e.SSHPort > 0 {
		rule := fmt.Sprintf("%s,tcp,127.0.0.1,%d,,22", vboxRule, e.SSHPort)
		have := false
		for k, val := range info {
			if strings.HasPrefix(k, "Forwarding(") && val == rule {
				have = true
			}
		}
		if !have {
			if running {
				_, _ = v.run("controlvm", e.Image, "natpf1", "delete", vboxRule)
				if _, err := v.run("controlvm", e.Image, "natpf1", rule); err != nil {
					return err
				}
			} else {
				_, _ = v.run("modifyvm", e.Image, "--natpf1", "delete", vboxRule)
				if _, err := v.run("modifyvm", e.Image, "--natpf1", rule); err != nil {
					return err
				}
			}
		}
	}
	shares := map[string]string{vboxShareNotes: v.paths.Vault, vboxShareWS: workspace}
	for name, host := range shares {
		have := false
		for k, val := range info {
			if strings.HasPrefix(k, "SharedFolderName") && val == name {
				// mesmo nome: confere se aponta para o lugar certo
				pathKey := strings.Replace(k, "SharedFolderName", "SharedFolderPath", 1)
				have = info[pathKey] == host
				if !have {
					args := []string{"sharedfolder", "remove", e.Image, "--name", name}
					if strings.Contains(k, "Transient") {
						args = append(args, "--transient")
					}
					_, _ = v.run(args...)
				}
			}
		}
		if have {
			continue
		}
		args := []string{"sharedfolder", "add", e.Image, "--name", name, "--hostpath", host}
		if running {
			args = append(args, "--transient")
		}
		if _, err := v.run(args...); err != nil {
			return err
		}
	}
	return nil
}

// Start liga a VM sem janela (ou continua de onde foi suspensa).
func (v *VBox) Start(e *store.Environment, workspace string, log func(string)) error {
	st := v.settle(e)
	if st == "" {
		return errors.New("a VM não existe mais no VirtualBox")
	}
	if vboxRunning(st) {
		if err := v.configure(e, workspace, true); err != nil {
			return err
		}
		v.waitSSHAsync(e)
		return nil
	}
	// VM suspensa (saved) não aceita mudanças permanentes: aplica depois de ligar
	preconfigured := false
	if st != "saved" {
		if err := v.configure(e, workspace, false); err != nil {
			return err
		}
		preconfigured = true
	}
	if st == "saved" {
		log("Retomando a VM " + v.Name(e) + " do VirtualBox (estava suspensa)…")
	} else {
		log("Ligando a VM " + v.Name(e) + " do VirtualBox (sem janela; a tela abre pelo botão Tela)…")
	}
	if _, err := v.run("startvm", e.Image, "--type", "headless"); err != nil {
		return err
	}
	if !preconfigured {
		if err := v.configure(e, workspace, true); err != nil {
			return err
		}
	}
	v.waitSSHAsync(e)
	return nil
}

// Stop pede desligamento (botão de energia ACPI) e força se ela não desligar.
func (v *VBox) Stop(e *store.Environment) error {
	if !vboxRunning(v.state(e)) {
		return nil
	}
	v.dropClient(e.ID)
	_, _ = v.run("controlvm", e.Image, "acpipowerbutton")
	for range 90 {
		if !vboxRunning(v.state(e)) {
			return nil
		}
		time.Sleep(time.Second)
	}
	_, err := v.run("controlvm", e.Image, "poweroff")
	return err
}

// Suspend salva o estado da VM (volta em segundos, do mesmo ponto). Usado pelo
// desligamento automático quando nenhuma nota usa a VM.
func (v *VBox) Suspend(e *store.Environment) error {
	if !vboxRunning(v.state(e)) {
		return nil
	}
	v.dropClient(e.ID)
	_, err := v.run("controlvm", e.Image, "savestate")
	return err
}

// ShowScreen abre a janela do VirtualBox com a tela da VM (liga se preciso).
func (v *VBox) ShowScreen(e *store.Environment, workspace string) error {
	st := v.settle(e)
	if !vboxRunning(st) {
		if st != "saved" {
			if err := v.configure(e, workspace, false); err != nil {
				return err
			}
		}
		if _, err := v.run("startvm", e.Image, "--type", "separate"); err != nil {
			return err
		}
		if st == "saved" {
			_ = v.configure(e, workspace, true)
		}
		v.waitSSHAsync(e)
		return nil
	}
	// já ligada sem janela: abre só a janela (fechá-la não desliga a VM)
	cmd := exec.Command("VirtualBoxVM", "--startvm", e.Image, "--separate")
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("abrir a janela do VirtualBox: %w", err)
	}
	go func() { _ = cmd.Wait() }()
	return nil
}

// Remove desfaz o que o app configurou na VM (a VM continua no VirtualBox).
// Com a VM ligada, as pastas compartilhadas permanentes só saem quando ela
// desligar: fica anotado e CleanupPending termina o serviço.
func (v *VBox) Remove(e *store.Environment) error {
	v.dropClient(e.ID)
	if vboxRunning(v.state(e)) {
		_, _ = v.run("controlvm", e.Image, "natpf1", "delete", vboxRule)
		for _, n := range []string{vboxShareNotes, vboxShareWS} {
			_, _ = v.run("sharedfolder", "remove", e.Image, "--name", n, "--transient")
		}
		v.addPending(e.Image)
		return nil
	}
	v.unconfigure(e.Image)
	return nil
}

func (v *VBox) unconfigure(uuid string) {
	_, _ = v.run("modifyvm", uuid, "--natpf1", "delete", vboxRule)
	for _, n := range []string{vboxShareNotes, vboxShareWS} {
		_, _ = v.run("sharedfolder", "remove", uuid, "--name", n)
	}
}

func (v *VBox) pendingFile() string { return v.paths.Root + "/vbox-limpeza-pendente" }

func (v *VBox) addPending(uuid string) {
	v.mu.Lock()
	defer v.mu.Unlock()
	raw, _ := os.ReadFile(v.pendingFile())
	if strings.Contains(string(raw), uuid) {
		return
	}
	_ = os.WriteFile(v.pendingFile(), append(raw, []byte(uuid+"\n")...), 0o644)
}

// CleanupPending remove a configuração do app das VMs de ambientes excluídos
// que estavam ligadas na hora (agora desligadas).
func (v *VBox) CleanupPending(inUse func(uuid string) bool) {
	v.mu.Lock()
	raw, err := os.ReadFile(v.pendingFile())
	v.mu.Unlock()
	if err != nil || len(raw) == 0 || v.Available() != nil {
		return
	}
	var keep []string
	for _, uuid := range strings.Fields(string(raw)) {
		if inUse(uuid) {
			continue // virou ambiente de novo
		}
		st := v.info(uuid)["VMState"]
		if st == "" {
			continue // a VM não existe mais
		}
		if vboxRunning(st) {
			keep = append(keep, uuid)
			continue
		}
		v.unconfigure(uuid)
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	if len(keep) == 0 {
		_ = os.Remove(v.pendingFile())
	} else {
		_ = os.WriteFile(v.pendingFile(), []byte(strings.Join(keep, "\n")+"\n"), 0o644)
	}
}

// ---------------------------------------------------------------- SSH

func (v *VBox) addr(e *store.Environment) (string, error) {
	info := v.info(e.Image)
	if info["nic1"] == "nat" {
		if e.SSHPort == 0 {
			return "", errors.New("porta SSH não configurada")
		}
		return fmt.Sprintf("127.0.0.1:%d", e.SSHPort), nil
	}
	// placa em bridge/host-only: o IP vem dos Guest Additions
	out, err := v.run("guestproperty", "get", e.Image, "/VirtualBox/GuestInfo/Net/0/V4/IP")
	if err == nil && strings.HasPrefix(strings.TrimSpace(out), "Value:") {
		return strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(out), "Value:")) + ":22", nil
	}
	return "", errors.New("a primeira placa de rede da VM não é NAT e o IP dela não aparece (instale os Guest Additions ou use NAT)")
}

func (v *VBox) client(id string) *ssh.Client {
	v.mu.Lock()
	defer v.mu.Unlock()
	return v.clients[id]
}

func (v *VBox) dropClient(id string) {
	v.mu.Lock()
	if c, ok := v.clients[id]; ok {
		c.Close()
		delete(v.clients, id)
	}
	v.mu.Unlock()
}

func (v *VBox) waitSSHAsync(e *store.Environment) {
	v.mu.Lock()
	if v.waiting[e.ID] {
		v.mu.Unlock()
		return
	}
	v.waiting[e.ID] = true
	v.mu.Unlock()
	go func() {
		defer func() {
			v.mu.Lock()
			delete(v.waiting, e.ID)
			v.mu.Unlock()
		}()
		_, _ = v.WaitReady(e, 5*time.Minute)
	}()
}

func (v *VBox) dial(e *store.Environment, auth ssh.AuthMethod) (*ssh.Client, error) {
	addr, err := v.addr(e)
	if err != nil {
		return nil, err
	}
	return ssh.Dial("tcp", addr, &ssh.ClientConfig{
		User:            e.SSHUser,
		Auth:            []ssh.AuthMethod{auth},
		HostKeyCallback: ssh.InsecureIgnoreHostKey(), // VM local, acessada por uma porta do loopback
		Timeout:         5 * time.Second,
	})
}

// WaitReady espera o SSH da VM aceitar a chave do app.
func (v *VBox) WaitReady(e *store.Environment, timeout time.Duration) (*ssh.Client, error) {
	deadline := time.Now().Add(timeout)
	var last error
	for {
		if c := v.client(e.ID); c != nil {
			return c, nil
		}
		if !vboxRunning(v.state(e)) {
			return nil, errors.New("a VM do VirtualBox não está ligada")
		}
		c, err := v.dial(e, ssh.PublicKeys(v.signer))
		if err == nil {
			v.mu.Lock()
			if old, ok := v.clients[e.ID]; ok {
				c.Close()
				c = old
			} else {
				v.clients[e.ID] = c
				go func(id string, c *ssh.Client) {
					_ = c.Wait()
					v.mu.Lock()
					if v.clients[id] == c {
						delete(v.clients, id)
					}
					v.mu.Unlock()
				}(e.ID, c)
			}
			v.mu.Unlock()
			return c, nil
		}
		last = err
		if strings.Contains(err.Error(), "unable to authenticate") {
			return nil, fmt.Errorf("a VM recusou a chave do app para o usuário %q: configure o acesso de novo (tela de ambientes) com a senha", e.SSHUser)
		}
		if err := v.checkSSHD(e, err); err != nil {
			return nil, err
		}
		if time.Now().After(deadline) {
			return nil, fmt.Errorf("tempo esgotado esperando o SSH da VM (o servidor SSH está instalado e ligado?): %v", last)
		}
		time.Sleep(2 * time.Second)
	}
}

// sshNoServer diz se o erro de conexão indica que nada atende na porta 22 da
// VM: o NAT do VirtualBox aceita a conexão no host e a derruba logo em seguida.
func sshNoServer(err error) bool {
	m := strings.ToLower(err.Error())
	return strings.Contains(m, "connection reset") || strings.Contains(m, "handshake failed: eof") ||
		strings.Contains(m, "connection refused")
}

// vboxSSHDGrace é quanto tempo, depois de a VM ligar, o SSH pode demorar a subir
// antes de o app concluir que não há servidor SSH instalado.
var vboxSSHDGrace = 2 * time.Minute

// checkSSHD devolve um erro claro quando a VM já está ligada há um tempo e
// ainda não há servidor SSH atendendo, em vez de esperar minutos à toa.
func (v *VBox) checkSSHD(e *store.Environment, err error) error {
	if !sshNoServer(err) {
		return nil
	}
	info := v.info(e.Image)
	if info["VMState"] != "running" {
		return nil
	}
	since, perr := time.Parse(time.RFC3339Nano, info["VMStateChangeTime"]+"Z")
	if perr != nil || time.Since(since) < vboxSSHDGrace {
		return nil
	}
	return errors.New("a VM está ligada, mas não tem servidor SSH atendendo na porta 22. " +
		"Dentro da VM, rode: sudo apt install -y openssh-server && sudo systemctl enable --now ssh " +
		"— depois clique em Acesso na tela de Ambientes")
}

// SetupAccess entra com a senha (uma vez), instala a chave do app no usuário e,
// com sudoNoPass, libera sudo sem senha para ele (o app precisa para montar as
// pastas e instalar pacotes). A senha não é guardada.
func (v *VBox) SetupAccess(e *store.Environment, password string, sudoNoPass bool, log func(string)) error {
	deadline := time.Now().Add(5 * time.Minute)
	var c *ssh.Client
	hinted := false
	for {
		var err error
		c, err = v.dial(e, ssh.Password(password))
		if err == nil {
			break
		}
		if strings.Contains(err.Error(), "unable to authenticate") {
			// talvez a chave já esteja instalada
			if k, kerr := v.dial(e, ssh.PublicKeys(v.signer)); kerr == nil {
				c = k
				break
			}
			return fmt.Errorf("usuário ou senha recusados pela VM (%s)", e.SSHUser)
		}
		if err := v.checkSSHD(e, err); err != nil {
			return err
		}
		if !hinted && sshNoServer(err) {
			hinted = true
			log("A VM ainda não responde na porta 22 do SSH; esperando ela terminar de ligar…")
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("não consegui conectar no SSH da VM (instale e ligue o openssh-server nela): %v", err)
		}
		time.Sleep(3 * time.Second)
	}
	defer c.Close()
	log("Instalando a chave do app em ~/.ssh/authorized_keys…")
	key := strings.TrimSpace(v.pubKey)
	script := `mkdir -p ~/.ssh && chmod 700 ~/.ssh && touch ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys && ` +
		`(grep -qF ` + ShellQuote(key) + ` ~/.ssh/authorized_keys || echo ` + ShellQuote(key) + ` >> ~/.ssh/authorized_keys)`
	if out, err := sshRun(c, script, ""); err != nil {
		return fmt.Errorf("instalar a chave: %v %s", err, out)
	}
	if sudoNoPass {
		log("Liberando sudo sem senha para " + e.SSHUser + " (" + vboxSudoersFile + ")…")
		line := e.SSHUser + " ALL=(ALL) NOPASSWD:ALL"
		cmd := `sudo -S -p '' sh -c ` + ShellQuote("echo "+ShellQuote(line)+" > "+vboxSudoersFile+" && chmod 440 "+vboxSudoersFile)
		if out, err := sshRun(c, cmd, password+"\n"); err != nil {
			if _, nerr := sshRun(c, "sudo -n true", ""); nerr != nil {
				return fmt.Errorf("liberar sudo (o usuário está no grupo sudo/wheel?): %v %s", err, strings.TrimSpace(out))
			}
		}
	}
	return nil
}

func sshRun(c *ssh.Client, cmd, stdin string) (string, error) {
	s, err := c.NewSession()
	if err != nil {
		return "", err
	}
	defer s.Close()
	if stdin != "" {
		s.Stdin = strings.NewReader(stdin)
	}
	out, err := s.CombinedOutput(cmd)
	return string(out), err
}

// vboxPrepareScript monta as pastas compartilhadas (vboxsf) em /workspace e
// /workspace/notes, além do PrepareScript comum. Roda com sudo.
func vboxPrepareScript(uid, gid string) string {
	opts := "uid=" + uid + ",gid=" + gid
	return PrepareScript + `modprobe vboxsf 2>/dev/null
mkdir -p /workspace
if ! grep -qs ' /workspace vboxsf' /proc/mounts || ! ls /workspace >/dev/null 2>&1; then
  umount -l /workspace 2>/dev/null
  mount -t vboxsf -o ` + opts + ` ` + vboxShareWS + ` /workspace 2>&1 || exit 3
fi
if ! grep -qs ' /workspace/notes vboxsf' /proc/mounts || ! ls /workspace/notes >/dev/null 2>&1; then
  umount -l /workspace/notes 2>/dev/null
  mkdir -p /workspace/notes
  mount -t vboxsf -o ` + opts + ` ` + vboxShareNotes + ` /workspace/notes 2>&1 || exit 4
fi
`
}

// Prepare monta o cofre e o workspace e configura instalações sem interação.
func (v *VBox) Prepare(e *store.Environment) error {
	c, err := v.WaitReady(e, 5*time.Minute)
	if err != nil {
		return err
	}
	ids, err := sshRun(c, "id -u; id -g", "")
	if err != nil {
		return err
	}
	f := strings.Fields(ids)
	if len(f) != 2 {
		return fmt.Errorf("id: %q", ids)
	}
	if _, err := strconv.Atoi(f[0]); err != nil {
		return fmt.Errorf("id: %q", ids)
	}
	out, err := sshRun(c, "sudo -n sh -c "+ShellQuote(vboxPrepareScript(f[0], f[1])), "")
	if err != nil {
		o := strings.TrimSpace(out)
		if strings.Contains(o, "sudo") && strings.Contains(o, "password") {
			return errors.New("o usuário precisa de sudo sem senha: configure o acesso de novo marcando essa opção")
		}
		return fmt.Errorf("montar as pastas compartilhadas (a VM tem os Guest Additions / o módulo vboxsf?): %s", o)
	}
	return nil
}

func (v *VBox) Target(e *store.Environment) (Target, error) {
	c, err := v.WaitReady(e, 5*time.Minute)
	if err != nil {
		return nil, err
	}
	return &vmTarget{c: c, label: e.Name}, nil
}
