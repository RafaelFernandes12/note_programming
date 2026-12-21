// "Live Preview" do Obsidian no CodeMirror: o texto fica sempre formatado
// (títulos, negrito, links, listas, imagens, tabelas) e a marcação (**, #,
// [[ ]], ![[ ]]…) só aparece nas linhas onde está o cursor. Sem o foco, o
// bloco inteiro fica renderizado.
//
// A linha do cursor nunca tem trechos escondidos nem widgets: digitar ali
// (acentos com tecla morta, IME) funciona como num editor de texto comum.
// Imagens e tabelas são widgets "inline" que substituem o texto da linha (como
// o "…" das dobras de código), nunca widgets de bloco: com widgets de bloco o
// CodeMirror lia errado o DOM ao redor e chegava a apagar quebras de linha.
import { ensureSyntaxTree, HighlightStyle, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { RangeSet, StateEffect, StateField, type EditorState, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import type { SyntaxNode } from "@lezer/common";
import { imagePath, imageUrlNow, isFileLink, isImagePath, parseSize } from "./attachments";
import { labApi } from "./api";

export interface LiveConfig {
  envId: () => string;
  noteDir: () => string;
  /** Títulos existentes (em minúsculas), para marcar [[links]] para notas que não existem. */
  exists: (titleLower: string) => boolean;
  openWiki: (title: string, e: MouseEvent) => void;
  /** Link markdown [texto](href): URL ou caminho relativo à pasta da nota. */
  openUrl: (href: string, e: MouseEvent) => void;
  /** [[arquivo.pdf]] / imagem: caminho a partir da pasta de notas (ou só o nome, em assets/). */
  openFile: (target: string, e: MouseEvent) => void;
  openTag: (tag: string) => void;
}

// ------------------------------------------------------------ foco

const setFocus = StateEffect.define<boolean>();
/** Redesenha (ex.: a lista de notas mudou e um [[link]] deixou de ser "fantasma"). */
export const refreshLive = StateEffect.define<null>();
const focusField = StateField.define<boolean>({
  create: () => false,
  update: (v, tr) => {
    for (const e of tr.effects) if (e.is(setFocus)) v = e.value;
    return v;
  },
});

/** Linhas "ativas" (com cursor/seleção) quando o editor tem o foco. */
function activeLines(state: EditorState): Set<number> {
  const out = new Set<number>();
  if (!state.field(focusField)) return out;
  for (const r of state.selection.ranges) {
    const a = state.doc.lineAt(r.from).number;
    const b = state.doc.lineAt(r.to).number;
    for (let n = a; n <= b; n++) out.add(n);
  }
  return out;
}

// ------------------------------------------------------------ widgets

class BulletWidget extends WidgetType {
  toDOM() {
    const s = document.createElement("span");
    s.className = "md-bullet";
    s.textContent = "•";
    return s;
  }
  eq() {
    return true;
  }
}

class CheckboxWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly pos: number,
  ) {
    super();
  }
  eq(o: CheckboxWidget) {
    return o.checked === this.checked && o.pos === this.pos;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "md-task";
    box.checked = this.checked;
    box.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      // [ ] <-> [x]
      view.dispatch({ changes: { from: this.pos + 1, to: this.pos + 2, insert: this.checked ? " " : "x" }, userEvent: "input.task" });
    });
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

class ImageWidget extends WidgetType {
  constructor(
    readonly target: string,
    readonly embed: boolean,
    readonly width: number | undefined,
    readonly cfg: LiveConfig,
    readonly sourcePos: number,
  ) {
    super();
  }
  eq(o: ImageWidget) {
    return o.target === this.target && o.width === this.width && o.embed === this.embed && o.sourcePos === this.sourcePos;
  }
  get estimatedHeight() {
    return 200;
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement("div");
    wrap.className = "md-image";
    const path = imagePath(this.target, this.embed, this.cfg.noteDir());
    const img = document.createElement("img");
    img.draggable = false;
    if (this.width) img.style.width = `${this.width}px`;
    img.title = "Clique: editar · Alt+clique: abrir do outro lado";
    const fail = () => {
      wrap.textContent = `imagem não encontrada: ${path || this.target}`;
      wrap.className = "md-image md-image-missing";
    };
    img.onerror = fail;
    const url = imageUrlNow(this.cfg.envId(), path, this.target);
    if (url) img.src = url;
    else if (path && path.startsWith("/workspace/")) labApi.fileUrl(this.cfg.envId(), path).then((u) => (img.src = u), fail);
    else if (/^(https?:|data:)/.test(this.target)) img.src = this.target;
    else fail();
    img.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.altKey || e.ctrlKey || e.metaKey) return this.embed ? this.cfg.openFile(this.target, e) : this.cfg.openUrl(this.target, e);
      // clique: põe o cursor na linha da imagem (mostra o ![[...]] para editar)
      const line = view.state.doc.lineAt(Math.min(this.sourcePos, view.state.doc.length));
      view.focus();
      view.dispatch({ selection: { anchor: line.to } });
    });
    wrap.appendChild(img);
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

class TableWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly pos: number,
  ) {
    super();
  }
  eq(o: TableWidget) {
    return o.source === this.source && o.pos === this.pos;
  }
  toDOM(view: EditorView) {
    const rows = this.source
      .split("\n")
      .filter((l) => l.trim())
      .map((l) =>
        l
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split(/(?<!\\)\|/)
          .map((c) => c.trim()),
      );
    const table = document.createElement("table");
    table.className = "md-table";
    rows.forEach((cells, i) => {
      if (i === 1 && cells.every((c) => /^:?-{1,}:?$/.test(c))) return; // linha |---|
      const tr = document.createElement("tr");
      for (const c of cells) {
        const cell = document.createElement(i === 0 ? "th" : "td");
        cell.textContent = c.replace(/\*\*|__|~~|==|`/g, "");
        tr.appendChild(cell);
      }
      table.appendChild(tr);
    });
    const wrap = document.createElement("div");
    wrap.className = "md-table-wrap";
    wrap.appendChild(table);
    wrap.addEventListener("mousedown", (e) => {
      e.preventDefault();
      view.focus();
      view.dispatch({ selection: { anchor: Math.min(this.pos, view.state.doc.length) } });
    });
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

// ------------------------------------------------------------ decorações

const hide = Decoration.replace({});
const mark = (cls: string, attrs?: Record<string, string>) => Decoration.mark({ class: cls, attributes: attrs });
const lineCls = (cls: string) => Decoration.line({ class: cls });

const WIKI = /(!?)\[\[([^[\]|#\n]+)(#[^[\]|\n]*)?(?:\|([^[\]\n]+))?\]\]/g;
const HIGHLIGHT = /==(?=\S)([^=\n]+?)==/g;
const UNDERLINE = /<u>([^<\n]+?)<\/u>/g;
const TAG = /(^|[\s(\[,;])#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu;
const MDIMG_ALONE = /^\s*!\[[^\]\n]*\]\([^)\n]+\)\s*$/;
const WIKI_ALONE = /^\s*!\[\[[^[\]\n]+\]\]\s*$/;

function build(state: EditorState, cfg: LiveConfig): DecorationSet {
  const active = activeLines(state);
  const doc = state.doc;
  const out: Range<Decoration>[] = [];
  const lineOf = (pos: number) => doc.lineAt(pos).number;
  const isActive = (from: number, to = from) => {
    for (let n = lineOf(from); n <= lineOf(to); n++) if (active.has(n)) return true;
    return false;
  };
  // trechos onde regex não vale (código) ou já tratados (links markdown)
  const skip: [number, number][] = [];
  const blocked = (from: number, to: number) => skip.some(([a, b]) => from < b && to > a);
  // imagens: uma por linha de origem (widget de bloco abaixo da linha ou no lugar dela)
  const images: { line: number; target: string; embed: boolean; width?: number }[] = [];

  const tree = ensureSyntaxTree(state, doc.length, 200) ?? syntaxTree(state);
  tree.iterate({
    enter: (n) => {
      const node = n.node;
      switch (n.name) {
        case "ATXHeading1":
        case "ATXHeading2":
        case "ATXHeading3":
        case "ATXHeading4":
        case "ATXHeading5":
        case "ATXHeading6":
          out.push(lineCls(`md-h md-h${n.name.slice(-1)}`).range(doc.lineAt(n.from).from));
          break;
        case "HeaderMark": {
          if (isActive(n.from)) break;
          const parent = node.parent?.name ?? "";
          if (!parent.startsWith("ATXHeading")) break;
          // "## " no começo (com o espaço); "##" de fechamento no fim
          const end = doc.sliceString(n.to, n.to + 1) === " " ? n.to + 1 : n.to;
          if (n.from < end) out.push(hide.range(n.from, end));
          break;
        }
        case "StrongEmphasis":
          out.push(mark("md-strong").range(n.from, n.to));
          break;
        case "Emphasis":
          out.push(mark("md-em").range(n.from, n.to));
          break;
        case "Strikethrough":
          out.push(mark("md-strike").range(n.from, n.to));
          break;
        case "EmphasisMark":
        case "StrikethroughMark":
          if (!isActive(n.from)) out.push(hide.range(n.from, n.to));
          break;
        case "InlineCode":
          skip.push([n.from, n.to]);
          out.push(mark("md-code").range(n.from, n.to));
          break;
        case "CodeMark":
          if (node.parent?.name === "InlineCode" && !isActive(n.from)) out.push(hide.range(n.from, n.to));
          break;
        case "FencedCode": {
          skip.push([n.from, n.to]);
          const first = lineOf(n.from);
          const last = lineOf(n.to);
          const show = isActive(n.from, n.to);
          for (let l = first; l <= last; l++) {
            const line = doc.line(l);
            const fence = (l === first || l === last) && /^\s*(```|~~~)/.test(line.text);
            out.push(lineCls(fence ? (show ? "md-codeblock md-fence" : "md-codeblock md-fence md-fence-hidden") : "md-codeblock").range(line.from));
            if (fence && !show && line.to > line.from) out.push(hide.range(line.from, line.to));
          }
          return false;
        }
        case "Blockquote":
          for (let l = lineOf(n.from); l <= lineOf(n.to); l++) out.push(lineCls("md-quote").range(doc.line(l).from));
          break;
        case "QuoteMark": {
          if (isActive(n.from)) break;
          const end = doc.sliceString(n.to, n.to + 1) === " " ? n.to + 1 : n.to;
          out.push(hide.range(n.from, end));
          break;
        }
        case "ListMark": {
          if (isActive(n.from)) break;
          const item = node.parent;
          const task = item?.getChild("Task");
          const end = doc.sliceString(n.to, n.to + 1) === " " ? n.to + 1 : n.to;
          if (task) {
            out.push(hide.range(n.from, end)); // a caixinha substitui o "-"
          } else if (item?.parent?.name === "BulletList") {
            out.push(Decoration.replace({ widget: new BulletWidget() }).range(n.from, n.to));
          } else if (item?.parent?.name === "OrderedList") {
            out.push(Decoration.mark({ class: "md-olnum" }).range(n.from, n.to));
          }
          break;
        }
        case "TaskMarker": {
          const checked = /x/i.test(doc.sliceString(n.from, n.to));
          if (checked) {
            const line = doc.lineAt(n.from);
            out.push(lineCls("md-task-done").range(line.from));
          }
          if (isActive(n.from)) break;
          const end = doc.sliceString(n.to, n.to + 1) === " " ? n.to + 1 : n.to;
          out.push(Decoration.replace({ widget: new CheckboxWidget(checked, n.from) }).range(n.from, end));
          break;
        }
        case "HorizontalRule": {
          const line = doc.lineAt(n.from);
          if (isActive(n.from)) {
            out.push(lineCls("md-hr-src").range(line.from));
            break;
          }
          out.push(lineCls("md-hr").range(line.from));
          out.push(hide.range(n.from, n.to));
          break;
        }
        case "Link":
          if (insideWiki(n.from, n.to)) return false; // o "[Título]" de dentro de um [[Título]]
          linkNode(node);
          return false;
        case "Image": {
          if (insideWiki(n.from, n.to) || doc.sliceString(n.from, n.from + 3) === "![[") return false;
          skip.push([n.from, n.to]);
          const url = node.getChild("URL");
          const marks = node.getChildren("LinkMark"); // "![", "]", "(", ")"
          if (url) {
            const alt = marks.length >= 2 ? doc.sliceString(marks[0].to, marks[1].from) : "";
            images.push({ line: lineOf(n.from), target: doc.sliceString(url.from, url.to), embed: false, width: parseSize(alt).width });
          }
          if (!isActive(n.from)) out.push(mark("md-image-src").range(n.from, n.to));
          return false;
        }
        case "URL": // links soltos (http://…, <http://…>); os de [texto](url) são tratados em Link
          out.push(mark("md-link", { "data-href": doc.sliceString(n.from, n.to) }).range(n.from, n.to));
          break;
        case "Table": {
          skip.push([n.from, n.to]);
          const from = doc.lineAt(n.from).from;
          const to = doc.lineAt(n.to).to;
          if (!isActive(from, to)) {
            out.push(Decoration.replace({ widget: new TableWidget(doc.sliceString(from, to), from) }).range(from, to));
          } else {
            for (let l = lineOf(from); l <= lineOf(to); l++) out.push(lineCls("md-table-src").range(doc.line(l).from));
          }
          return false;
        }
        case "HTMLTag":
        case "Comment":
          break;
      }
    },
  });

  // [[x]] e ![[x]]: o parser de markdown vê o "[x]" de dentro como link; quem trata é a regex
  function insideWiki(from: number, to: number) {
    return doc.sliceString(from - 1, from) === "[" && doc.sliceString(to, to + 1) === "]";
  }

  function linkNode(node: SyntaxNode) {
    skip.push([node.from, node.to]);
    const marks = node.getChildren("LinkMark");
    const url = node.getChild("URL");
    const href = url ? doc.sliceString(url.from, url.to) : "";
    if (marks.length < 2) return;
    const textFrom = marks[0].to;
    const textTo = marks[1].from;
    if (textTo > textFrom) out.push(mark("md-link", { "data-href": href }).range(textFrom, textTo));
    if (isActive(node.from, node.to)) {
      out.push(mark("md-link-src").range(marks[1].from, node.to));
      return;
    }
    out.push(hide.range(node.from, textFrom));
    out.push(hide.range(textTo, node.to));
  }

  // regex por linha: [[links]], ![[embeds]], ==destaque==, <u>sublinhado</u>, #tags
  for (let l = 1; l <= doc.lines; l++) {
    const line = doc.line(l);
    const text = line.text;
    if (!text) continue;
    const act = active.has(l);
    for (const m of text.matchAll(WIKI)) {
      const from = line.from + m.index!;
      const to = from + m[0].length;
      if (blocked(from, to)) continue;
      skip.push([from, to]);
      const embed = m[1] === "!";
      const target = m[2].trim();
      const alias = m[4];
      if (embed && isImagePath(target)) {
        images.push({ line: l, target, embed: true, width: parseSize(alias ?? "").width });
        if (!act) out.push(mark("md-image-src").range(from, to));
        continue;
      }
      const file = isFileLink(target);
      const attrs: Record<string, string> = file ? { "data-file": target } : { "data-wiki": target };
      const dangling = !file && !cfg.exists(target.toLowerCase());
      const cls = file ? "md-file-link" : dangling ? "md-wikilink md-dangling" : "md-wikilink";
      const open = 2 + (embed ? 1 : 0);
      if (act) {
        out.push(mark("md-link-src").range(from, from + open));
        out.push(mark(cls, attrs).range(from + open, to - 2));
        out.push(mark("md-link-src").range(to - 2, to));
        continue;
      }
      // sem o cursor: só o texto (o apelido, se houver)
      const labelFrom = alias ? to - 2 - alias.length : from + open;
      out.push(hide.range(from, labelFrom));
      out.push(mark(cls, attrs).range(labelFrom, to - 2));
      out.push(hide.range(to - 2, to));
    }
    for (const [re, cls, openLen, closeLen] of [
      [HIGHLIGHT, "md-hl", 2, 2],
      [UNDERLINE, "md-u", 3, 4],
    ] as const) {
      for (const m of text.matchAll(re)) {
        const from = line.from + m.index!;
        const to = from + m[0].length;
        if (blocked(from, to)) continue;
        out.push(mark(cls).range(from, to));
        if (!act) {
          out.push(hide.range(from, from + openLen));
          out.push(hide.range(to - closeLen, to));
        }
      }
    }
    for (const m of text.matchAll(TAG)) {
      const from = line.from + m.index! + m[1].length;
      const tag = m[2].replace(/[/-]+$/, "");
      const to = from + 1 + tag.length;
      if (!tag || /^[\d/_-]+$/.test(tag) || blocked(from, to)) continue;
      out.push(mark("md-tag", { "data-tag": tag }).range(from, to));
    }
  }

  // imagens: sozinha na linha e sem o cursor -> a imagem no lugar da linha;
  // senão, a imagem logo abaixo da linha (o texto continua editável)
  const byLine = new Map<number, typeof images>();
  for (const im of images) byLine.set(im.line, [...(byLine.get(im.line) ?? []), im]);
  for (const [l, list] of byLine) {
    const line = doc.line(l);
    const alone = list.length === 1 && (WIKI_ALONE.test(line.text) || MDIMG_ALONE.test(line.text));
    if (alone && !active.has(l)) {
      const im = list[0];
      // a linha inteira vira um widget: tira o que já estava decorado nela
      for (let i = out.length - 1; i >= 0; i--) if (out[i].from >= line.from && out[i].to <= line.to) out.splice(i, 1);
      out.push(Decoration.replace({ widget: new ImageWidget(im.target, im.embed, im.width, cfg, line.from) }).range(line.from, line.to));
      continue;
    }
    list.forEach((im, i) =>
      out.push(Decoration.widget({ widget: new ImageWidget(im.target, im.embed, im.width, cfg, line.from), side: 1 + i }).range(line.to)),
    );
  }
  return RangeSet.of(out, true);
}

