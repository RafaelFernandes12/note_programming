import { EditorView, keymap } from "@codemirror/view";
import { Prec } from "@codemirror/state";
import CodeMirror from "@uiw/react-codemirror";
import { useEffect, useMemo, useRef } from "react";
import { filesApi } from "../../lib/api";
import { droppedUrlMarkdown, embedPath, filesOf, insertAt } from "../../lib/attachments";
import { wikilinkCompletion } from "../../lib/cm";
import { useData } from "../../lib/data";
import { livePreview, refreshLive, safeInsertPos } from "../../lib/livePreview";
import { setLastMdView } from "../../lib/mdFormat";

interface Props {
  content: string;
  autoFocus: boolean;
  onChange: (content: string) => void;
  onOpenLink: (title: string, mode?: "same" | "tab" | "beside") => void;
  onOpenUrl: (href: string) => void;
  /** Ambiente e pasta da nota (no ambiente), para achar as imagens. */
  envId: string;
  noteDir: string;
  /** Grava imagens coladas e devolve o markdown de cada uma. */
  onPasteFiles: (files: File[]) => Promise<string[]>;
}

/**
 * Bloco de texto, como o editor do Obsidian no modo "Live Preview": sempre
 * formatado, com a marcação aparecendo só na linha do cursor (ver livePreview).
 */
export default function MarkdownBlock({ content, autoFocus, onChange, onOpenLink, onOpenUrl, envId, noteDir, onPasteFiles }: Props) {
  const { notes, tags, setSearchQuery, setLeftOpen } = useData();
  // tudo que as extensões usam vai por refs: as extensões são criadas uma vez só
  // (recriá-las a cada tecla refaria o editor e as imagens piscariam)
  const titlesRef = useRef<string[]>([]);
  titlesRef.current = notes.map((n) => n.title);
  const existing = useMemo(() => new Set(notes.map((n) => n.title.toLowerCase())), [notes]);
  const existingRef = useRef(existing);
  existingRef.current = existing;
  const tagsRef = useRef<string[]>([]);
  tagsRef.current = tags.map((t) => t.tag);
  const pasteRef = useRef(onPasteFiles);
  pasteRef.current = onPasteFiles;
  const openUrlRef = useRef(onOpenUrl);
  openUrlRef.current = onOpenUrl;
  const openLinkRef = useRef(onOpenLink);
  openLinkRef.current = onOpenLink;
  const envRef = useRef({ envId, noteDir });
  envRef.current = { envId, noteDir };
  const uiRef = useRef({ setSearchQuery, setLeftOpen });
  uiRef.current = { setSearchQuery, setLeftOpen };
  const viewRef = useRef<EditorView | null>(null);

  // anexos do cofre, para o autocomplete de ![[
  const filesRef = useRef<string[]>([]);
  const loadFiles = () =>
    filesApi.list(envRef.current.envId, "/workspace/notes/assets").then(
      (l) => (filesRef.current = l.entries.filter((e) => e.type === "file" && !e.name.endsWith(".excalidraw")).map((e) => `assets/${e.name}`)),
      () => (filesRef.current = []),
    );

  const extensions = useMemo(
    () => [
      livePreview({
        envId: () => envRef.current.envId,
        noteDir: () => envRef.current.noteDir,
        exists: (t) => existingRef.current.has(t),
        openWiki: (title, e) => {
          const ctrl = e.ctrlKey || e.metaKey;
          openLinkRef.current(title, e.altKey || (ctrl && e.shiftKey) ? "beside" : ctrl ? "tab" : "same");
        },
        openUrl: (href) => openUrlRef.current(href), // a nota resolve URL / caminho relativo
        openFile: (target) => openUrlRef.current(embedPath(target)),
        openTag: (tag) => {
          uiRef.current.setSearchQuery(`#${tag}`);
          uiRef.current.setLeftOpen(true);
        },
      }),
      wikilinkCompletion(
        () => titlesRef.current,
        () => tagsRef.current,
        () => filesRef.current,
      ),
      Prec.highest(
        keymap.of([
          {
            key: "Escape",
            run: (view) => {
              view.contentDOM.blur();
              return true;
            },
          },
        ]),
      ),
      EditorView.domEventHandlers({
        focus: (_e, view) => {
          setLastMdView(view);
          loadFiles();
          return false;
        },
        // print/imagem colada: grava em assets/ e insere ![[...]] no cursor.
        // Texto copiado (mesmo com imagem junto, ex.: planilha) cola como texto.
        paste: (e, view) => {
          const files = filesOf(e.clipboardData);
          if (!files.length || e.clipboardData?.getData("text/plain")) return false;
          e.preventDefault();
          let { from, to } = view.state.selection.main;
          if (from === to) from = to = safeInsertPos(view.state, from);
          pasteRef.current(files).then(
            (md) => insertAt(view, from, to, md),
            () => {},
          );
          return true;
        },
        // arquivos e links soltos: quem insere é a nota (NoteEditor), que também
        // recebe o drop nativo do Wails; aqui só impede o CodeMirror de colar o
        // conteúdo do arquivo como texto
        drop: (e) => {
          if (filesOf(e.dataTransfer).length || droppedUrlMarkdown(e.dataTransfer)) {
            e.preventDefault();
            return true;
          }
          return false;
        },
      }),
    ],
    [], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // a lista de notas mudou (nota criada/renomeada): reavalia os [[links]] "fantasmas"
  useEffect(() => {
    const v = viewRef.current;
    if (v) v.dispatch({ effects: refreshLive.of(null) });
  }, [existing]);

  return (
    <div className="md-live">
      <CodeMirror
        value={content}
        onChange={onChange}
        theme="none"
        autoFocus={autoFocus || content === ""}
        placeholder="Escreva em markdown… use [[ para linkar outra nota"
        basicSetup={{
          lineNumbers: false,
          foldGutter: false,
          highlightActiveLine: false,
          highlightActiveLineGutter: false,
          highlightSelectionMatches: false,
          closeBrackets: false,
          autocompletion: false,
          bracketMatching: false,
          indentOnInput: false,
          syntaxHighlighting: false,
        }}
        extensions={extensions}
        onCreateEditor={(view) => {
          viewRef.current = view;
        }}
      />
    </div>
  );
}
