import {
  CornerDownRight,
  CornerUpLeft,
  FileDiff,
  FileText,
  FileUp,
  FolderTree,
  Image,
  Link2,
  Monitor,
  Music,
  PanelRight,
  Plus,
  Search,
  SquarePlay,
  Video,
  X,
  Sparkles,
} from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { envApi, errorMessage, filesApi, labApi, notesApi } from "../lib/api";
import { folderOf, useData, usePersistent } from "../lib/data";
import { mediaKind, parseYouTube, sideKey, type SideItem } from "../lib/side";
import type { Change, Environment, Note, NoteSummary } from "../lib/types";
import { outgoingLinks } from "../lib/wikilinks";
import ChangesView from "./ChangesView";
import ClaudePanel from "./ClaudePanel";
import { promptDialog } from "./dialog";
import EnvFileTree from "./EnvFileTree";
import FileViewer from "./FileViewer";
import NoteEditor from "./NoteEditor";
import { ContextMenu, inputClass, Modal, type MenuItem } from "./ui";
import MediaViewer from "./viewers/MediaViewer";
import { WINDOW_CONTROLS_WIDTH } from "./WindowControls";
import YouTubeViewer from "./viewers/YouTubeViewer";

// carregados sob demanda: pdf.js e noVNC são grandes
const PdfViewer = lazy(() => import("./viewers/PdfViewer"));
const VncViewer = lazy(() => import("./viewers/VncViewer"));

type Tool = "files" | "changes" | "links" | "claude";
const TOOLS: Tool[] = ["files", "changes", "links", "claude"];

interface Props {
  note: Note;
  env: Environment | undefined;
  changes: Change[];
  onClearChanges: () => void;
  onOpenTitle: (title: string, mode?: "same" | "tab" | "beside") => void;
}

/**
 * O "outro lado" da nota: arquivos do ambiente, alterações e links, mais o que
 * você abrir aqui (outras notas, PDFs, vídeos, YouTube, a tela de uma VM).
 */
