//go:build vm

package runner

import (
	"bufio"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"notes_lab/internal/env"
	"notes_lab/internal/labsrv"
	"notes_lab/internal/store"
)

// Instala o XFCE numa VM, verifica a tela pelo websocket do servidor local
// (handshake RFB) e salva uma captura (QMP screendump) em $NOTES_LAB_SHOT.
//
//	NOTES_LAB_VM_IMAGE=ubuntu-24.04 NOTES_LAB_HOME=... go test -tags "vm integration" ./internal/runner/ -run TestVMDesktop -v -timeout 40m
func TestVMDesktop(t *testing.T) {
	h := newHarness(t)
	image := os.Getenv("NOTES_LAB_VM_IMAGE")
	if image == "" {
		image = "debian-13"
	}
	e, err := h.mgr.Create(env.CreateRequest{Name: "desk", Kind: store.KindVM, Image: image, MemoryMB: 2048, CPUs: 2, Desktop: true})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = h.mgr.VMs.Remove(e)
		_ = os.RemoveAll(h.mgr.WorkspacePath(e))
	})
	start := time.Now()
	deadline := time.Now().Add(30 * time.Minute)
	for {
		envs, _ := h.mgr.List()
		var v env.EnvView
		for _, x := range envs {
			if x.ID == e.ID {
				v = x
			}
		}
		if v.Desktop && v.Status == env.StatusRunning {
			break
		}
		if v.Error != "" {
			for _, l := range h.mgr.Logs(e.ID) {
				t.Log(l)
			}
			t.Fatal(v.Error)
		}
		if time.Now().After(deadline) {
			t.Fatal("timeout instalando o desktop")
		}
		time.Sleep(3 * time.Second)
	}
	t.Logf("desktop instalado em %s", time.Since(start).Round(time.Second))
	logs := h.mgr.Logs(e.ID)
	t.Log(strings.Join(logs[max(0, len(logs)-8):], "\n"))

	// tela pelo websocket do servidor local
	srv, err := labsrv.Start(h.mgr)
	if err != nil {
		t.Fatal(err)
	}
	wsURL := strings.Replace(srv.Base(), "http://", "ws://", 1) + "/vnc/" + e.ID
	c, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatal(err)
	}
	_, msg, err := c.ReadMessage()
	c.Close()
	if err != nil || !strings.HasPrefix(string(msg), "RFB 003.") {
		t.Fatalf("handshake VNC: %q %v", msg, err)
	}
	// token errado não passa
	bad := strings.Replace(wsURL, srv.Base()[strings.LastIndex(srv.Base(), "/")+1:], "x", 1)
	if _, _, err := websocket.DefaultDialer.Dial(bad, nil); err == nil {
		t.Fatal("token inválido deveria ser recusado")
	}

	time.Sleep(20 * time.Second) // XFCE terminando de abrir
	if shot := os.Getenv("NOTES_LAB_SHOT"); shot != "" {
		ppm := filepath.Join(t.TempDir(), "s.ppm")
		if err := screendump(h.mgr.VMs.Dir(e)+"/qmp.sock", ppm); err != nil {
			t.Fatal(err)
		}
		time.Sleep(time.Second)
		if out, err := exec.Command("magick", ppm, shot).CombinedOutput(); err != nil {
			t.Fatalf("convert: %v %s", err, out)
		}
	}
}

func screendump(sock, file string) error {
	c, err := net.Dial("unix", sock)
	if err != nil {
		return err
	}
	defer c.Close()
	r := bufio.NewReader(c)
	if _, err := r.ReadString('\n'); err != nil {
		return err
	}
	fmt.Fprintln(c, `{"execute":"qmp_capabilities"}`)
	if _, err := r.ReadString('\n'); err != nil {
		return err
	}
	fmt.Fprintf(c, `{"execute":"screendump","arguments":{"filename":%q}}`+"\n", file)
	line, err := r.ReadString('\n')
	if err != nil || strings.Contains(line, "error") {
		return fmt.Errorf("screendump: %s %v", line, err)
	}
	return nil
}
