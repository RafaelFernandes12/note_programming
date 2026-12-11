package files

import (
	"os"
	"path/filepath"
	"testing"
)

func TestAttachName(t *testing.T) {
	cases := map[string]string{
		"foto.png":            "foto.png",
		"../../etc/passwd":    "passwd",
		"a[1]|b#c^.png":       "a-1--b-c-.png",
		".hidden.png":         "hidden.png",
		"":                    "arquivo",
		"C:\\temp\\x.jpg":     "x.jpg",
		"Captura de tela.png": "Captura de tela.png",
	}
	for in, want := range cases {
		if got := attachName(in); got != want {
			t.Errorf("attachName(%q) = %q, quero %q", in, got, want)
		}
	}
}

func TestUniqueIn(t *testing.T) {
	dir := t.TempDir()
	_, rel := uniqueIn(dir, "a.png")
	if rel != "assets/a.png" {
		t.Fatal(rel)
	}
	os.WriteFile(filepath.Join(dir, "a.png"), nil, 0o644)
	if _, rel = uniqueIn(dir, "a.png"); rel != "assets/a 2.png" {
		t.Fatal(rel)
	}
}
