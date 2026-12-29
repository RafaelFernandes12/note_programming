import { CornerDownRight, CornerUpLeft, FileDiff, FileText, FileUp, FolderTree, Image, Link2, Monitor, Music, PanelRight, Plus, Search, SquarePlay, Video, X, Sparkles, MessageSquare, ChevronDown, GitFork } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { envApi, errorMessage, filesApi, labApi, notesApi } from "../lib/api";
import { folderOf, useData, usePersistent } from "../lib/data";
import { mediaKind, parseYouTube, sideKey, type SideItem } from "../lib/side";
import type { Change, Environment, Note, NoteSummary } from "../lib/types";
import { outgoingLinks } from "../lib/wikilinks";
import ChangesView from "./ChangesView";
import ClaudePanel, { ChatList } from "./ClaudePanel";
import LocalGraph from "./LocalGraph";
import { promptDialog } from "./dialog";
import EnvFileTree from "./EnvFileTree";
import FileViewer from "./FileViewer";
import NoteEditor from "./NoteEditor";
import { PanelHeader, ContextMenu, inputClass, Modal, type MenuItem } from "./ui";
import MediaViewer from "./viewers/MediaViewer";
import { WINDOW_CONTROLS_WIDTH } from "./WindowControls";
import YouTubeViewer from "./viewers/YouTubeViewer";

// carregados sob demanda: pdf.js e noVNC são grandes
const PdfViewer = lazy(() => import("./viewers/PdfViewer"));
const VncViewer = lazy(() => import("./viewers/VncViewer"));

type Tool = "files" | "changes" | "links" | "graph" | "claude";
const TOOLS: Tool[] = ["files", "changes", "links", "graph", "claude"];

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
  const [toolWidth, setToolWidth] = usePersistent("right.width", 300);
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

  // trecho de cada nota que aponta para esta (a linha onde o link aparece)
  const [context, setContext] = useState<Record<string, string>>({});
  useEffect(() => {
    notesApi.backlinks(note.id).then(setBacklinks);
    notesApi.search(note.title).then(
      (hits) => setContext(Object.fromEntries(hits.filter((h) => h.snippets.length).map((h) => [h.id, h.snippets[0]]))),
      () => {},
    );
  }, [note.id, note.title, notes]);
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
      title={count ? `${label} (${count})` : label}
      aria-label={label}
      aria-pressed={active === t}
      className={`relative flex h-7 w-8 shrink-0 items-center justify-center rounded ${active === t ? "bg-hover text-text" : "text-muted hover:bg-hover hover:text-text"}`}
    >
      {icon}
    </button>
  );

  return (
    <aside className="relative flex shrink-0 flex-col border-l border-line bg-chrome" style={{ width }} aria-label="Painel direito">
      <div onMouseDown={startDrag} className="absolute inset-y-0 -left-0.5 z-10 w-1 cursor-col-resize hover:bg-accent/40" />
      <div className="drag-region flex h-10 shrink-0 items-center gap-1 overflow-x-auto border-b border-line pl-2" style={{ paddingRight: WINDOW_CONTROLS_WIDTH + 4, scrollbarWidth: "none" }}>
        {toolTab("files", <FolderTree className="size-4" />, "Arquivos do ambiente")}
        {toolTab("changes", <FileDiff className="size-4" />, "Alterações", changes.length)}
        {toolTab("links", <Link2 className="size-4" />, "Links", backlinks.length + outgoing.length)}
        {toolTab("graph", <GitFork className="size-4" />, "Grafo local")}
        {toolTab("claude", <MessageSquare className="size-4" />, "Claude")}
        {sideItems.length > 0 && <div className="mx-1 h-4 w-px shrink-0 bg-line-strong" />}
        {sideItems.map((it) => {
          const key = sideKey(it);
          return (
            <div
              key={key}
              onClick={() => setSideActive(key)}
              onAuxClick={(e) => e.button === 1 && closeSide(key)}
              className={`no-drag group flex h-7 max-w-44 shrink-0 cursor-pointer items-center gap-1.5 rounded pr-1 pl-2 text-[12px] ${active === key ? "bg-hover text-text" : "text-muted hover:bg-hover hover:text-text"}`}
              title={titleOf(it)}
            >
              <ItemIcon item={it} />
              <span className="truncate">{titleOf(it)}</span>
              <button
                onClick={(e) => (e.stopPropagation(), closeSide(key))}
                className="flex size-5 items-center justify-center rounded text-muted opacity-0 group-hover:opacity-100 hover:bg-hover hover:text-text"
                title="Fechar"
                aria-label="Fechar"
              >
                <X className="size-3" />
              </button>
            </div>
          );
        })}
        <div className="min-w-0 flex-1" />
        <button onClick={openMenu} className="ob-icon shrink-0" title="Abrir do outro lado: nota, YouTube, PDF, vídeo, tela de VM" aria-label="Abrir do outro lado">
          <Plus className="size-4" />
        </button>
      </div>
      {error && (
        <p className="bg-red-soft px-3.5 py-1.5 text-[12px] text-red" onClick={() => setError("")}>
          {error}
        </p>
      )}

      {active === "files" &&
        (env ? <EnvFileTree note={note} env={env} changes={changes} onOpenFile={openFile} /> : <p className="p-4 text-[12px] text-muted">Ambiente não encontrado.</p>)}
      {active === "graph" && <LocalGraph noteId={note.id} />}
      {active === "claude" && <ClaudePanel note={{ path: note.path, title: note.title, envId: note.envId }} />}
      {active === "changes" && <ChangesView changes={changes} blocks={note.blocks} onOpenFile={openFile} onClear={onClearChanges} />}
      {active === "links" && (
        <div className="flex min-h-0 flex-1 flex-col">
          <PanelHeader title="Links" />
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
            <Section title="Apontam para esta nota" count={backlinks.length}>
              {backlinks.length === 0 && <Empty>Nenhuma nota aponta para esta.</Empty>}
              {backlinks.map((b) => (
                <Item key={b.id} onClick={() => navigate(`/note/${b.id}`)} onBeside={() => openSide({ kind: "note", id: b.id })} hint={context[b.id]}>
                  {b.title}
                </Item>
              ))}
            </Section>
            <Section title="Esta nota aponta para" count={outgoing.length}>
              {outgoing.length === 0 && <Empty>Use [[Título]] no texto.</Empty>}
              {outgoing.map((t) => {
                const exists = notes.some((n) => n.title.toLowerCase() === t.toLowerCase());
                return (
                  <Item key={t} onClick={() => onOpenTitle(t)} onBeside={() => onOpenTitle(t, "beside")} dim={!exists} create={!exists ? () => onOpenTitle(t) : undefined}>
                    {t}
                  </Item>
                );
              })}
            </Section>
          </div>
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
  const loading = <p className="p-4 text-xs text-faint">Carregando…</p>;
  switch (item.kind) {
    case "note":
      if (item.id === mainNoteId) return <p className="p-4 text-sm text-faint">Esta nota já está aberta à esquerda.</p>;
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
  if (item.kind === "youtube") return <SquarePlay className={`${c} text-red`} />;
  if (item.kind === "screen") return <Monitor className={c} />;
  if (item.media === "pdf") return <FileText className={`${c} text-red`} />;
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
        <div className="flex items-center gap-2 rounded-md border border-line-strong bg-chrome px-2">
          <Search className="size-3.5 text-faint" />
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
            <button key={n.id} onClick={() => onPick(n.id)} className="block w-full rounded px-2 py-1.5 text-left hover:bg-raise">
              <div className="truncate text-sm text-text">{n.title}</div>
              <div className="truncate text-[12px] text-faint">
                {envById.get(n.envId)?.name} · {n.path}
              </div>
            </button>
          ))}
          {list.length === 0 && <p className="px-2 py-3 text-sm text-faint">Nenhuma nota.</p>}
        </div>
      </div>
    </Modal>
  );
}

