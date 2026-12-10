//go:build integration

// Testes que sobem containers de verdade. Rode com:
//
//	go test -tags integration ./internal/runner/ -v
package runner

import (
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"notes_lab/internal/bus"
	"notes_lab/internal/config"
	"notes_lab/internal/env"
	"notes_lab/internal/store"
	"notes_lab/internal/vault"
)

type harness struct {
	svc   *Service
	mgr   *env.Manager
	vault *vault.Vault
	st    *store.Store
	paths config.Paths
}

// newHarness monta os serviços como o app faz, num diretório temporário.
func newHarness(t *testing.T) *harness {
	t.Helper()
	if os.Getenv("NOTES_LAB_HOME") == "" {
		t.Setenv("NOTES_LAB_HOME", t.TempDir())
	}
	paths, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	vms, err := env.NewVMs(paths)
	if err != nil {
		t.Fatal(err)
	}
	vbox, err := env.NewVBox(paths)
	if err != nil {
		t.Fatal(err)
	}
	b := bus.New()
	mgr := env.NewManager(st, b, env.NewDocker(), vms, vbox, paths)
	mgr.NoAutoProvision = true
	v, err := vault.New(b, vault.Options{Languages: LanguageIDs(), Root: paths.Vault, FixPerms: mgr.FixPerms})
	if err != nil {
		t.Fatal(err)
	}
	mgr.SetHooks(env.Hooks{Added: func(e *store.Environment, ws string) { v.SetEnv(e.ID, e.Name, e.IsDefault) }})
	if err := mgr.Init(); err != nil {
		t.Fatal(err)
	}
	svc := NewService(mgr, v, b)
	t.Cleanup(func() {
		svc.Shutdown()
		v.Close()
		st.Close()
	})
	return &harness{svc: svc, mgr: mgr, vault: v, st: st, paths: paths}
}

func (h *harness) container(t *testing.T, image string) *store.Environment {
	t.Helper()
	e, err := h.mgr.Create(env.CreateRequest{Name: "teste " + t.Name() + " " + strings.NewReplacer(":", "-", "/", "-", ".", "-").Replace(image), Kind: store.KindContainer, Image: image})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = env.NewDocker().Remove(e)
		// arquivos criados como root no container: a ACL do workspace deixa apagar
		if err := os.RemoveAll(h.mgr.WorkspacePath(e)); err != nil {
			t.Errorf("não consegui apagar o workspace (ACL?): %v", err)
		}
	})
	if err := h.mgr.WaitStatus(e.ID, env.StatusRunning, 3*time.Minute); err != nil {
		t.Fatal(err)
	}
	return e
}

func setup(t *testing.T, image string) (*harness, string) {
	h := newHarness(t)
	e := h.container(t, image)
	n, err := h.vault.Create("pasta", "nota", e.ID)
	if err != nil {
		t.Fatal(err)
	}
	return h, n.ID
}

// runSync acrescenta o bloco à nota, executa e espera a saída salva.
func runSync(t *testing.T, h *harness, noteID, lang, code string) *vault.RunOutput {
	t.Helper()
	blockID := "b" + strings.ReplaceAll(time.Now().Format("150405.000000000"), ".", "")
	return runBlock(t, h, noteID, blockID, lang, code, 0)
}

