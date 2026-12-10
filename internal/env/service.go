package env

import (
	"notes_lab/internal/store"
)

// Service expõe o gerenciamento de ambientes para o frontend (Wails).
type Service struct {
	m *Manager
}

func NewService(m *Manager) *Service { return &Service{m: m} }

// SystemInfo diz o que está disponível na máquina.
type SystemInfo struct {
	Docker      bool   `json:"docker"`
	DockerError string `json:"dockerError,omitempty"`
	VM          bool   `json:"vm"`
	VMError     string `json:"vmError,omitempty"`
	KVM         bool   `json:"kvm"`
	Polyglot    bool   `json:"polyglot"` // a imagem padrão já foi construída
	VBox        bool   `json:"vbox"`     // VirtualBox instalado
	VBoxError   string `json:"vboxError,omitempty"`
}

func (s *Service) System() SystemInfo {
	info := SystemInfo{KVM: s.m.VMs.KVM()}
	if err := s.m.Docker.Available(); err != nil {
		info.DockerError = err.Error()
	} else {
		info.Docker = true
		info.Polyglot = s.m.Docker.ImageExists(PolyglotImage)
	}
	if err := s.m.VMs.Available(); err != nil {
		info.VMError = err.Error()
	} else {
		info.VM = true
	}
	if err := s.m.VBox.Available(); err != nil {
		info.VBoxError = err.Error()
	} else {
		info.VBox = true
	}
	return info
}

func (s *Service) List() ([]EnvView, error) { return s.m.List() }

func (s *Service) Create(req CreateRequest) (*store.Environment, error) { return s.m.Create(req) }

func (s *Service) Start(id string) { s.m.Start(id) }

// SetInUse diz quais ambientes estão em uso na interface (nota aberta, nota ao
// lado, terminal, tela da VM): os desligados ligam, e os que ficarem sem uso
// desligam sozinhos depois de um tempo.
func (s *Service) SetInUse(ids []string) { s.m.SetInUse(ids) }
func (s *Service) Stop(id string)        { s.m.Stop(id) }

// Delete exclui o ambiente (as notas ficam no cofre).
func (s *Service) Delete(id string) error { return s.m.Delete(id) }

func (s *Service) Logs(id string) []string { return s.m.Logs(id) }

// InstallDesktop instala XFCE + login automático na VM (para ver apps gráficos como o Wireshark).
func (s *Service) InstallDesktop(id string) error { return s.m.InstallDesktop(id) }

// Console devolve o final do console serial de uma VM.
func (s *Service) Console(id string) (string, error) {
	e, err := s.m.store.GetEnv(id)
	if err != nil {
		return "", err
	}
	return s.m.VMs.Console(e, 16*1024), nil
}

type ImagePreset struct {
	Image       string `json:"image"`
	Description string `json:"description"`
}

func (s *Service) ContainerImages() []ImagePreset {
	return []ImagePreset{
		{PolyglotImage, "Padrão: Python, Node/TS, Java, Go, C/C++, SQLite, ferramentas de rede e kubectl"},
		{"python:3.13-slim", "Python 3.13"},
		{"node:24-slim", "Node.js 24 (JS/TS)"},
		{"golang:1.25", "Go 1.25"},
		{"eclipse-temurin:21", "Java 21 (JDK)"},
		{"rust:1", "Rust"},
		{"ubuntu:24.04", "Ubuntu 24.04 puro"},
		{"debian:trixie", "Debian 13 puro"},
		{"alpine:3.22", "Alpine (busybox, mínimo)"},
		{"nicolaka/netshoot", "Canivete suíço de rede (tcpdump, iperf, dig, nmap…)"},
	}
}

func (s *Service) BaseImages() []BaseImage { return s.m.VMs.BaseImages() }

// VBoxVMs lista as VMs do VirtualBox (para escolher uma como ambiente).
func (s *Service) VBoxVMs() ([]VBoxVM, error) { return s.m.VBox.List() }

// ShowScreen abre a tela de uma VM do VirtualBox (janela do VirtualBox).
func (s *Service) ShowScreen(id string) error { return s.m.ShowScreen(id) }

// SetupVBoxAccess instala de novo a chave do app numa VM do VirtualBox, com a senha do usuário.
func (s *Service) SetupVBoxAccess(id, user, password string, sudoNoPass bool) error {
	return s.m.SetupVBoxAccess(id, user, password, sudoNoPass)
}

// BuildPolyglot (re)constrói a imagem padrão, enviando o log em "env:log" com envId "polyglot".
func (s *Service) BuildPolyglot() {
	const id = "polyglot"
	s.m.setBusy(id, StatusProvisioning, "")
	go func() {
		err := s.m.Docker.BuildPolyglot(s.m.logger(id))
		if err != nil {
			s.m.Log(id, "Erro: "+err.Error())
		} else {
			s.m.Log(id, "Imagem "+PolyglotImage+" pronta.")
		}
		s.m.setBusy(id, "", errString(err))
	}()
}

// LabSubnet mostra ao usuário qual sub-rede uma rede de laboratório de VMs usa.
func (s *Service) LabSubnet(network string) string {
	if network == "" {
		return ""
	}
	return LabSubnet(slug(network)) + ".0/24"
}
