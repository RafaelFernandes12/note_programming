// Imagens e arquivos nas notas: colar (Ctrl+V), arrastar e ![[assets/x.png]].
import type { EditorView } from "@codemirror/view";
import { filesApi, labApi } from "./api";
import { resolveRelative } from "./side";

const NOTES = "/workspace/notes";

const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "gif", "svg", "webp", "avif", "bmp", "ico"]);
// mesma lista do backend (vault/format.go): [[x.pdf]] é arquivo, não nota
const FILE_EXT = new Set([
  ...IMAGE_EXT, "excalidraw", "pdf", "mp4", "webm", "mkv", "mov", "ogv", "m4v", "mp3", "ogg", "oga", "wav", "m4a",
  "flac", "opus", "zip", "gz", "tgz", "pcap", "pcapng", "csv",
]);

const extOf = (p: string) => (p.includes(".") ? p.split(".").pop()!.toLowerCase() : "");
export const isImagePath = (p: string) => IMAGE_EXT.has(extOf(p.split(/[?#]/)[0]));
export const isFileLink = (t: string) => FILE_EXT.has(extOf(t.trim()));

/**
 * Caminho no ambiente de um ![[alvo]]: "/..." é absoluto, "pasta/x.png" é a
 * partir da pasta de notas e "x.png" sozinho fica em assets/.
 */
export function embedPath(target: string): string {
  const t = target.trim();
  if (t.startsWith("/")) return t;
  return `${NOTES}/${t.includes("/") ? t : `assets/${t}`}`;
}

/** Texto para inserir na nota para um anexo (caminho relativo à pasta de notas). */
export function embedMarkdown(rel: string): string {
  return `![[${rel}]]`;
}

const MIME_EXT: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg",
  "image/avif": "avif", "image/bmp": "bmp",
};

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function toBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

/** Grava arquivos colados/soltos (File do navegador) e devolve o markdown de cada um. */
export async function saveFiles(envId: string, files: File[]): Promise<string[]> {
  const out: string[] = [];
  for (const f of files) {
    // print colado vem como "image.png": dá um nome com data, como o Obsidian
    const generic = !f.name || /^image\.\w+$/i.test(f.name);
    const name = generic ? `colado-${stamp()}.${MIME_EXT[f.type] ?? (extOf(f.name) || "png")}` : f.name;
    out.push(embedMarkdown(await filesApi.saveAttachment(envId, name, await toBase64(f))));
  }
  return out;
}

/** Copia arquivos do disco (drop nativo do Wails) e devolve o markdown de cada um. */
export async function attachPaths(envId: string, paths: string[]): Promise<string[]> {
  return (await filesApi.attach(envId, paths)).map(embedMarkdown);
}

/** Arquivos de um paste/drop (só os que vêm como arquivo, não texto). */
export function filesOf(dt: DataTransfer | null): File[] {
  if (!dt) return [];
  const out: File[] = [];
  for (const item of Array.from(dt.items ?? [])) {
    if (item.kind === "file") {
      const f = item.getAsFile();
      if (f) out.push(f);
    }
  }
  if (!out.length) out.push(...Array.from(dt.files ?? []));
  return out;
}

/** O Wails entrega os arquivos soltos com o caminho no disco (evento nativo). */
export const nativeFileDrop = () => !!(window as any).wails?.flags?.enableWailsDragAndDrop;

/** Link (http) arrastado de um navegador: vira imagem ou link markdown. */
export function droppedUrlMarkdown(dt: DataTransfer | null): string | null {
  if (!dt || dt.types.includes("Files")) return null;
  const uri = (dt.getData("text/uri-list") || "").split(/\r?\n/).find((l) => l && !l.startsWith("#"));
  if (!uri || !/^https?:\/\//i.test(uri)) return null;
  const html = dt.getData("text/html");
  const img = html.match(/<img[^>]+src="(https?:[^"]+)"/i)?.[1];
  if (img || isImagePath(uri)) return `![](${img ?? uri})`;
  return `<${uri}>`;
}

/** Insere os anexos no editor, cada um no seu parágrafo (linha em branco em volta). */
export function insertAt(view: EditorView, from: number, to: number, md: string[]) {
  if (!md.length) return;
  const doc = view.state.doc;
  from = Math.min(from, doc.length);
  to = Math.min(Math.max(to, from), doc.length);
  const before = doc.sliceString(Math.max(0, from - 2), from);
  const after = doc.sliceString(to, to + 2);
  const pre = from === 0 || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  const post = to === doc.length || after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
  const text = pre + md.join("\n\n") + post;
  view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + pre.length + md.join("\n\n").length }, scrollIntoView: true });
  view.focus();
}

/** Abre o seletor de arquivos e copia as imagens escolhidas para notes/assets. */
export async function pickImages(envId: string): Promise<string[]> {
  const paths = await filesApi.import(envId, `${NOTES}/assets`);
  return paths.map((p) => embedMarkdown(p.replace(`${NOTES}/`, "")));
}

/**
 * Caminho no ambiente de uma imagem da nota: ![[x.png]] (embed) ou o src de
 * ![](x.png), relativo à pasta da nota. "" = URL externa (http, data:).
 */
export function imagePath(src: string, embed: boolean, noteDir: string): string {
  if (embed) return embedPath(src);
  if (/^(https?|data|blob):/i.test(src)) return "";
  return resolveRelative(noteDir, src.split(/[?#]/)[0]);
}

/** URL para o <img> (síncrona quando o servidor local já respondeu). */
export function imageUrlNow(envId: string, path: string, src: string): string | null {
  if (!path) return src;
  if (!path.startsWith("/workspace/")) return null;
  return labApi.fileUrlNow(envId, path);
}

/** Largura/altura como no Obsidian: "300", "300x200" ou "legenda|300". */
export function parseSize(alt: string): { label: string; width?: number; height?: number } {
  const m = alt.match(/^(.*?)\|?\s*(\d+)(?:x(\d+))?$/);
  if (!m) return { label: alt };
  return { label: m[1].trim(), width: +m[2], height: m[3] ? +m[3] : undefined };
}
