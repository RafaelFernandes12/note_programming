import { CornerDownLeft, FilePlus2, Keyboard, RotateCcw, Search } from "lucide-react";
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
import { Button, Modal } from "./ui";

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
        <div className="fixed right-4 bottom-4 z-50 rounded-lg bg-red-500/20 px-3 py-2 text-sm text-red-200" onClick={() => setError("")}>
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
    <Modal title="Abrir nota" onClose={onClose} top>
      <div className="p-3">
        <div className="flex items-center gap-2 rounded-md border border-zinc-700 bg-zinc-950 px-2">
          <Search className="size-4 text-zinc-500" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              nav.onKey(e);
              if (e.key === "Enter") {
                e.preventDefault();
                pick(e.shiftKey ? "beside" : e.ctrlKey || e.metaKey ? "tab" : "same");
              }
            }}
            placeholder="Título ou caminho… (#tag filtra)"
            className="h-9 w-full bg-transparent text-sm text-zinc-100 outline-none placeholder:text-zinc-600"
          />
        </div>
        <div className="mt-2 max-h-[55vh] overflow-y-auto">
          {list.map((n, i) => (
            <div
              key={n.id}
              ref={i === nav.sel ? itemRef : undefined}
              onMouseEnter={() => nav.setSel(i)}
              onClick={(e) => onOpen(n.id, e.ctrlKey ? "tab" : e.shiftKey ? "beside" : "same")}
              className={`cursor-pointer rounded px-2 py-1.5 ${i === nav.sel ? "bg-violet-500/20" : ""}`}
            >
              <div className="flex items-center gap-2">
                <span className="truncate text-sm text-zinc-100">{n.title}</span>
                {n.tags.slice(0, 4).map((t) => (
                  <span key={t} className="tag-chip text-[10px]">
                    #{t}
                  </span>
                ))}
              </div>
              <div className="truncate text-[11px] text-zinc-500">
                {envById.get(n.envId)?.name} · {n.path}
              </div>
            </div>
          ))}
          {canCreate && (
            <div
              ref={nav.sel === list.length ? itemRef : undefined}
              onMouseEnter={() => nav.setSel(list.length)}
              onClick={() => onCreate(q.trim(), "same")}
              className={`flex cursor-pointer items-center gap-2 rounded px-2 py-2 text-sm text-violet-200 ${nav.sel === list.length ? "bg-violet-500/20" : ""}`}
            >
              <FilePlus2 className="size-4" /> Criar a nota “{q.trim()}”
            </div>
          )}
          {total === 0 && <p className="px-2 py-3 text-sm text-zinc-500">Nada encontrado.</p>}
        </div>
      </div>
      <div className="flex gap-4 border-t border-zinc-800 px-4 py-2 text-[11px] text-zinc-500">
        <span>
          <CornerDownLeft className="inline size-3" /> abrir
        </span>
        <span>Ctrl+Enter nova aba</span>
        <span>Shift+Enter ao lado</span>
        <span>↑↓ ou Ctrl+J/K navegar</span>
      </div>
    </Modal>
  );
}

function Keys({ keys }: { keys: string[] }) {
  return (
    <span className="flex shrink-0 gap-1">
      {keys.map((k) => (
        <kbd key={k} className="rounded border border-zinc-700 bg-zinc-800 px-1.5 py-0.5 font-sans text-[10px] text-zinc-300">
          {formatCombo(k)}
        </kbd>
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
  return (
    <Modal title="Comandos" onClose={onClose} top>
      <div className="p-3">
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            nav.onKey(e);
            if (e.key === "Enter" && list[nav.sel]) onRun(list[nav.sel].id);
          }}
          placeholder="Digite um comando…"
          className="h-9 w-full rounded-md border border-zinc-700 bg-zinc-950 px-2 text-sm text-zinc-100 outline-none placeholder:text-zinc-600"
        />
        <div className="mt-2 max-h-[55vh] overflow-y-auto">
          {list.map((c, i) => (
            <div
              key={c.id}
              onMouseEnter={() => nav.setSel(i)}
              onClick={() => onRun(c.id)}
              className={`flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm ${i === nav.sel ? "bg-violet-500/20 text-zinc-100" : "text-zinc-300"}`}
            >
              <span className="w-20 shrink-0 text-[11px] text-zinc-500">{c.group}</span>
              <span className="min-w-0 flex-1 truncate">{c.label}</span>
              <Keys keys={keysOf(c)} />
            </div>
          ))}
        </div>
      </div>
    </Modal>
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
  const owner = (combo: string, except: string) => COMMANDS.find((c) => c.id !== except && keysOf(c).includes(combo));

  useEffect(() => {
    recording.current = editing !== null;
    if (!editing) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") return setEditing(null);
      if (e.key === "Backspace" && !e.ctrlKey && !e.altKey) {
        setKeys(editing, []);
        return setEditing(null);
      }
      const combo = comboFromEvent(e);
      if (!combo) return;
      setKeys(editing, [combo]);
      setEditing(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      recording.current = false;
    };
  }, [editing, recording, setKeys]);

  const groups = [...new Set(COMMANDS.map((c) => c.group))];
  return (
    <Modal
      wide
      title={
        <span className="flex items-center gap-2">
          <Keyboard className="size-4" /> Atalhos de teclado
        </span>
      }
      onClose={() => (editing ? setEditing(null) : onClose())}
      footer={
        <>
          <span className="mr-auto self-center text-xs text-zinc-500">
            Ctrl+1…9 vai para a aba N. Na árvore: ↑↓ navegam, → abre pasta, ← fecha/volta, Enter abre (Ctrl+Enter nova aba).
          </span>
          <Button variant="ghost" onClick={() => reset()}>
            <RotateCcw className="size-3.5" /> Restaurar todos
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-x-8 p-4">
        {groups.map((g) => (
          <section key={g} className="mb-4">
            <h3 className="mb-1 text-xs font-medium tracking-wide text-zinc-500 uppercase">{g}</h3>
            {COMMANDS.filter((c) => c.group === g).map((c) => {
              const keys = keysOf(c);
              const conflict = keys.map((k) => owner(k, c.id)).find(Boolean);
              return (
                <div key={c.id} className="flex items-center gap-2 border-b border-zinc-800/60 py-1.5 text-sm">
                  <span className="min-w-0 flex-1 truncate text-zinc-300" title={c.label}>
                    {c.label}
                    {conflict && <span className="ml-1 text-[10px] text-amber-400">(também em “{conflict.label}”)</span>}
                  </span>
                  {editing === c.id ? (
                    <span className="animate-pulse rounded bg-violet-500/20 px-2 py-0.5 text-xs text-violet-200">aperte as teclas… (Esc cancela, ⌫ remove)</span>
                  ) : (
                    <button onClick={() => setEditing(c.id)} title="Clique para mudar" className="rounded px-1 hover:bg-zinc-800">
                      {keys.length ? <Keys keys={keys} /> : <span className="text-xs text-zinc-600">sem atalho</span>}
                    </button>
                  )}
                  {keys.join() !== c.keys.join() && (
                    <button onClick={() => reset(c.id)} title="Restaurar o padrão" className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200">
                      <RotateCcw className="size-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </section>
        ))}
      </div>
    </Modal>
  );
}
