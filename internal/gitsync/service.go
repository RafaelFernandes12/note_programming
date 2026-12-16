// Package gitsync sincroniza o cofre de notas com um repositório git (GitHub).
//
// O cofre vira um repositório (pasta .git dentro dele). Sincronizar = gravar
// as mudanças num commit, buscar as do GitHub, juntar (merge) e enviar (push).
// Arquivos maiores que o limite (livros, vídeos) não entram no git: ficam no
// .gitignore, num bloco gerenciado pelo app, e continuam só neste computador.
// Conflitos (a mesma nota mudou nos dois lados) não perdem nada: fica a versão
// deste computador e a do GitHub vira uma cópia "Nome (conflito …).md".
//
// Eventos para o frontend: "sync:status" com o Status atual.
package gitsync

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"notes_lab/internal/bus"
)

const (
	defaultBranch   = "main"
	defaultInterval = 5  // minutos
	defaultMaxMB    = 25 // o GitHub avisa a partir de 50 MB e recusa acima de 100 MB
	ignoreBegin     = "# >>> notes-lab (gerado pelo app; não edite entre estas linhas)"
	ignoreEnd       = "# <<< notes-lab"
)

// Config fica fora do cofre (não é sincronizada).
type Config struct {
	Remote      string `json:"remote"`
	Branch      string `json:"branch"`
	Auto        bool   `json:"auto"`
	IntervalMin int    `json:"intervalMin"`
	MaxFileMB   int    `json:"maxFileMB"`
}

// LargeFile é um arquivo que fica fora do git (maior que o limite).
type LargeFile struct {
	Path string `json:"path"` // relativo ao cofre
	Size int64  `json:"size"`
}

type Status struct {
	GitInstalled bool        `json:"gitInstalled"`
	GhUser       string      `json:"ghUser,omitempty"` // conta do GitHub CLI (gh), se logado
	LFS          bool        `json:"lfs"`              // git-lfs instalado
	Repo         bool        `json:"repo"`             // o cofre já é um repositório git
	Config       Config      `json:"config"`
	Running      bool        `json:"running"`
	LastSync     string      `json:"lastSync,omitempty"` // RFC3339
	LastResult   string      `json:"lastResult,omitempty"`
	LastError    string      `json:"lastError,omitempty"`
	Pending      int         `json:"pending"` // arquivos mudados desde o último commit
	Large        []LargeFile `json:"large"`
	Conflicts    []string    `json:"conflicts,omitempty"` // cópias criadas no último sync
	WebURL       string      `json:"webUrl,omitempty"`
}

type Service struct {
	bus     *bus.Bus
	vault   string
	cfgPath string

	mu         sync.Mutex
	cfg        Config
	running    bool
	lastSync   time.Time
	lastResult string
	lastError  string
	conflicts  []string
	ghUser     string
	ghChecked  bool
	stop       chan struct{}
	wake       chan struct{}
	syncMu     sync.Mutex // um sync por vez
}

func NewService(b *bus.Bus, vault, root string) *Service {
	s := &Service{bus: b, vault: vault, cfgPath: filepath.Join(root, "sync.json"), stop: make(chan struct{}), wake: make(chan struct{}, 1)}
	s.cfg = s.loadConfig()
	return s
}

func (s *Service) loadConfig() Config {
	c := Config{Branch: defaultBranch, IntervalMin: defaultInterval, MaxFileMB: defaultMaxMB, Auto: true}
	if b, err := os.ReadFile(s.cfgPath); err == nil {
		_ = json.Unmarshal(b, &c)
	}
	if c.Branch == "" {
		c.Branch = defaultBranch
	}
	if c.IntervalMin <= 0 {
		c.IntervalMin = defaultInterval
	}
	if c.MaxFileMB <= 0 {
		c.MaxFileMB = defaultMaxMB
	}
	return c
}

func (s *Service) saveConfig(c Config) error {
	b, _ := json.MarshalIndent(c, "", "  ")
	tmp := s.cfgPath + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, s.cfgPath)
}

// ------------------------------------------------------------------ git

func (s *Service) git(ctx context.Context, args ...string) (string, error) {
	return s.gitIn(ctx, "", args...)
}

