// Divisão da área central, como no Obsidian: dois grupos de abas lado a lado,
// cada um com a própria barra de abas. O principal segue a rota do app; o
// dividido guarda as abas dele (com histórico). Arraste notas (da árvore) ou
// abas até a borda esquerda/direita para dividir, ou entre as barras de abas.
import { FileText, File, PanelLeft, PanelRight, Plus, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import { FileView } from "../pages/FilePage";
import { useActivePane, useSetActiveNote } from "../lib/activeNote";
import { formatCombo } from "../lib/commands";
import {
  splitItemOf,
  splitPath,
  usePersistent,
  useData,
  type SplitItem,
  type SplitSide,
  type SplitState,
  type SplitTab,
} from "../lib/data";
import { useTabs } from "../lib/tabs";
import NoteEditor from "./NoteEditor";
import StatusBar from "./StatusBar";
import TabBar from "./TabBar";
import { ContextMenu, type MenuItem } from "./ui";
import { WINDOW_CONTROLS_WIDTH } from "./WindowControls";

/** Tipo do arraste de itens da árvore do cofre (ver NotesTree). */
export const VAULT_DRAG = "text/x-vault-item";
/** Tipo do arraste das abas principais (ver TabBar). */
export const TAB_DRAG = "text/x-tab";
/** Tipo do arraste das abas do grupo dividido. */
export const SPLIT_TAB_DRAG = "text/x-split-tab";

const MAX_HISTORY = 50;
const newKey = () => Math.random().toString(36).slice(2, 10);
const curOf = (t: SplitTab) => t.history[t.index] ?? "";

/** Ações do grupo dividido (abrir, mover abas entre os grupos, navegar). */
export function useSplitActions() {
  const { split, setSplit } = useData();
  const [, setPane] = useActivePane();
  const tabs = useTabs();
  const navigate = useNavigate();
  const { pathname } = useLocation();

  // tira a aba da área principal (ela "vai" para o outro grupo)
  const vacate = useCallback(
    (key: string) => {
      if (tabs.tabs.length > 1) tabs.close(key);
      else navigate("/");
    },
    [tabs, navigate],
  );

  /** Abre a rota numa aba do grupo dividido (cria o grupo se preciso). */
  const addTab = useCallback(
    (path: string, side?: SplitSide) => {
      setSplit((s) => {
        if (!s) {
          const t: SplitTab = { key: newKey(), history: [path], index: 0 };
          return { side: side ?? "right", tabs: [t], active: t.key };
        }
        const same = path ? s.tabs.find((t) => curOf(t) === path) : undefined;
        if (same) return { ...s, side: side ?? s.side, active: same.key };
        const t: SplitTab = { key: newKey(), history: [path], index: 0 };
        const i = s.tabs.findIndex((x) => x.key === s.active);
        const next = [...s.tabs];
        next.splice(i + 1, 0, t);
        return { ...s, side: side ?? s.side, tabs: next, active: t.key };
      });
      setPane("split");
    },
    [setSplit, setPane],
  );

  const moveTab = useCallback(
    (key: string, side?: SplitSide) => {
      const tab = tabs.tabs.find((t) => t.key === key);
      const path = tab ? tabs.current(tab) : "";
      if (!splitItemOf(path)) return false;
      addTab(path, side);
      vacate(key);
      return true;
    },
    [tabs, addTab, vacate],
  );

  const open = useCallback(
    (item: SplitItem, side?: SplitSide) => {
      const path = splitPath(item);
      // a nota que está aberta no meio: move a aba em vez de abrir duas vezes
      if (path === pathname) return moveTab(tabs.active, side);
      addTab(path, side);
      return true;
    },
    [pathname, tabs.active, moveTab, addTab],
  );

  const closeTab = useCallback(
    (key: string) => {
      setSplit((s) => {
        if (!s) return s;
        const i = s.tabs.findIndex((t) => t.key === key);
        const rest = s.tabs.filter((t) => t.key !== key);
        if (rest.length === 0) return null;
        const active = s.active === key ? rest[Math.min(i, rest.length - 1)].key : s.active;
        return { ...s, tabs: rest, active };
      });
    },
    [setSplit],
  );

  /** Leva a aba do grupo dividido para as abas principais. */
  const toMain = useCallback(
    (key: string) => {
      const t = split?.tabs.find((x) => x.key === key);
      if (!t) return;
      closeTab(key);
      const path = curOf(t);
      if (path) tabs.openNewTab(path);
      setPane("main");
    },
    [split, closeTab, tabs, setPane],
  );

  const update = useCallback(
    (fn: (s: SplitState) => SplitState) => setSplit((s) => (s ? fn(s) : s)),
    [setSplit],
  );

  /** Navega na aba ativa do grupo dividido (vira histórico dela). */
  const go = useCallback(
    (path: string) =>
      update((s) => ({
        ...s,
        tabs: s.tabs.map((t) => {
          if (t.key !== s.active || curOf(t) === path) return t;
          const history = [...t.history.slice(0, t.index + 1), path].slice(-MAX_HISTORY);
          return { ...t, history, index: history.length - 1 };
        }),
      })),
    [update],
  );

  const step = useCallback(
    (delta: number) =>
      update((s) => ({
        ...s,
        tabs: s.tabs.map((t) => {
          if (t.key !== s.active) return t;
          const index = t.index + delta;
          return index < 0 || index >= t.history.length ? t : { ...t, index };
        }),
      })),
    [update],
  );

  return {
    open,
    addTab,
    moveTab,
    closeTab,
    toMain,
    go,
    back: () => step(-1),
    forward: () => step(1),
    setActive: (key: string) => update((s) => ({ ...s, active: key })),
    setSide: (side: SplitSide) => update((s) => ({ ...s, side })),
    reorder: (from: string, to: string) =>
      update((s) => {
        const a = s.tabs.findIndex((t) => t.key === from);
        const b = s.tabs.findIndex((t) => t.key === to);
        if (a < 0 || b < 0 || a === b) return s;
        const next = [...s.tabs];
        const [x] = next.splice(a, 1);
        next.splice(b, 0, x);
        return { ...s, tabs: next };
      }),
    close: () => {
      setSplit(null);
      setPane("main");
    },
  };
}

/**
 * A área central: o grupo principal (barra de abas + rota) e, se houver, o
 * grupo dividido ao lado. Aceita arrastar notas e abas para as bordas (o
 * realce mostra o lado). No meio, o arraste segue para a nota (ex.: soltar um
 * anexo da árvore dentro dela).
 */
export function SplitArea({ children }: { children: ReactNode }) {
  const { split, setSplit, files, notes, rightOpen } = useData();
  const actions = useSplitActions();
  const [pane, setPane] = useActivePane();
  const setActiveNote = useSetActiveNote();
  const { pathname } = useLocation();
  const ref = useRef<HTMLDivElement>(null);
  const [zone, setZone] = useState<SplitSide | null>(null);

  useEffect(() => {
    const reset = () => setZone(null);
    window.addEventListener("dragend", reset);
    window.addEventListener("drop", reset);
    return () => {
      window.removeEventListener("dragend", reset);
      window.removeEventListener("drop", reset);
    };
  }, []);

  // sem grupo dividido, o foco é do principal
  useEffect(() => {
    if (!split && pane === "split") setPane("main");
  }, [split, pane, setPane]);

  // o grupo com foco sem nota aberta (início, grafo, PDF…): o painel direito não mostra nota
  const splitPathNow = split ? curOf(split.tabs.find((t) => t.key === split.active) ?? split.tabs[0]) : "";
  useEffect(() => {
    const path = pane === "split" ? splitPathNow : pathname;
    if (!path.startsWith("/note/") || (pane === "split" && path === pathname)) setActiveNote(null);
  }, [pane, splitPathNow, pathname, setActiveNote]);

  // notas excluídas: fecha as abas do grupo dividido que estavam nelas
  useEffect(() => {
    if (!split || notes.length === 0) return;
    const ids = new Set(notes.map((n) => n.id));
    const gone = (t: SplitTab) => {
      const m = curOf(t).match(/^\/note\/(.+)$/);
      return !!m && !ids.has(m[1]);
    };
    if (!split.tabs.some(gone)) return;
    setSplit((s) => {
      if (!s) return s;
      const rest = s.tabs.filter((t) => !gone(t));
      if (rest.length === 0) return null;
      return { ...s, tabs: rest, active: rest.some((t) => t.key === s.active) ? s.active : rest[0].key };
    });
  }, [notes]); // eslint-disable-line react-hooks/exhaustive-deps

  const accepts = (dt: DataTransfer | null) =>
    !!dt && (dt.types.includes(VAULT_DRAG) || dt.types.includes(TAB_DRAG) || dt.types.includes(SPLIT_TAB_DRAG));
  const zoneAt = (x: number, y: number): SplitSide | null => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || y < r.top + 40) return null; // na faixa das barras de abas valem os drops delas
    const edge = Math.max(80, Math.min(r.width * 0.25, 280));
    if (x < r.left + edge) return "left";
    if (x > r.right - edge) return "right";
    return null;
  };

  const drop = (dt: DataTransfer, side: SplitSide) => {
    const tab = dt.getData(TAB_DRAG);
    if (tab) return actions.moveTab(tab, side);
    if (dt.getData(SPLIT_TAB_DRAG)) return actions.setSide(side);
    try {
      const d = JSON.parse(dt.getData(VAULT_DRAG)) as { kind: "note"; id: string } | { kind: "path"; path: string };
      if (d.kind === "note") return actions.open({ kind: "note", id: d.id }, side);
      if (files.includes(d.path)) return actions.open({ kind: "file", rel: d.path }, side);
    } catch {
      // arraste sem dados reconhecíveis
    }
    return false;
  };

  const leftSplit = split?.side === "left";
  const rightSplit = split?.side === "right";

  return (
    <div
      ref={ref}
      data-split-area
      className="relative flex min-h-0 flex-1"
      onDragOverCapture={(e) => {
        if (!accepts(e.dataTransfer)) return;
        const z = zoneAt(e.clientX, e.clientY);
        setZone(z);
        if (!z) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
      }}
      onDragLeave={(e) => {
        if (!ref.current?.contains(e.relatedTarget as Node | null)) setZone(null);
      }}
      onDropCapture={(e) => {
        if (!accepts(e.dataTransfer)) return;
        const z = zoneAt(e.clientX, e.clientY);
        setZone(null);
        if (!z) return;
        e.preventDefault();
        e.stopPropagation();
        drop(e.dataTransfer, z);
      }}
    >
      {leftSplit && <SplitGroup rightOpen={rightOpen} />}
      <div
        className="relative flex min-w-0 flex-1 flex-col"
        data-main-group
        onMouseDownCapture={() => pane !== "main" && setPane("main")}
        onFocusCapture={() => pane !== "main" && setPane("main")}
      >
        <TabBar leftEdge={!leftSplit} rightEdge={!rightSplit} focused={!split || pane === "main"} />
        <div className="relative min-h-0 flex-1">{children}</div>
      </div>
      {rightSplit && <SplitGroup rightOpen={rightOpen} />}
      <StatusBar />
      {zone && (
        <div
          className={`pointer-events-none absolute top-10 bottom-0 z-40 flex w-1/2 items-center justify-center border-2 border-violet-500/60 bg-violet-500/15 ${
            zone === "left" ? "left-0" : "right-0"
          }`}
        >
          <span className="rounded-md bg-zinc-900/90 px-3 py-1.5 text-xs text-zinc-200 shadow">
            {split ? (split.side === zone ? "Abrir neste grupo" : "Passar o grupo para cá") : zone === "left" ? "Dividir à esquerda" : "Dividir à direita"}
          </span>
        </div>
      )}
    </div>
  );
}

