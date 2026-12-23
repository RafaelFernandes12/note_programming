package env

import (
	"sync"
	"time"

	"notes_lab/internal/store"
)

// Liga/desliga automático: o ambiente de uma nota liga quando ela é aberta e
// desliga um pouco depois que nenhuma nota aberta (nem terminal, tela da VM ou
// execução em andamento) o usa. Ambientes ligados pela tela de ambientes ficam
// "fixados" e só desligam pelo botão.
var (
	graceContainer = 20 * time.Second
	graceVM        = 90 * time.Second // VM demora para ligar: tolera idas e vindas
	claimTimeout   = 60 * time.Second // o frontend avisa a cada ~20s; sem aviso, vale como "ninguém usa"
	powerEvery     = 5 * time.Second
)

// SetPowerTiming muda os tempos do liga/desliga automático (testes).
func SetPowerTiming(container, vm, tick time.Duration) {
	graceContainer, graceVM, powerEvery = container, vm, tick
}

type powerState struct {
	mu      sync.Mutex
	inUse   map[string]bool
	lastUse map[string]time.Time
	pinned  map[string]bool
	// held: desligados pelo usuário com o botão Desligar. Não religam sozinhos
	// por estarem em uso numa nota; voltam ao rodar um bloco, abrir um terminal
	// ou clicar em Ligar.
	held    map[string]bool
	claimAt time.Time
	running bool
	// Busy diz se o ambiente tem algo em andamento que o app conhece
	// (execução de bloco, terminal aberto). Definido pelo app.
	busy func(id string) bool
}

func (p *powerState) init() {
	p.inUse = map[string]bool{}
	p.lastUse = map[string]time.Time{}
	p.pinned = map[string]bool{}
	p.held = map[string]bool{}
}

// hold marca (ou desmarca) o ambiente como desligado pelo usuário.
func (p *powerState) hold(id string, on bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if on {
		p.held[id] = true
	} else {
		delete(p.held, id)
	}
}

// claim registra os ambientes em uso agora e devolve os que podem ser ligados
// por isso (os desligados pelo usuário ficam de fora).
func (p *powerState) claim(ids []string, now time.Time) []string {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.inUse = map[string]bool{}
	var out []string
	for _, id := range ids {
		p.inUse[id] = true
		p.lastUse[id] = now
		if !p.held[id] {
			out = append(out, id)
		}
	}
	p.claimAt = now
	return out
}

// HeldOff diz se o ambiente foi desligado pelo usuário e não deve religar sozinho.
func (m *Manager) HeldOff(id string) bool {
	m.power.mu.Lock()
	defer m.power.mu.Unlock()
	return m.power.held[id]
}

func (p *powerState) pin(id string, on bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if on {
		p.pinned[id] = true
	} else {
		delete(p.pinned, id)
	}
	p.lastUse[id] = time.Now()
}

// SetBusyCheck registra quem sabe se o ambiente está ocupado (runner, terminais).
func (m *Manager) SetBusyCheck(f func(id string) bool) {
	m.power.mu.Lock()
	m.power.busy = f
	m.power.mu.Unlock()
}

// KeepOn diz se o ambiente foi fixado (ligado pela tela de ambientes).
func (m *Manager) KeepOn(id string) bool {
	m.power.mu.Lock()
	defer m.power.mu.Unlock()
	return m.power.pinned[id]
}

// SetInUse recebe do frontend os ambientes usados agora (nota aberta, nota ao
// lado, terminal, tela da VM) e liga os que estiverem desligados, menos os que
// o usuário desligou pelo botão.
func (m *Manager) SetInUse(ids []string) {
	for _, id := range m.power.claim(ids, time.Now()) {
		e, err := m.store.GetEnv(id)
		if err != nil {
			continue
		}
		m.mu.Lock()
		busy := m.busy[id].status != "" || m.installing[id] // só erro antigo não conta como ocupado
		m.mu.Unlock()
		if busy {
			continue
		}
		if m.isOn(e, nil) && !(e.Kind == store.KindContainer && m.Docker.Outdated(e)) {
			continue
		}
		m.Log(id, "Ligando "+e.Name+" (aberto numa nota)…")
		m.start(id)
	}
}

