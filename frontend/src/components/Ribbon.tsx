import { Cloud, CloudAlert, CloudOff, Command, FilePlus2, Home, Keyboard, Network, RefreshCw, Search, Server, Sparkles, SquareTerminal } from "lucide-react";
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
    <RefreshCw className="size-[18px] animate-spin text-violet-300" />
  ) : sync.lastError ? (
    <CloudAlert className="size-[18px] text-red-400" />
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
    <button className={`ob-icon ${active ? "active" : ""}`} title={hint(label, cmd)} onClick={() => runCommand(cmd)}>
      {icon}
    </button>
  );
  return (
    <div className="ob-bg-2 ob-border drag-region flex w-11 shrink-0 flex-col items-center gap-1 border-r py-2">
      {item(<Search className="size-[18px]" />, "Abrir nota (busca rápida)", "quickOpen")}
      {item(<FilePlus2 className="size-[18px]" />, "Nova nota", "newNote")}
      {item(<Network className="size-[18px]" />, "Grafo", "graph", pathname === "/graph")}
      {item(<Sparkles className="size-[18px]" />, "Claude", "claude", pathname === "/claude")}
      {item(<Command className="size-[18px]" />, "Paleta de comandos", "palette")}
      {item(<SquareTerminal className="size-[18px]" />, "Terminal", "toggleTerminal")}
      <div className="relative">
        {item(<Server className="size-[18px]" />, `Ambientes (${running} ligado${running === 1 ? "" : "s"})`, "envs", pathname === "/envs")}
        {running > 0 && <span className="pointer-events-none absolute top-1 right-1 size-1.5 rounded-full bg-emerald-400" />}
      </div>
      <div className="flex-1" />
      <div className="relative">
        {item(syncIcon, syncLabel, "sync")}
        {!!sync?.config.remote && !sync.running && !sync.lastError && sync.pending > 0 && (
          <span className="pointer-events-none absolute top-1 right-1 size-1.5 rounded-full bg-amber-400" />
        )}
      </div>
      {item(<Home className="size-[18px]" />, "Início", "home", pathname === "/")}
      {item(<Keyboard className="size-[18px]" />, "Atalhos", "shortcuts")}
    </div>
  );
}
