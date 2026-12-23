import { useEffect, useRef, useState } from "react";
import type { MediaKind } from "../../lib/side";

const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2];

/** Vídeo, áudio ou imagem servidos pelo servidor local (com Range: dá para avançar o vídeo). */
export default function MediaViewer({ url, media, storeKey }: { url: string; media: MediaKind; storeKey: string }) {
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const [speed, setSpeed] = useState(() => +(localStorage.getItem("media.speed") ?? 1));
  const [error, setError] = useState("");

  // continua de onde parou
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const t = +(localStorage.getItem(`media.time:${storeKey}`) ?? 0);
    const onMeta = () => {
      if (t > 0 && t < el.duration - 2) el.currentTime = t;
      el.playbackRate = speed;
    };
    let last = 0;
    const onTime = () => {
      if (Math.abs(el.currentTime - last) > 2) {
        last = el.currentTime;
        localStorage.setItem(`media.time:${storeKey}`, String(Math.floor(el.currentTime)));
      }
    };
    el.addEventListener("loadedmetadata", onMeta);
    el.addEventListener("timeupdate", onTime);
    return () => {
      el.removeEventListener("loadedmetadata", onMeta);
      el.removeEventListener("timeupdate", onTime);
    };
  }, [url, storeKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const changeSpeed = (v: number) => {
    setSpeed(v);
    localStorage.setItem("media.speed", String(v));
    if (ref.current) ref.current.playbackRate = v;
  };

  if (media === "image") {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-zinc-900 p-3">
        <img src={url} className="max-h-full max-w-full object-contain" />
      </div>
    );
  }
  const onError = () =>
    setError("Não foi possível tocar este arquivo. Talvez falte o codec no GStreamer (ex.: gstreamer1-plugin-libav) ou o formato não seja suportado.");
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-black">
      <div className="flex min-h-0 flex-1 items-center justify-center">
        {media === "video" ? (
          <video ref={ref} src={url} controls className="max-h-full max-w-full" onError={onError} />
        ) : (
          <audio ref={ref} src={url} controls className="w-full max-w-xl" onError={onError} />
        )}
      </div>
      {error && <p className="px-3 py-2 text-xs text-red-300">{error}</p>}
      <div className="flex items-center justify-center gap-1 border-t border-zinc-800 bg-zinc-950 py-1 text-xs text-zinc-500">
        velocidade
        {SPEEDS.map((v) => (
          <button
            key={v}
            onClick={() => changeSpeed(v)}
            className={`rounded px-1.5 py-0.5 ${v === speed ? "bg-violet-500/25 text-violet-200" : "hover:bg-zinc-800 hover:text-zinc-200"}`}
          >
            {v}×
          </button>
        ))}
      </div>
    </div>
  );
}
