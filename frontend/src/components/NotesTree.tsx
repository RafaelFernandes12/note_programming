import {
  ChevronRight,
  ChevronsDownUp,
  Copy,
  File as FileIcon,
  FileCode2,
  FileImage,
  FilePlus2,
  FileText,
  FileVideo,
  FileAudio,
  FileArchive,
  FileSpreadsheet,
  FileType2,
  TriangleAlert,
  CloudOff,
  Folder as FolderIcon,
  FolderInput,
  FolderOpen,
  FolderPlus,
  PanelRight,
  Pencil,
  Server,
  SquareTerminal,
  Trash2,
  Columns2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useMatch, useNavigate } from "react-router";
import { errorMessage, notesApi } from "../lib/api";
import { folderOf, useData, usePersistent } from "../lib/data";
import { mediaKind } from "../lib/side";
import { useTabs } from "../lib/tabs";
import type { NoteSummary } from "../lib/types";
import { confirmDeleteNote, confirmDialog, promptDialog } from "./dialog";
import { useSplitActions } from "./SplitView";
import { useSync } from "../lib/sync";
import { ContextMenu, EnvIcon, kindLabel, STATUS_LABEL, Modal, StatusDot, type MenuItem } from "./ui";

export const NOTES_ROOT = "/workspace/notes";

interface FolderNode {
  path: string;
  name: string;
  folders: FolderNode[];
  notes: NoteSummary[];
  files: string[];
}

const byName = (a: string, b: string) => a.localeCompare(b, "pt-BR", { sensitivity: "base", numeric: true });
const baseName = (p: string) => p.split("/").pop() ?? p;

function buildTree(folders: string[], notes: NoteSummary[], files: string[]): FolderNode {
  const root: FolderNode = { path: "", name: "", folders: [], notes: [], files: [] };
  const byPath = new Map<string, FolderNode>([["", root]]);
  const ensure = (path: string): FolderNode => {
    const found = byPath.get(path);
    if (found) return found;
    const parent = ensure(folderOf(path));
    const node: FolderNode = { path, name: baseName(path), folders: [], notes: [], files: [] };
    parent.folders.push(node);
    byPath.set(path, node);
    return node;
  };
  folders.forEach(ensure);
  for (const n of notes) ensure(folderOf(n.path)).notes.push(n);
  for (const f of files) ensure(folderOf(f)).files.push(f);
  const sort = (f: FolderNode) => {
    f.folders.sort((a, b) => byName(a.name, b.name));
    f.notes.sort((a, b) => byName(a.title, b.title));
    f.files.sort((a, b) => byName(baseName(a), baseName(b)));
    f.folders.forEach(sort);
  };
  sort(root);
  return root;
}

function countNotes(f: FolderNode): number {
  return f.notes.length + f.folders.reduce((s, x) => s + countNotes(x), 0);
}

/** Ícone do tipo do arquivo (no lugar da extensão escrita), com a cor do tipo. */
function fileIcon(path: string, cls: string) {
  const m = mediaKind(path);
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  if (m === "image") return <FileImage className={`${cls} text-cyan`} />;
  if (m === "video") return <FileVideo className={`${cls} text-link`} />;
  if (m === "audio") return <FileAudio className={`${cls} text-link`} />;
  if (m === "pdf") return <FileText className={`${cls} text-red`} />;
  if (/^(csv|tsv|xlsx?|ods)$/.test(ext)) return <FileSpreadsheet className={`${cls} text-green`} />;
  if (/^(zip|tar|gz|tgz|xz|bz2|7z|rar|zst)$/.test(ext)) return <FileArchive className={`${cls} text-orange`} />;
  if (/^(epub|mobi|azw3?|djvu|docx?|odt|rtf|txt|md)$/.test(ext)) return <FileType2 className={`${cls} text-muted`} />;
  if (/^(py|js|ts|tsx|jsx|go|java|c|h|cpp|rs|sh|sql|ya?ml|json|toml|rb|php|lua|html|css|excalidraw)$/.test(ext))
    return <FileCode2 className={`${cls} text-yellow`} />;
  return <FileIcon className={`${cls} text-faint`} />;
}

