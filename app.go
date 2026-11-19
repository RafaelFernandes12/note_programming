package main

import (
	"context"
	"database/sql"
	"fmt"

	"notes_program/internal/jupyter"

	_ "github.com/mattn/go-sqlite3"
)

type App struct {
	ctx     context.Context
	db      *sql.DB
	jupyter *jupyter.Server
}

func NewApp() *App {
	return &App{}
}

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
	// srv, err := jupyter.Start()
	// if err != nil {
	// 	fmt.Printf("Erro ao inicial o jupyter")
	// }
	// a.jupyter = srv
	Routes()
}

func (a *App) shutdown(ctx context.Context) {
	// if a.jupyter != nil {
	// 	a.jupyter.Stop()
	// }
	if a.db != nil {
		a.db.Close()
	}
}

func (a *App) Greet(name string) string {
	return fmt.Sprintf("Hello %s, It's show time!", name)
}

func (a *App) Greet2(name string) string {
	return fmt.Sprintf("Hello %s, é 2 hora do rafael", name)
}
