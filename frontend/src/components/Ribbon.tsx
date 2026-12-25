import { Cloud, CloudAlert, CloudOff, Command, FileSearch, GitFork, House, Layers, MessageSquare, PanelLeft, RefreshCw, Server, SquareTerminal } from "lucide-react";
import { useLocation } from "react-router";
import { formatCombo, keysFor, runCommand } from "../lib/commands";
import { useData } from "../lib/data";
import { timeAgo, useSync } from "../lib/sync";

/** Faixa de ícones à esquerda (como a "ribbon" do Obsidian). */
export default function Ribbon() {
  const { pathname } = useLocation();
  const { envs } = useData();
  const running = envs.filter((e) => e.status === "running").length;
  const { status: sync } = useSync();
  const syncIcon = !sync?.config.remote ? (
    <CloudOff className="size-[18px]" />
  ) : sync.running ? (
    <RefreshCw className="size-[18px] animate-spin text-link" />
  ) : sync.lastError ? (
    <CloudAlert className="size-[18px] text-red" />
  ) : (
    <Cloud className="size-[18px]" />
  );
  const syncLabel = !sync?.config.remote
    ? "Sincronizar com o GitHub (desligado)"
    : sync.lastError
      ? `GitHub: erro na última sincronização`
      : `GitHub: sincronizado ${timeAgo(sync.lastSync)}${sync.pending ? ` · ${sync.pending} mudança(s) para enviar` : ""}`;
  const hint = (label: string, cmd: string) => {
    const k = keysFor(cmd)[0];
    return k ? `${label} (${formatCombo(k)})` : label;
  };
  const item = (icon: React.ReactNode, label: string, cmd: string, active = false) => (
    <button
      className={`flex size-8 items-center justify-center rounded text-muted hover:bg-hover hover:text-text ${active ? "bg-hover text-text" : ""}`}
      title={hint(label, cmd)}
      aria-label={label}
      aria-current={active ? "page" : undefined}
      onClick={() => runCommand(cmd)}
    >
      {icon}
    </button>
  );
  const I = "size-[18px]";
  return (
    <nav aria-label="Barra de ícones" className="drag-region flex w-11 shrink-0 flex-col items-center border-r border-line bg-chrome">
      <div className="flex h-10 shrink-0 items-center justify-center">
        <button className="ob-icon" title={hint("Mostrar ou esconder a lateral", "toggleLeft")} aria-label="Mostrar ou esconder a lateral" onClick={() => runCommand("toggleLeft")}>
          <PanelLeft className="size-4" />
        </button>
      </div>
      <div className="flex flex-col items-center gap-1 pt-1">
        {item(<House className={I} />, "Início", "home", pathname === "/")}
        {item(<FileSearch className={I} />, "Abrir nota", "quickOpen")}
        {item(<GitFork className={I} />, "Grafo", "graph", pathname === "/graph")}
        <div className="relative">
          {item(<Server className={I} />, `Ambientes (${running} ligado${running === 1 ? "" : "s"})`, "envs", pathname === "/envs")}
          {running > 0 && <span className="pointer-events-none absolute top-1 right-1 size-1.5 rounded-full bg-green" />}
        </div>
        {item(<MessageSquare className={I} />, "Claude", "claude", pathname === "/claude")}
        {item(<Layers className={I} />, "Cards do Anki", "cards", pathname === "/cards")}
        {item(<SquareTerminal className={I} />, "Terminal", "toggleTerminal")}
        {item(<Command className={I} />, "Paleta de comandos", "palette")}
        <div className="relative">
          {item(syncIcon, syncLabel, "sync")}
          {!!sync?.config.remote && !sync.running && !sync.lastError && sync.pending > 0 && (
            <span className="pointer-events-none absolute top-1 right-1 size-1.5 rounded-full bg-orange" />
          )}
        </div>
      </div>
    </nav>
  );
}
