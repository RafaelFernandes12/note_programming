package cards

import (
	"archive/zip"
	"database/sql"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"notes_lab/internal/bus"
)

func TestToHTML(t *testing.T) {
	cases := map[string]string{
		"Três: `SYN`, **ACK**":                         "Três: <code>SYN</code>, <strong>ACK</strong>",
		"Veja [[Handshake TCP|o handshake]] e [[DNS]]": "Veja o handshake e DNS",
		"é ==importante==":                             "é <mark>importante</mark>",
	}
	for in, want := range cases {
		if got := toHTML(in); got != want {
			t.Errorf("toHTML(%q) = %q, queria %q", in, got, want)
		}
	}
	if got := toHTML("- a\n- b"); !strings.Contains(got, "<li>a</li>") {
		t.Errorf("lista: %q", got)
	}
}

func TestParseCards(t *testing.T) {
	out := "```json\n[{\"front\": \" P1 \", \"back\": \"R1\"}, {\"front\": \"\", \"back\": \"x\"}]\n```"
	cards, err := parseCards(out)
	if err != nil || len(cards) != 1 || cards[0].Front != "P1" {
		t.Fatalf("%v %+v", err, cards)
	}
	if _, err := parseCards("não sei"); err == nil {
		t.Fatal("sem JSON deveria falhar")
	}
}

func TestAnkiTag(t *testing.T) {
	if ankiTag("#redes/tcp") != "redes::tcp" || ankiTag("dois termos") != "dois_termos" {
		t.Fatal(ankiTag("#redes/tcp"), ankiTag("dois termos"))
	}
}

func sampleCards() []ExportCard {
	return []ExportCard{
		{ID: "c-a1", Front: "Quantos passos tem o handshake do TCP?", Back: "Três: `SYN`, `SYN-ACK` e `ACK`.", Source: "Handshake TCP", Tags: []string{"redes/tcp", "wireshark"}},
		{ID: "c-b2", Front: "Para que serve o `SYN`?", Back: "Combinar o número de sequência inicial.", Source: "Handshake TCP", Tags: []string{"redes/tcp"}},
		{ID: "c-a1", Front: "duplicado", Back: "x"},
	}
}

// O .apkg é um zip com a coleção SQLite no formato que o Anki importa.
func TestWriteApkg(t *testing.T) {
	path := filepath.Join(t.TempDir(), "baralho.apkg")
	s := NewService(bus.New(), t.TempDir(), nil)
	if err := s.exportTo(path, ExportRequest{Deck: "Redes::TCP", Cards: sampleCards()}); err != nil {
		t.Fatal(err)
	}
	if out := os.Getenv("NOTES_LAB_APKG_OUT"); out != "" { // para conferir com o Anki de verdade
		data, _ := os.ReadFile(path)
		_ = os.WriteFile(out, data, 0o644)
	}
	zr, err := zip.OpenReader(path)
	if err != nil {
		t.Fatal(err)
	}
	defer zr.Close()
	names := map[string]bool{}
	dbFile := filepath.Join(t.TempDir(), "c.anki2")
	for _, f := range zr.File {
		names[f.Name] = true
		if f.Name == "collection.anki2" {
			r, _ := f.Open()
			w, _ := os.Create(dbFile)
			_, _ = io.Copy(w, r)
			w.Close()
			r.Close()
		}
	}
	if !names["collection.anki2"] || !names["media"] {
		t.Fatalf("arquivos: %v", names)
	}
	db, err := sql.Open("sqlite3", dbFile)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var n int
	_ = db.QueryRow("select count(*) from notes").Scan(&n)
	if n != 2 {
		t.Fatalf("notas: %d (o duplicado não entra)", n)
	}
	var guid, flds, tags string
	_ = db.QueryRow("select guid, flds, tags from notes order by id limit 1 offset 0").Scan(&guid, &flds, &tags)
	_ = db.QueryRow("select guid, flds, tags from notes where guid='c-a1'").Scan(&guid, &flds, &tags)
	parts := strings.Split(flds, "\x1f")
	if len(parts) != 3 || !strings.Contains(parts[1], "<code>SYN</code>") || parts[2] != "Handshake TCP" || tags != " redes::tcp wireshark " {
		t.Fatalf("nota: %q %q", flds, tags)
	}
	var cards int
	_ = db.QueryRow("select count(*) from cards").Scan(&cards)
	if cards != 2 {
		t.Fatalf("cards: %d", cards)
	}
	// ids estáveis: exportar de novo dá os mesmos ids (reimportar atualiza)
	if hashID("note:c-a1") != hashID("note:c-a1") || hashID("note:c-a1") <= 0 {
		t.Fatal("id instável")
	}
}

func TestWriteText(t *testing.T) {
	path := filepath.Join(t.TempDir(), "baralho.txt")
	if err := WriteText(path, "Redes", sampleCards()[:2]); err != nil {
		t.Fatal(err)
	}
	data, _ := os.ReadFile(path)
	s := string(data)
	if !strings.Contains(s, "#deck:Redes") || strings.Count(s, "\n") != 8 || !strings.Contains(s, "\tredes::tcp wireshark\tc-a1\n") {
		t.Fatalf("texto:\n%s", s)
	}
}
