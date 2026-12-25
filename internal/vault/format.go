package vault

import (
	"crypto/rand"
	"encoding/hex"
	"path"
	"regexp"
	"strings"
)

// Formato do arquivo de uma nota (Markdown legível em qualquer editor):
//
//	---
//	id: 3f9c0a1b2c4d
//	---
//
//	Texto em markdown com [[Links]].
//
//	```python {id=a1b2c3d4}
//	print("bloco executável")
//	```
//
//	![[assets/e5f6a7b8.excalidraw]]
//
// - O título da nota é o nome do arquivo (sem .md).
// - Blocos de código executáveis são cercas ``` com uma linguagem conhecida; o
//   {id=...} liga o bloco à saída salva em .notes-lab/outputs.
// - Desenhos ficam em arquivos .excalidraw (o formato do excalidraw.com).
// - Dois blocos de texto seguidos são separados por <!-- notes-lab:split -->.

const splitMarker = "<!-- notes-lab:split -->"

var (
	fenceRe   = regexp.MustCompile("^ {0,3}(`{3,}|~{3,})(.*)$")
	drawingRe = regexp.MustCompile(`^!\[\[([^\[\]|]+\.excalidraw)(?:\|[^\[\]]*)?\]\]\s*$`)
	attrIDRe  = regexp.MustCompile(`\{[^}]*\bid=([A-Za-z0-9_-]+)[^}]*\}`)
	safeIDRe  = regexp.MustCompile(`^[A-Za-z0-9_-]{4,64}$`)
	blockIDRe = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
)

// aliases de linguagem aceitos em cercas escritas à mão
var langAliases = map[string]string{
	"py": "python", "python3": "python", "js": "javascript", "node": "javascript", "mjs": "javascript",
	"ts": "typescript", "shell": "bash", "golang": "go", "c++": "cpp", "cc": "cpp", "rs": "rust",
	"rb": "ruby", "pl": "perl", "sqlite": "sql", "k8s": "kubernetes",
}

// parsed é o resultado de ler um arquivo de nota.
type parsed struct {
	id         string   // id do frontmatter ("" se ausente/inválido)
	env        string   // ambiente onde a nota roda (env: nome); "" = main
	tags       []string // tags do frontmatter (tags: [a, b])
	front      []string // outras linhas do frontmatter, preservadas
	blocks     []Block
	missingIDs bool // algum bloco de código sem {id=...}
}

