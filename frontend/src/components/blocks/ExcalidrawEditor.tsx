// Carregado sob demanda (React.lazy): o Excalidraw é grande.
import { Excalidraw } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import { useRef } from "react";
import { parseScene, serializeScene, type Scene } from "./scene";

interface Props {
  content: string;
  onDone: (content: string) => void;
  onCancel: () => void;
}

export default function ExcalidrawEditor({ content, onDone, onCancel }: Props) {
  const initial = parseScene(content);
  const latest = useRef<Scene>(initial);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-zinc-950">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-zinc-800 px-3">
        <span className="text-sm text-zinc-400">Desenho</span>
        <div className="ml-auto flex gap-2">
          <button onClick={onCancel} className="h-7 rounded-md px-3 text-sm text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100">
            Descartar
          </button>
          <button
            onClick={() => onDone(serializeScene(latest.current))}
            className="h-7 rounded-md bg-violet-600 px-3 text-sm font-medium text-white hover:bg-violet-500"
          >
            Concluir
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1">
        <Excalidraw
          theme="dark"
          langCode="pt-BR"
          initialData={{
            elements: initial.elements as any,
            appState: { ...initial.appState, theme: "dark" } as any,
            files: initial.files as any,
            scrollToContent: true,
          }}
          onChange={(elements, appState, files) => {
            latest.current = {
              elements: elements as any,
              appState: { viewBackgroundColor: appState.viewBackgroundColor, gridSize: appState.gridSize },
              files: files as any,
            };
          }}
        />
      </div>
    </div>
  );
}
