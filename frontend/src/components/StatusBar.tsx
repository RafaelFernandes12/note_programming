import { useEffect, useMemo, useState } from "react";
import { useActiveNote } from "../lib/activeNote";
import { notesApi } from "../lib/api";
import { STATUS_LABEL, StatusDot } from "./ui";

/** Barra de status no canto inferior direito (como no Obsidian). */
export default function StatusBar() {
  const a = useActiveNote();
  const [backlinks, setBacklinks] = useState(0);
  const id = a?.note.id;
  useEffect(() => {
    if (!id) return;
    notesApi.backlinks(id).then((b) => setBacklinks(b.length), () => {});
  }, [id, a?.note.updatedAt]);
  const counts = useMemo(() => {
    if (!a) return null;
    const text = a.note.blocks
      .filter((b) => b.type === "markdown")
      .map((b) => b.content)
      .join("\n");
    const words = (text.match(/[\p{L}\p{N}_'-]+/gu) ?? []).length;
    return { words, chars: text.length };
  }, [a]);
  if (!a || !counts) return null;
  const env = a.env;
  const save = { saved: "Salvo", dirty: "Editando…", saving: "Salvando…", error: "Não salvo" }[a.saveState];
  return (
    <div
      role="status"
      className="pointer-events-auto absolute right-0 bottom-0 z-30 flex h-[27px] items-center gap-4 rounded-tl-lg border-t border-l border-line bg-chrome px-3.5 text-[12px] leading-[18px] text-muted"
    >
      <span className={a.saveState === "error" ? "text-red" : undefined}>{save}</span>
      <span>
        {backlinks} {backlinks === 1 ? "link para esta nota" : "links para esta nota"}
      </span>
      <span title={`${counts.chars} caracteres`}>
        {counts.words} {counts.words === 1 ? "palavra" : "palavras"}
      </span>
      {env && (
        <span className="flex items-center gap-1.5" title={`A nota roda em ${env.name}`}>
          <StatusDot status={env.status} /> {env.name} {env.status === "running" ? "ligado" : STATUS_LABEL[env.status]}
        </span>
      )}
    </div>
  );
}
