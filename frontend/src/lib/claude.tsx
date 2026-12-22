// Chat com o Claude Code dentro do app. O backend roda `claude -p` no cofre e
// repassa os eventos (stream-json); aqui eles viram mensagens para a interface.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as ClaudeSvc from "../../wailsjs/go/claude/Service";
import { usePersistent } from "./data";
import { useEvent } from "./events";

export type ClaudeMode = "plan" | "acceptEdits" | "bypassPermissions";

export type Part =
  | { kind: "text"; text: string }
  | { kind: "tool"; id: string; name: string; input: Record<string, unknown>; inputJson?: string; result?: string; isError?: boolean };

export interface ChatMessage {
  role: "user" | "assistant";
  text?: string; // usuário
  note?: string; // título da nota enviada junto com a pergunta
  // assistente: partes por mensagem da API (id → partes), na ordem em que chegaram
  turns?: { id: string; parts: Part[] }[];
  error?: string;
  cost?: number;
  denied?: string[]; // ferramentas que pediram permissão e foram negadas
}

export interface Chat {
  id: string;
  title: string;
  sessionId?: string;
  messages: ChatMessage[];
  updatedAt: number;
}

export interface ClaudeStatus {
  installed: boolean;
  path?: string;
  version?: string;
  error?: string;
  vault: string;
}

interface Ctx {
  chats: Chat[];
  current: Chat | undefined;
  busy: boolean;
  status: ClaudeStatus | null;
  mode: ClaudeMode;
  setMode: (m: ClaudeMode) => void;
  send: (prompt: string, ctx: { notePath?: string; noteEnv?: string; noteTitle?: string }) => Promise<void>;
  stop: () => void;
  newChat: () => void;
  select: (id: string) => void;
  remove: (id: string) => void;
}

const C = createContext<Ctx | null>(null);
const newId = () => crypto.randomUUID();

function emptyChat(): Chat {
  return { id: newId(), title: "Nova conversa", messages: [], updatedAt: Date.now() };
}

