package env

import (
	"errors"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"notes_lab/internal/bus"
	"notes_lab/internal/config"
	"notes_lab/internal/store"
)

// DefaultEnvName é o nome do ambiente padrão, onde ficam as notas que não
// foram criadas num ambiente específico.
const DefaultEnvName = "main"

var ErrNotRunning = errors.New("o ambiente está desligado")

// Status possíveis de um ambiente, como o frontend os vê.
const (
	StatusStopped      = "stopped"
	StatusRunning      = "running"
	StatusBooting      = "booting" // VM ligada, esperando o SSH
	StatusProvisioning = "provisioning"
	StatusStarting     = "starting"
	StatusStopping     = "stopping"
	StatusDeleting     = "deleting"
	StatusError        = "error"
)

// EnvView é o ambiente com o estado atual, para a interface.
type EnvView struct {
	store.Environment
	Status string `json:"status"`
	Error  string `json:"error,omitempty"`
	Subnet string `json:"subnet,omitempty"`
	Dir    string `json:"dir,omitempty"`
	// WorkspacePath é o diretório do host montado em /workspace.
	WorkspacePath string `json:"workspacePath"`
	// Notice explica algo que o usuário precisa fazer (ex.: reiniciar a VM).
	Notice string `json:"notice,omitempty"`
	// Desktop: a VM tem interface gráfica instalada (XFCE).
	Desktop bool `json:"desktop"`
	// VirtualBox: nome e sistema da VM lá (podem mudar no VirtualBox).
	VBoxName string `json:"vboxName,omitempty"`
	VBoxOS   string `json:"vboxOs,omitempty"`
	// KeepOn: ligado pela tela de ambientes; não desliga sozinho.
	KeepOn bool `json:"keepOn"`
	// HeldOff: desligado pelo botão Desligar; não religa sozinho por estar em uso.
	HeldOff bool `json:"heldOff"`
}

// Hooks ligam o ciclo de vida dos ambientes às notas (pacote vault), sem
// dependência direta entre os pacotes.
type Hooks struct {
	// Added: ambiente conhecido (na inicialização ou recém-criado).
	Added func(e *store.Environment, workspace string)
	// Removing: o ambiente vai ser excluído (as notas ficam no cofre; as com
	// env: dele passam a rodar no main).
	Removing func(e *store.Environment)
}

type busyState struct {
	status string
	err    string
}

// Manager concentra a lógica de ambientes; Service só a expõe para o Wails.
type Manager struct {
	store  *store.Store
	bus    *bus.Bus
	paths  config.Paths
	Docker *Docker
	VMs    *VMs
	VBox   *VBox
	hooks  Hooks

	mu   sync.Mutex
	busy map[string]busyState
	logs map[string][]string
	// serializa operações de ciclo de vida por ambiente
	locks map[string]*sync.Mutex
	// ambientes já preparados (apt sem interação, /workspace montado) desde que ligaram
	prepared  map[string]bool
	defaultID string
	// VMs instalando a interface gráfica (não segura o lock: dá para rodar notas enquanto isso)
	installing map[string]bool

	// NoAutoProvision: não cria o container do main sozinho na inicialização (testes).
	NoAutoProvision bool

	// liga/desliga automático (autopower.go)
	power powerState
}

func NewManager(st *store.Store, b *bus.Bus, d *Docker, v *VMs, vb *VBox, paths config.Paths) *Manager {
	d.Vault = paths.Vault
	m := &Manager{store: st, bus: b, paths: paths, Docker: d, VMs: v, VBox: vb,
		busy: map[string]busyState{}, logs: map[string][]string{}, locks: map[string]*sync.Mutex{}, prepared: map[string]bool{}, installing: map[string]bool{}}
	m.power.init()
	return m
}

// VaultPath é a pasta do cofre de notas no host (montada em /workspace/notes).
func (m *Manager) VaultPath() string { return m.paths.Vault }

func (m *Manager) SetHooks(h Hooks) { m.hooks = h }

// Get devolve o ambiente salvo.
func (m *Manager) Get(id string) (*store.Environment, error) { return m.store.GetEnv(id) }

