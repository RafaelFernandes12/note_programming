// Itens que podem ser abertos "do outro lado" (painel à direita da nota).

export type MediaKind = "pdf" | "video" | "audio" | "image";

export type SideItem =
  | { kind: "note"; id: string }
  | { kind: "file"; envId: string; path: string; media: MediaKind }
  | { kind: "youtube"; videoId: string; start: number }
  | { kind: "screen"; envId: string };

export function sideKey(it: SideItem): string {
  switch (it.kind) {
    case "note":
      return `note:${it.id}`;
    case "file":
      return `file:${it.envId}:${it.path}`;
    case "youtube":
      return `yt:${it.videoId}`;
    case "screen":
      return `screen:${it.envId}`;
  }
}

const EXT_MEDIA: Record<string, MediaKind> = {
  pdf: "pdf",
  mp4: "video", webm: "video", mkv: "video", mov: "video", ogv: "video", m4v: "video",
  mp3: "audio", ogg: "audio", oga: "audio", wav: "audio", m4a: "audio", flac: "audio", opus: "audio",
  png: "image", jpg: "image", jpeg: "image", gif: "image", svg: "image", webp: "image", avif: "image", bmp: "image",
};

/** Tipo de mídia pela extensão (undefined = abrir como texto). */
export function mediaKind(path: string): MediaKind | undefined {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return EXT_MEDIA[ext];
}

function parseTime(t: string | null): number {
  if (!t) return 0;
  if (/^\d+$/.test(t)) return +t;
  const m = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  return m ? (+(m[1] ?? 0)) * 3600 + (+(m[2] ?? 0)) * 60 + +(m[3] ?? 0) : 0;
}

/** Extrai id e início de um link do YouTube (watch, youtu.be, shorts, embed, live) ou de um id puro. */
export function parseYouTube(input: string): { videoId: string; start: number } | null {
  const s = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return { videoId: s, start: 0 };
  let u: URL;
  try {
    u = new URL(s.startsWith("http") ? s : `https://${s}`);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www|m|music)\./, "");
  let id: string | null = null;
  if (host === "youtu.be") id = u.pathname.slice(1).split("/")[0];
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    id = u.searchParams.get("v") ?? u.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/?]+)/)?.[1] ?? null;
  }
  if (!id || !/^[A-Za-z0-9_-]{6,20}$/.test(id)) return null;
  return { videoId: id, start: parseTime(u.searchParams.get("t") ?? u.searchParams.get("start")) };
}

/** Resolve um link relativo do markdown ("aula.pdf", "../x.mp4") a partir da pasta da nota. */
export function resolveRelative(dir: string, href: string): string {
  const parts = (href.startsWith("/") ? href : `${dir}/${href}`).split("/");
  const out: string[] = [];
  for (const p of parts) {
    if (!p || p === ".") continue;
    if (p === "..") out.pop();
    else out.push(decodeURIComponent(p));
  }
  return "/" + out.join("/");
}
