package env

import (
	"reflect"
	"testing"
	"time"
)

// Desligar pelo botão vale mais que "a nota está aberta": o ambiente só volta a
// ligar ao rodar um bloco, abrir um terminal ou clicar em Ligar.
func TestHeldOffNotRestartedByInUse(t *testing.T) {
	var p powerState
	p.init()
	now := time.Now()

	if got := p.claim([]string{"a", "b"}, now); !reflect.DeepEqual(got, []string{"a", "b"}) {
		t.Fatalf("sem desligar: %v", got)
	}

	p.hold("a", true) // Desligar
	if got := p.claim([]string{"a", "b"}, now); !reflect.DeepEqual(got, []string{"b"}) {
		t.Fatalf("depois de Desligar, a não pode religar: %v", got)
	}
	// continua contando como em uso (não some da lista de uso, só não liga)
	if !p.inUse["a"] {
		t.Fatal("a nota aberta continua usando o ambiente")
	}

	p.hold("a", false) // Ligar, rodar bloco ou terminal
	if got := p.claim([]string{"a"}, now); !reflect.DeepEqual(got, []string{"a"}) {
		t.Fatalf("depois de Ligar: %v", got)
	}
}

func TestManagerStopStartHold(t *testing.T) {
	m := &Manager{}
	m.power.init()
	m.power.hold("x", true)
	if !m.HeldOff("x") {
		t.Fatal("HeldOff deveria ser true")
	}
	m.power.hold("x", false)
	if m.HeldOff("x") {
		t.Fatal("HeldOff deveria ser false")
	}
}

// SetInUse não tenta ligar um ambiente desligado pelo usuário (sem store, tentar
// ligar entraria em pânico).
func TestSetInUseSkipsHeld(t *testing.T) {
	m := &Manager{}
	m.power.init()
	m.power.hold("a", true)
	m.SetInUse([]string{"a"})
	if !m.power.inUse["a"] {
		t.Fatal("o uso é registrado mesmo sem ligar")
	}
}
