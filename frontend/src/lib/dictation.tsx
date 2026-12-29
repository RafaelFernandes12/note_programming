// Ditado (fala para texto), no estilo do Wispr Flow: Ctrl+Shift+D (ou o botão
// de microfone) começa a gravar; soltar depois de segurar, ou apertar de novo,
// termina. O backend transcreve com o Whisper e limpa com o Claude Haiku; o
// texto entra onde estava o cursor (texto da nota, título, chat do Claude…).
import { EditorView } from "@codemirror/view";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import * as Dict from "../../wailsjs/go/dictation/Service";
import { errorMessage } from "./api";
import { useActiveNote } from "./activeNote";
import { useEvent } from "./events";
import { lastMdView } from "./mdFormat";

export type DictState = "idle" | "starting" | "recording" | "transcribing" | "cleaning";

export interface DictStatus {
  ready: boolean;
  problem?: string;
  recorder?: string;
  python?: string;
  claude: boolean;
  recording: boolean;
  device?: string;
  config: { model: string; clean: boolean; language: string; cleanModel: string };
  models: string[];
  cleanModels: string[];
}

export interface DictResult {
  raw: string;
  text: string;
  cleaned: boolean;
  seconds: number;
  warning?: string;
}

export const dictationApi = {
  status: () => Dict.Status() as Promise<DictStatus>,
  start: () => Dict.Start(),
  stop: (ctx: { note: string; folder: string; text: string; target: string }) => Dict.Stop(ctx) as Promise<DictResult>,
  cancel: () => Dict.Cancel(),
  setOptions: (model: string, clean: boolean, language: string, cleanModel: string) => Dict.SetOptions(model, clean, language, cleanModel),
};

/** Onde o texto ditado vai entrar. */
type Target = { kind: "input"; el: HTMLInputElement | HTMLTextAreaElement } | { kind: "cm"; view: EditorView } | null;

interface Ctx {
  state: DictState;
  startedAt: number;
  last: (DictResult & { inserted: boolean }) | null;
  error: string;
  toggle: (via?: "key" | "button") => void;
  cancel: () => void;
  clearMessage: () => void;
  settingsOpen: boolean;
  setSettingsOpen: (v: boolean) => void;
}

const DictCtx = createContext<Ctx | null>(null);
export const useDictation = () => useContext(DictCtx)!;

/** O alvo agora: campo de texto com o foco ou o último bloco de texto da nota. */
function currentTarget(): Target {
  const a = document.activeElement as HTMLElement | null;
  if (a && (a instanceof HTMLTextAreaElement || (a instanceof HTMLInputElement && /^(text|search|)$/.test(a.type))) && !a.readOnly && !a.disabled) {
    return { kind: "input", el: a };
  }
  const cm = a?.closest?.(".cm-editor") as HTMLElement | null;
  if (cm) {
    const v = EditorView.findFromDOM(cm);
    if (v) return { kind: "cm", view: v };
  }
  const v = lastMdView();
  return v ? { kind: "cm", view: v } : null;
}

/** Junta com um espaço quando o texto anterior não termina em espaço ou quebra de linha. */
function withSpace(before: string, text: string) {
  return before && !/\s$/.test(before) ? " " + text : text;
}

