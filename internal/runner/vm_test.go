//go:build vm

// Sobe duas VMs reais na mesma rede de laboratório: verifica a rede entre elas,
// o /workspace compartilhado com o host (9p) e instalações via sudo. Baixa a
// imagem base na primeira vez. Rode com:
//
//	NOTES_LAB_HOME=/algum/dir go test -tags "vm integration" ./internal/runner/ -run TestVM -v -timeout 30m
package runner

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"notes_lab/internal/env"
	"notes_lab/internal/store"
)

func TestVMLabNetwork(t *testing.T) {
	h := newHarness(t)
	image := os.Getenv("NOTES_LAB_VM_IMAGE") // ex.: ubuntu-24.04
	if image == "" {
		image = "debian-13"
	}
	var envs []*store.Environment
	for _, name := range []string{"node-a", "node-b"} {
		e, err := h.mgr.Create(env.CreateRequest{Name: name, Kind: store.KindVM, Image: image, Network: "cluster-teste", MemoryMB: 1024, CPUs: 1})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			_ = h.mgr.VMs.Remove(e)
			_ = os.RemoveAll(h.mgr.WorkspacePath(e))
		})
		envs = append(envs, e)
	}
	start := time.Now()
	for _, e := range envs {
		if err := h.mgr.WaitStatus(e.ID, env.StatusRunning, 20*time.Minute); err != nil {
			for _, l := range h.mgr.Logs(e.ID) {
				t.Log(l)
			}
			t.Fatal(err)
		}
	}
	t.Logf("VMs prontas em %s", time.Since(start).Round(time.Second))

	// a VM roda num escopo systemd próprio: não morre junto com o app/terminal
	pid, _ := os.ReadFile(filepath.Join(h.mgr.VMs.Dir(envs[0]), "qemu.pid"))
	cg, _ := os.ReadFile("/proc/" + strings.TrimSpace(string(pid)) + "/cgroup")
	t.Logf("cgroup da VM: %s", strings.TrimSpace(string(cg)))
	if os.Getenv("XDG_RUNTIME_DIR") != "" && !strings.Contains(string(cg), "notes-lab-vm-") {
		t.Fatalf("a VM deveria estar num escopo próprio: %s", cg)
	}

	a, _ := h.vault.Create("redes", "ping", envs[0].ID)
	b, _ := h.vault.Create("", "kernel", envs[1].ID)

	o := runSync(t, h, a.ID, "bash", "hostname; pwd; ls; ip -4 -br addr; ping -c 2 -W 2 "+envs[1].IP)
	t.Log(text(o, ""))
	if o.ExitCode != 0 || !strings.Contains(text(o, "stdout"), "node-a") || !strings.Contains(text(o, "stdout"), "/workspace/notes/redes\nping.md") {
		t.Fatalf("ping/pasta da nota na VM: %+v", o)
	}

	// arquivo criado na VM aparece no host (9p) e o host consegue reescrever
	o = runSync(t, h, a.ID, "bash", "echo da-vm > gerado.txt && sudo sh -c 'echo do-root > root.txt' && ls -l")
	cofre := h.paths.Vault
	if got, err := os.ReadFile(filepath.Join(cofre, "redes", "gerado.txt")); err != nil || string(got) != "da-vm\n" {
		t.Fatalf("arquivo da VM no host: %q %v (%s)", got, err, text(o, ""))
	}
	if err := os.WriteFile(filepath.Join(cofre, "redes", "root.txt"), []byte("host"), 0o644); err != nil {
		t.Fatalf("host não escreve em arquivo criado pelo root da VM: %v", err)
	}

	// sudo apt install sem -y
	o = runSync(t, h, a.ID, "bash", "sudo apt-get update -qq >/dev/null 2>&1; sudo apt install --no-install-recommends sl")
	if o.ExitCode != 0 {
		t.Fatalf("sudo apt install: %q", text(o, ""))
	}
	waitChanges(t, h, a.ID, "/usr/games/sl", "/workspace/notes/redes/gerado.txt")

	o = runSync(t, h, b.ID, "python", "import platform, os\nprint(os.getcwd())\nplatform.node()")
	if !strings.Contains(text(o, "stdout"), "/workspace/notes\n'node-b'") {
		t.Fatalf("kernel python na VM: %+v", o)
	}
}
