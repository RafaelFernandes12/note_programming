// Formatação do texto (negrito, títulos, listas…) nos blocos de texto, como no
// Obsidian. Usado pelos atalhos (KeymapLayer) e pela barra de formatação.
import { redo, undo } from "@codemirror/commands";
import { EditorSelection, type ChangeSpec, type SelectionRange } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

// ------------------------------------------------------------ editor ativo

let lastView: EditorView | null = null;
const listeners = new Set<() => void>();

/** O bloco de texto que teve o foco por último (a barra e a paleta agem nele). */
export function setLastMdView(v: EditorView | null) {
  if (lastView === v) return;
  lastView = v;
  listeners.forEach((f) => f());
}
export function lastMdView(): EditorView | null {
  return lastView && lastView.dom.isConnected ? lastView : null;
}
export function onLastMdView(f: () => void) {
  listeners.add(f);
  return () => void listeners.delete(f);
}

// ------------------------------------------------------------ comandos

/** Envolve a seleção com marcas (**, *, ~~, ==, `…) ou tira, se já estiver envolvida. */
function toggleWrap(view: EditorView, open: string, close = open) {
  const { state } = view;
  const tr = state.changeByRange((r) => {
    const before = state.sliceDoc(r.from - open.length, r.from);
    const after = state.sliceDoc(r.to, r.to + close.length);
    const text = state.sliceDoc(r.from, r.to);
    // marcas fora da seleção: **[texto]**
    if (before === open && after === close) {
      return {
        changes: [
          { from: r.from - open.length, to: r.from },
          { from: r.to, to: r.to + close.length },
        ],
        range: EditorSelection.range(r.from - open.length, r.to - open.length),
      };
    }
    // marcas dentro da seleção: [**texto**]
    if (text.length >= open.length + close.length && text.startsWith(open) && text.endsWith(close)) {
      const inner = text.slice(open.length, text.length - close.length);
      return { changes: { from: r.from, to: r.to, insert: inner }, range: EditorSelection.range(r.from, r.from + inner.length) };
    }
    if (r.empty) {
      // sem seleção: na palavra sob o cursor, ou marcas vazias com o cursor no meio
      const word = state.wordAt(r.head);
      if (word && word.from < r.head && r.head < word.to) {
        return {
          changes: [
            { from: word.from, insert: open },
            { from: word.to, insert: close },
          ],
          range: EditorSelection.cursor(r.head + open.length),
        };
      }
      return { changes: { from: r.from, insert: open + close }, range: EditorSelection.cursor(r.from + open.length) };
    }
    return {
      changes: [
        { from: r.from, insert: open },
        { from: r.to, insert: close },
      ],
      range: EditorSelection.range(r.from + open.length, r.to + open.length),
    };
  });
  view.dispatch(state.update(tr, { scrollIntoView: true, userEvent: "input.format" }));
  view.focus();
}

/** Linhas tocadas pela seleção (cada linha uma vez). */
function linesOf(view: EditorView, ranges: readonly SelectionRange[]) {
  const seen = new Set<number>();
  const out: { from: number; to: number; text: string; number: number }[] = [];
  for (const r of ranges) {
    for (let n = view.state.doc.lineAt(r.from).number; n <= view.state.doc.lineAt(r.to).number; n++) {
      if (seen.has(n)) continue;
      seen.add(n);
      const l = view.state.doc.line(n);
      out.push({ from: l.from, to: l.to, text: l.text, number: n });
    }
  }
  return out;
}

