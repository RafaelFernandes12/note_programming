package vault

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

var langs = []string{"bash", "python", "javascript", "go", "sql"}

func knownLang(l string) bool {
	for _, x := range langs {
		if x == l {
			return true
		}
	}
	return false
}

func TestFormatRoundTrip(t *testing.T) {
	blocks := []Block{
		{ID: "m1", Type: BlockMarkdown, Content: "# Título\n\nTexto com [[TCP]] e\n```json\n{\"a\": 1}\n```"},
		{ID: "m2", Type: BlockMarkdown, Content: "segundo texto seguido"},
		{ID: "c1", Type: BlockCode, Language: "python", Content: "print('oi')\n```\nainda código"},
		{ID: "d1", Type: BlockDrawing},
		{ID: "c2", Type: BlockCode, Language: "bash", Content: ""},
	}
	raw := serialize("abc123", "", nil, []string{"autor: eu"}, blocks)
	if !strings.Contains(raw, "````python {id=c1}") {
		t.Fatalf("cerca maior que o conteúdo: %s", raw)
	}
	p := parse(raw, knownLang)
	if p.id != "abc123" || len(p.front) != 1 || p.front[0] != "autor: eu" || p.missingIDs {
		t.Fatalf("frontmatter: %+v", p)
	}
	if len(p.blocks) != 5 {
		t.Fatalf("blocos: %d %+v", len(p.blocks), p.blocks)
	}
	want := []struct{ typ, lang, content string }{
		{BlockMarkdown, "", blocks[0].Content},
		{BlockMarkdown, "", blocks[1].Content},
		{BlockCode, "python", blocks[2].Content},
		{BlockDrawing, "", ""},
		{BlockCode, "bash", ""},
	}
	for i, w := range want {
		b := p.blocks[i]
		if b.Type != w.typ || b.Language != w.lang || b.Content != w.content {
			t.Fatalf("bloco %d: %+v (queria %+v)", i, b, w)
		}
	}
	if p.blocks[2].ID != "c1" || p.blocks[3].ID != "d1" || p.blocks[3].Src != "assets/d1.excalidraw" {
		t.Fatalf("ids: %+v", p.blocks)
	}
}

func TestParseHandwritten(t *testing.T) {
	raw := "Intro\n\n```py\nx = 1\n```\n\n```yaml\nnao: executa\n```\n\n~~~bash\necho oi\n~~~\n"
	p := parse(raw, knownLang)
	if p.id != "" || !p.missingIDs {
		t.Fatalf("%+v", p)
	}
	if len(p.blocks) != 4 || p.blocks[1].Language != "python" || p.blocks[2].Type != BlockMarkdown ||
		!strings.Contains(p.blocks[2].Content, "```yaml") || p.blocks[3].Language != "bash" || p.blocks[3].Content != "echo oi" {
		t.Fatalf("blocos: %+v", p.blocks)
	}
	// cerca aberta num bloco de texto não engole os blocos seguintes
	raw = serialize("id0001", "", nil, nil, []Block{
		{Type: BlockMarkdown, Content: "digitando ```js\nmeio"},
		{Type: BlockMarkdown, Content: "```\naberto"},
		{ID: "c9", Type: BlockCode, Language: "go", Content: "package main"},
	})
	if p := parse(raw, knownLang); len(p.blocks) != 3 || p.blocks[2].ID != "c9" {
		t.Fatalf("cerca aberta: %q → %+v", raw, p.blocks)
	}
}

func newVault(t *testing.T) (*Vault, string) {
	t.Helper()
	root := filepath.Join(t.TempDir(), "cofre")
	v, err := New(nil, Options{Languages: langs, Root: root})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(v.Close)
	v.SetEnv("A", "main", true)
	v.SetEnv("B", "geral", false)
	return v, root
}

