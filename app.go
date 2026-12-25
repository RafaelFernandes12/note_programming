package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sort"
	"time"

	"notes_lab/internal/bus"
	"notes_lab/internal/cards"
	"notes_lab/internal/claude"
	"notes_lab/internal/config"
	"notes_lab/internal/dictation"
	"notes_lab/internal/env"
	"notes_lab/internal/files"
	"notes_lab/internal/gitsync"
	"notes_lab/internal/labsrv"
	"notes_lab/internal/notes"
	"notes_lab/internal/runner"
	"notes_lab/internal/store"
	"notes_lab/internal/terminal"
	"notes_lab/internal/vault"
)

// App monta os serviços e cuida do ciclo de vida da janela.
type App struct {
	Paths    config.Paths
	Bus      *bus.Bus
	Store    *store.Store
	Mgr      *env.Manager
	Vault    *vault.Vault
	Notes    *notes.Service
	Envs     *env.Service
	Runner   *runner.Service
	Terminal *terminal.Service
	Files    *files.Service
	Lab      *labsrv.Service
	Claude   *claude.Service
	// Ditado: fala para texto com Whisper e limpeza pelo Claude Haiku.
	Dictation *dictation.Service
	// Cards do Anki gerados pelo Claude a partir das notas.
	Cards *cards.Service
	Sync  *gitsync.Service
}

func NewApp() (*App, error) {
	if generatingBindings {
		tmp, err := os.MkdirTemp("", "notes-lab-bindings-")
		if err != nil {
			return nil, err
		}
		os.Setenv("NOTES_LAB_HOME", tmp)
		defer os.RemoveAll(tmp)
	}
	paths, err := config.Load()
	if err != nil {
		return nil, err
	}
	st, err := store.Open(paths.DB)
	if err != nil {
		return nil, err
	}
	vms, err := env.NewVMs(paths)
	if err != nil {
		st.Close()
		return nil, err
	}
	vbox, err := env.NewVBox(paths)
	if err != nil {
		st.Close()
		return nil, err
	}
	b := bus.New()
	mgr := env.NewManager(st, b, env.NewDocker(), vms, vbox, paths)
	mgr.NoAutoProvision = generatingBindings
	v, err := vault.New(b, vault.Options{
		Languages: runner.LanguageIDs(),
		Root:      paths.Vault,
		FixPerms:  mgr.FixPerms,
	})
	if err != nil {
		st.Close()
		return nil, fmt.Errorf("cofre de notas: %w", err)
	}
	mgr.SetHooks(env.Hooks{
		Added: func(e *store.Environment, workspace string) {
			v.SetEnv(e.ID, e.Name, e.IsDefault)
		},
		Removing: func(e *store.Environment) {
			v.ForgetEnv(e.ID)
		},
	})
	if err := mgr.Init(); err != nil {
		st.Close()
		return nil, err
	}
	if !generatingBindings {
		migrateWorkspaces(st, v, paths)
		backup := filepath.Join(paths.Root, "backups", "notas-antes-de-assets-"+time.Now().Format("20060102-150405"))
		if n, err := v.RenameAssetsDir(backup); err != nil {
			log.Printf("pasta attachments -> assets: %v (notas originais em %s)", err, backup)
		} else if n > 0 {
			log.Printf("%d anexo(s) movidos de attachments/ para assets/ (notas originais em %s)", n, backup)
		}
		if err := migrateLegacyNotes(st, v, mgr.DefaultID()); err != nil {
			log.Printf("migração das notas antigas: %v", err)
		}
	}
	lab, err := labsrv.Start(mgr)
	if err != nil {
		st.Close()
		return nil, fmt.Errorf("servidor local: %w", err)
	}
	run := runner.NewService(mgr, v, b)
	term := terminal.NewService(mgr, b)
	cl := claude.NewService(b, paths.Vault)
	gs := gitsync.NewService(b, paths.Vault, paths.Root)
	dict := dictation.NewService(b, paths.Root, cl.Bin)
	cds := cards.NewService(b, paths.Root, cl.Bin)
	terminal.ClaudeBin = cl.Bin
	mgr.SetBusyCheck(func(id string) bool { return run.BusyEnv(id) || term.BusyEnv(id) })
	return &App{
		Paths:     paths,
		Bus:       b,
		Store:     st,
		Mgr:       mgr,
		Vault:     v,
		Notes:     notes.NewService(v),
		Envs:      env.NewService(mgr),
		Runner:    run,
		Terminal:  term,
		Files:     files.NewService(mgr, b),
		Lab:       labsrv.NewService(lab),
		Claude:    cl,
		Dictation: dict,
		Cards:     cds,
		Sync:      gs,
	}, nil
}