/**
 * Posição segura para inserir algo (imagem solta/colada) perto de pos: nunca no
 * meio de um [[link]], ![[embed]] ou [texto](url) — que podem estar escondidos
 * atrás de um widget — e sim logo depois dele.
 */
export function safeInsertPos(state: EditorState, pos: number): number {
  const line = state.doc.lineAt(pos);
  const re = /!?\[\[[^[\]\n]*\]\]|!?\[[^\]\n]*\]\([^)\n]*\)|<u>[^<\n]*<\/u>/g;
  for (const m of line.text.matchAll(re)) {
    const from = line.from + m.index!;
    const to = from + m[0].length;
    if (pos > from && pos < to) return to;
  }
  return pos;
}

// ------------------------------------------------------------ tema

const highlight = HighlightStyle.define([
  { tag: t.heading1, fontWeight: "700" },
  { tag: [t.heading2, t.heading3, t.heading4, t.heading5, t.heading6], fontWeight: "650" },
  { tag: t.processingInstruction, color: "var(--ob-faint)" }, // marcas (**, #, `) quando aparecem
  { tag: t.monospace, fontFamily: "var(--font-mono, ui-monospace, monospace)" },
  { tag: t.url, color: "var(--ob-faint)" },
  { tag: t.quote, color: "var(--ob-text)" },
]);