export default function RightPanel({ note, env, changes, onClearChanges, onOpenTitle }: Props) {
  const { notes, envs, envById, sideItems, sideActive, setSideActive, openSide, closeSide, rightOpen } = useData();
  const navigate = useNavigate();
  const [toolWidth, setToolWidth] = usePersistent("right.width", 340);
  const [contentWidth, setContentWidth] = usePersistent("right.contentWidth", Math.round(window.innerWidth * 0.42));
  const [viewing, setViewing] = useState<string | null>(null);
  const [backlinks, setBacklinks] = useState<NoteSummary[]>([]);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState("");
  const [ytTitles, setYtTitles] = useState<Record<string, string>>({});

  // título dos vídeos do YouTube para o nome das abas
  useEffect(() => {
    for (const it of sideItems) {
      if (it.kind === "youtube" && !ytTitles[it.videoId]) {
        labApi.youtubeTitle(it.videoId).then(
          (t) => setYtTitles((m) => ({ ...m, [it.videoId]: t })),
          () => {},
        );
      }
    }
  }, [sideItems]); // eslint-disable-line react-hooks/exhaustive-deps
  const titleOf = (it: SideItem) => (it.kind === "youtube" && ytTitles[it.videoId]) || itemTitle(it, notes, envById);

  const active = TOOLS.includes(sideActive as Tool) || sideItems.some((i) => sideKey(i) === sideActive) ? sideActive : "files";
  const item = sideItems.find((i) => sideKey(i) === active);
  const width = item ? contentWidth : toolWidth;
  const setWidth = item ? setContentWidth : setToolWidth;

  useEffect(() => {
    notesApi.backlinks(note.id).then(setBacklinks);
  }, [note.id, notes]);
  const outgoing = outgoingLinks(note.blocks);

  // .md de nota abre a nota; PDFs/vídeos/imagens abrem aqui; o resto no visualizador de texto
  const byFullPath = useMemo(
    () => new Map(notes.map((n) => [`/workspace/notes/${n.path}`, n.id])),
    [notes],
  );
  const openFile = (path: string) => {
    const id = byFullPath.get(path);
    if (id) return navigate(`/note/${id}`);
    const media = mediaKind(path);
    if (media && path.startsWith("/workspace/")) return openSide({ kind: "file", envId: note.envId, path, media });
    if (media) return setError("Para abrir PDFs e vídeos aqui, o arquivo precisa estar no /workspace (copie-o para a pasta da nota).");
    setViewing(path);
  };

  if (!rightOpen) return null;

  const startDrag = (e: React.MouseEvent) => {
    const startX = e.clientX;
    const startW = width;
    const move = (ev: MouseEvent) => setWidth(Math.min(window.innerWidth - 420, Math.max(240, startW - (ev.clientX - startX))));
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const run = (fn: () => Promise<unknown>) => () => {
    setError("");
    fn().catch((e) => setError(errorMessage(e)));
  };

  const openMenu = (e: React.MouseEvent) => {
    const vms = envs.filter((x) => x.kind === "vm" || x.kind === "vbox");
    setMenu({
      x: e.clientX,
      y: e.clientY + 8,
      items: [
        { label: "Outra nota…", icon: <FileText className="size-3.5" />, onClick: () => setPicking(true) },
        {
          label: "Vídeo do YouTube…",
          icon: <SquarePlay className="size-3.5" />,
          onClick: run(async () => {
            const url = await promptDialog("Vídeo do YouTube", "", "cole o link (youtube.com/watch?v=… ou youtu.be/…)");
            if (!url) return;
            const yt = parseYouTube(url);
            if (!yt) throw new Error("Não reconheci esse link do YouTube.");
            openSide({ kind: "youtube", ...yt });
          }),
        },
        {
          label: "Importar arquivo (PDF, vídeo, imagem)…",
          icon: <FileUp className="size-3.5" />,
          onClick: run(async () => {
            const paths = await filesApi.import(note.envId, folderOf(note.fullPath));
            for (const p of paths) {
              const media = mediaKind(p);
              if (media) openSide({ kind: "file", envId: note.envId, path: p, media });
            }
          }),
        },
        ...(vms.length ? (["sep"] as MenuItem[]) : []),
        ...vms.map<MenuItem>((vm) => ({
          label: vm.kind === "vbox" ? `Tela de ${vm.name} (janela do VirtualBox)` : `Tela da VM ${vm.name}`,
          icon: <Monitor className="size-3.5" />,
          onClick: vm.kind === "vbox" ? run(() => envApi.showScreen(vm.id)) : () => openSide({ kind: "screen", envId: vm.id }),
        })),
      ],
    });
  };

  const toolTab = (t: Tool, icon: React.ReactNode, label: string, count?: number) => (
    <button
      key={t}
      onClick={() => setSideActive(t)}
      title={label}
      className={`relative my-1.5 flex shrink-0 items-center gap-1 rounded-md px-2 text-xs ${active === t ? "bg-[var(--ob-active)] text-zinc-100" : "text-zinc-500 hover:bg-[var(--ob-hover)] hover:text-zinc-300"}`}
    >
      {icon}
      {count !== undefined && count > 0 && <span className="text-[10px] text-zinc-500">{count}</span>}
    </button>
  );

  return (
    <aside className="ob-bg-2 ob-border relative flex shrink-0 flex-col border-l" style={{ width }}>
      <div onMouseDown={startDrag} className="absolute inset-y-0 -left-0.5 z-10 w-1 cursor-col-resize hover:bg-violet-500/40" />
      <div className="ob-border drag-region flex h-10 shrink-0 items-stretch overflow-x-auto border-b px-1" style={{ paddingRight: WINDOW_CONTROLS_WIDTH + 4 }}>
        {toolTab("files", <FolderTree className="size-3.5" />, "Arquivos")}
        {toolTab("changes", <FileDiff className="size-3.5" />, "Alterações", changes.length)}
        {toolTab("links", <Link2 className="size-3.5" />, "Links", backlinks.length + outgoing.length)}
        {toolTab("claude", <Sparkles className="size-3.5" />, "Claude")}
        {sideItems.length > 0 && <div className="my-2 w-px shrink-0 bg-zinc-800" />}
        {sideItems.map((it) => {
          const key = sideKey(it);
          return (
            <div
              key={key}
              onClick={() => setSideActive(key)}
              onAuxClick={(e) => e.button === 1 && closeSide(key)}
              className={`no-drag group my-1.5 flex max-w-44 shrink-0 cursor-pointer items-center gap-1.5 rounded-md pr-1 pl-2 text-xs ${active === key ? "bg-[var(--ob-active)] text-zinc-100" : "text-zinc-500 hover:bg-[var(--ob-hover)] hover:text-zinc-300"}`}
              title={titleOf(it)}
            >
              <ItemIcon item={it} />
              <span className="truncate">{titleOf(it)}</span>
              <button
                onClick={(e) => (e.stopPropagation(), closeSide(key))}
                className="rounded p-0.5 text-zinc-600 opacity-0 group-hover:opacity-100 hover:bg-zinc-800 hover:text-zinc-200"
                title="Fechar"
              >
                <X className="size-3" />
              </button>
            </div>
          );
        })}
        <button onClick={openMenu} className="ml-auto shrink-0 px-2 text-zinc-500 hover:text-zinc-200" title="Abrir do outro lado: nota, YouTube, PDF, vídeo, tela de VM">
          <Plus className="size-4" />
        </button>
      </div>
      {error && (
        <p className="bg-red-500/10 px-3 py-1.5 text-xs text-red-300" onClick={() => setError("")}>
          {error}
        </p>
      )}

      {active === "files" &&
        (env ? <EnvFileTree note={note} env={env} changes={changes} onOpenFile={openFile} /> : <p className="p-4 text-xs text-zinc-500">Ambiente não encontrado.</p>)}
      {active === "claude" && <ClaudePanel note={{ path: note.path, title: note.title, envId: note.envId }} />}
      {active === "changes" && <ChangesView changes={changes} blocks={note.blocks} onOpenFile={openFile} onClear={onClearChanges} />}
      {active === "links" && (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4 text-sm">
          <Section icon={<CornerUpLeft className="size-3.5" />} title="Links para esta nota" count={backlinks.length}>
            {backlinks.length === 0 && <Empty>Nenhuma nota aponta para esta.</Empty>}
            {backlinks.map((b) => (
              <Item key={b.id} onClick={() => navigate(`/note/${b.id}`)} onBeside={() => openSide({ kind: "note", id: b.id })}>
                {b.title}
              </Item>
            ))}
          </Section>
          <Section icon={<CornerDownRight className="size-3.5" />} title="Links desta nota" count={outgoing.length}>
            {outgoing.length === 0 && <Empty>Use [[Título]] no texto.</Empty>}
            {outgoing.map((t) => {
              const exists = notes.some((n) => n.title.toLowerCase() === t.toLowerCase());
              return (
                <Item key={t} onClick={() => onOpenTitle(t)} onBeside={() => onOpenTitle(t, "beside")} dim={!exists}>
                  {t}
                  {!exists && <span className="ml-1 text-[10px] text-zinc-600">(criar)</span>}
                </Item>
              );
            })}
          </Section>
        </div>
      )}
      {item && <SideContent key={sideKey(item)} item={item} mainNoteId={note.id} replace={(it) => openSide(it, sideKey(item))} />}

      {viewing && env && <FileViewer envId={env.id} path={viewing} onClose={() => setViewing(null)} />}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {picking && (
        <NotePicker
          exclude={note.id}
          onClose={() => setPicking(false)}
          onPick={(id) => {
            setPicking(false);
            openSide({ kind: "note", id });
          }}
        />
      )}
    </aside>
  );
}

function SideContent({ item, mainNoteId, replace }: { item: SideItem; mainNoteId: string; replace: (it: SideItem) => void }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (item.kind === "file") labApi.fileUrl(item.envId, item.path).then(setUrl);
  }, [item]);
  const loading = <p className="p-4 text-xs text-zinc-500">Carregando…</p>;
  switch (item.kind) {
    case "note":
      if (item.id === mainNoteId) return <p className="p-4 text-sm text-zinc-500">Esta nota já está aberta à esquerda.</p>;
      return (
        <div className="min-h-0 flex-1">
          <NoteEditor key={item.id} id={item.id} compact onOpenNote={(id) => replace({ kind: "note", id })} />
        </div>
      );
    case "file":
      if (!url) return loading;
      return item.media === "pdf" ? (
        <Suspense fallback={loading}>
          <PdfViewer url={url} storeKey={`${item.envId}:${item.path}`} />
        </Suspense>
      ) : (
        <MediaViewer url={url} media={item.media} storeKey={`${item.envId}:${item.path}`} />
      );
    case "youtube":
      return <YouTubeViewer videoId={item.videoId} start={item.start} />;
    case "screen":
      return (
        <Suspense fallback={loading}>
          <VncViewer envId={item.envId} />
        </Suspense>
      );
  }
}

