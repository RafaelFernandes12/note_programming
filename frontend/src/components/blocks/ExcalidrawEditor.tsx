// Carregado sob demanda (React.lazy): o Excalidraw é grande.
import { WINDOW_CONTROLS_WIDTH } from "../WindowControls";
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
    <div className="fixed inset-0 z-50 flex flex-col bg-bg">
      {/* espaço à direita para os botões da janela, que ficam por cima de tudo */}
      <div className="drag-region flex h-10 shrink-0 items-center gap-2 border-b border-line pl-3" style={{ paddingRight: WINDOW_CONTROLS_WIDTH + 8 }}>
        <span className="text-[13px] text-muted">Desenho</span>
        <div className="ml-auto flex gap-2">
          <button onClick={onCancel} className="h-[30px] rounded-[5px] bg-raise px-3 text-[13px] text-text hover:bg-line-strong">
            Descartar
          </button>
          <button
            onClick={() => onDone(serializeScene(latest.current))}
            className="h-[30px] rounded-[5px] bg-fill px-3 text-[13px] font-medium text-white hover:bg-accent"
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