func runBlock(t *testing.T, h *harness, noteID, blockID, lang, code string, cancelAfter time.Duration) *vault.RunOutput {
	t.Helper()
	n, err := h.vault.Get(noteID)
	if err != nil {
		t.Fatal(err)
	}
	n.Blocks = append(n.Blocks, vault.Block{ID: blockID, Type: vault.BlockCode, Language: lang, Content: code})
	if _, err := h.vault.Save(n.ID, n.Title, n.Tags, n.Blocks); err != nil {
		t.Fatal(err)
	}
	runID, err := h.svc.Run(RunRequest{NoteID: noteID, BlockID: blockID, Language: lang, Code: code})
	if err != nil {
		t.Fatal(err)
	}
	if cancelAfter > 0 {
		time.Sleep(cancelAfter)
		h.svc.Cancel(runID)
	}
	deadline := time.Now().Add(3 * time.Minute)
	for time.Now().Before(deadline) {
		n, _ := h.vault.Get(noteID)
		for _, b := range n.Blocks {
			if b.ID == blockID && b.Output != nil {
				return b.Output
			}
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatal("timeout esperando a execução")
	return nil
}

func text(o *vault.RunOutput, stream string) string {
	var sb strings.Builder
	for _, c := range o.Chunks {
		if stream == "" || c.Stream == stream {
			sb.WriteString(c.Text)
		}
	}
	return sb.String()
}

// waitChanges espera o registro de arquivos alterados que roda depois da execução.
func waitChanges(t *testing.T, h *harness, noteID string, want ...string) []vault.Change {
	t.Helper()
	deadline := time.Now().Add(30 * time.Second)
	var ch []vault.Change
	for time.Now().Before(deadline) {
		ch, _ = h.vault.Changes(noteID)
		ok := true
		for _, w := range want {
			ok = ok && slices.ContainsFunc(ch, func(c vault.Change) bool { return c.Path == w })
		}
		if ok {
			return ch
		}
		time.Sleep(200 * time.Millisecond)
	}
	t.Fatalf("alterações esperadas %v, registradas %d: %v", want, len(ch), ch[:min(len(ch), 20)])
	return nil
}

func TestContainerPython(t *testing.T) {
	h, noteID := setup(t, "python:3.13-slim")
	n, _ := h.vault.Get(noteID)
	cofre := h.paths.Vault

	// roda na pasta da nota; arquivos criados aparecem no host
	o := runSync(t, h, noteID, "bash", "echo olá; pwd; echo erro >&2; echo dado > criado.txt; exit 3")
	if o.ExitCode != 3 || text(o, "stdout") != "olá\n/workspace/notes/pasta\n" || text(o, "stderr") != "erro\n" {
		t.Fatalf("bash: %+v", o)
	}
	if b, err := os.ReadFile(filepath.Join(cofre, "pasta", "criado.txt")); err != nil || string(b) != "dado\n" {
		t.Fatalf("arquivo no host: %q %v", b, err)
	}
	// o .md da nota está dentro do container
	o = runSync(t, h, noteID, "bash", "head -2 /workspace/notes/pasta/nota.md")
	if !strings.Contains(text(o, "stdout"), "id: "+noteID) {
		t.Fatalf("nota dentro do container: %q", text(o, ""))
	}
	waitChanges(t, h, noteID, "/workspace/notes/pasta/criado.txt")

	// kernel: estado persiste entre blocos, última expressão é exibida, cwd na pasta da nota
	o = runSync(t, h, noteID, "python", "x = 21\ndef dobro(n):\n    return n * 2")
	if o.ExitCode != 0 || o.Error != "" {
		t.Fatalf("kernel 1: %+v", o)
	}
	o = runSync(t, h, noteID, "python", "import subprocess, os\nsubprocess.run(['echo', 'sub'])\nprint(os.getcwd())\ndobro(x)")
	if got := text(o, "stdout"); got != "sub\n/workspace/notes/pasta\n42\n" {
		t.Fatalf("kernel 2: %q (%+v)", got, o)
	}
	o = runSync(t, h, noteID, "python", "open('/tmp/do-kernel.txt', 'w').write('k')\n1/0")
	if o.ExitCode != 1 || !strings.Contains(text(o, "stderr"), "ZeroDivisionError") || strings.Contains(text(o, "stderr"), "kernel.py") {
		t.Fatalf("kernel erro: %+v", o)
	}
	waitChanges(t, h, noteID, "/tmp/do-kernel.txt")

	// instalar pacote sem -y (apt pergunta [S/n] e abortaria sem terminal)
	o = runSync(t, h, noteID, "bash", "apt-get update -qq >/dev/null && apt install --no-install-recommends sl")
	if o.ExitCode != 0 {
		t.Fatalf("apt install: %q", text(o, ""))
	}
	ch := waitChanges(t, h, noteID, "/usr/games/sl")
	t.Logf("%d arquivos alterados registrados", len(ch))
	for _, c := range ch {
		if strings.HasPrefix(c.Path, "/proc") || strings.HasPrefix(c.Path, "/workspace/.notes-lab") || strings.HasSuffix(c.Path, "nota.md") {
			t.Fatalf("alteração que deveria ser ignorada: %s", c.Path)
		}
	}

	// linguagem ausente na imagem
	o = runSync(t, h, noteID, "java", "class A { public static void main(String[] a) {} }")
	if o.ExitCode != 127 || !strings.Contains(text(o, "stderr"), "java não está instalado") {
		t.Fatalf("java ausente: %+v", o)
	}

	// reiniciar o kernel apaga o estado
	h.svc.RestartKernel(noteID)
	o = runSync(t, h, noteID, "python", "x")
	if !strings.Contains(text(o, "stderr"), "NameError") {
		t.Fatalf("após restart: %+v", o)
	}

	// arquivo criado como root no container: o host consegue reescrever (ACL)
	o = runSync(t, h, noteID, "bash", "mkdir -p sub && echo root > sub/f.txt && ls -ln sub/f.txt")
	if err := os.WriteFile(filepath.Join(cofre, "pasta", "sub", "f.txt"), []byte("host"), 0o644); err != nil {
		t.Fatalf("host não consegue escrever em arquivo do root: %v (%s)", err, text(o, ""))
	}
	if _, err := h.vault.Create("pasta/sub", "dentro", n.EnvID); err != nil {
		t.Fatalf("criar nota em pasta do root: %v", err)
	}
}

func mustEnv(t *testing.T, h *harness, id string) *store.Environment {
	e, err := h.st.GetEnv(id)
	if err != nil {
		t.Fatal(err)
	}
	return e
}

func TestCancel(t *testing.T) {
	h, noteID := setup(t, "python:3.13-slim")

	o := runBlock(t, h, noteID, "cancelbash", "bash", "sleep 300 & sleep 301", 3*time.Second)
	if o.ExitCode == 0 {
		t.Fatalf("bash cancelado com código 0: %+v", o)
	}
	o = runBlock(t, h, noteID, "cancelpy", "python", "import time\ntime.sleep(300)", 3*time.Second)
	if !strings.Contains(text(o, "stderr"), "KeyboardInterrupt") {
		t.Fatalf("kernel não interrompido: %+v", o)
	}
	// nenhum sleep sobrou no container
	o = runSync(t, h, noteID, "bash", `for p in /proc/[0-9]*/cmdline; do tr '\0' ' ' < $p; echo; done | grep -c '^sleep 30' || true`)
	if strings.TrimSpace(text(o, "stdout")) != "0" {
		t.Fatalf("processos órfãos: %q", text(o, ""))
	}
	// e o kernel continua vivo depois do Ctrl+C
	o = runSync(t, h, noteID, "python", "'vivo'")
	if strings.TrimSpace(text(o, "stdout")) != "'vivo'" {
		t.Fatalf("kernel morreu: %+v", o)
	}
}

// Trocar o ambiente da nota: ela passa a rodar no novo, que vê o mesmo cofre.
func TestMoveNoteBetweenEnvs(t *testing.T) {
	h, noteID := setup(t, "python:3.13-slim")
	other := h.container(t, "alpine:3.22")
	runSync(t, h, noteID, "python", "v = 1")
	if _, err := h.vault.SetNoteEnv(noteID, other.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := h.vault.Move(noteID, "movida"); err != nil {
		t.Fatal(err)
	}
	o := runSync(t, h, noteID, "sh", "pwd; cat /etc/alpine-release >/dev/null && echo alpine")
	if text(o, "stdout") != "/workspace/notes/movida\nalpine\n" {
		t.Fatalf("depois de mover: %q", text(o, ""))
	}
}

// Container da primeira versão (volume Docker em /workspace) é migrado ao ligar:
// pacotes instalados e arquivos do volume são preservados.
func TestLegacyContainerMigration(t *testing.T) {
	h := newHarness(t)
	e := &store.Environment{ID: "abcdef12-0000-4000-8000-000000000001", Name: "velho", Kind: store.KindContainer, Image: "alpine:3.22"}
	if err := h.st.InsertEnv(e); err != nil {
		t.Fatal(err)
	}
	legacy := "notes-lab-velho-abcdef12"
	vol := "notes-lab-abcdef12-workspace"
	out, err := exec.Command("docker", "run", "-d", "--init", "--name", legacy, "--label", "notes-lab.env="+e.ID,
		"-v", vol+":/workspace", "alpine:3.22", "sh", "-c", "touch /etc/instalado && echo antigo > /workspace/arquivo.txt && tail -f /dev/null").CombinedOutput()
	if err != nil {
		t.Fatal(string(out))
	}
	t.Cleanup(func() {
		_ = exec.Command("docker", "rm", "-f", legacy, "notes-lab-abcdef12").Run()
		_ = exec.Command("docker", "volume", "rm", "-f", vol).Run()
		_ = exec.Command("docker", "rmi", "-f", "notes-lab/env-abcdef12:migrated").Run()
	})
	time.Sleep(time.Second)
	// Init de novo: o ambiente antigo ganha um workspace
	if err := h.mgr.Init(); err != nil {
		t.Fatal(err)
	}
	e = mustEnv(t, h, e.ID)
	if e.Workspace == "" {
		t.Fatal("ambiente antigo sem workspace")
	}
	tgt, _, err := h.mgr.Ensure(e.ID, func(s string) { t.Log(s) })
	if err != nil {
		t.Fatal(err)
	}
	_ = tgt
	n, _ := h.vault.Create("", "n", e.ID)
	o := runSync(t, h, n.ID, "sh", "ls /etc/instalado && cat /workspace/arquivo.txt")
	if o.ExitCode != 0 || !strings.Contains(text(o, "stdout"), "antigo") {
		t.Fatalf("migração: %q", text(o, ""))
	}
	if b, err := os.ReadFile(filepath.Join(h.mgr.WorkspacePath(e), "arquivo.txt")); err != nil || string(b) != "antigo\n" {
		t.Fatalf("volume antigo no host: %q %v", b, err)
	}
	if mustEnv(t, h, e.ID).Image != "notes-lab/env-abcdef12:migrated" {
		t.Fatal("imagem não atualizada")
	}
	_ = os.RemoveAll(h.mgr.WorkspacePath(e))
}

// TestPolyglot roda cada linguagem na imagem padrão (construa antes pela tela de
// ambientes ou com `docker build -t notes-lab/polyglot -`).
func TestPolyglot(t *testing.T) {
	if !env.NewDocker().ImageExists(env.PolyglotImage) {
		t.Skip("imagem notes-lab/polyglot não construída")
	}
	h, noteID := setup(t, env.PolyglotImage)
	cases := []struct{ lang, code, want string }{
		{"javascript", "const xs = [1, 2, 3];\nconsole.log(xs.map((x) => x * 2).join(','));", "2,4,6"},
		{"typescript", "const soma = (a: number, b: number): number => a + b;\nconsole.log(soma(2, 3));", "5"},
		{"java", "public class Main {\n  public static void main(String[] a) { System.out.println(\"java \" + (6 * 7)); }\n}", "java 42"},
		{"go", "package main\n\nimport \"fmt\"\n\nfunc main() { fmt.Println(\"go\", 6*7) }", "go 42"},
		{"c", "#include <stdio.h>\nint main(void) { printf(\"c %d\\n\", 6 * 7); return 0; }", "c 42"},
		{"cpp", "#include <iostream>\nint main() { std::cout << \"cpp \" << 6 * 7 << std::endl; }", "cpp 42"},
		{"sql", "CREATE TABLE IF NOT EXISTS t(x);\nDELETE FROM t;\nINSERT INTO t VALUES (42);\nSELECT x FROM t;", "42"},
		{"bash", "kubectl version --client 2>/dev/null | head -1; python3 --version", "Client Version"},
		{"bash", "sudo apt install --no-install-recommends cowsay >/dev/null 2>&1 || true; pip install -q requests==2.32.3 2>&1 | tail -1; python3 -c 'import requests; print(\"pip ok\")'", "pip ok"},
	}
	for _, c := range cases {
		t.Run(c.lang, func(t *testing.T) {
			o := runSync(t, h, noteID, c.lang, c.code)
			if o.ExitCode != 0 || !strings.Contains(text(o, "stdout"), c.want) {
				t.Fatalf("%s: código %d, saída %q", c.lang, o.ExitCode, text(o, ""))
			}
		})
	}
}

// Container criado por uma versão anterior (sem o cofre em /workspace/notes) é
// recriado ao ser usado, preservando o que foi instalado nele.
func TestContainerUpgradeToVault(t *testing.T) {
	h := newHarness(t)
	e := &store.Environment{ID: "abcdef34-0000-4000-8000-000000000002", Name: "antigo", Kind: store.KindContainer, Image: "alpine:3.22"}
	if err := h.st.InsertEnv(e); err != nil {
		t.Fatal(err)
	}
	if err := h.mgr.Init(); err != nil { // ganha workspace e entra no cofre
		t.Fatal(err)
	}
	e = mustEnv(t, h, e.ID)
	ws := h.mgr.WorkspacePath(e)
	name := env.ContainerName(e)
	out, err := exec.Command("docker", "run", "-d", "--init", "--name", name, "--label", "notes-lab.env="+e.ID, "--label", "notes-lab.layout=2",
		"-v", ws+":/workspace:z", "alpine:3.22", "sh", "-c", "touch /etc/instalado && tail -f /dev/null").CombinedOutput()
	if err != nil {
		t.Fatal(string(out))
	}
	t.Cleanup(func() {
		_ = exec.Command("docker", "rm", "-f", name).Run()
		_ = exec.Command("docker", "rmi", "-f", "notes-lab/env-abcdef34:v3").Run()
		_ = os.RemoveAll(ws)
	})
	time.Sleep(time.Second)
	if !h.mgr.Docker.Outdated(e) {
		t.Fatal("container antigo deveria estar desatualizado")
	}
	n, _ := h.vault.Create("velhas", "nota antiga", e.ID)
	o := runSync(t, h, n.ID, "sh", "ls /etc/instalado && pwd && ls")
	if o.ExitCode != 0 || !strings.Contains(text(o, "stdout"), "/workspace/notes/velhas\nnota antiga.md") {
		t.Fatalf("depois de atualizar: %q", text(o, ""))
	}
	if h.mgr.Docker.Outdated(e) || mustEnv(t, h, e.ID).Image != "notes-lab/env-abcdef34:v3" {
		t.Fatal("container não foi recriado no formato novo")
	}
}

// Liga ao abrir a nota e desliga sozinho quando ninguém usa; terminal aberto
// e ambiente fixado (ligado pela tela de ambientes) não desligam.
func TestAutoPower(t *testing.T) {
	env.SetPowerTiming(2*time.Second, 2*time.Second, 500*time.Millisecond)
	t.Cleanup(func() { env.SetPowerTiming(20*time.Second, 90*time.Second, 5*time.Second) })
	h := newHarness(t)
	e := h.container(t, "alpine:3.22")
	running := func() bool { return h.mgr.Docker.Statuses()[e.ID] == "running" }
	busy := false
	h.mgr.SetBusyCheck(func(id string) bool { return busy && id == e.ID })
	h.mgr.StartAutoPower()

	h.mgr.SetInUse([]string{e.ID}) // nota aberta
	time.Sleep(4 * time.Second)
	if !running() {
		t.Fatal("em uso: deveria continuar ligado")
	}
	h.mgr.SetInUse(nil) // saiu da nota
	waitUntil(t, 15*time.Second, func() bool { return !running() }, "deveria desligar sozinho")

	h.mgr.SetInUse([]string{e.ID}) // voltou: liga
	waitUntil(t, 30*time.Second, running, "deveria ligar ao abrir a nota")

	busy = true // terminal aberto
	h.mgr.SetInUse(nil)
	time.Sleep(4 * time.Second)
	if !running() {
		t.Fatal("com terminal aberto não deveria desligar")
	}
	busy = false
	h.mgr.Start(e.ID) // fixado pela tela de ambientes
	time.Sleep(4 * time.Second)
	if !running() {
		t.Fatal("fixado não deveria desligar")
	}
	h.mgr.Stop(e.ID)
	waitUntil(t, 15*time.Second, func() bool { return !running() }, "Stop deveria desligar")
}

func waitUntil(t *testing.T, d time.Duration, cond func() bool, msg string) {
	t.Helper()
	deadline := time.Now().Add(d)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(300 * time.Millisecond)
	}
	t.Fatal(msg)
}