// DefaultID é o id do ambiente main.
func (m *Manager) DefaultID() string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.defaultID
}

// WorkspacePath é o diretório do host montado em /workspace no ambiente.
func (m *Manager) WorkspacePath(e *store.Environment) string {
	return filepath.Join(m.paths.Workspaces, e.Workspace)
}

// Init garante o ambiente main, dá um workspace aos ambientes antigos e avisa
// os hooks de todos os ambientes. Chamado uma vez na inicialização.
func (m *Manager) Init() error {
	def, err := m.ensureDefault()
	if err != nil {
		return err
	}
	m.mu.Lock()
	m.defaultID = def.ID
	m.mu.Unlock()
	// cria o container do main se ainda não existe (primeira execução, ou se a
	// criação foi interrompida quando o app fechou)
	if !m.NoAutoProvision && def.Kind == store.KindContainer && m.Docker.Available() == nil &&
		!m.Docker.Exists(def) && !m.Docker.Legacy(def) {
		m.async(def.ID, StatusProvisioning, func(e *store.Environment, log func(string)) error {
			log("Criando o ambiente padrão main (container com a imagem " + e.Image + ")…")
			return m.Docker.Create(e, m.WorkspacePath(e), log)
		})
	}
	// arquivos criados como root nos containers continuam editáveis pelo app
	if marker := filepath.Join(m.paths.Vault, ".notes-lab", "acl"); !fileExists(marker) {
		applyACL(m.paths.Vault)
		_ = os.MkdirAll(filepath.Dir(marker), 0o755)
		_ = os.WriteFile(marker, nil, 0o644)
	}
	envs, err := m.store.ListEnvs()
	if err != nil {
		return err
	}
	for i := range envs {
		e := &envs[i]
		if err := m.ensureWorkspace(e); err != nil {
			return fmt.Errorf("workspace de %s: %w", e.Name, err)
		}
		if m.hooks.Added != nil {
			m.hooks.Added(e, m.WorkspacePath(e))
		}
	}
	return nil
}

// ensureDefault cria o container main (imagem polyglot) se ainda não existir.
// Um ambiente do usuário que já se chame "main" é renomeado.
func (m *Manager) ensureDefault() (*store.Environment, error) {
	if d, err := m.store.DefaultEnv(); err == nil {
		return d, nil
	} else if !errors.Is(err, store.ErrNotFound) {
		return nil, err
	}
	if other, err := m.store.GetEnvByName(DefaultEnvName); err == nil {
		base := DefaultEnvName + "-" + other.Kind
		name := base
		for i := 2; ; i++ {
			if _, err := m.store.GetEnvByName(name); errors.Is(err, store.ErrNotFound) {
				break
			}
			name = fmt.Sprintf("%s-%d", base, i)
		}
		log.Printf("ambiente %q renomeado para %q (o nome main é do ambiente padrão)", other.Name, name)
		other.Name = name
		if err := m.store.UpdateEnv(other); err != nil {
			return nil, err
		}
	}
	e := &store.Environment{Name: DefaultEnvName, Kind: store.KindContainer, Image: PolyglotImage, IsDefault: true}
	if err := m.ensureWorkspace(e); err != nil {
		return nil, err
	}
	if err := m.store.InsertEnv(e); err != nil {
		return nil, err
	}
	return e, nil
}

// ensureWorkspace escolhe o diretório do workspace (se o ambiente ainda não
// tiver) e o cria, com uma ACL padrão que dá ao usuário do app acesso aos
// arquivos criados como root dentro do container.
func (m *Manager) ensureWorkspace(e *store.Environment) error {
	fresh := e.Workspace == ""
	if fresh {
		base := slug(e.Name)
		name := base
		for i := 2; ; i++ {
			if _, err := os.Lstat(filepath.Join(m.paths.Workspaces, name)); os.IsNotExist(err) {
				break
			}
			name = fmt.Sprintf("%s-%d", base, i)
		}
		e.Workspace = name
		if e.ID != "" {
			if err := m.store.UpdateEnv(e); err != nil {
				return err
			}
		}
	}
	ws := m.WorkspacePath(e)
	if err := os.MkdirAll(filepath.Join(ws, "notes"), 0o755); err != nil {
		return err
	}
	if fresh {
		applyACL(ws)
	}
	return nil
}

