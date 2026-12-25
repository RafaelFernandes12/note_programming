// Package vault guarda as notas como arquivos .md num cofre único (uma pasta
// com pastas e arquivos de verdade, como no Obsidian), montado em
// /workspace/notes em todos os ambientes, e mantém um índice em memória para
// links, backlinks, grafo e busca. Cada nota roda num ambiente (env: no
// frontmatter; sem ele, no main). Um watcher acompanha mudanças feitas fora do
// app (ex.: vim no terminal do container).
package vault

// Tipos de bloco que compõem uma nota.
const (
	BlockMarkdown = "markdown" // texto em markdown, com [[links]] entre notas
	BlockCode     = "code"     // código executável no ambiente da nota
	BlockDrawing  = "drawing"  // desenho do Excalidraw
	BlockCards    = "cards"    // cards do Anki (cerca ```anki), gerados pelo Claude e editáveis
)

// Caminhos dentro do ambiente.
const (
	MountPoint = "/workspace"                // onde o workspace do ambiente é montado
	NotesDir   = "notes"                     // onde o cofre aparece dentro do workspace
	MetaDir    = ".notes-lab"                // saídas e alterações (pasta oculta no cofre)
	Attach     = "assets"                    // desenhos e imagens coladas, no cofre
	OldAttach  = "attachments"               // nome antigo da pasta (migrado para assets)
	NotesMount = MountPoint + "/" + NotesDir // /workspace/notes
)

// Block é uma "célula" da nota.
type Block struct {
	ID       string     `json:"id"`
	Type     string     `json:"type"`
	Content  string     `json:"content"`
	Language string     `json:"language,omitempty"`
	Src      string     `json:"src,omitempty"` // desenho: arquivo .excalidraw relativo à pasta de notas
	Output   *RunOutput `json:"output,omitempty"`
}

// RunOutput é o resultado da última execução de um bloco de código.
type RunOutput struct {
	Chunks     []OutputChunk `json:"chunks"`
	ExitCode   int           `json:"exitCode"`
	DurationMs int64         `json:"durationMs"`
	RanAt      string        `json:"ranAt"`
	EnvName    string        `json:"envName"`
	Error      string        `json:"error,omitempty"`
}

type OutputChunk struct {
	Stream string `json:"stream"` // stdout | stderr | info
	Text   string `json:"text"`
}

// Note é uma nota aberta. Path é relativo à pasta de notas ("Redes/TCP.md").
type Note struct {
	ID    string `json:"id"`
	EnvID string `json:"envId"` // ambiente onde a nota roda (resolvido)
	// EnvName é o env: do arquivo ("" = main); EnvMissing: esse ambiente não existe (roda no main).
	EnvName    string   `json:"envName"`
	EnvMissing bool     `json:"envMissing"`
	Path       string   `json:"path"`
	Title      string   `json:"title"`
	Blocks     []Block  `json:"blocks"`
	Tags       []string `json:"tags"` // do frontmatter (as #tags do texto vêm em InlineTags)
	// InlineTags são as #tags escritas no texto.
	InlineTags []string `json:"inlineTags"`
	UpdatedAt  string   `json:"updatedAt"`
	// FullPath é o caminho do arquivo dentro do ambiente (/workspace/notes/...).
	FullPath string `json:"fullPath"`
}

type NoteSummary struct {
	ID         string   `json:"id"`
	EnvID      string   `json:"envId"`
	EnvName    string   `json:"envName"`
	EnvMissing bool     `json:"envMissing"`
	Path       string   `json:"path"`
	Title      string   `json:"title"`
	Tags       []string `json:"tags"` // frontmatter + #tags do texto
	UpdatedAt  string   `json:"updatedAt"`
}

// TagCount é uma tag com o número de notas que a usam.
type TagCount struct {
	Tag   string `json:"tag"`
	Count int    `json:"count"`
}

type GraphNode struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	EnvID string `json:"envId,omitempty"`
	Ghost bool   `json:"ghost"` // link para nota que ainda não existe
}

type GraphEdge struct {
	Source string `json:"source"`
	Target string `json:"target"`
}

type Graph struct {
	Nodes []GraphNode `json:"nodes"`
	Edges []GraphEdge `json:"edges"`
}

type SearchHit struct {
	ID      string `json:"id"`
	EnvID   string `json:"envId"`
	Title   string `json:"title"`
	Path    string `json:"path"`
	Snippet string `json:"snippet"` // o primeiro trecho (o mesmo de Snippets[0])
	// Snippets são as linhas onde a busca aparece (até maxSnippets), sem a
	// marcação do markdown; Matches conta todas as linhas encontradas.
	Snippets []string `json:"snippets"`
	Matches  int      `json:"matches"`
}

// Change é um arquivo do ambiente criado/alterado durante uma execução da nota.
type Change struct {
	Path    string `json:"path"`    // caminho absoluto dentro do ambiente
	BlockID string `json:"blockId"` // bloco que estava rodando
	At      string `json:"at"`      // quando (RFC3339)
	Count   int    `json:"count"`   // quantas execuções alteraram o arquivo
}