func (s *Service) gitIn(ctx context.Context, stdin string, args ...string) (string, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	ctx, cancel := context.WithTimeout(ctx, 3*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(ctx, "git", args...)
	cmd.Dir = s.vault
	// nunca pedir senha num terminal que não existe; SSH sem perguntas
	cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0", "LC_ALL=C", "GIT_SSH_COMMAND=ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new")
	if stdin != "" {
		cmd.Stdin = strings.NewReader(stdin)
	}
	var out bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &out
	err := cmd.Run()
	res := strings.TrimSpace(out.String())
	if err != nil {
		if res == "" {
			res = err.Error()
		}
		return res, fmt.Errorf("git %s: %s", args[0], lastLines(res, 4))
	}
	return res, nil
}

func lastLines(s string, n int) string {
	lines := strings.Split(strings.TrimSpace(s), "\n")
	if len(lines) > n {
		lines = lines[len(lines)-n:]
	}
	return strings.Join(lines, " | ")
}

func (s *Service) isRepo() bool {
	st, err := os.Stat(filepath.Join(s.vault, ".git"))
	return err == nil && st.IsDir()
}

// ensureRepo cria o repositório no cofre (se preciso) e garante uma identidade
// para os commits.
func (s *Service) ensureRepo(ctx context.Context, branch string) error {
	if !s.isRepo() {
		if _, err := s.git(ctx, "init", "-b", branch); err != nil {
			return err
		}
	}
	if out, _ := s.git(ctx, "config", "user.email"); out == "" {
		_, _ = s.git(ctx, "config", "user.email", "notes-lab@localhost")
		_, _ = s.git(ctx, "config", "user.name", "Notes Lab")
	}
	// nomes com acento aparecem como texto no status (não como \303\255)
	_, _ = s.git(ctx, "config", "core.quotePath", "false")
	return nil
}

// ------------------------------------------------------------------ arquivos grandes e .gitignore

func (s *Service) scanLarge(maxMB int) []LargeFile {
	limit := int64(maxMB) * 1024 * 1024
	var out []LargeFile
	_ = filepath.WalkDir(s.vault, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.IsDir() {
			if p != s.vault && (strings.HasPrefix(d.Name(), ".") || d.Name() == "node_modules") {
				return filepath.SkipDir
			}
			return nil
		}
		if !d.Type().IsRegular() {
			return nil
		}
		info, err := d.Info()
		if err != nil || info.Size() <= limit {
			return nil
		}
		rel, _ := filepath.Rel(s.vault, p)
		out = append(out, LargeFile{Path: filepath.ToSlash(rel), Size: info.Size()})
		return nil
	})
	sort.Slice(out, func(i, j int) bool { return out[i].Path < out[j].Path })
	return out
}

var ignoreSpecial = regexp.MustCompile(`([\\*?\[\]!#])`)

// ignoreLine escreve um caminho literal para o .gitignore (a partir da raiz).
func ignoreLine(rel string) string {
	esc := ignoreSpecial.ReplaceAllString(rel, `\$1`)
	if strings.HasSuffix(esc, " ") {
		esc = strings.TrimRight(esc, " ") + strings.Repeat(`\ `, len(esc)-len(strings.TrimRight(esc, " ")))
	}
	return "/" + esc
}

// writeIgnore atualiza o bloco do app no .gitignore (o resto do arquivo é do usuário).
func (s *Service) writeIgnore(large []LargeFile, maxMB int) error {
	p := filepath.Join(s.vault, ".gitignore")
	old, _ := os.ReadFile(p)
	var b strings.Builder
	b.WriteString(ignoreBegin + "\n")
	b.WriteString("# dados do app (saídas dos blocos, alterações) e temporários\n.notes-lab/\n*.tmp-*\n.trash/\n")
	if len(large) > 0 {
		fmt.Fprintf(&b, "# arquivos maiores que %d MB: ficam só neste computador\n", maxMB)
		for _, f := range large {
			b.WriteString(ignoreLine(f.Path) + "\n")
		}
	}
	b.WriteString(ignoreEnd + "\n")
	block := b.String()

	content := string(old)
	if i := strings.Index(content, ignoreBegin); i >= 0 {
		end := strings.Index(content[i:], ignoreEnd)
		if end >= 0 {
			end = i + end + len(ignoreEnd)
			if end < len(content) && content[end] == '\n' {
				end++
			}
			content = content[:i] + block + content[end:]
		} else {
			content = content[:i] + block
		}
	} else {
		if content != "" && !strings.HasSuffix(content, "\n") {
			content += "\n"
		}
		content = block + content
	}
	if content == string(old) {
		return nil
	}
	return os.WriteFile(p, []byte(content), 0o664)
}

