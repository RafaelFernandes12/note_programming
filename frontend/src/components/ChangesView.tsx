import { ChevronRight, Eraser, Folder } from "lucide-react";
import { useMemo, useState } from "react";
import type { Block, Change } from "../lib/types";
import { inputClass } from "./ui";

interface Node {
  name: string; // pode ser "a/b/c" quando pastas com um único filho são compactadas
  path: string;
  dirs: Map<string, Node>;
  files: Change[];
  count: number;
}

function build(changes: Change[]): Node {
  const root: Node = { name: "/", path: "/", dirs: new Map(), files: [], count: 0 };
  for (const c of changes) {
    const parts = c.path.split("/").filter(Boolean);
    let n = root;
    n.count++;
    for (let i = 0; i < parts.length - 1; i++) {
      const p = "/" + parts.slice(0, i + 1).join("/");
      let child = n.dirs.get(parts[i]);
      if (!child) {
        child = { name: parts[i], path: p, dirs: new Map(), files: [], count: 0 };
        n.dirs.set(parts[i], child);
      }
      child.count++;
      n = child;
    }
    n.files.push(c);
  }
  // compacta cadeias de pastas com um único filho (como o VS Code)
  const compact = (n: Node): Node => {
    for (const [k, d] of n.dirs) n.dirs.set(k, compact(d));
    if (n.path !== "/" && n.files.length === 0 && n.dirs.size === 1) {
      const only = [...n.dirs.values()][0];
      return { ...only, name: `${n.name}/${only.name}` };
    }
    return n;
  };
  return compact(root);
}

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "agora";
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  return `${Math.floor(s / 86400)} d`;
}

interface Props {
  changes: Change[];
  blocks: Block[];
  onOpenFile: (path: string) => void;
  onClear: () => void;
}

/** Arquivos do ambiente criados/alterados durante as execuções da nota. */
export default function ChangesView({ changes, blocks, onOpenFile, onClear }: Props) {
  const [filter, setFilter] = useState("");
  const [closed, setClosed] = useState<Set<string>>(new Set());

  const blockLabel = useMemo(() => {
    const m = new Map<string, string>();
    blocks.filter((b) => b.type === "code").forEach((b, i) => m.set(b.id, `bloco ${i + 1}${b.language ? ` · ${b.language}` : ""}`));
    return m;
  }, [blocks]);

  const visible = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return f ? changes.filter((c) => c.path.toLowerCase().includes(f)) : changes;
  }, [changes, filter]);
  const tree = useMemo(() => build(visible), [visible]);

  const render = (n: Node, depth: number): React.ReactNode => (
    <>
      {[...n.dirs.values()]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((d) => {
          // pastas grandes (ex.: /usr/share/doc depois de um apt install) começam fechadas
          const isOpen = closed.has(d.path) ? false : !closed.has("!" + d.path) && (depth < 2 || d.count <= 8);
          return (
            <div key={d.path}>
              <div
                onClick={() => setClosed((s) => {
                  const nx = new Set(s);
                  if (isOpen) {
                    nx.add(d.path);
                    nx.delete("!" + d.path);
                  } else {
                    nx.delete(d.path);
                    nx.add("!" + d.path);
                  }
                  return nx;
                })}
                className="flex h-6 cursor-pointer items-center gap-1 rounded pr-2 text-[13px] text-zinc-400 hover:bg-zinc-800/70"
                style={{ paddingLeft: 4 + depth * 12 }}
              >
                <ChevronRight className={`size-3 shrink-0 text-zinc-600 transition-transform ${isOpen ? "rotate-90" : ""}`} />
                <Folder className="size-3.5 shrink-0 text-zinc-500" />
                <span className="min-w-0 flex-1 truncate">{d.name}</span>
                <span className="text-[10px] text-zinc-600">{d.count}</span>
              </div>
              {isOpen && render(d, depth + 1)}
            </div>
          );
        })}
      {n.files
        .sort((a, b) => a.path.localeCompare(b.path))
        .map((c) => (
          <div
            key={c.path}
            onClick={() => onOpenFile(c.path)}
            title={`${c.path}\n${blockLabel.get(c.blockId) ?? "bloco removido"} · ${c.count}× · ${new Date(c.at).toLocaleString("pt-BR")}`}
            className="flex h-6 cursor-pointer items-center gap-1.5 rounded pr-2 text-[13px] text-amber-200/90 hover:bg-zinc-800/70"
            style={{ paddingLeft: 4 + depth * 12 + 16 }}
          >
            <span className="min-w-0 flex-1 truncate">{c.path.split("/").pop()}</span>
            <span className="shrink-0 text-[10px] text-zinc-600">{blockLabel.get(c.blockId) ?? "—"}</span>
            <span className="w-8 shrink-0 text-right text-[10px] text-zinc-600">{ago(c.at)}</span>
          </div>
        ))}
    </>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="space-y-2 border-b border-zinc-800/80 px-3 py-2">
        <p className="text-xs leading-relaxed text-zinc-500">
          Arquivos do ambiente criados ou alterados enquanto os blocos desta nota rodavam (instalações de pacotes, arquivos
          gerados…). Exclusões não aparecem.
        </p>
        <div className="flex items-center gap-2">
          <input className={`${inputClass} h-7 min-w-0 flex-1 text-xs`} placeholder="Filtrar caminho…" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <button
            onClick={onClear}
            disabled={changes.length === 0}
            title="Esquecer a lista (não desfaz as alterações)"
            className="flex items-center gap-1 rounded px-1.5 py-1 text-xs text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 disabled:opacity-40"
          >
            <Eraser className="size-3.5" /> Limpar
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-1 py-1 font-mono">
        {changes.length === 0 ? (
          <p className="px-2 py-3 font-sans text-xs text-zinc-600">Nenhuma alteração registrada ainda. Rode um bloco de código.</p>
        ) : (
          <>
            <div className="px-2 pb-1 font-sans text-xs text-zinc-500">
              {visible.length} {visible.length === 1 ? "arquivo" : "arquivos"}
            </div>
            {render(tree, 0)}
          </>
        )}
      </div>
    </div>
  );
}
