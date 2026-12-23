import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";
import { Copy, FolderOpen, Loader2, PanelRight, SquareTerminal } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useParams } from "react-router";
import MediaViewer from "../components/viewers/MediaViewer";
import { Button } from "../components/ui";
import { errorMessage, filesApi, labApi } from "../lib/api";
import { languageExtension, languageForPath } from "../lib/cm";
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
export function FileView({ rel }: { rel: string }) {
  const { defaultEnv, openSide, openTerminal } = useData();
  const full = `${NOTES}/${rel}`;
  const media = mediaKind(rel);
  const envId = defaultEnv?.id ?? "";
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<FileContent | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setUrl("");
    setFile(null);
    setError("");
    if (!envId) return;
    if (media) labApi.fileUrl(envId, full).then(setUrl);
    else filesApi.read(envId, full).then(setFile, (e) => setError(errorMessage(e)));
  }, [envId, full, media]);

  const extensions = useMemo(() => [...languageExtension(languageForPath(rel)), EditorView.editable.of(false)], [rel]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-zinc-800 px-4 py-1.5 text-xs text-zinc-500">
        <FolderOpen className="size-3.5" />
        <code className="min-w-0 flex-1 truncate">{full}</code>
        <Button size="sm" variant="ghost" onClick={() => navigator.clipboard?.writeText(`![[${rel}]]`)} title="Para colar numa nota">
          <Copy className="size-3.5" /> Copiar embed
        </Button>
        {media && (
          <Button size="sm" variant="ghost" onClick={() => openSide({ kind: "file", envId, path: full, media })}>
            <PanelRight className="size-3.5" /> Abrir ao lado
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => openTerminal(envId, folderOf(full))}>
          <SquareTerminal className="size-3.5" /> Terminal aqui
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {error ? (
          <p className="p-6 text-sm text-red-400">{error}</p>
        ) : media ? (
          url && (
            <Suspense fallback={null}>
              {media === "pdf" ? <PdfViewer url={url} storeKey={`vault:${rel}`} /> : <MediaViewer url={url} media={media} storeKey={`vault:${rel}`} />}
            </Suspense>
          )
        ) : !file ? (
          <p className="flex items-center gap-2 p-6 text-sm text-zinc-500">
            <Loader2 className="size-4 animate-spin" /> Lendo…
          </p>
        ) : file.binary ? (
          <p className="p-6 text-sm text-zinc-400">Arquivo binário (não dá para mostrar como texto).</p>
        ) : (
          <div className="text-[13px]">
            {file.truncated && <p className="border-b border-zinc-800 px-4 py-1.5 text-xs text-amber-300/80">Mostrando só os primeiros 256 KB.</p>}
            <CodeMirror value={file.text} theme={oneDark} extensions={extensions} basicSetup={{ highlightActiveLine: false, foldGutter: false }} />
          </div>
        )}
      </div>
    </div>
  );
}
