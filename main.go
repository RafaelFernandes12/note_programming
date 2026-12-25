package main

import (
	"embed"
	"log"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	app, err := NewApp()
	if err != nil {
		log.Fatal("Erro ao iniciar: ", err)
	}
	log.Printf("dados em %s", app.Paths.Root)

	err = wails.Run(&options.App{
		Title:     "Notes Lab",
		Width:     1400,
		Height:    900,
		MinWidth:  900,
		MinHeight: 600,
		// sem a barra de título do sistema: a barra das abas faz esse papel (arrastar,
		// duplo clique para maximizar, botões de janela), como no Obsidian
		Frameless: true,
		AssetServer: &assetserver.Options{
			Assets: assets,
		},
		BackgroundColour: &options.RGBA{R: 24, G: 24, B: 27, A: 1},
		// arquivos soltos na janela chegam com o caminho no disco (imagens nas notas);
		// o drag and drop do HTML continua valendo (árvore, abas)
		DragAndDrop: &options.DragAndDrop{EnableFileDrop: true},
		OnStartup:   app.startup,
		OnShutdown:  app.shutdown,
		Bind: []interface{}{
			app.Notes,
			app.Envs,
			app.Runner,
			app.Terminal,
			app.Files,
			app.Lab,
			app.Claude,
			app.Sync,
			app.Dictation,
			app.Cards,
		},
	})
	if err != nil {
		log.Fatal("Erro: ", err)
	}
}