// applyACL: arquivos criados no workspace (inclusive como root, pelo container)
// herdam permissão de leitura e escrita para o usuário que roda o app.
func applyACL(dir string) {
	uid := fmt.Sprint(os.Getuid())
	if out, err := exec.Command("setfacl", "-R", "-m", "u:"+uid+":rwX,d:u:"+uid+":rwX", dir).CombinedOutput(); err != nil {
		log.Printf("setfacl em %s: %v %s (arquivos criados como root no container podem ficar só leitura)", dir, err, strings.TrimSpace(string(out)))
	}
}

// FixPerms devolve ao usuário do app um caminho do cofre criado como root
// dentro de um container (chamado pelo vault quando uma escrita falha). Usa
// qualquer container ligado: o cofre está montado em todos.
func (m *Manager) FixPerms(rel string) error {
	envs, err := m.store.ListEnvs()
	if err != nil {
		return err
	}
	st := m.Docker.Statuses()
	for i := range envs {
		e := &envs[i]
		if e.Kind != store.KindContainer || st[e.ID] != "running" || m.Docker.Outdated(e) {
			continue
		}
		p := notesMount + "/" + strings.TrimPrefix(rel, "/")
		_, err = m.Docker.Exec(e, fmt.Sprintf("chown -R %d:%d %s", os.Getuid(), os.Getgid(), ShellQuote(p)))
		return err
	}
	return ErrNotRunning
}

func fileExists(p string) bool {
	_, err := os.Stat(p)
	return err == nil
}

func (m *Manager) lock(id string) *sync.Mutex {
	m.mu.Lock()
	defer m.mu.Unlock()
	l, ok := m.locks[id]
	if !ok {
		l = &sync.Mutex{}
		m.locks[id] = l
	}
	return l
}

func (m *Manager) setBusy(id, status, errMsg string) {
	m.mu.Lock()
	if status == "" && errMsg == "" {
		delete(m.busy, id)
	} else {
		m.busy[id] = busyState{status: status, err: errMsg}
	}
	m.mu.Unlock()
	m.bus.Emit("env:changed", id)
}

// Log guarda a linha no histórico do ambiente e a envia ao frontend.
func (m *Manager) Log(id, line string) {
	m.mu.Lock()
	l := append(m.logs[id], line)
	if len(l) > 500 {
		l = l[len(l)-500:]
	}
	m.logs[id] = l
	m.mu.Unlock()
	m.bus.Emit("env:log", map[string]string{"envId": id, "line": line})
}

func (m *Manager) Logs(id string) []string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return append([]string{}, m.logs[id]...)
}

func (m *Manager) logger(id string) func(string) { return func(s string) { m.Log(id, s) } }

func (m *Manager) List() ([]EnvView, error) {
	envs, err := m.store.ListEnvs()
	if err != nil {
		return nil, err
	}
	var dockerStatus map[string]string
	out := make([]EnvView, 0, len(envs))
	for i := range envs {
		e := &envs[i]
		v := EnvView{Environment: *e, WorkspacePath: m.WorkspacePath(e), KeepOn: m.KeepOn(e.ID), HeldOff: m.HeldOff(e.ID)}
		if e.Kind == store.KindContainer {
			if dockerStatus == nil {
				dockerStatus = m.Docker.Statuses()
			}
			if dockerStatus[e.ID] == "running" {
				v.Status = StatusRunning
			} else {
				v.Status = StatusStopped
			}
		} else if e.Kind == store.KindVBox {
			info := m.VBox.info(e.Image)
			v.VBoxName, v.VBoxOS = info["name"], info["ostype"]
			switch {
			case info["VMState"] == "" && !m.VBox.registered(e.Image):
				v.Notice = "Esta VM não existe mais no VirtualBox."
			case info["nic1"] != "nat":
				v.Notice = "A primeira placa de rede da VM não é NAT: o app usa o IP informado pelos Guest Additions (porta 22)."
			}
			v.Status = m.VBox.Status(e)
			v.Desktop = true
		} else {
			v.Desktop = m.VMs.HasDesktop(e)
			if !m.VMs.HasWorkspace(e) || !m.VMs.HasDisplay(e) {
				v.Notice = "Desligue e ligue a VM para montar o cofre de notas e ativar a tela (ela foi ligada por uma versão anterior do app)."
			}
			v.Status = m.VMs.Status(e)
			v.Environment.SSHPort = m.VMs.SSHPort(e) // porta desta vez (QEMU escolhe a cada boot)
			v.Dir = m.VMs.Dir(e)
			if e.Network != "" {
				v.Subnet = LabSubnet(e.Network) + ".0/24"
			}
		}
		m.mu.Lock()
		if m.installing[e.ID] {
			v.Status = StatusProvisioning
		}
		if b, ok := m.busy[e.ID]; ok {
			if b.status != "" {
				v.Status = b.status
			}
			v.Error = b.err
		}
		m.mu.Unlock()
		out = append(out, v)
	}
	return out, nil
}

