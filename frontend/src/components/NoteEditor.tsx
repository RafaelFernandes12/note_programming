import {
  ArrowDown,
  ArrowUp,
  Box,
  ChevronDown,
  Layers,
  FileWarning,
  TriangleAlert,
  Undo2,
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
import CardsBlock from "./blocks/CardsBlock";
import { addCardsToBlocks, cardsApi, cardsOfNote, deckName, newCardId, noteTextForCards } from "../lib/cards";
import { lastMdView } from "../lib/mdFormat";
import MarkdownBlock from "./blocks/MarkdownBlock";
import { confirmDeleteNote } from "./dialog";
import FileViewer from "./FileViewer";
import { EnvPicker, FolderPicker } from "./NotesTree";
import { ContextMenu, EnvChip, kindLabel, Notice, StatusDot, STATUS_LABEL, type MenuItem } from "./ui";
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
  /** Estado do salvamento, para a barra de status. */
  saveState: SaveState;
}

export type SaveState = "saved" | "dirty" | "saving" | "error";

// Edições que não foram salvas (erro ao gravar), por nota. Ficam aqui, fora do
// componente, para sobreviver a trocar de nota: o app tenta de novo sozinho e,
// se a nota for aberta de novo antes disso, ela abre com o texto não salvo.
const pendingSaves = new Map<string, { title: string; tags: string[]; blocks: Block[] }>();
const mountedNotes = new Set<string>();
let pendingTimer = 0;
function retryPendingSaves() {
  if (pendingTimer) return;
  pendingTimer = window.setInterval(async () => {
    for (const [id, n] of pendingSaves) {
      if (mountedNotes.has(id)) continue; // a nota aberta cuida das próprias tentativas
      try {
        await notesApi.save(id, n.title, n.tags, n.blocks);
        pendingSaves.delete(id);
      } catch {
        // tenta de novo na próxima volta
      }
    }
    if (pendingSaves.size === 0) {
      clearInterval(pendingTimer);
      pendingTimer = 0;
    }
  }, 10000);
}

