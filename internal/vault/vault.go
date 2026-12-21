package vault

import (
	"crypto/sha1"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/fsnotify/fsnotify"

	"notes_lab/internal/bus"
)

var ErrNotFound = errors.New("nota não encontrada")

// maxFiles limita quantos arquivos (que não são notas) a árvore mostra.
const maxFiles = 20000

// Options configura o vault.
type Options struct {
	Languages []string // ids das linguagens executáveis (cercas com elas viram blocos de código)
	// Root é a pasta do cofre no host (montada em /workspace/notes nos ambientes).
	Root string
	// FixPerms é chamado quando o app não consegue escrever em algo do cofre
	// (ex.: arquivo criado como root dentro de um container). Recebe o caminho
	// relativo ao cofre e deve deixar o host conseguir escrever ali.
	FixPerms func(rel string) error
}

type entry struct {
	id, rel string // rel: relativo ao cofre, com "/"
	title   string
	env     string   // env: do frontmatter (nome do ambiente); "" = main
	links   []string // alvos dos [[links]]
	tags    []string // frontmatter + #tags do texto
	text    string
	mod     time.Time
	size    int64
	hash    string
}

// Vault é o cofre de notas: uma pasta com pastas e arquivos de verdade. Cada
// nota diz em que ambiente roda (env: no frontmatter; sem ele, no main).
type Vault struct {
	bus  *bus.Bus
	opts Options
	lang map[string]bool
	root string

	mu      sync.Mutex
	notes   map[string]*entry // id -> nota
	byPath  map[string]string // rel (minúsculo) -> id
	folders map[string]bool
	files   map[string]bool // arquivos que não são notas (imagens, PDFs, código…)
	watched map[string]bool // diretórios observados
	// ambientes: nome (minúsculo) -> id, e o id do main
	envByName map[string]string
	envName   map[string]string
	defEnv    string

	w      *fsnotify.Watcher
	tmu    sync.Mutex
	timers map[string]*time.Timer
}

func New(b *bus.Bus, opts Options) (*Vault, error) {
	if opts.Root == "" {
		return nil, errors.New("cofre sem pasta")
	}
	for _, d := range []string{opts.Root, filepath.Join(opts.Root, MetaDir)} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			return nil, err
		}
	}
	v := &Vault{bus: b, opts: opts, lang: map[string]bool{}, root: opts.Root,
		notes: map[string]*entry{}, byPath: map[string]string{}, folders: map[string]bool{}, files: map[string]bool{},
		watched: map[string]bool{}, envByName: map[string]string{}, envName: map[string]string{}, timers: map[string]*time.Timer{}}
	for _, l := range opts.Languages {
		v.lang[l] = true
	}
	if w, err := fsnotify.NewWatcher(); err != nil {
		log.Printf("vault: sem watcher de arquivos: %v", err)
	} else {
		v.w = w
		go v.loop()
	}
	v.rescan()
	return v, nil
}

func (v *Vault) Close() {
	if v.w != nil {
		v.w.Close()
	}
}

// Root é a pasta do cofre no host.
func (v *Vault) Root() string { return v.root }

func (v *Vault) known(lang string) bool { return v.lang[lang] }

func (v *Vault) emit(name string, data any) {
	if v.bus != nil {
		v.bus.Emit(name, data)
	}
}

// changed avisa o frontend (com debounce) que a lista de notas/arquivos mudou.
func (v *Vault) changed() {
	v.debounce("changed", 120*time.Millisecond, func() { v.emit("notes:changed", nil) })
}

func (v *Vault) debounce(key string, d time.Duration, fn func()) {
	v.tmu.Lock()
	defer v.tmu.Unlock()
	if t, ok := v.timers[key]; ok {
		t.Stop()
	}
	v.timers[key] = time.AfterFunc(d, func() {
		v.tmu.Lock()
		delete(v.timers, key)
		v.tmu.Unlock()
		fn()
	})
}

// ---------------------------------------------------------------- ambientes

// SetEnv registra um ambiente (nome usado no env: das notas).
func (v *Vault) SetEnv(id, name string, isDefault bool) {
	v.mu.Lock()
	for n, eid := range v.envByName {
		if eid == id {
			delete(v.envByName, n)
		}
	}
	v.envByName[strings.ToLower(name)] = id
	v.envName[id] = name
	if isDefault {
		v.defEnv = id
	}
	v.mu.Unlock()
	v.changed()
}

// ForgetEnv esquece um ambiente excluído. As notas com env: dele continuam
// com o nome no arquivo (se um ambiente com o mesmo nome voltar, elas voltam
// para ele) e, enquanto isso, rodam no main.
func (v *Vault) ForgetEnv(id string) {
	v.mu.Lock()
	for n, eid := range v.envByName {
		if eid == id {
			delete(v.envByName, n)
		}
	}
	delete(v.envName, id)
	v.mu.Unlock()
	v.changed()
}

// envOf resolve o ambiente da nota: o id e se o env: aponta para um ambiente
// que não existe (aí ela roda no main).
func (v *Vault) envOf(e *entry) (id string, missing bool) {
	if e.env == "" {
		return v.defEnv, false
	}
	if id, ok := v.envByName[strings.ToLower(e.env)]; ok {
		return id, false
	}
	return v.defEnv, true
}

// envLine é o valor de env: para um ambiente ("" para o main).
func (v *Vault) envLine(envID string) string {
	if envID == "" || envID == v.defEnv {
		return ""
	}
	return v.envName[envID]
}

// ---------------------------------------------------------------- caminhos

func (v *Vault) abs(rel string) string { return filepath.Join(v.root, filepath.FromSlash(rel)) }

func (v *Vault) metaFile(kind, id string) string {
	return filepath.Join(v.root, MetaDir, kind, id+".json")
}

func key(rel string) string { return strings.ToLower(rel) }

func titleOf(rel string) string {
	b := path.Base(rel)
	if strings.HasSuffix(strings.ToLower(b), ".md") {
		b = b[:len(b)-3]
	}
	return b
}

func dirOf(rel string) string {
	d := path.Dir(rel)
	if d == "." {
		return ""
	}
	return d
}

func isMD(name string) bool { return strings.HasSuffix(strings.ToLower(name), ".md") }