// ------------------------------------------------------------------ status

func (s *Service) ghLogin() string {
	s.mu.Lock()
	if s.ghChecked {
		u := s.ghUser
		s.mu.Unlock()
		return u
	}
	s.mu.Unlock()
	u := ""
	if _, err := exec.LookPath("gh"); err == nil {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		out, err := exec.CommandContext(ctx, "gh", "api", "user", "--jq", ".login").Output()
		cancel()
		if err == nil {
			u = strings.TrimSpace(string(out))
		}
	}
	s.mu.Lock()
	s.ghUser, s.ghChecked = u, true
	s.mu.Unlock()
	return u
}

func webURL(remote string) string {
	r := strings.TrimSuffix(strings.TrimSpace(remote), ".git")
	if m := regexp.MustCompile(`^git@([^:]+):(.+)$`).FindStringSubmatch(r); m != nil {
		return "https://" + m[1] + "/" + m[2]
	}
	if rest, ok := strings.CutPrefix(r, "https://"); ok {
		// https://usuario@github.com/... -> sem o usuário
		if u, host, ok := strings.Cut(rest, "@"); ok && !strings.Contains(u, "/") {
			rest = host
		}
		return "https://" + rest
	}
	return ""
}

func (s *Service) Status() Status {
	s.mu.Lock()
	cfg := s.cfg
	st := Status{Config: cfg, Running: s.running, LastResult: s.lastResult, LastError: s.lastError, Conflicts: append([]string{}, s.conflicts...)}
	if !s.lastSync.IsZero() {
		st.LastSync = s.lastSync.Format(time.RFC3339)
	}
	s.mu.Unlock()
	_, err := exec.LookPath("git")
	st.GitInstalled = err == nil
	if st.GitInstalled {
		_, lerr := exec.Command("git", "lfs", "version").Output()
		st.LFS = lerr == nil
	}
	st.GhUser = s.ghLogin()
	st.Repo = s.isRepo()
	st.Large = s.scanLarge(cfg.MaxFileMB)
	if st.Large == nil {
		st.Large = []LargeFile{}
	}
	st.WebURL = webURL(cfg.Remote)
	if st.Repo && st.GitInstalled {
		if out, err := s.git(nil, "status", "--porcelain"); err == nil && out != "" {
			st.Pending = len(strings.Split(out, "\n"))
		}
	}
	return st
}

func (s *Service) emit() { s.bus.Emit("sync:status", s.Status()) }

// ------------------------------------------------------------------ configuração

// Connect liga o cofre a um repositório (URL https ou SSH) e faz o primeiro sync.
func (s *Service) Connect(remote string) error {
	remote = strings.TrimSpace(remote)
	if remote == "" {
		return errors.New("informe a URL do repositório (ex.: https://github.com/voce/notas.git)")
	}
	if _, err := exec.LookPath("git"); err != nil {
		return errors.New("o git não está instalado")
	}
	s.mu.Lock()
	c := s.cfg
	s.mu.Unlock()
	ctx := context.Background()
	if err := s.ensureRepo(ctx, c.Branch); err != nil {
		return err
	}
	if _, err := s.git(ctx, "remote", "get-url", "origin"); err == nil {
		if _, err := s.git(ctx, "remote", "set-url", "origin", remote); err != nil {
			return err
		}
	} else if _, err := s.git(ctx, "remote", "add", "origin", remote); err != nil {
		return err
	}
	c.Remote = remote
	if err := s.saveConfig(c); err != nil {
		return err
	}
	s.mu.Lock()
	s.cfg = c
	s.mu.Unlock()
	s.SyncNow()
	return nil
}

var repoName = regexp.MustCompile(`^[A-Za-z0-9._-]+$`)