/** Texto da nota em markdown simples (para "Copiar o texto" quando não deu para salvar). */
function noteAsText(n: { title: string; blocks: Block[] }) {
  const parts = n.blocks.map((b) => (b.type === "code" ? "```" + (b.language ?? "") + "\n" + b.content + "\n```" : b.content));
  return `# ${n.title}\n\n${parts.filter((x) => x.trim()).join("\n\n")}\n`;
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

  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [titleError, setTitleError] = useState("");
  const retryDelay = useRef(3000);

  // Só marca como salvo depois que o arquivo foi gravado. Se der erro, a nota
  // continua "suja": o texto fica na tela e o app tenta de novo sozinho.
  const flush = useCallback(async () => {
    const n = noteRef.current;
    if (!n || !dirty.current) return true;
    dirty.current = false;
    setSaveState("saving");
    const snapshot = { title: n.title, tags: n.tags, blocks: n.blocks };
    try {
      await notesApi.save(n.id, snapshot.title, snapshot.tags, snapshot.blocks);
      pendingSaves.delete(n.id);
      retryDelay.current = 3000;
      setSaveError("");
      setSaveState(dirty.current ? "dirty" : "saved");
      return true;
    } catch (e) {
      dirty.current = true;
      const cur = noteRef.current;
      pendingSaves.set(n.id, cur?.id === n.id ? { title: cur.title, tags: cur.tags, blocks: cur.blocks } : snapshot);
      retryPendingSaves();
      setSaveError(errorMessage(e));
      setSaveState("error");
      return false;
    }
  }, []);

  // depois de um erro, tenta de novo sozinho (3 s, 6 s, 12 s… até 30 s)
  useEffect(() => {
    if (saveState !== "error") return;
    const t = setTimeout(() => {
      retryDelay.current = Math.min(30000, retryDelay.current * 2);
      flush();
    }, retryDelay.current);
    return () => clearTimeout(t);
  }, [saveState, saveError, flush]);

  const load = useCallback(
    (keepFocus = false) =>
      notesApi.get(id).then((loaded) => {
        const pending = pendingSaves.get(id);
        const n = pending ? { ...loaded, title: pending.title, tags: pending.tags, blocks: pending.blocks } : loaded;
        if (pending) {
          dirty.current = true;
          setSaveState("dirty");
        }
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
    mountedNotes.add(id);
    load()
      .then(() => dirty.current && !cancelled && flush())
      .catch((e) => !cancelled && setLoadError(errorMessage(e)));
    notesApi.changes(id).then((c) => !cancelled && setChanges(c), () => {});
    return () => {
      cancelled = true;
      mountedNotes.delete(id);
      flush(); // salva antes de trocar de nota (se falhar, fica em pendingSaves e o app tenta de novo)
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
    setSaveState((s) => (s === "error" ? s : "dirty"));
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
    // e o texto continua para ser salvo com o título antigo
    const wasDirty = dirty.current;
    try {
      dirty.current = false;
      const saved = await notesApi.save(note.id, t, note.tags, note.blocks);
      setNote((n) => (n ? { ...n, title: saved.title, path: saved.path, fullPath: saved.fullPath } : n));
      setTitleDraft(saved.title);
      setTitleError("");
      pendingSaves.delete(note.id);
      if (!dirty.current) setSaveState("saved");
    } catch (e) {
      const msg = errorMessage(e);
      setTitleError(/exist/i.test(msg) ? `Já existe uma nota chamada "${t}" nesta pasta. O título voltou para "${note.title}".` : msg);
      setTitleDraft(note.title);
      dirty.current = dirty.current || wasDirty;
      if (dirty.current) flush();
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

  // excluir bloco: some na hora, com "Desfazer" por alguns segundos (volta ao mesmo lugar, com a saída)
  const [deleted, setDeleted] = useState<{ block: Block; index: number; placeholder: string | null } | null>(null);
  useEffect(() => {
    if (!deleted) return;
    const t = setTimeout(() => setDeleted(null), 8000);
    return () => clearTimeout(t);
  }, [deleted]);
  const removeBlock = (blockId: string) => {
    const n = noteRef.current;
    const index = n?.blocks.findIndex((b) => b.id === blockId) ?? -1;
    if (!n || index < 0) return;
    const block = n.blocks[index];
    const placeholder = n.blocks.length === 1 ? newBlockId() : null;
    setDeleted({ block, index, placeholder });
    update((cur) => {
      const blocks = cur.blocks.filter((b) => b.id !== blockId);
      return { ...cur, blocks: blocks.length ? blocks : [{ id: placeholder!, type: "markdown", content: "" }] };
    });
  };
  const undoRemove = () => {
    if (!deleted) return;
    const { block, index, placeholder } = deleted;
    setDeleted(null);
    update((cur) => {
      // o bloco vazio criado no lugar do último bloco sai, se ninguém escreveu nele
      let blocks = cur.blocks.filter((b) => !(b.id === placeholder && !b.content));
      if (blocks.some((b) => b.id === block.id)) return cur;
      blocks = [...blocks];
      blocks.splice(Math.min(index, blocks.length), 0, block);
      return { ...cur, blocks };
    });
  };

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

  // ------------------------------------------------------------ cards do Anki
  const [generatingCards, setGeneratingCards] = useState(false);
  const [cardMsg, setCardMsg] = useState("");
  useEffect(() => {
    if (!cardMsg) return;
    const t = setTimeout(() => setCardMsg(""), 3500);
    return () => clearTimeout(t);
  }, [cardMsg]);

  /** O Claude lê a nota e cria cards novos (sem repetir os que já existem). */
  const generateCards = async (focus = "") => {
    const n = noteRef.current;
    if (!n || generatingCards) return;
    const content = noteTextForCards(n.blocks);
    if (!content.trim()) {
      setCardMsg("A nota ainda não tem texto para virar card.");
      return;
    }
    setGeneratingCards(true);
    // o bloco aparece já, para mostrar que está gerando
    if (!n.blocks.some((b) => b.type === "cards")) update((cur) => ({ ...cur, blocks: addCardsToBlocks(cur.blocks, (c) => c, newBlockId).blocks }));
    try {
      const existing = cardsOfNote(n).map(({ front, back }) => ({ front, back }));
      const made = await cardsApi.generate({ title: n.title, tags: [...n.tags, ...inlineTagsOf(n.blocks)], content, existing, focus });
      update((cur) => ({ ...cur, blocks: addCardsToBlocks(cur.blocks, (cards) => [...cards, ...made.map((c) => ({ id: newCardId(), ...c }))], newBlockId).blocks }));
      setCardMsg(`${made.length} ${made.length === 1 ? "card criado" : "cards criados"} pelo Claude. Revise antes de exportar.`);
    } catch (e) {
      setSaveError(errorMessage(e));
    } finally {
      setGeneratingCards(false);
    }
  };

  /** Texto selecionado na nota (no editor, com a marcação do Markdown). */
  const selectedText = () => {
    const a = document.activeElement as HTMLElement | null;
    const cm = a?.closest?.(".cm-editor") as HTMLElement | null;
    const v = (cm && bodyRef.current?.contains(cm) ? EditorView.findFromDOM(cm) : null) ?? lastMdView();
    if (v && bodyRef.current?.contains(v.dom) && !v.state.selection.main.empty) {
      const { from, to } = v.state.selection.main;
      return v.state.sliceDoc(from, to).trim();
    }
    return (window.getSelection()?.toString() ?? "").trim();
  };

  /** Usa um trecho como pergunta (card novo) ou como resposta (do último card sem resposta). */
  const cardFrom = (text: string, as: "front" | "back") => {
    // sem a marcação de lista, título ou citação do começo das linhas ("3. ", "- ", "## ", "> ")
    const t = text
      .split("\n")
      .map((l) => l.replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/, ""))
      .join("\n")
      .trim();
    if (!t) {
      setCardMsg("Selecione um trecho da nota primeiro.");
      return;
    }
    let msg = "";
    update((cur) => ({
      ...cur,
      blocks: addCardsToBlocks(
        cur.blocks,
        (cards) => {
          if (as === "front") {
            msg = "Pergunta adicionada. Agora selecione a resposta.";
            return [...cards, { id: newCardId(), front: t, back: "" }];
          }
          const i = cards.map((c) => !c.back.trim()).lastIndexOf(true);
          if (i < 0) {
            msg = "Resposta adicionada num card novo. Falta a pergunta.";
            return [...cards, { id: newCardId(), front: "", back: t }];
          }
          msg = `Resposta adicionada ao card ${i + 1}.`;
          return cards.map((c, j) => (j === i ? { ...c, back: t } : c));
        },
        newBlockId,
      ).blocks,
    }));
    setCardMsg(msg);
  };
  const cardFromRef = useRef(cardFrom);
  cardFromRef.current = cardFrom;
  const selectedTextRef = useRef(selectedText);
  selectedTextRef.current = selectedText;

  // atalhos "usar como pergunta/resposta" (KeymapLayer)
  useEffect(() => {
    const onCard = (e: Event) => {
      const mine = bodyRef.current?.contains(document.activeElement);
      if (compact ? !mine : !mine && (!isActiveRef.current || document.activeElement?.closest("[data-note-body]"))) return;
      cardFromRef.current(selectedTextRef.current(), (e as CustomEvent<"front" | "back">).detail);
    };
    const onGen = () => isActiveRef.current && !compact && generateCardsRef.current();
    window.addEventListener("notes-lab:card", onCard);
    window.addEventListener("notes-lab:generate-cards", onGen);
    return () => {
      window.removeEventListener("notes-lab:card", onCard);
      window.removeEventListener("notes-lab:generate-cards", onGen);
    };
  }, [compact]);
  const generateCardsRef = useRef(generateCards);
  generateCardsRef.current = generateCards;

  /** Exporta os cards desta nota (baralho com o nome da nota). */
  const exportNoteCards = async () => {
    const n = noteRef.current;
    if (!n) return;
    const tags = [...n.tags, ...inlineTagsOf(n.blocks)];
    const cards = cardsOfNote(n).filter((c) => c.front.trim() && c.back.trim());
    if (!cards.length) return setCardMsg("Nenhum card completo para exportar.");
    try {
      const path = await cardsApi.export(deckName(folderOf(n.path) ? `${folderOf(n.path)}/${n.title}` : n.title), "apkg", cards.map((c) => ({ ...c, source: n.title, tags })));
      if (path) setCardMsg(`${cards.length} ${cards.length === 1 ? "card exportado" : "cards exportados"} para ${path.split("/").pop()}. Abra o arquivo no Anki.`);
    } catch (e) {
      setSaveError(errorMessage(e));
    }
  };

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
    setMenu({ x: e.clientX, y: e.clientY, blockId: id, copy: selectedText() });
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
      items.push(
        { label: "Copiar", icon: <Copy className="size-3.5" />, hint: "Ctrl C", onClick: () => copyText(m.copy) },
        "sep",
        { label: "Usar como pergunta de um card", icon: <Layers className="size-3.5" />, hint: hint("cardQuestion"), onClick: () => cardFrom(m.copy, "front") },
        { label: "Usar como resposta do card", icon: <Layers className="size-3.5" />, hint: hint("cardAnswer"), onClick: () => cardFrom(m.copy, "back") },
        { label: "Gerar cards sobre este trecho", icon: <Sparkles className="size-3.5" />, onClick: () => generateCards(m.copy) },
        "sep",
      );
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
    if (!(await confirmDeleteNote(note.id, note.title))) return;
    dirty.current = false;
    pendingSaves.delete(note.id);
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
      saveState,
    });
  }, [compact, isActive, note, noteEnv, changes, setActive, saveState]);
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
  if (loadError) return <div className="p-10 text-red">Não foi possível abrir a nota: {loadError}</div>;
  if (!note) return null;
  const env = envById.get(note.envId);
  const folder = folderOf(note.path);

  const moreItems: MenuItem[] = [
    { label: "Gerar cards do Anki com o Claude", icon: <Layers className="size-3.5" />, onClick: () => generateCards() },
    ...(cardsOfNote(note).length ? [{ label: "Exportar os cards desta nota", icon: <Layers className="size-3.5" />, onClick: exportNoteCards } as MenuItem] : []),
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
    <div className="relative flex h-full min-h-0 flex-col">
      <ViewHeader
        nav={!compact}
        navOverride={nav}
        crumbs={folder ? folder.split("/") : []}
        title={note.title}
        right={
          <>
            <button className="ob-icon disabled:opacity-40" onClick={runAll} disabled={runningAll} title="Rodar tudo (Ctrl+Shift+Enter)" aria-label="Rodar tudo">
              <ListVideo className="size-4" />
            </button>
            <button className="ob-icon" onClick={() => openTerminal(note.envId, folderOf(note.fullPath))} title="Terminal na pasta da nota" aria-label="Terminal">
              <SquareTerminal className="size-4" />
            </button>
            <button className="ob-icon" onClick={(e) => setMore({ x: e.clientX - 200, y: e.clientY + 12 })} title="Mais opções" aria-label="Mais opções">
              <MoreHorizontal className="size-4" />
            </button>
          </>
        }
      />
      <div
        ref={bodyRef}
        data-note-body={compact ? "side" : (myPane ?? "main")}
        className={`relative min-h-0 min-w-0 flex-1 overflow-y-auto ${dropping ? "note-drop-active" : ""}`}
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
          <div className="sticky top-0 z-20 bg-bg/95 pt-1.5 pb-1 backdrop-blur-sm">
            <div className="mx-auto max-w-[764px] px-8">
              <FormatToolbar bodyRef={bodyRef} />
            </div>
          </div>
        )}
        <div className={compact ? "flex flex-col gap-[18px] px-6 pt-4 pb-24 pl-10" : `mx-auto flex max-w-[764px] flex-col gap-[18px] px-8 pb-40 ${formatBar ? "pt-4" : "pt-6"}`}>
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
            onInput={() => titleError && setTitleError("")}
            aria-label="Título da nota"
            aria-invalid={!!titleError}
            className={`ob-inline-title w-full bg-transparent font-bold tracking-[-0.015em] outline-none placeholder:text-faint ${compact ? "text-[22px] leading-7" : "text-[26px] leading-8"}`}
            placeholder="Título"
          />

          {titleError && (
            <Notice tone="red" icon={<TriangleAlert className="size-4" />} title="Não deu para renomear a nota" actions={[{ label: "Escolher outro título", onClick: () => titleRef.current?.focus() }]}>
              {titleError}
            </Notice>
          )}

          {/* propriedades (frontmatter), como no Obsidian */}
          <div className="ob-properties flex flex-col gap-[3px]">
            <button className="ob-prop-head" onClick={() => setPropsOpen((o) => !o)} aria-expanded={propsOpen}>
              <ChevronDown className={`size-3.5 transition-transform ${propsOpen ? "" : "-rotate-90"}`} /> Propriedades
            </button>
            {propsOpen && (
              <>
                <div className="ob-prop">
                  <span className="ob-prop-key">
                    <Tags className="size-4" /> tags
                  </span>
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                    <TagEditor tags={note.tags} inline={inlineTagsOf(note.blocks)} focusSignal={addingTag} onChange={(tags) => update((n) => ({ ...n, tags }))} />
                  </div>
                </div>
                <div className="ob-prop">
                  <span className="ob-prop-key">
                    <Box className="size-4" /> env
                  </span>
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                    {env && (
                      <EnvChip
                        env={env}
                        onClick={() => setPickingEnv(true)}
                        title={`Roda em ${env.name} (${kindLabel(env)} · ${env.kind === "vbox" ? env.vboxName : env.image}). Clique para trocar.`}
                      />
                    )}
                    {env && (
                      <span className="flex items-center gap-1.5 pl-1 text-[14px] text-muted">
                        <StatusDot status={env.status} /> {env.status === "running" ? "ligado" : STATUS_LABEL[env.status]}
                      </span>
                    )}
                    {env && (
                      <span className="truncate pl-1.5 text-[13px] text-faint" title={kindLabel(env)}>
                        {env.kind === "vbox" ? env.vboxName : env.image}
                      </span>
                    )}
                  </div>
                </div>
                <div className="ob-prop">
                  <span className="ob-prop-key">
                    <FolderOpen className="size-4" /> arquivo
                  </span>
                  <code className="min-w-0 flex-1 truncate font-mono text-[12.5px] text-faint" title="Caminho dentro do ambiente">
                    {note.fullPath}
                  </code>
                </div>
              </>
            )}
          </div>

          {saveError && (
            <Notice
              tone="red"
              icon={<TriangleAlert className="size-4" />}
              title="A nota não foi salva"
              actions={[
                { label: "Tentar agora", onClick: () => ((retryDelay.current = 3000), flush()) },
                { label: "Copiar o texto", onClick: () => copyText(noteAsText(noteRef.current ?? note)) },
              ]}
            >
              {saveError}. Seu texto continua aqui, e o app tenta de novo sozinho.
            </Notice>
          )}
          {note.envMissing && (
            <Notice
              icon={<Box className="size-4" />}
              title={`O ambiente ${note.envName} não existe`}
              actions={[
                { label: "Escolher outro", onClick: () => setPickingEnv(true) },
                { label: `Criar ${note.envName}`, onClick: () => navigate(`/envs?novo=${encodeURIComponent(note.envName)}`) },
              ]}
            >
              Por enquanto a nota roda em main.
            </Notice>
          )}
          {external === "deleted" && (
            <Notice icon={<FileWarning className="size-4" />} title="O arquivo desta nota foi apagado ou movido fora do app">
              O texto que está na tela ainda não foi perdido. Copie o que quiser guardar.
            </Notice>
          )}
          {external === "changed" && (
            <Notice
              icon={<FileWarning className="size-4" />}
              title="O arquivo mudou fora do app"
              actions={[
                { label: "Recarregar do arquivo", onClick: () => ((dirty.current = false), pendingSaves.delete(note.id), setSaveError(""), setSaveState("saved"), load(true)) },
                { label: "Manter a minha", onClick: () => ((dirty.current = true), setExternal(""), flush()) },
              ]}
            >
              Você também tem edições que ainda não foram salvas.
            </Notice>
          )}

          <div className="flex flex-col gap-[18px]">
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
                    {b.type === "cards" && (
                      <CardsBlock
                        content={b.content}
                        onChange={(content) => updateBlock(b.id, { content })}
                        onGenerate={compact ? undefined : () => generateCards()}
                        generating={generatingCards}
                        onExport={exportNoteCards}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {cardMsg && !deleted && (
        <div className="pointer-events-none absolute inset-x-0 bottom-10 z-30 flex justify-center">
          <div role="status" className="pointer-events-auto flex min-h-[42px] max-w-[90%] items-center gap-2.5 rounded-lg border border-line-strong bg-raise px-4 py-2 text-[13px] text-text shadow-xl shadow-black/40">
            <Layers className="size-4 shrink-0 text-link" /> {cardMsg}
          </div>
        </div>
      )}
      {deleted && (
        <div className="pointer-events-none absolute inset-x-0 bottom-10 z-30 flex justify-center">
          <div role="status" className="pointer-events-auto flex h-[42px] items-center gap-4 rounded-lg border border-line-strong bg-raise pr-2 pl-4 shadow-xl shadow-black/40">
            <span className="text-[13px] text-text">Bloco excluído</span>
            <button onClick={undoRemove} className="flex h-7 items-center gap-1.5 rounded px-2 text-[13px] font-medium text-link hover:underline">
              <Undo2 className="size-3.5" /> Desfazer
            </button>
          </div>
        </div>
      )}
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
  const cls = "flex size-6 items-center justify-center rounded text-muted hover:bg-hover hover:text-text disabled:opacity-30";
  return (
    <div className="absolute top-1 -left-8 flex flex-col opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
      <button className={cls} onClick={p.onUp} disabled={p.first} title="Mover para cima" aria-label="Mover bloco para cima">
        <ArrowUp className="size-3.5" />
      </button>
      <button className={cls} onClick={p.onDown} disabled={p.last} title="Mover para baixo" aria-label="Mover bloco para baixo">
        <ArrowDown className="size-3.5" />
      </button>
      <button className={`${cls} hover:text-red`} onClick={p.onDelete} title="Excluir bloco" aria-label="Excluir bloco">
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
