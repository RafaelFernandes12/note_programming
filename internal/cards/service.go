// Package cards cria flashcards do Anki a partir das notas: o Claude gera
// cards sucintos e atômicos, o usuário edita (os cards ficam na própria nota,
// numa cerca ```anki) e o app exporta um baralho .apkg ou um arquivo de texto.
package cards

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"

	"notes_lab/internal/bus"
)

//go:embed gerar.txt
var generatePrompt string

// Card é um flashcard (frente e verso em Markdown).
type Card struct {
	Front string `json:"front"`
	Back  string `json:"back"`
}

// GenerateRequest é o que o Claude recebe para criar cards de uma nota.
type GenerateRequest struct {
	Title    string   `json:"title"`
	Tags     []string `json:"tags"`
	Content  string   `json:"content"`  // texto da nota (Markdown e código)
	Existing []Card   `json:"existing"` // cards que a nota já tem (não repetir)
	Focus    string   `json:"focus"`    // opcional: gerar só sobre isso
}

type Service struct {
	bus       *bus.Bus
	dir       string
	claudeBin func() (string, error)
}

func NewService(b *bus.Bus, root string, claudeBin func() (string, error)) *Service {
	return &Service{bus: b, dir: filepath.Join(root, "cards"), claudeBin: claudeBin}
}

var jsonArrayRe = regexp.MustCompile(`(?s)\[.*\]`)

// Generate pede ao Claude (Sonnet, esforço médio, sem ferramentas) os cards de uma nota.
func (s *Service) Generate(req GenerateRequest) ([]Card, error) {
	if strings.TrimSpace(req.Content) == "" && strings.TrimSpace(req.Focus) == "" {
		return nil, errors.New("a nota está vazia")
	}
	bin, err := s.claudeBin()
	if err != nil {
		return nil, errors.New("Claude Code não encontrado")
	}
	empty := filepath.Join(s.dir, "vazio") // sem CLAUDE.md nem arquivos do cofre por perto
	if err := os.MkdirAll(empty, 0o700); err != nil {
		return nil, err
	}
	content := req.Content
	if r := []rune(content); len(r) > 40000 {
		content = string(r[:40000]) + "\n[…nota cortada…]"
	}
	var in strings.Builder
	fmt.Fprintf(&in, "<nota titulo=%q tags=%q>\n%s\n</nota>\n", req.Title, strings.Join(req.Tags, ", "), content)
	if len(req.Existing) > 0 {
		ex, _ := json.Marshal(req.Existing)
		fmt.Fprintf(&in, "<existentes>%s</existentes>\n", ex)
	}
	if f := strings.TrimSpace(req.Focus); f != "" {
		fmt.Fprintf(&in, "<foco>%s</foco>\n", f)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(ctx, bin, "-p", "--model", "sonnet", "--effort", "medium", "--output-format", "text",
		"--system-prompt", generatePrompt, "--tools", "", "--strict-mcp-config", "--no-session-persistence")
	cmd.Dir = empty
	cmd.Stdin = strings.NewReader(in.String())
	var stderr strings.Builder
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if ctx.Err() != nil {
		return nil, errors.New("o Claude demorou demais")
	}
	if err != nil {
		return nil, fmt.Errorf("o Claude falhou (%s)", lastLine(stderr.String()))
	}
	return parseCards(string(out))
}

// parseCards lê o array JSON da resposta (aceita cerca ```json em volta).
func parseCards(out string) ([]Card, error) {
	m := jsonArrayRe.FindString(out)
	if m == "" {
		return nil, errors.New("o Claude não devolveu cards")
	}
	var cards []Card
	if err := json.Unmarshal([]byte(m), &cards); err != nil {
		return nil, fmt.Errorf("resposta do Claude em formato inesperado: %w", err)
	}
	var ok []Card
	for _, c := range cards {
		c.Front, c.Back = strings.TrimSpace(c.Front), strings.TrimSpace(c.Back)
		if c.Front != "" && c.Back != "" {
			ok = append(ok, c)
		}
	}
	if len(ok) == 0 {
		return nil, errors.New("o Claude não devolveu cards")
	}
	return ok, nil
}

// ExportRequest é um baralho para exportar.
type ExportRequest struct {
	Deck   string       `json:"deck"`
	Format string       `json:"format"` // "apkg" ou "txt"
	Cards  []ExportCard `json:"cards"`
}

// Export pergunta onde salvar e grava o baralho. Devolve o caminho ("" se cancelado).
func (s *Service) Export(req ExportRequest) (string, error) {
	deck := strings.TrimSpace(req.Deck)
	if deck == "" {
		deck = "Notes Lab"
	}
	ext := ".apkg"
	if req.Format == "txt" {
		ext = ".txt"
	}
	home, _ := os.UserHomeDir()
	dir := filepath.Join(home, "Downloads")
	if st, err := os.Stat(dir); err != nil || !st.IsDir() {
		dir = home
	}
	ctx := s.bus.Context()
	if ctx == nil {
		return "", errors.New("janela do app ainda não abriu")
	}
	name := strings.NewReplacer("/", "-", "::", "-", "\\", "-").Replace(deck) + ext
	path, err := runtime.SaveFileDialog(ctx, runtime.SaveDialogOptions{
		Title:            "Exportar para o Anki",
		DefaultDirectory: dir,
		DefaultFilename:  name,
		Filters:          []runtime.FileFilter{{DisplayName: map[string]string{".apkg": "Baralho do Anki (*.apkg)", ".txt": "Texto para o Anki (*.txt)"}[ext], Pattern: "*" + ext}},
	})
	if err != nil || path == "" {
		return "", err
	}
	if !strings.HasSuffix(strings.ToLower(path), ext) {
		path += ext
	}
	return path, s.exportTo(path, req)
}

// exportTo grava o baralho num caminho já escolhido.
func (s *Service) exportTo(path string, req ExportRequest) error {
	deck := strings.TrimSpace(req.Deck)
	if deck == "" {
		deck = "Notes Lab"
	}
	if req.Format == "txt" {
		return WriteText(path, deck, req.Cards)
	}
	return WriteApkg(path, deck, req.Cards)
}

func lastLine(s string) string {
	lines := strings.Split(strings.TrimSpace(s), "\n")
	for i := len(lines) - 1; i >= 0; i-- {
		if l := strings.TrimSpace(lines[i]); l != "" && !strings.HasPrefix(l, "Warning") {
			return l
		}
	}
	return strings.TrimSpace(s)
}
