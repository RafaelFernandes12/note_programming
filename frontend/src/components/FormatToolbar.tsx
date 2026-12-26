import {
  Bold,
  Brackets,
  Code,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Heading5,
  Heading6,
  Highlighter,
  Italic,
  Link,
  List,
  ListOrdered,
  ListTodo,
  Minus,
  Pilcrow,
  Redo2,
  RemoveFormatting,
  SquareCode,
  Strikethrough,
  Table,
  TextQuote,
  Underline,
  Undo2,
} from "lucide-react";
import { EditorView } from "@codemirror/view";
import { useEffect, useState, type ReactNode, type RefObject } from "react";
import { formatCombo, keysFor } from "../lib/commands";
import { lastMdView, onLastMdView, runFormat } from "../lib/mdFormat";
import { ContextMenu, type MenuItem } from "./ui";
import { Mic, MicOff } from "lucide-react";
import { useDictation } from "../lib/dictation";

/** Microfone do ditado: aperta para falar, aperta de novo para inserir no cursor. */
function DictateButton({ ic }: { ic: string }) {
  const d = useDictation();
  const k = keysFor("dictate")[0];
  const on = d.state === "recording" || d.state === "starting";
  const busy = d.state === "transcribing" || d.state === "cleaning";
  return (
    <button
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => d.toggle("button")}
      onContextMenu={(e) => (e.preventDefault(), d.setSettingsOpen(true))}
      disabled={busy}
      aria-pressed={on}
      title={`${on ? "Inserir o que foi dito" : "Ditar"}${k ? ` (${formatCombo(k)}, segure e fale)` : ""} · botão direito: opções`}
      aria-label="Ditar"
      className={on ? "!bg-red-soft !text-red" : ""}
    >
      {on ? <MicOff className={ic} /> : <Mic className={ic} />}
    </button>
  );
}

/**
 * Barra de formatação acima da nota (como o plugin "Editing Toolbar" do
 * Obsidian). Age no bloco de texto desta nota que teve o foco por último.
 */
export default function FormatToolbar({ bodyRef }: { bodyRef: RefObject<HTMLElement | null> }) {
  const [, setTick] = useState(0);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  useEffect(() => onLastMdView(() => setTick((x) => x + 1)), []);

  // o último bloco de texto focado, se for desta nota; senão o primeiro bloco de texto dela
  const target = (): EditorView | null => {
    const v = lastMdView();
    if (v && bodyRef.current?.contains(v.dom)) return v;
    const el = bodyRef.current?.querySelector<HTMLElement>(".md-live .cm-editor");
    return el ? EditorView.findFromDOM(el) : null;
  };
  const run = (id: string) => runFormat(id, target());
  const hint = (label: string, id: string) => {
    const k = keysFor(id)[0];
    return k ? `${label} (${formatCombo(k)})` : label;
  };
  const btn = (id: string, icon: ReactNode, label: string) => (
    <button
      key={id}
      title={hint(label, id)}
      // mousedown sem tirar o foco do texto (a seleção continua lá)
      onMouseDown={(e) => {
        e.preventDefault();
        run(id);
      }}
    >
      {icon}
    </button>
  );
  const ic = "size-4";
  const headings: MenuItem[] = [
    ...[Heading1, Heading2, Heading3, Heading4, Heading5, Heading6].map<MenuItem>((H, i) => ({
      label: `Título ${i + 1}`,
      icon: <H className="size-3.5" />,
      hint: formatCombo(keysFor(`fmtH${i + 1}`)[0] ?? ""),
      onClick: () => run(`fmtH${i + 1}`),
    })),
    "sep",
    { label: "Texto normal", icon: <Pilcrow className="size-3.5" />, hint: formatCombo(keysFor("fmtParagraph")[0] ?? ""), onClick: () => run("fmtParagraph") },
  ];

  return (
    <div className="fmt-bar" onMouseDown={(e) => e.preventDefault()}>
      {btn("fmtUndo", <Undo2 className={ic} />, "Desfazer (Ctrl Z)")}
      {btn("fmtRedo", <Redo2 className={ic} />, "Refazer (Ctrl Shift Z)")}
      {btn("fmtClear", <RemoveFormatting className={ic} />, "Limpar formatação")}
      <span className="sep" />
      {btn("fmtH1", <Heading1 className={ic} />, "Título 1")}
      {btn("fmtH2", <Heading2 className={ic} />, "Título 2")}
      {btn("fmtH3", <Heading3 className={ic} />, "Título 3")}
      <button
        title="Outros títulos"
        onMouseDown={(e) => {
          e.preventDefault();
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setMenu({ x: r.left, y: r.bottom + 4, items: headings });
        }}
      >
        H<span className="text-[12px] font-normal">n</span>
      </button>
      <span className="sep" />
      {btn("fmtBold", <Bold className={ic} />, "Negrito")}
      {btn("fmtItalic", <Italic className={ic} />, "Itálico")}
      {btn("fmtStrike", <Strikethrough className={ic} />, "Tachado")}
      {btn("fmtUnderline", <Underline className={ic} />, "Sublinhado")}
      {btn("fmtHighlight", <Highlighter className={ic} />, "Destaque")}
      {btn("fmtCode", <Code className={ic} />, "Código no texto")}
      {btn("fmtCodeBlock", <SquareCode className={ic} />, "Bloco de código")}
      <span className="sep" />
      {btn("fmtLink", <Link className={ic} />, "Link")}
      {btn("fmtWikilink", <Brackets className={ic} />, "Link para nota [[…]]")}
      {btn("fmtTable", <Table className={ic} />, "Tabela")}
      {btn("fmtHr", <Minus className={ic} />, "Linha horizontal")}
      <span className="sep" />
      {btn("fmtTask", <ListTodo className={ic} />, "Tarefa")}
      {btn("fmtBullet", <List className={ic} />, "Lista")}
      {btn("fmtNumbered", <ListOrdered className={ic} />, "Lista numerada")}
      {btn("fmtQuote", <TextQuote className={ic} />, "Citação")}
      <span className="sep" />
      <DictateButton ic={ic} />
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  );
}
