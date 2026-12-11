// Package files navega pelo sistema de arquivos dos ambientes (a árvore à
// direita da nota). O /workspace é lido direto do diretório do host (rápido e
// funciona com o ambiente desligado); o resto, de dentro do ambiente.
package files

import (
	"bufio"
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"unicode/utf8"

	"github.com/wailsapp/wails/v2/pkg/runtime"

	"notes_lab/internal/bus"
	"notes_lab/internal/env"
	"notes_lab/internal/store"
)

const (
	mount      = "/workspace"
	maxRead    = 256 * 1024
	maxEntries = 5000
)

type Service struct {
	envs *env.Manager
	bus  *bus.Bus
}

func NewService(m *env.Manager, b *bus.Bus) *Service { return &Service{envs: m, bus: b} }

// Import abre o seletor de arquivos do sistema e copia os escolhidos (PDFs,
// vídeos, imagens…) para dir, que precisa estar no /workspace do ambiente.
// Devolve os caminhos dentro do ambiente.
func (s *Service) Import(envID, dir string) ([]string, error) {
	e, err := s.envs.Get(envID)
	if err != nil {
		return nil, err
	}
	dir = cleanAbs(dir)
	hd, ok := s.hostPath(e, dir)
	if !ok {
		return nil, errors.New("só dá para importar para uma pasta do /workspace")
	}
	ctx := s.bus.Context()
	if ctx == nil {
		return nil, errors.New("janela ainda não está pronta")
	}
	picked, err := runtime.OpenMultipleFilesDialog(ctx, runtime.OpenDialogOptions{
		Title: "Importar para " + dir,
		Filters: []runtime.FileFilter{
			{DisplayName: "PDFs, vídeos, áudios e imagens", Pattern: "*.pdf;*.mp4;*.webm;*.mkv;*.mov;*.ogv;*.mp3;*.ogg;*.wav;*.m4a;*.png;*.jpg;*.jpeg;*.gif;*.svg;*.webp"},
			{DisplayName: "Todos os arquivos", Pattern: "*"},
		},
	})
	if err != nil {
		return nil, err
	}
	out := []string{}
	for _, src := range picked {
		name := filepath.Base(src)
		dst := filepath.Join(hd, name)
		ext := filepath.Ext(name)
		for i := 2; ; i++ { // não sobrescreve
			if _, err := os.Lstat(dst); os.IsNotExist(err) {
				break
			}
			name = fmt.Sprintf("%s %d%s", strings.TrimSuffix(filepath.Base(src), ext), i, ext)
			dst = filepath.Join(hd, name)
		}
		if err := copyFile(src, dst); err != nil {
			return out, err
		}
		out = append(out, path.Join(dir, name))
	}
	return out, nil
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return err
	}
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		os.Remove(dst)
		return err
	}
	return out.Close()
}

// Entry é um item de diretório. Type: dir | file | link (link para arquivo) |
// linkdir (link para diretório).
type Entry struct {
	Name string `json:"name"`
	Path string `json:"path"`
	Type string `json:"type"`
}

type Listing struct {
	Entries []Entry `json:"entries"`
	// Offline: o ambiente está desligado e só o /workspace pôde ser listado.
	Offline   bool `json:"offline"`
	Truncated bool `json:"truncated"`
}

type FileContent struct {
	Path      string `json:"path"`
	Text      string `json:"text"`
	Binary    bool   `json:"binary"`
	Truncated bool   `json:"truncated"`
}

func cleanAbs(p string) string { return path.Clean("/" + strings.TrimSpace(p)) }

// HostPath mapeia um caminho do ambiente para o host, se estiver no /workspace
// (/workspace/notes é o cofre de notas, montado em todos os ambientes) e não
// sair dele por symlink (um link para /etc deve mostrar o /etc do ambiente).
func HostPath(workspace, vault, p string) (string, bool) {
	p = cleanAbs(p)
	if p != mount && !strings.HasPrefix(p, mount+"/") {
		return "", false
	}
	base, rest := workspace, strings.TrimPrefix(p, mount)
	if notes := mount + "/notes"; vault != "" && (p == notes || strings.HasPrefix(p, notes+"/")) {
		base, rest = vault, strings.TrimPrefix(p, notes)
	}
	hp := filepath.Join(base, filepath.FromSlash(rest))
	real, err := filepath.EvalSymlinks(hp)
	if err != nil {
		if os.IsNotExist(err) {
			return hp, true // deixa o erro aparecer na leitura
		}
		return "", false
	}
	realBase, err := filepath.EvalSymlinks(base)
	if err != nil || (real != realBase && !strings.HasPrefix(real, realBase+string(filepath.Separator))) {
		return "", false
	}
	return real, true
}

func (s *Service) hostPath(e *store.Environment, p string) (string, bool) {
	return HostPath(s.envs.WorkspacePath(e), s.envs.VaultPath(), p)
}

func sortEntries(list []Entry) {
	sort.Slice(list, func(i, j int) bool {
		di := list[i].Type == "dir" || list[i].Type == "linkdir"
		dj := list[j].Type == "dir" || list[j].Type == "linkdir"
		if di != dj {
			return di
		}
		return strings.ToLower(list[i].Name) < strings.ToLower(list[j].Name)
	})
}

