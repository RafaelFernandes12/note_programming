package store

import (
	"database/sql"
	"path/filepath"
	"testing"
)

func TestEnvsAndDefault(t *testing.T) {
	st, err := Open(filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if _, err := st.DefaultEnv(); err != ErrNotFound {
		t.Fatalf("sem padrão ainda: %v", err)
	}
	a := &Environment{Name: "zeta", Kind: KindContainer, Image: "x", Workspace: "zeta"}
	m := &Environment{Name: "main", Kind: KindContainer, Image: "x", Workspace: "main", IsDefault: true}
	for _, e := range []*Environment{a, m} {
		if err := st.InsertEnv(e); err != nil {
			t.Fatal(err)
		}
	}
	if err := st.InsertEnv(&Environment{Name: "MAIN", Kind: KindVM, Image: "y"}); err == nil {
		t.Fatal("nome duplicado deveria falhar")
	}
	list, _ := st.ListEnvs()
	if len(list) != 2 || !list[0].IsDefault || list[0].Workspace != "main" {
		t.Fatalf("padrão primeiro: %+v", list)
	}
	d, err := st.DefaultEnv()
	if err != nil || d.ID != m.ID {
		t.Fatalf("DefaultEnv: %v %v", d, err)
	}
	a.Name, a.Image = "zeta-2", "img2"
	if err := st.UpdateEnv(a); err != nil {
		t.Fatal(err)
	}
	if g, _ := st.GetEnvByName("ZETA-2"); g == nil || g.Image != "img2" {
		t.Fatalf("UpdateEnv: %+v", g)
	}
}

// Banco da versão anterior: notas no SQLite e tabela de ambientes sem as colunas novas.
func TestLegacyMigration(t *testing.T) {
	path := filepath.Join(t.TempDir(), "old.db")
	db, err := sql.Open("sqlite3", "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec(`
CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT, blocks TEXT, created_at TEXT, updated_at TEXT);
CREATE TABLE note_links (src_id TEXT, target_title TEXT);
CREATE TABLE environments (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, kind TEXT NOT NULL, image TEXT NOT NULL,
  network TEXT NOT NULL DEFAULT '', ip TEXT NOT NULL DEFAULT '', cpus INTEGER NOT NULL DEFAULT 0, memory_mb INTEGER NOT NULL DEFAULT 0,
  disk_gb INTEGER NOT NULL DEFAULT 0, net_admin INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE note_environments (note_id TEXT, env_id TEXT, position INTEGER);
INSERT INTO environments (id, name, kind, image, created_at) VALUES ('e1', 'geral', 'container', 'img', 'x');
INSERT INTO notes VALUES ('n1', 'Um', '[{"id":"b","type":"markdown","content":"oi"}]', '1', '1');
INSERT INTO notes VALUES ('n2', 'Dois', '[]', '2', '2');
INSERT INTO note_environments VALUES ('n1', 'e1', 0);`)
	if err != nil {
		t.Fatal(err)
	}
	db.Close()

	st, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	e, err := st.GetEnv("e1")
	if err != nil || e.Workspace != "" || e.IsDefault {
		t.Fatalf("colunas novas: %+v %v", e, err)
	}
	notes, err := st.LegacyNotes()
	if err != nil || len(notes) != 2 {
		t.Fatalf("LegacyNotes: %v %v", notes, err)
	}
	if notes[0].Title != "Um" || len(notes[0].EnvIDs) != 1 || notes[0].EnvIDs[0] != "e1" || len(notes[1].EnvIDs) != 0 {
		t.Fatalf("conteúdo: %+v", notes)
	}
	if err := st.ArchiveLegacyNotes(); err != nil {
		t.Fatal(err)
	}
	if notes, _ := st.LegacyNotes(); len(notes) != 0 {
		t.Fatal("depois de arquivar não deveria haver notas antigas")
	}
	if !st.hasTable("legacy_notes") {
		t.Fatal("backup legacy_notes deveria existir")
	}
}
