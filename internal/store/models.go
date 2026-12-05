package store

// Tipos de ambiente.
const (
	KindContainer = "container"
	KindVM        = "vm"   // VM QEMU criada pelo app (versões anteriores)
	KindVBox      = "vbox" // VM que já existe no VirtualBox
)

// Environment é um container Docker ou uma VM. Toda nota pertence a exatamente
// um ambiente e vive dentro dele, em /workspace/notes (um diretório do host
// montado no container/VM, então as notas sobrevivem ao ambiente).
type Environment struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Kind      string `json:"kind"`      // container | vm | vbox
	Image     string `json:"image"`     // imagem Docker, id da imagem base da VM ou UUID da VM do VirtualBox
	Network   string `json:"network"`   // rede de laboratório compartilhada (opcional)
	IP        string `json:"ip"`        // IP fixo da VM na rede de laboratório
	CPUs      int    `json:"cpus"`      // só VM
	MemoryMB  int    `json:"memoryMb"`  // só VM
	DiskGB    int    `json:"diskGb"`    // só VM
	NetAdmin  bool   `json:"netAdmin"`  // container com CAP_NET_ADMIN/NET_RAW
	Workspace string `json:"workspace"` // nome do diretório em <dados>/workspaces
	IsDefault bool   `json:"isDefault"` // o ambiente "main", que não pode ser excluído
	SSHUser   string `json:"sshUser"`   // VirtualBox: usuário da VM usado pelo app (SSH)
	SSHPort   int    `json:"sshPort"`   // VirtualBox: porta no host encaminhada para o SSH da VM (NAT)
	CreatedAt string `json:"createdAt"`
}

// LegacyNote é uma nota da versão antiga, guardada no SQLite (blocos em JSON e
// ligação N:N com ambientes). Só é lida para migrar para arquivos .md.
type LegacyNote struct {
	ID        string
	Title     string
	Blocks    string // JSON
	EnvIDs    []string
	UpdatedAt string
}