// List lista um diretório do ambiente.
func (s *Service) List(envID, dir string) (*Listing, error) {
	e, err := s.envs.Get(envID)
	if err != nil {
		return nil, err
	}
	dir = cleanAbs(dir)
	if hp, ok := s.hostPath(e, dir); ok {
		return listHost(hp, dir)
	}
	t, _, err := s.envs.RunningTarget(envID)
	if errors.Is(err, env.ErrNotRunning) {
		if dir == "/" { // desligado: mostra só o /workspace, que vem do host
			return &Listing{Entries: []Entry{{Name: "workspace", Path: mount, Type: "dir"}}, Offline: true}, nil
		}
		return &Listing{Entries: []Entry{}, Offline: true}, nil
	}
	if err != nil {
		return nil, err
	}
	return listRemote(t, dir)
}

func listHost(hp, dir string) (*Listing, error) {
	items, err := os.ReadDir(hp)
	if err != nil {
		return nil, err
	}
	l := &Listing{Entries: []Entry{}}
	for _, it := range items {
		if len(l.Entries) >= maxEntries {
			l.Truncated = true
			break
		}
		t := "file"
		switch {
		case it.IsDir():
			t = "dir"
		case it.Type()&os.ModeSymlink != 0:
			t = "link"
			if st, err := os.Stat(filepath.Join(hp, it.Name())); err == nil && st.IsDir() {
				t = "linkdir"
			}
		}
		l.Entries = append(l.Entries, Entry{Name: it.Name(), Path: path.Join(dir, it.Name()), Type: t})
	}
	sortEntries(l.Entries)
	return l, nil
}

// sudoPrefix usa sudo sem senha quando o usuário não é root (VMs), para
// enxergar diretórios como /root e /var/lib.
const sudoPrefix = `S=; if [ "$(id -u)" != 0 ] && command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then S="sudo -n"; fi
`

const listScript = `cd -- "$1" || exit 2
for f in .* *; do
  case "$f" in .|..) continue;; esac
  [ -e "$f" ] || [ -L "$f" ] || continue
  if [ -L "$f" ]; then if [ -d "$f" ]; then t=linkdir; else t=link; fi
  elif [ -d "$f" ]; then t=dir; else t=file; fi
  printf '%s/%s\n' "$t" "$f"
done`

func run(t env.Target, script string) ([]byte, string, error) {
	p, err := t.Start(script)
	if err != nil {
		return nil, "", err
	}
	_ = p.Stdin().Close()
	var stderr bytes.Buffer
	done := make(chan struct{})
	go func() { _, _ = io.Copy(&stderr, p.Stderr()); close(done) }()
	out, rerr := io.ReadAll(io.LimitReader(p.Stdout(), 8<<20))
	_, _ = io.Copy(io.Discard, p.Stdout())
	<-done
	code, werr := p.Wait()
	if rerr != nil {
		return nil, "", rerr
	}
	if werr != nil {
		return nil, "", werr
	}
	if code != 0 {
		msg := strings.TrimSpace(stderr.String())
		if msg == "" {
			msg = fmt.Sprintf("código %d", code)
		}
		return out, msg, fmt.Errorf("%s", msg)
	}
	return out, "", nil
}

func listRemote(t env.Target, dir string) (*Listing, error) {
	script := sudoPrefix + `$S sh -c ` + env.ShellQuote(listScript) + ` sh ` + env.ShellQuote(dir)
	out, _, err := run(t, script)
	if err != nil {
		return nil, err
	}
	l := &Listing{Entries: []Entry{}}
	sc := bufio.NewScanner(bytes.NewReader(out))
	sc.Buffer(make([]byte, 64*1024), 1024*1024)
	for sc.Scan() {
		typ, name, ok := strings.Cut(sc.Text(), "/")
		if !ok || name == "" {
			continue
		}
		if len(l.Entries) >= maxEntries {
			l.Truncated = true
			break
		}
		l.Entries = append(l.Entries, Entry{Name: name, Path: path.Join(dir, name), Type: typ})
	}
	sortEntries(l.Entries)
	return l, nil
}

// Read lê até 256 KB de um arquivo do ambiente (para pré-visualização).
func (s *Service) Read(envID, p string) (*FileContent, error) {
	e, err := s.envs.Get(envID)
	if err != nil {
		return nil, err
	}
	p = cleanAbs(p)
	var data []byte
	if hp, ok := s.hostPath(e, p); ok {
		f, err := os.Open(hp)
		if err != nil {
			return nil, err
		}
		defer f.Close()
		if st, err := f.Stat(); err == nil && st.IsDir() {
			return nil, errors.New("é um diretório")
		}
		data, err = io.ReadAll(io.LimitReader(f, maxRead+1))
		if err != nil {
			return nil, err
		}
	} else {
		t, _, err := s.envs.RunningTarget(envID)
		if err != nil {
			return nil, err
		}
		script := sudoPrefix + `[ -d ` + env.ShellQuote(p) + ` ] && { echo "é um diretório" >&2; exit 1; }
$S head -c ` + fmt.Sprint(maxRead+1) + ` -- ` + env.ShellQuote(p)
		data, _, err = run(t, script)
		if err != nil {
			return nil, err
		}
	}
	fc := &FileContent{Path: p}
	if len(data) > maxRead {
		data, fc.Truncated = data[:maxRead], true
	}
	if isBinary(data) {
		fc.Binary = true
		return fc, nil
	}
	fc.Text = string(data)
	return fc, nil
}

func isBinary(b []byte) bool {
	head := b[:min(len(b), 8000)]
	if bytes.IndexByte(head, 0) >= 0 {
		return true
	}
	// ignora um caractere UTF-8 cortado no fim
	for i := 0; i < 3 && len(b) > 0 && !utf8.Valid(b); i++ {
		b = b[:len(b)-1]
	}
	return !utf8.Valid(b)
}
