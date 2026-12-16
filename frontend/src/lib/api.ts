// Fachada tipada sobre os bindings gerados pelo Wails (wailsjs/go). Os bindings
// usam classes geradas; aqui trabalhamos com objetos simples (lib/types.ts).
import * as NotesSvc from "../../wailsjs/go/notes/Service";
import * as EnvSvc from "../../wailsjs/go/env/Service";
import * as RunnerSvc from "../../wailsjs/go/runner/Service";
import * as TermSvc from "../../wailsjs/go/terminal/Service";
import * as FilesSvc from "../../wailsjs/go/files/Service";
import * as LabSvc from "../../wailsjs/go/labsrv/Service";
import type {
  BaseImage,
  Block,
  Change,
  CreateEnvRequest,
  Environment,
  FileContent,
  Graph,
  ImagePreset,
  Language,
  Listing,
  Note,
  NoteSummary,
  SearchHit,
  SystemInfo,
  TagCount,
  VBoxVM,
} from "./types";

const any = (x: unknown) => x as any;
const as = <T,>(p: Promise<unknown>) => p as Promise<T>;

export const notesApi = {
  list: () => as<NoteSummary[]>(NotesSvc.List()),
  folders: () => as<string[]>(NotesSvc.Folders()),
  /** Arquivos do cofre que não são notas (imagens, PDFs, código…), relativos ao cofre. */
  files: () => as<string[]>(NotesSvc.Files()),
  get: (id: string) => as<Note>(NotesSvc.Get(id)),
  /** envId "" = o ambiente mais usado na pasta (ou o main). */
  create: (folder: string, title: string, envId = "") => as<Note>(NotesSvc.Create(folder, title, envId)),
  open: (title: string, fromId: string) => as<Note>(NotesSvc.Open(title, fromId)),
  save: (id: string, title: string, tags: string[], blocks: Block[]) => as<Note>(NotesSvc.Save(id, title, tags, any(blocks))),
  tags: () => as<TagCount[]>(NotesSvc.Tags()),
  remove: (id: string) => NotesSvc.Delete(id),
  move: (id: string, folder: string) => as<NoteSummary>(NotesSvc.Move(id, folder)),
  setEnv: (id: string, envId: string) => as<NoteSummary>(NotesSvc.SetEnv(id, envId)),
  createFolder: (folder: string) => NotesSvc.CreateFolder(folder),
  /** Pasta ou arquivo que não é nota. Devolve o caminho novo. */
  renamePath: (path: string, name: string) => NotesSvc.RenamePath(path, name),
  movePath: (path: string, folder: string) => NotesSvc.MovePath(path, folder),
  deletePath: (path: string) => NotesSvc.DeletePath(path),
  backlinks: (id: string) => as<NoteSummary[]>(NotesSvc.Backlinks(id)),
  graph: () => as<Graph>(NotesSvc.Graph()),
  search: (q: string) => as<SearchHit[]>(NotesSvc.Search(q)),
  changes: (id: string) => as<Change[]>(NotesSvc.Changes(id)),
  clearChanges: (id: string) => NotesSvc.ClearChanges(id),
};

export const envApi = {
  system: () => as<SystemInfo>(EnvSvc.System()),
  list: () => as<Environment[]>(EnvSvc.List()),
  create: (req: CreateEnvRequest) => as<Environment>(EnvSvc.Create(any(req))),
  start: (id: string) => EnvSvc.Start(id),
  stop: (id: string) => EnvSvc.Stop(id),
  remove: (id: string) => EnvSvc.Delete(id),
  /** Ambientes em uso agora (nota aberta, ao lado, terminal, tela): ligam sozinhos e desligam quando ninguém usa. */
  setInUse: (ids: string[]) => EnvSvc.SetInUse(ids),
  logs: (id: string) => EnvSvc.Logs(id),
  console: (id: string) => EnvSvc.Console(id),
  containerImages: () => as<ImagePreset[]>(EnvSvc.ContainerImages()),
  baseImages: () => as<BaseImage[]>(EnvSvc.BaseImages()),
  buildPolyglot: () => EnvSvc.BuildPolyglot(),
  installDesktop: (id: string) => EnvSvc.InstallDesktop(id),
  labSubnet: (network: string) => EnvSvc.LabSubnet(network),
  vboxVMs: () => as<VBoxVM[]>(EnvSvc.VBoxVMs()),
  /** VirtualBox: abre a tela da VM na janela do VirtualBox. */
  showScreen: (id: string) => EnvSvc.ShowScreen(id),
  setupVBoxAccess: (id: string, user: string, password: string, sudoNoPass: boolean) => EnvSvc.SetupVBoxAccess(id, user, password, sudoNoPass),
};

