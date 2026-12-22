import { ChevronRight, Copy, Link2, Loader2, MoreHorizontal, Power, RefreshCw, SquareTerminal } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { envApi, errorMessage, filesApi } from "../lib/api";
import { useData } from "../lib/data";
import { useEvent } from "../lib/events";
import type { Change, Environment, FileEntry, Note } from "../lib/types";
import { Button, ContextMenu, PanelHeader } from "./ui";

interface DirState {
  entries?: FileEntry[];
  loading: boolean;
  error?: string;
  offline?: boolean;
  truncated?: boolean;
}

/** "/a/b/c.md" → ["/", "/a", "/a/b"] */
export function ancestorsOf(p: string): string[] {
  const parts = p.split("/").filter(Boolean);
  const out = ["/"];
  for (let i = 1; i < parts.length; i++) out.push("/" + parts.slice(0, i).join("/"));
  return out;
}

export function dirname(p: string): string {
  const i = p.lastIndexOf("/");
  return i <= 0 ? "/" : p.slice(0, i);
}

interface Props {
  note: Note;
  env: Environment;
  changes: Change[];
  onOpenFile: (path: string) => void;
}

/**
 * Sistema de arquivos do ambiente da nota, com a pasta e o arquivo da nota em
 * destaque e os arquivos alterados pelas execuções dela marcados.
 */
