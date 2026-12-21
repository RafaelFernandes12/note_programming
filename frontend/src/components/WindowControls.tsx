import { Copy, Minus, Square, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Quit, WindowIsMaximised, WindowMinimise, WindowToggleMaximise } from "../../wailsjs/runtime/runtime";

/** Largura dos botões de janela no canto superior direito (as barras abrem espaço para eles). */
export const WINDOW_CONTROLS_WIDTH = 108;

/** Minimizar, maximizar/restaurar e fechar: a janela não tem a barra de título do sistema. */
export default function WindowControls() {
  const [max, setMax] = useState(false);
  useEffect(() => {
    const check = () => WindowIsMaximised().then(setMax, () => {});
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);
  const safe = (fn: () => void) => () => {
    try {
      fn();
    } catch {
      // fora do Wails
    }
  };
  return (
    <div className="absolute top-0 right-0 z-50 flex h-10 items-stretch" style={{ width: WINDOW_CONTROLS_WIDTH }}>
      <button className="win-btn" onClick={safe(WindowMinimise)} title="Minimizar" aria-label="Minimizar">
        <Minus className="size-4" />
      </button>
      <button className="win-btn" onClick={safe(WindowToggleMaximise)} title={max ? "Restaurar" : "Maximizar"} aria-label={max ? "Restaurar" : "Maximizar"}>
        {max ? <Copy className="size-3.5 -scale-x-100" /> : <Square className="size-3.5" />}
      </button>
      <button className="win-btn close" onClick={safe(Quit)} title="Fechar" aria-label="Fechar o app">
        <X className="size-4" />
      </button>
    </div>
  );
}

