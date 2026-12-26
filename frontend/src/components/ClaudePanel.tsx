import { ArrowUp, Check, ChevronRight, History, Loader2, Plus, Square, SquareTerminal, Trash2, TriangleAlert, Wrench, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toolSummary, useClaude, type ChatMessage, type ClaudeMode, type Part } from "../lib/claude";
import { useData } from "../lib/data";

const MODES: { id: ClaudeMode; label: string; hint: string }[] = [
  { id: "plan", label: "Só ler", hint: "O Claude lê e responde, mas não altera nada" },
  { id: "acceptEdits", label: "Editar notas", hint: "Pode criar e editar arquivos do cofre sem perguntar (comandos de terminal ficam bloqueados)" },
  { id: "bypassPermissions", label: "Tudo", hint: "Pode editar e rodar comandos no seu computador sem perguntar" },
];

/** Chat com o Claude Code, trabalhando no cofre de notas. */
export default function ClaudePanel({ note }: { note?: { path: string; title: string; envId: string } }) {
  const { chats, current, busy, status, mode, setMode, send, stop, newChat, select, remove } = useClaude();
  const { envById, openHostTerminal } = useData();
  const [text, setText] = useState("");
  const [useNote, setUseNote] = useState(true);
  const [history, setHistory] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  // rola até o fim quando chega texto novo
  const last = current?.messages.at(-1);
  useEffect(() => {
    const el = scroller.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 200) el.scrollTop = el.scrollHeight;
  }, [last, current?.id]);

  useEffect(() => {
    const focus = () => setTimeout(() => input.current?.focus(), 30);
    window.addEventListener("notes-lab:focus-claude", focus);
    return () => window.removeEventListener("notes-lab:focus-claude", focus);
  }, []);

  const submit = () => {
    const t = text.trim();
    if (!t || busy) return;
    setText("");
    send(t, useNote && note ? { notePath: note.path, noteEnv: envById.get(note.envId)?.name } : {});
  };

  if (status && !status.installed) {
    return (
      <div className="p-4 text-sm text-zinc-400">
        <p className="mb-2 font-medium text-zinc-200">Claude Code não encontrado</p>
        <p>{status.error}</p>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-zinc-800/70 px-2 py-1.5 text-xs text-zinc-400">
        <span className="min-w-0 flex-1 truncate font-medium text-zinc-300" title={current?.title}>
          {current?.title ?? "Nova conversa"}
        </span>
        <button className="rounded p-1 hover:bg-zinc-800 hover:text-zinc-100" title="Conversas anteriores" onClick={() => setHistory((h) => !h)}>
          <History className="size-3.5" />
        </button>
        <button className="rounded p-1 hover:bg-zinc-800 hover:text-zinc-100" title="Nova conversa" onClick={newChat}>
          <Plus className="size-3.5" />
        </button>
        <button
          className="rounded p-1 hover:bg-zinc-800 hover:text-zinc-100"
          title="Abrir o Claude Code completo num terminal (no cofre)"
          onClick={() => openHostTerminal("claude")}
        >
          <SquareTerminal className="size-3.5" />
        </button>
      </div>

      {history && (
        <div className="max-h-60 shrink-0 overflow-y-auto border-b border-zinc-800/70 py-1 text-xs">
          {chats.length === 0 && <p className="px-3 py-2 text-zinc-600">Nenhuma conversa ainda.</p>}
          {chats.map((c) => (
            <div
              key={c.id}
              onClick={() => (select(c.id), setHistory(false))}
              className={`group flex cursor-pointer items-center gap-2 px-3 py-1 ${c.id === current?.id ? "text-violet-200" : "text-zinc-400 hover:bg-zinc-800/60"}`}
            >
              <span className="min-w-0 flex-1 truncate">{c.title}</span>
              <span className="text-[10px] text-zinc-600">{new Date(c.updatedAt).toLocaleDateString("pt-BR")}</span>
              <button className="opacity-0 group-hover:opacity-100 hover:text-red-400" onClick={(e) => (e.stopPropagation(), remove(c.id))} title="Apagar">
                <Trash2 className="size-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-3 py-3 text-sm">
        {!current || current.messages.length === 0 ? (
          <div className="mt-6 text-center text-xs leading-relaxed text-zinc-500">
            <p className="mb-2 text-sm text-zinc-300">Converse com o Claude sobre as suas notas</p>
            <p>Ele trabalha no cofre: lê, busca e (no modo "Editar notas") cria e edita notas.</p>
            <div className="mt-4 flex flex-col gap-1.5">
              {(note
                ? ["Resuma esta nota em 5 tópicos", "Crie exercícios sobre o assunto desta nota", "Que notas do cofre se relacionam com esta?"]
                : ["Quais assuntos tenho no cofre? Faça um índice", "Crie uma nota de estudo sobre TCP/IP", "Quais notas estão incompletas?"]
              ).map((s) => (
                <button key={s} className="rounded-md border border-zinc-800 px-2 py-1.5 text-zinc-400 hover:border-violet-500/40 hover:text-zinc-200" onClick={() => setText(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          current.messages.map((m, i) => <Message key={i} m={m} streaming={busy && i === current.messages.length - 1} />)
        )}
      </div>

      <div className="shrink-0 border-t border-zinc-800/70 p-2">
        {note && (
          <label className="mb-1.5 flex cursor-pointer items-center gap-1.5 text-[11px] text-zinc-500">
            <input type="checkbox" checked={useNote} onChange={(e) => setUseNote(e.target.checked)} className="accent-violet-500" />
            Contexto: <span className="truncate text-zinc-400">{note.title}</span>
          </label>
        )}
        <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 focus-within:border-violet-500/50">
          <textarea
            ref={input}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            rows={Math.min(8, Math.max(2, text.split("\n").length))}
            placeholder="Pergunte ou peça algo… (Enter envia, Shift+Enter quebra linha)"
            className="w-full resize-none bg-transparent px-2.5 py-2 text-sm text-zinc-100 outline-none placeholder:text-zinc-600"
          />
          <div className="flex items-center gap-1 px-1.5 pb-1.5">
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as ClaudeMode)}
              title={MODES.find((x) => x.id === mode)?.hint}
              className="rounded bg-transparent px-1 py-0.5 text-[11px] text-zinc-400 outline-none hover:text-zinc-200"
            >
              {MODES.map((x) => (
                <option key={x.id} value={x.id} title={x.hint}>
                  {x.label}
                </option>
              ))}
            </select>
            <span className="flex-1" />
            {busy ? (
              <button onClick={stop} className="rounded-md bg-zinc-700 p-1.5 text-zinc-100 hover:bg-zinc-600" title="Parar">
                <Square className="size-3.5" />
              </button>
            ) : (
              <button onClick={submit} disabled={!text.trim()} className="rounded-md bg-violet-600 p-1.5 text-white hover:bg-violet-500 disabled:opacity-40" title="Enviar">
                <ArrowUp className="size-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Message({ m, streaming }: { m: ChatMessage; streaming: boolean }) {
  if (m.role === "user") {
    return <div className="mb-3 ml-6 rounded-lg bg-zinc-800/70 px-3 py-2 whitespace-pre-wrap text-zinc-100">{m.text}</div>;
  }
  const parts = (m.turns ?? []).flatMap((t) => t.parts).filter(Boolean);
  const empty = parts.length === 0;
  return (
    <div className="mb-4">
      {parts.map((p, i) => (p.kind === "text" ? <Markdown key={i} text={p.text} /> : <ToolLine key={i} p={p} />))}
      {streaming && (
        <div className="flex items-center gap-1.5 text-xs text-zinc-500">
          <Loader2 className="size-3 animate-spin" /> {empty ? "Pensando…" : "Trabalhando…"}
        </div>
      )}
      {m.denied && (
        <div className="mt-1 flex gap-1.5 rounded-md bg-amber-500/10 px-2 py-1.5 text-xs text-amber-200">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
          <span>
            Bloqueado pelo modo atual: {m.denied.join("; ")}. Se isso fez falta, troque o modo (embaixo) e peça de novo.
          </span>
        </div>
      )}
      {m.error && (
        <div className="mt-1 flex gap-1.5 rounded-md bg-red-500/10 px-2 py-1.5 text-xs text-red-300">
          <X className="mt-0.5 size-3.5 shrink-0" />
          <span className="whitespace-pre-wrap">{m.error}</span>
        </div>
      )}
    </div>
  );
}

function Markdown({ text }: { text: string }) {
  return (
    <div className="claude-md prose prose-sm prose-invert prose-zinc mb-2 max-w-none prose-pre:bg-black/40 prose-pre:text-[12px] prose-code:text-violet-200">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
    </div>
  );
}

function ToolLine({ p }: { p: Extract<Part, { kind: "tool" }> }) {
  const [open, setOpen] = useState(false);
  const done = p.result !== undefined;
  return (
    <div className="mb-1.5 text-xs">
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left text-zinc-500 hover:bg-zinc-800/60 hover:text-zinc-300">
        {!done ? (
          <Loader2 className="size-3 shrink-0 animate-spin" />
        ) : p.isError ? (
          <X className="size-3 shrink-0 text-red-400" />
        ) : p.name === "Edit" || p.name === "Write" || p.name === "MultiEdit" ? (
          <Check className="size-3 shrink-0 text-emerald-400" />
        ) : (
          <Wrench className="size-3 shrink-0" />
        )}
        <span className={`min-w-0 flex-1 truncate ${p.name === "Bash" ? "font-mono" : ""}`}>{toolSummary(p)}</span>
        {done && <ChevronRight className={`size-3 shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />}
      </button>
      {open && done && (
        <pre className="mt-1 max-h-60 overflow-auto rounded bg-black/40 p-2 text-[11px] whitespace-pre-wrap text-zinc-400">{(p.result ?? "").slice(0, 6000)}</pre>
      )}
    </div>
  );
}
