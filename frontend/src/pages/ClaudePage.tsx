import { MoreHorizontal, Plus, SquareTerminal, Trash2 } from "lucide-react";
import { useState } from "react";
import ClaudePanel from "../components/ClaudePanel";
import ViewHeader from "../components/ViewHeader";
import { ContextMenu } from "../components/ui";
import { useClaude } from "../lib/claude";
import { useData } from "../lib/data";

/** Chat com o Claude Code numa aba (fora de uma nota). As conversas ficam no painel direito. */
export default function ClaudePage() {
  const { current, newChat, remove } = useClaude();
  const { openHostTerminal } = useData();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ViewHeader
        crumbs={["Claude"]}
        title={current?.title ?? "Nova conversa"}
        right={
          <>
            <button className="ob-icon" title="Nova conversa" aria-label="Nova conversa" onClick={newChat}>
              <Plus className="size-4" />
            </button>
            <button className="ob-icon" title="Mais opções" aria-label="Mais opções" onClick={(e) => setMenu({ x: e.clientX - 220, y: e.clientY + 12 })}>
              <MoreHorizontal className="size-4" />
            </button>
          </>
        }
      />
      <div className="mx-auto flex min-h-0 w-full max-w-[764px] flex-1 flex-col px-8">
        <ClaudePanel page />
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { label: "Claude Code completo no terminal", icon: <SquareTerminal className="size-3.5" />, onClick: () => openHostTerminal("claude") },
            "sep",
            { label: "Apagar esta conversa", icon: <Trash2 className="size-3.5" />, danger: true, disabled: !current, onClick: () => current && remove(current.id) },
          ]}
        />
      )}
    </div>
  );
}