// isOn: o ambiente está ligado (ou ligando).
func (m *Manager) isOn(e *store.Environment, docker map[string]string) bool {
	if e.Kind == store.KindContainer {
		if docker == nil {
			docker = m.Docker.Statuses()
		}
		return docker[e.ID] == "running"
	}
	if e.Kind == store.KindVBox {
		return vboxRunning(m.VBox.state(e))
	}
	return m.VMs.Status(e) != StatusStopped
}

// StartAutoPower começa a vigiar os ambientes (chamado quando a janela abre).
func (m *Manager) StartAutoPower() {
	m.power.mu.Lock()
	if m.power.running {
		m.power.mu.Unlock()
		return
	}
	m.power.running = true
	m.power.mu.Unlock()
	go func() {
		t := time.NewTicker(powerEvery)
		defer t.Stop()
		n := 0
		for range t.C {
			m.powerTick()
			if n++; n%12 == 1 { // ~1 min
				m.VBox.CleanupPending(m.vboxInUse)
			}
		}
	}()
}

func (m *Manager) powerTick() {
	envs, err := m.store.ListEnvs()
	if err != nil {
		return
	}
	docker := m.Docker.Statuses()
	now := time.Now()
	for i := range envs {
		e := &envs[i]
		if !m.isOn(e, docker) {
			continue
		}
		m.mu.Lock()
		opBusy := m.busy[e.ID].status != "" || m.installing[e.ID]
		m.mu.Unlock()
		m.power.mu.Lock()
		claimed := m.power.inUse[e.ID] && now.Sub(m.power.claimAt) < claimTimeout
		busy := m.power.busy != nil && m.power.busy(e.ID)
		if m.power.pinned[e.ID] || claimed || busy || opBusy {
			m.power.lastUse[e.ID] = now
			m.power.mu.Unlock()
			continue
		}
		last, ok := m.power.lastUse[e.ID]
		if !ok {
			m.power.lastUse[e.ID] = now // já estava ligado quando o app abriu: conta a partir de agora
			m.power.mu.Unlock()
			continue
		}
		grace := graceContainer
		if e.Kind != store.KindContainer {
			grace = graceVM
		}
		idle := now.Sub(last) > grace
		if idle {
			m.power.lastUse[e.ID] = now
		}
		m.power.mu.Unlock()
		if idle {
			m.Log(e.ID, "Desligando "+e.Name+": nenhuma nota aberta usa este ambiente.")
			m.suspend(e.ID)
		}
	}
}

// vboxInUse diz se a VM do VirtualBox é ambiente de algum ambiente atual.
func (m *Manager) vboxInUse(uuid string) bool {
	envs, _ := m.store.ListEnvs()
	for _, e := range envs {
		if e.Kind == store.KindVBox && e.Image == uuid {
			return true
		}
	}
	return false
}

// StopAutoStarted desliga, ao fechar o app, os ambientes que não foram fixados:
// containers esperando (rápido), VMs só com o pedido de desligamento (ACPI).
func (m *Manager) StopAutoStarted() {
	envs, err := m.store.ListEnvs()
	if err != nil {
		return
	}
	docker := m.Docker.Statuses()
	var wg sync.WaitGroup
	for i := range envs {
		e := envs[i]
		if !m.isOn(&e, docker) || m.KeepOn(e.ID) {
			continue
		}
		if e.Kind == store.KindVM {
			_ = qmp(m.VMs.file(&e, "qmp.sock"), "system_powerdown")
			continue
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			if e.Kind == store.KindVBox {
				_ = m.VBox.Suspend(&e)
				return
			}
			_ = m.Docker.Stop(&e)
		}()
	}
	done := make(chan struct{})
	go func() { wg.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(15 * time.Second):
	}
}
