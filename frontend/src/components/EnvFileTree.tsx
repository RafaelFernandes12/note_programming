import { ChevronRight, File, FileCode2, FileText, Folder, FolderOpen, Link2, Loader2, Power, RefreshCw, SquareTerminal } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { envApi, errorMessage, filesApi } from "../lib/api";
import { useData } from "../lib/data";
import { useEvent } from "../lib/events";
import type { Change, Environment, FileEntry, Note } from "../lib/types";
import { Button } from "./ui";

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

  const renderDir = (dir: string, depth: number): React.ReactNode => {
    const st = dirs[dir];
    if (!st || (st.loading && !st.entries)) {
      return (
        <div className="flex items-center gap-1 py-0.5 text-xs text-zinc-600" style={{ paddingLeft: 8 + depth * 12 }}>
          <Loader2 className="size-3 animate-spin" /> carregando…
        </div>
      );
    }
    if (st.error) {
      return (
        <div className="py-0.5 text-xs text-red-400/80" style={{ paddingLeft: 8 + depth * 12 }}>
          {st.error}
        </div>
      );
    }
    if (st.entries?.length === 0) {
      return (
        <div className="py-0.5 text-xs text-zinc-600" style={{ paddingLeft: 8 + depth * 12 }}>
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
                className={`group flex h-6 cursor-pointer items-center gap-1 rounded pr-1 text-[13px] ${
                  isNote ? "bg-violet-500/25 text-violet-100 ring-1 ring-violet-400/40" : "hover:bg-zinc-800/70"
                } ${!isNote && onPath ? "font-medium text-violet-300" : ""} ${!isNote && !onPath ? (isChanged ? "text-amber-300" : "text-zinc-400") : ""}`}
                style={{ paddingLeft: 4 + depth * 12 }}
              >
                {isDir ? (
                  <ChevronRight className={`size-3 shrink-0 text-zinc-600 transition-transform ${isOpen ? "rotate-90" : ""}`} />
                ) : (
                  <span className="w-3 shrink-0" />
                )}
                <EntryIcon entry={e} open={isOpen} isNote={isNote} />
                <span className="min-w-0 flex-1 truncate">{e.name}</span>
                {isNote && <span className="shrink-0 rounded bg-violet-500/30 px-1 text-[10px] text-violet-100">esta nota</span>}
                {isChanged && !isNote && <span className="shrink-0 text-[10px] font-semibold text-amber-400" title="alterado por esta nota">M</span>}
                {hasChanged && !isChanged && <span className="size-1.5 shrink-0 rounded-full bg-amber-400/70" title="contém arquivos alterados por esta nota" />}
                {isDir && (
                  <button
                    title="Abrir terminal aqui"
                    onClick={(ev) => (ev.stopPropagation(), openTerminal(env.id, e.path))}
                    className="hidden rounded p-0.5 text-zinc-500 group-hover:block hover:bg-zinc-700 hover:text-zinc-100"
                  >
                    <SquareTerminal className="size-3" />
                  </button>
                )}
              </div>
              {isDir && isOpen && renderDir(e.path, depth + 1)}
            </div>
          );
        })}
        {st.truncated && (
          <div className="py-0.5 text-xs text-zinc-600" style={{ paddingLeft: 8 + depth * 12 }}>
            … (lista cortada)
          </div>
        )}
      </>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 border-b border-zinc-800/80 px-3 py-1.5">
        <code className="min-w-0 flex-1 truncate text-[11px] text-zinc-500" title={note.fullPath}>
          {note.fullPath}
        </code>
        <button onClick={refresh} title="Atualizar" className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200">
          <RefreshCw className="size-3.5" />
        </button>
      </div>
      {rootState?.offline && (
        <div className="m-2 flex items-center gap-2 rounded-md border border-zinc-800 bg-zinc-900/60 p-2 text-xs text-zinc-400">
          <span className="flex-1">Ambiente desligado: só o /workspace (que fica no host) pode ser visto.</span>
          <Button size="sm" variant="ghost" onClick={() => envApi.start(env.id)} disabled={env.status !== "stopped"}>
            <Power className="size-3" /> Ligar
          </Button>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto px-1 py-1 font-mono">
        <div className="flex h-6 items-center gap-1 px-1 text-[13px] text-violet-300">
          <Folder className="size-3.5" /> /
        </div>
        {renderDir("/", 1)}
      </div>
    </div>
  );
}

function EntryIcon({ entry, open, isNote }: { entry: FileEntry; open: boolean; isNote: boolean }) {
  const cls = "size-3.5 shrink-0";
  if (entry.type === "dir" || entry.type === "linkdir") {
    const I = open ? FolderOpen : Folder;
    return (
      <span className="relative">
        <I className={`${cls} text-zinc-500`} />
        {entry.type === "linkdir" && <Link2 className="absolute -right-1 -bottom-1 size-2 text-sky-400" />}
      </span>
    );
  }
  if (entry.type === "link") return <Link2 className={`${cls} text-sky-400`} />;
  if (isNote || entry.name.endsWith(".md")) return <FileText className={`${cls} ${isNote ? "text-violet-300" : "text-zinc-500"}`} />;
  if (/\.(py|js|ts|go|java|c|cpp|rs|sh|rb|php|sql|ya?ml|json|toml)$/i.test(entry.name)) return <FileCode2 className={`${cls} text-zinc-500`} />;
  return <File className={`${cls} text-zinc-600`} />;
}
