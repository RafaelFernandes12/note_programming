package runner

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"sync"

	"notes_lab/internal/env"
)

// kernelPy é um "kernel" Python mínimo, no espírito do ipykernel: um processo
// que fica vivo e executa cada bloco no mesmo namespace, então variáveis,
// imports e funções de um bloco valem nos próximos. Mostra o valor da última
// expressão, como o Jupyter.
//
// Protocolo (stdout): quadros "\x1e" + JSON + "\n". Texto fora de quadros (ex.:
// saída de subprocessos escrevendo direto no fd 1) é tratado como stdout cru.
// Entrada (stdin): uma linha JSON {"code": "..."} por execução.
const kernelPy = `import sys, os, io, json, ast, traceback
_chan = sys.stdin
_out = sys.stdout
sys.stdin = io.StringIO("")

def _send(o):
    _out.write("\x1e" + json.dumps(o) + "\n")
    _out.flush()

class _W(io.TextIOBase):
    def __init__(self, name):
        self._name = name
    def writable(self):
        return True
    def isatty(self):
        return False
    def write(self, t):
        if t:
            _send({"t": "o", "s": self._name, "d": t})
        return len(t)

sys.stdout = _W("stdout")
sys.stderr = _W("stderr")
_g = {"__name__": "__main__", "__builtins__": __builtins__}
_send({"t": "ready", "pid": os.getpid()})

while True:
    try:
        _line = _chan.readline()
    except KeyboardInterrupt:
        continue
    if not _line:
        break
    try:
        _req = json.loads(_line)
    except Exception:
        continue
    if _req.get("marker"):
        try:
            os.makedirs(os.path.dirname(_req["marker"]), exist_ok=True)
            open(_req["marker"], "w").close()
        except Exception:
            pass
    _ok = True
    try:
        _tree = ast.parse(_req["code"], "<bloco>", "exec")
        _last = None
        if _tree.body and isinstance(_tree.body[-1], ast.Expr):
            _last = ast.Expression(_tree.body.pop().value)
        exec(compile(_tree, "<bloco>", "exec"), _g)
        if _last is not None:
            _v = eval(compile(_last, "<bloco>", "eval"), _g)
            if _v is not None:
                _g["_"] = _v
                print(repr(_v))
    except SystemExit:
        pass
    except BaseException:
        _ok = False
        _t, _e, _tb = sys.exc_info()
        traceback.print_exception(_t, _e, _tb.tb_next)
    try:
        _send({"t": "done", "ok": _ok})
    except KeyboardInterrupt:
        _send({"t": "done", "ok": False})
`

func kernelScript(cwd, workdir string) string {
	return `d=/tmp/.notes-lab
mkdir -p "$d" && cat > "$d/kernel.$$.py" <<'NOTES_LAB_EOF' && mv "$d/kernel.$$.py" "$d/kernel.py"
` + kernelPy + `NOTES_LAB_EOF
` + env.RunEnv + `cd ` + env.ShellQuote(cwd) + ` 2>/dev/null || cd ` + env.ShellQuote(workdir) + ` 2>/dev/null || cd
command -v python3 >/dev/null 2>&1 || { echo "python3 não está instalado neste ambiente" >&2; exit 127; }
exec python3 -u "$d/kernel.py"
`
}

type kernelFrame struct {
	T      string `json:"t"`
	PID    int    `json:"pid"`
	Stream string `json:"s"`
	Data   string `json:"d"`
	OK     bool   `json:"ok"`
}

// pyKernel é um kernel vivo, ligado a uma nota (no ambiente dela).
type pyKernel struct {
	envID  string
	target env.Target
	proc   env.Proc
	pid    int

	exec sync.Mutex // uma execução por vez (as outras esperam, como no Jupyter)

	mu   sync.Mutex
	cur  *sink
	done chan bool // recebe ok=true/false ao fim da execução atual
	dead chan struct{}
	err  error
}

