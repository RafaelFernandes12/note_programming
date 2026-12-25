import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { ChevronDown, ChevronUp, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { errorMessage, terminalApi } from "../lib/api";
import { HOST_PREFIX, useData } from "../lib/data";
import { useEvent } from "../lib/events";
import { EnvIcon, StatusDot } from "./ui";

export default function TerminalPanel() {
  const { terminals, activeTerminal, terminalOpen, setActiveTerminal, setTerminalOpen, closeTerminal, envById } = useData();
  const [height, setHeight] = useState(320);

  if (terminals.length === 0) return null;

  const startDrag = (e: React.MouseEvent) => {
    const startY = e.clientY;
    const startH = height;
    const move = (ev: MouseEvent) => setHeight(Math.min(window.innerHeight - 150, Math.max(140, startH + startY - ev.clientY)));
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  return (
    <div className="flex shrink-0 flex-col border-t border-zinc-800 bg-[#0c0c0e]" style={{ height: terminalOpen ? height : 34 }}>
      {terminalOpen && <div onMouseDown={startDrag} className="h-1 shrink-0 cursor-row-resize hover:bg-violet-500/40" />}
      <div className="flex h-8 shrink-0 items-center gap-1 overflow-x-auto px-2">
        {terminals.map((t) => {
          const env = envById.get(t.envId);
          const active = t.key === activeTerminal;
          return (
            <div
              key={t.key}
              onClick={() => {
                setActiveTerminal(t.key);
                setTerminalOpen(true);
              }}
              className={`flex h-6 cursor-pointer items-center gap-1.5 rounded px-2 text-xs ${active ? "bg-zinc-800 text-zinc-100" : "text-zinc-500 hover:text-zinc-300"}`}
            >
              {env && <StatusDot status={env.status} className="size-1.5" />}
              {env && <EnvIcon kind={env.kind} className="size-3" />}
              {t.envId.startsWith(HOST_PREFIX) ? (
                <>
                  <Sparkles className="size-3 text-violet-300" /> Claude Code
                </>
              ) : (
                (env?.name ?? "ambiente removido")
              )}
              {t.cwd && <span className="max-w-40 truncate text-zinc-600">:{t.cwd.replace(/^\/workspace\/notes/, "~notas")}</span>}
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  closeTerminal(t.key);
                }}
                className="ml-1 rounded text-zinc-600 hover:text-red-400"
              >
                <X className="size-3" />
              </button>
            </div>
          );
        })}
        <button onClick={() => setTerminalOpen(!terminalOpen)} className="ml-auto rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200">
          {terminalOpen ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
        </button>
      </div>
      <div className="relative min-h-0 flex-1">
        {terminals.map((t) => (
          <TerminalView key={t.key} envId={t.envId} cwd={t.cwd} visible={terminalOpen && t.key === activeTerminal} />
        ))}
      </div>
    </div>
  );
}

function decodeBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function TerminalView({ envId, cwd, visible }: { envId: string; cwd: string; visible: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const fit = useRef<FitAddon | null>(null);
  const session = useRef<string | null>(null);
  // saída que chega antes de Open() devolver o id da sessão (prompt, boot da VM)
  const pending = useRef(new Map<string, Uint8Array[]>());
  const ended = useRef(false);

  useEffect(() => {
    const t = new Terminal({
      fontFamily: '"JetBrains Mono", "Fira Code", ui-monospace, monospace',
      fontSize: 13,
      cursorBlink: true,
      theme: { background: "#0c0c0e", foreground: "#e4e4e7", cursor: "#a78bfa", selectionBackground: "#8b5cf655" },
      allowProposedApi: true,
    });
    const f = new FitAddon();
    t.loadAddon(f);
    t.open(host.current!);
    term.current = t;
    fit.current = f;
    try {
      f.fit();
    } catch {
      /* painel ainda sem tamanho */
    }
    const hostProgram = envId.startsWith(HOST_PREFIX) ? envId.slice(HOST_PREFIX.length) : "";
    t.write(hostProgram ? "\x1b[2mAbrindo o Claude Code no cofre…\x1b[0m\r\n" : "\x1b[2mConectando ao ambiente (ele é ligado se estiver desligado)…\x1b[0m\r\n");

    let disposed = false;
    (hostProgram ? terminalApi.openHost(hostProgram, t.cols, t.rows) : terminalApi.open(envId, t.cols, t.rows, cwd))
      .then((id) => {
        if (disposed) {
          terminalApi.close(id);
          return;
        }
        session.current = id;
        t.reset();
        for (const chunk of pending.current.get(id) ?? []) t.write(chunk);
        pending.current.clear();
        terminalApi.resize(id, t.cols, t.rows);
      })
      .catch((e) => {
        ended.current = true;
        pending.current.clear();
        t.write(`\r\n\x1b[31m${errorMessage(e)}\x1b[0m\r\n`);
      });

    const onData = t.onData((d) => session.current && terminalApi.write(session.current, d));
    const onResize = t.onResize(({ cols, rows }) => session.current && terminalApi.resize(session.current, cols, rows));
    const ro = new ResizeObserver(() => {
      try {
        if (host.current?.offsetParent) f.fit();
      } catch {
        /* ignora */
      }
    });
    ro.observe(host.current!);

    return () => {
      disposed = true;
      ro.disconnect();
      onData.dispose();
      onResize.dispose();
      if (session.current) terminalApi.close(session.current);
      t.dispose();
    };
  }, [envId, cwd]);

  useEffect(() => {
    if (visible) {
      setTimeout(() => {
        try {
          fit.current?.fit();
        } catch {
          /* ignora */
        }
        term.current?.focus();
      }, 0);
    }
  }, [visible]);

  useEvent<{ id: string; data: string }>("term:data", (ev) => {
    if (ev.id === session.current) term.current?.write(decodeBase64(ev.data));
    else if (session.current === null && !ended.current) {
      const list = pending.current.get(ev.id) ?? [];
      list.push(decodeBase64(ev.data));
      pending.current.set(ev.id, list);
    }
  });
  useEvent<{ id: string }>("term:exit", (ev) => {
    if (ev.id === session.current) {
      term.current?.write("\r\n\x1b[2m[sessão encerrada]\x1b[0m\r\n");
      session.current = null;
      ended.current = true;
    }
  });

  return <div ref={host} className="absolute inset-0" style={{ visibility: visible ? "visible" : "hidden" }} />;
}
