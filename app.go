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
}

func (a *App) shutdown(ctx context.Context) {
	fmt.Printf("estava aqui")
	if a.jupyter != nil {
		a.jupyter.Stop()
	}
	if a.db != nil {
		a.db.Close()
	}
}