function Section({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <section className="pb-3">
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex h-7 w-full items-center gap-1.5 rounded px-1.5 text-left hover:bg-hover">
        <ChevronDown className={`size-3.5 text-muted transition-transform ${open ? "" : "-rotate-90"}`} />
        <span className="min-w-0 flex-1 truncate text-[13px] leading-[18px] font-medium text-text">{title}</span>
        <span className="text-[12px] text-faint">{count}</span>
      </button>
      {open && <div className="flex flex-col gap-0.5 pt-0.5">{children}</div>}
    </section>
  );
}

function Item({
  children,
  onClick,
  onBeside,
  dim,
  hint,
  create,
}: {
  children: React.ReactNode;
  onClick: () => void;
  onBeside: () => void;
  dim?: boolean;
  hint?: string;
  create?: () => void;
}) {
  return (
    <div className="group flex items-start rounded hover:bg-hover">
      <button onClick={onClick} className="min-w-0 flex-1 px-1.5 py-1 pl-6 text-left">
        <span className={`block truncate text-[13px] leading-[18px] ${dim ? "text-faint" : "text-text"}`}>{children}</span>
        {hint && <span className="mt-0.5 line-clamp-2 block text-[12px] leading-[17px] text-muted">{hint}</span>}
      </button>
      {create ? (
        <button onClick={create} className="shrink-0 px-1.5 py-1 text-[12px] leading-[18px] text-link hover:underline">
          Criar nota
        </button>
      ) : (
        <button onClick={onBeside} title="Abrir ao lado" aria-label="Abrir ao lado" className="ob-icon invisible shrink-0 group-hover:visible">
          <PanelRight className="size-3.5" />
        </button>
      )}
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-1.5 py-1 pl-6 text-[12px] text-muted">{children}</p>;
}

/** Painel direito sem nota aberta: só o chat do Claude. */
export function ClaudeSide({ list }: { list?: boolean } = {}) {
  const [width, setWidth] = usePersistent("right.width", 300);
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
    <aside className="relative flex shrink-0 flex-col border-l border-line bg-chrome" style={{ width }} aria-label="Painel direito">
      <div onMouseDown={startDrag} className="absolute inset-y-0 -left-0.5 z-10 w-1 cursor-col-resize hover:bg-accent/40" />
      <div className="drag-region flex h-10 shrink-0 items-center gap-1 border-b border-line pl-2" style={{ paddingRight: WINDOW_CONTROLS_WIDTH + 4 }}>
        {list ? (
          <h2 className="pl-1.5 text-[13px] font-medium text-text">Conversas</h2>
        ) : (
          <span className="flex h-7 w-8 items-center justify-center rounded bg-hover text-text" title="Claude">
            <MessageSquare className="size-4" />
          </span>
        )}
      </div>
      {list ? (
        <div className="flex min-h-0 flex-1 flex-col pt-2">
          <ChatList />
        </div>
      ) : (
        <ClaudePanel />
      )}
    </aside>
  );
}
