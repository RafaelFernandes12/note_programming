// Package config resolve os diretórios onde o app guarda dados.
package config

import (
	"os"
	"path/filepath"
)

// Paths agrupa os caminhos usados pelo app. Tudo fica embaixo de Root, que por
// padrão é ~/.local/share/notes_lab (ou $NOTES_LAB_HOME, se definido).
type Paths struct {
	Root   string // diretório base
	DB     string // banco SQLite com os ambientes
	VMs    string // um subdiretório por VM (disco, cloud-init, pid, logs)
	Images string // imagens base de VM baixadas (cloud images)
	SSHKey string // chave privada usada para acessar as VMs
	// Workspaces tem um diretório por ambiente, montado em /workspace dentro do
	// container/VM (arquivos do ambiente que sobrevivem a ele).
	Workspaces string
	// Vault é o cofre de notas: uma pasta só, com pastas e arquivos de verdade
	// (como no Obsidian), montada em /workspace/notes em todos os ambientes.
	Vault string
}

func Load() (Paths, error) {
	root := os.Getenv("NOTES_LAB_HOME")
	if root == "" {
		base := os.Getenv("XDG_DATA_HOME")
		if base == "" {
			home, err := os.UserHomeDir()
			if err != nil {
				return Paths{}, err
			}
			base = filepath.Join(home, ".local", "share")
		}
		root = filepath.Join(base, "notes_lab")
	}
	p := Paths{
		Root:   root,
		DB:     filepath.Join(root, "notes.db"),
		VMs:    filepath.Join(root, "vms"),
		Images: filepath.Join(root, "images"),
		SSHKey: filepath.Join(root, "id_ed25519"),

		Workspaces: filepath.Join(root, "workspaces"),
		Vault:      filepath.Join(root, "vault"),
	}
	if v := os.Getenv("NOTES_LAB_VAULT"); v != "" {
		p.Vault = v
	}
	for _, dir := range []string{p.Root, p.VMs, p.Images, p.Workspaces, p.Vault} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return Paths{}, err
		}
	}
	return p, nil
}
