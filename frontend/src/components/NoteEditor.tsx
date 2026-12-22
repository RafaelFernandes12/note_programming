import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Code2,
  Copy,
  FolderInput,
  FolderOpen,
  ImagePlus,
  ListVideo,
  MoreHorizontal,
  PenTool,
  Server,
  Sparkles,
  SquareTerminal,
  Tags,
  Trash2,
  Type,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useTabs } from "../lib/tabs";
import { inlineTagsOf } from "../lib/wikilinks";
import TagEditor from "./TagEditor";
import { BrowserOpenURL } from "../../wailsjs/runtime/runtime";
import CodeBlock from "./blocks/CodeBlock";
import DrawingBlock from "./blocks/DrawingBlock";
import MarkdownBlock from "./blocks/MarkdownBlock";
import { confirmDialog } from "./dialog";
import FileViewer from "./FileViewer";
import { EnvPicker, FolderPicker } from "./NotesTree";
import { Button, ContextMenu, EnvChip, kindLabel, type MenuItem } from "./ui";
import { formatCombo, keysFor, runCommand, type BlockAction } from "../lib/commands";
import { useActivePane, useSetActiveNote } from "../lib/activeNote";
import FormatToolbar from "./FormatToolbar";
import { safeInsertPos } from "../lib/livePreview";
import ViewHeader from "./ViewHeader";
import { errorMessage, newBlockId, notesApi, runnerApi } from "../lib/api";
import { folderOf, useData, usePersistent } from "../lib/data";
import { useEvent } from "../lib/events";
import { EditorView } from "@codemirror/view";
import { attachPaths, droppedUrlMarkdown, filesOf, insertAt, nativeFileDrop, pickImages, saveFiles } from "../lib/attachments";
import { mediaKind, parseYouTube, resolveRelative } from "../lib/side";
import type { Block, BlockType, Change, Environment, Note, OutputChunk, RunOutput } from "../lib/types";

/** O que o painel lateral (à direita) recebe da nota aberta. */
export interface AsideContext {
  note: Note;
  env: Environment | undefined;
  changes: Change[];
  clearChanges: () => void;
  openLink: (title: string, mode?: "same" | "tab" | "beside") => void;
}

interface Props {
  id: string;
  /** Versão enxuta, para abrir a nota "do outro lado". */
  compact?: boolean;
  /** Abrir outra nota (padrão: navegar para ela). */
  onOpenNote?: (id: string) => void;
  /** No grupo de abas dividido: layout completo, mas com histórico e foco próprios. */
  split?: boolean;
  /** Voltar/avançar do grupo dividido (o da área principal vem das abas). */
  nav?: { back: () => void; forward: () => void; canBack: boolean; canForward: boolean };
  /** Depois de excluir a nota (padrão: ir para o início). */
  onDeleted?: () => void;
}

