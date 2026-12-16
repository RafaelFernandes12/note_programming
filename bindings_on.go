//go:build bindings

package main

// O Wails compila e executa o app com a tag "bindings" para gerar os bindings
// do frontend (wails generate/build). Nesse modo o app não pode tocar nos
// dados reais: nada de criar o main, migrar notas ou ligar containers.
const generatingBindings = true