func startKernel(t env.Target, envID, cwd string) (*pyKernel, error) {
	proc, err := t.Start(kernelScript(cwd, t.Workdir()))
	if err != nil {
		return nil, err
	}
	k := &pyKernel{envID: envID, target: t, proc: proc, dead: make(chan struct{})}
	ready := make(chan error, 1)
	var stderrBuf bytes.Buffer
	var stderrMu sync.Mutex

	go func() { // stderr cru (tracebacks de subprocessos, erros antes do ready)
		buf := make([]byte, 8192)
		for {
			n, err := proc.Stderr().Read(buf)
			if n > 0 {
				k.mu.Lock()
				cur := k.cur
				k.mu.Unlock()
				if cur != nil {
					cur.write("stderr", string(buf[:n]))
				} else {
					stderrMu.Lock()
					stderrBuf.Write(buf[:n])
					stderrMu.Unlock()
				}
			}
			if err != nil {
				return
			}
		}
	}()

	go func() { // stdout: quadros do protocolo + texto cru
		readyOnce := sync.Once{}
		signalReady := func(err error) { readyOnce.Do(func() { ready <- err }) }
		var buf []byte
		chunk := make([]byte, 32*1024)
		for {
			n, rerr := proc.Stdout().Read(chunk)
			buf = append(buf, chunk[:n]...)
			for len(buf) > 0 {
				i := bytes.IndexByte(buf, 0x1e)
				if i < 0 {
					k.raw(string(buf))
					buf = buf[:0]
					break
				}
				if i > 0 {
					k.raw(string(buf[:i]))
					buf = buf[i:]
				}
				nl := bytes.IndexByte(buf, '\n')
				if nl < 0 {
					break // quadro incompleto: espera mais bytes
				}
				var f kernelFrame
				if err := json.Unmarshal(buf[1:nl], &f); err == nil {
					switch f.T {
					case "ready":
						k.pid = f.PID
						signalReady(nil)
					case "o":
						k.mu.Lock()
						if k.cur != nil {
							k.cur.write(f.Stream, f.Data)
						}
						k.mu.Unlock()
					case "done":
						k.mu.Lock()
						if k.done != nil {
							k.done <- f.OK
							k.done = nil
						}
						k.mu.Unlock()
					}
				}
				buf = buf[nl+1:]
			}
			if rerr != nil {
				break
			}
		}
		code, _ := proc.Wait()
		stderrMu.Lock()
		msg := strings.TrimSpace(stderrBuf.String())
		stderrMu.Unlock()
		if msg == "" {
			msg = fmt.Sprintf("o kernel Python terminou (código %d)", code)
		}
		k.mu.Lock()
		k.err = errors.New(msg)
		k.mu.Unlock()
		signalReady(k.err)
		close(k.dead)
	}()

	if err := <-ready; err != nil {
		return nil, err
	}
	return k, nil
}

func (k *pyKernel) raw(s string) {
	if s == "" {
		return
	}
	k.mu.Lock()
	defer k.mu.Unlock()
	if k.cur != nil {
		k.cur.write("stdout", s)
	}
}

func (k *pyKernel) alive() bool {
	select {
	case <-k.dead:
		return false
	default:
		return true
	}
}

// execute roda o código e espera terminar. Devolve false se houve exceção.
func (k *pyKernel) execute(code, marker string, out *sink) (bool, error) {
	k.exec.Lock()
	defer k.exec.Unlock()
	if !k.alive() {
		return false, k.err
	}
	done := make(chan bool, 1)
	k.mu.Lock()
	k.cur, k.done = out, done
	k.mu.Unlock()
	defer func() {
		k.mu.Lock()
		k.cur, k.done = nil, nil
		k.mu.Unlock()
	}()
	req, _ := json.Marshal(map[string]string{"code": code, "marker": marker})
	if _, err := k.proc.Stdin().Write(append(req, '\n')); err != nil {
		return false, err
	}
	select {
	case ok := <-done:
		return ok, nil
	case <-k.dead:
		return false, k.err
	}
}

// interrupt manda SIGINT ao processo Python (KeyboardInterrupt no bloco atual).
func (k *pyKernel) interrupt() {
	if k.pid <= 0 {
		return
	}
	if p, err := k.target.Start(fmt.Sprintf("kill -INT %d", k.pid)); err == nil {
		_ = p.Stdin().Close()
		_, _ = io.Copy(io.Discard, p.Stdout())
		_, _ = p.Wait()
	}
}

func (k *pyKernel) shutdown() {
	_ = k.proc.Stdin().Close() // EOF no stdin encerra o loop do kernel
	_ = k.proc.Close()
}