export function ClaudeProvider({ children }: { children: ReactNode }) {
  const [chats, setChats] = usePersistent<Chat[]>("claude.chats", []);
  const [currentId, setCurrentId] = usePersistent<string>("claude.current", "");
  const [mode, setMode] = usePersistent<ClaudeMode>("claude.mode", "acceptEdits");
  const [running, setRunning] = useState<Record<string, boolean>>({});
  const [status, setStatus] = useState<ClaudeStatus | null>(null);
  const restored = useRef(false);

  useEffect(() => {
    ClaudeSvc.Status().then((s) => setStatus(s as ClaudeStatus), () => {});
  }, []);

  // as sessões das conversas salvas voltam para o backend (para --resume)
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    for (const c of chats) if (c.sessionId) ClaudeSvc.Restore(c.id, c.sessionId).catch(() => {});
  }, [chats]);

  const current = chats.find((c) => c.id === currentId) ?? chats[0];

  const update = useCallback(
    (chatId: string, fn: (c: Chat) => Chat) => setChats((list) => list.map((c) => (c.id === chatId ? fn(c) : c))),
    [setChats],
  );

  // última mensagem do assistente (cria se preciso)
  const withAssistant = (c: Chat, fn: (m: ChatMessage) => ChatMessage): Chat => {
    const msgs = [...c.messages];
    let last = msgs[msgs.length - 1];
    if (!last || last.role !== "assistant") {
      last = { role: "assistant", turns: [] };
      msgs.push(last);
    }
    msgs[msgs.length - 1] = fn({ ...last, turns: [...(last.turns ?? [])] });
    return { ...c, messages: msgs, updatedAt: Date.now() };
  };
  const withTurn = (m: ChatMessage, id: string, fn: (parts: Part[]) => Part[]): ChatMessage => {
    const turns = m.turns ?? [];
    const i = turns.findIndex((t) => t.id === id);
    if (i < 0) return { ...m, turns: [...turns, { id, parts: fn([]) }] };
    const next = [...turns];
    next[i] = { id, parts: fn([...turns[i].parts]) };
    return { ...m, turns: next };
  };
  const streamMsg = useRef<Record<string, string>>({}); // conversa → id da mensagem da API em andamento

  useEvent<{ chatId: string; event: any }>("claude:event", ({ chatId, event: ev }) => {
    if (ev.parent_tool_use_id) return; // mensagens de subagentes: só o resultado final aparece
    if (ev.session_id) update(chatId, (c) => (c.sessionId === ev.session_id ? c : { ...c, sessionId: ev.session_id }));
    switch (ev.type) {
      case "stream_event": {
        const e = ev.event;
        if (e.type === "message_start") {
          streamMsg.current[chatId] = e.message.id;
          return;
        }
        const mid = streamMsg.current[chatId];
        if (!mid) return;
        if (e.type === "content_block_start") {
          const b = e.content_block;
          update(chatId, (c) =>
            withAssistant(c, (m) =>
              withTurn(m, mid, (parts) => {
                parts[e.index] = b.type === "tool_use" ? { kind: "tool", id: b.id, name: b.name, input: {}, inputJson: "" } : { kind: "text", text: b.text ?? "" };
                return parts;
              }),
            ),
          );
        } else if (e.type === "content_block_delta") {
          update(chatId, (c) =>
            withAssistant(c, (m) =>
              withTurn(m, mid, (parts) => {
                const p = parts[e.index];
                if (p?.kind === "text" && e.delta.type === "text_delta") parts[e.index] = { ...p, text: p.text + e.delta.text };
                if (p?.kind === "tool" && e.delta.type === "input_json_delta") parts[e.index] = { ...p, inputJson: (p.inputJson ?? "") + e.delta.partial_json };
                return parts;
              }),
            ),
          );
        }
        return;
      }
      case "assistant": {
        // mensagem completa: substitui o que veio em pedaços
        const content = (ev.message?.content ?? []) as any[];
        const parts: Part[] = content
          .filter((b) => b.type === "text" || b.type === "tool_use")
          .map((b) => (b.type === "text" ? { kind: "text", text: b.text } : { kind: "tool", id: b.id, name: b.name, input: b.input ?? {} }));
        update(chatId, (c) =>
          withAssistant(c, (m) =>
            withTurn(m, ev.message.id, (old) =>
              parts.map((p) => {
                if (p.kind !== "tool") return p;
                const prev = old.find((o) => o?.kind === "tool" && o.id === p.id) as Extract<Part, { kind: "tool" }> | undefined;
                return prev?.result !== undefined ? { ...p, result: prev.result, isError: prev.isError } : p;
              }),
            ),
          ),
        );
        return;
      }
      case "user": {
        // resultados das ferramentas
        const content = (ev.message?.content ?? []) as any[];
        const results = content.filter((b) => b.type === "tool_result");
        if (!results.length) return;
        update(chatId, (c) =>
          withAssistant(c, (m) => ({
            ...m,
            turns: (m.turns ?? []).map((t) => ({
              ...t,
              parts: t.parts.map((p) => {
                if (p?.kind !== "tool") return p;
                const r = results.find((x) => x.tool_use_id === p.id);
                if (!r) return p;
                const text = typeof r.content === "string" ? r.content : (r.content ?? []).map((x: any) => x.text ?? "").join("\n");
                return { ...p, result: text, isError: !!r.is_error };
              }),
            })),
          })),
        );
        return;
      }
      case "result": {
        const denied = ((ev.permission_denials ?? []) as any[]).map((d) => `${d.tool_name}${d.tool_input?.command ? `: ${d.tool_input.command}` : d.tool_input?.file_path ? `: ${d.tool_input.file_path}` : ""}`);
        update(chatId, (c) =>
          withAssistant(c, (m) => ({
            ...m,
            cost: ev.total_cost_usd,
            denied: denied.length ? denied : undefined,
            error: ev.is_error && ev.subtype !== "success" ? String(ev.result ?? ev.subtype) : m.error,
          })),
        );
        return;
      }
    }
  });

  useEvent<{ chatId: string; error?: string; cancelled?: boolean }>("claude:done", ({ chatId, error, cancelled }) => {
    setRunning((r) => ({ ...r, [chatId]: false }));
    delete streamMsg.current[chatId];
    if (error || cancelled) update(chatId, (c) => withAssistant(c, (m) => ({ ...m, error: cancelled ? "Interrompido." : error })));
  });

  const send = useCallback(
    async (prompt: string, ctx: { notePath?: string; noteEnv?: string; noteTitle?: string }) => {
      let chat = current;
      if (!chat) {
        chat = emptyChat();
        const c = chat;
        setChats((l) => [c, ...l]);
        setCurrentId(c.id);
      }
      const id = chat.id;
      const title = chat.messages.length === 0 ? prompt.trim().split("\n")[0].slice(0, 60) : chat.title;
      update(id, (c) => ({ ...c, title, messages: [...c.messages, { role: "user", text: prompt, note: ctx.notePath ? ctx.noteTitle : undefined }, { role: "assistant", turns: [] }], updatedAt: Date.now() }));
      setRunning((r) => ({ ...r, [id]: true }));
      try {
        await ClaudeSvc.Send({ chatId: id, prompt, mode, notePath: ctx.notePath ?? "", noteEnv: ctx.noteEnv ?? "", model: "" } as any);
      } catch (e) {
        setRunning((r) => ({ ...r, [id]: false }));
        update(id, (c) => withAssistant(c, (m) => ({ ...m, error: String(e) })));
      }
    },
    [current, mode, setChats, setCurrentId, update],
  );

  const value: Ctx = useMemo(
    () => ({
      chats: [...chats].sort((a, b) => b.updatedAt - a.updatedAt),
      current,
      busy: !!(current && running[current.id]),
      status,
      mode,
      setMode,
      send,
      stop: () => current && ClaudeSvc.Cancel(current.id),
      newChat: () => {
        if (current && current.messages.length === 0) return;
        const c = emptyChat();
        setChats((l) => [c, ...l].slice(0, 50));
        setCurrentId(c.id);
      },
      select: (id: string) => setCurrentId(id),
      remove: (id: string) => {
        ClaudeSvc.Forget(id).catch(() => {});
        setChats((l) => l.filter((c) => c.id !== id));
      },
    }),
    [chats, current, running, status, mode, setMode, send, setChats, setCurrentId],
  );
  return <C.Provider value={value}>{children}</C.Provider>;
}