// CreateRequest são os dados do formulário de novo ambiente.
type CreateRequest struct {
	Name     string `json:"name"`
	Kind     string `json:"kind"`
	Image    string `json:"image"`
	Network  string `json:"network"`
	IP       string `json:"ip"`
	CPUs     int    `json:"cpus"`
	MemoryMB int    `json:"memoryMb"`
	DiskGB   int    `json:"diskGb"`
	NetAdmin bool   `json:"netAdmin"`
	Desktop  bool   `json:"desktop"` // VM: instalar a interface gráfica (XFCE) depois do primeiro boot
	// VirtualBox: VM existente (UUID), usuário e senha (só para instalar a chave do
	// app; não é guardada) e se libera sudo sem senha para esse usuário.
	VBoxUUID    string `json:"vboxUuid"`
	SSHUser     string `json:"sshUser"`
	SSHPassword string `json:"sshPassword"`
	SudoNoPass  bool   `json:"sudoNoPass"`
}

func (m *Manager) Create(req CreateRequest) (*store.Environment, error) {
	e := &store.Environment{
		Name:     strings.TrimSpace(req.Name),
		Kind:     req.Kind,
		Image:    strings.TrimSpace(req.Image),
		Network:  slugOrEmpty(req.Network),
		IP:       strings.TrimSpace(req.IP),
		CPUs:     req.CPUs,
		MemoryMB: req.MemoryMB,
		DiskGB:   req.DiskGB,
		NetAdmin: req.NetAdmin,
	}
	if e.Name == "" {
		return nil, errors.New("dê um nome ao ambiente")
	}
	switch e.Kind {
	case store.KindContainer:
		if e.Image == "" {
			e.Image = PolyglotImage
		}
		if err := m.Docker.Available(); err != nil {
			return nil, err
		}
	case store.KindVM:
		if err := m.VMs.Available(); err != nil {
			return nil, err
		}
		if e.Image == "" {
			e.Image = baseImages[0].ID
		}
		e.CPUs = clamp(e.CPUs, 1, 2, 16)
		e.MemoryMB = clamp(e.MemoryMB, 512, 2048, 65536)
		e.DiskGB = clamp(e.DiskGB, 5, 20, 500)
		if e.Network != "" {
			ip, err := m.labIP(e)
			if err != nil {
				return nil, err
			}
			e.IP = ip
		} else {
			e.IP = ""
		}
	case store.KindVBox:
		if err := m.VBox.Available(); err != nil {
			return nil, err
		}
		e.Image = strings.TrimSpace(req.VBoxUUID)
		e.SSHUser = strings.TrimSpace(req.SSHUser)
		if e.Image == "" || !m.VBox.Exists(e) {
			return nil, errors.New("escolha uma VM do VirtualBox")
		}
		if e.SSHUser == "" {
			return nil, errors.New("informe o usuário da VM (para o app entrar por SSH)")
		}
		envs, _ := m.store.ListEnvs()
		for _, o := range envs {
			if o.Kind == store.KindVBox && o.Image == e.Image {
				return nil, fmt.Errorf("essa VM já é o ambiente %q", o.Name)
			}
		}
		port, err := freePort()
		if err != nil {
			return nil, err
		}
		e.SSHPort = port
	default:
		return nil, fmt.Errorf("tipo de ambiente inválido: %q", e.Kind)
	}
	if _, err := m.store.GetEnvByName(e.Name); err == nil {
		return nil, fmt.Errorf("já existe um ambiente chamado %q", e.Name)
	}
	if err := m.ensureWorkspace(e); err != nil {
		return nil, err
	}
	if err := m.store.InsertEnv(e); err != nil {
		return nil, err
	}
	if m.hooks.Added != nil {
		m.hooks.Added(e, m.WorkspacePath(e))
	}
	m.async(e.ID, StatusProvisioning, func(e *store.Environment, log func(string)) error {
		if e.Kind == store.KindContainer {
			return m.Docker.Create(e, m.WorkspacePath(e), log)
		}
		if e.Kind == store.KindVBox {
			return m.setupVBox(e, req.SSHPassword, req.SudoNoPass, log)
		}
		if err := m.VMs.Create(e, log); err != nil {
			return err
		}
		if err := m.VMs.Start(e, m.WorkspacePath(e), log); err != nil {
			return err
		}
		if req.Desktop {
			go func() { _ = m.InstallDesktop(e.ID) }()
		}
		return nil
	})
	return e, nil
}

