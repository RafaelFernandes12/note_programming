// Package notes expõe o cofre de notas (pastas e arquivos de verdade, montado em
// /workspace/notes em todos os ambientes), os links entre notas e o grafo.
package notes

import (
	"notes_lab/internal/vault"
)

type Service struct {
	v *vault.Vault
}

func NewService(v *vault.Vault) *Service { return &Service{v: v} }

func (s *Service) List() []vault.NoteSummary { return s.v.List() }

// Folders lista as pastas do cofre (inclusive vazias).
func (s *Service) Folders() []string { return s.v.Folders() }

// Files lista os arquivos do cofre que não são notas (imagens, PDFs, código…).
func (s *Service) Files() []string { return s.v.Files() }

func (s *Service) Get(id string) (*vault.Note, error) { return s.v.Get(id) }

// Create cria uma nota vazia na pasta. envID "" = o ambiente mais usado na pasta (ou o main).
func (s *Service) Create(folder, title, envID string) (*vault.Note, error) {
	return s.v.Create(folder, title, envID)
}

// Open abre a nota pelo título e a cria se não existir (clique num [[link]]),
// na pasta e no ambiente da nota de origem.
func (s *Service) Open(title, fromID string) (*vault.Note, error) { return s.v.Open(title, fromID) }

// Save grava título, tags (frontmatter) e blocos.
func (s *Service) Save(id, title string, tags []string, blocks []vault.Block) (*vault.Note, error) {
	return s.v.Save(id, title, tags, blocks)
}

// Tags lista as tags em uso, com contagem.
func (s *Service) Tags() []vault.TagCount { return s.v.Tags() }

func (s *Service) Delete(id string) error { return s.v.Delete(id) }

// Move leva a nota para outra pasta.
func (s *Service) Move(id, folder string) (*vault.NoteSummary, error) { return s.v.Move(id, folder) }

// SetEnv troca o ambiente onde a nota roda (env: no frontmatter).
func (s *Service) SetEnv(id, envID string) (*vault.NoteSummary, error) {
	return s.v.SetNoteEnv(id, envID)
}

func (s *Service) CreateFolder(folder string) error { return s.v.CreateFolder(folder) }

// RenamePath renomeia uma pasta ou um arquivo que não é nota. Devolve o caminho novo.
func (s *Service) RenamePath(path, newName string) (string, error) {
	return s.v.RenamePath(path, newName)
}

// MovePath leva uma pasta ou arquivo (que não é nota) para outra pasta.
func (s *Service) MovePath(path, folder string) (string, error) { return s.v.MovePath(path, folder) }

// DeletePath apaga uma pasta (com tudo dentro) ou um arquivo que não é nota.
func (s *Service) DeletePath(path string) error { return s.v.DeletePath(path) }

func (s *Service) Backlinks(id string) []vault.NoteSummary { return s.v.Backlinks(id) }
func (s *Service) Graph() *vault.Graph                     { return s.v.Graph() }
func (s *Service) Search(q string) []vault.SearchHit       { return s.v.Search(q) }

// Changes lista os arquivos do ambiente alterados pelas execuções da nota.
func (s *Service) Changes(id string) ([]vault.Change, error) { return s.v.Changes(id) }
func (s *Service) ClearChanges(id string) error              { return s.v.ClearChanges(id) }