const PREFIX = /^(\s*)(#{1,6}\s+|>\s?|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)?/;

/** Troca o "prefixo" das linhas (título, lista, citação). fn recebe o prefixo atual. */
function setPrefix(view: EditorView, fn: (current: string, line: string, index: number) => string) {
  const lines = linesOf(view, view.state.selection.ranges);
  const changes: ChangeSpec[] = [];
  lines.forEach((l, i) => {
    const m = l.text.match(PREFIX)!;
    const indent = m[1];
    const current = m[2] ?? "";
    const next = fn(current, l.text, i);
    if (next !== current) changes.push({ from: l.from + indent.length, to: l.from + indent.length + current.length, insert: next });
  });
  if (!changes.length) return;
  view.dispatch({ changes, scrollIntoView: true, userEvent: "input.format" });
  view.focus();
}

function heading(view: EditorView, level: number) {
  const want = level ? "#".repeat(level) + " " : "";
  const lines = linesOf(view, view.state.selection.ranges);
  const all = lines.every((l) => (l.text.match(/^\s*(#{1,6})\s/)?.[1].length ?? 0) === level);
  setPrefix(view, (cur) => {
    const rest = /^#{1,6}\s+$/.test(cur) ? "" : cur; // lista/citação continua
    if (rest) return want + rest;
    return all && level ? "" : want; // mesmo nível de novo: volta a ser texto
  });
}

function toggleList(view: EditorView, kind: "bullet" | "number" | "quote") {
  const is = { bullet: /^[-*+]\s+(?!\[[ xX]\])/, number: /^\d+[.)]\s+/, quote: /^>\s?/ }[kind];
  const lines = linesOf(view, view.state.selection.ranges);
  const all = lines.every((l) => is.test(l.text.trimStart()));
  setPrefix(view, (cur, _line, i) => {
    if (all) return /^#{1,6}\s+$/.test(cur) ? cur : "";
    if (kind === "bullet") return "- ";
    if (kind === "number") return `${i + 1}. `;
    return "> ";
  });
}

/** Ctrl+L, como no Obsidian: vira tarefa; tarefa alterna entre feita e não feita. */
function toggleTask(view: EditorView) {
  setPrefix(view, (cur) => {
    const m = cur.match(/^([-*+])\s+\[([ xX])\]\s+$/);
    if (m) return `${m[1]} [${m[2] === " " ? "x" : " "}] `;
    const bullet = cur.match(/^([-*+])\s+$/);
    if (bullet) return `${bullet[1]} [ ] `;
    return "- [ ] ";
  });
}

function insertLink(view: EditorView, wiki: boolean) {
  const { state } = view;
  const tr = state.changeByRange((r) => {
    const text = state.sliceDoc(r.from, r.to);
    if (wiki) {
      return { changes: { from: r.from, to: r.to, insert: `[[${text}]]` }, range: EditorSelection.cursor(r.from + 2 + text.length) };
    }
    const isUrl = /^https?:\/\//.test(text);
    const insert = isUrl ? `[](${text})` : `[${text}](url)`;
    const range = isUrl
      ? EditorSelection.cursor(r.from + 1)
      : EditorSelection.range(r.from + text.length + 3, r.from + text.length + 6); // seleciona "url"
    return { changes: { from: r.from, to: r.to, insert }, range };
  });
  view.dispatch(state.update(tr, { scrollIntoView: true, userEvent: "input.format" }));
  view.focus();
}

function insertBlock(view: EditorView, text: string, cursorOffset?: number) {
  const r = view.state.selection.main;
  const line = view.state.doc.lineAt(r.from);
  const before = line.text.trim() ? "\n\n" : "";
  const insert = before + text;
  view.dispatch({
    changes: { from: line.to, insert },
    selection: { anchor: line.to + before.length + (cursorOffset ?? text.length) },
    scrollIntoView: true,
    userEvent: "input.format",
  });
  view.focus();
}

function codeBlock(view: EditorView) {
  const r = view.state.selection.main;
  if (r.empty) return insertBlock(view, "```\n\n```", 4);
  const from = view.state.doc.lineAt(r.from).from;
  const to = view.state.doc.lineAt(r.to).to;
  const text = view.state.sliceDoc(from, to);
  view.dispatch({ changes: { from, to, insert: "```\n" + text + "\n```" }, userEvent: "input.format" });
  view.focus();
}

function clearFormat(view: EditorView) {
  const { state } = view;
  const tr = state.changeByRange((r) => {
    const from = r.empty ? state.doc.lineAt(r.from).from : r.from;
    const to = r.empty ? state.doc.lineAt(r.to).to : r.to;
    const text = state.sliceDoc(from, to);
    const clean = text
      .replace(/<\/?u>/g, "")
      .replace(/(\*\*|__|~~|==)(.+?)\1/g, "$2")
      .replace(/(^|[^*])\*(?!\s)([^*\n]+?)\*/g, "$1$2")
      .replace(/(^|[^_\w])_(?!\s)([^_\n]+?)_/g, "$1$2")
      .replace(/`([^`\n]+)`/g, "$1");
    return { changes: { from, to, insert: clean }, range: EditorSelection.range(from, from + clean.length) };
  });
  view.dispatch(state.update(tr, { userEvent: "input.format" }));
  view.focus();
}

export const FORMAT: Record<string, (v: EditorView) => void> = {
  fmtBold: (v) => toggleWrap(v, "**"),
  fmtItalic: (v) => toggleWrap(v, "*"),
  fmtStrike: (v) => toggleWrap(v, "~~"),
  fmtUnderline: (v) => toggleWrap(v, "<u>", "</u>"),
  fmtHighlight: (v) => toggleWrap(v, "=="),
  fmtCode: (v) => toggleWrap(v, "`"),
  fmtCodeBlock: codeBlock,
  fmtH1: (v) => heading(v, 1),
  fmtH2: (v) => heading(v, 2),
  fmtH3: (v) => heading(v, 3),
  fmtH4: (v) => heading(v, 4),
  fmtH5: (v) => heading(v, 5),
  fmtH6: (v) => heading(v, 6),
  fmtParagraph: (v) => heading(v, 0),
  fmtBullet: (v) => toggleList(v, "bullet"),
  fmtNumbered: (v) => toggleList(v, "number"),
  fmtTask: toggleTask,
  fmtQuote: (v) => toggleList(v, "quote"),
  fmtLink: (v) => insertLink(v, false),
  fmtWikilink: (v) => insertLink(v, true),
  fmtHr: (v) => insertBlock(v, "---\n"),
  fmtTable: (v) => insertBlock(v, "| Coluna | Coluna |\n| --- | --- |\n|  |  |\n", 2),
  fmtClear: clearFormat,
  fmtUndo: (v) => void (undo(v), v.focus()),
  fmtRedo: (v) => void (redo(v), v.focus()),
};

/** Roda um comando de formatação no editor dado (ou no último bloco de texto focado). */
export function runFormat(id: string, view?: EditorView | null): boolean {
  const fn = FORMAT[id];
  const v = view ?? lastMdView();
  if (!fn || !v) return false;
  fn(v);
  return true;
}