/** O texto tem blocos de Markdown (títulos, listas, tabelas, código, citações, parágrafos)? */
const isBlock = (text: string) => /\n/.test(text) || /^(#{1,6} |[-*+] |\d+[.)] |> |\||```)/.test(text);

/** Onde o texto vai entrar, para o Claude saber se pode formatar. */
function targetKind(t: Target): "nota" | "linha" | "chat" {
  if (!t) return "nota";
  if (t.kind === "input") return t.el instanceof HTMLInputElement ? "linha" : "chat";
  return t.view.dom.closest(".md-live") ? "nota" : "chat"; // bloco de código: texto simples
}

function insert(t: Target, text: string): boolean {
  if (!t) return false;
  if (t.kind === "cm") {
    if (!t.view.dom.isConnected) return false;
    const sel = t.view.state.selection.main;
    const doc = t.view.state.doc;
    const line = doc.lineAt(sel.from);
    let ins: string;
    if (isBlock(text)) {
      // blocos começam em linha própria, separados do texto em volta por uma linha em branco
      const pre = doc.sliceString(line.from, sel.from).trim() ? "\n\n" : sel.from > 0 && doc.lineAt(Math.max(0, line.from - 1)).text.trim() && line.number > 1 ? "\n" : "";
      const post = doc.sliceString(sel.to, doc.lineAt(sel.to).to).trim() ? "\n\n" : "";
      ins = pre + text + post;
    } else {
      ins = withSpace(doc.sliceString(Math.max(0, sel.from - 1), sel.from), text);
    }
    t.view.dispatch({ changes: { from: sel.from, to: sel.to, insert: ins }, selection: { anchor: sel.from + ins.length }, scrollIntoView: true, userEvent: "input.dictation" });
    t.view.focus();
    return true;
  }
  const el = t.el;
  if (!el.isConnected) return false;
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? start;
  // campo de uma linha (título, busca): tudo numa linha só
  const flat = el instanceof HTMLInputElement ? text.replace(/\s*\n+\s*/g, " ").trim() : text;
  const ins = withSpace(el.value.slice(0, start), flat);
  el.focus();
  el.setRangeText(ins, start, end, "end");
  el.dispatchEvent(new Event("input", { bubbles: true })); // o React lê o valor novo
  return true;
}

function contextOf(t: Target): string {
  if (t?.kind === "cm") {
    const pos = t.view.state.selection.main.from;
    return t.view.state.doc.sliceString(Math.max(0, pos - 600), pos);
  }
  if (t?.kind === "input") return t.el.value.slice(Math.max(0, (t.el.selectionStart ?? 0) - 600), t.el.selectionStart ?? 0);
  return "";
}

/** Segurar o atalho por mais que isso e soltar termina o ditado (apertar e falar). */
const HOLD_MS = 600;

export function DictationProvider({ children }: { children: ReactNode }) {
  const active = useActiveNote();
  const activeRef = useRef(active);
  activeRef.current = active;
  const [state, setState] = useState<DictState>("idle");
  const stateRef = useRef(state);
  stateRef.current = state;
  const [startedAt, setStartedAt] = useState(0);
  const [last, setLast] = useState<Ctx["last"]>(null);
  const [error, setError] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const target = useRef<Target>(null);
  const keyStart = useRef(0); // quando o atalho foi apertado (0 = não está segurando)
  const stopAfterStart = useRef(false); // soltou o atalho enquanto o microfone ainda ligava

  useEvent<{ state: string }>("dictation:state", (ev) => {
    if (ev.state === "transcribing" || ev.state === "cleaning") setState(ev.state);
  });

  const set = (s: DictState) => {
    stateRef.current = s; // já vale para os eventos de teclado que chegam antes de re-renderizar
    setState(s);
  };

  const stop = useCallback(async () => {
    if (stateRef.current !== "recording") return;
    keyStart.current = 0;
    set("transcribing");
    const t = target.current;
    const a = activeRef.current;
    try {
      const res = await dictationApi.stop({
        note: a?.note.title ?? "",
        folder: a?.note.path.includes("/") ? a.note.path.slice(0, a.note.path.lastIndexOf("/")) : "",
        text: contextOf(t),
        target: targetKind(t),
      });
      let inserted = false;
      if (res.text) {
        inserted = insert(t, res.text);
        if (!inserted) await navigator.clipboard?.writeText(res.text).catch(() => {});
      }
      setLast({ ...res, inserted });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      set("idle");
    }
  }, []);

  const start = useCallback(
    async (via: "key" | "button") => {
      setError("");
      setLast(null);
      target.current = currentTarget();
      keyStart.current = via === "key" ? Date.now() : 0;
      stopAfterStart.current = false;
      set("starting");
      try {
        await dictationApi.start();
        setStartedAt(Date.now());
        set("recording");
        if (stopAfterStart.current) stop();
      } catch (e) {
        set("idle");
        setError(errorMessage(e));
        if (/faster-whisper|gravação/.test(errorMessage(e))) setSettingsOpen(true);
      }
    },
    [stop],
  );

  const toggle = useCallback(
    (via: "key" | "button" = "button") => {
      const s = stateRef.current;
      if (s === "idle") start(via);
      else if (s === "recording") stop();
    },
    [start, stop],
  );

  const cancel = useCallback(() => {
    if (stateRef.current !== "recording" && stateRef.current !== "starting") return;
    keyStart.current = 0;
    dictationApi.cancel().catch(() => {});
    set("idle");
  }, []);

  // atalho (KeymapLayer) e soltar depois de segurar
  useEffect(() => {
    const onCmd = (e: Event) => toggle(((e as CustomEvent).detail as "key" | "button") ?? "key");
    const onUp = (e: KeyboardEvent) => {
      if (!keyStart.current || !["d", "D", "Shift", "Control"].includes(e.key)) return;
      const held = Date.now() - keyStart.current >= HOLD_MS;
      keyStart.current = 0; // toque rápido: continua gravando até apertar de novo
      if (!held) return;
      if (stateRef.current === "recording") stop();
      else if (stateRef.current === "starting") stopAfterStart.current = true;
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (stateRef.current === "recording" || stateRef.current === "starting")) {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }
    };
    const onSettings = () => setSettingsOpen(true);
    window.addEventListener("notes-lab:dictation-settings", onSettings);
    window.addEventListener("notes-lab:dictate", onCmd);
    window.addEventListener("keyup", onUp, true);
    window.addEventListener("keydown", onEsc, true);
    return () => {
      window.removeEventListener("notes-lab:dictate", onCmd);
      window.removeEventListener("notes-lab:dictation-settings", onSettings);
      window.removeEventListener("keyup", onUp, true);
      window.removeEventListener("keydown", onEsc, true);
    };
  }, [toggle, stop, cancel]);

  // mensagens somem sozinhas
  useEffect(() => {
    if (!last || last.warning || !last.inserted) return;
    const t = setTimeout(() => setLast(null), 4000);
    return () => clearTimeout(t);
  }, [last]);

  return (
    <DictCtx.Provider
      value={{ state, startedAt, last, error, toggle, cancel, clearMessage: () => (setLast(null), setError("")), settingsOpen, setSettingsOpen }}
    >
      {children}
    </DictCtx.Provider>
  );
}
