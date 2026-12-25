import { Download, Layers, Loader2, Plus, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { newCardId, parseCards, serializeCards, type FlashCard } from "../../lib/cards";

interface Props {
  content: string;
  onChange: (content: string) => void;
  /** Gerar mais cards com o Claude (a nota decide o contexto). */
  onGenerate?: () => void;
  generating?: boolean;
  onExport?: () => void;
  /** Título no cabeçalho (na página de cards, o nome da nota). */
  title?: string;
}

/** Campo que cresce com o texto. */
function AutoText({ value, onChange, placeholder, label, mono }: { value: string; onChange: (v: string) => void; placeholder: string; label: string; mono?: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = el.scrollHeight + "px";
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      aria-label={label}
      className={`w-full resize-none overflow-hidden bg-transparent text-[14px] leading-[21px] text-text outline-none placeholder:text-faint ${mono ? "font-mono" : ""}`}
    />
  );
}

/** Cards do Anki de uma nota: pergunta e resposta editáveis, gerar com o Claude e exportar. */
export default function CardsBlock({ content, onChange, onGenerate, generating, onExport, title }: Props) {
  const [cards, setCards] = useState<FlashCard[]>(() => parseCards(content));
  const last = useRef(content);
  // o conteúdo mudou por fora (Claude, seleção, arquivo editado): relê
  useEffect(() => {
    if (content !== last.current) {
      last.current = content;
      setCards(parseCards(content));
    }
  }, [content]);
  const commit = (next: FlashCard[]) => {
    setCards(next);
    const text = serializeCards(next);
    last.current = text;
    onChange(text);
  };
  const update = (id: string, patch: Partial<FlashCard>) => commit(cards.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  const missing = cards.filter((c) => !c.front.trim() || !c.back.trim()).length;

  return (
    <div className="cards-block overflow-hidden rounded-lg border border-line bg-alt">
      <div className="flex h-[38px] items-center gap-1 pr-1.5 pl-3">
        <Layers className="size-4 text-link" />
        <span className="text-[13px] font-medium text-text">{title ?? "Cards do Anki"}</span>
        <span className="text-[12px] text-faint">
          {cards.length} {cards.length === 1 ? "card" : "cards"}
          {missing > 0 && <span className="text-orange"> · {missing} incompleto{missing === 1 ? "" : "s"}</span>}
        </span>
        <span className="flex-1" />
        {onGenerate && (
          <button onClick={onGenerate} disabled={generating} className="flex h-7 items-center gap-1.5 rounded px-2 text-[12px] text-link hover:bg-hover disabled:opacity-60" title="O Claude lê a nota e cria cards sucintos e atômicos (sem repetir os que já existem)">
            {generating ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
            {generating ? "Gerando…" : cards.length ? "Gerar mais" : "Gerar com o Claude"}
          </button>
        )}
        <button onClick={() => commit([...cards, { id: newCardId(), front: "", back: "" }])} className="ob-icon" title="Novo card" aria-label="Novo card">
          <Plus className="size-4" />
        </button>
        {onExport && cards.length > 0 && (
          <button onClick={onExport} className="ob-icon" title="Exportar os cards desta nota para o Anki" aria-label="Exportar para o Anki">
            <Download className="size-4" />
          </button>
        )}
      </div>
      {cards.length === 0 ? (
        <p className="border-t border-line px-3.5 py-3 text-[13px] leading-[19px] text-muted">
          Nenhum card ainda. Gere com o Claude, clique em + ou selecione um trecho da nota e use o botão direito: “usar como pergunta” e “usar como resposta”.
        </p>
      ) : (
        <ol className="flex flex-col">
          {cards.map((c, i) => (
            <li key={c.id} className="group grid grid-cols-[22px_1fr_28px] gap-x-2 border-t border-line py-2 pr-1.5 pl-3">
              <span className="pt-[1px] text-right text-[12px] leading-[21px] text-faint">{i + 1}</span>
              <div className="flex min-w-0 flex-col gap-1">
                <div className={`flex gap-2 ${c.front.trim() ? "" : "rounded bg-orange-soft px-1"}`}>
                  <span className="w-4 shrink-0 text-[12px] leading-[21px] font-semibold text-link" title="Pergunta">P</span>
                  <AutoText value={c.front} onChange={(v) => update(c.id, { front: v })} placeholder="Pergunta" label={`Pergunta do card ${i + 1}`} />
                </div>
                <div className={`flex gap-2 ${c.back.trim() ? "" : "rounded bg-orange-soft px-1"}`}>
                  <span className="w-4 shrink-0 text-[12px] leading-[21px] font-semibold text-muted" title="Resposta">R</span>
                  <AutoText value={c.back} onChange={(v) => update(c.id, { back: v })} placeholder="Resposta" label={`Resposta do card ${i + 1}`} />
                </div>
              </div>
              <button
                onClick={() => commit(cards.filter((x) => x.id !== c.id))}
                className="flex size-7 items-center justify-center rounded text-muted opacity-0 group-hover:opacity-100 hover:bg-red-soft hover:text-red focus-visible:opacity-100"
                title="Excluir card"
                aria-label={`Excluir card ${i + 1}`}
              >
                <Trash2 className="size-3.5" />
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
