import { ChevronDown, ChevronsUpDown, Folder, Hash, Keyboard, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { notesApi } from "../lib/api";
import { runCommand } from "../lib/commands";
import { useData, usePersistent } from "../lib/data";
import { useTabs } from "../lib/tabs";
import type { SearchHit, TagCount } from "../lib/types";
import NotesTree from "./NotesTree";

export default function Sidebar() {
  const { searchQuery: query, setSearchQuery: setQuery, tags } = useData();
  const navigate = useNavigate();
  const tabs = useTabs();
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [width, setWidth] = usePersistent("sidebar.width", 272);
  const [view, setView] = usePersistent<"files" | "search" | "tags">("sidebar.tab", "files");
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const focus = () => {
      setView("search");
      setTimeout(() => {
        searchRef.current?.focus();
        searchRef.current?.select();
      }, 20);
    };
    window.addEventListener("notes-lab:focus-search", focus);
    return () => window.removeEventListener("notes-lab:focus-search", focus);
  }, [setView]);

  useEffect(() => {
    const show = () => setView("files");
    window.addEventListener("notes-lab:show-files", show);
    return () => window.removeEventListener("notes-lab:show-files", show);
  }, [setView]);

  // clicar numa #tag em qualquer lugar preenche a busca: mostra a aba de busca
  useEffect(() => {
    if (query.trim()) setView("search");
  }, [query, setView]);

  // busca no conteúdo (título + texto + código), com debounce
  useEffect(() => {
    if (!query.trim()) {
      setHits(null);
      return;
    }
    const t = setTimeout(() => notesApi.search(query).then(setHits), 150);
    return () => clearTimeout(t);
  }, [query]);

  const startDrag = (e: React.MouseEvent) => {
    const startX = e.clientX;
    const startW = width;
    const move = (ev: MouseEvent) => setWidth(Math.min(520, Math.max(200, startW + ev.clientX - startX)));
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const tab = (v: typeof view, icon: React.ReactNode, label: string) => (
    <button
      className={`flex h-7 w-8 items-center justify-center rounded hover:bg-hover ${view === v ? "bg-hover text-text" : "text-muted hover:text-text"}`}
      title={label}
      aria-label={label}
      aria-pressed={view === v}
      onClick={() => setView(v)}
    >
      {icon}
    </button>
  );

  const words = query
    .split(/\s+/)
    .filter((w) => w && !w.startsWith("#") && !w.startsWith("tag:"))
    .join(" ");
  const total = hits?.reduce((n, h) => n + Math.max(h.matches, h.snippets.length ? 0 : 1), 0) ?? 0;
  const open = (id: string, e: React.MouseEvent, line?: string) => {
    if (e.ctrlKey) tabs.openNewTab(`/note/${id}`);
    else navigate(`/note/${id}`);
    if (line && words) revealInNote(words);
  };

  return (
    <aside className="drag-region relative flex shrink-0 flex-col border-r border-line bg-chrome" style={{ width }} aria-label="Lateral">
      <div onMouseDown={startDrag} className="no-drag absolute inset-y-0 -right-0.5 z-10 w-1 cursor-col-resize hover:bg-accent/40" />
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-2">
        {tab("files", <Folder className="size-4" />, "Notas")}
        {tab("search", <Search className="size-4" />, "Buscar no conteúdo")}
        {tab("tags", <Hash className="size-4" />, `Tags (${tags.length})`)}
      </div>

      {view === "search" && (
        <div className="no-drag flex items-center px-3 pt-2.5 pb-1.5">
          <div className="flex h-[30px] flex-1 items-center gap-1.5 rounded-[5px] border border-line-strong bg-raise px-2 focus-within:border-accent">
            <Search className="size-3.5 shrink-0 text-muted" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setQuery("");
                if (e.key === "Enter" && hits?.[0]) navigate(`/note/${hits[0].id}`);
              }}
              placeholder="Buscar… (#tag filtra)"
              aria-label="Buscar no conteúdo"
              className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-text outline-none placeholder:text-faint"
            />
            {query && (
              <button onClick={() => setQuery("")} className="flex size-5 items-center justify-center rounded text-muted hover:text-text" title="Limpar busca" aria-label="Limpar busca">
                <X className="size-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      <div className="no-drag min-h-0 flex-1 overflow-y-auto px-2 pb-3" style={{ scrollbarWidth: "none" }}>
        {view === "search" ? (
          !hits ? (
            <p className="px-1.5 py-2 text-[12px] leading-[18px] text-muted">Busca no título, no texto e no código das notas. Use #tag para filtrar por tag.</p>
          ) : hits.length === 0 ? (
            <p className="px-1.5 py-2 text-[13px] text-muted">Nada encontrado.</p>
          ) : (
            <div className="flex flex-col gap-1">
              <div className="flex h-7 items-center px-1.5 text-[12px] text-muted">
                {total} resultado{total === 1 ? "" : "s"} em {hits.length} nota{hits.length === 1 ? "" : "s"}
              </div>
              {hits.map((h) => (
                <SearchGroup key={h.id} hit={h} words={words} onOpen={open} />
              ))}
            </div>
          )
        ) : view === "tags" ? (
          <TagList tags={tags} onPick={(t) => setQuery(`#${t}`)} />
        ) : (
          <NotesTree />
        )}
      </div>
      <div className="flex h-10 shrink-0 items-center gap-1.5 border-t border-line pr-2 pl-3.5">
        <ChevronsUpDown className="size-3.5 shrink-0 text-muted" />
        <button onClick={() => navigate("/")} className="no-drag truncate text-[13px] leading-[18px] font-medium text-text hover:underline" title="Início">
          Notes Lab
        </button>
        <span className="flex-1" />
        <button onClick={() => runCommand("shortcuts")} className="ob-icon no-drag" title="Atalhos (F1)" aria-label="Atalhos">
          <Keyboard className="size-4" />
        </button>
      </div>
    </aside>
  );
}

/** Uma nota nos resultados da busca: título, quantas linhas e um cartão por trecho. */
function SearchGroup({ hit, words, onOpen }: { hit: SearchHit; words: string; onOpen: (id: string, e: React.MouseEvent, line?: string) => void }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="flex flex-col gap-1 pb-2">
      <div className="flex h-[26px] items-center gap-1 px-1.5">
        <button onClick={() => setOpen((o) => !o)} className="flex size-4 items-center justify-center text-muted" aria-label={open ? "Recolher" : "Mostrar trechos"} aria-expanded={open}>
          <ChevronDown className={`size-3.5 transition-transform ${open ? "" : "-rotate-90"}`} />
        </button>
        <button
          onClick={(e) => onOpen(hit.id, e)}
          onAuxClick={(e) => e.button === 1 && onOpen(hit.id, { ...e, ctrlKey: true } as React.MouseEvent)}
          className="min-w-0 flex-1 truncate text-left text-[13px] leading-6 font-medium text-text hover:underline"
          title={hit.path}
        >
          {hit.title}
        </button>
        {hit.matches > 0 && <span className="text-[12px] text-faint">{hit.matches}</span>}
      </div>
      {open &&
        hit.snippets.map((line, i) => (
          <button
            key={i}
            onClick={(e) => onOpen(hit.id, e, line)}
            className="rounded border border-line bg-bg px-2.5 py-1.5 text-left text-[13px] leading-[19px] text-muted hover:border-edge focus-visible:border-accent"
          >
            <Highlight text={line} words={words} />
          </button>
        ))}
    </div>
  );
}

/** Destaca a busca (sem diferenciar maiúsculas) dentro do trecho. */
function Highlight({ text, words }: { text: string; words: string }) {
  if (!words) return <>{text}</>;
  const lower = text.toLowerCase();
  const q = words.toLowerCase();
  const out: React.ReactNode[] = [];
  let i = 0;
  for (let at = lower.indexOf(q); at >= 0 && q; at = lower.indexOf(q, at + q.length)) {
    if (at > i) out.push(text.slice(i, at));
    out.push(
      <mark key={at} className="bg-transparent font-semibold text-yellow">
        {text.slice(at, at + q.length)}
      </mark>,
    );
    i = at + q.length;
  }
  out.push(text.slice(i));
  return <>{out}</>;
}

/** Depois de abrir a nota, rola até a primeira linha com a busca e a destaca. */
function revealInNote(words: string) {
  const q = words.toLowerCase();
  let tries = 0;
  const find = () => {
    const lines = document.querySelectorAll<HTMLElement>("main [data-note-body] .cm-line");
    for (const l of lines) {
      if (l.textContent?.toLowerCase().includes(q)) {
        l.scrollIntoView({ block: "center" });
        l.classList.add("search-flash");
        setTimeout(() => l.classList.remove("search-flash"), 1600);
        return;
      }
    }
    if (++tries < 15) setTimeout(find, 120);
  };
  setTimeout(find, 150);
}

/** Tags em árvore ("redes/tcp" fica dentro de "redes"); clicar filtra as notas. */
function TagList({ tags, onPick }: { tags: TagCount[]; onPick: (tag: string) => void }) {
  const rows = useMemo(() => {
    const total = new Map<string, number>();
    for (const t of tags) {
      const parts = t.tag.split("/");
      for (let i = 1; i <= parts.length; i++) {
        const k = parts.slice(0, i).join("/");
        total.set(k, (total.get(k) ?? 0) + (i === parts.length ? t.count : 0));
      }
    }
    return [...total.keys()].sort((a, b) => a.localeCompare(b, "pt-BR", { sensitivity: "base" })).map((k) => ({ tag: k, count: total.get(k)! }));
  }, [tags]);
  if (rows.length === 0)
    return <p className="px-1.5 py-2 text-[12px] leading-[18px] text-muted">Nenhuma tag ainda. Escreva #tag no texto ou use o “+ tag” no topo da nota.</p>;
  return (
    <div className="flex flex-col gap-px pt-1">
      {rows.map((r) => {
        const depth = r.tag.split("/").length - 1;
        return (
          <button
            key={r.tag}
            onClick={() => onPick(r.tag)}
            className="flex h-[26px] items-center gap-1.5 rounded pr-2 text-left text-[13px] text-muted hover:bg-hover hover:text-text"
            style={{ paddingLeft: 8 + depth * 14 }}
          >
            <Hash className="size-3.5 text-link" />
            <span className="min-w-0 flex-1 truncate">{r.tag.split("/").pop()}</span>
            {r.count > 0 && <span className="text-[12px] text-faint">{r.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