// migrateWorkspaces leva para o cofre as notas da versão em que cada ambiente
// tinha a própria pasta (workspaces/<ambiente>/notes). Antes, copia tudo para
// <dados>/backups/notas-antes-do-cofre-<data>/<ambiente>.
func migrateWorkspaces(st *store.Store, v *vault.Vault, paths config.Paths) {
	envs, err := st.ListEnvs()
	if err != nil {
		log.Printf("migração para o cofre: %v", err)
		return
	}
	// o main primeiro: as notas dele ficam com o nome original em caso de conflito
	sort.SliceStable(envs, func(i, j int) bool { return envs[i].IsDefault && !envs[j].IsDefault })
	backup := filepath.Join(paths.Root, "backups", "notas-antes-do-cofre-"+time.Now().Format("20060102-150405"))
	for _, e := range envs {
		if e.Workspace == "" {
			continue
		}
		ws := filepath.Join(paths.Workspaces, e.Workspace)
		n, err := v.MigrateWorkspace(e.Name, e.IsDefault, filepath.Join(ws, vault.NotesDir), filepath.Join(ws, vault.MetaDir), filepath.Join(backup, e.Workspace))
		if err != nil {
			log.Printf("migração das notas de %s para o cofre: %v (backup em %s)", e.Name, err, backup)
			continue
		}
		if n > 0 {
			log.Printf("%d arquivo(s) de %s movidos para o cofre %s (backup em %s)", n, e.Name, paths.Vault, backup)
		}
	}
}

// migrateLegacyNotes grava como .md as notas da versão que as guardava no
// SQLite. Cada nota vai para o primeiro ambiente a que estava ligada (ou para
// o main). As tabelas antigas ficam como backup (legacy_*).
func migrateLegacyNotes(st *store.Store, v *vault.Vault, defaultEnv string) error {
	old, err := st.LegacyNotes()
	if err != nil || len(old) == 0 {
		return err
	}
	known := map[string]bool{}
	for _, n := range v.List() {
		known[n.ID] = true
	}
	ok := true
	for _, n := range old {
		if known[n.ID] {
			continue // já migrada numa execução anterior
		}
		var blocks []vault.Block
		if err := json.Unmarshal([]byte(n.Blocks), &blocks); err != nil {
			log.Printf("nota %q: blocos inválidos: %v", n.Title, err)
			ok = false
			continue
		}
		envID := defaultEnv
		for _, id := range n.EnvIDs {
			if _, err := st.GetEnv(id); err == nil {
				envID = id
				break
			}
		}
		if _, err := v.Import(envID, n.ID, n.Title, blocks); err != nil {
			log.Printf("nota %q: %v", n.Title, err)
			ok = false
			continue
		}
		log.Printf("nota %q migrada para arquivo .md", n.Title)
	}
	if !ok {
		return fmt.Errorf("algumas notas não foram migradas; as tabelas antigas foram mantidas")
	}
	return st.ArchiveLegacyNotes()
}

func (a *App) startup(ctx context.Context) {
	a.Bus.SetContext(ctx)
	a.Mgr.StartAutoPower()
	a.Sync.Start()
}

// shutdown fecha kernels e terminais e desliga os ambientes que não foram
// fixados na tela de ambientes (os fixados continuam ligados).
func (a *App) shutdown(ctx context.Context) {
	a.Runner.Shutdown()
	a.Terminal.Shutdown()
	a.Claude.Shutdown()
	a.Dictation.Shutdown()
	a.Sync.Shutdown() // último envio para o GitHub (se o sync automático estiver ligado)
	a.Mgr.StopAutoStarted()
	a.Vault.Close()
	a.Store.Close()
}
