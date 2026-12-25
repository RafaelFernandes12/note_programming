import { Columns2, File, FileText, MessageSquare, House, Monitor, GitFork, PanelRight, Plus, Server, X, Layers } from "lucide-react";
import { useState } from "react";
import { WindowToggleMaximise } from "../../wailsjs/runtime/runtime";
import { WINDOW_CONTROLS_WIDTH } from "./WindowControls";
import { formatCombo } from "../lib/commands";
import { useData } from "../lib/data";
import { splitItemOf } from "../lib/data";
import { useTabs } from "../lib/tabs";
import { SPLIT_TAB_DRAG, TAB_DRAG, useSplitActions } from "./SplitView";
import { ContextMenu, type MenuItem } from "./ui";

/** Título e ícone de uma rota do app. */
function describe(path: string, titleOf: (id: string) => string | undefined, envName: (id: string) => string | undefined) {
  let m = path.match(/^\/note\/(.+)$/);
  if (m) return { icon: <FileText className="size-3.5 shrink-0" />, title: titleOf(m[1]) ?? "Nota" };
  m = path.match(/^\/screen\/(.+)$/);
  if (m) return { icon: <Monitor className="size-3.5 shrink-0" />, title: `Tela: ${envName(m[1]) ?? "VM"}` };
  m = path.match(/^\/file\/(.+)$/);
  if (m) return { icon: <File className="size-3.5 shrink-0" />, title: decodeURIComponent(m[1]).split("/").pop()! };
  if (path === "/claude") return { icon: <MessageSquare className="size-3.5 shrink-0" />, title: "Claude" };
  if (path === "/graph") return { icon: <GitFork className="size-3.5 shrink-0" />, title: "Grafo" };
  if (path === "/envs") return { icon: <Server className="size-3.5 shrink-0" />, title: "Ambientes" };
  if (path === "/cards") return { icon: <Layers className="size-3.5 shrink-0" />, title: "Cards do Anki" };
  return { icon: <House className="size-3.5 shrink-0" />, title: "Início" };
}

function toggleMax() {
  try {
    WindowToggleMaximise();
  } catch {
    // fora do Wails
  }
}

/** Curvas nos cantos de baixo da aba ativa, que a "encaixam" no conteúdo (como no Obsidian). */
export function TabCurves() {
  return (
    <>
      <svg width="10" height="10" viewBox="0 0 10 10" className="pointer-events-none absolute bottom-0 -left-2.5">
        <path d="M10 0V10H0A10 10 0 0 0 10 0z" fill="var(--color-bg)" />
        <path d="M0 9.5A9.5 9.5 0 0 0 9.5 0" fill="none" stroke="var(--color-line)" />
      </svg>
      <svg width="10" height="10" viewBox="0 0 10 10" className="pointer-events-none absolute -right-2.5 bottom-0 -scale-x-100">
        <path d="M10 0V10H0A10 10 0 0 0 10 0z" fill="var(--color-bg)" />
        <path d="M0 9.5A9.5 9.5 0 0 0 9.5 0" fill="none" stroke="var(--color-line)" />
      </svg>
    </>
  );
}