export const runnerApi = {
  languages: () => as<Language[]>(RunnerSvc.Languages()),
  run: (req: { noteId: string; blockId: string; language: string; code: string }) => RunnerSvc.Run(any(req)),
  cancel: (runId: string) => RunnerSvc.Cancel(runId),
  restartKernel: (noteId: string) => RunnerSvc.RestartKernel(noteId),
};

export const terminalApi = {
  open: (envId: string, cols: number, rows: number, cwd = "") => TermSvc.Open(envId, cols, rows, cwd),
  /** Programa do computador num terminal do app (por enquanto só "claude", no cofre). */
  openHost: (program: string, cols: number, rows: number) => TermSvc.OpenHost(program, cols, rows),
  write: (id: string, data: string) => TermSvc.Write(id, data),
  resize: (id: string, cols: number, rows: number) => TermSvc.Resize(id, cols, rows),
  close: (id: string) => TermSvc.Close(id),
};

export const filesApi = {
  list: (envId: string, dir: string) => as<Listing>(FilesSvc.List(envId, dir)),
  read: (envId: string, path: string) => as<FileContent>(FilesSvc.Read(envId, path)),
  /** Abre o seletor de arquivos do sistema e copia para dir (no /workspace). */
  import: (envId: string, dir: string) => as<string[]>(FilesSvc.Import(envId, dir)),
  /** Grava um arquivo colado (base64) em notes/assets; devolve "assets/nome". */
  saveAttachment: (envId: string, name: string, b64: string) => as<string>(FilesSvc.SaveAttachment(envId, name, b64)),
  /** Copia arquivos do disco (soltos na janela) para notes/assets. */
  attach: (envId: string, paths: string[]) => as<string[]>(FilesSvc.Attach(envId, paths)),
};

let labBase: Promise<string> | null = null;
let labBaseNow: string | null = null;

/** Servidor local (127.0.0.1 + token) para vídeos, PDFs, YouTube e a tela das VMs. */
export const labApi = {
  base: () =>
    (labBase ??= LabSvc.Base().then((b) => {
      labBaseNow = b;
      return b;
    })),
  /** Base já conhecida (null antes da primeira resposta): evita piscar imagens. */
  baseNow: () => labBaseNow,
  fileUrlNow: (envId: string, path: string) =>
    labBaseNow ? `${labBaseNow}/file/${envId}${path.split("/").map(encodeURIComponent).join("/")}` : null,
  fileUrl: async (envId: string, path: string) =>
    `${await labApi.base()}/file/${envId}${path.split("/").map(encodeURIComponent).join("/")}`,
  youtubeUrl: async (id: string, start = 0) => `${await labApi.base()}/youtube?v=${encodeURIComponent(id)}&t=${start}`,
  youtubeTitle: async (id: string): Promise<string> => {
    const key = `yt.title:${id}`;
    const cached = localStorage.getItem(key);
    if (cached) return cached;
    const r = await fetch(`${await labApi.base()}/youtube-info?v=${encodeURIComponent(id)}`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const title = (await r.json()).title as string;
    localStorage.setItem(key, title);
    return title;
  },
  vncUrl: async (envId: string) => `${(await labApi.base()).replace(/^http/, "ws")}/vnc/${envId}`,
};

export function errorMessage(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  return String(e);
}

/** Id curto para blocos novos (aparece no .md como {id=...}). */
export function newBlockId(): string {
  const b = new Uint8Array(4);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}