// labIP valida o IP pedido ou escolhe o próximo livre na sub-rede da rede de laboratório.
func (m *Manager) labIP(e *store.Environment) (string, error) {
	subnet := LabSubnet(e.Network)
	envs, err := m.store.ListEnvs()
	if err != nil {
		return "", err
	}
	used := map[string]bool{}
	for _, o := range envs {
		if o.Kind == store.KindVM && strings.EqualFold(o.Network, e.Network) {
			used[o.IP] = true
		}
	}
	if e.IP != "" {
		if !strings.HasPrefix(e.IP, subnet+".") {
			return "", fmt.Errorf("o IP precisa estar na sub-rede %s.0/24 da rede %q", subnet, e.Network)
		}
		if used[e.IP] {
			return "", fmt.Errorf("o IP %s já é usado por outra VM da rede", e.IP)
		}
		return e.IP, nil
	}
	for i := 11; i < 255; i++ {
		ip := fmt.Sprintf("%s.%d", subnet, i)
		if !used[ip] {
			return ip, nil
		}
	}
	return "", errors.New("sub-rede cheia")
}

// async roda uma operação de ciclo de vida em segundo plano, com estado "ocupado".
func (m *Manager) async(id, status string, fn func(e *store.Environment, log func(string)) error) {
	m.setBusy(id, status, "")
	go func() {
		l := m.lock(id)
		l.Lock()
		defer l.Unlock()
		e, err := m.store.GetEnv(id)
		if err == nil {
			err = fn(e, m.logger(id))
		}
		if err != nil {
			m.Log(id, "Erro: "+err.Error())
			m.setBusy(id, "", err.Error())
			return
		}
		m.setBusy(id, "", "")
	}()
}

// Start liga o ambiente a pedido do usuário (tela de ambientes): ele fica
// "fixado" e não é desligado sozinho quando nenhuma nota o usa.
func (m *Manager) Start(id string) {
	m.power.hold(id, false)
	m.power.pin(id, true)
	m.start(id)
}

func (m *Manager) start(id string) {
	m.async(id, StatusStarting, func(e *store.Environment, log func(string)) error {
		m.unprepare(id)
		if e.Kind == store.KindContainer {
			return m.startContainer(e, log)
		}
		if e.Kind == store.KindVBox {
			return m.VBox.Start(e, m.WorkspacePath(e), log)
		}
		return m.VMs.Start(e, m.WorkspacePath(e), log)
	})
}