/** Abas acima da nota, com voltar/avançar e os botões das barras laterais. */
export default function TabBar({ leftEdge = true, rightEdge = true, focused = true }: { leftEdge?: boolean; rightEdge?: boolean; focused?: boolean }) {
  const { notes, envById, rightOpen, setRightOpen } = useData();
  const t = useTabs();
  const [dragging, setDragging] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const split = useSplitActions();
  const [overBar, setOverBar] = useState(false);
  const titleOf = (id: string) => notes.find((n) => n.id === id)?.title;
  const envName = (id: string) => envById.get(id)?.name;

  return (
    <div
      className={`drag-region relative flex h-10 shrink-0 items-end bg-chrome ${leftEdge ? "pl-3" : "pl-2"} ${overBar ? "bg-accent-soft" : ""}`}
      style={{ paddingRight: rightEdge && !rightOpen ? WINDOW_CONTROLS_WIDTH : undefined }}
      onDoubleClick={(e) => e.target === e.currentTarget && toggleMax()}
      onDragOver={(e) => {
        // aba do grupo dividido solta aqui: volta para as abas principais
        if (!e.dataTransfer.types.includes(SPLIT_TAB_DRAG)) return;
        e.preventDefault();
        setOverBar(true);
      }}
      onDragLeave={() => setOverBar(false)}
      onDrop={(e) => {
        setOverBar(false);
        const key = e.dataTransfer.getData(SPLIT_TAB_DRAG);
        if (!key) return;
        e.preventDefault();
        split.toMain(key);
      }}
    >
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-line" />
      <div role="tablist" className="flex h-full min-w-0 flex-1 items-end overflow-x-auto overflow-y-hidden px-2.5" style={{ scrollbarWidth: "none" }} onDoubleClick={(e) => e.target === e.currentTarget && toggleMax()}>
        {t.tabs.map((tab, i) => {
          const d = describe(t.current(tab), titleOf, envName);
          const active = tab.key === t.active;
          return (
            <div
              key={tab.key}
              role="tab"
              aria-selected={active}
              draggable
              onDragStart={(e) => {
                setDragging(tab.key);
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData(TAB_DRAG, tab.key);
              }}
              onDragEnd={() => setDragging(null)}
              onDragOver={(e) => dragging && e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (dragging) t.move(dragging, tab.key);
                setDragging(null);
              }}
              onClick={() => t.switchTo(tab.key)}
              onAuxClick={(e) => e.button === 1 && t.close(tab.key)}
              onContextMenu={(e) => {
                e.preventDefault();
                const can = !!splitItemOf(t.current(tab));
                setMenu({
                  x: e.clientX,
                  y: e.clientY,
                  items: [
                    { label: "Dividir à direita", icon: <Columns2 className="size-3.5" />, disabled: !can, onClick: () => split.moveTab(tab.key, "right") },
                    { label: "Dividir à esquerda", icon: <Columns2 className="size-3.5" />, disabled: !can, onClick: () => split.moveTab(tab.key, "left") },
                    "sep",
                    { label: "Fechar", icon: <X className="size-3.5" />, onClick: () => t.close(tab.key) },
                  ],
                });
              }}
              title={`${d.title}${i < 9 ? ` (Ctrl+${i + 1})` : ""}`}
              className={`ob-tab group relative flex h-[33px] min-w-0 cursor-pointer items-center gap-1.5 text-[13px] ${
                active ? "active z-10 shrink-0 basis-[200px] pr-2 pl-3" : "shrink basis-[150px] pr-2 pl-4"
              } ${active && !focused ? "unfocused" : ""} ${dragging === tab.key ? "opacity-50" : ""}`}
            >
              {active && <TabCurves />}
              <span className={active ? "text-muted" : "text-faint"}>{d.icon}</span>
              <span className="min-w-0 flex-1 truncate leading-[33px]">{d.title}</span>
              <button
                onClick={(e) => (e.stopPropagation(), t.close(tab.key))}
                className={`flex size-6 shrink-0 items-center justify-center rounded text-muted hover:bg-hover hover:text-text ${active ? "" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"}`}
                title="Fechar (Ctrl+W)"
                aria-label="Fechar aba"
              >
                <X className="size-3.5" />
              </button>
            </div>
          );
        })}
        <div className="flex h-[33px] shrink-0 items-center pl-1.5">
          <button className="ob-icon" onClick={() => t.openNewTab()} title="Nova aba (Ctrl+T)" aria-label="Nova aba">
            <Plus className="size-4" />
          </button>
        </div>
      </div>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      <div className={`flex h-10 shrink-0 items-center pr-1.5 ${rightEdge ? "" : "hidden"}`}>
        <button
          className={`ob-icon ${rightOpen ? "active" : ""}`}
          onClick={() => setRightOpen((o) => !o)}
          title={`${rightOpen ? "Esconder" : "Mostrar"} o painel direito (${formatCombo("Ctrl+Alt+B")})`}
          aria-label="Mostrar ou esconder o painel"
          aria-pressed={rightOpen}
        >
          <PanelRight className="size-4" />
        </button>
      </div>
    </div>
  );
}
