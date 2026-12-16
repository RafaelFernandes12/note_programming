package gitsync

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"notes_lab/internal/bus"
)

func run(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v %s", args, err, out)
	}
	return strings.TrimSpace(string(out))
}

func write(t *testing.T, root, rel, s string) {
	t.Helper()
	p := filepath.Join(root, filepath.FromSlash(rel))
	_ = os.MkdirAll(filepath.Dir(p), 0o755)
	if err := os.WriteFile(p, []byte(s), 0o644); err != nil {
		t.Fatal(err)
	}
}

func read(t *testing.T, root, rel string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(rel)))
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// computador simulado: cofre + diretório de dados do app
func computer(t *testing.T) (*Service, string) {
	vault, data := t.TempDir(), t.TempDir()
	s := NewService(bus.New(), vault, data)
	s.ghChecked = true // não chama o gh nos testes
	return s, vault
}

func TestSyncTwoComputers(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("sem git")
	}
	t.Setenv("GIT_AUTHOR_NAME", "Teste")
	t.Setenv("GIT_AUTHOR_EMAIL", "teste@example.com")
	t.Setenv("GIT_COMMITTER_NAME", "Teste")
	t.Setenv("GIT_COMMITTER_EMAIL", "teste@example.com")
	remote := filepath.Join(t.TempDir(), "notas.git")
	run(t, filepath.Dir(remote), "init", "--bare", "-b", "main", remote)
	ctx := context.Background()

	// computador A: notas, um livro grande e dados do app
	a, va := computer(t)
	if err := a.SetOptions(false, 5, 1); err != nil { // limite de 1 MB
		t.Fatal(err)
	}
	write(t, va, "Estudos/Redes.md", "---\nid: redes001\n---\n\nTCP\n")
	write(t, va, "assets/foto.png", "png")
	write(t, va, "Livros/grande.pdf", strings.Repeat("x", 2*1024*1024))
	write(t, va, ".notes-lab/outputs/redes001.json", "{}")
	if err := a.Connect(remote); err != nil {
		t.Fatal(err)
	}
	if err := a.syncOnce(ctx); err != nil { // Connect já disparou um sync em segundo plano
		t.Fatal(err)
	}
	waitIdle(a)
	if err := a.syncOnce(ctx); err != nil {
		t.Fatal(err)
	}
	files := run(t, va, "ls-tree", "-r", "--name-only", "origin/main")
	if !strings.Contains(files, "Estudos/Redes.md") || !strings.Contains(files, "assets/foto.png") {
		t.Fatalf("faltam arquivos no GitHub:\n%s", files)
	}
	if strings.Contains(files, "grande.pdf") || strings.Contains(files, ".notes-lab/") {
		t.Fatalf("arquivo grande ou dados do app foram para o git:\n%s", files)
	}
	st := a.Status()
	if len(st.Large) != 1 || st.Large[0].Path != "Livros/grande.pdf" || st.Pending != 0 || st.LastError != "" {
		t.Fatalf("status: %+v", st)
	}

	// computador B liga no mesmo repositório: recebe as notas
	b, vb := computer(t)
	write(t, vb, "Daqui.md", "nota feita no B antes de ligar\n")
	if err := b.Connect(remote); err != nil {
		t.Fatal(err)
	}
	waitIdle(b)
	if err := b.syncOnce(ctx); err != nil {
		t.Fatal(err)
	}
	if got := read(t, vb, "Estudos/Redes.md"); !strings.Contains(got, "TCP") {
		t.Fatalf("B não recebeu a nota: %q", got)
	}
	if err := a.syncOnce(ctx); err != nil {
		t.Fatal(err)
	}
	if got := read(t, va, "Daqui.md"); !strings.Contains(got, "feita no B") {
		t.Fatal("A não recebeu a nota do B")
	}

	// os dois mudam a mesma nota: fica a local e a do outro vira cópia (sem id)
	write(t, va, "Estudos/Redes.md", "---\nid: redes001\n---\n\nTCP editado no A\n")
	write(t, vb, "Estudos/Redes.md", "---\nid: redes001\n---\n\nTCP editado no B\n")
	if err := a.syncOnce(ctx); err != nil {
		t.Fatal(err)
	}
	if err := b.syncOnce(ctx); err != nil {
		t.Fatal(err)
	}
	if got := read(t, vb, "Estudos/Redes.md"); !strings.Contains(got, "editado no B") {
		t.Fatalf("B perdeu a própria versão: %q", got)
	}
	stb := b.Status()
	if len(stb.Conflicts) != 1 {
		t.Fatalf("esperava 1 cópia de conflito: %+v", stb)
	}
	cp := read(t, vb, stb.Conflicts[0])
	if !strings.Contains(cp, "editado no A") || strings.Contains(cp, "id: redes001") {
		t.Fatalf("cópia do conflito errada: %q", cp)
	}
	if err := a.syncOnce(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(va, filepath.FromSlash(stb.Conflicts[0]))); err != nil {
		t.Fatal("a cópia do conflito deveria chegar no A")
	}

	// um arquivo que já estava no git cresce além do limite: sai do git, fica no disco
	write(t, va, "assets/foto.png", strings.Repeat("y", 2*1024*1024))
	if err := a.syncOnce(ctx); err != nil {
		t.Fatal(err)
	}
	if files := run(t, va, "ls-tree", "-r", "--name-only", "origin/main"); strings.Contains(files, "assets/foto.png") {
		t.Fatal("arquivo que ficou grande deveria sair do git")
	}
	if _, err := os.Stat(filepath.Join(va, "assets", "foto.png")); err != nil {
		t.Fatal("o arquivo grande não pode sumir do disco")
	}
	gi := read(t, va, ".gitignore")
	if !strings.Contains(gi, "/assets/foto.png") || !strings.Contains(gi, "/Livros/grande.pdf") {
		t.Fatalf(".gitignore: %s", gi)
	}
}

