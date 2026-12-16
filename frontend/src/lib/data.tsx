import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { envApi, notesApi, runnerApi } from "./api";
import { useEvent } from "./events";
import { sideKey, type SideItem } from "./side";
import type { Environment, Language, NoteSummary, SystemInfo, TagCount } from "./types";

/** envId dos terminais que rodam um programa do computador, não um ambiente. */
export const HOST_PREFIX = "host:";

/** O que pode ficar na divisão da área central (ao lado das abas). */
export type SplitItem = { kind: "note"; id: string } | { kind: "file"; rel: string };
export type SplitSide = "left" | "right";
/** Aba do grupo dividido: rota ("/note/…", "/file/…" ou "" = aba nova) com histórico próprio. */
export interface SplitTab {
  key: string;
  history: string[];
  index: number;
}
/** O segundo grupo de abas (como uma divisão do Obsidian), à esquerda ou à direita. */
export interface SplitState {
  side: SplitSide;
  tabs: SplitTab[];
  active: string;
}

/** Rota do app de um item da divisão (para abrir numa aba). */
export function splitPath(it: SplitItem): string {
  return it.kind === "note" ? `/note/${it.id}` : `/file/${encodeURIComponent(it.rel)}`;
}

/** Item da divisão de uma rota do app (só notas e arquivos do cofre podem ir para lá). */
export function splitItemOf(path: string): SplitItem | null {
  let m = path.match(/^\/note\/([^/]+)$/);
  if (m) return { kind: "note", id: m[1] };
  m = path.match(/^\/file\/(.+)$/);
  if (m) return { kind: "file", rel: decodeURIComponent(m[1]) };
  return null;
}

export interface TerminalTab {
  key: string; // id local da aba
  envId: string;
  cwd: string; // diretório inicial dentro do ambiente ("" = /workspace)
}

interface Data {
  notes: NoteSummary[];
  tags: TagCount[];
  // busca da barra lateral (compartilhada: clicar numa #tag preenche "#tag")
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  // barras laterais recolhíveis
  leftOpen: boolean;
  setLeftOpen: (v: boolean | ((o: boolean) => boolean)) => void;
  rightOpen: boolean;
  setRightOpen: (v: boolean | ((o: boolean) => boolean)) => void;
  folders: string[]; // pastas do cofre (relativas a /workspace/notes)
  files: string[]; // arquivos do cofre que não são notas
  envs: Environment[];
  envById: Map<string, Environment>;
  defaultEnv: Environment | undefined;
  languages: Language[];
  system: SystemInfo | null;
  refreshNotes: () => Promise<void>;
  refreshEnvs: () => Promise<void>;
  refreshSystem: () => Promise<void>;

  terminals: TerminalTab[];
  activeTerminal: string | null;
  terminalOpen: boolean;
  openTerminal: (envId: string, cwd?: string) => void;
  /** Terminal com um programa do computador (ex.: "claude": o Claude Code no cofre). */
  openHostTerminal: (program: string) => void;
  closeTerminal: (key: string) => void;
  setActiveTerminal: (key: string) => void;
  setTerminalOpen: (open: boolean) => void;

  // painel "do outro lado": notas, PDFs, vídeos, YouTube, tela de VM
  sideItems: SideItem[];
  sideActive: string; // chave do item ativo, ou "files" | "changes" | "links"
  openSide: (item: SideItem, replaceKey?: string) => void;
  closeSide: (key: string) => void;
  setSideActive: (key: string) => void;

  // divisão da área central: uma nota ou arquivo à esquerda ou à direita das abas
  split: SplitState | null;
  setSplit: (v: SplitState | null | ((o: SplitState | null) => SplitState | null)) => void;
}

const Ctx = createContext<Data | null>(null);

const BUSY = new Set(["provisioning", "starting", "stopping", "deleting", "booting"]);