// setupVBox liga a VM do VirtualBox, instala a chave do app (com a senha, se
// veio) e monta as pastas.
func (m *Manager) setupVBox(e *store.Environment, password string, sudoNoPass bool, log func(string)) error {
	if err := m.VBox.Start(e, m.WorkspacePath(e), log); err != nil {
		return err
	}
	if password != "" {
		log("Entrando na VM com a senha de " + e.SSHUser + " (só desta vez)…")
		if err := m.VBox.SetupAccess(e, password, sudoNoPass, log); err != nil {
			return err
		}
	}
	log("Montando o cofre em /workspace/notes…")
	m.unprepare(e.ID)
	if err := m.VBox.Prepare(e); err != nil {
		return err
	}
	m.mu.Lock()
	m.prepared[e.ID] = true
	m.mu.Unlock()
	log("Pronto: a VM é um ambiente do app.")
	return nil
}

// SetupVBoxAccess refaz a configuração de acesso de uma VM do VirtualBox
// (instala a chave com a senha), por exemplo se o usuário ou a senha mudaram.
func (m *Manager) SetupVBoxAccess(id, user, password string, sudoNoPass bool) error {
	e, err := m.store.GetEnv(id)
	if err != nil {
		return err
	}
	if e.Kind != store.KindVBox {
		return errors.New("só para VMs do VirtualBox")
	}
	if u := strings.TrimSpace(user); u != "" && u != e.SSHUser {
		e.SSHUser = u
		if err := m.store.UpdateEnv(e); err != nil {
			return err
		}
		m.VBox.dropClient(e.ID)
	}
	m.async(id, StatusProvisioning, func(e *store.Environment, log func(string)) error {
		return m.setupVBox(e, password, sudoNoPass, log)
	})
	return nil
}

// ShowScreen abre a tela de uma VM do VirtualBox na janela do próprio VirtualBox.
func (m *Manager) ShowScreen(id string) error {
	e, err := m.store.GetEnv(id)
	if err != nil {
		return err
	}
	if e.Kind != store.KindVBox {
		return errors.New("só para VMs do VirtualBox")
	}
	m.unprepare(id)
	return m.VBox.ShowScreen(e, m.WorkspacePath(e))
}

// startContainer liga o container, migrando antes o da versão antiga.
func (m *Manager) startContainer(e *store.Environment, log func(string)) error {
	if m.Docker.Legacy(e) {
		img, err := m.Docker.Migrate(e, m.WorkspacePath(e), log)
		if err != nil {
			return err
		}
		e.Image = img
		if err := m.store.UpdateEnv(e); err != nil {
			return err
		}
		applyACL(m.WorkspacePath(e))
	}
	if m.Docker.Outdated(e) {
		img, err := m.Docker.Upgrade(e, m.WorkspacePath(e), log)
		if err != nil {
			return err
		}
		e.Image = img
		return m.store.UpdateEnv(e)
	}
	return m.Docker.Start(e, m.WorkspacePath(e), log)
}

func (m *Manager) unprepare(id string) {
	m.mu.Lock()
	delete(m.prepared, id)
	m.mu.Unlock()
}

// Stop desliga o ambiente a pedido do usuário (tira a fixação). Ele não religa
// sozinho por estar aberto numa nota: só ao rodar um bloco, abrir um terminal
// ou clicar em Ligar.
func (m *Manager) Stop(id string) {
	m.power.pin(id, false)
	m.power.hold(id, true)
	m.stop(id)
}

func (m *Manager) stop(id string) {
	m.async(id, StatusStopping, func(e *store.Environment, log func(string)) error {
		m.unprepare(id)
		if e.Kind == store.KindContainer {
			return m.Docker.Stop(e)
		}
		log("Desligando a VM…")
		if e.Kind == store.KindVBox {
			return m.VBox.Stop(e)
		}
		return m.VMs.Stop(e)
	})
}

// suspend é o desligamento automático: VMs do VirtualBox têm o estado salvo
// (voltam em segundos); o resto desliga.
func (m *Manager) suspend(id string) {
	e, err := m.store.GetEnv(id)
	if err != nil || e.Kind != store.KindVBox {
		m.stop(id)
		return
	}
	m.async(id, StatusStopping, func(e *store.Environment, log func(string)) error {
		m.unprepare(id)
		log("Suspendendo a VM (o estado é salvo no VirtualBox)…")
		return m.VBox.Suspend(e)
	})
}