// cleanRel normaliza um caminho relativo ao cofre, sem sair dele.
func cleanRel(p string) (string, error) {
	p = path.Clean("/" + strings.ReplaceAll(strings.TrimSpace(p), "\\", "/"))[1:]
	for _, seg := range strings.Split(p, "/") {
		if strings.HasPrefix(seg, ".") {
			return "", fmt.Errorf("nome inválido: %q", seg)
		}
	}
	return p, nil
}

var badTitle = regexp.MustCompile(`[/\\\[\]|\x00-\x1f]`)

func sanitizeTitle(t string) string {
	t = strings.TrimSpace(badTitle.ReplaceAllString(t, "-"))
	t = strings.TrimLeft(t, ".")
	if len([]rune(t)) > 120 {
		t = string([]rune(t)[:120])
	}
	return strings.TrimSpace(t)
}

func joinRel(dir, name string) string {
	if dir == "" {
		return name
	}
	return dir + "/" + name
}

func under(rel, dir string) bool { return rel == dir || strings.HasPrefix(rel, dir+"/") }

// skipDir: pastas que não fazem parte da árvore.
func skipDir(abs, name string) bool {
	switch {
	case strings.HasPrefix(name, "."), name == "node_modules", name == "__pycache__", name == "site-packages":
		return true
	}
	for _, marker := range []string{".git", "pyvenv.cfg"} { // repositórios clonados e virtualenvs
		if _, err := os.Lstat(filepath.Join(abs, marker)); err == nil {
			return true
		}
	}
	return false
}

func derivedID(rel string) string {
	h := sha1.Sum([]byte(rel))
	return "p" + hex.EncodeToString(h[:])[:11]
}

func hashOf(b []byte) string {
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

// writeFile grava de forma atômica (arquivo temporário + rename). Se o host não
// tiver permissão (arquivo criado como root num container), pede FixPerms e tenta de novo.
func (v *Vault) writeFile(abs string, data []byte) error {
	err := writeAtomic(abs, data)
	if err != nil && errors.Is(err, fs.ErrPermission) && v.opts.FixPerms != nil {
		if rel, rerr := filepath.Rel(v.root, filepath.Dir(abs)); rerr == nil {
			if ferr := v.opts.FixPerms(filepath.ToSlash(rel)); ferr == nil {
				err = writeAtomic(abs, data)
			}
		}
	}
	return err
}

func writeAtomic(abs string, data []byte) error {
	dir := filepath.Dir(abs)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	tmp := filepath.Join(dir, "."+filepath.Base(abs)+".tmp-"+newID(3))
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	if err := os.Rename(tmp, abs); err != nil {
		os.Remove(tmp)
		return err
	}
	return nil
}

// withPerms roda uma operação de arquivo e, se faltar permissão, pede FixPerms e tenta de novo.
func (v *Vault) withPerms(abs string, op func() error) error {
	err := op()
	if err != nil && errors.Is(err, fs.ErrPermission) && v.opts.FixPerms != nil {
		if rel, rerr := filepath.Rel(v.root, abs); rerr == nil {
			if v.opts.FixPerms(filepath.ToSlash(rel)) == nil {
				err = op()
			}
		}
	}
	return err
}

// ---------------------------------------------------------------- índice

func (v *Vault) dropLocked(id string) {
	if e, ok := v.notes[id]; ok {
		if v.byPath[key(e.rel)] == id {
			delete(v.byPath, key(e.rel))
		}
		delete(v.notes, id)
	}
}

func (v *Vault) setLocked(e *entry) {
	if old, ok := v.notes[e.id]; ok && old.rel != e.rel {
		if v.byPath[key(old.rel)] == e.id {
			delete(v.byPath, key(old.rel))
		}
	}
	v.notes[e.id] = e
	v.byPath[key(e.rel)] = e.id
}

// rescan percorre o cofre e atualiza índice, pastas, arquivos e watches.
func (v *Vault) rescan() {
	root := v.root
	folders := map[string]bool{}
	files := map[string]bool{}
	var notes, dirs []string
	_ = filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			if d != nil && d.IsDir() && p != root {
				return filepath.SkipDir
			}
			return nil
		}
		rel, _ := filepath.Rel(root, p)
		rel = filepath.ToSlash(rel)
		if d.IsDir() {
			if p != root {
				if skipDir(p, d.Name()) {
					return filepath.SkipDir
				}
				folders[rel] = true
			}
			dirs = append(dirs, p)
			return nil
		}
		if strings.HasPrefix(d.Name(), ".") {
			return nil
		}
		if isMD(d.Name()) && d.Type().IsRegular() {
			notes = append(notes, rel)
		} else if len(files) < maxFiles && (d.Type().IsRegular() || d.Type()&fs.ModeSymlink != 0) {
			files[rel] = true
		}
		return nil
	})

	v.mu.Lock()
	v.folders = folders
	v.files = files
	seen := map[string]bool{}
	for _, rel := range notes {
		seen[key(rel)] = true
	}
	for id, e := range v.notes {
		if !seen[key(e.rel)] {
			v.dropLocked(id)
		}
	}
	var external []string
	for _, rel := range notes {
		prev := v.notes[v.byPath[key(rel)]]
		prevHash := ""
		if prev != nil {
			prevHash = prev.hash
		}
		if changed, id := v.indexLocked(rel); changed && prev != nil && prev.id == id && prevHash != "" {
			external = append(external, id)
		}
	}
	want := map[string]bool{}
	for _, d := range dirs {
		want[d] = true
		if !v.watched[d] && v.w != nil {
			if err := v.w.Add(d); err == nil {
				v.watched[d] = true
			}
		}
	}
	for d := range v.watched {
		if !want[d] {
			if v.w != nil {
				_ = v.w.Remove(d)
			}
			delete(v.watched, d)
		}
	}
	v.mu.Unlock()
	for _, id := range external {
		v.emit("note:external", map[string]any{"id": id})
	}
	v.changed()
}