function itemTitle(it: SideItem, notes: NoteSummary[], envById: Map<string, Environment>): string {
  switch (it.kind) {
    case "note":
      return notes.find((n) => n.id === it.id)?.title ?? "nota";
    case "file":
      return it.path.split("/").pop() ?? it.path;
    case "youtube":
      return `YouTube ${it.videoId}`;
    case "screen":
      return `Tela: ${envById.get(it.envId)?.name ?? "VM"}`;
  }
}

function ItemIcon({ item }: { item: SideItem }) {
  const c = "size-3.5 shrink-0";
  if (item.kind === "note") return <FileText className={c} />;
  if (item.kind === "youtube") return <SquarePlay className={`${c} text-red-400`} />;
  if (item.kind === "screen") return <Monitor className={c} />;
  if (item.media === "pdf") return <FileText className={`${c} text-rose-300`} />;
  if (item.media === "video") return <Video className={c} />;
  if (item.media === "audio") return <Music className={c} />;
  return <Image className={c} />;
}

/** Escolhe uma nota para abrir do outro lado. */
function NotePicker({ exclude, onClose, onPick }: { exclude: string; onClose: () => void; onPick: (id: string) => void }) {
  const { notes, envById } = useData();
  const [q, setQ] = useState("");
  const list = notes
    .filter((n) => n.id !== exclude && (n.title + " " + n.path).toLowerCase().includes(q.toLowerCase()))
    .slice(0, 100);
  return (
    <Modal title="Abrir nota ao lado" onClose={onClose}>
      <div className="p-3">
        <div className="flex items-center gap-2 rounded-md border border-zinc-700 bg-zinc-900 px-2">
          <Search className="size-3.5 text-zinc-500" />
          <input
            autoFocus
            className={`${inputClass} w-full border-0 bg-transparent px-0`}
            placeholder="Buscar nota…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && list[0] && onPick(list[0].id)}
          />
        </div>
        <div className="mt-2 max-h-[50vh] overflow-y-auto">
          {list.map((n) => (
            <button key={n.id} onClick={() => onPick(n.id)} className="block w-full rounded px-2 py-1.5 text-left hover:bg-zinc-800">
              <div className="truncate text-sm text-zinc-200">{n.title}</div>
              <div className="truncate text-[11px] text-zinc-600">
                {envById.get(n.envId)?.name} · {n.path}
              </div>
            </button>
          ))}
          {list.length === 0 && <p className="px-2 py-3 text-sm text-zinc-500">Nenhuma nota.</p>}
        </div>
      </div>
    </Modal>
  );
}

