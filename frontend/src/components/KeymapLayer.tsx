import { CornerDownLeft, FilePlus2, Keyboard, RotateCcw, Search, Plus, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMatch, useNavigate } from "react-router";
import { errorMessage, notesApi } from "../lib/api";
import { COMMANDS, comboFromEvent, formatCombo, type BlockAction, type CommandDef } from "../lib/commands";
import { folderOf, useData, usePersistent } from "../lib/data";
import { useSplitActions } from "./SplitView";
import { useActivePane } from "../lib/activeNote";
import { syncApi } from "../lib/sync";
import { FORMAT, runFormat } from "../lib/mdFormat";
import { EditorView } from "@codemirror/view";
import { useTabs } from "../lib/tabs";
import type { NoteSummary } from "../lib/types";
import { Button, EnvIcon, StatusDot } from "./ui";

export type OpenMode = "same" | "tab" | "beside";

const emit = (name: string) => window.dispatchEvent(new Event(name));
const block = (detail: BlockAction) => window.dispatchEvent(new CustomEvent("notes-lab:block", { detail }));

// combinações que os editores (CodeMirror) e campos de texto usam: ali não são atalhos do app
const EDITOR_KEYS = new Set(["Ctrl+[", "Ctrl+]", "Ctrl+/", "Alt+ArrowLeft", "Alt+ArrowRight"]);