func TestVaultCRUDLinksAndRename(t *testing.T) {
	v, root := newVault(t)
	n, err := v.Create("Redes", "TCP", "")
	if err != nil {
		t.Fatal(err)
	}
	if n.Path != "Redes/TCP.md" || n.FullPath != "/workspace/notes/Redes/TCP.md" || n.EnvID != "A" {
		t.Fatalf("caminho: %+v", n)
	}
	if _, err := os.Stat(filepath.Join(root, "Redes", "TCP.md")); err != nil {
		t.Fatal(err)
	}
	dup, _ := v.Create("Redes", "TCP", "")
	if dup.Title != "TCP 2" {
		t.Fatalf("título repetido: %s", dup.Title)
	}

	// nota que linka TCP, com código e desenho
	src, _ := v.Create("", "Index", "")
	_, err = v.Save(src.ID, "Index", nil, []Block{
		{ID: "m", Type: BlockMarkdown, Content: "veja [[TCP]] e [[UDP|udp]]"},
		{ID: "c", Type: BlockCode, Language: "python", Content: "1+1", Output: &RunOutput{Chunks: []OutputChunk{{Stream: "stdout", Text: "2\n"}}}},
		{ID: "dd", Type: BlockDrawing, Content: `{"type":"excalidraw","elements":[{"id":"x"}]}`},
	})
	if err != nil {
		t.Fatal(err)
	}
	got, err := v.Get(src.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Blocks) != 3 || got.Blocks[1].Output == nil || got.Blocks[1].Output.Chunks[0].Text != "2\n" ||
		!strings.Contains(got.Blocks[2].Content, `"id":"x"`) {
		t.Fatalf("Get: %+v", got.Blocks)
	}
	if bl := v.Backlinks(n.ID); len(bl) != 1 || bl[0].ID != src.ID {
		t.Fatalf("backlinks: %+v", bl)
	}
	g := v.Graph()
	ghost := false
	for _, nd := range g.Nodes {
		ghost = ghost || (nd.Ghost && nd.Title == "UDP")
	}
	if !ghost || len(g.Edges) != 2 {
		t.Fatalf("grafo: %+v", g)
	}

	// renomear TCP reescreve o link em Index
	if _, err := v.Save(n.ID, "Transmission Control", nil, []Block{{ID: "x", Type: BlockMarkdown, Content: "conteúdo"}}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(root, "Redes", "Transmission Control.md")); err != nil {
		t.Fatal("arquivo não foi renomeado")
	}
	got, _ = v.Get(src.ID)
	if !strings.Contains(got.Blocks[0].Content, "[[Transmission Control]]") || !strings.Contains(got.Blocks[0].Content, "[[UDP|udp]]") {
		t.Fatalf("link não atualizado: %q", got.Blocks[0].Content)
	}
	if _, err := v.Save(dup.ID, "Transmission Control", nil, nil); err == nil {
		t.Fatal("renomear para nome existente deveria falhar")
	}

	// busca
	if hits := v.Search("conteúdo"); len(hits) != 1 || hits[0].ID != n.ID {
		t.Fatalf("busca: %+v", hits)
	}

	// Open cria na mesma pasta e no mesmo ambiente da nota de origem
	if _, err := v.SetNoteEnv(n.ID, "B"); err != nil {
		t.Fatal(err)
	}
	o, err := v.Open("UDP", n.ID)
	if err != nil || o.Path != "Redes/UDP.md" || o.EnvID != "B" || o.EnvName != "geral" {
		t.Fatalf("Open: %+v %v", o, err)
	}
	o2, _ := v.Open("udp", src.ID)
	if o2.ID != o.ID {
		t.Fatal("Open deveria achar a nota existente (sem diferenciar maiúsculas)")
	}

	// excluir apaga desenho e saídas
	if err := v.Delete(src.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(root, "assets", "dd.excalidraw")); !os.IsNotExist(err) {
		t.Fatal("desenho deveria ter sido apagado")
	}
	if _, err := os.Stat(filepath.Join(root, ".notes-lab", "outputs", src.ID+".json")); !os.IsNotExist(err) {
		t.Fatal("saídas deveriam ter sido apagadas")
	}
}

