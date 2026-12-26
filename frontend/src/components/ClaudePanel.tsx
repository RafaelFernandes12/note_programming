import { ArrowUp, Check, ChevronDown, ChevronRight, FilePen, History, Mic, Loader2, Lock, Plus, Square, SquareTerminal, Trash2, Wrench, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toolSummary, useClaude, type ChatMessage, type ClaudeMode, type Part } from "../lib/claude";
import { useData } from "../lib/data";
import { Notice, PanelHeader } from "./ui";
import { useDictation } from "../lib/dictation";

const MODES: { id: ClaudeMode; label: string; hint: string }[] = [
  { id: "plan", label: "Só lê", hint: "O Claude lê e responde, mas não altera nada" },
  { id: "acceptEdits", label: "Pode editar notas", hint: "Pode criar e editar arquivos do cofre sem perguntar (comandos de terminal ficam bloqueados)" },
  { id: "bypassPermissions", label: "Edita e roda comandos no computador", hint: "Pode editar e rodar comandos no seu computador sem perguntar" },
];

/** Chat com o Claude Code, trabalhando no cofre de notas. */
export default function ClaudePanel({ note, page }: { note?: { path: string; title: string; envId: string }; page?: boolean }) {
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
    send(t, useNote && note ? { notePath: note.path, noteEnv: envById.get(note.envId)?.name, noteTitle: note.title } : {});
  };

  if (status && !status.installed) {
    return (
      <div className="p-4 text-[13px] leading-[19px] text-muted">
        <p className="mb-2 font-medium text-text">Claude Code não encontrado</p>
        <p>{status.error}</p>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {!page && (
        <PanelHeader title={current?.title ?? "Nova conversa"}>
          <button className="ob-icon" title="Conversas anteriores" aria-label="Conversas anteriores" aria-pressed={history} onClick={() => setHistory((h) => !h)}>
            <History className="size-4" />
          </button>
          <button className="ob-icon" title="Nova conversa" aria-label="Nova conversa" onClick={newChat}>
            <Plus className="size-4" />
          </button>
          <button className="ob-icon" title="Abrir o Claude Code completo num terminal (no cofre)" aria-label="Claude Code no terminal" onClick={() => openHostTerminal("claude")}>
            <SquareTerminal className="size-4" />
          </button>
        </PanelHeader>
      )}

      {history && !page && <ChatList onPick={() => setHistory(false)} />}

      <div ref={scroller} className={`min-h-0 flex-1 overflow-y-auto ${page ? "px-0 py-6" : "px-3.5 py-1"}`}>
        {!current || current.messages.length === 0 ? (
          <div className="flex flex-col gap-2 text-[13px] leading-[19px]">
            <p className="text-muted">O Claude lê e edita as notas do cofre. Alguns começos{note ? " para esta nota" : ""}:</p>
            {(note
              ? ["Resuma em 5 tópicos", "Crie exercícios sobre o assunto", "Que notas se relacionam com esta?"]
              : ["Quais assuntos tenho no cofre? Faça um índice", "Crie uma nota de estudo sobre TCP/IP", "Quais notas estão incompletas?"]
            ).map((s) => (
              <button key={s} className="self-start text-left text-link hover:underline" onClick={() => (setText(s), input.current?.focus())}>
                {s}
              </button>
            ))}
          </div>
        ) : (
          current.messages.map((m, i) => <Message key={i} m={m} big={!!page} streaming={busy && i === current.messages.length - 1} />)
        )}
      </div>

      <div className={`shrink-0 ${page ? "pb-6" : "px-3 pb-3"}`}>
        {note && (
          <label className="mb-2.5 flex cursor-pointer items-center gap-2 text-[12px] leading-[18px] text-muted">
            <input type="checkbox" checked={useNote} onChange={(e) => setUseNote(e.target.checked)} className="size-4 accent-accent" />
            <span className="truncate">Enviar junto: {note.title}</span>
          </label>
        )}
        <div className="rounded-lg border border-line-strong bg-alt focus-within:border-accent">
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
            placeholder="Pergunte ou peça algo"
            aria-label="Mensagem para o Claude (Enter envia, Shift+Enter quebra a linha)"
            className="w-full resize-none bg-transparent px-2.5 pt-2.5 text-[14px] leading-5 text-text outline-none placeholder:text-faint"
          />
          <div className="flex items-center gap-1 px-2.5 pb-2.5">
            <label className="relative flex h-[26px] cursor-pointer items-center gap-1.5 rounded-[5px] bg-hover px-2 text-[12px] text-muted hover:text-text" title={MODES.find((x) => x.id === mode)?.hint}>
              <FilePen className="size-3.5" />
              <span>{MODES.find((x) => x.id === mode)?.label}</span>
              <ChevronDown className="size-3" />
              <select value={mode} onChange={(e) => setMode(e.target.value as ClaudeMode)} aria-label="O que o Claude pode fazer" className="code-lang absolute inset-0 cursor-pointer opacity-0">
                {MODES.map((x) => (
                  <option key={x.id} value={x.id} title={x.hint}>
                    {x.label}
                  </option>
                ))}
              </select>
            </label>
            <span className="flex-1" />
            <ChatMic />
            {busy ? (
              <button onClick={stop} className="flex size-7 items-center justify-center rounded-[5px] bg-raise text-text hover:bg-line-strong" title="Parar" aria-label="Parar">
                <Square className="size-3.5" />
              </button>
            ) : (
              <button onClick={submit} disabled={!text.trim()} className="flex size-7 items-center justify-center rounded-[5px] bg-fill text-white hover:bg-accent disabled:opacity-40" title="Enviar (Enter)" aria-label="Enviar">
                <ArrowUp className="size-4" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Microfone no chat: o texto ditado entra na caixa de mensagem. */
function ChatMic() {
  const d = useDictation();
  const on = d.state === "recording" || d.state === "starting";
  return (
    <button
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => d.toggle("button")}
      disabled={d.state === "transcribing" || d.state === "cleaning"}
      className={`flex size-7 items-center justify-center rounded-[5px] disabled:opacity-40 ${on ? "bg-red-soft text-red" : "text-muted hover:bg-hover hover:text-text"}`}
      title={on ? "Inserir o que foi dito" : "Ditar a mensagem"}
      aria-label="Ditar a mensagem"
      aria-pressed={on}
    >
      <Mic className="size-4" />
    </button>
  );
}

/** Conversas anteriores (no painel do Claude e na página do Claude, à direita). */
export function ChatList({ onPick }: { onPick?: () => void }) {
  const { chats, current, select, remove } = useClaude();
  const when = (t: number) => {
    const d = new Date(t);
    const today = new Date();
    const y = new Date(Date.now() - 86400000);
    if (d.toDateString() === today.toDateString()) return "hoje";
    if (d.toDateString() === y.toDateString()) return "ontem";
    return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  };
  return (
    <div className="flex max-h-full min-h-0 shrink-0 flex-col gap-px overflow-y-auto px-2 pb-2">
      {chats.length === 0 && <p className="px-2 py-1 text-[12px] text-muted">Nenhuma conversa ainda.</p>}
      {chats.map((c) => (
        <div
          key={c.id}
          role="button"
          tabIndex={0}
          onClick={() => (select(c.id), onPick?.())}
          onKeyDown={(e) => e.key === "Enter" && (select(c.id), onPick?.())}
          aria-current={c.id === current?.id ? "true" : undefined}
          className={`group flex h-[30px] cursor-pointer items-center gap-2 rounded px-2 text-[13px] ${c.id === current?.id ? "bg-hover text-text" : "text-muted hover:bg-hover hover:text-text"}`}
        >
          <span className="min-w-0 flex-1 truncate">{c.title}</span>
          <span className="text-[12px] text-faint group-hover:hidden">{when(c.updatedAt)}</span>
          <button className="hidden size-5 items-center justify-center rounded text-muted group-hover:flex hover:text-red" onClick={(e) => (e.stopPropagation(), remove(c.id))} title="Apagar a conversa" aria-label="Apagar a conversa">
            <Trash2 className="size-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}

function Message({ m, streaming, big }: { m: ChatMessage; streaming: boolean; big: boolean }) {
  if (m.role === "user") {
    return (
      <div className="mb-6 flex justify-end">
        <div className="max-w-[85%] rounded-lg bg-raise px-3.5 py-2.5">
          <div className={`whitespace-pre-wrap text-text ${big ? "text-[15px] leading-[22px]" : "text-[13px] leading-[19px]"}`}>{m.text}</div>
          {m.note && <div className="mt-1 text-[12px] leading-[18px] text-muted">Com a nota {m.note}</div>}
        </div>
      </div>
    );
  }
  const parts = (m.turns ?? []).flatMap((t) => t.parts).filter(Boolean);
  const empty = parts.length === 0;
  return (
    <div className="mb-6 flex flex-col gap-2">
      {parts.map((p, i) => (p.kind === "text" ? <Markdown key={i} text={p.text} big={big} /> : <ToolLine key={i} p={p} />))}
      {streaming && (
        <div className="flex items-center gap-1.5 text-[12px] text-muted">
          <Loader2 className="size-3.5 animate-spin" /> {empty ? "Pensando…" : "Trabalhando…"}
        </div>
      )}
      {m.denied && (
        <Notice icon={<Lock className="size-4" />} title={m.denied.length === 1 ? "Um comando foi bloqueado" : `${m.denied.length} comandos foram bloqueados`}>
          <span className="mb-1 block font-mono text-[12.5px] text-text">{m.denied.join("\n")}</span>
          Neste modo o Claude não pode fazer isso. Para deixar, mude a permissão embaixo e peça de novo.
        </Notice>
      )}
      {m.error && (
        <Notice tone="red" icon={<X className="size-4" />} title="O Claude parou com erro">
          <span className="whitespace-pre-wrap">{m.error}</span>
        </Notice>
      )}
    </div>
  );
}

function Markdown({ text, big }: { text: string; big: boolean }) {
  return (
    <div className={`claude-md prose prose-invert max-w-none text-text prose-pre:bg-alt prose-pre:text-[12.5px] prose-code:text-text ${big ? "text-[16px] leading-[25px]" : "text-[13px] leading-[19px]"}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
    </div>
  );
}

function ToolLine({ p }: { p: Extract<Part, { kind: "tool" }> }) {
  const [open, setOpen] = useState(false);
  const done = p.result !== undefined;
  const edit = p.name === "Edit" || p.name === "Write" || p.name === "MultiEdit";
  return (
    <div>
      <button onClick={() => setOpen((o) => !o)} disabled={!done} aria-expanded={open} className="flex w-full items-center gap-2 rounded py-0.5 text-left text-[13px] leading-[18px] text-text hover:text-link disabled:hover:text-text">
        {!done ? (
          <Loader2 className="size-3.5 shrink-0 animate-spin text-muted" />
        ) : p.isError ? (
          <X className="size-3.5 shrink-0 text-red" />
        ) : (
          <ChevronRight className={`size-3.5 shrink-0 text-muted transition-transform ${open ? "rotate-90" : ""}`} />
        )}
        <span className={`min-w-0 flex-1 truncate ${p.name === "Bash" ? "font-mono text-[12.5px]" : ""}`}>{toolSummary(p)}</span>
        {done && edit && !p.isError && <Check className="size-3.5 shrink-0 text-green" />}
        {done && !edit && p.name !== "Read" && p.name !== "Bash" && <Wrench className="size-3 shrink-0 text-faint" />}
      </button>
      {open && done && (
        <pre className="mt-1.5 max-h-60 overflow-auto rounded-lg bg-alt px-3.5 py-2.5 font-mono text-[12.5px] leading-[21px] whitespace-pre-wrap text-muted">
          {(p.result ?? "").slice(0, 6000).split("\n").map((l, i) => (
            <span key={i} className={l.startsWith("+") ? "text-green" : l.startsWith("-") ? "text-red" : undefined}>
              {l}
              {"\n"}
            </span>
          ))}
        </pre>
      )}
    </div>
  );
}