/** Atalhos globais, paleta de comandos, busca rápida de notas e configuração dos atalhos. */
export default function KeymapLayer() {
  const data = useData();
  const tabs = useTabs();
  const navigate = useNavigate();
  const split = useSplitActions();
  const [pane] = useActivePane();
  // atalhos de abas valem para o grupo com foco (como no Obsidian)
  const inSplit = pane === "split" && !!data.split;
  const splitNext = (delta: number) => {
    const s = data.split;
    if (!s) return;
    const i = s.tabs.findIndex((t) => t.key === s.active);
    split.setActive(s.tabs[(i + delta + s.tabs.length) % s.tabs.length].key);
  };
  const noteId = useMatch("/note/:id")?.params.id;
  const [overrides, setOverrides] = usePersistent<Record<string, string[]>>("keymap.overrides", {});
  const [switcher, setSwitcher] = useState(false);
  const [palette, setPalette] = useState(false);
  const [settings, setSettings] = useState(false);
  const [error, setError] = useState("");
  const recording = useRef(false);

  const keysOf = (c: CommandDef) => overrides[c.id] ?? c.keys;
  const byCombo = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of COMMANDS) if (c.group !== "Formatação") for (const k of overrides[c.id] ?? c.keys) if (!m.has(k)) m.set(k, c.id);
    return m;
  }, [overrides]);
  // formatação: só com o cursor num bloco de texto (lá vence os atalhos do app, como no Obsidian)
  const fmtByCombo = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of COMMANDS) if (c.group === "Formatação" && FORMAT[c.id]) for (const k of overrides[c.id] ?? c.keys) if (!m.has(k)) m.set(k, c.id);
    return m;
  }, [overrides]);

  const currentNote = () => data.notes.find((n) => n.id === noteId);

  const newNote = async () => {
    const cur = currentNote();
    try {
      // na mesma pasta e no mesmo ambiente da nota aberta
      const n = await notesApi.create(cur ? folderOf(cur.path) : "", "Sem título", cur && !cur.envMissing ? cur.envId : "");
      tabs.openNewTab(`/note/${n.id}`);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const open = (id: string, mode: OpenMode) => {
    if (mode === "tab") tabs.openNewTab(`/note/${id}`);
    else if (mode === "beside" && noteId && id !== noteId) data.openSide({ kind: "note", id });
    else navigate(`/note/${id}`);
  };

  const run: Record<string, () => void> = {
    quickOpen: () => setSwitcher(true),
    palette: () => setPalette(true),
    search: () => {
      data.setLeftOpen(true);
      setTimeout(() => emit("notes-lab:focus-search"), 30);
    },
    back: () => (inSplit ? split.back() : tabs.back()),
    forward: () => (inSplit ? split.forward() : tabs.forward()),
    home: () => navigate("/"),
    graph: () => navigate("/graph"),
    claude: () => {
      if (noteId) {
        data.setRightOpen(true);
        data.setSideActive("claude");
      } else navigate("/claude");
      setTimeout(() => emit("notes-lab:focus-claude"), 80);
    },
    claudeTerminal: () => data.openHostTerminal("claude"),
    envs: () => navigate("/envs"),
    newTab: () => {
      tabs.openNewTab("/");
      setTimeout(() => setSwitcher(true), 60);
    },
    closeTab: () => (inSplit ? split.closeTab(data.split!.active) : tabs.close(tabs.active)),
    reopenTab: tabs.reopen,
    nextTab: () => (inSplit ? splitNext(1) : tabs.next(1)),
    prevTab: () => (inSplit ? splitNext(-1) : tabs.next(-1)),
    splitRight: () => void split.moveTab(tabs.active, "right"),
    splitLeft: () => void split.moveTab(tabs.active, "left"),
    splitBack: () => {
      if (data.split) split.toMain(data.split.active);
    },
    splitClose: split.close,
    newNote,
    focusNote: () => emit("notes-lab:focus-note"),
    runAll: () => emit("notes-lab:run-all"),
    addTag: () => emit("notes-lab:add-tag"),
    blockText: () => block({ action: "insert", type: "markdown", where: "below" }),
    blockCode: () => block({ action: "insert", type: "code", where: "below" }),
    blockDrawing: () => block({ action: "insert", type: "drawing", where: "below" }),
    blockImage: () => block({ action: "insert", type: "image", where: "below" }),
    blockTextAbove: () => block({ action: "insert", type: "markdown", where: "above" }),
    blockCodeAbove: () => block({ action: "insert", type: "code", where: "above" }),
    blockDrawingAbove: () => block({ action: "insert", type: "drawing", where: "above" }),
    blockImageAbove: () => block({ action: "insert", type: "image", where: "above" }),
    blockUp: () => block({ action: "move", delta: -1 }),
    blockDown: () => block({ action: "move", delta: 1 }),
    toggleLeft: () => data.setLeftOpen((o) => !o),
    toggleRight: () => data.setRightOpen((o) => !o),
    toggleTerminal: () => {
      if (data.terminals.length > 0) return data.setTerminalOpen(!data.terminalOpen);
      const n = currentNote();
      if (n) data.openTerminal(n.envId, folderOf(`/workspace/notes/${n.path}`));
      else if (data.defaultEnv) data.openTerminal(data.defaultEnv.id, "/workspace/notes");
    },
    focusTree: () => {
      data.setLeftOpen(true);
      emit("notes-lab:show-files");
      setTimeout(() => emit("notes-lab:focus-tree"), 80);
    },
    panelFiles: () => (data.setRightOpen(true), data.setSideActive("files")),
    panelChanges: () => (data.setRightOpen(true), data.setSideActive("changes")),
    panelLinks: () => (data.setRightOpen(true), data.setSideActive("links")),
    shortcuts: () => setSettings(true),
    ...Object.fromEntries(Object.keys(FORMAT).map((id) => [id, () => void runFormat(id)])),
    toggleFormatBar: () => emit("notes-lab:toggle-format-bar"),
    cardQuestion: () => window.dispatchEvent(new CustomEvent("notes-lab:card", { detail: "front" })),
    cardAnswer: () => window.dispatchEvent(new CustomEvent("notes-lab:card", { detail: "back" })),
    generateCards: () => window.dispatchEvent(new CustomEvent("notes-lab:generate-cards")),
    cards: () => navigate("/cards"),
    panelGraph: () => (data.setRightOpen(true), data.setSideActive("graph")),
    dictate: () => window.dispatchEvent(new CustomEvent("notes-lab:dictate", { detail: "key" })),
    dictationSettings: () => window.dispatchEvent(new CustomEvent("notes-lab:dictation-settings")),
    sync: () => emit("notes-lab:sync-open"),
    syncNow: () => {
      syncApi.syncNow().catch(() => emit("notes-lab:sync-open")); // sem repositório: abre a configuração
    },
  };
  const runRef = useRef(run);
  runRef.current = run;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (recording.current) return;
      const combo = comboFromEvent(e);
      if (!combo) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest?.(".excalidraw, .nl-modal")) return; // Excalidraw e janelas (busca, paleta) têm as próprias teclas
      const inTerm = !!t?.closest?.(".xterm, .vnc-screen"); // teclas vão para o shell / a VM
      const inEditor = !!t?.closest?.(".cm-editor, input, textarea, select");
      const md = t?.closest?.(".md-live .cm-editor") as HTMLElement | null;
      const fid = md && fmtByCombo.get(combo);
      if (md && fid) {
        e.preventDefault();
        e.stopPropagation();
        runFormat(fid, EditorView.findFromDOM(md));
        return;
      }
      if (/^Ctrl\+[1-9]$/.test(combo) && !inTerm) {
        e.preventDefault();
        e.stopPropagation();
        tabs.goTo(+combo.slice(5));
        return;
      }
      const id = byCombo.get(combo);
      if (!id) return;
      if (e.repeat && id === "dictate") {
        e.preventDefault(); // segurando o atalho do ditado: só o primeiro aperto conta
        return;
      }
      if (inTerm && !/Tab|Page|`/.test(combo)) return;
      if (inEditor && EDITOR_KEYS.has(combo)) return;
      e.preventDefault();
      e.stopPropagation();
      runRef.current[id]?.();
    };
    const onCmd = (e: Event) => runRef.current[(e as CustomEvent<string>).detail]?.();
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("notes-lab:cmd", onCmd);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("notes-lab:cmd", onCmd);
    };
  }, [byCombo, fmtByCombo, tabs]);

  return (
    <>
      {error && (
        <div role="alert" className="fixed right-4 bottom-4 z-50 rounded-lg bg-red-soft px-3.5 py-2.5 text-[13px] text-red" onClick={() => setError("")}>
          {error}
        </div>
      )}
      {switcher && (
        <QuickSwitcher
          recent={tabs.recentNotes()}
          onClose={() => setSwitcher(false)}
          onOpen={(id, mode) => {
            setSwitcher(false);
            open(id, mode);
          }}
          onCreate={async (title, mode) => {
            setSwitcher(false);
            const cur = currentNote();
            try {
              const n = await notesApi.create(cur ? folderOf(cur.path) : "", title, cur && !cur.envMissing ? cur.envId : "");
              open(n.id, mode);
            } catch (e) {
              setError(errorMessage(e));
            }
          }}
        />
      )}
      {palette && (
        <CommandPalette
          keysOf={keysOf}
          onClose={() => setPalette(false)}
          onRun={(id) => {
            setPalette(false);
            setTimeout(() => runRef.current[id]?.(), 0);
          }}
        />
      )}
      {settings && (
        <ShortcutSettings
          keysOf={keysOf}
          recording={recording}
          setKeys={(id, keys) => setOverrides((o) => ({ ...o, [id]: keys }))}
          reset={(id) =>
            setOverrides((o) => {
              if (!id) return {};
              const { [id]: _, ...rest } = o;
              return rest;
            })
          }
          onClose={() => setSettings(false)}
        />
      )}
    </>
  );
}

/** Pontua uma busca aproximada: as letras de q aparecem em ordem em s. -1 = não casa. */
export function fuzzy(q: string, s: string): number {
  q = q.toLowerCase();
  s = s.toLowerCase();
  if (!q) return 0;
  const direct = s.indexOf(q);
  if (direct >= 0) return 100 - direct + (direct === 0 || /[\s/_-]/.test(s[direct - 1]) ? 50 : 0);
  let score = 0;
  let si = 0;
  let streak = 0;
  for (const ch of q) {
    const i = s.indexOf(ch, si);
    if (i < 0) return -1;
    streak = i === si ? streak + 1 : 0;
    score += 1 + streak * 2 + (i === 0 || /[\s/_-]/.test(s[i - 1]) ? 3 : 0);
    si = i + 1;
  }
  return score;
}

function useListNav(count: number) {
  const [sel, setSel] = useState(0);
  useEffect(() => {
    setSel(0);
  }, [count]);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || (e.ctrlKey && e.key === "j") || (e.ctrlKey && e.key === "n")) {
      e.preventDefault();
      setSel((s) => Math.min(count - 1, s + 1));
    } else if (e.key === "ArrowUp" || (e.ctrlKey && e.key === "k") || (e.ctrlKey && e.key === "p")) {
      e.preventDefault();
      setSel((s) => Math.max(0, s - 1));
    }
  };
  return { sel, setSel, onKey };
}

/** Janela por cima, no alto (abrir nota, comandos): campo grande, lista e dicas de teclado. */
function Popup({ onClose, children, hints, label }: { onClose: () => void; children: React.ReactNode; hints: [string, string][]; label: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="nl-modal fixed inset-0 z-50 flex flex-col items-center bg-veil px-6 pt-[90px] pb-6" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="flex max-h-full w-full max-w-[700px] flex-col overflow-hidden rounded-xl border border-line-strong bg-bg shadow-2xl shadow-black/50"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {children}
        <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1 border-t border-line px-4 py-2.5 text-[12px] leading-[18px]">
          {hints.map(([k, t]) => (
            <span key={k} className="text-faint">
              <b className="font-semibold text-muted">{k}</b> {t}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function PopupInput(p: { value: string; onChange: (v: string) => void; onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void; placeholder: string; label: string }) {
  return (
    <div className="flex h-12 shrink-0 items-center border-b border-line px-[18px]">
      <input
        autoFocus
        value={p.value}
        onChange={(e) => p.onChange(e.target.value)}
        onKeyDown={p.onKeyDown}
        placeholder={p.placeholder}
        aria-label={p.label}
        className="h-full w-full bg-transparent text-[16px] leading-6 text-text caret-accent outline-none placeholder:text-faint"
      />
    </div>
  );
}

function QuickSwitcher({
  recent,
  onClose,
  onOpen,
  onCreate,
}: {
  recent: string[];
  onClose: () => void;
  onOpen: (id: string, mode: OpenMode) => void;
  onCreate: (title: string, mode: OpenMode) => void;
}) {
  const { notes, envById } = useData();
  const [q, setQ] = useState("");
  const list = useMemo(() => {
    const query = q.trim();
    if (!query) {
      const rank = new Map(recent.map((id, i) => [id, i]));
      return [...notes]
        .sort((a, b) => (rank.get(a.id) ?? 999) - (rank.get(b.id) ?? 999) || b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 50);
    }
    const words = query.split(/\s+/);
    const tagWords = words.filter((w) => w.startsWith("#")).map((w) => w.slice(1).toLowerCase());
    const text = words.filter((w) => !w.startsWith("#")).join(" ");
    const scored: [NoteSummary, number][] = [];
    for (const n of notes) {
      if (!tagWords.every((t) => n.tags.some((x) => x.toLowerCase() === t || x.toLowerCase().startsWith(t)))) continue;
      const s = text ? Math.max(fuzzy(text, n.title) * 2, fuzzy(text, n.path)) : 1;
      if (s >= 0) scored.push([n, s]);
    }
    return scored.sort((a, b) => b[1] - a[1]).slice(0, 50).map((x) => x[0]);
  }, [q, notes, recent]);
  const canCreate = q.trim() !== "" && !q.trim().startsWith("#") && !notes.some((n) => n.title.toLowerCase() === q.trim().toLowerCase());
  const total = list.length + (canCreate ? 1 : 0);
  const nav = useListNav(total);
  const itemRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    itemRef.current?.scrollIntoView({ block: "nearest" }); // não retornar: em navegadores novos é uma Promise
  }, [nav.sel]);

  const pick = (mode: OpenMode) => {
    if (nav.sel < list.length) onOpen(list[nav.sel].id, mode);
    else if (canCreate) onCreate(q.trim(), mode);
  };

  return (
    <Popup
      label="Abrir nota"
      onClose={onClose}
      hints={[
        ["↑↓", "navegar"],
        ["Enter", "abrir"],
        ["Ctrl Enter", "em nova aba"],
        ["Shift Enter", "ao lado"],
        ["Esc", "fechar"],
      ]}
    >
      <PopupInput
        value={q}
        onChange={setQ}
        label="Título ou caminho da nota"
        placeholder="Título ou caminho… (#tag filtra)"
        onKeyDown={(e) => {
          nav.onKey(e);
          if (e.key === "Enter") {
            e.preventDefault();
            pick(e.shiftKey ? "beside" : e.ctrlKey || e.metaKey ? "tab" : "same");
          }
        }}
      />
      <div role="listbox" className="min-h-0 overflow-y-auto p-2" style={{ maxHeight: "min(60vh, 520px)" }}>
        {list.map((n, i) => {
          const env = envById.get(n.envId);
          const folder = n.path.includes("/") ? n.path.slice(0, n.path.lastIndexOf("/")) : "";
          return (
            <div
              key={n.id}
              role="option"
              aria-selected={i === nav.sel}
              ref={i === nav.sel ? itemRef : undefined}
              onMouseEnter={() => nav.setSel(i)}
              onClick={(e) => onOpen(n.id, e.ctrlKey ? "tab" : e.shiftKey ? "beside" : "same")}
              className={`flex h-[46px] cursor-pointer items-center gap-3 rounded px-3 ${i === nav.sel ? "bg-hover" : ""}`}
            >
              <div className="flex min-w-0 flex-1 flex-col gap-px">
                <span className="truncate text-[15px] leading-5 text-text">{n.title}</span>
                {folder && <span className="truncate text-[12px] leading-[18px] text-faint">{folder}</span>}
              </div>
              {n.tags[0] && <span className="shrink-0 text-[12px] text-link">#{n.tags[0]}</span>}
              <span className="flex w-28 shrink-0 items-center gap-[7px]">
                {env && <EnvIcon kind={env.kind} className="size-3.5 text-muted" />}
                <span className="min-w-0 flex-1 truncate text-[13px] text-muted">{env?.name ?? n.envName}</span>
                {env && <StatusDot status={env.status} />}
              </span>
            </div>
          );
        })}
        {canCreate && (
          <div
            role="option"
            aria-selected={nav.sel === list.length}
            ref={nav.sel === list.length ? itemRef : undefined}
            onMouseEnter={() => nav.setSel(list.length)}
            onClick={() => onCreate(q.trim(), "same")}
            className={`flex h-[38px] cursor-pointer items-center gap-2.5 rounded px-3 text-[15px] text-text ${nav.sel === list.length ? "bg-hover" : ""}`}
          >
            <Plus className="size-4 text-muted" /> Criar a nota <b className="font-semibold">{q.trim()}</b>
          </div>
        )}
        {total === 0 && <p className="px-3 py-2 text-[13px] text-muted">Nada encontrado.</p>}
      </div>
    </Popup>
  );
}

/** Teclas de um atalho, uma por pastilha ("Ctrl" "Shift" "P"). */
function Keys({ keys }: { keys: string[] }) {
  return (
    <span className="flex shrink-0 gap-3">
      {keys.slice(0, 1).map((k) => (
        <span key={k} className="flex gap-1">
          {formatCombo(k)
            .split(" ")
            .map((part, i) => (
              <kbd key={i} className="flex h-5 items-center rounded bg-raise px-1.5 font-sans text-[12px] leading-4 text-muted">
                {part}
              </kbd>
            ))}
        </span>
      ))}
    </span>
  );
}

function CommandPalette({ keysOf, onClose, onRun }: { keysOf: (c: CommandDef) => string[]; onClose: () => void; onRun: (id: string) => void }) {
  const [q, setQ] = useState("");
  const list = useMemo(
    () =>
      COMMANDS.map((c) => [c, fuzzy(q, `${c.group} ${c.label}`)] as const)
        .filter(([, s]) => s >= 0)
        .sort((a, b) => (q ? b[1] - a[1] : 0))
        .map(([c]) => c),
    [q],
  );
  const nav = useListNav(list.length);
  const itemRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    itemRef.current?.scrollIntoView({ block: "nearest" });
  }, [nav.sel]);
  return (
    <Popup
      label="Paleta de comandos"
      onClose={onClose}
      hints={[
        ["↑↓", "navegar"],
        ["Enter", "usar"],
        ["Esc", "fechar"],
      ]}
    >
      <PopupInput
        value={q}
        onChange={setQ}
        label="Comando"
        placeholder="Digite um comando…"
        onKeyDown={(e) => {
          nav.onKey(e);
          if (e.key === "Enter" && list[nav.sel]) onRun(list[nav.sel].id);
        }}
      />
      <div role="listbox" className="min-h-0 overflow-y-auto p-2" style={{ maxHeight: "min(60vh, 520px)" }}>
        {list.map((c, i) => (
          <div
            key={c.id}
            role="option"
            aria-selected={i === nav.sel}
            ref={i === nav.sel ? itemRef : undefined}
            onMouseEnter={() => nav.setSel(i)}
            onClick={() => onRun(c.id)}
            className={`flex h-9 cursor-pointer items-center gap-1.5 rounded px-3 ${i === nav.sel ? "bg-hover" : ""}`}
          >
            <span className="min-w-0 flex-1 truncate text-[15px] leading-5 text-text">{c.label}</span>
            <span className="pr-2 text-[12px] text-faint">{c.group}</span>
            <Keys keys={keysOf(c)} />
          </div>
        ))}
        {list.length === 0 && <p className="px-3 py-2 text-[13px] text-muted">Nenhum comando.</p>}
      </div>
    </Popup>
  );
}

function ShortcutSettings({
  keysOf,
  recording,
  setKeys,
  reset,
  onClose,
}: {
  keysOf: (c: CommandDef) => string[];
  recording: React.RefObject<boolean>;
  setKeys: (id: string, keys: string[]) => void;
  reset: (id?: string) => void;
  onClose: () => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [group, setGroup] = useState<string>("");
  const body = useRef<HTMLDivElement>(null);
  // os de formatação só valem dentro do texto: não brigam com os do app
  const owner = (combo: string, except: string) => {
    const me = COMMANDS.find((c) => c.id === except);
    return COMMANDS.find((c) => c.id !== except && keysOf(c).includes(combo) && (c.group === "Formatação") === (me?.group === "Formatação"));
  };
  const keysOfRef = useRef(keysOf);
  keysOfRef.current = keysOf;

  // gravando: a próxima combinação vira um atalho a mais do comando
  useEffect(() => {
    recording.current = editing !== null;
    if (!editing) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") return setEditing(null);
      const combo = comboFromEvent(e);
      if (!combo) return;
      const cmd = COMMANDS.find((c) => c.id === editing);
      const cur = cmd ? keysOfRef.current(cmd) : [];
      setKeys(editing, cur.includes(combo) ? cur : [...cur, combo]);
      setEditing(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      recording.current = false;
    };
  }, [editing, recording, setKeys]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !recording.current && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, recording]);

  const groups = [...new Set(COMMANDS.map((c) => c.group))];
  const f = filter.trim().toLowerCase();
  const visible = (c: CommandDef) => !f || c.label.toLowerCase().includes(f) || keysOf(c).some((k) => formatCombo(k).toLowerCase().includes(f));
  const goTo = (g: string) => {
    setGroup(g);
    body.current?.querySelector(`[data-group="${g}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" });
  };

  return (
    <div className="nl-modal fixed inset-0 z-50 flex flex-col items-center bg-veil px-6 pt-[100px] pb-6" onMouseDown={() => (editing ? setEditing(null) : onClose())}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Atalhos de teclado"
        className="flex h-[700px] max-h-full w-full max-w-[960px] overflow-hidden rounded-xl border border-line-strong bg-bg shadow-2xl shadow-black/50"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <nav className="flex w-[210px] shrink-0 flex-col gap-0.5 border-r border-line bg-chrome px-2.5 py-5" aria-label="Grupos de atalhos">
          <p className="px-2.5 pb-2 text-[12px] leading-[18px] font-semibold text-faint">Atalhos</p>
          {groups.map((g) => (
            <button
              key={g}
              onClick={() => goTo(g)}
              className={`flex h-[30px] items-center rounded px-2.5 text-left text-[13px] ${group === g ? "bg-hover text-text" : "text-muted hover:bg-hover hover:text-text"}`}
            >
              {g}
            </button>
          ))}
        </nav>
        <div className="flex min-w-0 flex-1 flex-col pt-3.5 pr-4 pl-8">
          <div className="flex h-10 shrink-0 items-center gap-2">
            <label className="flex h-[30px] w-[260px] items-center gap-1.5 rounded-[5px] border border-line-strong bg-raise px-2 focus-within:border-accent">
              <Search className="size-3.5 shrink-0 text-muted" />
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filtrar atalhos"
                aria-label="Filtrar atalhos"
                className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-text outline-none placeholder:text-faint"
              />
            </label>
            <span className="flex-1" />
            <Button onClick={() => reset()}>Restaurar todos</Button>
            <button className="ob-icon" onClick={onClose} aria-label="Fechar">
              <X className="size-4" />
            </button>
          </div>
          <p className="shrink-0 pt-2.5 pb-[18px] text-[13px] leading-[18px] text-faint">
            Clique no + e aperte as teclas novas. Esc cancela. Ctrl+1…9 vai para a aba N; na árvore, as setas navegam e Enter abre.
          </p>
          <div ref={body} className="min-h-0 flex-1 overflow-y-auto pr-4 pb-6" style={{ scrollbarWidth: "thin" }}>
            {groups.map((g) => {
              const cmds = COMMANDS.filter((c) => c.group === g && visible(c));
              if (!cmds.length) return null;
              return (
                <section key={g} data-group={g} className="flex flex-col pb-[18px]">
                  <h3 className="pb-2 text-[15px] leading-5 font-semibold text-text">{g}</h3>
                  {cmds.map((c) => {
                    const keys = keysOf(c);
                    const conflict = keys.map((k) => owner(k, c.id)).find(Boolean);
                    return (
                      <div key={c.id} className="flex min-h-[38px] items-center gap-2 border-t border-line py-1">
                        <span className="min-w-0 flex-1 text-[14px] leading-[18px] text-text">
                          {c.label}
                          {conflict && <span className="ml-2 text-[12px] text-orange">também em “{conflict.label}”</span>}
                        </span>
                        {keys.map((k) => (
                          <span key={k} className="flex h-[22px] shrink-0 items-center gap-[5px] rounded bg-raise pr-1 pl-2 text-[12px] text-muted">
                            {formatCombo(k)}
                            <button onClick={() => setKeys(c.id, keys.filter((x) => x !== k))} className="flex size-4 items-center justify-center rounded hover:bg-hover hover:text-text" aria-label={`Remover ${formatCombo(k)}`}>
                              <X className="size-3" />
                            </button>
                          </span>
                        ))}
                        {editing === c.id ? (
                          <span className="animate-pulse rounded bg-accent-soft px-2 py-0.5 text-[12px] text-link">aperte as teclas…</span>
                        ) : (
                          <button onClick={() => setEditing(c.id)} className="ob-icon !h-6 !min-w-6 shrink-0" title="Adicionar atalho" aria-label={`Adicionar atalho para ${c.label}`}>
                            <Plus className="size-4" />
                          </button>
                        )}
                        {keys.join() !== c.keys.join() && (
                          <button onClick={() => reset(c.id)} title="Restaurar o padrão" aria-label="Restaurar o padrão" className="ob-icon !h-6 !min-w-6 shrink-0">
                            <RotateCcw className="size-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </section>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
