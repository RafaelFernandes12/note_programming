// Package bus envia eventos do backend para o frontend (Wails runtime events).
package bus

import (
	"context"
	"sync"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// Bus guarda o contexto do Wails, que só existe depois do OnStartup.
// Eventos emitidos antes disso são descartados.
type Bus struct {
	mu  sync.RWMutex
	ctx context.Context
}

func New() *Bus { return &Bus{} }

func (b *Bus) SetContext(ctx context.Context) {
	b.mu.Lock()
	b.ctx = ctx
	b.mu.Unlock()
}

func (b *Bus) Emit(name string, data any) {
	b.mu.RLock()
	ctx := b.ctx
	b.mu.RUnlock()
	if ctx == nil {
		return
	}
	runtime.EventsEmit(ctx, name, data)
}

// Context devolve o contexto do Wails (nil antes do OnStartup).
func (b *Bus) Context() context.Context {
	b.mu.RLock()
	defer b.mu.RUnlock()
	return b.ctx
}