type Menu = { x: number; y: number; items: MenuItem[] };
// o que está sendo arrastado na árvore
type Dragged = { kind: "note"; id: string } | { kind: "path"; path: string };
const DRAG_TYPE = "text/x-vault-item";

/** Árvore do cofre: pastas e arquivos de verdade (notas, imagens, PDFs…), como no Obsidian. */
export default function NotesTree() {
  const { envById, defaultEnv, notes, folders, files, openTerminal, openSide } = useData();
  const navigate = useNavigate();
  const location = useLocation();
  const tabs = useTabs();
  const split = useSplitActions();
  const { large: notSynced, status: syncStatus } = useSync();
  const root = useRef<HTMLDivElement>(null);
  const currentId = useMatch("/note/:id")?.params.id;
  const currentFile = location.pathname.startsWith("/file/") ? decodeURIComponent(location.pathname.slice(6)) : "";
  const [expanded, setExpanded] = usePersistent<Record<string, boolean>>("vault-tree.expanded", {});
  const [menu, setMenu] = useState<Menu | null>(null);
  const [moving, setMoving] = useState<{ label: string; from: string; apply: (folder: string) => Promise<unknown> } | null>(null);
  const [envFor, setEnvFor] = useState<NoteSummary | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [error, setError] = useState("");

  const tree = useMemo(() => buildTree(folders, notes, files), [folders, notes, files]);
  const fileHref = (p: string) => `/file/${encodeURIComponent(p)}`;

  // abrir: clique = nesta aba, Ctrl+clique / botão do meio = nova aba, Alt+clique = ao lado
  const openNote = (id: string, e?: { ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean }) => {
    if (e?.altKey || (e?.shiftKey && (e.ctrlKey || e.metaKey))) {
      if (currentId && id !== currentId) return openSide({ kind: "note", id });
    }
    if (e?.ctrlKey || e?.metaKey) return tabs.openNewTab(`/note/${id}`);
    navigate(`/note/${id}`);
  };
  const openFile = (p: string, e?: { ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }) => {
    const media = mediaKind(p);
    if (e?.altKey && media && defaultEnv) return openSide({ kind: "file", envId: defaultEnv.id, path: `${NOTES_ROOT}/${p}`, media });
    if (e?.ctrlKey || e?.metaKey) return tabs.openNewTab(fileHref(p));
    navigate(fileHref(p));
  };

  // ambiente "da pasta": o mais usado pelas notas dela (para o terminal); senão o main
  const folderEnv = (folder: string) => {
    const count = new Map<string, number>();
    for (const n of notes) if (folderOf(n.path) === folder && !n.envMissing) count.set(n.envId, (count.get(n.envId) ?? 0) + 1);
    let best = defaultEnv?.id ?? "";
    let bestN = 0;
    for (const [id, c] of count) if (c > bestN) [best, bestN] = [id, c];
    return best;
  };

  // teclado: ↑↓ movem, → abre/entra, ← fecha/sobe, Enter abre (Ctrl nova aba, Shift ao lado)
  const rows = () => Array.from(root.current?.querySelectorAll<HTMLElement>("[data-tree-row]") ?? []);
  const onTreeKey = (e: React.KeyboardEvent) => {
    const list = rows();
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-tree-row]");
    const i = el ? list.indexOf(el) : -1;
    if (i < 0) return;
    const depth = +(el!.dataset.depth ?? 0);
    const kind = el!.dataset.kind;
    const focus = (j: number) => list[Math.max(0, Math.min(list.length - 1, j))]?.focus();
    switch (e.key) {
      case "ArrowDown":
      case "j":
        e.preventDefault();
        return focus(i + 1);
      case "ArrowUp":
      case "k":
        e.preventDefault();
        return focus(i - 1);
      case "Home":
        e.preventDefault();
        return focus(0);
      case "End":
        e.preventDefault();
        return focus(list.length - 1);
      case "ArrowRight":
      case "l":
        e.preventDefault();
        if (kind === "folder" && el!.dataset.open !== "true") return el!.click();
        return focus(i + 1);
      case "ArrowLeft":
      case "h": {
        e.preventDefault();
        if (kind === "folder" && el!.dataset.open === "true") return el!.click();
        for (let j = i - 1; j >= 0; j--) if (+(list[j].dataset.depth ?? 0) < depth) return focus(j);
        return;
      }
      case "Enter":
      case " ":
        e.preventDefault();
        if (kind === "note") openNote(el!.dataset.id!, { ctrlKey: e.ctrlKey, altKey: e.shiftKey });
        else if (kind === "file") openFile(el!.dataset.path!, { ctrlKey: e.ctrlKey, altKey: e.shiftKey });
        else el!.click();
        return;
      case "Escape":
        e.preventDefault();
        window.dispatchEvent(new Event("notes-lab:focus-note"));
        return;
    }
  };

  useEffect(() => {
    const onFocus = () => {
      const list = rows();
      (list.find((r) => r.dataset.id === currentId) ?? list[0])?.focus();
    };
    window.addEventListener("notes-lab:focus-tree", onFocus);
    return () => window.removeEventListener("notes-lab:focus-tree", onFocus);
  });

  // a nota (ou arquivo) aberta fica visível: expande as pastas dela
  useEffect(() => {
    const p = notes.find((x) => x.id === currentId)?.path ?? currentFile;
    if (!p) return;
    setExpanded((old) => {
      let changed = false;
      const next = { ...old };
      for (let f = folderOf(p); f; f = folderOf(f)) {
        if (!next[`d:${f}`]) {
          next[`d:${f}`] = true;
          changed = true;
        }
      }
      return changed ? next : old;
    });
  }, [currentId, currentFile, notes, setExpanded]);

  const isOpen = (path: string) => !!expanded[`d:${path}`];
  const toggle = (path: string) => setExpanded((o) => ({ ...o, [`d:${path}`]: !o[`d:${path}`] }));

  const run = async (fn: () => Promise<unknown>) => {
    try {
      setError("");
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const newNote = (folder: string) =>
    run(async () => {
      const n = await notesApi.create(folder, "Sem título", "");
      if (folder) setExpanded((o) => ({ ...o, [`d:${folder}`]: true }));
      navigate(`/note/${n.id}`);
    });

  const newFolder = (parent: string) =>
    run(async () => {
      const name = await promptDialog("Nova pasta", "", "ex.: Redes");
      if (!name) return;
      const path = parent ? `${parent}/${name}` : name;
      await notesApi.createFolder(path);
      setExpanded((o) => ({ ...o, [`d:${parent}`]: true, [`d:${path}`]: true }));
    });

  const renamePath = (path: string, isFolder: boolean) =>
    run(async () => {
      const name = await promptDialog(isFolder ? "Renomear pasta" : "Renomear arquivo", baseName(path));
      if (!name || name === baseName(path)) return;
      const to = await notesApi.renamePath(path, name);
      if (!isFolder && currentFile === path) navigate(fileHref(to), { replace: true });
    });

  const renameNote = (n: NoteSummary) =>
    run(async () => {
      const name = await promptDialog("Renomear nota", n.title);
      if (!name || name === n.title) return;
      const full = await notesApi.get(n.id);
      await notesApi.save(n.id, name, full.tags, full.blocks); // atualiza os [[links]] das outras notas
    });

  const deleteFolder = (node: FolderNode) =>
    run(async () => {
      const count = countNotes(node);
      const { ok } = await confirmDialog({
        title: `Excluir a pasta ${node.name}?`,
        message: (
          <p>
            A pasta será apagada com tudo dentro
            {count > 0 ? (
              <>
                , inclusive <b>{count === 1 ? "1 nota" : `${count} notas`}</b>
              </>
            ) : null}{" "}
            e os arquivos gerados pelo código.
          </p>
        ),
        confirmLabel: "Excluir pasta",
        danger: true,
      });
      if (ok) await notesApi.deletePath(node.path);
    });

  const deleteFile = (path: string) =>
    run(async () => {
      const { ok } = await confirmDialog({ title: `Excluir ${baseName(path)}?`, message: <p>O arquivo é apagado do cofre. Não dá para desfazer.</p>, confirmLabel: "Excluir arquivo", danger: true });
      if (!ok) return;
      await notesApi.deletePath(path);
      if (currentFile === path) navigate("/");
    });

  const deleteNote = (n: NoteSummary) =>
    run(async () => {
      if (!(await confirmDeleteNote(n.id, n.title))) return;
      await notesApi.remove(n.id);
      if (n.id === currentId) navigate("/");
    });

  // arrastar notas, arquivos e pastas para dentro de pastas (ou para a raiz)
  const moveInto = (d: Dragged, folder: string) => {
    if (d.kind === "note") {
      const n = notes.find((x) => x.id === d.id);
      if (!n || folderOf(n.path) === folder) return;
      return run(() => notesApi.move(d.id, folder));
    }
    if (folderOf(d.path) === folder || d.path === folder) return;
    run(async () => {
      const to = await notesApi.movePath(d.path, folder);
      if (currentFile === d.path) navigate(fileHref(to), { replace: true });
      if (folder) setExpanded((o) => ({ ...o, [`d:${folder}`]: true }));
    });
  };
  const dragProps = (d: Dragged) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(d));
      e.dataTransfer.effectAllowed = "move";
    },
  });
  const dropProps = (key: string, folder: string) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "move";
      setDropTarget(key);
    },
    onDragLeave: () => setDropTarget((t) => (t === key ? null : t)),
    onDrop: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
      e.preventDefault();
      e.stopPropagation();
      setDropTarget(null);
      try {
        moveInto(JSON.parse(e.dataTransfer.getData(DRAG_TYPE)) as Dragged, folder);
      } catch {
        // ignora
      }
    },
  });

  const folderMenu = (folder: string, node?: FolderNode): MenuItem[] => {
    const env = envById.get(folderEnv(folder));
    const items: MenuItem[] = [
      { label: "Nova nota", icon: <FilePlus2 className="size-3.5" />, onClick: () => newNote(folder) },
      { label: "Nova pasta", icon: <FolderPlus className="size-3.5" />, onClick: () => newFolder(folder) },
      {
        label: `Terminal aqui${env ? ` (${env.name})` : ""}`,
        icon: <SquareTerminal className="size-3.5" />,
        disabled: !env,
        onClick: () => env && openTerminal(env.id, folder ? `${NOTES_ROOT}/${folder}` : NOTES_ROOT),
      },
    ];
    if (node) {
      items.push(
        { label: "Renomear", icon: <Pencil className="size-3.5" />, onClick: () => renamePath(folder, true) },
        {
          label: "Mover para…",
          icon: <FolderInput className="size-3.5" />,
          onClick: () => setMoving({ label: node.name, from: folderOf(folder), apply: (to) => notesApi.movePath(folder, to) }),
        },
        "sep",
        { label: "Excluir pasta", icon: <Trash2 className="size-3.5" />, danger: true, onClick: () => deleteFolder(node) },
      );
    }
    return items;
  };

  const rowCls = "group flex h-[26px] w-full shrink-0 cursor-pointer items-center gap-1 rounded pr-2 text-left text-[13px] leading-[18px] hover:bg-hover";
  const ring = "outline-none focus-visible:ring-1 focus-visible:ring-accent";
  const iconBtn = "flex size-5 items-center justify-center rounded text-muted opacity-0 group-hover:opacity-100 hover:bg-hover hover:text-text";
  // dentro de pasta: recuo de 15px e uma guia vertical, como no design
  const childPad = (depth: number) => (depth === 0 ? 26 : 12);

  const renderFolder = (node: FolderNode, depth: number) => (
    <>
      {node.folders.map((f) => {
        const key = `d:${f.path}`;
        const open = isOpen(f.path);
        return (
          <div key={key}>
            <div
              data-tree-row
              data-kind="folder"
              data-depth={depth}
              data-open={open}
              data-path={f.path}
              tabIndex={-1}
              className={`${rowCls} ${ring} text-muted hover:text-text ${dropTarget === key ? "bg-accent-soft ring-1 ring-accent" : ""}`}
              style={{ paddingLeft: 8 }}
              onClick={() => toggle(f.path)}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setMenu({ x: e.clientX, y: e.clientY, items: folderMenu(f.path, f) });
              }}
              {...dragProps({ kind: "path", path: f.path })}
              {...dropProps(key, f.path)}
            >
              <ChevronRight className={`size-3.5 shrink-0 text-muted transition-transform ${open ? "rotate-90" : ""}`} />
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <button className={iconBtn} title="Nova nota nesta pasta" onClick={(e) => (e.stopPropagation(), newNote(f.path))}>
                <FilePlus2 className="size-3.5" />
              </button>
            </div>
            {open && (
              <div className="pl-[15px]">
                <div className="flex flex-col gap-px border-l border-line pl-0.5">{renderFolder(f, depth + 1)}</div>
              </div>
            )}
          </div>
        );
      })}
      {node.notes.map((n) => {
        const active = n.id === currentId;
        const env = envById.get(n.envId);
        const showEnv = n.envMissing || !!env;
        return (
          <div
            key={n.id}
            data-tree-row
            data-kind="note"
            data-id={n.id}
            data-depth={depth}
            tabIndex={-1}
            {...dragProps({ kind: "note", id: n.id })}
            onClick={(e) => openNote(n.id, e)}
            onAuxClick={(e) => e.button === 1 && tabs.openNewTab(`/note/${n.id}`)}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setMenu({
                x: e.clientX,
                y: e.clientY,
                items: [
                  { label: "Abrir em nova aba", icon: <FileText className="size-3.5" />, onClick: () => tabs.openNewTab(`/note/${n.id}`) },
                  {
                    label: "Abrir ao lado",
                    icon: <PanelRight className="size-3.5" />,
                    disabled: !currentId || n.id === currentId,
                    onClick: () => openSide({ kind: "note", id: n.id }),
                  },
                  { label: "Dividir à direita", icon: <Columns2 className="size-3.5" />, onClick: () => split.open({ kind: "note", id: n.id }, "right") },
                  { label: "Dividir à esquerda", icon: <Columns2 className="size-3.5" />, onClick: () => split.open({ kind: "note", id: n.id }, "left") },
                  "sep",
                  { label: "Renomear", icon: <Pencil className="size-3.5" />, onClick: () => renameNote(n) },
                  {
                    label: "Mover para…",
                    icon: <FolderInput className="size-3.5" />,
                    onClick: () => setMoving({ label: n.title, from: folderOf(n.path), apply: (to) => notesApi.move(n.id, to) }),
                  },
                  {
                    label: `Ambiente: ${n.envMissing ? `${n.envName} (não existe)` : (env?.name ?? "?")}…`,
                    icon: <Server className="size-3.5" />,
                    onClick: () => setEnvFor(n),
                  },
                  {
                    label: "Terminal na pasta da nota",
                    icon: <SquareTerminal className="size-3.5" />,
                    onClick: () => openTerminal(n.envId, folderOf(`${NOTES_ROOT}/${n.path}`)),
                  },
                  "sep",
                  { label: "Excluir nota", icon: <Trash2 className="size-3.5" />, danger: true, onClick: () => deleteNote(n) },
                ],
              });
            }}
            aria-current={active ? "page" : undefined}
            className={`${rowCls} ${ring} ${active ? "bg-hover text-text" : "text-muted hover:text-text"}`}
            style={{ paddingLeft: childPad(depth) }}
            title={`${NOTES_ROOT}/${n.path}${env ? ` · roda em ${env.name}` : ""}`}
          >
            <span className="min-w-0 flex-1 truncate">{n.title}</span>
            {showEnv && (
              <span
                className={`flex shrink-0 items-center gap-[5px] ${n.envMissing ? "text-orange" : "text-faint"}`}
                title={
                  n.envMissing
                    ? `O ambiente "${n.envName}" não existe; a nota roda no main`
                    : `Roda em ${env?.name} (${env ? kindLabel(env) : ""}, ${env ? STATUS_LABEL[env.status] : ""})`
                }
              >
                {n.envMissing ? <TriangleAlert className="size-3.5" /> : env && <EnvIcon kind={env.kind} className="size-3.5" />}
                {env && !n.envMissing && <StatusDot status={env.status} />}
              </span>
            )}
          </div>
        );
      })}
      {node.files.map((p) => {
        const active = p === currentFile;
        return (
          <div
            key={p}
            data-tree-row
            data-kind="file"
            data-path={p}
            data-depth={depth}
            tabIndex={-1}
            {...dragProps({ kind: "path", path: p })}
            onClick={(e) => openFile(p, e)}
            onAuxClick={(e) => e.button === 1 && tabs.openNewTab(fileHref(p))}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const media = mediaKind(p);
              setMenu({
                x: e.clientX,
                y: e.clientY,
                items: [
                  { label: "Abrir em nova aba", icon: <FileText className="size-3.5" />, onClick: () => tabs.openNewTab(fileHref(p)) },
                  {
                    label: "Abrir ao lado",
                    icon: <PanelRight className="size-3.5" />,
                    disabled: !media || !defaultEnv,
                    onClick: () => media && defaultEnv && openSide({ kind: "file", envId: defaultEnv.id, path: `${NOTES_ROOT}/${p}`, media }),
                  },
                  { label: "Dividir à direita", icon: <Columns2 className="size-3.5" />, onClick: () => split.open({ kind: "file", rel: p }, "right") },
                  { label: "Dividir à esquerda", icon: <Columns2 className="size-3.5" />, onClick: () => split.open({ kind: "file", rel: p }, "left") },
                  {
                    label: "Copiar embed (![[…]])",
                    icon: <Copy className="size-3.5" />,
                    onClick: () => navigator.clipboard?.writeText(`![[${p}]]`),
                  },
                  "sep",
                  { label: "Renomear", icon: <Pencil className="size-3.5" />, onClick: () => renamePath(p, false) },
                  {
                    label: "Mover para…",
                    icon: <FolderInput className="size-3.5" />,
                    onClick: () => setMoving({ label: baseName(p), from: folderOf(p), apply: (to) => notesApi.movePath(p, to) }),
                  },
                  "sep",
                  { label: "Excluir arquivo", icon: <Trash2 className="size-3.5" />, danger: true, onClick: () => deleteFile(p) },
                ],
              });
            }}
            aria-current={active ? "page" : undefined}
            className={`${rowCls} ${ring} gap-1.5 ${active ? "bg-hover text-text" : "text-muted hover:text-text"}`}
            style={{ paddingLeft: childPad(depth) }}
            title={`${NOTES_ROOT}/${p}`}
          >
            <span className="flex shrink-0 items-center">{fileIcon(p, "size-3.5")}</span>
            <span className="min-w-0 flex-1 truncate">
              {baseName(p).includes(".") && !baseName(p).startsWith(".") ? (
                <>
                  {baseName(p).replace(/\.[^.]+$/, "")}
                  <span className="text-faint">.{baseName(p).split(".").pop()}</span>
                </>
              ) : (
                baseName(p)
              )}
            </span>
            {!!syncStatus?.config.remote && notSynced.has(p) && (
              <span className="flex shrink-0 items-center text-faint" title={`Fica só neste computador (maior que ${syncStatus.config.maxFileMB} MB)`}>
                <CloudOff className="size-3.5" />
              </span>
            )}
          </div>
        );
      })}
    </>
  );

  const empty = tree.folders.length === 0 && tree.notes.length === 0 && tree.files.length === 0;
  return (
    <div
      ref={root}
      className={`flex min-h-full flex-col gap-px rounded pb-8 ${dropTarget === "root" ? "bg-accent-soft" : ""}`}
      onKeyDown={onTreeKey}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY, items: folderMenu("") });
      }}
      {...dropProps("root", "")}
    >
      <div className="-mx-2 mb-1 flex h-9 shrink-0 items-center justify-center gap-1" title={`O cofre aparece em ${NOTES_ROOT} em todos os ambientes`}>
        <button className="ob-icon" title="Nova nota" aria-label="Nova nota" onClick={() => newNote("")}>
          <FilePlus2 className="size-4" />
        </button>
        <button className="ob-icon" title="Nova pasta" aria-label="Nova pasta" onClick={() => newFolder("")}>
          <FolderPlus className="size-4" />
        </button>
        <button className="ob-icon" title="Recolher pastas" aria-label="Recolher pastas" onClick={() => setExpanded({})}>
          <ChevronsDownUp className="size-4" />
        </button>
      </div>
      {error && (
        <p className="mx-1 mb-1 rounded bg-red-soft px-2 py-1 text-[12px] text-red" onClick={() => setError("")}>
          {error}
        </p>
      )}
      {empty ? <p className="px-2 py-1 text-[12px] text-muted">O cofre está vazio. Crie uma nota ou uma pasta.</p> : renderFolder(tree, 0)}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {moving && (
        <FolderPicker
          title={`Mover "${moving.label}"`}
          current={moving.from}
          onClose={() => setMoving(null)}
          onPick={(folder) => run(() => moving.apply(folder)).then(() => setMoving(null))}
        />
      )}
      {envFor && (
        <EnvPicker
          title={`Onde "${envFor.title}" roda`}
          current={envFor.envMissing ? "" : envFor.envId}
          onClose={() => setEnvFor(null)}
          onPick={(envId) => run(() => notesApi.setEnv(envFor.id, envId)).then(() => setEnvFor(null))}
        />
      )}
    </div>
  );
}

