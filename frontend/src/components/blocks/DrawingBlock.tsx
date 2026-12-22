import { Loader2, PenTool } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { parseScene, sceneIsEmpty } from "./scene";

const ExcalidrawEditor = lazy(() => import("./ExcalidrawEditor"));

interface Props {
  content: string;
  autoFocus: boolean;
  onChange: (content: string) => void;
}

export default function DrawingBlock({ content, autoFocus, onChange }: Props) {
  const [editing, setEditing] = useState(autoFocus && sceneIsEmpty(content));
  const empty = sceneIsEmpty(content);

  return (
    <>
      {empty ? (
        <button
          onClick={() => setEditing(true)}
          className="flex h-32 w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-zinc-700 text-sm text-zinc-500 hover:border-violet-500/50 hover:text-zinc-300"
        >
          <PenTool className="size-5" />
          Clique para desenhar
        </button>
      ) : (
        <Preview content={content} onClick={() => setEditing(true)} />
      )}
      {editing && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/90 text-zinc-400">
              <Loader2 className="mr-2 size-5 animate-spin" /> Carregando o Excalidraw…
            </div>
          }
        >
          <ExcalidrawEditor
            content={content}
            onCancel={() => setEditing(false)}
            onDone={(c) => {
              onChange(c);
              setEditing(false);
            }}
          />
        </Suspense>
      )}
    </>
  );
}

function Preview({ content, onClick }: { content: string; onClick: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { exportToSvg } = await import("@excalidraw/excalidraw");
        const s = parseScene(content);
        const svg = await exportToSvg({
          elements: s.elements,
          appState: { ...s.appState, exportBackground: false, exportWithDarkMode: true, exportPadding: 16 } as any,
          files: s.files,
        });
        if (!cancelled && ref.current) {
          ref.current.replaceChildren(svg);
          setError("");
        }
      } catch (e) {
        if (!cancelled) setError(String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [content]);

  return (
    <div
      onClick={onClick}
      title="Clique para editar"
      className="drawing-preview flex cursor-pointer justify-center rounded-lg border border-transparent p-2 hover:border-zinc-800"
    >
      {error ? <span className="text-sm text-red-400">Erro ao renderizar o desenho: {error}</span> : <div ref={ref} />}
    </div>
  );
}