const theme = EditorView.theme(
  {
    "&": { backgroundColor: "transparent", color: "var(--color-text)", fontSize: "16px" },
    "&.cm-focused": { outline: "none" },
    ".cm-scroller": { fontFamily: "inherit", lineHeight: "25px", overflow: "visible" },
    ".cm-content": { padding: "0", caretColor: "var(--color-link)" },
    ".cm-line": { padding: "0" },
    ".cm-cursor": { borderLeftColor: "var(--color-link)", borderLeftWidth: "2px" },
    ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection": { backgroundColor: "#8a5cf559 !important" },
    ".cm-placeholder": { color: "var(--ob-faint)" },
    ".cm-gutters": { display: "none" },
  },
  { dark: true },
);

// ------------------------------------------------------------ extensão

export function livePreview(cfg: LiveConfig): Extension {
  const decorations = StateField.define<DecorationSet>({
    create: (state) => build(state, cfg),
    update: (deco, tr) => {
      const focusChanged = tr.effects.some((e) => e.is(setFocus) || e.is(refreshLive));
      const parsed = syntaxTree(tr.startState) !== syntaxTree(tr.state);
      if (tr.docChanged || tr.selection || focusChanged || parsed) return build(tr.state, cfg);
      return deco;
    },
    provide: (f) => EditorView.decorations.from(f),
  });

  const click = EditorView.domEventHandlers({
    mousedown: (e, view) => {
      if (e.button !== 0) return false;
      const el = (e.target as HTMLElement).closest<HTMLElement>("[data-wiki], [data-href], [data-tag], [data-file]");
      if (!el) return false;
      // na linha do cursor, clique edita; Ctrl+clique sempre abre
      const pos = view.posAtDOM(el);
      const lineActive = activeLines(view.state).has(view.state.doc.lineAt(pos).number);
      if (lineActive && !(e.ctrlKey || e.metaKey)) return false;
      e.preventDefault();
      if (el.dataset.wiki) cfg.openWiki(el.dataset.wiki, e);
      else if (el.dataset.tag) cfg.openTag(el.dataset.tag);
      else if (el.dataset.file) cfg.openFile(el.dataset.file, e);
      else if (el.dataset.href) cfg.openUrl(el.dataset.href, e);
      return true;
    },
  });

  return [
    markdown({ base: markdownLanguage }),
    focusField,
    EditorView.focusChangeEffect.of((_state, focusing) => setFocus.of(focusing)),
    decorations,
    click,
    syntaxHighlighting(highlight),
    EditorView.lineWrapping,
    theme,
  ];
}
