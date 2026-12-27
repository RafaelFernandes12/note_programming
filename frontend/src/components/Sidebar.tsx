import { FlaskConical, FolderOpen, Hash, Keyboard, PanelLeftClose, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { NavLink, useNavigate } from "react-router";
import { notesApi } from "../lib/api";
import { runCommand } from "../lib/commands";
import { useData, usePersistent } from "../lib/data";
import { useTabs } from "../lib/tabs";
import type { SearchHit, TagCount } from "../lib/types";
import NotesTree from "./NotesTree";
import { EnvIcon } from "./ui";

export default function Sidebar() {
  const { envById, searchQuery: query, setSearchQuery: setQuery, setLeftOpen, tags } = useData();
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
    <button className={`ob-icon p-1.5 ${view === v ? "active" : ""}`} title={label} onClick={() => setView(v)}>
      {icon}
    </button>
  );

  return (
    <aside className="ob-bg-2 ob-border relative flex shrink-0 flex-col border-r" style={{ width }}>
      <div onMouseDown={startDrag} className="absolute inset-y-0 -right-0.5 z-10 w-1 cursor-col-resize hover:bg-violet-500/40" />
      <div className="drag-region flex h-10 shrink-0 items-center gap-0.5 px-2">
        {tab("files", <FolderOpen className="size-4" />, "Arquivos do cofre")}
        {tab("search", <Search className="size-4" />, "Buscar (Ctrl+K)")}
        {tab("tags", <Hash className="size-4" />, `Tags (${tags.length})`)}
        <button onClick={() => setLeftOpen(false)} title="Esconder a barra (Ctrl+B)" className="ob-icon ml-auto p-1.5">
          <PanelLeftClose className="size-4" />
        </button>
      </div>

      {view === "search" && (
        <div className="px-2 pb-2">
          <div className="flex items-center gap-2 rounded-md border px-2" style={{ borderColor: "var(--ob-border)", background: "var(--ob-bg)" }}>
            <Search className="size-3.5 text-zinc-500" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setQuery("");
                if (e.key === "Enter" && hits?.[0]) navigate(`/note/${hits[0].id}`);
              }}
              placeholder="Buscar… (#tag filtra)"
              className="h-7 w-full bg-transparent text-sm outline-none placeholder:text-zinc-600"
            />
            {query && (
              <button onClick={() => setQuery("")} className="text-zinc-500 hover:text-zinc-200" title="Limpar">
                <X className="size-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      <nav className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-4">
        {view === "search" ? (
          !hits ? (
            <p className="px-2 py-3 text-xs leading-relaxed text-zinc-500">Busca no título, no texto e no código das notas. Use #tag para filtrar por tag.</p>
          ) : hits.length === 0 ? (
            <p className="px-2 py-4 text-sm text-zinc-500">Nada encontrado.</p>
          ) : (
            hits.map((h) => {
              const env = envById.get(h.envId);
              return (
                <button
                  key={h.id}
                  onClick={(e) => (e.ctrlKey ? tabs.openNewTab(`/note/${h.id}`) : navigate(`/note/${h.id}`))}
                  onAuxClick={(e) => e.button === 1 && tabs.openNewTab(`/note/${h.id}`)}
                  className="block w-full rounded-md px-2 py-1.5 text-left hover:bg-[var(--ob-hover)]"
                >
                  <div className="truncate text-sm text-zinc-200">{h.title}</div>
                  <div className="flex items-center gap-1 truncate text-[11px] text-zinc-600">
                    {h.path}
                    {env && !env.isDefault && (
                      <>
                        {" · "}
                        <EnvIcon kind={env.kind} className="size-3" /> {env.name}
                      </>
                    )}
                  </div>
                  {h.snippet && <div className="line-clamp-2 text-xs text-zinc-500">{h.snippet}</div>}
                </button>
              );
            })
          )
        ) : view === "tags" ? (
          <TagList tags={tags} onPick={(t) => setQuery(`#${t}`)} />
        ) : (
          <NotesTree />
        )}
      </nav>
      <div className="ob-border flex h-9 shrink-0 items-center gap-1 border-t px-2 text-xs" style={{ color: "var(--ob-muted)" }}>
        <NavLink to="/" className="flex min-w-0 items-center gap-1.5 rounded px-1.5 py-1 hover:bg-[var(--ob-hover)]" title="Início">
          <FlaskConical className="size-3.5 text-violet-400" />
          <span className="truncate font-medium" style={{ color: "var(--ob-text)" }}>
            Notes Lab
          </span>
        </NavLink>
        <span className="flex-1" />
        <button onClick={() => runCommand("shortcuts")} className="ob-icon p-1" title="Atalhos (F1) · Ctrl+P abre nota">
          <Keyboard className="size-3.5" />
        </button>
      </div>
    </aside>
  );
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
    return <p className="px-2 py-4 text-xs leading-relaxed text-zinc-500">Nenhuma tag ainda. Escreva #tag no texto ou use o “+ tag” no topo da nota.</p>;
  return (
    <div className="flex flex-col">
      {rows.map((r) => {
        const depth = r.tag.split("/").length - 1;
        return (
          <button
            key={r.tag}
            onClick={() => onPick(r.tag)}
            className="flex items-center gap-1 rounded-md py-1 pr-2 text-left text-sm text-zinc-300 hover:bg-[var(--ob-hover)]"
            style={{ paddingLeft: 8 + depth * 12 }}
          >
            <Hash className="size-3 text-violet-400" />
            <span className="min-w-0 flex-1 truncate">{r.tag.split("/").pop()}</span>
            {r.count > 0 && <span className="text-xs text-zinc-600">{r.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