func newID(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// parse lê o markdown. known diz se uma linguagem (já normalizada) é executável.
func parse(raw string, known func(string) bool) parsed {
	var p parsed
	raw = strings.ReplaceAll(raw, "\r\n", "\n")
	lines := strings.Split(raw, "\n")
	i := 0
	if len(lines) > 0 && strings.TrimSpace(lines[0]) == "---" {
		for j := 1; j < len(lines); j++ {
			if t := strings.TrimSpace(lines[j]); t == "---" || t == "..." {
				for _, l := range lines[1:j] {
					if k, v, ok := strings.Cut(l, ":"); ok && strings.TrimSpace(k) == "id" {
						if id := strings.Trim(strings.TrimSpace(v), `"'`); safeIDRe.MatchString(id) {
							p.id = id
						}
						continue
					}
					if k, v, ok := strings.Cut(l, ":"); ok && strings.TrimSpace(k) == "env" && !strings.HasPrefix(l, " ") {
						p.env = strings.Trim(strings.TrimSpace(v), `"'`)
						continue
					}
					p.front = append(p.front, l)
				}
				i = j + 1
				break
			}
		}
		p.tags, p.front = splitFrontTags(p.front)
	}

	var md []string
	flush := func() {
		text := strings.Trim(strings.Join(md, "\n"), "\n")
		md = md[:0]
		if strings.TrimSpace(text) != "" {
			p.blocks = append(p.blocks, Block{ID: newID(4), Type: BlockMarkdown, Content: text})
		}
	}
	for i < len(lines) {
		line := lines[i]
		if m := fenceRe.FindStringSubmatch(line); m != nil {
			fence, info := m[1], strings.TrimSpace(m[2])
			if fence[0] == '`' && strings.Contains(info, "`") {
				md = append(md, line) // não é cerca (código inline com crases)
				i++
				continue
			}
			j := i + 1
			for j < len(lines) && !isClosingFence(lines[j], fence) {
				j++
			}
			body := lines[i+1 : min(j, len(lines))]
			lang, id := parseInfo(info)
			if lang == "anki" {
				// cards do Anki: o conteúdo é o texto da cerca (P:/R:/^id), lido pelo app
				flush()
				if id == "" {
					id = newID(4)
					p.missingIDs = true
				}
				p.blocks = append(p.blocks, Block{ID: id, Type: BlockCards, Content: strings.Join(body, "\n")})
				i = j + 1
				continue
			}
			if id != "" || (lang != "" && known(lang)) {
				flush()
				if id == "" {
					id = newID(4)
					p.missingIDs = true
				}
				p.blocks = append(p.blocks, Block{ID: id, Type: BlockCode, Language: lang, Content: strings.Join(body, "\n")})
			} else {
				md = append(md, lines[i:min(j+1, len(lines))]...)
			}
			i = j + 1
			continue
		}
		if m := drawingRe.FindStringSubmatch(strings.TrimSpace(line)); m != nil {
			flush()
			src := strings.TrimSpace(m[1])
			id := strings.TrimSuffix(path.Base(src), ".excalidraw")
			if !blockIDRe.MatchString(id) {
				id = newID(4)
			}
			p.blocks = append(p.blocks, Block{ID: id, Type: BlockDrawing, Src: src})
			i++
			continue
		}
		if strings.TrimSpace(line) == splitMarker {
			flush()
			i++
			continue
		}
		md = append(md, line)
		i++
	}
	flush()
	return p
}

func isClosingFence(line, open string) bool {
	t := strings.TrimRight(line, " \t")
	t = strings.TrimLeft(t, " ")
	if len(line)-len(strings.TrimLeft(line, " ")) > 3 {
		return false
	}
	if len(t) < len(open) || strings.Trim(t, string(open[0])) != "" {
		return false
	}
	return true
}

// parseInfo extrai a linguagem (normalizada) e o {id=...} da linha de abertura.
func parseInfo(info string) (lang, id string) {
	if m := attrIDRe.FindStringSubmatch(info); m != nil {
		id = m[1]
		info = attrIDRe.ReplaceAllString(info, "")
	}
	if f := strings.Fields(info); len(f) > 0 {
		lang = strings.ToLower(strings.Trim(f[0], "{}"))
		if a, ok := langAliases[lang]; ok {
			lang = a
		}
	}
	return lang, id
}

// serialize gera o arquivo .md da nota. Desenhos sem Src ganham um caminho em attachments/.
func serialize(id, env string, tags, front []string, blocks []Block) string {
	var b strings.Builder
	b.WriteString("---\nid: " + id + "\n")
	if env = strings.TrimSpace(env); env != "" {
		b.WriteString("env: " + env + "\n")
	}
	if tags = normalizeTags(tags); len(tags) > 0 {
		b.WriteString("tags: [" + strings.Join(tags, ", ") + "]\n")
	}
	for _, l := range front {
		b.WriteString(l + "\n")
	}
	b.WriteString("---\n")
	prevMD := false
	for _, bl := range blocks {
		switch bl.Type {
		case BlockMarkdown:
			text := strings.Trim(bl.Content, "\n")
			if strings.TrimSpace(text) == "" {
				continue
			}
			if prevMD {
				b.WriteString("\n" + splitMarker + "\n")
			}
			b.WriteString("\n" + closeOpenFences(text) + "\n")
			prevMD = true
			continue
		case BlockCode:
			content := strings.TrimRight(bl.Content, "\n")
			fence := strings.Repeat("`", max(3, longestFenceRun(content)+1))
			lang := bl.Language
			if lang == "" {
				lang = "text"
			}
			b.WriteString("\n" + fence + lang + " {id=" + bl.ID + "}\n")
			if content != "" {
				b.WriteString(content + "\n")
			}
			b.WriteString(fence + "\n")
		case BlockDrawing:
			b.WriteString("\n![[" + drawingSrc(bl) + "]]\n")
		case BlockCards:
			content := strings.Trim(bl.Content, "\n")
			fence := strings.Repeat("`", max(3, longestFenceRun(content)+1))
			b.WriteString("\n" + fence + "anki {id=" + bl.ID + "}\n")
			if content != "" {
				b.WriteString(content + "\n")
			}
			b.WriteString(fence + "\n")
		}
		prevMD = false
	}
	return b.String()
}

func drawingSrc(bl Block) string {
	if bl.Src != "" {
		return bl.Src
	}
	return Attach + "/" + bl.ID + ".excalidraw"
}

// longestFenceRun é a maior sequência de crases no início de uma linha.
func longestFenceRun(s string) int {
	best := 0
	for _, l := range strings.Split(s, "\n") {
		l = strings.TrimLeft(l, " ")
		n := 0
		for n < len(l) && l[n] == '`' {
			n++
		}
		best = max(best, n)
	}
	return best
}

// closeOpenFences fecha uma cerca ``` deixada aberta no texto, para ela não
// "engolir" os blocos seguintes quando o arquivo for lido de novo.
func closeOpenFences(text string) string {
	open := ""
	for _, l := range strings.Split(text, "\n") {
		if open == "" {
			if m := fenceRe.FindStringSubmatch(l); m != nil && !(m[1][0] == '`' && strings.Contains(m[2], "`")) {
				open = m[1]
			}
		} else if isClosingFence(l, open) {
			open = ""
		}
	}
	if open != "" {
		return text + "\n" + open
	}
	return text
}

// wikilinks: [[Título]], [[Título|apelido]], [[Título#seção]], [[pasta/Título]]
var wikiRe = regexp.MustCompile(`\[\[([^\[\]|#\n]+)(?:#[^\[\]|\n]*)?(?:\|[^\[\]\n]*)?\]\]`)

// extractLinks devolve os alvos dos [[links]] dos blocos de texto, sem repetição.
func extractLinks(blocks []Block) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, b := range blocks {
		if b.Type != BlockMarkdown {
			continue
		}
		for _, m := range wikiRe.FindAllStringSubmatch(b.Content, -1) {
			t := strings.TrimSpace(m[1])
			if isFileLink(t) {
				continue
			}
			if k := strings.ToLower(t); t != "" && !seen[k] {
				seen[k] = true
				out = append(out, t)
			}
		}
	}
	return out
}