export default function EnvFileTree({ note, env, changes, onOpenFile }: Props) {
  const { openTerminal } = useData();
  const [dirs, setDirs] = useState<Record<string, DirState>>({});
  const [open, setOpen] = useState<Set<string>>(new Set(["/"]));
  const openRef = useRef(open);
  openRef.current = open;
  const noteRow = useRef<HTMLDivElement>(null);
  const scrolledFor = useRef("");

  const ancestors = useMemo(() => ancestorsOf(note.fullPath), [note.fullPath]);
  const ancestorSet = useMemo(() => new Set(ancestors), [ancestors]);
  const changed = useMemo(() => new Set(changes.map((c) => c.path)), [changes]);
  const changedDirs = useMemo(() => {
    const s = new Set<string>();
    for (const c of changes) for (const a of ancestorsOf(c.path)) s.add(a);
    return s;
  }, [changes]);

  const load = useCallback(
    (dir: string) => {
      setDirs((d) => ({ ...d, [dir]: { ...d[dir], loading: true } }));
      filesApi
        .list(env.id, dir)
        .then((l) => setDirs((d) => ({ ...d, [dir]: { entries: l.entries, loading: false, offline: l.offline, truncated: l.truncated } })))
        .catch((e) => setDirs((d) => ({ ...d, [dir]: { loading: false, error: errorMessage(e) } })));
    },
    [env.id],
  );

  const refresh = useCallback(() => openRef.current.forEach(load), [load]);

  // abre o caminho até a nota
  useEffect(() => {
    const next = new Set(ancestors);
    setOpen(next);
    setDirs({});
    next.forEach(load);
  }, [ancestors, env.id, load]);

  // ligar/desligar o ambiente muda o que dá para listar
  const online = env.status === "running";
  useEffect(() => {
    refresh();
  }, [online, refresh]);

  // arquivos novos depois de rodar código
  useEvent<{ noteId: string }>("note:changes", (ev) => ev.noteId === note.id && refresh());

  useEffect(() => {
    if (noteRow.current && scrolledFor.current !== note.fullPath) {
      scrolledFor.current = note.fullPath;
      noteRow.current.scrollIntoView({ block: "center" });
    }
  });

  const toggle = (dir: string) => {
    setOpen((o) => {
      const n = new Set(o);
      if (n.has(dir)) n.delete(dir);
      else {
        n.add(dir);
        load(dir);
      }
      return n;
    });
  };

  const rootState = dirs["/"];
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  const renderDir = (dir: string, depth: number): React.ReactNode => {
    const st = dirs[dir];
    if (!st || (st.loading && !st.entries)) {
      return (
        <div className="flex h-[25px] items-center gap-1 text-[12px] text-muted" style={{ paddingLeft: 8 + (depth - 1) * 15 }}>
          <Loader2 className="size-3 animate-spin" /> carregando…
        </div>
      );
    }
    if (st.error) {
      return (
        <div className="py-0.5 text-[12px] text-red" style={{ paddingLeft: 8 + (depth - 1) * 15 }}>
          {st.error}
        </div>
      );
    }
    if (st.entries?.length === 0) {
      return (
        <div className="flex h-[25px] items-center text-[12px] text-muted" style={{ paddingLeft: 8 + (depth - 1) * 15 }}>
          {st.offline ? "ambiente desligado" : "vazio"}
        </div>
      );
    }
    return (
      <>
        {st.entries?.map((e) => {
          const isDir = e.type === "dir" || e.type === "linkdir";
          const isOpen = open.has(e.path);
          const isNote = e.path === note.fullPath;
          const onPath = ancestorSet.has(e.path);
          const isChanged = changed.has(e.path);
          const hasChanged = isDir && changedDirs.has(e.path);
          return (
            <div key={e.path}>
              <div
                ref={isNote ? noteRow : undefined}
                onClick={() => (isDir ? toggle(e.path) : onOpenFile(e.path))}
                title={e.path + (isNote ? " (esta nota)" : isChanged ? " (alterado por esta nota)" : "")}
                aria-current={isNote ? "page" : undefined}
                className={`group flex h-[25px] cursor-pointer items-center gap-[5px] rounded pr-2 ${isNote ? "bg-accent-soft text-text" : "hover:bg-hover"} ${
                  !isNote ? (isChanged ? "text-text" : onPath ? "text-text" : "text-muted") : ""
                }`}
                style={{ paddingLeft: 8 + (depth - 1) * 15 }}
              >
                {isDir ? (
                  <ChevronRight className={`size-3.5 shrink-0 text-muted transition-transform ${isOpen ? "rotate-90" : ""}`} />
                ) : (
                  <span className="w-[13px] shrink-0" />
                )}
                {(e.type === "link" || e.type === "linkdir") && <Link2 className="size-3 shrink-0 text-cyan" aria-label="link" />}
                <span className="min-w-0 flex-1 truncate font-mono text-[12.5px] leading-[18px]">{e.name}</span>
                {isChanged && !isNote && <span className="shrink-0 text-[12px] text-faint">alterado</span>}
                {hasChanged && !isChanged && <span className="size-[7px] shrink-0 rounded-full bg-yellow" title="contém arquivos alterados por esta nota" />}
                {isDir && (
                  <button
                    title="Abrir terminal aqui"
                    aria-label="Abrir terminal aqui"
                    onClick={(ev) => (ev.stopPropagation(), openTerminal(env.id, e.path))}
                    className="hidden size-5 items-center justify-center rounded text-muted group-hover:flex hover:bg-hover hover:text-text"
                  >
                    <SquareTerminal className="size-3.5" />
                  </button>
                )}
              </div>
              {isDir && isOpen && renderDir(e.path, depth + 1)}
            </div>
          );
        })}
        {st.truncated && (
          <div className="py-0.5 text-[12px] text-muted" style={{ paddingLeft: 8 + (depth - 1) * 15 }}>
            … (lista cortada)
          </div>
        )}
      </>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PanelHeader title={`Arquivos de ${env.name}`}>
        <button onClick={refresh} title="Atualizar" aria-label="Atualizar" className="ob-icon">
          <RefreshCw className="size-4" />
        </button>
        <button onClick={(ev) => setMenu({ x: ev.clientX - 180, y: ev.clientY + 10 })} title="Mais opções" aria-label="Mais opções" className="ob-icon">
          <MoreHorizontal className="size-4" />
        </button>
      </PanelHeader>
      {rootState?.offline && (
        <div className="mx-2 mb-2 flex items-center gap-2 rounded-lg bg-raise px-3 py-2 text-[12px] leading-[17px] text-muted">
          <span className="flex-1">Ambiente desligado: só o /workspace, que fica no seu computador, pode ser visto.</span>
          <Button size="sm" onClick={() => envApi.start(env.id)} disabled={env.status !== "stopped"}>
            <Power className="size-3.5" /> Ligar
          </Button>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto px-2 pb-2" style={{ scrollbarWidth: "thin" }}>
        <div className="flex flex-col gap-px">{renderDir("/", 1)}</div>
      </div>
      {changedDirs.size > 0 && (
        <div className="flex items-center gap-[7px] border-t border-line px-3.5 py-2.5">
          <span className="size-[7px] shrink-0 rounded-full bg-yellow" />
          <p className="text-[12px] leading-4 text-faint">Pasta com arquivo que um bloco alterou</p>
        </div>
      )}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { label: "Terminal na pasta da nota", icon: <SquareTerminal className="size-3.5" />, onClick: () => openTerminal(env.id, note.fullPath.replace(/\/[^/]*$/, "")) },
            { label: "Terminal na raiz", icon: <SquareTerminal className="size-3.5" />, onClick: () => openTerminal(env.id, "/") },
            { label: "Copiar caminho da nota", icon: <Copy className="size-3.5" />, onClick: () => navigator.clipboard?.writeText(note.fullPath) },
          ]}
        />
      )}
    </div>
  );
}
