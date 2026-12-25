export namespace cards {
	
	export class Card {
	    front: string;
	    back: string;
	
	    static createFrom(source: any = {}) {
	        return new Card(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.front = source["front"];
	        this.back = source["back"];
	    }
	}
	export class ExportCard {
	    id: string;
	    front: string;
	    back: string;
	    source: string;
	    tags: string[];
	
	    static createFrom(source: any = {}) {
	        return new ExportCard(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.front = source["front"];
	        this.back = source["back"];
	        this.source = source["source"];
	        this.tags = source["tags"];
	    }
	}
	export class ExportRequest {
	    deck: string;
	    format: string;
	    cards: ExportCard[];
	
	    static createFrom(source: any = {}) {
	        return new ExportRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.deck = source["deck"];
	        this.format = source["format"];
	        this.cards = this.convertValues(source["cards"], ExportCard);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class GenerateRequest {
	    title: string;
	    tags: string[];
	    content: string;
	    existing: Card[];
	    focus: string;
	
	    static createFrom(source: any = {}) {
	        return new GenerateRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.title = source["title"];
	        this.tags = source["tags"];
	        this.content = source["content"];
	        this.existing = this.convertValues(source["existing"], Card);
	        this.focus = source["focus"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

export namespace claude {
	
	export class SendRequest {
	    chatId: string;
	    prompt: string;
	    mode: string;
	    notePath: string;
	    noteEnv: string;
	    model: string;
	
	    static createFrom(source: any = {}) {
	        return new SendRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.chatId = source["chatId"];
	        this.prompt = source["prompt"];
	        this.mode = source["mode"];
	        this.notePath = source["notePath"];
	        this.noteEnv = source["noteEnv"];
	        this.model = source["model"];
	    }
	}
	export class Status {
	    installed: boolean;
	    path?: string;
	    version?: string;
	    error?: string;
	    vault: string;
	
	    static createFrom(source: any = {}) {
	        return new Status(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.installed = source["installed"];
	        this.path = source["path"];
	        this.version = source["version"];
	        this.error = source["error"];
	        this.vault = source["vault"];
	    }
	}

}

export namespace dictation {
	
	export class Config {
	    model: string;
	    clean: boolean;
	    language: string;
	    cleanModel: string;
	
	    static createFrom(source: any = {}) {
	        return new Config(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.model = source["model"];
	        this.clean = source["clean"];
	        this.language = source["language"];
	        this.cleanModel = source["cleanModel"];
	    }
	}
	export class Context {
	    note: string;
	    folder: string;
	    text: string;
	    target: string;
	
	    static createFrom(source: any = {}) {
	        return new Context(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.note = source["note"];
	        this.folder = source["folder"];
	        this.text = source["text"];
	        this.target = source["target"];
	    }
	}
	export class Result {
	    raw: string;
	    text: string;
	    cleaned: boolean;
	    seconds: number;
	    warning?: string;
	
	    static createFrom(source: any = {}) {
	        return new Result(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.raw = source["raw"];
	        this.text = source["text"];
	        this.cleaned = source["cleaned"];
	        this.seconds = source["seconds"];
	        this.warning = source["warning"];
	    }
	}
	export class Status {
	    ready: boolean;
	    problem?: string;
	    recorder?: string;
	    python?: string;
	    claude: boolean;
	    recording: boolean;
	    device?: string;
	    config: Config;
	    models: string[];
	    cleanModels: string[];
	
	    static createFrom(source: any = {}) {
	        return new Status(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.ready = source["ready"];
	        this.problem = source["problem"];
	        this.recorder = source["recorder"];
	        this.python = source["python"];
	        this.claude = source["claude"];
	        this.recording = source["recording"];
	        this.device = source["device"];
	        this.config = this.convertValues(source["config"], Config);
	        this.models = source["models"];
	        this.cleanModels = source["cleanModels"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

export namespace env {
	
	export class BaseImage {
	    id: string;
	    name: string;
	    url: string;
	    downloaded: boolean;
	
	    static createFrom(source: any = {}) {
	        return new BaseImage(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.name = source["name"];
	        this.url = source["url"];
	        this.downloaded = source["downloaded"];
	    }
	}
	export class CreateRequest {
	    name: string;
	    kind: string;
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
	    sshPassword: string;
	    sudoNoPass: boolean;
	
	    static createFrom(source: any = {}) {
	        return new CreateRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.kind = source["kind"];
	        this.image = source["image"];
	        this.network = source["network"];
	        this.ip = source["ip"];
	        this.cpus = source["cpus"];
	        this.memoryMb = source["memoryMb"];
	        this.diskGb = source["diskGb"];
	        this.netAdmin = source["netAdmin"];
	        this.desktop = source["desktop"];
	        this.vboxUuid = source["vboxUuid"];
	        this.sshUser = source["sshUser"];
	        this.sshPassword = source["sshPassword"];
	        this.sudoNoPass = source["sudoNoPass"];
	    }
	}
	export class EnvView {
	    id: string;
	    name: string;
	    kind: string;
	    image: string;
	    network: string;
	    ip: string;
	    cpus: number;
	    memoryMb: number;
	    diskGb: number;
	    netAdmin: boolean;
	    workspace: string;
	    isDefault: boolean;
	    sshUser: string;
	    sshPort: number;
	    createdAt: string;
	    status: string;
	    error?: string;
	    subnet?: string;
	    dir?: string;
	    workspacePath: string;
	    notice?: string;
	    desktop: boolean;
	    vboxName?: string;
	    vboxOs?: string;
	    keepOn: boolean;
	    heldOff: boolean;
	
	    static createFrom(source: any = {}) {
	        return new EnvView(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.name = source["name"];
	        this.kind = source["kind"];
	        this.image = source["image"];
	        this.network = source["network"];
	        this.ip = source["ip"];
	        this.cpus = source["cpus"];
	        this.memoryMb = source["memoryMb"];
	        this.diskGb = source["diskGb"];
	        this.netAdmin = source["netAdmin"];
	        this.workspace = source["workspace"];
	        this.isDefault = source["isDefault"];
	        this.sshUser = source["sshUser"];
	        this.sshPort = source["sshPort"];
	        this.createdAt = source["createdAt"];
	        this.status = source["status"];
	        this.error = source["error"];
	        this.subnet = source["subnet"];
	        this.dir = source["dir"];
	        this.workspacePath = source["workspacePath"];
	        this.notice = source["notice"];
	        this.desktop = source["desktop"];
	        this.vboxName = source["vboxName"];
	        this.vboxOs = source["vboxOs"];
	        this.keepOn = source["keepOn"];
	        this.heldOff = source["heldOff"];
	    }
	}
	export class ImagePreset {
	    image: string;
	    description: string;
	
	    static createFrom(source: any = {}) {
	        return new ImagePreset(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.image = source["image"];
	        this.description = source["description"];
	    }
	}
	export class SystemInfo {
	    docker: boolean;
	    dockerError?: string;
	    vm: boolean;
	    vmError?: string;
	    kvm: boolean;
	    polyglot: boolean;
	    vbox: boolean;
	    vboxError?: string;
	
	    static createFrom(source: any = {}) {
	        return new SystemInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.docker = source["docker"];
	        this.dockerError = source["dockerError"];
	        this.vm = source["vm"];
	        this.vmError = source["vmError"];
	        this.kvm = source["kvm"];
	        this.polyglot = source["polyglot"];
	        this.vbox = source["vbox"];
	        this.vboxError = source["vboxError"];
	    }
	}
	export class VBoxVM {
	    uuid: string;
	    name: string;
	    os: string;
	    state: string;
	    nat: boolean;
	    windows: boolean;
	
	    static createFrom(source: any = {}) {
	        return new VBoxVM(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.uuid = source["uuid"];
	        this.name = source["name"];
	        this.os = source["os"];
	        this.state = source["state"];
	        this.nat = source["nat"];
	        this.windows = source["windows"];
	    }
	}

}

export namespace files {
	
	export class Entry {
	    name: string;
	    path: string;
	    type: string;
	
	    static createFrom(source: any = {}) {
	        return new Entry(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.path = source["path"];
	        this.type = source["type"];
	    }
	}
	export class FileContent {
	    path: string;
	    text: string;
	    binary: boolean;
	    truncated: boolean;
	
	    static createFrom(source: any = {}) {
	        return new FileContent(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.text = source["text"];
	        this.binary = source["binary"];
	        this.truncated = source["truncated"];
	    }
	}
	export class Listing {
	    entries: Entry[];
	    offline: boolean;
	    truncated: boolean;
	
	    static createFrom(source: any = {}) {
	        return new Listing(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.entries = this.convertValues(source["entries"], Entry);
	        this.offline = source["offline"];
	        this.truncated = source["truncated"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

export namespace gitsync {
	
	export class Config {
	    remote: string;
	    branch: string;
	    auto: boolean;
	    intervalMin: number;
	    maxFileMB: number;
	
	    static createFrom(source: any = {}) {
	        return new Config(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.remote = source["remote"];
	        this.branch = source["branch"];
	        this.auto = source["auto"];
	        this.intervalMin = source["intervalMin"];
	        this.maxFileMB = source["maxFileMB"];
	    }
	}
	export class LargeFile {
	    path: string;
	    size: number;
	
	    static createFrom(source: any = {}) {
	        return new LargeFile(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.size = source["size"];
	    }
	}
	export class Status {
	    gitInstalled: boolean;
	    ghUser?: string;
	    lfs: boolean;
	    repo: boolean;
	    config: Config;
	    running: boolean;
	    lastSync?: string;
	    lastResult?: string;
	    lastError?: string;
	    pending: number;
	    large: LargeFile[];
	    conflicts?: string[];
	    webUrl?: string;
	
	    static createFrom(source: any = {}) {
	        return new Status(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.gitInstalled = source["gitInstalled"];
	        this.ghUser = source["ghUser"];
	        this.lfs = source["lfs"];
	        this.repo = source["repo"];
	        this.config = this.convertValues(source["config"], Config);
	        this.running = source["running"];
	        this.lastSync = source["lastSync"];
	        this.lastResult = source["lastResult"];
	        this.lastError = source["lastError"];
	        this.pending = source["pending"];
	        this.large = this.convertValues(source["large"], LargeFile);
	        this.conflicts = source["conflicts"];
	        this.webUrl = source["webUrl"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

export namespace runner {
	
	export class Language {
	    id: string;
	    name: string;
	    ext: string;
	    requires: string;
	    stateful: boolean;
	
	    static createFrom(source: any = {}) {
	        return new Language(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.name = source["name"];
	        this.ext = source["ext"];
	        this.requires = source["requires"];
	        this.stateful = source["stateful"];
	    }
	}
	export class RunRequest {
	    noteId: string;
	    blockId: string;
	    language: string;
	    code: string;
	
	    static createFrom(source: any = {}) {
	        return new RunRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.noteId = source["noteId"];
	        this.blockId = source["blockId"];
	        this.language = source["language"];
	        this.code = source["code"];
	    }
	}

}

export namespace store {
	
	export class Environment {
	    id: string;
	    name: string;
	    kind: string;
	    image: string;
	    network: string;
	    ip: string;
	    cpus: number;
	    memoryMb: number;
	    diskGb: number;
	    netAdmin: boolean;
	    workspace: string;
	    isDefault: boolean;
	    sshUser: string;
	    sshPort: number;
	    createdAt: string;
	
	    static createFrom(source: any = {}) {
	        return new Environment(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.name = source["name"];
	        this.kind = source["kind"];
	        this.image = source["image"];
	        this.network = source["network"];
	        this.ip = source["ip"];
	        this.cpus = source["cpus"];
	        this.memoryMb = source["memoryMb"];
	        this.diskGb = source["diskGb"];
	        this.netAdmin = source["netAdmin"];
	        this.workspace = source["workspace"];
	        this.isDefault = source["isDefault"];
	        this.sshUser = source["sshUser"];
	        this.sshPort = source["sshPort"];
	        this.createdAt = source["createdAt"];
	    }
	}

}

export namespace vault {
	
	export class OutputChunk {
	    stream: string;
	    text: string;
	
	    static createFrom(source: any = {}) {
	        return new OutputChunk(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.stream = source["stream"];
	        this.text = source["text"];
	    }
	}
	export class RunOutput {
	    chunks: OutputChunk[];
	    exitCode: number;
	    durationMs: number;
	    ranAt: string;
	    envName: string;
	    error?: string;
	
	    static createFrom(source: any = {}) {
	        return new RunOutput(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.chunks = this.convertValues(source["chunks"], OutputChunk);
	        this.exitCode = source["exitCode"];
	        this.durationMs = source["durationMs"];
	        this.ranAt = source["ranAt"];
	        this.envName = source["envName"];
	        this.error = source["error"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class Block {
	    id: string;
	    type: string;
	    content: string;
	    language?: string;
	    src?: string;
	    output?: RunOutput;
	
	    static createFrom(source: any = {}) {
	        return new Block(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.type = source["type"];
	        this.content = source["content"];
	        this.language = source["language"];
	        this.src = source["src"];
	        this.output = this.convertValues(source["output"], RunOutput);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class Change {
	    path: string;
	    blockId: string;
	    at: string;
	    count: number;
	
	    static createFrom(source: any = {}) {
	        return new Change(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.blockId = source["blockId"];
	        this.at = source["at"];
	        this.count = source["count"];
	    }
	}
	export class GraphEdge {
	    source: string;
	    target: string;
	
	    static createFrom(source: any = {}) {
	        return new GraphEdge(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.source = source["source"];
	        this.target = source["target"];
	    }
	}
	export class GraphNode {
	    id: string;
	    title: string;
	    envId?: string;
	    ghost: boolean;
	
	    static createFrom(source: any = {}) {
	        return new GraphNode(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.title = source["title"];
	        this.envId = source["envId"];
	        this.ghost = source["ghost"];
	    }
	}
	export class Graph {
	    nodes: GraphNode[];
	    edges: GraphEdge[];
	
	    static createFrom(source: any = {}) {
	        return new Graph(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.nodes = this.convertValues(source["nodes"], GraphNode);
	        this.edges = this.convertValues(source["edges"], GraphEdge);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	
	export class Note {
	    id: string;
	    envId: string;
	    envName: string;
	    envMissing: boolean;
	    path: string;
	    title: string;
	    blocks: Block[];
	    tags: string[];
	    inlineTags: string[];
	    updatedAt: string;
	    fullPath: string;
	
	    static createFrom(source: any = {}) {
	        return new Note(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.envId = source["envId"];
	        this.envName = source["envName"];
	        this.envMissing = source["envMissing"];
	        this.path = source["path"];
	        this.title = source["title"];
	        this.blocks = this.convertValues(source["blocks"], Block);
	        this.tags = source["tags"];
	        this.inlineTags = source["inlineTags"];
	        this.updatedAt = source["updatedAt"];
	        this.fullPath = source["fullPath"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class NoteSummary {
	    id: string;
	    envId: string;
	    envName: string;
	    envMissing: boolean;
	    path: string;
	    title: string;
	    tags: string[];
	    updatedAt: string;
	
	    static createFrom(source: any = {}) {
	        return new NoteSummary(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.envId = source["envId"];
	        this.envName = source["envName"];
	        this.envMissing = source["envMissing"];
	        this.path = source["path"];
	        this.title = source["title"];
	        this.tags = source["tags"];
	        this.updatedAt = source["updatedAt"];
	    }
	}
	
	
	export class SearchHit {
	    id: string;
	    envId: string;
	    title: string;
	    path: string;
	    snippet: string;
	    snippets: string[];
	    matches: number;
	
	    static createFrom(source: any = {}) {
	        return new SearchHit(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.envId = source["envId"];
	        this.title = source["title"];
	        this.path = source["path"];
	        this.snippet = source["snippet"];
	        this.snippets = source["snippets"];
	        this.matches = source["matches"];
	    }
	}
	export class TagCount {
	    tag: string;
	    count: number;
	
	    static createFrom(source: any = {}) {
	        return new TagCount(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.tag = source["tag"];
	        this.count = source["count"];
	    }
	}

}