// fileExts são extensões de anexos: [[x.png]] aponta para um arquivo, não
// para uma nota (uma nota chamada "Node.js" continua sendo nota).
var fileExts = map[string]bool{
	"excalidraw": true, "png": true, "jpg": true, "jpeg": true, "gif": true, "svg": true, "webp": true,
	"avif": true, "bmp": true, "ico": true, "pdf": true, "mp4": true, "webm": true, "mkv": true, "mov": true,
	"ogv": true, "m4v": true, "mp3": true, "ogg": true, "oga": true, "wav": true, "m4a": true, "flac": true,
	"opus": true, "zip": true, "gz": true, "tgz": true, "pcap": true, "pcapng": true, "csv": true,
}

func isFileLink(t string) bool {
	ext := strings.ToLower(path.Ext(strings.TrimSpace(t)))
	return ext != "" && fileExts[ext[1:]]
}

var embedRe = regexp.MustCompile(`!\[\[([^\[\]|#\n]+)(?:#[^\[\]|\n]*)?(?:\|[^\[\]\n]*)?\]\]`)

// embeddedFiles devolve os anexos de ![[...]] dos blocos de texto, relativos à
// pasta de notas ("foto.png" sozinho fica em attachments/, como o app grava).
func embeddedFiles(blocks []Block) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, b := range blocks {
		if b.Type != BlockMarkdown {
			continue
		}
		for _, m := range embedRe.FindAllStringSubmatch(b.Content, -1) {
			t := strings.TrimSpace(m[1])
			if !isFileLink(t) || strings.HasPrefix(t, "/") {
				continue
			}
			if !strings.Contains(t, "/") {
				t = Attach + "/" + t
			}
			if !seen[t] {
				seen[t] = true
				out = append(out, t)
			}
		}
	}
	return out
}

// ---------------------------------------------------------------- tags

// splitFrontTags tira a chave tags das linhas do frontmatter. Aceita
// "tags: [a, b]", "tags: a, b" e a lista em várias linhas ("tags:" + "  - a").
func splitFrontTags(front []string) (tags, rest []string) {
	for i := 0; i < len(front); i++ {
		l := front[i]
		k, v, ok := strings.Cut(l, ":")
		if !ok || strings.TrimSpace(k) != "tags" || strings.HasPrefix(l, " ") {
			rest = append(rest, l)
			continue
		}
		v = strings.TrimSpace(v)
		if v != "" {
			v = strings.Trim(v, "[]")
			for _, t := range strings.FieldsFunc(v, func(r rune) bool { return r == ',' || r == ' ' }) {
				tags = append(tags, t)
			}
			continue
		}
		for i+1 < len(front) && strings.HasPrefix(strings.TrimSpace(front[i+1]), "-") {
			i++
			tags = append(tags, strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(front[i]), "-")))
		}
	}
	return normalizeTags(tags), rest
}

var tagCharRe = regexp.MustCompile(`[^\p{L}\p{N}_/-]+`)

// normalizeTag limpa uma tag ("#Redes/TCP " → "Redes/TCP"); "" se inválida.
func normalizeTag(t string) string {
	t = strings.Trim(strings.TrimSpace(t), `"'`)
	t = strings.TrimLeft(t, "#")
	t = tagCharRe.ReplaceAllString(t, "-")
	t = strings.Trim(t, "-/")
	if t == "" || strings.Trim(t, "0123456789") == "" { // só números não é tag
		return ""
	}
	return t
}

// normalizeTags limpa e tira repetidas (sem diferenciar maiúsculas).
func normalizeTags(tags []string) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, t := range tags {
		if t = normalizeTag(t); t != "" && !seen[strings.ToLower(t)] {
			seen[strings.ToLower(t)] = true
			out = append(out, t)
		}
	}
	return out
}

var (
	inlineTagRe  = regexp.MustCompile(`(?:^|[\s(\[,;])#([\p{L}\p{N}_/-]+)`)
	fencedCodeRe = regexp.MustCompile("(?s)(```|~~~).*?(```|~~~|$)")
	inlineCodeRe = regexp.MustCompile("`[^`\n]*`")
)

// inlineTags acha as #tags escritas no texto (fora de código).
func inlineTags(blocks []Block) []string {
	var tags []string
	for _, b := range blocks {
		if b.Type != BlockMarkdown {
			continue
		}
		text := inlineCodeRe.ReplaceAllString(fencedCodeRe.ReplaceAllString(b.Content, ""), "")
		for _, m := range inlineTagRe.FindAllStringSubmatch(text, -1) {
			tags = append(tags, m[1])
		}
	}
	return normalizeTags(tags)
}
