package main

import (
	"embed"
	"fmt"
	"log"

	"notes_program/internal/db"
	"notes_program/internal/jupyter"
	"notes_program/internal/notes"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	app := NewApp()
	db, err := db.Open()
	if err != nil {
		log.Fatal("Error:", err.Error())
	}

	srv, err := jupyter.Start(8913)
	jsv := jupyter.NewService(srv)
	log.Printf("jupyter details %+v", srv)

	if err != nil {
		fmt.Printf("Erro ao inicial o jupyter")
	}
	defer db.Close()
	defer srv.Stop()

	// Create application with options
	err = wails.Run(&options.App{
		Title:  "notes_program",
		Width:  1024,
		Height: 768,
		AssetServer: &assetserver.Options{
			Assets: assets,
		},
		BackgroundColour: &options.RGBA{R: 27, G: 38, B: 54, A: 1},
		OnStartup:        app.startup,
		OnShutdown:       app.shutdown,
		Bind: []interface{}{
			app,
			notes.NewService(db, jsv),
			jupyter.NewService(srv),
		},
	})
	if err != nil {
		println("Error:", err.Error())
	}
}
