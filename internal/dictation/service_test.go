package dictation

import (
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	"notes_lab/internal/bus"
)

func TestWhisperPromptAndCudaLibs(t *testing.T) {
	long := strings.Repeat("palavra ", 100)
	p := whisperPrompt(Context{Note: "Redes", Text: long})
	if !strings.HasPrefix(p, "Redes. ") || len([]rune(p)) > 320 {
		t.Fatalf("prompt: %q", p)
	}
	venv := t.TempDir()
	lib := venv + "/lib/python3.14/site-packages/nvidia/cublas/lib"
	if err := os.MkdirAll(lib, 0o755); err != nil {
		t.Fatal(err)
	}
	if got := cudaLibs(venv + "/bin/python"); len(got) != 1 || got[0] != lib {
		t.Fatalf("cudaLibs: %v", got)
	}
}

func TestTailBufferAndLastLine(t *testing.T) {
	tb := &tailBuffer{max: 10}
	_, _ = tb.Write([]byte("0123456789abc"))
	if tb.String() != "3456789abc" {
		t.Fatalf("tail: %q", tb.String())
	}
	if got := lastLine("erro 1\nWarning: x\n\n"); got != "erro 1" {
		t.Fatalf("lastLine: %q", got)
	}
}

func TestOptions(t *testing.T) {
	root := t.TempDir()
	s := NewService(bus.New(), root, func() (string, error) { return "", os.ErrNotExist })
	if s.cfg.Model != "small" || !s.cfg.Clean || s.cfg.CleanModel != "sonnet" {
		t.Fatalf("padrão: %+v", s.cfg)
	}
	if err := s.SetOptions("enorme", true, "pt", "haiku"); err == nil {
		t.Fatal("modelo inválido deveria falhar")
	}
	if err := s.SetOptions("small", true, "pt", "opus"); err == nil {
		t.Fatal("modelo de limpeza inválido deveria falhar")
	}
	if err := s.SetOptions("small", false, "en", "sonnet"); err != nil {
		t.Fatal(err)
	}
	s2 := NewService(bus.New(), root, nil)
	if s2.cfg != (Config{Model: "small", Clean: false, Language: "en", CleanModel: "sonnet"}) {
		t.Fatalf("não guardou: %+v", s2.cfg)
	}
}

// Ditado de ponta a ponta com Whisper e Claude de verdade. Rode com:
//
//	NOTES_LAB_DICTATION_WAV=fala16.wav go test ./internal/dictation -run Real -v
//
// O WAV (16 kHz mono) faz o papel do microfone.
func TestDictationReal(t *testing.T) {
	wav := os.Getenv("NOTES_LAB_DICTATION_WAV")
	if wav == "" {
		t.Skip("defina NOTES_LAB_DICTATION_WAV")
	}
	RecorderOverride = func(file string) *exec.Cmd {
		return exec.Command("sh", "-c", `cp "$0" "$1" && exec sleep 60`, wav, file)
	}
	t.Cleanup(func() { RecorderOverride = nil })
	claudeBin := func() (string, error) { return exec.LookPath("claude") }
	s := NewService(bus.New(), t.TempDir(), claudeBin)
	defer s.Shutdown()
	if err := s.Start(); err != nil {
		t.Fatal(err)
	}
	time.Sleep(800 * time.Millisecond)
	res, err := s.Stop(Context{Note: "Handshake TCP", Folder: "Redes"})
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("ouvido: %s", res.Raw)
	t.Logf("texto:  %s (limpo: %v, aviso: %s, dispositivo: %s)", res.Text, res.Cleaned, res.Warning, s.device)
	if res.Raw == "" || res.Text == "" {
		t.Fatal("sem texto")
	}
	if res.Cleaned && (strings.Contains(strings.ToLower(res.Text), " tipo,") || strings.Contains(strings.ToLower(res.Text), " né")) {
		t.Fatalf("muletas ficaram: %s", res.Text)
	}
}