/** O grupo dividido: barra de abas própria e o conteúdo da aba ativa. */
function SplitGroup({ rightOpen }: { rightOpen: boolean }) {
  const { split, notes, setLeftOpen, setRightOpen, leftOpen } = useData();
  const actions = useSplitActions();
  const [pane, setPane] = useActivePane();
  const { pathname } = useLocation();
  const [width, setWidth] = usePersistent("split.width", Math.round(window.innerWidth * 0.36));
  const [dragging, setDragging] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [overBar, setOverBar] = useState(false);
  if (!split) return null;
  const { side } = split;
  const tab = split.tabs.find((t) => t.key === split.active) ?? split.tabs[0];
  const path = curOf(tab);
  const item = splitItemOf(path);
  const focused = pane === "split";

  const titleOf = (p: string) => {
    const it = splitItemOf(p);
    if (!it) return "Nova aba";
    return it.kind === "note" ? (notes.find((n) => n.id === it.id)?.title ?? "Nota") : it.rel.split("/").pop()!;
  };

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    const max = (e.currentTarget.parentElement?.parentElement?.clientWidth ?? window.innerWidth) - 320;
    const move = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      setWidth(Math.min(max, Math.max(260, startW + (side === "left" ? dx : -dx))));
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const nav = {
    back: actions.back,
    forward: actions.forward,
    canBack: tab.index > 0,
    canForward: tab.index < tab.history.length - 1,
  };

  return (
    <section
      className={`ob-border relative flex shrink-0 flex-col ${side === "left" ? "border-r" : "border-l"}`}
      style={{ width }}
      data-split-pane={side}
      onMouseDownCapture={() => pane !== "split" && setPane("split")}
      onFocusCapture={() => pane !== "split" && setPane("split")}
    >
      <div
        onMouseDown={startResize}
        className={`absolute inset-y-0 z-20 w-1 cursor-col-resize hover:bg-violet-500/40 ${side === "left" ? "-right-0.5" : "-left-0.5"}`}
      />
      {/* barra de abas do grupo, igual à principal */}
      <div
        className={`ob-bg-2 drag-region flex h-10 shrink-0 items-end gap-0 px-1 ${overBar ? "bg-violet-500/10" : ""}`}
        style={{ paddingRight: side === "right" && !rightOpen ? WINDOW_CONTROLS_WIDTH + 4 : undefined }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes(TAB_DRAG) || e.dataTransfer.types.includes(VAULT_DRAG)) {
            e.preventDefault();
            setOverBar(true);
          }
        }}
        onDragLeave={() => setOverBar(false)}
        onDrop={(e) => {
          setOverBar(false);
          const key = e.dataTransfer.getData(TAB_DRAG);
          if (key) {
            e.preventDefault();
            actions.moveTab(key);
            return;
          }
          try {
            const d = JSON.parse(e.dataTransfer.getData(VAULT_DRAG)) as { kind: "note"; id: string } | { kind: "path"; path: string };
            e.preventDefault();
            if (d.kind === "note") actions.open({ kind: "note", id: d.id });
            else actions.open({ kind: "file", rel: d.path });
          } catch {
            // ignora
          }
        }}
      >
        {side === "left" && (
          <div className="flex h-full shrink-0 items-center">
            <button className="ob-icon p-1.5" onClick={() => setLeftOpen((o) => !o)} title={`${leftOpen ? "Esconder" : "Mostrar"} a barra esquerda (${formatCombo("Ctrl+B")})`}>
              <PanelLeft className="size-4" />
            </button>
          </div>
        )}
        <div className="flex h-full min-w-0 flex-1 items-end gap-0.5 overflow-x-auto pl-1">
          {split.tabs.map((t) => {
            const p = curOf(t);
            const active = t.key === split.active;
            const it = splitItemOf(p);
            return (
              <div
                key={t.key}
                draggable
                onDragStart={(e) => {
                  setDragging(t.key);
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData(SPLIT_TAB_DRAG, t.key);
                }}
                onDragEnd={() => setDragging(null)}
                onDragOver={(e) => dragging && e.preventDefault()}
                onDrop={(e) => {
                  if (!dragging) return;
                  e.preventDefault();
                  e.stopPropagation();
                  actions.reorder(dragging, t.key);
                  setDragging(null);
                }}
                onClick={() => actions.setActive(t.key)}
                onAuxClick={(e) => e.button === 1 && actions.closeTab(t.key)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenu({
                    x: e.clientX,
                    y: e.clientY,
                    items: [
                      {
                        label: "Levar para o outro grupo",
                        icon: side === "left" ? <PanelRight className="size-3.5" /> : <PanelLeft className="size-3.5" />,
                        disabled: !p,
                        onClick: () => actions.toMain(t.key),
                      },
                      {
                        label: side === "left" ? "Passar o grupo para a direita" : "Passar o grupo para a esquerda",
                        onClick: () => actions.setSide(side === "left" ? "right" : "left"),
                      },
                      "sep",
                      { label: "Fechar", icon: <X className="size-3.5" />, onClick: () => actions.closeTab(t.key) },
                      { label: "Fechar o grupo", onClick: actions.close },
                    ],
                  });
                }}
                title={titleOf(p)}
                className={`ob-tab group relative flex h-8 max-w-56 min-w-28 shrink-0 cursor-pointer items-center gap-1.5 rounded-t-md pr-1 pl-2.5 text-[12.5px] ${
                  active ? "active" : ""
                } ${active && !focused ? "unfocused" : ""} ${dragging === t.key ? "opacity-50" : ""}`}
              >
                {it?.kind === "file" ? <File className="size-3.5 shrink-0" /> : <FileText className="size-3.5 shrink-0" />}
                <span className="min-w-0 flex-1 truncate">{titleOf(p)}</span>
                <button
                  onClick={(e) => (e.stopPropagation(), actions.closeTab(t.key))}
                  className={`rounded p-0.5 text-zinc-500 hover:bg-[var(--ob-active)] hover:text-zinc-100 ${active ? "" : "opacity-0 group-hover:opacity-100"}`}
                  title="Fechar"
                >
                  <X className="size-3" />
                </button>
              </div>
            );
          })}
          <button className="ob-icon mb-1 ml-0.5 shrink-0 p-1" onClick={() => actions.addTab("")} title="Nova aba neste grupo">
            <Plus className="size-4" />
          </button>
        </div>
        {side === "right" && (
          <div className="flex h-full shrink-0 items-center">
            <button className="ob-icon p-1.5" onClick={() => setRightOpen((o) => !o)} title={`${rightOpen ? "Esconder" : "Mostrar"} o painel direito (${formatCombo("Ctrl+Alt+B")})`}>
              <PanelRight className="size-4" />
            </button>
          </div>
        )}
      </div>
      <div className="ob-bg min-h-0 flex-1 overflow-hidden">
        {!item ? (
          <NewTab onPick={(p) => actions.go(p)} />
        ) : path === pathname ? (
          <p className="p-6 text-sm text-zinc-500">Esta nota já está aberta no outro grupo.</p>
        ) : item.kind === "note" ? (
          notes.length === 0 || notes.some((n) => n.id === item.id) ? (
            <NoteEditor
              key={item.id}
              id={item.id}
              split
              nav={nav}
              onOpenNote={(id) => actions.go(`/note/${id}`)}
              onDeleted={() => actions.closeTab(tab.key)}
            />
          ) : (
            <p className="p-6 text-sm text-zinc-500">A nota não existe mais.</p>
          )
        ) : (
          <FileView key={item.rel} rel={item.rel} />
        )}
      </div>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </section>
  );
}