// indexLocked (re)lê um arquivo de nota. changed=true se o conteúdo mudou.
func (v *Vault) indexLocked(rel string) (changed bool, id string) {
	abs := v.abs(rel)
	prevID := v.byPath[key(rel)]
	st, err := os.Stat(abs)
	if err != nil || st.IsDir() {
		if prevID != "" {
			v.dropLocked(prevID)
			return true, prevID
		}
		return false, ""
	}
	if prev := v.notes[prevID]; prev != nil && prev.rel == rel && prev.mod.Equal(st.ModTime()) && prev.size == st.Size() {
		return false, prevID
	}
	raw, err := os.ReadFile(abs)
	if err != nil {
		return false, prevID
	}
	p := parse(string(raw), v.known)
	id = p.id
	if id == "" {
		id = derivedID(rel)
	}
	if other := v.notes[id]; other != nil && !strings.EqualFold(other.rel, rel) {
		if _, err := os.Stat(v.abs(other.rel)); err == nil {
			id = derivedID(rel) // cópia de outra nota: ganha um id próprio
		} else {
			v.dropLocked(other.id) // o arquivo foi movido/renomeado por fora
		}
	}
	if prevID != "" && prevID != id {
		v.dropLocked(prevID)
	}
	h := hashOf(raw)
	prev := v.notes[id]
	v.setLocked(&entry{id: id, rel: rel, title: titleOf(rel), env: p.env, links: extractLinks(p.blocks),
		tags: normalizeTags(append(append([]string{}, p.tags...), inlineTags(p.blocks)...)),
		text: plainText(p.blocks), mod: st.ModTime(), size: st.Size(), hash: h})
	return prev == nil || prev.hash != h, id
}

func plainText(blocks []Block) string {
	var sb strings.Builder
	for _, b := range blocks {
		if b.Type != BlockDrawing {
			sb.WriteString(b.Content)
			sb.WriteString("\n")
		}
	}
	return sb.String()
}

// ---------------------------------------------------------------- watcher

func (v *Vault) loop() {
	for {
		select {
		case ev, ok := <-v.w.Events:
			if !ok {
				return
			}
			v.handle(ev)
		case err, ok := <-v.w.Errors:
			if !ok {
				return
			}
			log.Printf("vault: watcher: %v", err)
		}
	}
}

func (v *Vault) locate(abs string) (rel string, ok bool) {
	if abs == v.root {
		return "", true
	}
	if strings.HasPrefix(abs, v.root+string(filepath.Separator)) {
		r, _ := filepath.Rel(v.root, abs)
		return filepath.ToSlash(r), true
	}
	return "", false
}

func (v *Vault) handle(ev fsnotify.Event) {
	name := filepath.Base(ev.Name)
	if strings.HasPrefix(name, ".") || ev.Op == fsnotify.Chmod {
		return
	}
	rel, ok := v.locate(ev.Name)
	if !ok || rel == "" {
		return
	}
	if isMD(name) {
		v.debounce("f:"+ev.Name, 150*time.Millisecond, func() { v.refreshFile(rel) })
		return
	}
	if ev.Op == fsnotify.Write {
		return // conteúdo de um arquivo comum mudou: a árvore não muda
	}
	// pastas e arquivos criados, removidos ou renomeados: varre de novo
	v.debounce("rescan", 300*time.Millisecond, v.rescan)
}

func (v *Vault) refreshFile(rel string) {
	v.mu.Lock()
	// arquivos dentro de pastas ignoradas (node_modules etc.) não são notas
	for d := dirOf(rel); d != ""; d = dirOf(d) {
		if skipDir(v.abs(d), path.Base(d)) {
			v.mu.Unlock()
			return
		}
	}
	prev := v.notes[v.byPath[key(rel)]]
	prevHash := ""
	if prev != nil {
		prevHash = prev.hash
	}
	changed, id := v.indexLocked(rel)
	_, exists := v.notes[id]
	v.mu.Unlock()
	if !changed {
		return
	}
	v.changed()
	if prev != nil && prev.id == id && prevHash != "" {
		v.emit("note:external", map[string]any{"id": id, "deleted": !exists})
	}
}

// ---------------------------------------------------------------- leitura

func (v *Vault) summary(e *entry) NoteSummary {
	tags := e.tags
	if tags == nil {
		tags = []string{}
	}
	env, missing := v.envOf(e)
	return NoteSummary{ID: e.id, EnvID: env, EnvName: e.env, EnvMissing: missing, Path: e.rel, Title: e.title, Tags: tags,
		UpdatedAt: e.mod.UTC().Format(time.RFC3339)}
}

// Tags lista as tags em uso, com o número de notas de cada uma.
func (v *Vault) Tags() []TagCount {
	v.mu.Lock()
	defer v.mu.Unlock()
	count := map[string]int{}
	name := map[string]string{}
	for _, e := range v.notes {
		for _, t := range e.tags {
			k := strings.ToLower(t)
			count[k]++
			if _, ok := name[k]; !ok {
				name[k] = t
			}
		}
	}
	out := make([]TagCount, 0, len(count))
	for k, c := range count {
		out = append(out, TagCount{Tag: name[k], Count: c})
	}
	sort.Slice(out, func(i, j int) bool { return strings.ToLower(out[i].Tag) < strings.ToLower(out[j].Tag) })
	return out
}

// hasTag: a nota tem a tag ou uma tag filha dela ("redes" casa com "redes/tcp").
func hasTag(e *entry, tag string) bool {
	tag = strings.ToLower(tag)
	for _, t := range e.tags {
		t = strings.ToLower(t)
		if t == tag || strings.HasPrefix(t, tag+"/") {
			return true
		}
	}
	return false
}

func (v *Vault) List() []NoteSummary {
	v.mu.Lock()
	defer v.mu.Unlock()
	out := make([]NoteSummary, 0, len(v.notes))
	for _, e := range v.notes {
		out = append(out, v.summary(e))
	}
	sort.Slice(out, func(i, j int) bool { return strings.ToLower(out[i].Path) < strings.ToLower(out[j].Path) })
	return out
}

// Folders lista as pastas do cofre (inclusive vazias).
func (v *Vault) Folders() []string {
	v.mu.Lock()
	defer v.mu.Unlock()
	out := make([]string, 0, len(v.folders))
	for f := range v.folders {
		out = append(out, f)
	}
	sort.Slice(out, func(i, j int) bool { return strings.ToLower(out[i]) < strings.ToLower(out[j]) })
	return out
}

// Files lista os arquivos do cofre que não são notas (imagens, PDFs, código…).
func (v *Vault) Files() []string {
	v.mu.Lock()
	defer v.mu.Unlock()
	out := make([]string, 0, len(v.files))
	for f := range v.files {
		out = append(out, f)
	}
	sort.Slice(out, func(i, j int) bool { return strings.ToLower(out[i]) < strings.ToLower(out[j]) })
	return out
}