func TestEnvOfNotes(t *testing.T) {
	v, root := newVault(t)
	n, _ := v.Create("Lab", "Scan", "B")
	raw, _ := os.ReadFile(filepath.Join(root, "Lab", "Scan.md"))
	if !strings.Contains(string(raw), "env: geral\n") || n.EnvID != "B" {
		t.Fatalf("env no frontmatter: %s %+v", raw, n)
	}
	// nota nova na pasta herda o ambiente mais usado nela
	if m, _ := v.Create("Lab", "Outra", ""); m.EnvID != "B" {
		t.Fatalf("herdar ambiente da pasta: %+v", m)
	}
	// salvar mantém o env:
	_, _ = v.Save(n.ID, "Scan", []string{"redes"}, []Block{{ID: "m", Type: BlockMarkdown, Content: "nmap"}})
	raw, _ = os.ReadFile(filepath.Join(root, "Lab", "Scan.md"))
	if !strings.Contains(string(raw), "env: geral\n") || !strings.Contains(string(raw), "tags: [redes]") {
		t.Fatalf("Save perdeu o env: %s", raw)
	}
	// voltar para o main tira a linha
	_, _ = v.SetNoteEnv(n.ID, "A")
	raw, _ = os.ReadFile(filepath.Join(root, "Lab", "Scan.md"))
	if strings.Contains(string(raw), "env:") {
		t.Fatalf("main não precisa de env: %s", raw)
	}
	// ambiente que não existe: roda no main e avisa
	_ = os.WriteFile(filepath.Join(root, "Lab", "Velha.md"), []byte("---\nid: velha1\nenv: sumiu\n---\n\noi\n"), 0o644)
	waitFor(t, func() bool {
		for _, s := range v.List() {
			if s.ID == "velha1" {
				return s.EnvID == "A" && s.EnvMissing && s.EnvName == "sumiu"
			}
		}
		return false
	})
	env, full, _ := v.Locate("velha1")
	if env != "A" || full != "/workspace/notes/Lab/Velha.md" {
		t.Fatal(env, full)
	}
	// excluir o ambiente: as notas dele passam a rodar no main
	v.ForgetEnv("B")
	if m, _ := v.Get(n.ID); m.EnvID != "A" {
		t.Fatal("nota sem env deveria continuar no main")
	}
}

func TestMoveFoldersAndFiles(t *testing.T) {
	v, root := newVault(t)
	n, _ := v.Create("", "Nota", "")
	_, _ = v.Save(n.ID, "Nota", nil, []Block{
		{ID: "dw", Type: BlockDrawing, Content: `{"elements":[]}`},
		{ID: "cc", Type: BlockCode, Language: "bash", Content: "ls", Output: &RunOutput{ExitCode: 0}},
	})
	if _, err := v.Move(n.ID, "Pasta/Sub"); err != nil {
		t.Fatal(err)
	}
	got, _ := v.Get(n.ID)
	if got.Path != "Pasta/Sub/Nota.md" || got.Blocks[0].Content == "" || got.Blocks[1].Output == nil {
		t.Fatalf("mover: %+v", got)
	}

	// pastas e arquivos de verdade (assets aparece, como no Obsidian)
	if err := v.CreateFolder("Vazia"); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(root, "Pasta", "aula.pdf"), []byte("pdf"), 0o644)
	waitFor(t, func() bool { return strings.Contains(strings.Join(v.Files(), ","), "Pasta/aula.pdf") })
	folders := strings.Join(v.Folders(), ",")
	if !strings.Contains(folders, "Vazia") || !strings.Contains(folders, "Pasta/Sub") || !strings.Contains(folders, "assets") {
		t.Fatalf("pastas: %v", folders)
	}
	if strings.Contains(strings.Join(v.Files(), ","), ".md") {
		t.Fatalf("notas não entram em Files: %v", v.Files())
	}

	// renomear pasta leva as notas e arquivos junto
	if _, err := v.RenamePath("Pasta", "Renomeada"); err != nil {
		t.Fatal(err)
	}
	if got, _ := v.Get(n.ID); got.Path != "Renomeada/Sub/Nota.md" {
		t.Fatalf("renomear pasta: %+v", got)
	}
	if !strings.Contains(strings.Join(v.Files(), ","), "Renomeada/aula.pdf") {
		t.Fatalf("arquivo não acompanhou a pasta: %v", v.Files())
	}
	// mover pasta para dentro de outra (e não para dentro dela mesma)
	if _, err := v.MovePath("Renomeada", "Vazia"); err != nil {
		t.Fatal(err)
	}
	if got, _ := v.Get(n.ID); got.Path != "Vazia/Renomeada/Sub/Nota.md" {
		t.Fatalf("mover pasta: %+v", got)
	}
	if _, err := v.MovePath("Vazia", "Vazia/Renomeada"); err == nil {
		t.Fatal("mover pasta para dentro dela mesma deveria falhar")
	}
	// arquivo comum: renomear, mover e apagar
	to, err := v.RenamePath("Vazia/Renomeada/aula.pdf", "slides.pdf")
	if err != nil || to != "Vazia/Renomeada/slides.pdf" {
		t.Fatal(to, err)
	}
	if _, err := v.MovePath(to, ""); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(root, "slides.pdf")); err != nil {
		t.Fatal("arquivo não foi movido")
	}
	if err := v.DeletePath("slides.pdf"); err != nil {
		t.Fatal(err)
	}
	// apagar pasta apaga as notas de dentro
	if err := v.DeletePath("Vazia"); err != nil {
		t.Fatal(err)
	}
	if _, err := v.Get(n.ID); err != ErrNotFound {
		t.Fatal("nota da pasta apagada deveria sumir")
	}
}

