import { Hash, Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useData } from "../lib/data";

/** Tags da nota: as do frontmatter (editáveis) e as #tags escritas no texto. */
export default function TagEditor({
  tags,
  inline,
  focusSignal,
  onChange,
}: {
  tags: string[];
  inline: string[];
  focusSignal: number; // muda quando o atalho "adicionar tag" é usado
  onChange: (tags: string[]) => void;
}) {
  const { tags: all, setSearchQuery, setLeftOpen } = useData();
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focusSignal > 0) setAdding(true);
  }, [focusSignal]);
  useEffect(() => {
    if (adding) input.current?.focus();
  }, [adding]);

  const has = (t: string) => tags.some((x) => x.toLowerCase() === t.toLowerCase());
  const add = (raw: string) => {
    const t = raw.trim().replace(/^#+/, "").replace(/\s+/g, "-").replace(/[^\p{L}\p{N}_/-]/gu, "");
    if (t && !/^[\d/_-]+$/.test(t) && !has(t)) onChange([...tags, t]);
    setDraft("");
  };
  const filter = (t: string) => {
    setSearchQuery(`#${t}`);
    setLeftOpen(true);
  };
  const fromText = inline.filter((t) => !has(t));
  const suggestions = all.map((x) => x.tag).filter((t) => !has(t) && t.toLowerCase().includes(draft.toLowerCase().replace(/^#/, "")));

  return (
    <div className="flex flex-wrap items-center gap-1">
      {tags.map((t) => (
        <span key={t} className="tag-chip group">
          <button onClick={() => filter(t)} title={`Ver as notas com #${t}`}>
            #{t}
          </button>
          <button onClick={() => onChange(tags.filter((x) => x !== t))} className="ml-0.5 opacity-50 hover:opacity-100" title="Remover a tag">
            <X className="size-2.5" />
          </button>
        </span>
      ))}
      {fromText.map((t) => (
        <button key={t} onClick={() => filter(t)} className="tag-chip opacity-60" title={`#${t} está escrita no texto (clique para ver as notas com ela)`}>
          #{t}
        </button>
      ))}
      {adding ? (
        <span className="relative">
          <Hash className="absolute top-1/2 left-1.5 size-3 -translate-y-1/2 text-violet-400" />
          <input
            ref={input}
            value={draft}
            list="tag-suggestions"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === "," || e.key === " ") {
                e.preventDefault();
                add(draft);
              } else if (e.key === "Escape") {
                setDraft("");
                setAdding(false);
              } else if (e.key === "Backspace" && !draft && tags.length) {
                onChange(tags.slice(0, -1));
              }
            }}
            onBlur={() => {
              if (draft) add(draft);
              setAdding(false);
            }}
            placeholder="tag"
            className="h-6 w-32 rounded-full border border-violet-500/40 bg-zinc-900 pr-2 pl-5 text-xs text-zinc-100 outline-none"
          />
          <datalist id="tag-suggestions">
            {suggestions.slice(0, 30).map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </span>
      ) : (
        <button
          onClick={() => setAdding(true)}
          className="inline-flex items-center gap-0.5 rounded-full border border-dashed border-zinc-700 px-2 py-0.5 text-xs text-zinc-500 hover:border-zinc-500 hover:text-zinc-300"
          title="Adicionar tag (Ctrl+Shift+3)"
        >
          <Plus className="size-3" /> tag
        </button>
      )}
    </div>
  );
}
