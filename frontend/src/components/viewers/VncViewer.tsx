import RFB from "@novnc/novnc";
import { Clipboard, Keyboard, Loader2, Maximize, MonitorDown, Play, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { envApi, errorMessage, labApi } from "../../lib/api";
import { useData } from "../../lib/data";
import { promptDialog } from "../dialog";
import { Button } from "../ui";

type State = "connecting" | "connected" | "disconnected";

/** Tela da VM (VNC do QEMU) via noVNC, pela ponte websocket do servidor local. */
export default function VncViewer({ envId }: { envId: string }) {
  const { envById } = useData();
  const env = envById.get(envId);
  const host = useRef<HTMLDivElement>(null);
  const rfbRef = useRef<any>(null);
  const [state, setState] = useState<State>("connecting");
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [fit, setFit] = useState(() => localStorage.getItem("vnc.fit") !== "0");
  const fitRef = useRef(fit);
  fitRef.current = fit;
  const running = env?.status === "running" || env?.status === "booting";

  useEffect(() => {
    if (!running || !host.current) return;
    let rfb: any;
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout>;
    setState("connecting");
    labApi.vncUrl(envId).then((url) => {
      if (cancelled || !host.current) return;
      try {
        rfb = new RFB(host.current, url, { wsProtocols: ["binary"] });
      } catch (e) {
        setError(errorMessage(e));
        setState("disconnected");
        return;
      }
      // pede à VM a resolução do painel (com a interface gráfica instalada pelo app,
      // o X aplica na hora); se a VM não acompanhar, a imagem é escalada
      rfb.scaleViewport = true;
      rfb.resizeSession = fitRef.current;
      rfb.background = "#000";
      rfb.focusOnClick = true;
      rfb.addEventListener("connect", () => {
        setState("connected");
        setError("");
      });
      rfb.addEventListener("disconnect", (ev: any) => {
        setState("disconnected");
        if (!ev.detail?.clean && !cancelled) retry = setTimeout(() => setAttempt((a) => a + 1), 3000); // VM ainda subindo
      });
      rfbRef.current = rfb;
    });
    return () => {
      cancelled = true;
      clearTimeout(retry);
      try {
        rfb?.disconnect();
      } catch {
        /* já desconectado */
      }
      rfbRef.current = null;
    };
  }, [envId, running, attempt]);

  if (!env) return <p className="p-4 text-sm text-zinc-500">VM não encontrada.</p>;

  const paste = async () => {
    const text = await promptDialog("Digitar texto na VM", "", "o texto é digitado como se fosse pelo teclado");
    if (!text || !rfbRef.current) return;
    for (const ch of text) {
      const cp = ch.codePointAt(0)!;
      const keysym = ch === "\n" ? 0xff0d : cp < 0x100 ? cp : 0x01000000 + cp;
      rfbRef.current.sendKey(keysym, null);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-black">
      <div className="flex flex-wrap items-center gap-1 border-b border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-400">
        <span className="flex items-center gap-1.5 px-1">
          {state === "connected" ? (
            <span className="size-1.5 rounded-full bg-emerald-400" />
          ) : state === "connecting" && running ? (
            <Loader2 className="size-3 animate-spin" />
          ) : (
            <span className="size-1.5 rounded-full bg-zinc-500" />
          )}
          {env.name} · {state === "connected" ? "conectado" : running ? "conectando…" : "VM desligada"}
        </span>
        <span className="flex-1" />
        {!env.desktop && running && (
          <Button size="sm" variant="ghost" onClick={() => envApi.installDesktop(env.id).catch((e) => setError(errorMessage(e)))} disabled={env.status !== "running"} title="Instala XFCE com login automático (alguns minutos)">
            <MonitorDown className="size-3.5" /> Instalar interface gráfica
          </Button>
        )}
        <button
          className={`rounded px-1.5 py-0.5 ${fit ? "bg-violet-500/20 text-violet-200" : "hover:bg-zinc-800 hover:text-zinc-200"}`}
          title="Ajustar a resolução da VM ao tamanho do painel"
          onClick={() => {
            const v = !fit;
            setFit(v);
            localStorage.setItem("vnc.fit", v ? "1" : "0");
            if (rfbRef.current) rfbRef.current.resizeSession = v;
          }}
        >
          ajustar resolução
        </button>
        <button className="rounded p-1 hover:bg-zinc-800 hover:text-zinc-200" title="Digitar um texto na VM" onClick={paste} disabled={state !== "connected"}>
          <Clipboard className="size-3.5" />
        </button>
        <button className="rounded p-1 hover:bg-zinc-800 hover:text-zinc-200" title="Enviar Ctrl+Alt+Del" onClick={() => rfbRef.current?.sendCtrlAltDel()} disabled={state !== "connected"}>
          <Keyboard className="size-3.5" />
        </button>
        <button className="rounded p-1 hover:bg-zinc-800 hover:text-zinc-200" title="Reconectar" onClick={() => setAttempt((a) => a + 1)}>
          <RefreshCw className="size-3.5" />
        </button>
        <button className="rounded p-1 hover:bg-zinc-800 hover:text-zinc-200" title="Tela cheia" onClick={() => host.current?.parentElement?.requestFullscreen()}>
          <Maximize className="size-3.5" />
        </button>
      </div>
      {env.notice && <p className="bg-amber-500/10 px-3 py-1.5 text-xs text-amber-300">{env.notice}</p>}
      {error && <p className="bg-red-500/10 px-3 py-1.5 text-xs text-red-300">{error}</p>}
      {env.status === "provisioning" && (
        <p className="bg-violet-500/10 px-3 py-1.5 text-xs text-violet-200">Preparando a VM (instalação em andamento; o log está na tela de ambientes)…</p>
      )}
      {!running ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-zinc-500">
          A VM está desligada.
          <Button onClick={() => envApi.start(env.id)} disabled={env.status !== "stopped"}>
            <Play className="size-3.5" /> Ligar
          </Button>
        </div>
      ) : (
        <div ref={host} className="vnc-screen min-h-0 flex-1" />
      )}
      {running && state === "connected" && !env.desktop && (
        <p className="border-t border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-500">
          Sem interface gráfica: isto é o console de texto (login <code>lab</code>/<code>lab</code>). Instale o XFCE para usar apps como o Wireshark.
        </p>
      )}
    </div>
  );
}