export function useClaude(): Ctx {
  const v = useContext(C);
  if (!v) throw new Error("useClaude fora do ClaudeProvider");
  return v;
}

/** Resumo de uma chamada de ferramenta ("Leu Redes/TCP.md"). */
export function toolSummary(p: Extract<Part, { kind: "tool" }>): string {
  const i = p.input as Record<string, any>;
  const file = (f?: string) => (f ? String(f).replace(/^.*\/vault\//, "") : "");
  switch (p.name) {
    case "Read":
      return `Leu ${file(i.file_path)}`;
    case "Edit":
    case "MultiEdit":
      return `Editou ${file(i.file_path)}`;
    case "Write":
      return `Escreveu ${file(i.file_path)}`;
    case "Bash":
      return `$ ${i.command ?? ""}`;
    case "Glob":
      return `Procurou arquivos ${i.pattern ?? ""}`;
    case "Grep":
      return `Buscou "${i.pattern ?? ""}"`;
    case "WebFetch":
      return `Abriu ${i.url ?? ""}`;
    case "WebSearch":
      return `Pesquisou "${i.query ?? ""}"`;
    case "TodoWrite":
      return "Atualizou a lista de tarefas";
    case "Task":
      return `Subagente: ${i.description ?? ""}`;
    default:
      return p.name;
  }
}
