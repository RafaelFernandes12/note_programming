package notes

import (
	"encoding/json"
	"time"
)

type Note struct {
	ID    int64  `json:"id"`
	Title string `json:"title"`
	Body  string `json:"body"`
}

type NoteJupyter struct {
	ID            int64           `json:"id"`
	Name          string          `json:"name,omitempty"`
	Path          string          `json:"path,omitempty"`
	Type          ContentType     `json:"type"`
	Created       time.Time       `json:"created,omitzero"`
	LastModified  time.Time       `json:"last_modified,omitzero"`
	Content       json.RawMessage `json:"content,omitempty"`
	Mimetype      *string         `json:"mimetype,omitempty"`
	Format        *ContentFormat  `json:"format,omitempty"`
	Hash          *string         `json:"hash,omitempty"`
	HashAlgorithm *string         `json:"hash_algorithm,omitempty"`
}

type Notebook struct {
	NBFormat      int            `json:"nbformat"`
	NBFormatMinor int            `json:"nbformat_minor"`
	Metadata      map[string]any `json:"metadata"`
	Cells         []Cell         `json:"cells"`
}

type Cell struct {
	ID             string            `json:"id"`
	CellType       string            `json:"cell_type"` // "code", "markdown", "raw"
	Source         string            `json:"source"`
	Metadata       map[string]any    `json:"metadata"`
	Outputs        []json.RawMessage `json:"outputs,omitempty"`         // só em "code"
	ExecutionCount *int              `json:"execution_count,omitempty"` // null se nunca rodou
}

func (c Cell) MarshalJSON() ([]byte, error) {
	type base struct {
		ID       string         `json:"id"`
		CellType string         `json:"cell_type"` // "code", "markdown", "raw"
		Source   string         `json:"source"`
		Metadata map[string]any `json:"metadata"`
	}
	b := base{ID: c.ID, CellType: c.CellType, Source: c.Source, Metadata: c.Metadata}
	if c.CellType != "code" {
		return json.Marshal(b)
	}
	outputs := c.Outputs
	if outputs == nil {
		outputs = []json.RawMessage{}
	}
	return json.Marshal(struct {
		base
		Outputs        []json.RawMessage `json:"outputs"`
		ExecutionCount *int              `json:"execution_count"`
	}{b, outputs, c.ExecutionCount})
}

type ContentType string

const (
	TypeNotebook  ContentType = "notebook"
	TypeFile      ContentType = "file"
	TypeDirectory ContentType = "directory"
)

type ContentFormat string

const (
	FormatJSON   ContentFormat = "json"   // notebook e directory
	FormatText   ContentFormat = "text"   // arquivo de texto
	FormatBase64 ContentFormat = "base64" // arquivo binário
)
