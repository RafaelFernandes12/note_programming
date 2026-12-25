import { EditorView } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";
import { Copy, FolderOpen, Loader2, MoreHorizontal, PanelRight, SquareTerminal } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useParams } from "react-router";
import MediaViewer from "../components/viewers/MediaViewer";
import ViewHeader from "../components/ViewHeader";
import { ContextMenu } from "../components/ui";
import { errorMessage, filesApi, labApi } from "../lib/api";
import { languageExtension, languageForPath } from "../lib/cm";
import { notesTheme } from "../lib/cmTheme";
import { folderOf, useData } from "../lib/data";
import { mediaKind } from "../lib/side";
import type { FileContent } from "../lib/types";
const PdfViewer = lazy(() => import("../components/viewers/PdfViewer"));
const NOTES = "/workspace/notes";

/** Um arquivo do cofre que não é nota (imagem, PDF, vídeo, código…), aberto numa aba. */
export default function FilePage() {
  const rel = decodeURIComponent(useParams().path ?? "");
  return <FileView key={rel} rel={rel} />;
}

/** Visualizador de um arquivo do cofre (na aba ou na divisão da área central). */
export function FileView({ rel, nav }: { rel: string; nav?: { back: () => void; forward: () => void; canBack: boolean; canForward: boolean } }) {
  const { defaultEnv, openSide, openTerminal } = useData();
  const full = `${NOTES}/${rel}`;
  const media = mediaKind(rel);
  const envId = defaultEnv?.id ?? "";
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<FileContent | null>(null);
  const [error, setError] = useState("");
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setUrl("");
    setFile(null);
    setError("");
    if (!envId) return;
    if (media) labApi.fileUrl(envId, full).then(setUrl);
    else filesApi.read(envId, full).then(setFile, (e) => setError(errorMessage(e)));
  }, [envId, full, media]);

  const extensions = useMemo(() => [...languageExtension(languageForPath(rel)), EditorView.editable.of(false)], [rel]);
  const folder = folderOf(rel);
  const lines = file && !file.binary ? file.text.replace(/\n$/, "").split("\n").length : 0;
  const copyEmbed = () => {
    navigator.clipboard?.writeText(`![[${rel}]]`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <ViewHeader
        navOverride={nav}
        crumbs={folder ? folder.split("/") : []}
        title={rel.split("/").pop()}
        right={
          <>
            <button className="ob-icon" onClick={copyEmbed} title={copied ? "Copiado" : "Copiar embed (![[…]]) para colar numa nota"} aria-label="Copiar embed">
              <Copy className={`size-4 ${copied ? "text-green" : ""}`} />
            </button>
            <button className="ob-icon" onClick={() => openTerminal(envId, folderOf(full))} title="Terminal na pasta do arquivo" aria-label="Terminal">
              <SquareTerminal className="size-4" />
            </button>
            <button className="ob-icon" onClick={(e) => setMenu({ x: e.clientX - 220, y: e.clientY + 12 })} title="Mais opções" aria-label="Mais opções">
              <MoreHorizontal className="size-4" />
            </button>
          </>
        }
      />
      <div className="min-h-0 flex-1 overflow-auto">
        {error ? (
          <p className="p-6 text-[13px] text-red">{error}</p>
        ) : media ? (
          url && (
            <Suspense fallback={null}>
              {media === "pdf" ? <PdfViewer url={url} storeKey={`vault:${rel}`} /> : <MediaViewer url={url} media={media} storeKey={`vault:${rel}`} />}
            </Suspense>
          )
        ) : !file ? (
          <p className="flex items-center gap-2 p-6 text-[13px] text-muted">
            <Loader2 className="size-4 animate-spin" /> Lendo…
          </p>
        ) : file.binary ? (
          <p className="p-6 text-[13px] text-muted">Arquivo binário: não dá para mostrar como texto.</p>
        ) : (
          <div className="file-text mx-auto max-w-[1128px] px-6 py-4">
            {file.truncated && <p className="pb-3 text-[12px] text-orange">Mostrando só os primeiros 256 KB.</p>}
            <CodeMirror value={file.text} theme={notesTheme} extensions={extensions} basicSetup={{ highlightActiveLine: false, highlightActiveLineGutter: false, foldGutter: false, syntaxHighlighting: false }} />
          </div>
        )}
      </div>
      <div className="absolute right-0 bottom-0 flex h-[27px] max-w-full items-center gap-4 rounded-tl-lg border-t border-l border-line bg-chrome px-3.5 text-[12px] text-muted">
        <span>Só leitura</span>
        {lines > 0 && <span>{lines === 1 ? "1 linha" : `${lines} linhas`}</span>}
        <span className="truncate font-mono">{full}</span>
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            ...(media ? [{ label: "Abrir ao lado da nota", icon: <PanelRight className="size-3.5" />, onClick: () => openSide({ kind: "file", envId, path: full, media }) }] : []),
            { label: "Copiar embed (![[…]])", icon: <Copy className="size-3.5" />, onClick: copyEmbed },
            { label: "Copiar caminho", icon: <FolderOpen className="size-3.5" />, onClick: () => navigator.clipboard?.writeText(full) },
            { label: "Terminal na pasta", icon: <SquareTerminal className="size-3.5" />, onClick: () => openTerminal(envId, folderOf(full)) },
          ]}
        />
      )}
    </div>
  );
}
