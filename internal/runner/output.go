package runner

import (
	"io"
	"sync"
	"time"
	"unicode/utf8"

	"notes_lab/internal/bus"
	"notes_lab/internal/vault"
)

const maxStoredOutput = 256 * 1024 // bytes de saída guardados por bloco

// sink junta a saída de uma execução: guarda o resultado (com limite de tamanho)
// e envia pedaços ao frontend em lotes, para não inundar a ponte de eventos.
type sink struct {
	bus     *bus.Bus
	runID   string
	blockID string
	noteID  string

	mu        sync.Mutex
	chunks    []vault.OutputChunk
	pending   []vault.OutputChunk
	size      int
	truncated bool
	stop      chan struct{}
	stopped   chan struct{}
}

func newSink(b *bus.Bus, runID, noteID, blockID string) *sink {
	s := &sink{bus: b, runID: runID, noteID: noteID, blockID: blockID, stop: make(chan struct{}), stopped: make(chan struct{})}
	go func() {
		t := time.NewTicker(60 * time.Millisecond)
		defer t.Stop()
		defer close(s.stopped)
		for {
			select {
			case <-t.C:
				s.flush()
			case <-s.stop:
				s.flush()
				return
			}
		}
	}()
	return s
}

func appendChunk(list []vault.OutputChunk, stream, text string) []vault.OutputChunk {
	if n := len(list); n > 0 && list[n-1].Stream == stream {
		list[n-1].Text += text
		return list
	}
	return append(list, vault.OutputChunk{Stream: stream, Text: text})
}

func (s *sink) write(stream, text string) {
	if text == "" {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.pending = appendChunk(s.pending, stream, text)
	if s.truncated {
		return
	}
	if s.size+len(text) > maxStoredOutput {
		s.truncated = true
		s.chunks = appendChunk(s.chunks, "info", "\n[saída truncada: só os primeiros 256 KB ficam salvos na nota]\n")
		return
	}
	s.size += len(text)
	s.chunks = appendChunk(s.chunks, stream, text)
}

func (s *sink) flush() {
	s.mu.Lock()
	p := s.pending
	s.pending = nil
	s.mu.Unlock()
	if len(p) > 0 {
		s.bus.Emit("run:chunk", map[string]any{"runId": s.runID, "blockId": s.blockID, "noteId": s.noteID, "chunks": p})
	}
}

func (s *sink) close() []vault.OutputChunk {
	close(s.stop)
	<-s.stopped
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.chunks == nil {
		return []vault.OutputChunk{}
	}
	return s.chunks
}

// streamWriter adapta o sink a io.Writer, segurando bytes de um caractere UTF-8
// que chegou pela metade até o resto aparecer.
type streamWriter struct {
	s      *sink
	stream string
	rest   []byte
}

func (w *streamWriter) Write(p []byte) (int, error) {
	buf := append(w.rest, p...)
	cut := len(buf)
	// recua até no máximo 3 bytes procurando um início de caractere incompleto
	for i := len(buf) - 1; i >= 0 && i >= len(buf)-3; i-- {
		if utf8.RuneStart(buf[i]) {
			if !utf8.FullRune(buf[i:]) {
				cut = i
			}
			break
		}
	}
	w.s.write(w.stream, string(buf[:cut]))
	w.rest = append([]byte{}, buf[cut:]...)
	return len(p), nil
}

func (w *streamWriter) Flush() {
	if len(w.rest) > 0 {
		w.s.write(w.stream, string(w.rest))
		w.rest = nil
	}
}

func copyStream(wg *sync.WaitGroup, r io.Reader, w *streamWriter) {
	defer wg.Done()
	_, _ = io.Copy(w, r)
	w.Flush()
}