// Get lê a nota do disco. Se faltar o id no frontmatter ou em algum bloco de
// código (arquivo escrito à mão), grava a versão normalizada.
func (v *Vault) Get(id string) (*Note, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	return v.getLocked(id)
}

func (v *Vault) getLocked(id string) (*Note, error) {
	e := v.notes[id]
	if e == nil {
		return nil, ErrNotFound
	}
	raw, err := os.ReadFile(v.abs(e.rel))
	if err != nil {
		return nil, err
	}
	p := parse(string(raw), v.known)
	if p.id != id || p.missingIDs {
		if err := v.writeNoteLocked(e, serialize(id, p.env, p.tags, p.front, p.blocks), p.blocks, p.tags, p.env); err != nil {
			log.Printf("vault: normalizar %s: %v", e.rel, err)
		}
	}
	if len(p.blocks) == 0 {
		p.blocks = []Block{{ID: newID(4), Type: BlockMarkdown}}
	}
	outs := v.readOutputs(id)
	for i := range p.blocks {
		b := &p.blocks[i]
		switch b.Type {
		case BlockDrawing:
			if rel := v.findAttachment(b.Src); rel != "" {
				b.Src = rel
				if data, err := os.ReadFile(v.abs(rel)); err == nil {
					b.Content = string(data)
				}
			}
		case BlockCode:
			b.Output = outs[b.ID]
		}
	}
	return v.noteOf(v.notes[id], p.blocks, p.tags), nil
}

func (v *Vault) noteOf(e *entry, blocks []Block, tags []string) *Note {
	if tags == nil {
		tags = []string{}
	}
	env, missing := v.envOf(e)
	return &Note{ID: e.id, EnvID: env, EnvName: e.env, EnvMissing: missing, Path: e.rel, Title: e.title, Blocks: blocks, Tags: tags,
		InlineTags: inlineTags(blocks), UpdatedAt: e.mod.UTC().Format(time.RFC3339), FullPath: NotesMount + "/" + e.rel}
}

// findAttachment acha o arquivo do desenho: no caminho indicado ou, se a nota
// foi movida, pelo nome em qualquer pasta do cofre.
func (v *Vault) findAttachment(src string) string {
	src, err := cleanRelLoose(src)
	if err != nil || src == "" {
		return ""
	}
	if _, err := os.Stat(v.abs(src)); err == nil {
		return src
	}
	base := path.Base(src)
	found := ""
	root := v.root
	_ = filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			if d != nil && d.IsDir() && p != root {
				return filepath.SkipDir
			}
			return nil
		}
		if d.IsDir() && p != root && (strings.HasPrefix(d.Name(), ".") || d.Name() == "node_modules") {
			return filepath.SkipDir
		}
		if !d.IsDir() && d.Name() == base {
			r, _ := filepath.Rel(root, p)
			found = filepath.ToSlash(r)
			return filepath.SkipAll
		}
		return nil
	})
	return found
}

// cleanRelLoose aceita "assets/x.excalidraw" (pasta sem ponto inicial).
func cleanRelLoose(p string) (string, error) {
	p = path.Clean("/" + strings.ReplaceAll(strings.TrimSpace(p), "\\", "/"))[1:]
	if strings.HasPrefix(p, "..") {
		return "", errors.New("fora do cofre")
	}
	return p, nil
}

func (v *Vault) readOutputs(id string) map[string]*RunOutput {
	out := map[string]*RunOutput{}
	if raw, err := os.ReadFile(v.metaFile("outputs", id)); err == nil {
		_ = json.Unmarshal(raw, &out)
	}
	return out
}

func (v *Vault) writeJSON(abs string, x any) error {
	raw, err := json.Marshal(x)
	if err != nil {
		return err
	}
	return v.writeFile(abs, raw)
}

// writeNoteLocked grava o .md e atualiza o índice (sem disparar "alterada por fora").
func (v *Vault) writeNoteLocked(e *entry, content string, blocks []Block, tags []string, env string) error {
	abs := v.abs(e.rel)
	data := []byte(content)
	if err := v.writeFile(abs, data); err != nil {
		return err
	}
	ne := &entry{id: e.id, rel: e.rel, title: titleOf(e.rel), env: env, links: extractLinks(blocks),
		tags: normalizeTags(append(append([]string{}, tags...), inlineTags(blocks)...)),
		text: plainText(blocks), hash: hashOf(data)}
	if st, err := os.Stat(abs); err == nil {
		ne.mod, ne.size = st.ModTime(), st.Size()
	}
	v.setLocked(ne)
	return nil
}

// Locate devolve o ambiente onde a nota roda e o caminho do arquivo dentro dele.
func (v *Vault) Locate(id string) (envID, fullPath string, err error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	e := v.notes[id]
	if e == nil {
		return "", "", ErrNotFound
	}
	env, _ := v.envOf(e)
	return env, NotesMount + "/" + e.rel, nil
}

// ---------------------------------------------------------------- escrita

func (v *Vault) existsLocked(rel string) bool {
	if _, ok := v.byPath[key(rel)]; ok {
		return true
	}
	_, err := os.Lstat(v.abs(rel))
	return err == nil
}

// folderEnvLocked é o ambiente mais usado pelas notas da pasta (para notas
// novas nela); sem notas, o main.
func (v *Vault) folderEnvLocked(folder string) string {
	count := map[string]int{}
	best, bestN := "", 0
	for _, e := range v.notes {
		if dirOf(e.rel) != folder {
			continue
		}
		id, missing := v.envOf(e)
		if missing {
			continue
		}
		count[id]++
		if count[id] > bestN || (count[id] == bestN && id == v.defEnv) {
			best, bestN = id, count[id]
		}
	}
	if best == "" {
		return v.defEnv
	}
	return best
}

// Create cria uma nota vazia na pasta indicada. envID "" = o ambiente mais
// usado na pasta (ou o main). Se o título já existir, acrescenta um número.
func (v *Vault) Create(folder, title, envID string) (*Note, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	n, err := v.createLocked(folder, title, envID, nil, "")
	if err == nil {
		v.changed()
	}
	return n, err
}

