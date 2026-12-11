//go:build integration && vbox

package runner

import (
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	"notes_lab/internal/env"
	"notes_lab/internal/store"
)

// TestVirtualBox usa uma VM que já existe no VirtualBox (o app não cria VMs lá).
// Rode com uma VM descartável:
//
//	NOTES_LAB_VBOX_VM=<uuid> NOTES_LAB_VBOX_USER=aluno NOTES_LAB_VBOX_PASS=... \
//	  go test -tags integration,vbox -run TestVirtualBox -v ./internal/runner/
func TestVirtualBox(t *testing.T) {
	uuid, user, pass := os.Getenv("NOTES_LAB_VBOX_VM"), os.Getenv("NOTES_LAB_VBOX_USER"), os.Getenv("NOTES_LAB_VBOX_PASS")
	if uuid == "" {
		t.Skip("defina NOTES_LAB_VBOX_VM")
	}
	env.SetPowerTiming(3*time.Second, 3*time.Second, time.Second)
	t.Cleanup(func() { env.SetPowerTiming(20*time.Second, 90*time.Second, 5*time.Second) })
	h := newHarness(t)
	vms, err := h.mgr.VBox.List()
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, v := range vms {
		found = found || v.UUID == uuid
	}
	if !found {
		t.Fatalf("VM %s não está na lista: %+v", uuid, vms)
	}
	e, err := h.mgr.Create(env.CreateRequest{Name: "vbox-teste", Kind: store.KindVBox, VBoxUUID: uuid, SSHUser: user, SSHPassword: pass, SudoNoPass: true})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = h.mgr.Delete(e.ID)
		time.Sleep(3 * time.Second)
		_ = exec.Command("VBoxManage", "controlvm", uuid, "poweroff").Run()
	})
	if err := h.mgr.WaitStatus(e.ID, env.StatusRunning, 6*time.Minute); err != nil {
		t.Fatal(err, strings.Join(h.mgr.Logs(e.ID), "\n"))
	}
	t.Log(strings.Join(h.mgr.Logs(e.ID), "\n"))

	n, _ := h.vault.Create("vbox", "nota na vbox", e.ID)
	o := runSync(t, h, n.ID, "bash", "whoami; pwd; ls; sudo -n true && echo sudo-ok; echo da-vbox > gerado.txt; mount | grep -c vboxsf")
	t.Log(text(o, ""))
	if o.ExitCode != 0 || !strings.Contains(text(o, "stdout"), user+"\n/workspace/notes/vbox\nnota na vbox.md\nsudo-ok") {
		t.Fatalf("rodar na VM do VirtualBox: %+v", o)
	}
	if b, err := os.ReadFile(h.paths.Vault + "/vbox/gerado.txt"); err != nil || string(b) != "da-vbox\n" {
		t.Fatalf("arquivo criado na VM deveria aparecer no cofre: %q %v", b, err)
	}
	o = runSync(t, h, n.ID, "python", "import os\nos.getcwd()")
	if !strings.Contains(text(o, "stdout"), "/workspace/notes/vbox") {
		t.Fatalf("kernel python: %+v", o)
	}

	// desligamento automático: a VM é suspensa (estado salvo) e volta ao abrir a nota
	state := func() string {
		out, _ := exec.Command("VBoxManage", "showvminfo", uuid, "--machinereadable").Output()
		for l := range strings.Lines(string(out)) {
			if strings.HasPrefix(l, "VMState=") {
				return strings.Trim(strings.TrimSpace(strings.TrimPrefix(l, "VMState=")), `"`)
			}
		}
		return ""
	}
	h.mgr.StartAutoPower()
	h.mgr.SetInUse(nil)
	waitUntil(t, 90*time.Second, func() bool { return state() == "saved" }, "a VM deveria ser suspensa sem uso")
	h.mgr.SetInUse([]string{e.ID})
	waitUntil(t, 90*time.Second, func() bool { return state() == "running" }, "a VM deveria voltar ao abrir a nota")
	o = runSync(t, h, n.ID, "bash", "cat gerado.txt")
	if strings.TrimSpace(text(o, "stdout")) != "da-vbox" {
		t.Fatalf("depois de retomar: %+v", o)
	}
}