// Delete exclui o ambiente e o workspace dele. As notas ficam no cofre (as
// com env: dele passam a rodar no main). O main não pode ser excluído.
func (m *Manager) Delete(id string) error {
	e, err := m.store.GetEnv(id)
	if err != nil {
		return err
	}
	if e.IsDefault {
		return errors.New("o ambiente main é o padrão e não pode ser excluído")
	}
	m.setBusy(id, StatusDeleting, "")
	go func() {
		l := m.lock(id)
		l.Lock()
		defer l.Unlock()
		if m.hooks.Removing != nil {
			m.hooks.Removing(e)
		}
		switch e.Kind {
		case store.KindContainer:
			err = m.Docker.Remove(e)
		case store.KindVBox:
			err = m.VBox.Remove(e) // a VM continua no VirtualBox
		default:
			err = m.VMs.Remove(e)
		}
		if err != nil {
			m.setBusy(id, "", err.Error())
			return
		}
		if err := os.RemoveAll(m.WorkspacePath(e)); err != nil {
			log.Printf("apagar workspace de %s: %v", e.Name, err)
		}
		if err := m.store.DeleteEnv(id); err != nil {
			m.setBusy(id, "", err.Error())
			return
		}
		m.mu.Lock()
		delete(m.logs, id)
		delete(m.prepared, id)
		m.mu.Unlock()
		m.setBusy(id, "", "")
	}()
	return nil
}

// InstallDesktop instala a interface gráfica (XFCE) numa VM, em segundo plano.
func (m *Manager) InstallDesktop(id string) error {
	e, err := m.store.GetEnv(id)
	if err != nil {
		return err
	}
	if e.Kind != store.KindVM {
		return errors.New("só VMs têm interface gráfica")
	}
	m.mu.Lock()
	if m.installing[id] {
		m.mu.Unlock()
		return errors.New("a instalação já está em andamento")
	}
	m.installing[id] = true
	m.mu.Unlock()
	m.setBusy(id, "", "")
	go func() {
		log := m.logger(id)
		if m.VMs.Status(e) == StatusStopped {
			l := m.lock(id)
			l.Lock()
			err = m.VMs.Start(e, m.WorkspacePath(e), log)
			l.Unlock()
		}
		if err == nil {
			log("Instalando a interface gráfica (XFCE) na VM…")
			err = m.VMs.InstallDesktop(e, log)
		}
		m.mu.Lock()
		delete(m.installing, id)
		m.mu.Unlock()
		if err != nil {
			log("Erro: " + err.Error())
		}
		m.setBusy(id, "", errString(err))
	}()
	return nil
}

// RunningTarget devolve o alvo só se o ambiente já estiver ligado (não liga).
func (m *Manager) RunningTarget(id string) (Target, *store.Environment, error) {
	e, err := m.store.GetEnv(id)
	if err != nil {
		return nil, nil, err
	}
	if e.Kind == store.KindContainer {
		if m.Docker.Statuses()[e.ID] != "running" || m.Docker.Legacy(e) {
			return nil, e, ErrNotRunning
		}
		return m.Docker.Target(e), e, nil
	}
	if e.Kind == store.KindVBox {
		if m.VBox.Status(e) != StatusRunning {
			return nil, e, ErrNotRunning
		}
		t, err := m.VBox.Target(e)
		return t, e, err
	}
	if m.VMs.Status(e) != StatusRunning {
		return nil, e, ErrNotRunning
	}
	t, err := m.VMs.Target(e)
	return t, e, err
}

