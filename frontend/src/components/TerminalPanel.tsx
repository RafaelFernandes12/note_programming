import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { ChevronDown, ChevronUp, Plus, Sparkles, X } from "lucide-react";
import { useActiveNote } from "../lib/activeNote";
import { useEffect, useRef, useState } from "react";
import { errorMessage, terminalApi } from "../lib/api";
import { HOST_PREFIX, useData } from "../lib/data";
import { useEvent } from "../lib/events";
import { EnvIcon, StatusDot } from "./ui";

export default function TerminalPanel() {
  const { terminals, activeTerminal, terminalOpen, setActiveTerminal, setTerminalOpen, closeTerminal, envById, openTerminal, defaultEnv } = useData();
  const active = useActiveNote();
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
    <div className="relative flex shrink-0 flex-col border-t border-line bg-term" style={{ height: terminalOpen ? height : 35 }}>
      {terminalOpen && <div onMouseDown={startDrag} className="absolute inset-x-0 -top-0.5 z-10 h-1 cursor-row-resize hover:bg-accent/40" />}
      <div className="flex h-[34px] shrink-0 items-center gap-1 overflow-x-auto bg-chrome pr-1.5 pl-2" style={{ scrollbarWidth: "none" }}>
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
              className={`group flex h-[26px] shrink-0 cursor-pointer items-center gap-[7px] rounded pr-1 pl-2.5 text-[13px] ${active ? "bg-hover text-text" : "text-faint hover:text-text"}`}
            >
              {env && <StatusDot status={env.status} />}
              {t.envId.startsWith(HOST_PREFIX) ? (
                <>
                  <Sparkles className="size-3 text-link" /> Claude Code
                </>
              ) : (
                (env?.name ?? "ambiente removido")
              )}
              {t.cwd && <span className="max-w-40 truncate text-[12px] text-faint">{t.cwd.replace(/^\/workspace\/notes/, "~notas")}</span>}
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  closeTerminal(t.key);
                }}
                className={`flex size-5 items-center justify-center rounded text-muted hover:bg-hover hover:text-text ${active ? "" : "opacity-0 group-hover:opacity-100"}`}
                title="Fechar o terminal"
                aria-label="Fechar o terminal"
              >
                <X className="size-3.5" />
              </button>
            </div>
          );
        })}
        <button
          className="ob-icon shrink-0"
          title="Novo terminal (no ambiente da nota aberta)"
          aria-label="Novo terminal"
          onClick={() => {
            const env = active?.env ?? defaultEnv;
            if (env) openTerminal(env.id, active ? active.note.fullPath.replace(/\/[^/]*$/, "") : "/workspace/notes");
          }}
        >
          <Plus className="size-4" />
        </button>
        <span className="min-w-0 flex-1" />
        <button onClick={() => setTerminalOpen(!terminalOpen)} className="ob-icon shrink-0" title={terminalOpen ? "Esconder o terminal" : "Mostrar o terminal"} aria-label={terminalOpen ? "Esconder o terminal" : "Mostrar o terminal"}>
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
      fontFamily: '"JetBrains Mono Variable", "JetBrains Mono", ui-monospace, monospace',
      fontSize: 13,
      lineHeight: 1.5,
      cursorBlink: true,
      // cores do design (tokens do style.css)
      theme: {
        background: "#141414",
        foreground: "#dadada",
        cursor: "#a68af9",
        selectionBackground: "#8a5cf559",
        black: "#232323",
        red: "#ff6b70",
        green: "#44cf6e",
        yellow: "#e0de71",
        blue: "#a68af9",
        magenta: "#fa99cd",
        cyan: "#53dfdd",
        white: "#dadada",
        brightBlack: "#a3a3a3",
        brightRed: "#ff6b70",
        brightGreen: "#44cf6e",
        brightYellow: "#e0de71",
        brightBlue: "#a882ff",
        brightMagenta: "#fa99cd",
        brightCyan: "#53dfdd",
        brightWhite: "#ffffff",
      },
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

  return <div ref={host} className="absolute inset-0 px-1.5 pt-1.5" style={{ visibility: visible ? "visible" : "hidden" }} />;
}
