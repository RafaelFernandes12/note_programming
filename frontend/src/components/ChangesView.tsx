import { ChevronDown, Eraser, Search } from "lucide-react";
import { useMemo, useState } from "react";
import type { Block, Change } from "../lib/types";
import { PanelHeader } from "./ui";

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "agora";
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  return `há ${Math.floor(s / 86400)} d`;
}

interface Props {
  changes: Change[];
  blocks: Block[];
  onOpenFile: (path: string) => void;
  onClear: () => void;
}

/** Quantos arquivos mostrar por bloco antes de "mostrar mais" (um apt install muda milhares). */
const PAGE = 100;

/** Arquivos do ambiente criados/alterados durante as execuções da nota, agrupados por bloco. */
export default function ChangesView({ changes, blocks, onOpenFile, onClear }: Props) {
  const [filter, setFilter] = useState("");
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [shown, setShown] = useState<Record<string, number>>({});

  const groups = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const visible = f ? changes.filter((c) => c.path.toLowerCase().includes(f)) : changes;
    const code = blocks.filter((b) => b.type === "code");
    const by = new Map<string, Change[]>();
    for (const c of visible) by.set(c.blockId, [...(by.get(c.blockId) ?? []), c]);
    return [...by.entries()]
      .map(([blockId, files]) => {
        const i = code.findIndex((b) => b.id === blockId);
        const b = code[i];
        const last = files.reduce((m, c) => (c.at > m ? c.at : m), files[0].at);
        return {
          blockId,
          order: i < 0 ? Number.MAX_SAFE_INTEGER : i,
          title: i < 0 ? "Bloco removido" : `Bloco ${i + 1}`,
          meta: [b?.language ? langName(b.language) : "", ago(last)].filter(Boolean).join(", "),
          files: files.sort((a, b) => a.path.localeCompare(b.path)),
        };
      })
      .sort((a, b) => a.order - b.order);
  }, [changes, blocks, filter]);
  const total = groups.reduce((n, g) => n + g.files.length, 0);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PanelHeader title={changes.length === 0 ? "Alterações" : `${changes.length} ${changes.length === 1 ? "arquivo alterado" : "arquivos alterados"}`}>
        <button onClick={onClear} disabled={changes.length === 0} title="Esquecer a lista (não desfaz as alterações)" aria-label="Limpar a lista" className="ob-icon disabled:opacity-40">
          <Eraser className="size-4" />
        </button>
      </PanelHeader>
      {changes.length > 0 && (
        <div className="flex items-center px-3 pb-2">
          <label className="flex h-[30px] flex-1 items-center gap-1.5 rounded-[5px] border border-line-strong bg-raise px-2 focus-within:border-accent">
            <Search className="size-3.5 shrink-0 text-muted" />
            <input
              className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-text outline-none placeholder:text-faint"
              placeholder="Filtrar caminho"
              aria-label="Filtrar caminho"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </label>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto px-2">
        {changes.length === 0 ? (
          <p className="px-1.5 py-1 text-[12px] leading-[17px] text-muted">Nenhuma alteração registrada ainda. Rode um bloco de código.</p>
        ) : total === 0 ? (
          <p className="px-1.5 py-1 text-[12px] text-muted">Nenhum caminho com “{filter}”.</p>
        ) : (
          groups.map((g) => {
            const open = !closed.has(g.blockId);
            const limit = shown[g.blockId] ?? PAGE;
            return (
              <div key={g.blockId} className="flex flex-col pb-2.5">
                <button
                  onClick={() => setClosed((s) => (s.has(g.blockId) ? new Set([...s].filter((x) => x !== g.blockId)) : new Set([...s, g.blockId])))}
                  aria-expanded={open}
                  className="flex h-7 items-center gap-1.5 rounded px-1.5 text-left hover:bg-hover"
                >
                  <ChevronDown className={`size-3.5 text-muted transition-transform ${open ? "" : "-rotate-90"}`} />
                  <span className="text-[13px] leading-[18px] font-medium text-text">{g.title}</span>
                  <span className="min-w-0 flex-1 truncate text-[12px] text-faint">{g.meta}</span>
                  {g.files.length > 1 && <span className="text-[12px] text-faint">{g.files.length}</span>}
                </button>
                {open &&
                  g.files.slice(0, limit).map((c) => (
                    <button
                      key={c.path}
                      onClick={() => onOpenFile(c.path)}
                      title={`${c.path}\n${c.count}× · ${new Date(c.at).toLocaleString("pt-BR")}`}
                      className="flex flex-col rounded py-1 pr-2 pl-[26px] text-left hover:bg-hover"
                    >
                      <span className="truncate font-mono text-[13px] leading-[18px] text-text">{c.path.split("/").pop()}</span>
                      <span className="truncate text-[12px] leading-[17px] text-faint">{c.path.replace(/\/[^/]*$/, "") || "/"}</span>
                    </button>
                  ))}
                {open && g.files.length > limit && (
                  <button onClick={() => setShown((m) => ({ ...m, [g.blockId]: limit + PAGE * 5 }))} className="py-1 pl-[26px] text-left text-[12px] text-link hover:underline">
                    Mostrar mais {Math.min(PAGE * 5, g.files.length - limit)} de {g.files.length - limit}
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
      <p className="border-t border-line px-3.5 py-2.5 text-[12px] leading-[17px] text-muted">Arquivos criados ou alterados enquanto os blocos rodavam. Os apagados não aparecem.</p>
    </div>
  );
}

const NAMES: Record<string, string> = { bash: "Bash", sh: "sh", python: "Python", "python-script": "Python", javascript: "JavaScript", typescript: "TypeScript", go: "Go", c: "C", cpp: "C++", rust: "Rust", java: "Java" };
function langName(id: string) {
  return NAMES[id] ?? id;
}
