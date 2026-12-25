package cards

import (
	"bytes"
	"strings"

	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/extension"
	"github.com/yuin/goldmark/renderer/html"
)

var md = goldmark.New(
	goldmark.WithExtensions(extension.GFM),
	goldmark.WithRendererOptions(html.WithHardWraps(), html.WithUnsafe()), // <u> e <mark> das notas passam
)

// toHTML converte o Markdown de um campo para o HTML que o Anki mostra.
// [[links]] viram só o texto e ==destaque== vira <mark>.
func toHTML(text string) string {
	text = wikiRe.ReplaceAllStringFunc(text, func(m string) string {
		inner := strings.TrimSuffix(strings.TrimPrefix(m, "[["), "]]")
		if i := strings.Index(inner, "|"); i >= 0 {
			return inner[i+1:]
		}
		return inner
	})
	text = highlightRe.ReplaceAllString(text, "<mark>$1</mark>")
	var b bytes.Buffer
	if err := md.Convert([]byte(text), &b); err != nil {
		return text
	}
	out := strings.TrimSpace(b.String())
	// um parágrafo só: sem o <p> em volta, que deixa espaço sobrando no card
	if strings.Count(out, "<p>") == 1 && strings.HasPrefix(out, "<p>") && strings.HasSuffix(out, "</p>") {
		out = strings.TrimSuffix(strings.TrimPrefix(out, "<p>"), "</p>")
	}
	return out
}