func (v *Vault) createLocked(folder, title, envID string, blocks []Block, id string) (*Note, error) {
	folder, err := cleanRel(folder)
	if err != nil {
		return nil, err
	}
	if envID == "" {
		envID = v.folderEnvLocked(folder)
	} else if _, ok := v.envName[envID]; !ok {
		return nil, errors.New("ambiente não encontrado")
	}
	title = sanitizeTitle(title)
	if title == "" {
		title = "Sem título"
	}
	base := title
	for i := 2; v.existsLocked(joinRel(folder, title+".md")); i++ {
		title = fmt.Sprintf("%s %d", base, i)
	}
	if id == "" || v.notes[id] != nil {
		id = newID(6)
	}
	if len(blocks) == 0 {
		blocks = []Block{{ID: newID(4), Type: BlockMarkdown}}
	}
	env := v.envLine(envID)
	e := &entry{id: id, rel: joinRel(folder, title+".md"), env: env}
	if err := v.writeDrawingsLocked(blocks, nil); err != nil {
		return nil, err
	}
	if err := v.writeNoteLocked(e, serialize(id, env, nil, nil, blocks), blocks, nil, env); err != nil {
		return nil, err
	}
	v.writeOutputsLocked(id, e.rel, blocks)
	if folder != "" {
		v.addFolderLocked(folder)
	}
	return v.noteOf(v.notes[id], blocks, nil), nil
}

func (v *Vault) addFolderLocked(folder string) {
	for f := folder; f != ""; f = dirOf(f) {
		v.folders[f] = true
	}
}

// Open abre a nota pelo título (clique num [[link]]) e a cria se não existir,
// na mesma pasta e no mesmo ambiente da nota de origem.
func (v *Vault) Open(title, fromID string) (*Note, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	dir, env := "", ""
	if from := v.notes[fromID]; from != nil {
		dir = dirOf(from.rel)
		env, _ = v.envOf(from)
	}
	if id := v.resolveLocked(title, dir); id != "" {
		return v.getLocked(id)
	}
	t := strings.TrimSuffix(strings.TrimSpace(title), ".md")
	if strings.Contains(t, "/") {
		dir, t = dirOf(t), path.Base(t)
	}
	n, err := v.createLocked(dir, t, env, nil, "")
	if err == nil {
		v.changed()
	}
	return n, err
}

// Save grava título e blocos. Mudar o título renomeia o arquivo e atualiza os
// [[links]] das outras notas que apontavam para ela.
func (v *Vault) Save(id, title string, tags []string, blocks []Block) (*Note, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	e := v.notes[id]
	if e == nil {
		return nil, ErrNotFound
	}
	var front []string
	var oldBlocks []Block
	env := e.env
	if raw, err := os.ReadFile(v.abs(e.rel)); err == nil {
		p := parse(string(raw), v.known)
		front, oldBlocks, env = p.front, p.blocks, p.env
	}
	title = sanitizeTitle(title)
	if title == "" {
		return nil, errors.New("o título não pode ficar vazio")
	}
	var touched []string
	if title != e.title {
		newRel := joinRel(dirOf(e.rel), title+".md")
		if !strings.EqualFold(newRel, e.rel) && v.existsLocked(newRel) {
			return nil, fmt.Errorf("já existe uma nota chamada %q nesta pasta", title)
		}
		referrers := v.referrersLocked(id)
		if err := os.Rename(v.abs(e.rel), v.abs(newRel)); err != nil {
			return nil, err
		}
		oldTitle := e.title
		e = &entry{id: id, rel: newRel, title: title, env: e.env, links: e.links, tags: e.tags, text: e.text, mod: e.mod, size: e.size, hash: e.hash}
		v.setLocked(e)
		touched = v.rewriteLinksLocked(referrers, oldTitle, title)
	}
	blocks = append([]Block(nil), blocks...)
	if err := v.writeDrawingsLocked(blocks, oldBlocks); err != nil {
		return nil, err
	}
	tags = normalizeTags(tags)
	if err := v.writeNoteLocked(e, serialize(id, env, tags, front, blocks), blocks, tags, env); err != nil {
		return nil, err
	}
	v.writeOutputsLocked(id, e.rel, blocks)
	n := v.noteOf(v.notes[id], blocks, tags)
	go func() {
		for _, t := range touched {
			v.emit("note:external", map[string]any{"id": t})
		}
	}()
	v.changed()
	return n, nil
}

// SetEnv troca o ambiente onde a nota roda (env: no frontmatter). O histórico
// de arquivos alterados é do ambiente antigo e é descartado.
func (v *Vault) SetNoteEnv(id, envID string) (*NoteSummary, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	e := v.notes[id]
	if e == nil {
		return nil, ErrNotFound
	}
	if _, ok := v.envName[envID]; !ok {
		return nil, errors.New("ambiente não encontrado")
	}
	raw, err := os.ReadFile(v.abs(e.rel))
	if err != nil {
		return nil, err
	}
	p := parse(string(raw), v.known)
	pid := p.id
	if pid == "" {
		pid = id
	}
	env := v.envLine(envID)
	if err := v.writeNoteLocked(e, serialize(pid, env, p.tags, p.front, p.blocks), p.blocks, p.tags, env); err != nil {
		return nil, err
	}
	_ = os.Remove(v.metaFile("changes", id))
	v.changed()
	s := v.summary(v.notes[id])
	return &s, nil
}

// writeDrawingsLocked grava os desenhos alterados e apaga os que saíram da nota.
func (v *Vault) writeDrawingsLocked(blocks, old []Block) error {
	keep := map[string]bool{}
	for i := range blocks {
		b := &blocks[i]
		if b.Type != BlockDrawing {
			continue
		}
		if b.Src == "" {
			b.Src = drawingSrc(*b)
		}
		src, err := cleanRelLoose(b.Src)
		if err != nil {
			return err
		}
		b.Src = src
		keep[src] = true
		if b.Content == "" {
			continue
		}
		abs := v.abs(src)
		if cur, err := os.ReadFile(abs); err == nil && string(cur) == b.Content {
			continue
		}
		if err := v.writeFile(abs, []byte(b.Content)); err != nil {
			return err
		}
	}
	for _, b := range old {
		if b.Type != BlockDrawing {
			continue
		}
		src := v.findAttachment(b.Src)
		if src != "" && !keep[src] && !keep[b.Src] && path.Base(path.Dir(src)) == Attach {
			_ = os.Remove(v.abs(src))
		}
	}
	return nil
}