// CreateGitHubRepo cria um repositório no GitHub (com o GitHub CLI, já logado)
// e liga o cofre a ele.
func (s *Service) CreateGitHubRepo(name string, private bool) (string, error) {
	name = strings.TrimSpace(name)
	if !repoName.MatchString(name) {
		return "", errors.New("nome do repositório: só letras, números, ponto, hífen e sublinhado")
	}
	user := s.ghLogin()
	if user == "" {
		return "", errors.New("o GitHub CLI (gh) não está logado: rode `gh auth login` num terminal, ou crie o repositório no site e cole a URL")
	}
	vis := "--private"
	if !private {
		vis = "--public"
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	out, err := exec.CommandContext(ctx, "gh", "repo", "create", name, vis, "--description", "Notas do Notes Lab").CombinedOutput()
	if err != nil {
		return "", fmt.Errorf("gh repo create: %s", strings.TrimSpace(string(out)))
	}
	url := "https://github.com/" + user + "/" + name + ".git"
	return url, s.Connect(url)
}

// SetOptions muda o sync automático, o intervalo e o limite de tamanho.
func (s *Service) SetOptions(auto bool, intervalMin, maxFileMB int) error {
	if intervalMin < 1 || intervalMin > 24*60 {
		return errors.New("intervalo entre 1 minuto e 24 horas")
	}
	if maxFileMB < 1 || maxFileMB > 95 {
		return errors.New("limite entre 1 e 95 MB (o GitHub recusa arquivos acima de 100 MB)")
	}
	s.mu.Lock()
	c := s.cfg
	c.Auto, c.IntervalMin, c.MaxFileMB = auto, intervalMin, maxFileMB
	s.cfg = c
	s.mu.Unlock()
	if err := s.saveConfig(c); err != nil {
		return err
	}
	s.poke()
	s.emit()
	return nil
}

// Disconnect para de sincronizar (o histórico em .git fica; o GitHub não muda).
func (s *Service) Disconnect() error {
	s.mu.Lock()
	c := s.cfg
	c.Remote = ""
	s.cfg = c
	s.mu.Unlock()
	if s.isRepo() {
		_, _ = s.git(nil, "remote", "remove", "origin")
	}
	err := s.saveConfig(c)
	s.emit()
	return err
}

// ------------------------------------------------------------------ sincronizar

// SyncNow sincroniza em segundo plano (o resultado chega em "sync:status").
func (s *Service) SyncNow() {
	go func() { _ = s.syncOnce(context.Background()) }()
}

func (s *Service) setRunning(r bool) {
	s.mu.Lock()
	s.running = r
	s.mu.Unlock()
	s.emit()
}

// syncOnce grava, busca, junta e envia. Seguro para chamar de vários lugares.
func (s *Service) syncOnce(ctx context.Context) error {
	if !s.syncMu.TryLock() {
		return nil // já está sincronizando
	}
	defer s.syncMu.Unlock()
	s.mu.Lock()
	cfg := s.cfg
	s.mu.Unlock()
	if cfg.Remote == "" {
		return errors.New("o cofre não está ligado a um repositório")
	}
	s.setRunning(true)
	result, conflicts, err := s.doSync(ctx, cfg)
	s.mu.Lock()
	s.running = false
	if err != nil {
		s.lastError = err.Error()
	} else {
		s.lastError, s.lastResult, s.lastSync = "", result, time.Now()
		s.conflicts = conflicts
	}
	s.mu.Unlock()
	s.emit()
	return err
}

func (s *Service) doSync(ctx context.Context, cfg Config) (string, []string, error) {
	if err := s.ensureRepo(ctx, cfg.Branch); err != nil {
		return "", nil, err
	}
	// o "origin" do repositório segue a configuração (ex.: a pasta .git foi apagada e recriada)
	if cur, err := s.git(ctx, "remote", "get-url", "origin"); err != nil {
		if _, err := s.git(ctx, "remote", "add", "origin", cfg.Remote); err != nil {
			return "", nil, err
		}
	} else if cur != cfg.Remote {
		if _, err := s.git(ctx, "remote", "set-url", "origin", cfg.Remote); err != nil {
			return "", nil, err
		}
	}
	// merge interrompido (app fechado no meio): desfaz e recomeça
	if _, err := os.Stat(filepath.Join(s.vault, ".git", "MERGE_HEAD")); err == nil {
		_, _ = s.git(ctx, "merge", "--abort")
	}
	large := s.scanLarge(cfg.MaxFileMB)
	if err := s.writeIgnore(large, cfg.MaxFileMB); err != nil {
		return "", nil, fmt.Errorf(".gitignore: %w", err)
	}
	// arquivo que cresceu além do limite depois de entrar no git: sai do índice (fica no disco)
	if len(large) > 0 {
		args := []string{"rm", "-r", "--cached", "--ignore-unmatch", "--quiet", "--"}
		for _, f := range large {
			args = append(args, f.Path)
		}
		_, _ = s.git(ctx, args...)
	}
	committed, err := s.commitAll(ctx, "Notes Lab: "+hostname()+" "+time.Now().Format("2006-01-02 15:04"))
	if err != nil {
		return "", nil, err
	}

	// buscar e juntar
	var conflicts []string
	pulled := false
	if _, err := s.git(ctx, "fetch", "origin", cfg.Branch); err != nil {
		if !strings.Contains(strings.ToLower(err.Error()), "couldn't find remote ref") {
			return "", nil, friendly(err)
		}
		// repositório vazio no GitHub: só enviar
	} else {
		before, _ := s.git(ctx, "rev-parse", "HEAD")
		if _, err := s.git(ctx, "rev-parse", "--verify", "HEAD"); err != nil {
			// cofre sem nenhum commit (vazio): fica com o que está no GitHub
			if _, err := s.git(ctx, "reset", "--hard", "origin/"+cfg.Branch); err != nil {
				return "", nil, err
			}
		} else if _, err := s.git(ctx, "merge", "--no-edit", "--allow-unrelated-histories", "origin/"+cfg.Branch); err != nil {
			conflicts, err = s.resolveConflicts(ctx)
			if err != nil {
				_, _ = s.git(ctx, "merge", "--abort")
				return "", nil, fmt.Errorf("juntar com o GitHub: %w", err)
			}
		}
		after, _ := s.git(ctx, "rev-parse", "HEAD")
		pulled = before != after
	}

	// enviar
	if _, err := s.git(ctx, "rev-parse", "--verify", "HEAD"); err == nil {
		if _, err := s.git(ctx, "push", "origin", "HEAD:"+cfg.Branch); err != nil {
			return "", conflicts, friendly(err)
		}
	}
	parts := []string{}
	if committed {
		parts = append(parts, "mudanças enviadas")
	}
	if pulled {
		parts = append(parts, "mudanças recebidas")
	}
	if len(conflicts) > 0 {
		parts = append(parts, fmt.Sprintf("%d conflito(s) guardado(s) como cópia", len(conflicts)))
	}
	if len(parts) == 0 {
		parts = append(parts, "tudo em dia")
	}
	return strings.Join(parts, "; "), conflicts, nil
}

func (s *Service) commitAll(ctx context.Context, msg string) (bool, error) {
	if _, err := s.git(ctx, "add", "-A"); err != nil {
		return false, err
	}
	if _, err := s.git(ctx, "diff", "--cached", "--quiet"); err == nil {
		return false, nil // nada para gravar
	}
	if _, err := s.git(ctx, "commit", "-q", "-m", msg); err != nil {
		return false, err
	}
	return true, nil
}

var idLine = regexp.MustCompile(`(?m)^id:[^\n]*\n`)

// resolveConflicts fica com a versão deste computador e guarda a do GitHub
// como cópia ao lado ("Nome (conflito do GitHub 2026-12-30 1530).md"). Notas
// apagadas de um lado e mudadas do outro ficam (nada some).
func (s *Service) resolveConflicts(ctx context.Context) ([]string, error) {
	out, err := s.git(ctx, "diff", "--name-only", "--diff-filter=U", "-z")
	if err != nil {
		return nil, err
	}
	files := strings.Split(strings.Trim(out, "\x00"), "\x00")
	if len(files) == 0 || files[0] == "" {
		return nil, errors.New("o merge falhou sem conflitos de arquivo")
	}
	stamp := time.Now().Format("2006-01-02 1504")
	var copies []string
	for _, f := range files {
		_, oursErr := s.git(ctx, "show", ":2:"+f)
		_, theirsErr := s.git(ctx, "show", ":3:"+f)
		switch {
		case oursErr != nil && theirsErr == nil:
			// apagado aqui, mudado no GitHub: fica a versão do GitHub
			if _, err := s.git(ctx, "checkout", "--theirs", "--", f); err != nil {
				return nil, err
			}
		case oursErr == nil && theirsErr != nil:
			// mudado aqui, apagado no GitHub: fica a nossa
			if _, err := s.git(ctx, "checkout", "--ours", "--", f); err != nil {
				return nil, err
			}
		default:
			if _, err := s.git(ctx, "checkout", "--ours", "--", f); err != nil {
				return nil, err
			}
			ext := path.Ext(f)
			cp := strings.TrimSuffix(f, ext) + " (conflito do GitHub " + stamp + ")" + ext
			data, err := s.gitRaw(ctx, "show", ":3:"+f)
			if err != nil {
				return nil, err
			}
			if strings.EqualFold(ext, ".md") {
				data = idLine.ReplaceAll(data, nil) // a cópia ganha um id novo (o mesmo id não pode estar em duas notas)
			}
			abs := filepath.Join(s.vault, filepath.FromSlash(cp))
			if err := os.WriteFile(abs, data, 0o664); err != nil {
				return nil, err
			}
			copies = append(copies, cp)
			if _, err := s.git(ctx, "add", "--", cp); err != nil {
				return nil, err
			}
		}
		if _, err := s.git(ctx, "add", "--", f); err != nil {
			return nil, err
		}
	}
	if _, err := s.git(ctx, "commit", "-q", "--no-edit"); err != nil {
		return nil, err
	}
	return copies, nil
}

// gitRaw devolve a saída sem cortar espaços (conteúdo de arquivo).
func (s *Service) gitRaw(ctx context.Context, args ...string) ([]byte, error) {
	cmd := exec.CommandContext(ctx, "git", args...)
	cmd.Dir = s.vault
	cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0")
	return cmd.Output()
}

// friendly traduz os erros de rede/autenticação mais comuns.
func friendly(err error) error {
	m := strings.ToLower(err.Error())
	switch {
	case strings.Contains(m, "could not read username") || strings.Contains(m, "authentication failed") || strings.Contains(m, "terminal prompts disabled"):
		return fmt.Errorf("o GitHub pediu login: rode `gh auth login` e depois `gh auth setup-git` num terminal (%v)", err)
	case strings.Contains(m, "permission denied (publickey)"):
		return fmt.Errorf("a chave SSH não foi aceita pelo GitHub: use a URL https ou cadastre a chave (%v)", err)
	case strings.Contains(m, "repository not found"):
		return fmt.Errorf("repositório não encontrado (a URL está certa? você tem acesso?) (%v)", err)
	case strings.Contains(m, "could not resolve host") || strings.Contains(m, "network is unreachable"):
		return fmt.Errorf("sem conexão com o GitHub (%v)", err)
	case strings.Contains(m, "large files detected") || strings.Contains(m, "exceeds github's file size limit"):
		return fmt.Errorf("o GitHub recusou um arquivo grande: diminua o limite de tamanho e sincronize de novo (%v)", err)
	}
	return err
}

func hostname() string {
	h, err := os.Hostname()
	if err != nil {
		return "este computador"
	}
	return h
}

// ------------------------------------------------------------------ automático

func (s *Service) poke() {
	select {
	case s.wake <- struct{}{}:
	default:
	}
}

// Start roda o sync automático (a cada N minutos, se ligado).
func (s *Service) Start() {
	go func() {
		first := time.NewTimer(20 * time.Second) // depois de o app abrir
		defer first.Stop()
		for {
			s.mu.Lock()
			every := time.Duration(s.cfg.IntervalMin) * time.Minute
			s.mu.Unlock()
			t := time.NewTimer(every)
			select {
			case <-s.stop:
				t.Stop()
				return
			case <-first.C:
			case <-t.C:
			case <-s.wake:
				t.Stop()
				continue
			}
			t.Stop()
			s.mu.Lock()
			auto := s.cfg.Auto && s.cfg.Remote != ""
			s.mu.Unlock()
			if auto {
				_ = s.syncOnce(context.Background())
			}
		}
	}()
}

// Shutdown para o automático e, se ligado, faz um último sync (até 20 s).
func (s *Service) Shutdown() {
	select {
	case <-s.stop:
		return
	default:
		close(s.stop)
	}
	s.mu.Lock()
	auto := s.cfg.Auto && s.cfg.Remote != ""
	s.mu.Unlock()
	if !auto {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	_ = s.syncOnce(ctx)
}