// Ensure garante que o ambiente está ligado e pronto, e devolve o alvo de execução.
func (m *Manager) Ensure(id string, log func(string)) (Target, *store.Environment, error) {
	m.power.hold(id, false) // rodar um bloco ou abrir um terminal vale como "ligar"
	l := m.lock(id)
	l.Lock()
	locked := true
	defer func() {
		if locked {
			l.Unlock()
		}
	}()
	e, err := m.store.GetEnv(id)
	if err != nil {
		return nil, nil, fmt.Errorf("ambiente não encontrado")
	}
	both := func(s string) { m.Log(id, s); log(s) }
	if e.Kind == store.KindContainer {
		if m.Docker.Legacy(e) || m.Docker.Statuses()[e.ID] != "running" || m.Docker.Outdated(e) {
			log("Ligando o container " + e.Name + "…")
			m.setBusy(id, StatusStarting, "")
			m.unprepare(id)
			err := m.startContainer(e, both)
			m.setBusy(id, "", errString(err))
			if err != nil {
				return nil, nil, err
			}
		}
		m.prepare(e, both)
		return m.Docker.Target(e), e, nil
	}
	if e.Kind == store.KindVBox {
		if m.VBox.Status(e) == StatusStopped {
			m.setBusy(id, StatusStarting, "")
			m.unprepare(id)
			err := m.VBox.Start(e, m.WorkspacePath(e), both)
			m.setBusy(id, "", errString(err))
			if err != nil {
				return nil, nil, err
			}
		}
		if m.VBox.Status(e) != StatusRunning {
			log("Esperando o SSH da VM…")
		}
		l.Unlock()
		locked = false
		t, err := m.VBox.Target(e)
		m.bus.Emit("env:changed", id)
		if err == nil {
			m.prepare(e, both)
		}
		return t, e, err
	}
	if m.VMs.Status(e) != StatusStopped && !m.VMs.HasWorkspace(e) {
		log("Reiniciando a VM " + e.Name + " para montar o cofre de notas em /workspace/notes…")
		m.setBusy(id, StatusStopping, "")
		err := m.VMs.Stop(e)
		m.setBusy(id, "", errString(err))
		if err != nil {
			return nil, nil, err
		}
	}
	if m.VMs.Status(e) == StatusStopped {
		log("Ligando a VM " + e.Name + "…")
		m.setBusy(id, StatusStarting, "")
		m.unprepare(id)
		err := m.VMs.Start(e, m.WorkspacePath(e), both)
		m.setBusy(id, "", errString(err))
		if err != nil {
			return nil, nil, err
		}
	}
	if m.VMs.Status(e) != StatusRunning {
		log("Esperando a VM terminar o boot (cloud-init + SSH)…")
	}
	// a espera pelo SSH pode levar minutos: solta o lock para permitir desligar/excluir
	l.Unlock()
	locked = false
	t, err := m.VMs.Target(e)
	m.bus.Emit("env:changed", id)
	if err == nil {
		m.prepare(e, both)
	}
	return t, e, err
}

// prepare configura o ambiente uma vez por boot (apt sem interação; nas VMs,
// também monta o /workspace). Falhas viram avisos, não impedem o uso.
func (m *Manager) prepare(e *store.Environment, log func(string)) {
	m.mu.Lock()
	done := m.prepared[e.ID]
	m.mu.Unlock()
	if done {
		return
	}
	var err error
	if e.Kind == store.KindContainer {
		_, err = m.Docker.Exec(e, PrepareScript)
	} else if e.Kind == store.KindVBox {
		err = m.VBox.Prepare(e)
	} else if !m.VMs.HasWorkspace(e) {
		log("Aviso: esta VM foi ligada por uma versão anterior do app e não tem o cofre de notas em /workspace/notes. Desligue e ligue a VM.")
		return
	} else {
		err = m.VMs.Prepare(e)
	}
	if err != nil {
		log("Aviso: não foi possível preparar o ambiente: " + err.Error())
		return
	}
	m.mu.Lock()
	m.prepared[e.ID] = true
	m.mu.Unlock()
}

func errString(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}

func clamp(v, lo, def, hi int) int {
	if v == 0 {
		return def
	}
	return min(max(v, lo), hi)
}

func slugOrEmpty(s string) string {
	if strings.TrimSpace(s) == "" {
		return ""
	}
	return slug(s)
}

// WaitStatus é usado pelos testes de integração.
func (m *Manager) WaitStatus(id string, want string, timeout time.Duration) error {
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		envs, _ := m.List()
		for _, e := range envs {
			if e.ID == id && e.Status == want {
				return nil
			}
			if e.ID == id && e.Error != "" {
				return errors.New(e.Error)
			}
		}
		time.Sleep(time.Second)
	}
	return fmt.Errorf("timeout esperando status %s", want)
}