/** Aba nova do grupo dividido: escolher uma nota ou arquivo do cofre. */
function NewTab({ onPick }: { onPick: (path: string) => void }) {
  const { notes, files } = useData();
  const [q, setQ] = useState("");
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    const ns = notes
      .filter((n) => !s || (n.title + " " + n.path).toLowerCase().includes(s))
      .map((n) => ({ key: n.id, label: n.title, sub: n.path, path: `/note/${n.id}`, file: false }));
    const fs = s
      ? files
          .filter((f) => f.toLowerCase().includes(s))
          .map((f) => ({ key: f, label: f.split("/").pop()!, sub: f, path: splitPath({ kind: "file", rel: f }), file: true }))
      : [];
    return [...ns, ...fs].slice(0, 60);
  }, [notes, files, q]);
  return (
    <div className="mx-auto flex h-full max-w-md flex-col px-6 pt-16">
      <div className="ob-border flex items-center gap-2 rounded-md border bg-[var(--ob-bg-2)] px-2.5">
        <Search className="size-4 text-zinc-500" />
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && list[0] && onPick(list[0].path)}
          placeholder="Abrir nota ou arquivo…"
          className="h-9 flex-1 bg-transparent text-sm outline-none placeholder:text-zinc-600"
        />
      </div>
      <div className="mt-2 min-h-0 flex-1 overflow-y-auto pb-6">
        {list.map((it) => (
          <button
            key={it.key}
            onClick={() => onPick(it.path)}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm text-zinc-300 hover:bg-[var(--ob-hover)]"
          >
            {it.file ? <File className="size-3.5 shrink-0 text-zinc-500" /> : <FileText className="size-3.5 shrink-0 text-zinc-500" />}
            <span className="truncate">{it.label}</span>
            <span className="ml-auto truncate text-xs text-zinc-600">{it.sub}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
