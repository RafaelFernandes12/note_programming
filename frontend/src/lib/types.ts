// Tipos espelhando os structs do Go (internal/vault, internal/env, internal/runner, internal/files).

export type BlockType = "markdown" | "code" | "drawing" | "cards";

export interface OutputChunk {
  stream: "stdout" | "stderr" | "info";
  text: string;
}

export interface RunOutput {
  chunks: OutputChunk[];
  exitCode: number;
  durationMs: number;
  ranAt: string;
  envName: string;
  error?: string;
}

export interface Block {
  id: string;
  type: BlockType;
  content: string;
  language?: string;
  src?: string; // desenho: arquivo .excalidraw relativo à pasta de notas
  output?: RunOutput;
}

/** Nota aberta. path é relativo à pasta de notas do ambiente ("Redes/TCP.md"). */
export interface Note {
  id: string;
  envId: string; // ambiente onde a nota roda (env: no frontmatter; sem ele, o main)
  envName: string; // o env: do arquivo ("" = main)
  envMissing: boolean; // o env: aponta para um ambiente que não existe (roda no main)
  path: string;
  title: string;
  blocks: Block[];
  tags: string[]; // tags do frontmatter (editáveis no cabeçalho)
  inlineTags: string[]; // #tags escritas no texto
  updatedAt: string;
  fullPath: string; // caminho dentro do ambiente: /workspace/notes/...
}

export interface TagCount {
  tag: string;
  count: number;
}

export interface NoteSummary {
  id: string;
  envId: string;
  envName: string;
  envMissing: boolean;
  path: string;
  title: string;
  tags: string[]; // frontmatter + #tags do texto
  updatedAt: string;
}

export interface Change {
  path: string;
  blockId: string;
  at: string;
  count: number;
}

export type FileType = "dir" | "file" | "link" | "linkdir";

export interface FileEntry {
  name: string;
  path: string;
  type: FileType;
}

export interface Listing {
  entries: FileEntry[];
  offline: boolean;
  truncated: boolean;
}

export interface FileContent {
  path: string;
  text: string;
  binary: boolean;
  truncated: boolean;
}

export type EnvKind = "container" | "vm" | "vbox"; // vm = QEMU criada pelo app (versões antigas); vbox = VM do VirtualBox
export type EnvStatus =
  | "stopped"
  | "running"
  | "booting"
  | "provisioning"
  | "starting"
  | "stopping"
  | "deleting"
  | "error";

export interface Environment {
  id: string;
  name: string;
  kind: EnvKind;
  image: string;
  network: string;
  ip: string;
  cpus: number;
  memoryMb: number;
  diskGb: number;
  netAdmin: boolean;
  workspace: string;
  isDefault: boolean;
  createdAt: string;
  status: EnvStatus;
  keepOn: boolean; // ligado pela tela de ambientes: não desliga sozinho
  heldOff: boolean; // desligado pelo botão Desligar: não religa sozinho por estar em uso
  error?: string;
  sshPort?: number;
  subnet?: string;
  dir?: string;
  workspacePath: string;
  notice?: string;
  desktop: boolean; // VM com interface gráfica instalada
  sshUser: string; // VirtualBox: usuário que o app usa (SSH)
  vboxName?: string; // VirtualBox: nome e sistema da VM lá
  vboxOs?: string;
}

/** VM registrada no VirtualBox. */
export interface VBoxVM {
  uuid: string;
  name: string;
  os: string;
  state: string;
  nat: boolean;
  windows: boolean;
}

export interface CreateEnvRequest {
  name: string;
  kind: EnvKind;
  image: string;
  network: string;
  ip: string;
  cpus: number;
  memoryMb: number;
  diskGb: number;
  netAdmin: boolean;
  desktop: boolean;
  vboxUuid: string;
  sshUser: string;
  sshPassword: string; // só para instalar a chave do app; não é guardada
  sudoNoPass: boolean;
}

export interface Language {
  id: string;
  name: string;
  ext: string;
  requires: string;
  stateful: boolean;
}

export interface SystemInfo {
  docker: boolean;
  dockerError?: string;
  vm: boolean;
  vmError?: string;
  kvm: boolean;
  polyglot: boolean;
  vbox: boolean;
  vboxError?: string;
}

export interface ImagePreset {
  image: string;
  description: string;
}

export interface BaseImage {
  id: string;
  name: string;
  url: string;
  downloaded: boolean;
}

export interface GraphNode {
  id: string;
  title: string;
  envId?: string;
  ghost: boolean;
}

export interface Graph {
  nodes: GraphNode[];
  edges: { source: string; target: string }[];
}

export interface SearchHit {
  id: string;
  envId: string;
  title: string;
  path: string;
  snippet: string;
  /** Linhas onde a busca aparece (até 5), sem a marcação do markdown. */
  snippets: string[];
  /** Quantas linhas da nota contêm a busca. */
  matches: number;
}
