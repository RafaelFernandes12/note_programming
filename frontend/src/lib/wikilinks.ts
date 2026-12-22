import { isFileLink, isImagePath } from "./attachments";
import type { Block } from "./types";

// [[Título]], [[Título|apelido]], [[Título#seção]], ![[Título]]
const WIKILINK = /!?\[\[([^\[\]|#\n]+)(#[^\[\]|\n]*)?(?:\|([^\[\]\n]+))?\]\]/g;

export const WIKI_SCHEME = "wikilink:";
export const TAG_SCHEME = "notetag:";
/** ![[imagem.png]]: o alvo vai codificado; o componente de imagem resolve o caminho. */
export const IMG_SCHEME = "noteimg:";
/** [[arquivo.pdf]] / ![[arquivo.pdf]]: link para um anexo (abre do outro lado). */
export const FILE_SCHEME = "notefile:";

// #tag no texto (como no Obsidian): letras, números, _, -, /; não pode ser só número
const TAG = /(^|[\s(\[,;])#([\p{L}\p{N}_\/-]+)/gu;
const isTag = (t: string) => !/^[\d/_-]+$/.test(t);

/**
 * Converte [[links]] em links markdown com o esquema "wikilink:", sem mexer em
 * blocos de código (``` ... ```) nem em código inline.
 */
export function wikilinksToMarkdown(text: string): string {
  return text
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g)
    .map((part, i) => {
      if (i % 2 === 1) return part; // trecho de código
      return part
        .replace(WIKILINK, (m, title: string, _section: string, alias?: string) => {
          if (isFileLink(title)) {
            const target = encodeURIComponent(title.trim()).replace(/\(/g, "%28").replace(/\)/g, "%29");
            const name = title.trim().split("/").pop()!.replace(/[\[\]]/g, "");
            if (m.startsWith("!") && isImagePath(title)) return `![${(alias ?? "").replace(/[\[\]]/g, "")}](${IMG_SCHEME}${target})`;
            return `[${(m.startsWith("!") ? "" : alias) || name}](${FILE_SCHEME}${target})`;
          }
          const label = (alias ?? title).trim().replace(/[\[\]]/g, "");
          const target = encodeURIComponent(title.trim()).replace(/\(/g, "%28").replace(/\)/g, "%29");
          return `[${label}](${WIKI_SCHEME}${target})`;
        })
        .replace(TAG, (m, pre: string, tag: string) => {
          const t = tag.replace(/[/-]+$/, "");
          if (!isTag(t)) return m;
          return `${pre}[#${t}](${TAG_SCHEME}${encodeURIComponent(t)})${tag.slice(t.length)}`;
        });
    })
    .join("");
}

export function outgoingLinks(blocks: Block[]): string[] {
  const seen = new Map<string, string>();
  for (const b of blocks) {
    if (b.type !== "markdown") continue;
    for (const m of b.content.matchAll(WIKILINK)) {
      const t = m[1].trim();
      if (isFileLink(t)) continue;
      if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
    }
  }
  return [...seen.values()];
}

/** #tags escritas nos blocos de texto (fora de código), sem repetir. */
export function inlineTagsOf(blocks: Block[]): string[] {
  const seen = new Map<string, string>();
  for (const b of blocks) {
    if (b.type !== "markdown") continue;
    const text = b.content.replace(/(```|~~~)[\s\S]*?(```|~~~|$)/g, "").replace(/`[^`\n]*`/g, "");
    for (const m of text.matchAll(TAG)) {
      const t = m[2].replace(/[/-]+$/, "");
      if (isTag(t) && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
    }
  }
  return [...seen.values()];
}