func (v *Vault) writeOutputsLocked(id, rel string, blocks []Block) {
	outs := map[string]*RunOutput{}
	for _, b := range blocks {
		if b.Type == BlockCode && b.Output != nil {
			outs[b.ID] = b.Output
		}
	}
	f := v.metaFile("outputs", id)
	if len(outs) == 0 {
		_ = os.Remove(f)
		return
	}
	if err := v.writeJSON(f, outs); err != nil {
		log.Printf("vault: saídas de %s: %v", rel, err)
	}
}

// SaveOutput guarda a saída de uma execução (chamado pelo runner).
func (v *Vault) SaveOutput(id, blockID string, out *RunOutput) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.notes[id] == nil {
		return ErrNotFound
	}
	outs := v.readOutputs(id)
	outs[blockID] = out
	return v.writeJSON(v.metaFile("outputs", id), outs)
}

// referrersLocked: notas cujos links apontam para id.
func (v *Vault) referrersLocked(id string) []string {
	var out []string
	for oid, o := range v.notes {
		if oid == id {
			continue
		}
		for _, l := range o.links {
			if v.resolveLocked(l, dirOf(o.rel)) == id {
				out = append(out, oid)
				break
			}
		}
	}
	return out
}

func (v *Vault) rewriteLinksLocked(ids []string, oldTitle, newTitle string) []string {
	re := regexp.MustCompile(`(?i)\[\[\s*` + regexp.QuoteMeta(oldTitle) + `\s*((?:#[^\[\]|\n]*)?(?:\|[^\[\]\n]*)?)\]\]`)
	var touched []string
	for _, oid := range ids {
		o := v.notes[oid]
		raw, err := os.ReadFile(v.abs(o.rel))
		if err != nil {
			continue
		}
		p := parse(string(raw), v.known)
		changed := false
		for i := range p.blocks {
			if p.blocks[i].Type != BlockMarkdown {
				continue
			}
			nc := re.ReplaceAllString(p.blocks[i].Content, "[["+strings.ReplaceAll(newTitle, "$", "$$")+"$1]]")
			if nc != p.blocks[i].Content {
				p.blocks[i].Content, changed = nc, true
			}
		}
		if !changed {
			continue
		}
		pid := p.id
		if pid == "" {
			pid = oid
		}
		if err := v.writeNoteLocked(o, serialize(pid, p.env, p.tags, p.front, p.blocks), p.blocks, p.tags, p.env); err == nil {
			touched = append(touched, oid)
		}
	}
	return touched
}

// Delete apaga a nota, seus desenhos em assets/ e as saídas guardadas.
func (v *Vault) Delete(id string) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	e := v.notes[id]
	if e == nil {
		return ErrNotFound
	}
	if raw, err := os.ReadFile(v.abs(e.rel)); err == nil {
		for _, b := range parse(string(raw), v.known).blocks {
			if b.Type == BlockDrawing {
				if src := v.findAttachment(b.Src); src != "" && path.Base(path.Dir(src)) == Attach {
					_ = os.Remove(v.abs(src))
				}
			}
		}
	}
	if err := v.withPerms(v.abs(e.rel), func() error { return os.Remove(v.abs(e.rel)) }); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	_ = os.Remove(v.metaFile("outputs", id))
	_ = os.Remove(v.metaFile("changes", id))
	v.dropLocked(id)
	v.changed()
	return nil
}

// Move leva a nota para outra pasta (os desenhos ficam onde estão: são achados pelo nome).
func (v *Vault) Move(id, folder string) (*NoteSummary, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	e := v.notes[id]
	if e == nil {
		return nil, ErrNotFound
	}
	folder, err := cleanRel(folder)
	if err != nil {
		return nil, err
	}
	newRel := joinRel(folder, path.Base(e.rel))
	if newRel != e.rel {
		if v.existsLocked(newRel) {
			return nil, fmt.Errorf("já existe uma nota chamada %q no destino", e.title)
		}
		if err := v.movePathLocked(e.rel, newRel); err != nil {
			return nil, err
		}
	}
	v.changed()
	s := v.summary(v.notes[id])
	return &s, nil
}

func moveFile(from, to string) error {
	if _, err := os.Stat(from); err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(to), 0o755); err != nil {
		return err
	}
	if err := os.Rename(from, to); err == nil {
		return nil
	}
	data, err := os.ReadFile(from)
	if err != nil {
		return err
	}
	if err := writeAtomic(to, data); err != nil {
		return err
	}
	return os.Remove(from)
}

// movePathLocked renomeia um arquivo ou pasta do cofre e atualiza o índice
// (notas, pastas e arquivos que estavam embaixo dele).
func (v *Vault) movePathLocked(from, to string) error {
	if err := os.MkdirAll(filepath.Dir(v.abs(to)), 0o755); err != nil {
		return err
	}
	if err := v.withPerms(v.abs(from), func() error { return os.Rename(v.abs(from), v.abs(to)) }); err != nil {
		return err
	}
	re := func(rel string) string { return to + rel[len(from):] }
	for _, e := range v.notes {
		if under(e.rel, from) {
			ne := *e
			ne.rel = re(e.rel)
			ne.title = titleOf(ne.rel)
			v.setLocked(&ne)
		}
	}
	folders := map[string]bool{}
	for f := range v.folders {
		if under(f, from) {
			f = re(f)
		}
		folders[f] = true
	}
	v.folders = folders
	files := map[string]bool{}
	for f := range v.files {
		if under(f, from) {
			f = re(f)
		}
		files[f] = true
	}
	v.files = files
	if d := dirOf(to); d != "" {
		v.addFolderLocked(d)
	}
	return nil
}

// ---------------------------------------------------------------- pastas e arquivos

func reserved(name string) bool { return name == "node_modules" || name == MetaDir }

func (v *Vault) CreateFolder(folder string) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	folder, err := cleanRel(folder)
	if err != nil || folder == "" {
		return errors.New("nome de pasta inválido")
	}
	if reserved(path.Base(folder)) {
		return fmt.Errorf("%q é um nome reservado", path.Base(folder))
	}
	if err := os.MkdirAll(v.abs(folder), 0o755); err != nil {
		return err
	}
	v.addFolderLocked(folder)
	v.changed()
	return nil
}

