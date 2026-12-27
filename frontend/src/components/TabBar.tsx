import { Columns2, File, FileText, Sparkles, Home, Monitor, Network, PanelLeft, PanelRight, Plus, Server, X } from "lucide-react";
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
  if (path === "/claude") return { icon: <Sparkles className="size-3.5 shrink-0" />, title: "Claude" };
  if (path === "/graph") return { icon: <Network className="size-3.5 shrink-0" />, title: "Grafo" };
  if (path === "/envs") return { icon: <Server className="size-3.5 shrink-0" />, title: "Ambientes" };
  return { icon: <Home className="size-3.5 shrink-0" />, title: "Início" };
}

function toggleMax() {
  try {
    WindowToggleMaximise();
  } catch {
    // fora do Wails
  }
}

/** Abas acima da nota, com voltar/avançar e os botões das barras laterais. */
export default function TabBar({ leftEdge = true, rightEdge = true, focused = true }: { leftEdge?: boolean; rightEdge?: boolean; focused?: boolean }) {
  const { notes, envById, leftOpen, setLeftOpen, rightOpen, setRightOpen } = useData();
  const t = useTabs();
  const [dragging, setDragging] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const split = useSplitActions();
  const [overBar, setOverBar] = useState(false);
  const titleOf = (id: string) => notes.find((n) => n.id === id)?.title;
  const envName = (id: string) => envById.get(id)?.name;

  return (
    <div
      className={`ob-bg-2 drag-region flex h-10 shrink-0 items-end gap-0 px-1 ${overBar ? "bg-violet-500/10" : ""}`}
      style={{ paddingRight: rightEdge && !rightOpen ? WINDOW_CONTROLS_WIDTH + 4 : undefined }}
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
      <div className={`flex h-full shrink-0 items-center ${leftEdge ? "" : "hidden"}`}>
        <button className="ob-icon p-1.5" onClick={() => setLeftOpen((o) => !o)} title={`${leftOpen ? "Esconder" : "Mostrar"} a barra esquerda (${formatCombo("Ctrl+B")})`}>
          <PanelLeft className="size-4" />
        </button>
      </div>
      <div className="flex h-full min-w-0 flex-1 items-end gap-0.5 overflow-x-auto pl-1" onDoubleClick={(e) => e.target === e.currentTarget && toggleMax()}>
        {t.tabs.map((tab, i) => {
          const d = describe(t.current(tab), titleOf, envName);
          const active = tab.key === t.active;
          return (
            <div
              key={tab.key}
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
              className={`ob-tab group relative flex h-8 max-w-56 min-w-28 shrink-0 cursor-pointer items-center gap-1.5 rounded-t-md pr-1 pl-2.5 text-[12.5px] ${
                active ? "active" : ""
              } ${active && !focused ? "unfocused" : ""} ${dragging === tab.key ? "opacity-50" : ""}`}
            >
              {d.icon}
              <span className="min-w-0 flex-1 truncate">{d.title}</span>
              <button
                onClick={(e) => (e.stopPropagation(), t.close(tab.key))}
                className={`rounded p-0.5 text-zinc-500 hover:bg-[var(--ob-active)] hover:text-zinc-100 ${active ? "" : "opacity-0 group-hover:opacity-100"}`}
                title="Fechar (Ctrl+W)"
              >
                <X className="size-3" />
              </button>
            </div>
          );
        })}
        <button className="ob-icon mb-1 ml-0.5 shrink-0 p-1" onClick={() => t.openNewTab()} title="Nova aba (Ctrl+T)">
          <Plus className="size-4" />
        </button>
      </div>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      <div className={`flex h-full shrink-0 items-center ${rightEdge ? "" : "hidden"}`}>
        <button className="ob-icon p-1.5" onClick={() => setRightOpen((o) => !o)} title={`${rightOpen ? "Esconder" : "Mostrar"} o painel direito (${formatCombo("Ctrl+Alt+B")})`}>
          <PanelRight className="size-4" />
        </button>
      </div>
    </div>
  );
}