function Section({ icon, title, count, children }: { icon: React.ReactNode; title: string; count: number; children: React.ReactNode }) {
  return (
    <section className="mb-5">
      <h3 className="mb-1 flex items-center gap-1.5 text-xs font-medium tracking-wide text-zinc-500 uppercase">
        {icon}
        <span className="truncate">{title}</span>
        <span className="ml-auto text-zinc-600">{count}</span>
      </h3>
      <div className="flex flex-col">{children}</div>
    </section>
  );
}

function Item({ children, onClick, onBeside, dim }: { children: React.ReactNode; onClick: () => void; onBeside: () => void; dim?: boolean }) {
  return (
    <div className="group flex items-center rounded hover:bg-zinc-800/70">
      <button onClick={onClick} className={`min-w-0 flex-1 truncate px-1.5 py-1 text-left ${dim ? "text-zinc-500" : "text-violet-300"}`}>
        {children}
      </button>
      <button onClick={onBeside} title="Abrir ao lado" className="hidden rounded p-1 text-zinc-500 group-hover:block hover:text-zinc-200">
        <PanelRight className="size-3.5" />
      </button>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-1.5 py-1 text-xs text-zinc-600">{children}</p>;
}

/** Painel direito sem nota aberta: só o chat do Claude. */
export function ClaudeSide() {
  const [width, setWidth] = usePersistent("right.width", 340);
  const startDrag = (e: React.MouseEvent) => {
    const startX = e.clientX;
    const startW = width;
    const move = (ev: MouseEvent) => setWidth(Math.min(window.innerWidth - 420, Math.max(240, startW - (ev.clientX - startX))));
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };
  return (
    <aside className="ob-bg-2 ob-border relative flex shrink-0 flex-col border-l" style={{ width }}>
      <div onMouseDown={startDrag} className="absolute inset-y-0 -left-0.5 z-10 w-1 cursor-col-resize hover:bg-violet-500/40" />
      <div className="ob-border drag-region flex h-10 shrink-0 items-center gap-1.5 border-b px-3 text-xs text-zinc-300" style={{ paddingRight: WINDOW_CONTROLS_WIDTH + 4 }}>
        <Sparkles className="size-3.5 text-violet-300" /> Claude
      </div>
      <ClaudePanel />
    </aside>
  );
}