export default function NoteEditor({ id, compact, onOpenNote, split, nav, onDeleted }: Props) {
  // grupo de abas desta nota (a do painel direito, "compact", não comanda nada)
  const myPane = compact ? null : split ? "split" : "main";
  const [activePane] = useActivePane();
  const isActive = myPane === activePane;
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;
  const navigate = useNavigate();
  const { envById, notes, openTerminal, openSide } = useData();
  const tabs = useTabs();
  const openNote = onOpenNote ?? ((nid: string) => navigate(`/note/${nid}`));
  const titleRef = useRef<HTMLInputElement>(null);
  const [addingTag, setAddingTag] = useState(0);
  const [viewing, setViewing] = useState<string | null>(null);

  const [note, setNote] = useState<Note | null>(null);
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [external, setExternal] = useState<"" | "changed" | "deleted">("");
  const [titleDraft, setTitleDraft] = useState("");
  const [focusBlock, setFocusBlock] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const [pickingEnv, setPickingEnv] = useState(false);
  const [changes, setChanges] = useState<Change[]>([]);
  // blockId -> runId das execuções em andamento, e a saída parcial delas
  const [runs, setRuns] = useState<Record<string, string>>({});
  const [live, setLive] = useState<Record<string, OutputChunk[]>>({});
  const runWaiters = useRef(new Map<string, () => void>());

  // ------------------------------------------------------------ carregar / salvar
  const dirty = useRef(false);
  const noteRef = useRef<Note | null>(null);
  noteRef.current = note;
  const editingTitle = useRef(false);

  const flush = useCallback(async () => {
    const n = noteRef.current;
    if (!n || !dirty.current) return;
    dirty.current = false;
    try {
      await notesApi.save(n.id, n.title, n.tags, n.blocks);
      setSaveError("");
    } catch (e) {
      setSaveError(errorMessage(e));
    }
  }, []);

  const load = useCallback(
    (keepFocus = false) =>
      notesApi.get(id).then((n) => {
        setNote(n);
        setTitleDraft(n.title);
        setExternal("");
        if (!keepFocus && n.blocks.length === 1 && n.blocks[0].content === "") setFocusBlock(n.blocks[0].id);
        return n;
      }),
    [id],
  );

  useEffect(() => {
    let cancelled = false;
    setNote(null);
    setLoadError("");
    setExternal("");
    setRuns({});
    setLive({});
    setChanges([]);
    load().catch((e) => !cancelled && setLoadError(errorMessage(e)));
    notesApi.changes(id).then((c) => !cancelled && setChanges(c), () => {});
    return () => {
      cancelled = true;
      flush(); // salva antes de trocar de nota
    };
  }, [id, flush, load]);

  // autosave com debounce
  useEffect(() => {
    if (!dirty.current) return;
    const t = setTimeout(flush, 500);
    return () => clearTimeout(t);
  }, [note, flush]);

  // a nota foi editada fora do app (vim no terminal, outro processo…)
  useEvent<{ id: string; deleted?: boolean }>("note:external", (ev) => {
    if (ev.id !== id) return;
    if (ev.deleted) setExternal("deleted");
    else if (dirty.current || Object.keys(runs).length > 0) setExternal("changed");
    else load(true).catch(() => setExternal("deleted"));
  });

  // moveram/renomearam a nota (árvore, outro ambiente, mv no terminal): atualiza o caminho
  const summary = notes.find((n) => n.id === id);
  useEffect(() => {
    if (!summary) return;
    setNote((n) =>
      n && (n.path !== summary.path || n.envId !== summary.envId || n.envMissing !== summary.envMissing)
        ? {
            ...n,
            path: summary.path,
            envId: summary.envId,
            envName: summary.envName,
            envMissing: summary.envMissing,
            title: summary.title,
            fullPath: `/workspace/notes/${summary.path}`,
          }
        : n,
    );
    if (!editingTitle.current) setTitleDraft(summary.title);
  }, [summary?.path, summary?.envId, summary?.envMissing, summary?.title]); // eslint-disable-line react-hooks/exhaustive-deps

  useEvent<{ noteId: string }>("note:changes", (ev) => {
    if (ev.noteId === id) notesApi.changes(id).then(setChanges, () => {});
  });

  const update = useCallback((fn: (n: Note) => Note) => {
    dirty.current = true;
    setNote((n) => (n ? fn(n) : n));
  }, []);

  const updateBlock = useCallback(
    (blockId: string, patch: Partial<Block>) =>
      update((n) => ({ ...n, blocks: n.blocks.map((b) => (b.id === blockId ? { ...b, ...patch } : b)) })),
    [update],
  );

  const commitTitle = async () => {
    editingTitle.current = false;
    if (!note) return;
    const t = titleDraft.trim();
    if (!t || t === note.title) {
      setTitleDraft(note.title);
      return;
    }
    // salva na hora (renomeia o arquivo): se o nome já existir, volta ao anterior
    try {
      dirty.current = false;
      const saved = await notesApi.save(note.id, t, note.tags, note.blocks);
      setNote((n) => (n ? { ...n, title: saved.title, path: saved.path, fullPath: saved.fullPath } : n));
      setTitleDraft(saved.title);
      setSaveError("");
    } catch (e) {
      setSaveError(errorMessage(e));
      setTitleDraft(note.title);
    }
  };

  // ------------------------------------------------------------ blocos
  const lastLanguage = useMemo(
    () => [...(note?.blocks ?? [])].reverse().find((b) => b.type === "code")?.language ?? "python",
    [note?.blocks],
  );

  const insertBlock = (index: number, type: BlockType, language?: string) => {
    const b: Block = { id: newBlockId(), type, content: "" };
    if (type === "code") b.language = language ?? lastLanguage;
    update((n) => {
      const blocks = [...n.blocks];
      blocks.splice(index, 0, b);
      return { ...n, blocks };
    });
    setFocusBlock(b.id);
    return b;
  };

  // botão "Imagem": escolhe arquivos e cria um bloco de texto com eles
  const insertImages = async (index: number) => {
    const n = noteRef.current;
    if (!n) return;
    try {
      const md = await pickImages(n.envId);
      if (!md.length) return;
      update((cur) => {
        const blocks = [...cur.blocks];
        blocks.splice(index, 0, { id: newBlockId(), type: "markdown", content: md.join("\n\n") });
        return { ...cur, blocks };
      });
    } catch (e) {
      setSaveError(errorMessage(e));
    }
  };

  const removeBlock = (blockId: string) =>
    update((n) => {
      const blocks = n.blocks.filter((b) => b.id !== blockId);
      return { ...n, blocks: blocks.length ? blocks : [{ id: newBlockId(), type: "markdown", content: "" }] };
    });

  const moveBlock = (blockId: string, delta: number) =>
    update((n) => {
      const i = n.blocks.findIndex((b) => b.id === blockId);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= n.blocks.length) return n;
      const blocks = [...n.blocks];
      [blocks[i], blocks[j]] = [blocks[j], blocks[i]];
      return { ...n, blocks };
    });

  // ------------------------------------------------------------ atalhos e menu dos blocos
  const lastBlock = useRef<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; blockId: string | null; copy: string } | null>(null);

  const blockOf = (el: Element | null) => el?.closest<HTMLElement>("[data-block-id]")?.dataset.blockId ?? null;

  /** Bloco "atual": o que tem o foco ou o último em que se clicou. */
  const currentBlock = () => {
    const ids = noteRef.current?.blocks.map((b) => b.id) ?? [];
    const fromFocus = bodyRef.current?.contains(document.activeElement) ? blockOf(document.activeElement) : null;
    const id = fromFocus ?? lastBlock.current;
    return id && ids.includes(id) ? id : null;
  };

  const doBlock = (a: BlockAction, blockId: string | null) => {
    const n = noteRef.current;
    if (!n) return;
    const i = blockId ? n.blocks.findIndex((b) => b.id === blockId) : -1;
    if (a.action === "move") {
      if (!blockId) return;
      const had = bodyRef.current?.querySelector(`[data-block-id="${blockId}"]`)?.contains(document.activeElement);
      moveBlock(blockId, a.delta);
      // mover o elemento no DOM tira o foco: devolve ao editor do bloco
      if (had) requestAnimationFrame(() => bodyRef.current?.querySelector<HTMLElement>(`[data-block-id="${blockId}"] .cm-content`)?.focus());
      return;
    }
    const index = i < 0 ? (a.where === "above" ? 0 : n.blocks.length) : a.where === "above" ? i : i + 1;
    if (a.type === "image") insertImages(index);
    else insertBlock(index, a.type);
  };
  const doBlockRef = useRef(doBlock);
  doBlockRef.current = doBlock;

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const track = (e: Event) => {
      const id = blockOf(e.target as Element);
      if (id) lastBlock.current = id;
    };
    el.addEventListener("focusin", track);
    el.addEventListener("mousedown", track);
    return () => {
      el.removeEventListener("focusin", track);
      el.removeEventListener("mousedown", track);
    };
  }, [note !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onBlock = (e: Event) => {
      const mine = bodyRef.current?.contains(document.activeElement);
      // a nota aberta ao lado só responde quando tem o foco; a principal, quando o foco não está na do lado
      // com o foco numa nota, ela responde; sem foco em nenhuma, a do grupo ativo
      if (compact ? !mine : !mine && (!isActiveRef.current || document.activeElement?.closest("[data-note-body]"))) return;
      doBlockRef.current((e as CustomEvent<BlockAction>).detail, currentBlock());
    };
    window.addEventListener("notes-lab:block", onBlock);
    return () => window.removeEventListener("notes-lab:block", onBlock);
  }, [compact]); // eslint-disable-line react-hooks/exhaustive-deps

  const onContextMenu = (e: React.MouseEvent) => {
    const t = e.target as Element;
    if (t.closest(".excalidraw, .xterm")) return;
    e.preventDefault();
    let id = blockOf(t);
    if (!id) {
      // área vazia: o bloco logo acima do clique
      const els = Array.from(bodyRef.current?.querySelectorAll<HTMLElement>("[data-block-id]") ?? []);
      id = els.filter((el) => el.getBoundingClientRect().top < e.clientY).pop()?.dataset.blockId ?? null;
    }
    if (id) lastBlock.current = id;
    setMenu({ x: e.clientX, y: e.clientY, blockId: id, copy: window.getSelection()?.toString() ?? "" });
  };

  const menuItems = (m: { blockId: string | null; copy: string }): MenuItem[] => {
    const hint = (cmd: string) => {
      const k = keysFor(cmd)[0];
      return k ? formatCombo(k) : undefined;
    };
    const ins = (type: "markdown" | "code" | "drawing" | "image", where: "above" | "below") => () => doBlock({ action: "insert", type, where }, m.blockId);
    const n = noteRef.current;
    const i = m.blockId && n ? n.blocks.findIndex((b) => b.id === m.blockId) : -1;
    const items: MenuItem[] = [];
    if (m.copy) {
      items.push({ label: "Copiar", icon: <Copy className="size-3.5" />, hint: "Ctrl C", onClick: () => copyText(m.copy) }, "sep");
    }
    items.push(
      { label: "Texto abaixo", icon: <Type className="size-3.5" />, hint: hint("blockText"), onClick: ins("markdown", "below") },
      { label: "Código abaixo", icon: <Code2 className="size-3.5" />, hint: hint("blockCode"), onClick: ins("code", "below") },
      { label: "Desenho abaixo", icon: <PenTool className="size-3.5" />, hint: hint("blockDrawing"), onClick: ins("drawing", "below") },
      { label: "Imagem abaixo…", icon: <ImagePlus className="size-3.5" />, hint: hint("blockImage"), onClick: ins("image", "below") },
    );
    if (m.blockId) {
      items.push(
        "sep",
        { label: "Texto acima", icon: <Type className="size-3.5" />, hint: hint("blockTextAbove"), onClick: ins("markdown", "above") },
        { label: "Código acima", icon: <Code2 className="size-3.5" />, hint: hint("blockCodeAbove"), onClick: ins("code", "above") },
        "sep",
        { label: "Mover para cima", icon: <ArrowUp className="size-3.5" />, hint: hint("blockUp"), disabled: i <= 0, onClick: () => doBlock({ action: "move", delta: -1 }, m.blockId) },
        { label: "Mover para baixo", icon: <ArrowDown className="size-3.5" />, hint: hint("blockDown"), disabled: !n || i >= n.blocks.length - 1, onClick: () => doBlock({ action: "move", delta: 1 }, m.blockId) },
        { label: "Excluir bloco", icon: <Trash2 className="size-3.5" />, danger: true, onClick: () => removeBlock(m.blockId!) },
      );
    }
    return items;
  };

  // ------------------------------------------------------------ execução
  useEvent<{ runId: string; blockId: string; noteId: string; chunks: OutputChunk[] }>("run:chunk", (ev) => {
    if (ev.noteId !== id) return;
    setLive((l) => {
      const cur = [...(l[ev.blockId] ?? [])];
      for (const c of ev.chunks) {
        const last = cur.at(-1);
        if (last && last.stream === c.stream) cur[cur.length - 1] = { ...last, text: last.text + c.text };
        else cur.push(c);
      }
      return { ...l, [ev.blockId]: cur };
    });
  });

  useEvent<{ runId: string; blockId: string; noteId: string; output: RunOutput }>("run:done", (ev) => {
    runWaiters.current.get(ev.runId)?.();
    runWaiters.current.delete(ev.runId);
    if (ev.noteId !== id) return;
    setRuns((r) => {
      const { [ev.blockId]: _, ...rest } = r;
      return rest;
    });
    setLive((l) => {
      const { [ev.blockId]: _, ...rest } = l;
      return rest;
    });
    updateBlock(ev.blockId, { output: ev.output });
  });

  const runBlock = async (block: Block): Promise<string | null> => {
    if (!note || runs[block.id]) return null;
    setLive((l) => ({ ...l, [block.id]: [] }));
    try {
      await flush(); // o arquivo da nota já tem o bloco (e o id dele) antes de rodar
      const runId = await runnerApi.run({ noteId: note.id, blockId: block.id, language: block.language ?? "bash", code: block.content });
      setRuns((r) => ({ ...r, [block.id]: runId }));
      return runId;
    } catch (e) {
      setLive((l) => {
        const { [block.id]: _, ...rest } = l;
        return rest;
      });
      updateBlock(block.id, { output: { chunks: [], exitCode: -1, durationMs: 0, ranAt: "", envName: "", error: errorMessage(e) } });
      return null;
    }
  };

  const runAndAdvance = (block: Block, advance: boolean) => {
    runBlock(block);
    if (!advance || !note) return;
    const i = note.blocks.findIndex((b) => b.id === block.id);
    const next = note.blocks.slice(i + 1).find((b) => b.type === "code");
    if (next) setFocusBlock(next.id + ":" + Date.now());
    else insertBlock(i + 1, "code", block.language);
  };

  const [runningAll, setRunningAll] = useState(false);
  const runAllRef = useRef<() => void>(() => {});
  const runAll = async () => {
    if (!note) return;
    setRunningAll(true);
    try {
      for (const b of note.blocks) {
        if (b.type !== "code" || !b.content.trim()) continue;
        const runId = await runBlock(b);
        if (!runId) continue;
        await new Promise<void>((resolve) => runWaiters.current.set(runId, resolve));
        const latest = noteRef.current?.blocks.find((x) => x.id === b.id)?.output;
        if (latest && (latest.error || latest.exitCode !== 0)) break; // para no primeiro erro, como o Jupyter
      }
    } finally {
      setRunningAll(false);
    }
  };

  runAllRef.current = runAll;

  const changesByBlock = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of changes) m.set(c.blockId, (m.get(c.blockId) ?? 0) + 1);
    return m;
  }, [changes]);

  // ------------------------------------------------------------ ações da nota
  const deleteNote = async () => {
    if (!note) return;
    const { ok } = await confirmDialog({ title: `Excluir a nota "${note.title}"?`, confirmLabel: "Excluir", danger: true });
    if (!ok) return;
    dirty.current = false;
    await notesApi.remove(note.id);
    if (onDeleted) onDeleted();
    else if (!compact) navigate("/");
  };

  // [[link]]: abre a nota (ou cria). Ctrl = nova aba, Ctrl+Shift/Alt = do outro lado
  const openLink = async (title: string, mode: "same" | "tab" | "beside" = "same") => {
    await flush();
    try {
      const n = await notesApi.open(title, id);
      if (mode === "beside" && !compact) openSide({ kind: "note", id: n.id });
      else if (mode === "tab") tabs.openNewTab(`/note/${n.id}`);
      else openNote(n.id);
    } catch (e) {
      setSaveError(errorMessage(e));
    }
  };

  // atalhos (só a nota do grupo de abas ativo, nunca a do painel direito)
  useEffect(() => {
    if (compact) return;
    const only = (fn: () => void) => () => void (isActiveRef.current && fn());
    const focusNote = () => {
      const first = noteRef.current?.blocks[0];
      if (!noteRef.current?.title || !first) titleRef.current?.focus();
      else setFocusBlock(first.id + ":" + Date.now());
    };
    const addTag = only(() => setAddingTag((x) => x + 1));
    const all = only(() => runAllRef.current());
    const focus = only(focusNote);
    window.addEventListener("notes-lab:focus-note", focus);
    window.addEventListener("notes-lab:add-tag", addTag);
    window.addEventListener("notes-lab:run-all", all);
    return () => {
      window.removeEventListener("notes-lab:focus-note", focus);
      window.removeEventListener("notes-lab:add-tag", addTag);
      window.removeEventListener("notes-lab:run-all", all);
    };
  }, [compact]);

  // link comum do markdown: YouTube e arquivos da pasta abrem do outro lado
  const openUrl = (href: string) => {
    if (!note) return;
    const yt = parseYouTube(href);
    if (yt && /youtu/.test(href)) return openSide({ kind: "youtube", ...yt });
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return BrowserOpenURL(href);
    const path = resolveRelative(folderOf(note.fullPath), href.split("#")[0]);
    const target = notes.find((n) => n.envId === note.envId && `/workspace/notes/${n.path}` === path);
    if (target) return openNote(target.id);
    const media = mediaKind(path);
    if (media) return openSide({ kind: "file", envId: note.envId, path, media });
    setViewing(path);
  };

  const moveTo = async (folder: string) => {
    if (!note) return;
    await flush();
    try {
      const s = await notesApi.move(note.id, folder);
      setNote((n) => (n ? { ...n, path: s.path, fullPath: `/workspace/notes/${s.path}` } : n));
      setMoving(false);
    } catch (e) {
      setSaveError(errorMessage(e));
    }
  };

  // trocar o ambiente onde a nota roda (env: no topo do arquivo)
  const changeEnv = async (envId: string) => {
    if (!note) return;
    await flush();
    try {
      const s = await notesApi.setEnv(note.id, envId);
      setNote((n) => (n ? { ...n, envId: s.envId, envName: s.envName, envMissing: s.envMissing } : n));
      setChanges([]);
      setPickingEnv(false);
    } catch (e) {
      setSaveError(errorMessage(e));
    }
  };

  // ------------------------------------------------------------ imagens / arquivos
  const bodyRef = useRef<HTMLDivElement>(null);
  const [dropping, setDropping] = useState(false);
  const dragDepth = useRef(0);

  const pasteFiles = useCallback(async (files: File[]) => {
    const n = noteRef.current;
    if (!n) return [];
    try {
      return await saveFiles(n.envId, files);
    } catch (e) {
      setSaveError(errorMessage(e));
      return [];
    }
  }, []);

  /** Põe o markdown dos anexos onde caiu o drop: no cursor do editor, no fim do bloco de texto ou num bloco novo. */
  const placeAt = useCallback(
    async (target: Element | null, x: number, y: number, produce: () => Promise<string[]>) => {
      const n = noteRef.current;
      if (!n || !target || target.closest(".excalidraw")) return;
      let md: string[];
      try {
        md = await produce();
      } catch (e) {
        return setSaveError(errorMessage(e));
      }
      if (!md.length) return;
      const blockEl = target.closest<HTMLElement>("[data-block-id]");
      const cm = target.closest<HTMLElement>(".cm-editor");
      if (blockEl?.dataset.blockType === "markdown" && cm) {
        const view = EditorView.findFromDOM(cm);
        if (view) {
          const pos = safeInsertPos(view.state, view.posAtCoords({ x, y }) ?? view.state.selection.main.head);
          return insertAt(view, pos, pos, md);
        }
      }
      // sem bloco embaixo: o bloco logo acima do ponto do drop
      let id = blockEl?.dataset.blockId;
      if (!id) {
        const els = Array.from(bodyRef.current?.querySelectorAll<HTMLElement>("[data-block-id]") ?? []);
        id = els.filter((el) => el.getBoundingClientRect().top < y).pop()?.dataset.blockId;
      }
      const text = md.join("\n\n");
      update((cur) => {
        const i = id ? cur.blocks.findIndex((b) => b.id === id) : -1;
        const b = cur.blocks[i];
        if (b?.type === "markdown") {
          const content = b.content.trim() ? `${b.content.replace(/\s+$/, "")}\n\n${text}` : text;
          return { ...cur, blocks: cur.blocks.map((x) => (x.id === b.id ? { ...x, content } : x)) };
        }
        const blocks = [...cur.blocks];
        blocks.splice(i + 1, 0, { id: newBlockId(), type: "markdown", content: text });
        return { ...cur, blocks };
      });
    },
    [update],
  );

  // arquivos soltos na janela (Wails entrega o caminho no disco). Se o evento
  // nativo não vier, o drop do HTML (com o conteúdo do arquivo) vale.
  const nativeAt = useRef(0);
  const pendingDrop = useRef<number | null>(null);
  useEffect(() => {
    const onNative = (e: Event) => {
      const { x, y, paths } = (e as CustomEvent<{ x: number; y: number; paths: string[] }>).detail;
      nativeAt.current = Date.now();
      if (pendingDrop.current) {
        clearTimeout(pendingDrop.current);
        pendingDrop.current = null;
      }
      const target = document.elementFromPoint(x, y);
      if (!paths.length || !target || !bodyRef.current?.contains(target)) return;
      placeAt(target, x, y, () => attachPaths(noteRef.current!.envId, paths));
    };
    window.addEventListener("notes-lab:file-drop", onNative);
    return () => window.removeEventListener("notes-lab:file-drop", onNative);
  }, [placeAt]);

  const isExternalDrag = (e: React.DragEvent) =>
    e.dataTransfer.types.includes("Files") || (e.dataTransfer.types.includes("text/uri-list") && !e.dataTransfer.types.includes("text/x-note-id"));

  const dropHandlers = {
    onDragEnter: (e: React.DragEvent) => {
      if (!isExternalDrag(e)) return;
      dragDepth.current++;
      setDropping(true);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!isExternalDrag(e)) return;
      if (--dragDepth.current <= 0) {
        dragDepth.current = 0;
        setDropping(false);
      }
    },
    onDragOver: (e: React.DragEvent) => {
      if (!isExternalDrag(e) || (e.target as Element).closest?.(".excalidraw")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    },
  };

  // drop na fase de captura: chega antes dos editores (o CodeMirror colaria o
  // conteúdo do arquivo como texto e o bloco de código não sabe lidar)
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const onDrop = (e: DragEvent) => {
      dragDepth.current = 0;
      setDropping(false);
      const target = e.target as Element;
      if (target.closest?.(".excalidraw")) return;
      const files = filesOf(e.dataTransfer);
      const url = files.length ? null : droppedUrlMarkdown(e.dataTransfer);
      if (!files.length && !url) return;
      e.preventDefault();
      e.stopPropagation();
      const { clientX: x, clientY: y } = e;
      const run = () => placeAt(target, x, y, async () => (url ? [url] : pasteFiles(files)));
      if (files.length && nativeFileDrop()) {
        // o evento nativo traz os caminhos (e pode chegar antes ou depois deste)
        if (Date.now() - nativeAt.current < 1500) return;
        if (pendingDrop.current) clearTimeout(pendingDrop.current);
        pendingDrop.current = window.setTimeout(() => {
          pendingDrop.current = null;
          if (Date.now() - nativeAt.current > 1500) run();
        }, 700);
        return;
      }
      run();
    };
    el.addEventListener("drop", onDrop, true);
    return () => el.removeEventListener("drop", onDrop, true);
  }, [note !== null, placeAt, pasteFiles]); // eslint-disable-line react-hooks/exhaustive-deps

  // print colado com a nota aberta mas fora de um editor: vai para o fim da nota
  useEffect(() => {
    if (compact) return;
    const onPaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented || !isActiveRef.current) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest?.("input, textarea, select, [contenteditable=true], .cm-editor, .xterm, .excalidraw, .nl-modal")) return;
      const files = filesOf(e.clipboardData);
      if (!files.length || e.clipboardData?.getData("text/plain")) return;
      e.preventDefault();
      const blocks = bodyRef.current?.querySelectorAll<HTMLElement>("[data-block-id]");
      const last = blocks?.[blocks.length - 1];
      placeAt(last ?? bodyRef.current, 0, Number.MAX_SAFE_INTEGER, () => pasteFiles(files));
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [compact, placeAt, pasteFiles]);

  // a nota principal aparece para o painel direito global e a barra de status
  const setActive = useSetActiveNote();
  const openLinkRef = useRef(openLink);
  openLinkRef.current = openLink;
  const noteEnv = note ? envById.get(note.envId) : undefined;
  const publishing = useRef(false);
  useEffect(() => {
    if (compact || !note || !isActive) return;
    publishing.current = true;
    setActive({
      note,
      env: noteEnv,
      changes,
      clearChanges: () => notesApi.clearChanges(note.id),
      openLink: (t, m) => openLinkRef.current(t, m),
    });
  }, [compact, isActive, note, noteEnv, changes, setActive]);
  useEffect(() => {
    if (!isActive) publishing.current = false; // o outro grupo publica a nota dele
  }, [isActive]);
  useEffect(() => () => void (publishing.current && isActiveRef.current && setActive(null)), [setActive]);

  const [more, setMore] = useState<{ x: number; y: number } | null>(null);
  const [propsOpen, setPropsOpen] = usePersistent("note.properties", true);
  const [formatBar, setFormatBar] = usePersistent("editor.formatBar", true);
  useEffect(() => {
    const toggle = () => setFormatBar((v) => !v);
    window.addEventListener("notes-lab:toggle-format-bar", toggle);
    return () => window.removeEventListener("notes-lab:toggle-format-bar", toggle);
  }, [setFormatBar]);

  // ------------------------------------------------------------ render
  if (loadError) return <div className="p-10 text-red-400">Não foi possível abrir a nota: {loadError}</div>;
  if (!note) return null;
  const env = envById.get(note.envId);
  const folder = folderOf(note.path);

  const moreItems: MenuItem[] = [
    { label: "Rodar tudo", icon: <ListVideo className="size-3.5" />, hint: "Ctrl Shift Enter", onClick: runAll },
    { label: "Terminal na pasta da nota", icon: <SquareTerminal className="size-3.5" />, onClick: () => openTerminal(note.envId, folderOf(note.fullPath)) },
    { label: "Mover para…", icon: <FolderInput className="size-3.5" />, onClick: () => setMoving(true) },
    { label: "Trocar o ambiente…", icon: <Server className="size-3.5" />, onClick: () => setPickingEnv(true) },
    {
      label: formatBar ? "Esconder a barra de formatação" : "Mostrar a barra de formatação",
      icon: <Type className="size-3.5" />,
      onClick: () => setFormatBar(!formatBar),
    },
    { label: "Perguntar ao Claude", icon: <Sparkles className="size-3.5" />, hint: "Ctrl Shift L", onClick: () => runCommand("claude") },
    { label: "Copiar caminho", icon: <Copy className="size-3.5" />, onClick: () => copyText(note.fullPath) },
    "sep",
    { label: "Excluir nota", icon: <Trash2 className="size-3.5" />, danger: true, onClick: deleteNote },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ViewHeader
        nav={!compact}
        navOverride={nav}
        crumbs={folder ? folder.split("/") : []}
        title={note.title}
        right={
          <>
            {saveError && <span className="mr-2 max-w-60 truncate text-xs text-red-400" title={saveError}>{saveError}</span>}
            <button className="ob-icon p-1.5" onClick={runAll} disabled={runningAll} title="Rodar tudo (Ctrl+Shift+Enter)">
              <ListVideo className="size-4" />
            </button>
            <button className="ob-icon p-1.5" onClick={(e) => setMore({ x: e.clientX - 200, y: e.clientY + 12 })} title="Mais opções">
              <MoreHorizontal className="size-4" />
            </button>
          </>
        }
      />
      <div
        ref={bodyRef}
        data-note-body={compact ? "side" : (myPane ?? "main")}
        className={`min-h-0 min-w-0 flex-1 overflow-y-auto ${dropping ? "note-drop-active" : ""}`}
        onContextMenu={onContextMenu}
        onMouseDown={(e) => {
          // clique no espaço vazio: sai da edição (sem isso o navegador põe o
          // cursor no editor mais próximo, por exemplo o último bloco de código)
          if (e.button !== 0) return;
          if ((e.target as Element).closest("[data-block-id], input, textarea, select, button, a, label, [contenteditable=true], .cm-editor")) return;
          e.preventDefault();
          if (bodyRef.current?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur?.();
        }}
        {...dropHandlers}
      >
        {!compact && formatBar && (
          <div className="sticky top-0 z-20 bg-[var(--ob-bg)]/95 pt-2 pb-1 backdrop-blur-sm">
            <div className="mx-auto max-w-[780px] px-10">
              <FormatToolbar bodyRef={bodyRef} />
            </div>
          </div>
        )}
        <div className={compact ? "px-6 pt-4 pb-24 pl-10" : `mx-auto max-w-[780px] px-10 pb-40 ${formatBar ? "pt-5" : "pt-8"}`}>
          <input
            ref={titleRef}
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onFocus={() => (editingTitle.current = true)}
            onBlur={commitTitle}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              if (e.key === "Escape") {
                setTitleDraft(note.title);
                setTimeout(() => (e.target as HTMLInputElement).blur());
              }
            }}
            className={`ob-inline-title w-full bg-transparent font-bold tracking-tight outline-none placeholder:text-zinc-700 ${compact ? "text-2xl" : "text-[2.1rem]"}`}
            placeholder="Título"
          />

          {/* propriedades (frontmatter), como no Obsidian */}
          <div className="ob-properties mt-3 mb-2">
            <button className="ob-prop-head" onClick={() => setPropsOpen((o) => !o)}>
              <ChevronRight className={`size-3.5 transition-transform ${propsOpen ? "rotate-90" : ""}`} /> Propriedades
            </button>
            {propsOpen && (
              <div className="mt-1 flex flex-col">
                <div className="ob-prop">
                  <span className="ob-prop-key">
                    <Tags className="size-3.5" /> tags
                  </span>
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                    <TagEditor tags={note.tags} inline={inlineTagsOf(note.blocks)} focusSignal={addingTag} onChange={(tags) => update((n) => ({ ...n, tags }))} />
                  </div>
                </div>
                <div className="ob-prop">
                  <span className="ob-prop-key">
                    <Server className="size-3.5" /> env
                  </span>
                  <div className="flex min-w-0 flex-1 items-center gap-2 text-xs">
                    {env && (
                      <EnvChip
                        env={env}
                        onClick={() => setPickingEnv(true)}
                        title={`Roda em ${env.name} (${kindLabel(env)} · ${env.kind === "vbox" ? env.vboxName : env.image}). Clique para trocar.`}
                      />
                    )}
                    {note.envMissing && (
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-300" title="Clique no ambiente ao lado para trocar">
                        {note.envName} não existe — rodando no main
                      </span>
                    )}
                  </div>
                </div>
                <div className="ob-prop">
                  <span className="ob-prop-key">
                    <FolderOpen className="size-3.5" /> arquivo
                  </span>
                  <code className="min-w-0 flex-1 truncate text-[11.5px] text-zinc-500" title="Caminho dentro do ambiente">
                    {note.fullPath}
                  </code>
                </div>
              </div>
            )}
          </div>

          {external && (
            <div className="mt-3 flex items-center gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-200">
              {external === "deleted" ? (
                <span>O arquivo desta nota foi apagado ou movido fora do app.</span>
              ) : (
                <>
                  <span className="flex-1">O arquivo foi alterado fora do app enquanto você editava.</span>
                  <Button size="sm" onClick={() => ((dirty.current = false), load(true))}>
                    Recarregar do arquivo
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => ((dirty.current = true), setExternal(""), flush())}>
                    Manter a minha versão
                  </Button>
                </>
              )}
            </div>
          )}

          <div className="mt-6 flex flex-col gap-3">
            {note.blocks.map((b, i) => {
              const focused = focusBlock === b.id || (focusBlock?.startsWith(b.id + ":") ?? false);
              return (
                <div key={b.id}>
                  <div className="group relative" data-block-id={b.id} data-block-type={b.type}>
                    <BlockTools
                      first={i === 0}
                      last={i === note.blocks.length - 1}
                      onUp={() => moveBlock(b.id, -1)}
                      onDown={() => moveBlock(b.id, 1)}
                      onDelete={() => removeBlock(b.id)}
                    />
                    {b.type === "markdown" && (
                      <MarkdownBlock
                        key={focused ? focusBlock : b.id}
                        content={b.content}
                        autoFocus={focused}
                        onChange={(content) => updateBlock(b.id, { content })}
                        onOpenLink={openLink}
                        onOpenUrl={openUrl}
                        envId={note.envId}
                        noteDir={folderOf(note.fullPath)}
                        onPasteFiles={pasteFiles}
                      />
                    )}
                    {b.type === "code" && (
                      <CodeBlock
                        key={focused ? focusBlock : b.id}
                        block={b}
                        env={env}
                        running={!!runs[b.id]}
                        liveChunks={live[b.id]}
                        changedFiles={changesByBlock.get(b.id) ?? 0}
                        autoFocus={focused}
                        onChange={(patch) => updateBlock(b.id, patch)}
                        onRun={(advance) => runAndAdvance(b, advance)}
                        onCancel={() => runs[b.id] && runnerApi.cancel(runs[b.id])}
                        onRestartKernel={() => runnerApi.restartKernel(note.id)}
                      />
                    )}
                    {b.type === "drawing" && (
                      <DrawingBlock content={b.content} autoFocus={focused} onChange={(content) => updateBlock(b.id, { content })} />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {more && <ContextMenu x={more.x} y={more.y} items={moreItems} onClose={() => setMore(null)} />}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu)} onClose={() => setMenu(null)} />}
      {moving && <FolderPicker title={`Mover "${note.title}"`} current={folderOf(note.path)} onClose={() => setMoving(false)} onPick={moveTo} />}
      {pickingEnv && (
        <EnvPicker title={`Onde "${note.title}" roda`} current={note.envMissing ? "" : note.envId} onClose={() => setPickingEnv(false)} onPick={changeEnv} />
      )}
      {viewing && <FileViewer envId={note.envId} path={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}

function BlockTools(p: { first: boolean; last: boolean; onUp: () => void; onDown: () => void; onDelete: () => void }) {
  const cls = "rounded p-0.5 text-zinc-600 hover:bg-zinc-800 hover:text-zinc-200 disabled:opacity-30";
  return (
    <div className="absolute top-1 -left-8 flex flex-col opacity-0 transition-opacity group-hover:opacity-100">
      <button className={cls} onClick={p.onUp} disabled={p.first} title="Mover para cima">
        <ArrowUp className="size-3.5" />
      </button>
      <button className={cls} onClick={p.onDown} disabled={p.last} title="Mover para baixo">
        <ArrowDown className="size-3.5" />
      </button>
      <button className={`${cls} hover:text-red-400`} onClick={p.onDelete} title="Excluir bloco">
        <Trash2 className="size-3.5" />
      </button>
    </div>
  );
}

function copyText(text: string) {
  const fallback = () => {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.append(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  };
  if (navigator.clipboard) navigator.clipboard.writeText(text).catch(fallback);
  else fallback();
}