func TestChanges(t *testing.T) {
	v, _ := newVault(t)
	n, _ := v.Create("", "N", "")
	v.RecordChanges(n.ID, "b1", []string{"/usr/sbin/nginx", "/etc/nginx/nginx.conf"}, time.Now())
	v.RecordChanges(n.ID, "b2", []string{"/etc/nginx/nginx.conf"}, time.Now())
	ch, _ := v.Changes(n.ID)
	if len(ch) != 2 || ch[0].Path != "/etc/nginx/nginx.conf" || ch[0].Count != 2 || ch[0].BlockID != "b2" {
		t.Fatalf("%+v", ch)
	}
	// trocar de ambiente descarta o histórico (era do outro ambiente)
	_, _ = v.SetNoteEnv(n.ID, "B")
	if ch, _ := v.Changes(n.ID); len(ch) != 0 {
		t.Fatal("alterações não fazem sentido no outro ambiente")
	}
	v.RecordChanges(n.ID, "b1", []string{"/x"}, time.Now())
	_ = v.ClearChanges(n.ID)
	if ch, _ := v.Changes(n.ID); len(ch) != 0 {
		t.Fatal("limpar")
	}
}

// Arquivos criados/alterados por fora (terminal do container) entram no índice.
func TestExternalChanges(t *testing.T) {
	v, root := newVault(t)
	if err := os.MkdirAll(filepath.Join(root, "ext"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "ext", "Manual.md"), []byte("# oi\n\n```bash\necho 1\n```\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	var id string
	waitFor(t, func() bool {
		for _, n := range v.List() {
			if n.Title == "Manual" && n.Path == "ext/Manual.md" {
				id = n.ID
				return true
			}
		}
		return false
	})
	n, err := v.Get(id) // normaliza: grava id no frontmatter e no bloco
	if err != nil || len(n.Blocks) != 2 || n.Blocks[1].Type != BlockCode {
		t.Fatalf("%+v %v", n, err)
	}
	raw, _ := os.ReadFile(filepath.Join(root, "ext", "Manual.md"))
	if !strings.Contains(string(raw), "id: "+id) || !strings.Contains(string(raw), "```bash {id="+n.Blocks[1].ID+"}") {
		t.Fatalf("normalização: %s", raw)
	}
	_ = os.WriteFile(filepath.Join(root, "ext", "Manual.md"), append(raw, []byte("\npalavra-nova\n")...), 0o644)
	waitFor(t, func() bool { return len(v.Search("palavra-nova")) == 1 })
	if err := os.Rename(filepath.Join(root, "ext", "Manual.md"), filepath.Join(root, "Movida.md")); err != nil {
		t.Fatal(err)
	}
	waitFor(t, func() bool {
		n, err := v.Get(id)
		return err == nil && n.Path == "Movida.md"
	})
	// arquivo criado por fora (ex.: um gráfico gerado por um bloco) aparece na árvore
	_ = os.WriteFile(filepath.Join(root, "plot.png"), []byte("png"), 0o644)
	waitFor(t, func() bool { return strings.Contains(strings.Join(v.Files(), ","), "plot.png") })
	_ = os.RemoveAll(filepath.Join(root, "ext"))
	waitFor(t, func() bool { return !strings.Contains(strings.Join(v.Folders(), ","), "ext") })
	_ = os.MkdirAll(filepath.Join(root, "node_modules", "x"), 0o755)
	_ = os.WriteFile(filepath.Join(root, "node_modules", "x", "README.md"), []byte("x"), 0o644)
	time.Sleep(600 * time.Millisecond)
	for _, n := range v.List() {
		if strings.Contains(n.Path, "node_modules") {
			t.Fatal("node_modules indexado")
		}
	}
}

func waitFor(t *testing.T, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatal("timeout esperando condição")
}

func TestTags(t *testing.T) {
	front := []string{"tags:", "  - Redes", "  - '#k8s'", "autor: eu"}
	tags, rest := splitFrontTags(front)
	if strings.Join(tags, ",") != "Redes,k8s" || len(rest) != 1 {
		t.Fatalf("lista: %v %v", tags, rest)
	}
	if tags, _ := splitFrontTags([]string{"tags: [a, b c]"}); strings.Join(tags, ",") != "a,b,c" {
		t.Fatalf("inline: %v", tags)
	}
	got := inlineTags([]Block{{Type: BlockMarkdown, Content: "# Título\nEstudo #redes/tcp e #Linux, issue #123, `#codigo`\n```\n#naotag\n```\nurl http://x/#ancora (#seguranca)"}})
	if strings.Join(got, ",") != "redes/tcp,Linux,seguranca" {
		t.Fatalf("inlineTags: %v", got)
	}

	v, root := newVault(t)
	n, _ := v.Create("", "Nota", "")
	if _, err := v.Save(n.ID, "Nota", []string{"#Redes", "redes", "k8s"}, []Block{{ID: "m", Type: BlockMarkdown, Content: "fala de #seguranca/firewall"}}); err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(filepath.Join(root, "Nota.md"))
	if !strings.Contains(string(raw), "tags: [Redes, k8s]") {
		t.Fatalf("frontmatter: %s", raw)
	}
	got2, _ := v.Get(n.ID)
	if strings.Join(got2.Tags, ",") != "Redes,k8s" || strings.Join(got2.InlineTags, ",") != "seguranca/firewall" {
		t.Fatalf("Get: %v %v", got2.Tags, got2.InlineTags)
	}
	o, _ := v.Create("", "Outra", "")
	_, _ = v.Save(o.ID, "Outra", []string{"redes/tcp"}, []Block{{ID: "x", Type: BlockMarkdown, Content: "tcp handshake"}})
	tc := map[string]int{}
	for _, x := range v.Tags() {
		tc[x.Tag] = x.Count
	}
	if tc["Redes"] != 1 || tc["redes/tcp"] != 1 || tc["seguranca/firewall"] != 1 {
		t.Fatalf("Tags: %v", tc)
	}
	if hits := v.Search("#redes"); len(hits) != 2 {
		t.Fatalf("#redes deveria achar 2 (inclui redes/tcp): %v", hits)
	}
	if hits := v.Search("#redes handshake"); len(hits) != 1 || hits[0].ID != o.ID {
		t.Fatalf("#redes handshake: %v", hits)
	}
	if hits := v.Search("#seguranca"); len(hits) != 1 || hits[0].ID != n.ID {
		t.Fatalf("#seguranca: %v", hits)
	}
}

func TestEmbeddedImages(t *testing.T) {
	if l := extractLinks([]Block{{Type: BlockMarkdown, Content: "![[assets/foto.png|300]] ![[doc.pdf]] [[Node.js]]"}}); len(l) != 1 || l[0] != "Node.js" {
		t.Fatalf("imagem não é link para nota: %v", l)
	}
	v, _ := newVault(t)
	n, _ := v.Create("", "Com imagem", "")
	_, _ = v.Save(n.ID, "Com imagem", nil, []Block{{ID: "m1", Type: BlockMarkdown, Content: "veja ![[assets/foto.png|300]] e ![[doc.pdf]] e [[Node.js]]"}})
	for _, e := range v.Graph().Edges {
		if e.Target != "ghost:node.js" {
			t.Fatalf("o grafo não deveria ter arestas para anexos: %+v", e)
		}
	}
}

// Migração da versão em que cada ambiente tinha a própria pasta de notas.
func TestMigrateWorkspace(t *testing.T) {
	v, root := newVault(t)
	old := t.TempDir()
	write := func(rel, content string) {
		p := filepath.Join(old, rel)
		_ = os.MkdirAll(filepath.Dir(p), 0o755)
		_ = os.WriteFile(p, []byte(content), 0o644)
	}
	// main: nota simples e uma imagem
	write("main/notes/Redes/TCP.md", "---\nid: tcp001\n---\n\nhandshake ![[attachments/a.png]]\n")
	write("main/notes/attachments/a.png", "imagem-main")
	write("main/.notes-lab/outputs/tcp001.json", `{"c":{"exitCode":0}}`)
	// geral: nota com o mesmo caminho, imagem com o mesmo nome (conteúdo diferente) e outra igual
	write("geral/notes/Redes/TCP.md", "---\nid: tcp002\n---\n\noutra ![[attachments/a.png]] e [[TCP]]\n")
	write("geral/notes/attachments/a.png", "imagem-geral")
	write("geral/notes/Lab/Scan.md", "sem frontmatter [[TCP]]\n")
	write("geral/notes/Lab/igual.txt", "x")
	write("main/notes/Lab/igual.txt", "x")

	n, err := v.MigrateWorkspace("main", true, filepath.Join(old, "main/notes"), filepath.Join(old, "main/.notes-lab"), filepath.Join(old, "bk/main"))
	if err != nil || n != 3 {
		t.Fatal(n, err)
	}
	n, err = v.MigrateWorkspace("geral", false, filepath.Join(old, "geral/notes"), filepath.Join(old, "geral/.notes-lab"), filepath.Join(old, "bk/geral"))
	if err != nil || n != 3 {
		t.Fatal(n, err)
	}
	read := func(rel string) string { b, _ := os.ReadFile(filepath.Join(root, rel)); return string(b) }
	if !strings.Contains(read("Redes/TCP.md"), "id: tcp001") || strings.Contains(read("Redes/TCP.md"), "env:") {
		t.Fatalf("nota do main: %s", read("Redes/TCP.md"))
	}
	g := read("Redes/TCP (geral).md")
	if !strings.Contains(g, "env: geral") || !strings.Contains(g, "![[attachments/a (geral).png]]") || !strings.Contains(g, "[[TCP (geral)]]") {
		t.Fatalf("nota do geral com conflito: %s", g)
	}
	if read("attachments/a (geral).png") != "imagem-geral" || read("attachments/a.png") != "imagem-main" {
		t.Fatal("imagens com o mesmo nome")
	}
	s := read("Lab/Scan.md")
	if !strings.Contains(s, "env: geral") || !strings.Contains(s, "[[TCP (geral)]]") {
		t.Fatalf("nota sem frontmatter: %s", s)
	}
	if _, err := os.Stat(filepath.Join(root, "Lab", "igual (geral).txt")); err == nil {
		t.Fatal("arquivo idêntico não deveria ser duplicado")
	}
	if _, err := os.Stat(filepath.Join(root, ".notes-lab", "outputs", "tcp001.json")); err != nil {
		t.Fatal("saídas deveriam ir para o cofre")
	}
	// backup intacto e pasta antiga vazia (mas existindo: é o ponto de montagem)
	if b, _ := os.ReadFile(filepath.Join(old, "bk/geral/notes/Redes/TCP.md")); !strings.Contains(string(b), "tcp002") {
		t.Fatal("backup")
	}
	if ents, err := os.ReadDir(filepath.Join(old, "geral/notes")); err != nil || len(ents) != 0 {
		t.Fatalf("pasta antiga: %v %v", ents, err)
	}
	// índice
	waitFor(t, func() bool { return len(v.List()) == 3 })
	for _, s := range v.List() {
		if s.Path == "Lab/Scan.md" && s.EnvID != "B" {
			t.Fatalf("Scan deveria rodar no geral: %+v", s)
		}
	}
	// rodar de novo não faz nada
	if n, _ := v.MigrateWorkspace("geral", false, filepath.Join(old, "geral/notes"), filepath.Join(old, "geral/.notes-lab"), filepath.Join(old, "bk/geral2")); n != 0 {
		t.Fatal("segunda migração deveria ser vazia")
	}
}

func TestRenameAssetsDir(t *testing.T) {
	root := t.TempDir()
	write := func(rel, s string) {
		p := filepath.Join(root, filepath.FromSlash(rel))
		_ = os.MkdirAll(filepath.Dir(p), 0o755)
		if err := os.WriteFile(p, []byte(s), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("Nota.md", "---\nid: n1\n---\n\n![[attachments/a.png|200]] e [pdf](attachments/sub/b.pdf) e ![[attachments/c.png]]\n\n![[attachments/n1d.excalidraw]]\n")
	write("Outra.md", "sem anexos, mas cita a palavra attachments/ no texto\n")
	write("attachments/a.png", "A")
	write("attachments/sub/b.pdf", "B")
	write("attachments/c.png", "C-velho")
	write("attachments/n1d.excalidraw", `{"type":"excalidraw","elements":[]}`)
	write("assets/c.png", "C-novo") // conflito
	v, err := New(nil, Options{Languages: []string{"bash"}, Root: root})
	if err != nil {
		t.Fatal(err)
	}
	defer v.Close()
	backup := filepath.Join(t.TempDir(), "bk")
	n, err := v.RenameAssetsDir(backup)
	if err != nil || n != 4 {
		t.Fatalf("movidos %d, %v", n, err)
	}
	if _, err := os.Stat(filepath.Join(root, "attachments")); !os.IsNotExist(err) {
		t.Fatal("a pasta attachments deveria sumir")
	}
	for rel, want := range map[string]string{"assets/a.png": "A", "assets/sub/b.pdf": "B", "assets/c.png": "C-novo", "assets/c (attachments).png": "C-velho"} {
		if b, _ := os.ReadFile(filepath.Join(root, filepath.FromSlash(rel))); string(b) != want {
			t.Fatalf("%s = %q, queria %q", rel, b, want)
		}
	}
	md, _ := os.ReadFile(filepath.Join(root, "Nota.md"))
	for _, want := range []string{"![[assets/a.png|200]]", "](assets/sub/b.pdf)", "![[assets/c (attachments).png]]", "![[assets/n1d.excalidraw]]"} {
		if !strings.Contains(string(md), want) {
			t.Fatalf("link não reescrito (%s):\n%s", want, md)
		}
	}
	if o, _ := os.ReadFile(filepath.Join(root, "Outra.md")); !strings.Contains(string(o), "palavra attachments/ no texto") {
		t.Fatal("texto comum não deveria mudar")
	}
	if b, _ := os.ReadFile(filepath.Join(backup, "Nota.md")); !strings.Contains(string(b), "attachments/a.png") {
		t.Fatal("backup da nota original faltando")
	}
	// o desenho continua carregando pelo caminho novo
	var id string
	for _, s := range v.List() {
		if s.Title == "Nota" {
			id = s.ID
		}
	}
	note, err := v.Get(id)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, b := range note.Blocks {
		if b.Type == BlockDrawing && b.Src == "assets/n1d.excalidraw" {
			found = true
		}
	}
	if !found {
		t.Fatalf("desenho não achado: %+v", note.Blocks)
	}
	// rodar de novo não faz nada
	if n, err := v.RenameAssetsDir(backup); n != 0 || err != nil {
		t.Fatalf("segunda vez: %d %v", n, err)
	}
}

// A busca devolve cada linha onde o termo aparece, sem a marcação do markdown.
func TestSearchSnippets(t *testing.T) {
	v, _ := newVault(t)
	n, _ := v.Create("Redes", "Handshake TCP", "")
	body := "O TCP abre uma conexão em **três passos**.\n\n1. O cliente manda `SYN` com o seu número inicial.\n2. O servidor responde `SYN-ACK`, confirmando.\n3. O cliente confirma com `ACK`."
	code := "tcpdump 'tcp[tcpflags] & tcp-syn != 0'"
	if _, err := v.Save(n.ID, n.Title, nil, []Block{{ID: "a", Type: BlockMarkdown, Content: body}, {ID: "b", Type: BlockCode, Language: "bash", Content: code}}); err != nil {
		t.Fatal(err)
	}
	o, _ := v.Create("", "Outra", "")
	_, _ = v.Save(o.ID, o.Title, nil, []Block{{ID: "c", Type: BlockMarkdown, Content: "nada a ver"}})

	hits := v.Search("syn")
	if len(hits) != 1 || hits[0].ID != n.ID {
		t.Fatalf("hits: %+v", hits)
	}
	h := hits[0]
	want := []string{"O cliente manda SYN com o seu número inicial.", "O servidor responde SYN-ACK, confirmando.", "tcpdump 'tcp[tcpflags] & tcp-syn != 0'"}
	if h.Matches != 3 || strings.Join(h.Snippets, "|") != strings.Join(want, "|") || h.Snippet != want[0] {
		t.Fatalf("trechos: %d %q", h.Matches, h.Snippets)
	}
	// só no título: sem trechos
	if hits := v.Search("handshake"); len(hits) != 1 || len(hits[0].Snippets) != 0 || hits[0].Matches != 0 {
		t.Fatalf("título: %+v", hits)
	}
	// limite de trechos, mas a contagem é de todas as linhas
	lines := make([]string, 8)
	for i := range lines {
		lines[i] = fmt.Sprintf("- linha %d com porta", i)
	}
	_, _ = v.Save(o.ID, o.Title, nil, []Block{{ID: "c", Type: BlockMarkdown, Content: strings.Join(lines, "\n")}})
	hits = v.Search("porta")
	if len(hits) != 1 || hits[0].Matches != 8 || len(hits[0].Snippets) != maxSnippets || hits[0].Snippets[0] != "linha 0 com porta" {
		t.Fatalf("limite: %+v", hits)
	}
}

// Cards do Anki ficam numa cerca ```anki e voltam iguais.
func TestCardsBlockRoundTrip(t *testing.T) {
	cards := "P: Quantos passos tem o handshake do TCP?\nR: Três: `SYN`, `SYN-ACK` e `ACK`.\n^c-a1b2c3\n\nP: Código?\nR: ```\nprint(1)\n```\n^c-d4e5f6"
	blocks := []Block{
		{ID: "m1", Type: BlockMarkdown, Content: "Texto"},
		{ID: "k1", Type: BlockCards, Content: cards},
	}
	raw := serialize("abc", "", nil, nil, blocks)
	if !strings.Contains(raw, "````anki {id=k1}") {
		t.Fatalf("cerca: %s", raw)
	}
	p := parse(raw, knownLang)
	if len(p.blocks) != 2 || p.blocks[1].Type != BlockCards || p.blocks[1].ID != "k1" || p.blocks[1].Content != cards {
		t.Fatalf("cards: %+v", p.blocks)
	}
	// escrito à mão, sem id: ganha um
	p = parse("Texto\n\n```anki\nP: a\nR: b\n```\n", knownLang)
	if len(p.blocks) != 2 || p.blocks[1].Type != BlockCards || p.blocks[1].ID == "" || !p.missingIDs {
		t.Fatalf("sem id: %+v", p.blocks)
	}
}