// RenamePath troca o nome de uma pasta ou de um arquivo que não é nota (notas
// são renomeadas pelo título).
func (v *Vault) RenamePath(rel, newName string) (string, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	rel, err := cleanRel(rel)
	if err != nil || rel == "" {
		return "", errors.New("caminho inválido")
	}
	newName = sanitizeTitle(newName)
	if newName == "" || reserved(newName) {
		return "", errors.New("nome inválido")
	}
	to := joinRel(dirOf(rel), newName)
	if to == rel {
		return rel, nil
	}
	if !strings.EqualFold(to, rel) {
		if _, err := os.Lstat(v.abs(to)); err == nil {
			return "", fmt.Errorf("já existe %q nessa pasta", newName)
		}
	}
	if err := v.movePathLocked(rel, to); err != nil {
		return "", err
	}
	v.changed()
	return to, nil
}

// MovePath leva uma pasta ou arquivo (que não é nota) para dentro de outra pasta.
func (v *Vault) MovePath(rel, folder string) (string, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	rel, err := cleanRel(rel)
	if err != nil || rel == "" {
		return "", errors.New("caminho inválido")
	}
	folder, err = cleanRel(folder)
	if err != nil {
		return "", err
	}
	if under(folder, rel) {
		return "", errors.New("não dá para mover uma pasta para dentro dela mesma")
	}
	to := joinRel(folder, path.Base(rel))
	if to == rel {
		return rel, nil
	}
	if _, err := os.Lstat(v.abs(to)); err == nil {
		return "", fmt.Errorf("já existe %q no destino", path.Base(rel))
	}
	if err := v.movePathLocked(rel, to); err != nil {
		return "", err
	}
	v.changed()
	return to, nil
}

// DeletePath apaga uma pasta (com tudo dentro) ou um arquivo que não é nota.
func (v *Vault) DeletePath(rel string) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	rel, err := cleanRel(rel)
	if err != nil || rel == "" {
		return errors.New("caminho inválido")
	}
	abs := v.abs(rel)
	if err := v.withPerms(abs, func() error { return os.RemoveAll(abs) }); err != nil {
		return err
	}
	for id, e := range v.notes {
		if under(e.rel, rel) {
			_ = os.Remove(v.metaFile("outputs", id))
			_ = os.Remove(v.metaFile("changes", id))
			v.dropLocked(id)
		}
	}
	for f := range v.folders {
		if under(f, rel) {
			delete(v.folders, f)
		}
	}
	for f := range v.files {
		if under(f, rel) {
			delete(v.files, f)
		}
	}
	v.changed()
	return nil
}

// ---------------------------------------------------------------- links, grafo, busca

// resolveLocked acha a nota de um [[link]]: pelo título ou caminho, preferindo
// a mesma pasta da nota de origem e depois as mais rasas.
func (v *Vault) resolveLocked(target, fromDir string) string {
	t := strings.ToLower(strings.TrimSpace(target))
	t = strings.TrimSuffix(t, ".md")
	if t == "" {
		return ""
	}
	byPath := strings.Contains(t, "/")
	best, bestScore, bestRel := "", -1<<30, ""
	for id, e := range v.notes {
		var match bool
		if byPath {
			r := strings.ToLower(strings.TrimSuffix(e.rel, path.Ext(e.rel)))
			match = r == t || strings.HasSuffix(r, "/"+t)
		} else {
			match = strings.ToLower(e.title) == t
		}
		if !match {
			continue
		}
		score := -strings.Count(e.rel, "/")
		if dirOf(e.rel) == fromDir {
			score += 100
		}
		if score > bestScore || (score == bestScore && e.rel < bestRel) {
			best, bestScore, bestRel = id, score, e.rel
		}
	}
	return best
}

func (v *Vault) Backlinks(id string) []NoteSummary {
	v.mu.Lock()
	defer v.mu.Unlock()
	out := []NoteSummary{}
	for _, oid := range v.referrersLocked(id) {
		out = append(out, v.summary(v.notes[oid]))
	}
	sort.Slice(out, func(i, j int) bool { return strings.ToLower(out[i].Title) < strings.ToLower(out[j].Title) })
	return out
}

// Resolve diz para qual nota cada título aponta, do ponto de vista de fromID
// ("" = não existe).
func (v *Vault) Resolve(titles []string, fromID string) map[string]string {
	v.mu.Lock()
	defer v.mu.Unlock()
	dir := ""
	if from := v.notes[fromID]; from != nil {
		dir = dirOf(from.rel)
	}
	out := map[string]string{}
	for _, t := range titles {
		out[t] = v.resolveLocked(t, dir)
	}
	return out
}

func (v *Vault) Graph() *Graph {
	v.mu.Lock()
	defer v.mu.Unlock()
	g := &Graph{Nodes: []GraphNode{}, Edges: []GraphEdge{}}
	ghosts := map[string]bool{}
	seen := map[[2]string]bool{}
	for id, e := range v.notes {
		env, _ := v.envOf(e)
		g.Nodes = append(g.Nodes, GraphNode{ID: id, Title: e.title, EnvID: env})
		for _, l := range e.links {
			target := v.resolveLocked(l, dirOf(e.rel))
			if target == "" {
				target = "ghost:" + strings.ToLower(l)
				if !ghosts[target] {
					ghosts[target] = true
					g.Nodes = append(g.Nodes, GraphNode{ID: target, Title: l, Ghost: true})
				}
			}
			if target == id || seen[[2]string{id, target}] {
				continue
			}
			seen[[2]string{id, target}] = true
			g.Edges = append(g.Edges, GraphEdge{Source: id, Target: target})
		}
	}
	return g
}