// waitIdle espera o sync disparado em segundo plano (Connect) terminar.
func waitIdle(s *Service) {
	for i := 0; i < 200; i++ {
		s.mu.Lock()
		done := !s.running && (!s.lastSync.IsZero() || s.lastError != "")
		s.mu.Unlock()
		if done {
			break
		}
		time.Sleep(25 * time.Millisecond)
	}
	s.syncMu.Lock()
	s.syncMu.Unlock()
}

func TestIgnoreBlockKeepsUserLines(t *testing.T) {
	s, v := computer(t)
	write(t, v, ".gitignore", "meu-lixo/\n")
	if err := s.writeIgnore([]LargeFile{{Path: "Livros/a [1].pdf"}}, 25); err != nil {
		t.Fatal(err)
	}
	if err := s.writeIgnore([]LargeFile{{Path: "Livros/b.pdf"}}, 25); err != nil {
		t.Fatal(err)
	}
	gi := read(t, v, ".gitignore")
	if strings.Count(gi, ignoreBegin) != 1 || !strings.Contains(gi, "meu-lixo/") || !strings.Contains(gi, "/Livros/b.pdf") || strings.Contains(gi, "a \\[1\\].pdf") {
		t.Fatalf(".gitignore:\n%s", gi)
	}
	if got := ignoreLine("x/#a [b]*.pdf"); got != `/x/\#a \[b\]\*.pdf` {
		t.Fatalf("escape: %s", got)
	}
	if got := webURL("git@github.com:eu/notas.git"); got != "https://github.com/eu/notas" {
		t.Fatal(got)
	}
	if got := webURL("https://eu@github.com/eu/notas.git"); got != "https://github.com/eu/notas" {
		t.Fatal(got)
	}
}

// a pasta .git sumiu (ou foi recriada) com o app ainda configurado: o sync refaz o "origin"
func TestSyncRecreatesOrigin(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("sem git")
	}
	t.Setenv("GIT_AUTHOR_NAME", "Teste")
	t.Setenv("GIT_AUTHOR_EMAIL", "teste@example.com")
	t.Setenv("GIT_COMMITTER_NAME", "Teste")
	t.Setenv("GIT_COMMITTER_EMAIL", "teste@example.com")
	remote := filepath.Join(t.TempDir(), "notas.git")
	run(t, filepath.Dir(remote), "init", "--bare", "-b", "main", remote)
	s, v := computer(t)
	write(t, v, "A.md", "a\n")
	if err := s.Connect(remote); err != nil {
		t.Fatal(err)
	}
	waitIdle(s)
	if err := os.RemoveAll(filepath.Join(v, ".git")); err != nil {
		t.Fatal(err)
	}
	write(t, v, "B.md", "b\n")
	if err := s.syncOnce(context.Background()); err != nil {
		t.Fatal(err)
	}
	files := run(t, v, "ls-tree", "-r", "--name-only", "origin/main")
	if !strings.Contains(files, "A.md") || !strings.Contains(files, "B.md") {
		t.Fatalf("no repositório: %s", files)
	}
}
