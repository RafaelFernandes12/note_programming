// Sincronização do cofre com o GitHub: estado (atualizado pelos eventos
// "sync:status" do backend) e a janela de configuração.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import * as SyncSvc from "../../wailsjs/go/gitsync/Service";
import { useEvent } from "./events";

export interface LargeFile {
  path: string;
  size: number;
}

export interface SyncStatus {
  gitInstalled: boolean;
  ghUser?: string;
  lfs: boolean;
  repo: boolean;
  config: { remote: string; branch: string; auto: boolean; intervalMin: number; maxFileMB: number };
  running: boolean;
  lastSync?: string;
  lastResult?: string;
  lastError?: string;
  pending: number;
  large: LargeFile[];
  conflicts?: string[];
  webUrl?: string;
}

export const syncApi = {
  status: () => SyncSvc.Status() as Promise<SyncStatus>,
  connect: (remote: string) => SyncSvc.Connect(remote),
  createRepo: (name: string, priv: boolean) => SyncSvc.CreateGitHubRepo(name, priv),
  setOptions: (auto: boolean, intervalMin: number, maxFileMB: number) => SyncSvc.SetOptions(auto, intervalMin, maxFileMB),
  disconnect: () => SyncSvc.Disconnect(),
  syncNow: () => SyncSvc.SyncNow(),
};

interface SyncCtx {
  status: SyncStatus | null;
  refresh: () => void;
  /** Caminhos (relativos ao cofre) dos arquivos que ficam fora do GitHub. */
  large: Set<string>;
  open: boolean;
  setOpen: (v: boolean) => void;
}

const Ctx = createContext<SyncCtx>({ status: null, refresh: () => {}, large: new Set(), open: false, setOpen: () => {} });

export function SyncProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [open, setOpen] = useState(false);
  const refresh = useCallback(() => {
    syncApi.status().then(setStatus, () => {});
  }, []);
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 60000); // "pendentes" mudam conforme você edita
    const onOpen = () => setOpen(true);
    window.addEventListener("notes-lab:sync-open", onOpen);
    return () => {
      clearInterval(t);
      window.removeEventListener("notes-lab:sync-open", onOpen);
    };
  }, [refresh]);
  useEvent<SyncStatus>("sync:status", setStatus);
  const large = useMemo(() => new Set((status?.large ?? []).map((f) => f.path)), [status]);
  return <Ctx.Provider value={{ status, refresh, large, open, setOpen }}>{children}</Ctx.Provider>;
}

export const useSync = () => useContext(Ctx);

export function formatSize(n: number): string {
  if (n >= 1024 * 1024 * 1024) return `${(n / 1024 / 1024 / 1024).toFixed(1)} GB`;
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(0)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

export function timeAgo(iso?: string): string {
  if (!iso) return "nunca";
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "agora há pouco";
  if (s < 3600) return `há ${Math.round(s / 60)} min`;
  if (s < 86400) return `há ${Math.round(s / 3600)} h`;
  return new Date(iso).toLocaleString();
}
