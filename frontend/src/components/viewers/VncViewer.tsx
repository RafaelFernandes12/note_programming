import RFB from "@novnc/novnc";
import { Clipboard, Keyboard, Maximize, Monitor, MonitorDown, RefreshCw } from "lucide-react";
import { useNavigate } from "react-router";
import { useEffect, useRef, useState } from "react";
import { envApi, errorMessage, labApi } from "../../lib/api";
import { useData } from "../../lib/data";
import { promptDialog } from "../dialog";
import { Button, StatusDot } from "../ui";

type State = "connecting" | "connected" | "disconnected";

/** Tela da VM (VNC do QEMU) via noVNC, pela ponte websocket do servidor local. */
export default function VncViewer({ envId }: { envId: string }) {
  const navigate = useNavigate();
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

  if (!env) return <p className="p-6 text-[13px] text-muted">VM não encontrada.</p>;

  const paste = async () => {
    const text = await promptDialog("Digitar texto na VM", "", "o texto é digitado como se fosse pelo teclado");
    if (!text || !rfbRef.current) return;
    for (const ch of text) {
      const cp = ch.codePointAt(0)!;
      const keysym = ch === "\n" ? 0xff0d : cp < 0x100 ? cp : 0x01000000 + cp;
      rfbRef.current.sendKey(keysym, null);
    }
  };

  const ib = "flex size-7 items-center justify-center rounded text-muted hover:bg-hover hover:text-text disabled:opacity-40";
  const waiting = running && state !== "connected";
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {running && (
        <div className="flex flex-wrap items-center gap-1 border-b border-line px-3 py-1 text-[12px] text-muted">
          <span className="flex items-center gap-1.5">
            <StatusDot status={state === "connected" ? "running" : "booting"} /> {env.name} {state === "connected" ? "conectada" : "conectando…"}
          </span>
          <span className="flex-1" />
          {!env.desktop && (
            <Button size="sm" onClick={() => envApi.installDesktop(env.id).catch((e) => setError(errorMessage(e)))} disabled={env.status !== "running"} title="Instala XFCE com login automático (alguns minutos)">
              <MonitorDown className="size-3.5" /> Instalar interface gráfica
            </Button>
          )}
          <button
            className={`h-7 rounded px-2 ${fit ? "bg-accent-soft text-link" : "hover:bg-hover hover:text-text"}`}
            title="Ajustar a resolução da VM ao tamanho do painel"
            aria-pressed={fit}
            onClick={() => {
              const v = !fit;
              setFit(v);
              localStorage.setItem("vnc.fit", v ? "1" : "0");
              if (rfbRef.current) rfbRef.current.resizeSession = v;
            }}
          >
            Ajustar resolução
          </button>
          <button className={ib} title="Digitar um texto na VM" aria-label="Digitar um texto na VM" onClick={paste} disabled={state !== "connected"}>
            <Clipboard className="size-4" />
          </button>
          <button className={ib} title="Enviar Ctrl+Alt+Del" aria-label="Enviar Ctrl+Alt+Del" onClick={() => rfbRef.current?.sendCtrlAltDel()} disabled={state !== "connected"}>
            <Keyboard className="size-4" />
          </button>
          <button className={ib} title="Reconectar" aria-label="Reconectar" onClick={() => setAttempt((a) => a + 1)}>
            <RefreshCw className="size-4" />
          </button>
          <button className={ib} title="Tela cheia" aria-label="Tela cheia" onClick={() => host.current?.parentElement?.requestFullscreen()}>
            <Maximize className="size-4" />
          </button>
        </div>
      )}
      {env.notice && <p className="bg-orange-soft px-3.5 py-2 text-[13px] text-orange">{env.notice}</p>}
      {error && <p className="bg-red-soft px-3.5 py-2 text-[13px] text-red">{error}</p>}
      {running && waiting && env.status === "provisioning" && (
        <p className="bg-accent-soft px-3.5 py-2 text-[13px] text-link">A VM está sendo preparada. O log fica na tela de ambientes.</p>
      )}
      {!running ? (
        <ScreenEmpty
          title={!running ? `A ${env.name} está desligada` : `Esperando a ${env.name} responder`}
          text={
            !running
              ? "Ligue a VM para ver a tela. As notas dela continuam podendo ser editadas."
              : env.status === "provisioning"
                ? "A VM está sendo preparada. Quando estiver pronta, a tela aparece aqui. As notas dela já podem ser editadas."
                : "A VM está dando boot. Quando estiver pronta, a tela aparece aqui. As notas dela já podem ser editadas."
          }
          links={[
            ...(!running ? [{ label: "Ligar", onClick: () => envApi.start(env.id), disabled: env.status !== "stopped" }] : [{ label: "Ver o log da VM", onClick: () => navigate("/envs") }]),
            { label: "Voltar para as notas", onClick: () => navigate(-1) },
            ...(running ? [{ label: "Desligar", onClick: () => envApi.stop(env.id), danger: true }] : []),
          ]}
        />
      ) : (
        <div ref={host} className="vnc-screen min-h-0 flex-1" />
      )}
      {running && state === "connected" && !env.desktop && (
        <p className="border-t border-line px-3.5 py-2 text-[12px] text-muted">
          Sem interface gráfica: isto é o console de texto (login <code className="font-mono">lab</code>/<code className="font-mono">lab</code>). Instale o XFCE para usar apps como o Wireshark.
        </p>
      )}
    </div>
  );
}

/** Estado vazio da tela (VM desligada ou dando boot), como no design. */
function ScreenEmpty({ title, text, links }: { title: string; text: string; links: { label: string; onClick: () => void; danger?: boolean; disabled?: boolean }[] }) {
  return (
    <div className="flex flex-1 items-center justify-center">
      <div className="flex w-full max-w-[480px] flex-col items-center gap-3 px-8 pt-6 pb-8 text-center">
        <Monitor className="size-8 text-muted" />
        <h2 className="text-[20px] leading-[26px] font-semibold text-text">{title}</h2>
        <p className="text-[14px] leading-[21px] text-muted">{text}</p>
        <div className="flex flex-col items-center gap-2.5 pt-2.5">
          {links.map((l) => (
            <button key={l.label} onClick={l.onClick} disabled={l.disabled} className={`text-[15px] leading-6 hover:underline disabled:opacity-50 ${l.danger ? "text-red" : "text-link"}`}>
              {l.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
