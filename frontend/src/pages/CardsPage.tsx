import { Download, Layers, Loader2, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import CardsBlock from "../components/blocks/CardsBlock";
import ViewHeader from "../components/ViewHeader";
import { Button, inputClass, Notice, Segmented } from "../components/ui";
import { errorMessage, newBlockId, notesApi } from "../lib/api";
import { addCardsToBlocks, cardsApi, cardsOfNote, deckName, newCardId, noteTextForCards, type ExportCard } from "../lib/cards";
import { useData, usePersistent } from "../lib/data";
import type { Note } from "../lib/types";
import { inlineTagsOf } from "../lib/wikilinks";

type Source = "tag" | "folder" | "all";

/** Cards do Anki de várias notas (por tag, por pasta ou todas): gerar, revisar e exportar um baralho. */
export default function CardsPage() {
  const { notes, tags, folders } = useData();
  const navigate = useNavigate();
  const [source, setSource] = usePersistent<Source>("cards.source", "tag");
  const [tag, setTag] = usePersistent("cards.tag", "");
  const [folder, setFolder] = usePersistent("cards.folder", "");
  const [loaded, setLoaded] = useState<Record<string, Note>>({});
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [bulk, setBulk] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [deck, setDeck] = useState("");
  const deckEdited = useRef(false);

  const picked = useMemo(() => {
    const list =
      source === "tag"
        ? tag
          ? notes.filter((n) => n.tags.some((t) => t.toLowerCase() === tag.toLowerCase() || t.toLowerCase().startsWith(tag.toLowerCase() + "/")))
          : []
        : source === "folder"
          ? notes.filter((n) => (folder ? n.path.startsWith(folder + "/") : !n.path.includes("/")))
          : notes;
    return [...list].sort((a, b) => a.path.localeCompare(b.path, "pt-BR"));
  }, [notes, source, tag, folder]);

  // nome do baralho segue a escolha, até a pessoa editar
  useEffect(() => {
    if (deckEdited.current) return;
    setDeck(source === "tag" ? deckName(tag || "Notes Lab") : source === "folder" ? deckName(folder || "Notes Lab") : "Notes Lab");
  }, [source, tag, folder]);

  // carrega as notas escolhidas (os cards ficam dentro delas)
  const key = picked.map((n) => n.id + n.updatedAt).join(",");
  useEffect(() => {
    let cancel = false;
    setLoading(true);
    Promise.all(picked.slice(0, 300).map((n) => notesApi.get(n.id).catch(() => null)))
      .then((list) => {
        if (cancel) return;
        setLoaded(Object.fromEntries(list.filter((n): n is Note => !!n).map((n) => [n.id, n])));
      })
      .finally(() => !cancel && setLoading(false));
    return () => {
      cancel = true;
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = picked.map((n) => loaded[n.id]).filter((n): n is Note => !!n);
  const total = list.reduce((s, n) => s + cardsOfNote(n).length, 0);
  const without = list.filter((n) => cardsOfNote(n).length === 0 && noteTextForCards(n.blocks).trim());

  const tagsOf = (n: Note) => [...new Set([...n.tags, ...inlineTagsOf(n.blocks)])];
  const save = async (n: Note, blocks: Note["blocks"]) => {
    setLoaded((m) => ({ ...m, [n.id]: { ...n, blocks } }));
    try {
      const saved = await notesApi.save(n.id, n.title, n.tags, blocks);
      setLoaded((m) => ({ ...m, [n.id]: { ...m[n.id], path: saved.path } }));
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  // edição dos cards: salva na nota com uma pequena espera
  const timers = useRef<Record<string, number>>({});
  const editCards = (n: Note, blockId: string, content: string) => {
    const blocks = n.blocks.map((b) => (b.id === blockId ? { ...b, content } : b));
    setLoaded((m) => ({ ...m, [n.id]: { ...n, blocks } }));
    window.clearTimeout(timers.current[n.id]);
    timers.current[n.id] = window.setTimeout(() => save({ ...n, blocks }, blocks), 600);
  };

  const generate = async (n: Note) => {
    setBusy((b) => ({ ...b, [n.id]: true }));
    try {
      const made = await cardsApi.generate({
        title: n.title,
        tags: tagsOf(n),
        content: noteTextForCards(n.blocks),
        existing: cardsOfNote(n).map(({ front, back }) => ({ front, back })),
      });
      const latest = (await notesApi.get(n.id).catch(() => null)) ?? n; // pode ter mudado enquanto o Claude pensava
      const { blocks } = addCardsToBlocks(latest.blocks, (c) => [...c, ...made.map((m) => ({ id: newCardId(), ...m }))], newBlockId);
      await save(latest, blocks);
      return made.length;
    } catch (e) {
      setError(`${n.title}: ${errorMessage(e)}`);
      return 0;
    } finally {
      setBusy((b) => ({ ...b, [n.id]: false }));
    }
  };

  const generateMissing = async () => {
    setError("");
    const todo = [...without];
    setBulk({ done: 0, total: todo.length });
    let made = 0;
    for (const [i, n] of todo.entries()) {
      made += await generate(n);
      setBulk({ done: i + 1, total: todo.length });
    }
    setBulk(null);
    setMsg(`${made} cards criados em ${todo.length} ${todo.length === 1 ? "nota" : "notas"}. Revise antes de exportar.`);
  };

  const exportDeck = async (format: "apkg" | "txt") => {
    setError("");
    const cards: ExportCard[] = list.flatMap((n) =>
      cardsOfNote(n)
        .filter((c) => c.front.trim() && c.back.trim())
        .map((c) => ({ ...c, source: n.title, tags: tagsOf(n) })),
    );
    if (!cards.length) return setError("Nenhum card completo para exportar.");
    try {
      const path = await cardsApi.export(deck || "Notes Lab", format, cards);
      if (path) setMsg(`${cards.length} cards exportados para ${path}. ${format === "apkg" ? "Abra o arquivo no Anki (ou Arquivo > Importar)." : "No Anki: Arquivo > Importar."}`);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const selectCls = `${inputClass} min-w-[220px]`;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ViewHeader title="Cards do Anki" />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[860px] flex-col gap-6 px-8 pt-6 pb-16">
          <div>
            <h1 className="flex items-center gap-2.5 text-[26px] leading-8 font-bold tracking-[-0.015em] text-text">
              <Layers className="size-6 text-link" /> Cards do Anki
            </h1>
            <p className="mt-2 max-w-[640px] text-[14px] leading-[21px] text-muted">
              Os cards ficam dentro das notas. Escolha as notas por tag ou pasta, deixe o Claude criar cards sucintos e atômicos, revise e exporte um
              baralho. Reexportar atualiza os cards no Anki em vez de duplicar.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Segmented
              value={source}
              onChange={setSource}
              options={[
                { value: "tag", label: "Tag" },
                { value: "folder", label: "Pasta" },
                { value: "all", label: "Todas as notas" },
              ]}
            />
            {source === "tag" && (
              <select className={selectCls} value={tag} onChange={(e) => setTag(e.target.value)} aria-label="Tag">
                <option value="">Escolha uma tag…</option>
                {tags.map((t) => (
                  <option key={t.tag} value={t.tag}>
                    #{t.tag} ({t.count})
                  </option>
                ))}
              </select>
            )}
            {source === "folder" && (
              <select className={selectCls} value={folder} onChange={(e) => setFolder(e.target.value)} aria-label="Pasta">
                <option value="">Raiz do cofre</option>
                {folders.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex flex-col gap-3 rounded-lg border border-line bg-chrome px-4 py-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="flex min-w-[180px] flex-1 flex-col gap-0.5">
                <span className="text-[13px] text-text">
                  {loading ? "Carregando…" : `${list.length} ${list.length === 1 ? "nota" : "notas"} · ${total} ${total === 1 ? "card" : "cards"}`}
                </span>
                {without.length > 0 && !loading && <span className="text-[12px] text-muted">{without.length} sem cards ainda</span>}
              </div>
              {without.length > 0 && (
                <Button onClick={generateMissing} disabled={!!bulk}>
                  {bulk ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
                  {bulk ? `Gerando ${bulk.done + 1} de ${bulk.total}…` : `Gerar para ${without.length === 1 ? "a nota" : `as ${without.length} notas`} sem cards`}
                </Button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
              <label className="flex min-w-0 flex-1 items-center gap-2 text-[13px] text-muted">
                Baralho
                <input
                  className={`${inputClass} min-w-0 flex-1`}
                  value={deck}
                  onChange={(e) => ((deckEdited.current = true), setDeck(e.target.value))}
                  aria-label="Nome do baralho"
                  title="Use :: para baralhos dentro de baralhos (Redes::TCP)"
                />
              </label>
              <Button variant="primary" onClick={() => exportDeck("apkg")} disabled={!total}>
                <Download className="size-3.5" /> Exportar .apkg
              </Button>
              <Button onClick={() => exportDeck("txt")} disabled={!total} title="Arquivo de texto para Arquivo > Importar no Anki">
                Texto
              </Button>
            </div>
          </div>

          {error && (
            <Notice tone="red" title="Algo deu errado" actions={[{ label: "Fechar", onClick: () => setError("") }]}>
              {error}
            </Notice>
          )}
          {msg && (
            <Notice title="Pronto" actions={[{ label: "Fechar", onClick: () => setMsg("") }]}>
              {msg}
            </Notice>
          )}

          {source === "tag" && !tag ? (
            <p className="text-[13px] text-muted">Escolha uma tag para ver as notas e os cards dela.</p>
          ) : !loading && list.length === 0 ? (
            <p className="text-[13px] text-muted">Nenhuma nota aqui.</p>
          ) : (
            <div className="flex flex-col gap-4">
              {list.map((n) => {
                const blocks = n.blocks.filter((b) => b.type === "cards");
                return (
                  <section key={n.id} className="flex flex-col gap-2">
                    <div className="flex items-center gap-2">
                      <button className="truncate text-left text-[15px] font-medium text-text hover:underline" onClick={() => navigate(`/note/${n.id}`)} title={n.path}>
                        {n.title}
                      </button>
                      <span className="truncate text-[12px] text-faint">{n.path.includes("/") ? n.path.slice(0, n.path.lastIndexOf("/")) : ""}</span>
                    </div>
                    {blocks.length === 0 ? (
                      <CardsBlock content="" title="Sem cards" generating={!!busy[n.id]} onGenerate={() => generate(n)} onChange={(c) => save(n, addCardsToBlocks(n.blocks, () => [], newBlockId).blocks.map((b) => (b.type === "cards" ? { ...b, content: c } : b)))} />
                    ) : (
                      blocks.map((b) => (
                        <CardsBlock key={b.id} content={b.content} generating={!!busy[n.id]} onGenerate={() => generate(n)} onChange={(c) => editCards(n, b.id, c)} />
                      ))
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