export function DataProvider({ children }: { children: ReactNode }) {
  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [tags, setTags] = useState<TagCount[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [leftOpen, setLeftOpen] = usePersistent("layout.left", true);
  const [rightOpen, setRightOpen] = usePersistent("layout.right", true);
  const [folders, setFolders] = useState<string[]>([]);
  const [files, setFiles] = useState<string[]>([]);
  const [envs, setEnvs] = useState<Environment[]>([]);
  const [languages, setLanguages] = useState<Language[]>([]);
  const [system, setSystem] = useState<SystemInfo | null>(null);
  const [terminals, setTerminals] = useState<TerminalTab[]>([]);
  const [activeTerminal, setActiveTerminal] = useState<string | null>(null);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [sideItems, setSideItems] = usePersistent<SideItem[]>("side.items", []);
  const [sideActive, setSideActive] = usePersistent<string>("side.active", "files");
  const [split, setSplit] = usePersistent<SplitState | null>("split.group", null);

  const openSide = useCallback(
    (item: SideItem, replaceKey?: string) => {
      const key = sideKey(item);
      setSideItems((list) => {
        if (list.some((x) => sideKey(x) === key)) return list;
        const i = replaceKey ? list.findIndex((x) => sideKey(x) === replaceKey) : -1;
        if (i < 0) return [...list, item];
        const next = [...list];
        next[i] = item;
        return next;
      });
      setSideActive(key);
    },
    [setSideItems, setSideActive],
  );

  const closeSide = useCallback(
    (key: string) => {
      setSideItems((list) => {
        const i = list.findIndex((x) => sideKey(x) === key);
        const rest = list.filter((x) => sideKey(x) !== key);
        setSideActive((a) => (a === key ? (rest[Math.max(0, i - 1)] ? sideKey(rest[Math.max(0, i - 1)]) : "files") : a));
        return rest;
      });
    },
    [setSideItems, setSideActive],
  );

  const refreshNotes = useCallback(async () => {
    const [n, f, fl, t] = await Promise.all([notesApi.list(), notesApi.folders(), notesApi.files(), notesApi.tags()]);
    setNotes(n);
    setFolders(f);
    setFiles(fl);
    setTags(t);
  }, []);
  const refreshEnvs = useCallback(async () => setEnvs(await envApi.list()), []);
  const refreshSystem = useCallback(async () => setSystem(await envApi.system()), []);

  useEffect(() => {
    refreshNotes();
    refreshEnvs();
    refreshSystem();
    runnerApi.languages().then(setLanguages);
  }, [refreshNotes, refreshEnvs, refreshSystem]);

  useEvent("notes:changed", () => refreshNotes());
  useEvent("env:changed", () => {
    refreshEnvs();
    refreshNotes(); // excluir um ambiente muda onde as notas dele rodam
  });

  // Estado dos ambientes muda fora do app (docker, VM terminando o boot):
  // consulta com frequência enquanto algo está em transição.
  const anyBusy = envs.some((e) => BUSY.has(e.status));
  useEffect(() => {
    const t = setInterval(refreshEnvs, anyBusy ? 2000 : 10000);
    return () => clearInterval(t);
  }, [anyBusy, refreshEnvs]);

  const envById = useMemo(() => new Map(envs.map((e) => [e.id, e])), [envs]);
  const defaultEnv = useMemo(() => envs.find((e) => e.isDefault), [envs]);

  const openTerminal = useCallback((envId: string, cwd = "") => {
    const key = crypto.randomUUID();
    setTerminals((t) => [...t, { key, envId, cwd }]);
    setActiveTerminal(key);
    setTerminalOpen(true);
  }, []);

  const openHostTerminal = useCallback((program: string) => {
    const key = crypto.randomUUID();
    setTerminals((t) => [...t, { key, envId: HOST_PREFIX + program, cwd: "" }]);
    setActiveTerminal(key);
    setTerminalOpen(true);
  }, []);

  const closeTerminal = useCallback((key: string) => {
    setTerminals((t) => {
      const rest = t.filter((x) => x.key !== key);
      setActiveTerminal((a) => (a === key ? (rest.at(-1)?.key ?? null) : a));
      if (rest.length === 0) setTerminalOpen(false);
      return rest;
    });
  }, []);

  const value: Data = {
    notes,
    tags,
    searchQuery,
    setSearchQuery,
    leftOpen,
    setLeftOpen,
    rightOpen,
    setRightOpen,
    folders,
    files,
    envs,
    envById,
    defaultEnv,
    languages,
    system,
    refreshNotes,
    refreshEnvs,
    refreshSystem,
    terminals,
    activeTerminal,
    terminalOpen,
    openTerminal,
    openHostTerminal,
    closeTerminal,
    setActiveTerminal,
    setTerminalOpen,
    sideItems,
    sideActive,
    openSide,
    closeSide,
    setSideActive,
    split,
    setSplit,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useData(): Data {
  const v = useContext(Ctx);
  if (!v) throw new Error("useData fora do DataProvider");
  return v;
}

/** Pasta de uma nota ("" = raiz do cofre). */
export function folderOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

/** Lembra um valor no localStorage (ex.: pastas expandidas, largura de painel). */
export function usePersistent<T>(key: string, initial: T): [T, (v: T | ((old: T) => T)) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  const set = useCallback(
    (x: T | ((old: T) => T)) =>
      setV((old) => {
        const nv = typeof x === "function" ? (x as (o: T) => T)(old) : x;
        try {
          localStorage.setItem(key, JSON.stringify(nv));
        } catch {
          /* ignora */
        }
        return nv;
      }),
    [key],
  );
  return [v, set];
}
