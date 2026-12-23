import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { BrowserOpenURL } from "../../../wailsjs/runtime/runtime";
import { labApi } from "../../lib/api";

/**
 * Player do YouTube. A página com o iframe vem do servidor local (http://127.0.0.1),
 * porque o YouTube recusa embeds sem Referer http(s) — e o app roda em wails://.
 */
export default function YouTubeViewer({ videoId, start }: { videoId: string; start: number }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    labApi.youtubeUrl(videoId, start).then(setSrc);
  }, [videoId, start]);
  const watch = `https://www.youtube.com/watch?v=${videoId}${start ? `&t=${start}s` : ""}`;
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-black">
      {src && (
        <iframe
          src={src}
          className="min-h-0 w-full flex-1 border-0"
          allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
          allowFullScreen
        />
      )}
      <div className="flex items-center gap-2 border-t border-zinc-800 bg-zinc-950 px-3 py-1 text-xs text-zinc-500">
        <code className="truncate">{watch}</code>
        <span className="flex-1" />
        <button onClick={() => BrowserOpenURL(watch)} className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-zinc-800 hover:text-zinc-200">
          <ExternalLink className="size-3" /> abrir no navegador
        </button>
      </div>
    </div>
  );
}
