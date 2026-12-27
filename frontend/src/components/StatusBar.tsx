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
  return (
    <div
      className="ob-bg-2 ob-border pointer-events-auto absolute right-0 bottom-0 z-30 flex items-center gap-3 rounded-tl-md border-t border-l px-2.5 py-0.5 text-[11px]"
      style={{ color: "var(--ob-muted)" }}
    >
      <span>
        {backlinks} {backlinks === 1 ? "backlink" : "backlinks"}
      </span>
      <span>
        {counts.words} {counts.words === 1 ? "palavra" : "palavras"}
      </span>
      <span>{counts.chars} caracteres</span>
      {env && (
        <span className="flex items-center gap-1" title={`A nota roda em ${env.name}`}>
          <StatusDot status={env.status} className="size-1.5" /> {env.name} · {STATUS_LABEL[env.status] ?? env.status}
        </span>
      )}
    </div>
  );
}