// Search busca no título e no conteúdo. Palavras com # filtram por tag
// ("#redes tcp" = notas com a tag redes que falam de tcp).
func (v *Vault) Search(q string) []SearchHit {
	var tags, words []string
	for _, f := range strings.Fields(q) {
		if strings.HasPrefix(f, "#") || strings.HasPrefix(f, "tag:") {
			if t := normalizeTag(strings.TrimPrefix(f, "tag:")); t != "" {
				tags = append(tags, t)
			}
		} else {
			words = append(words, f)
		}
	}
	q = strings.Join(words, " ")
	out := []SearchHit{}
	if q == "" && len(tags) == 0 {
		return out
	}
	lq := strings.ToLower(q)
	v.mu.Lock()
	type hit struct {
		SearchHit
		inTitle bool
		mod     time.Time
	}
	var hits []hit
	for id, e := range v.notes {
		ok := true
		for _, t := range tags {
			ok = ok && hasTag(e, t)
		}
		if !ok {
			continue
		}
		inTitle := strings.Contains(strings.ToLower(e.title), lq)
		at := strings.Index(strings.ToLower(e.text), lq)
		if q != "" && !inTitle && at < 0 {
			continue
		}
		if q == "" {
			at = -1
		}
		snip := ""
		snips := []string{}
		matches := 0
		if at >= 0 {
			snips, matches = lineSnippets(e.text, lq, maxSnippets)
			if len(snips) == 0 {
				snips = []string{snippet(e.text, at, len(q))}
				matches = 1
			}
			snip = snips[0]
		}
		env, _ := v.envOf(e)
		hits = append(hits, hit{SearchHit{ID: id, EnvID: env, Title: e.title, Path: e.rel, Snippet: snip, Snippets: snips, Matches: matches}, inTitle, e.mod})
	}
	v.mu.Unlock()
	sort.Slice(hits, func(i, j int) bool {
		if hits[i].inTitle != hits[j].inTitle {
			return hits[i].inTitle
		}
		return hits[i].mod.After(hits[j].mod)
	})
	for i, h := range hits {
		if i == 50 {
			break
		}
		out = append(out, h.SearchHit)
	}
	return out
}

// maxSnippets limita os trechos devolvidos por nota na busca.
const maxSnippets = 5

var (
	mdLinePrefix = regexp.MustCompile(`^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)`)
	mdInline     = strings.NewReplacer("**", "", "__", "", "==", "", "`", "", "<u>", "", "</u>", "", "[[", "", "]]", "")
)

// lineSnippets devolve as linhas de text que contêm lq (já em minúsculas), sem
// a marcação do markdown, e quantas linhas contêm a busca no total.
func lineSnippets(text, lq string, limit int) ([]string, int) {
	out := []string{}
	n := 0
	for _, line := range strings.Split(text, "\n") {
		if !strings.Contains(strings.ToLower(line), lq) {
			continue
		}
		n++
		if len(out) >= limit {
			continue
		}
		clean := strings.Join(strings.Fields(mdInline.Replace(mdLinePrefix.ReplaceAllString(line, ""))), " ")
		if !strings.Contains(strings.ToLower(clean), lq) {
			clean = strings.Join(strings.Fields(line), " ") // a busca pegava a própria marcação
		}
		if at := strings.Index(strings.ToLower(clean), lq); at >= 0 && len(clean) > 160 && len(strings.ToLower(clean)) == len(clean) {
			clean = snippet(clean, at, len(lq))
		}
		out = append(out, clean)
	}
	return out, n
}

// snippet devolve um trecho de text em volta da posição (em bytes) at.
func snippet(text string, at, n int) string {
	start := max(0, at-40)
	end := min(len(text), at+n+60)
	for start > 0 && !isRuneStart(text[start]) {
		start--
	}
	for end < len(text) && !isRuneStart(text[end]) {
		end++
	}
	s := strings.Join(strings.Fields(text[start:end]), " ")
	if start > 0 {
		s = "…" + s
	}
	if end < len(text) {
		s += "…"
	}
	return s
}

func isRuneStart(b byte) bool { return b&0xC0 != 0x80 }

// ---------------------------------------------------------------- alterações no ambiente

type changesFile struct {
	Files map[string]*Change `json:"files"`
}

const maxChanges = 20000

// RecordChanges registra os arquivos alterados durante uma execução da nota.
func (v *Vault) RecordChanges(id, blockID string, paths []string, at time.Time) {
	if len(paths) == 0 {
		return
	}
	v.mu.Lock()
	if v.notes[id] == nil {
		v.mu.Unlock()
		return
	}
	f := v.metaFile("changes", id)
	cf := changesFile{Files: map[string]*Change{}}
	if raw, err := os.ReadFile(f); err == nil {
		_ = json.Unmarshal(raw, &cf)
		if cf.Files == nil {
			cf.Files = map[string]*Change{}
		}
	}
	ts := at.UTC().Format(time.RFC3339)
	for _, p := range paths {
		c := cf.Files[p]
		if c == nil {
			c = &Change{Path: p}
			cf.Files[p] = c
		}
		c.BlockID, c.At = blockID, ts
		c.Count++
	}
	if len(cf.Files) > maxChanges { // descarta os mais antigos
		list := make([]*Change, 0, len(cf.Files))
		for _, c := range cf.Files {
			list = append(list, c)
		}
		sort.Slice(list, func(i, j int) bool { return list[i].At > list[j].At })
		cf.Files = map[string]*Change{}
		for _, c := range list[:maxChanges] {
			cf.Files[c.Path] = c
		}
	}
	err := v.writeJSON(f, cf)
	v.mu.Unlock()
	if err != nil {
		log.Printf("vault: alterações de %s: %v", id, err)
		return
	}
	v.emit("note:changes", map[string]any{"noteId": id})
}

func (v *Vault) Changes(id string) ([]Change, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.notes[id] == nil {
		return nil, ErrNotFound
	}
	out := []Change{}
	var cf changesFile
	if raw, err := os.ReadFile(v.metaFile("changes", id)); err == nil {
		_ = json.Unmarshal(raw, &cf)
	}
	for _, c := range cf.Files {
		out = append(out, *c)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Path < out[j].Path })
	return out, nil
}

func (v *Vault) ClearChanges(id string) error {
	v.mu.Lock()
	if v.notes[id] == nil {
		v.mu.Unlock()
		return ErrNotFound
	}
	err := os.Remove(v.metaFile("changes", id))
	v.mu.Unlock()
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	v.emit("note:changes", map[string]any{"noteId": id})
	return nil
}

// ---------------------------------------------------------------- migração

// Import grava uma nota vinda da versão antiga (SQLite), mantendo o id.
func (v *Vault) Import(envID, id, title string, blocks []Block) (*Note, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	n, err := v.createLocked("", title, envID, blocks, id)
	if err == nil {
		v.changed()
	}
	return n, err
}
