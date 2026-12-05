// Package store persiste os ambientes em SQLite. As notas ficam em arquivos
// dentro do workspace de cada ambiente (veja o pacote vault).
package store

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	_ "github.com/mattn/go-sqlite3"
)

var ErrNotFound = errors.New("não encontrado")

const schema = `
CREATE TABLE IF NOT EXISTS environments (
	id         TEXT PRIMARY KEY,
	name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
	kind       TEXT NOT NULL,
	image      TEXT NOT NULL,
	network    TEXT NOT NULL DEFAULT '',
	ip         TEXT NOT NULL DEFAULT '',
	cpus       INTEGER NOT NULL DEFAULT 0,
	memory_mb  INTEGER NOT NULL DEFAULT 0,
	disk_gb    INTEGER NOT NULL DEFAULT 0,
	net_admin  INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL
);
`

// colunas acrescentadas depois da primeira versão
var envColumns = []struct{ name, def string }{
	{"workspace", "TEXT NOT NULL DEFAULT ''"},
	{"is_default", "INTEGER NOT NULL DEFAULT 0"},
	{"ssh_user", "TEXT NOT NULL DEFAULT ''"},
	{"ssh_port", "INTEGER NOT NULL DEFAULT 0"},
}

type Store struct {
	db *sql.DB
}

func Open(path string) (*Store, error) {
	db, err := sql.Open("sqlite3", "file:"+path+"?_foreign_keys=on&_journal_mode=WAL&_busy_timeout=5000")
	if err != nil {
		return nil, err
	}
	s := &Store{db: db}
	if err := s.migrate(); err != nil {
		db.Close()
		return nil, fmt.Errorf("migração: %w", err)
	}
	return s, nil
}

func (s *Store) migrate() error {
	if _, err := s.db.Exec(schema); err != nil {
		return err
	}
	have := map[string]bool{}
	rows, err := s.db.Query(`SELECT name FROM pragma_table_info('environments')`)
	if err != nil {
		return err
	}
	for rows.Next() {
		var n string
		if err := rows.Scan(&n); err != nil {
			rows.Close()
			return err
		}
		have[n] = true
	}
	rows.Close()
	for _, c := range envColumns {
		if !have[c.name] {
			if _, err := s.db.Exec(`ALTER TABLE environments ADD COLUMN ` + c.name + ` ` + c.def); err != nil {
				return err
			}
		}
	}
	return nil
}

func (s *Store) Close() error { return s.db.Close() }

func now() string { return time.Now().UTC().Format(time.RFC3339) }

// ---------------------------------------------------------------- ambientes

const envCols = `id, name, kind, image, network, ip, cpus, memory_mb, disk_gb, net_admin, workspace, is_default, created_at, ssh_user, ssh_port`

func scanEnv(sc interface{ Scan(...any) error }) (*Environment, error) {
	var e Environment
	if err := sc.Scan(&e.ID, &e.Name, &e.Kind, &e.Image, &e.Network, &e.IP, &e.CPUs, &e.MemoryMB, &e.DiskGB, &e.NetAdmin,
		&e.Workspace, &e.IsDefault, &e.CreatedAt, &e.SSHUser, &e.SSHPort); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return &e, nil
}

// ListEnvs devolve os ambientes com o padrão (main) primeiro.
func (s *Store) ListEnvs() ([]Environment, error) {
	rows, err := s.db.Query(`SELECT ` + envCols + ` FROM environments ORDER BY is_default DESC, name COLLATE NOCASE`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Environment{}
	for rows.Next() {
		e, err := scanEnv(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *e)
	}
	return out, rows.Err()
}

func (s *Store) GetEnv(id string) (*Environment, error) {
	return scanEnv(s.db.QueryRow(`SELECT `+envCols+` FROM environments WHERE id = ?`, id))
}

func (s *Store) GetEnvByName(name string) (*Environment, error) {
	return scanEnv(s.db.QueryRow(`SELECT `+envCols+` FROM environments WHERE name = ?`, strings.TrimSpace(name)))
}

func (s *Store) DefaultEnv() (*Environment, error) {
	return scanEnv(s.db.QueryRow(`SELECT ` + envCols + ` FROM environments WHERE is_default = 1 LIMIT 1`))
}

func (s *Store) InsertEnv(e *Environment) error {
	if e.ID == "" {
		e.ID = uuid.NewString()
	}
	e.CreatedAt = now()
	_, err := s.db.Exec(`INSERT INTO environments (`+envCols+`) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		e.ID, e.Name, e.Kind, e.Image, e.Network, e.IP, e.CPUs, e.MemoryMB, e.DiskGB, e.NetAdmin, e.Workspace, e.IsDefault, e.CreatedAt,
		e.SSHUser, e.SSHPort)
	if err != nil && strings.Contains(err.Error(), "UNIQUE") {
		return fmt.Errorf("já existe um ambiente chamado %q", e.Name)
	}
	return err
}

// UpdateEnv grava nome, imagem e workspace (o resto não muda depois de criado).
func (s *Store) UpdateEnv(e *Environment) error {
	_, err := s.db.Exec(`UPDATE environments SET name = ?, image = ?, workspace = ?, ssh_user = ?, ssh_port = ? WHERE id = ?`,
		e.Name, e.Image, e.Workspace, e.SSHUser, e.SSHPort, e.ID)
	if err != nil && strings.Contains(err.Error(), "UNIQUE") {
		return fmt.Errorf("já existe um ambiente chamado %q", e.Name)
	}
	return err
}

func (s *Store) DeleteEnv(id string) error {
	_, err := s.db.Exec(`DELETE FROM environments WHERE id = ?`, id)
	return err
}

// ---------------------------------------------------------------- notas antigas

func (s *Store) hasTable(name string) bool {
	var n int
	_ = s.db.QueryRow(`SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = ?`, name).Scan(&n)
	return n > 0
}

// LegacyNotes lê as notas da versão que as guardava no banco (vazio se não houver).
func (s *Store) LegacyNotes() ([]LegacyNote, error) {
	if !s.hasTable("notes") {
		return nil, nil
	}
	envs := map[string][]string{}
	if s.hasTable("note_environments") {
		rows, err := s.db.Query(`SELECT note_id, env_id FROM note_environments ORDER BY position`)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var n, e string
			if err := rows.Scan(&n, &e); err != nil {
				rows.Close()
				return nil, err
			}
			envs[n] = append(envs[n], e)
		}
		rows.Close()
	}
	rows, err := s.db.Query(`SELECT id, title, blocks, updated_at FROM notes ORDER BY created_at`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []LegacyNote
	for rows.Next() {
		var n LegacyNote
		if err := rows.Scan(&n.ID, &n.Title, &n.Blocks, &n.UpdatedAt); err != nil {
			return nil, err
		}
		n.EnvIDs = envs[n.ID]
		out = append(out, n)
	}
	return out, rows.Err()
}

// ArchiveLegacyNotes renomeia as tabelas antigas (ficam como backup) depois da migração.
func (s *Store) ArchiveLegacyNotes() error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, t := range []string{"note_links", "note_environments", "notes"} {
		if s.hasTable(t) {
			if _, err := tx.Exec(`ALTER TABLE ` + t + ` RENAME TO legacy_` + t); err != nil {
				return err
			}
		}
	}
	return tx.Commit()
}