/** Escolhe uma pasta do cofre. */
export function FolderPicker({
  title,
  current,
  onClose,
  onPick,
}: {
  title: string;
  current: string;
  onClose: () => void;
  onPick: (folder: string) => void;
}) {
  const { folders } = useData();
  const list = ["", ...folders];
  return (
    <Modal title={title} onClose={onClose}>
      <div className="max-h-[60vh] overflow-y-auto p-2 text-sm">
        {list.map((f) => {
          const here = f === current;
          return (
            <button
              key={f}
              disabled={here}
              onClick={() => onPick(f)}
              className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-text hover:bg-raise disabled:opacity-40"
              style={{ paddingLeft: 8 + (f ? f.split("/").length * 12 : 0) }}
            >
              <FolderIcon className="size-3.5 text-faint" />
              {f ? baseName(f) : "(raiz do cofre)"}
              {here && <span className="text-xs text-faint">atual</span>}
            </button>
          );
        })}
      </div>
    </Modal>
  );
}

/** Escolhe o ambiente onde a nota roda. */
export function EnvPicker({
  title,
  current,
  onClose,
  onPick,
}: {
  title: string;
  current: string;
  onClose: () => void;
  onPick: (envId: string) => void;
}) {
  const { envs } = useData();
  const navigate = useNavigate();
  return (
    <Modal title={title} onClose={onClose}>
      <div className="max-h-[60vh] overflow-y-auto p-2 text-sm">
        {envs.map((e) => {
          const here = e.id === current;
          return (
            <button
              key={e.id}
              disabled={here}
              onClick={() => onPick(e.id)}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-text hover:bg-raise disabled:opacity-50"
            >
              <EnvIcon kind={e.kind} className="size-3.5" />
              <span className="flex-1">{e.name}</span>
              <span className="text-xs text-faint">{kindLabel(e)}</span>
              <StatusDot status={e.status} className="size-1.5" />
              {here && <span className="text-xs text-faint">atual</span>}
            </button>
          );
        })}
      </div>
      <p className="flex items-center gap-2 border-t border-line px-4 py-2 text-xs text-faint">
        <span className="flex-1">O arquivo continua no mesmo lugar do cofre; o código passa a rodar no ambiente escolhido.</span>
        <button className="text-link hover:underline" onClick={() => (onClose(), navigate("/envs"))}>
          Gerenciar ambientes
        </button>
      </p>
    </Modal>
  );
}
