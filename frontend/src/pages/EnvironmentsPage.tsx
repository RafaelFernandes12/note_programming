import { ChevronRight, HardDrive, Hammer, KeyRound, Monitor, MonitorDown, Play, Plus, Power, ScrollText, SquareTerminal, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { confirmDialog } from "../components/dialog";
import { Button, EnvIcon, Field, inputClass, kindLabel, Modal, StatusDot, STATUS_LABEL } from "../components/ui";
import { envApi, errorMessage } from "../lib/api";
import { useData } from "../lib/data";
import { useEvent } from "../lib/events";
import type { CreateEnvRequest, Environment, ImagePreset, VBoxVM } from "../lib/types";

export default function EnvironmentsPage() {
  const { envs, system, notes, refreshEnvs, refreshSystem } = useData();
  const [creating, setCreating] = useState(false);

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-10 py-10">
        <div className="flex items-end gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Ambientes</h1>
            <p className="mt-1 max-w-2xl text-sm text-zinc-400">
              Cada nota roda num ambiente: um container ou uma VM do VirtualBox (o <b className="font-medium text-zinc-300">main</b>{" "}
              é o padrão). O cofre de notas aparece em <code className="text-zinc-300">/workspace/notes</code> em todos eles, e o
              código roda na pasta da nota. O ambiente liga quando você abre uma nota dele e desliga (VMs: suspende) quando nada mais
              o usa. Ligar por aqui deixa o ambiente <b className="font-medium text-zinc-300">fixado</b>: ele só desliga pelo botão.
            </p>
          </div>
          <Button variant="primary" className="ml-auto" onClick={() => setCreating(true)}>
            <Plus className="size-4" /> Novo ambiente
          </Button>
        </div>

        {system && <SystemBar onBuilt={refreshSystem} />}

        {creating && (
          <CreateForm
            onClose={() => setCreating(false)}
            onCreated={() => {
              setCreating(false);
              refreshEnvs();
            }}
          />
        )}

        <div className="mt-6 flex flex-col gap-3">
          {envs.map((e) => (
            <EnvCard key={e.id} env={e} noteCount={notes.filter((n) => n.envId === e.id).length} />
          ))}
        </div>
      </div>
    </div>
  );
}

function SystemBar({ onBuilt }: { onBuilt: () => void }) {
  const { system } = useData();
  const [building, setBuilding] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [showLog, setShowLog] = useState(false);

  useEvent<{ envId: string; line: string }>("env:log", (ev) => {
    if (ev.envId !== "polyglot") return;
    setLog((l) => [...l.slice(-400), ev.line]);
    if (ev.line.startsWith("Imagem ") || ev.line.startsWith("Erro:")) {
      setBuilding(false);
      onBuilt();
    }
  });

  if (!system) return null;
  const pill = (ok: boolean, label: string, err?: string) => (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs ${ok ? "bg-emerald-500/10 text-emerald-300" : "bg-red-500/10 text-red-300"}`} title={err}>
      <span className={`size-1.5 rounded-full ${ok ? "bg-emerald-400" : "bg-red-400"}`} />
      {label}
    </span>
  );

  return (
    <div className="mt-6 rounded-xl border border-zinc-800 bg-zinc-900/40 p-3">
      <div className="flex flex-wrap items-center gap-2">
        {pill(system.docker, "Docker", system.dockerError)}
        {pill(system.vbox, "VirtualBox", system.vboxError)}
        {system.docker && (
          <span className="ml-auto flex items-center gap-2 text-xs text-zinc-400">
            Imagem padrão <code className="text-zinc-300">notes-lab/polyglot</code>:
            {system.polyglot ? <span className="text-emerald-300">pronta</span> : <span className="text-amber-300">não construída</span>}
            <Button
              size="sm"
              disabled={building}
              onClick={() => {
                setLog([]);
                setBuilding(true);
                setShowLog(true);
                envApi.buildPolyglot();
              }}
            >
              <Hammer className="size-3" /> {building ? "Construindo…" : system.polyglot ? "Reconstruir" : "Construir"}
            </Button>
            {log.length > 0 && (
              <button className="text-zinc-500 hover:text-zinc-300" onClick={() => setShowLog((v) => !v)}>
                <ScrollText className="size-3.5" />
              </button>
            )}
          </span>
        )}
      </div>
      {showLog && log.length > 0 && <LogView lines={log} />}
    </div>
  );
}

function LogView({ lines }: { lines: string[] }) {
  const ref = useRef<HTMLPreElement>(null);
  useEffect(() => {
    ref.current?.scrollTo(0, ref.current.scrollHeight);
  }, [lines]);
  return (
    <pre ref={ref} className="run-output mt-3 max-h-64 overflow-y-auto rounded-md bg-black/40 p-2 text-zinc-400">
      {lines.join("\n")}
    </pre>
  );
}

function EnvCard({ env, noteCount }: { env: Environment; noteCount: number }) {
  const { openTerminal } = useData();
  const navigate = useNavigate();
  const [logs, setLogs] = useState<string[] | null>(null);
  const [console_, setConsole] = useState<string | null>(null);
  const busy = !["running", "stopped", "error"].includes(env.status);

  useEvent<{ envId: string; line: string }>("env:log", (ev) => {
    if (ev.envId === env.id) setLogs((l) => [...(l ?? []), ev.line].slice(-500));
  });

  // abre o log automaticamente enquanto o ambiente é preparado
  useEffect(() => {
    if (env.status === "provisioning" && logs === null) envApi.logs(env.id).then(setLogs);
  }, [env.status, env.id, logs]);

  const [error, setError] = useState("");
  const [access, setAccess] = useState(false);
  const remove = async () => {
    const { ok } = await confirmDialog({
      title: `Excluir o ambiente "${env.name}"?`,
      message: (
        <>
          <p>
            {env.kind === "vbox" ? (
              <>
                A VM <b>{env.vboxName}</b> continua no VirtualBox: o app só tira a regra de SSH e as pastas compartilhadas que criou nela.
                O <code>/workspace</code> do ambiente ({env.workspacePath}) é apagado.
              </>
            ) : (
              <>
                {env.kind === "vm" ? "A VM e o disco dela serão apagados" : "O container será apagado (com os pacotes instalados nele)"}, assim
                como o <code>/workspace</code> dele ({env.workspacePath}).
              </>
            )}
          </p>
          {noteCount > 0 && (
            <p className="mt-2">
              As {noteCount === 1 ? "1 nota" : `${noteCount} notas`} que rodam nele continuam no cofre e passam a rodar no main.
            </p>
          )}
        </>
      ),
      confirmLabel: "Excluir ambiente",
      danger: true,
    });
    if (!ok) return;
    try {
      await envApi.remove(env.id);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/40">
      <div className="flex items-center gap-3 p-4">
        <div className="flex size-9 items-center justify-center rounded-lg bg-zinc-800 text-zinc-300">
          <EnvIcon kind={env.kind} className="size-4.5" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-medium text-zinc-100">{env.name}</span>
            {env.isDefault && <span className="rounded bg-violet-500/20 px-1.5 text-[10px] font-medium text-violet-200 uppercase">padrão</span>}
            <span className="flex items-center gap-1 text-xs text-zinc-400">
              <StatusDot status={env.status} /> {STATUS_LABEL[env.status] ?? env.status}
            </span>
            {env.keepOn && (
              <span className="rounded bg-zinc-800 px-1.5 text-[10px] text-zinc-400" title="Ligado por aqui: não desliga sozinho">
                fixado
              </span>
            )}
          </div>
          <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-zinc-500">
            <span>
              {kindLabel(env)} · {env.kind === "vbox" ? `${env.vboxName ?? "?"}${env.vboxOs ? ` (${env.vboxOs})` : ""}` : env.image}
            </span>
            {env.kind === "vbox" && env.sshPort ? (
              <span>
                ssh {env.sshUser}@127.0.0.1 -p {env.sshPort}
              </span>
            ) : null}
            {env.kind === "vm" && (
              <span>
                {env.cpus} vCPU · {env.memoryMb} MB · {env.diskGb} GB
              </span>
            )}
            {env.network && (
              <span>
                rede <b className="font-medium text-zinc-400">{env.network}</b>
                {env.ip && ` · ${env.ip}`}
                {env.subnet && ` (${env.subnet})`}
              </span>
            )}
            {env.netAdmin && <span>NET_ADMIN</span>}
            {env.kind === "vm" && env.desktop && <span>XFCE</span>}
            {env.kind === "vm" && env.sshPort ? <span>ssh lab@127.0.0.1 -p {env.sshPort}</span> : null}
            <button className="hover:text-violet-300" onClick={() => navigate("/")}>
              {noteCount} {noteCount === 1 ? "nota" : "notas"}
            </button>
          </div>
          <div className="mt-0.5 flex items-center gap-1 text-xs text-zinc-600" title="Diretório do seu computador montado em /workspace">
            <HardDrive className="size-3" /> /workspace ← {env.workspacePath}
          </div>
          {env.notice && <div className="mt-1 text-xs text-amber-300">{env.notice}</div>}
          {(env.error || error) && <div className="mt-1 text-xs text-red-400">{env.error || error}</div>}
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1">
          {env.status === "running" || env.status === "booting" ? (
            <Button size="sm" variant="ghost" onClick={() => envApi.stop(env.id)} disabled={busy && env.status !== "booting"}>
              <Power className="size-3.5" /> Desligar
            </Button>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => envApi.start(env.id)} disabled={busy}>
              <Play className="size-3.5" /> Ligar
            </Button>
          )}
          {env.kind === "vm" && (
            <Button size="sm" variant="ghost" onClick={() => navigate(`/screen/${env.id}`)} disabled={env.status === "deleting"} title="Ver a tela da VM (apps gráficos, ex.: Wireshark)">
              <Monitor className="size-3.5" /> Tela
            </Button>
          )}
          {env.kind === "vbox" && (
            <>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => envApi.showScreen(env.id).catch((e) => setError(errorMessage(e)))}
                disabled={env.status === "deleting"}
                title="Abre a tela da VM na janela do VirtualBox (fechar a janela não desliga a VM)"
              >
                <Monitor className="size-3.5" /> Tela
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setAccess(true)} title="Instalar de novo a chave do app na VM (com a senha)">
                <KeyRound className="size-3.5" /> Acesso
              </Button>
            </>
          )}
          {env.kind === "vm" && !env.desktop && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => envApi.installDesktop(env.id).catch((e) => setError(errorMessage(e)))}
              disabled={env.status !== "running"}
              title={env.status === "running" ? "Instala XFCE com login automático (alguns minutos, ~400 MB)" : "Ligue a VM primeiro"}
            >
              <MonitorDown className="size-3.5" /> Interface gráfica
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => openTerminal(env.id, "/workspace/notes")} disabled={env.status === "deleting"}>
            <SquareTerminal className="size-3.5" /> Terminal
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={async () => setLogs(logs === null ? await envApi.logs(env.id) : null)}
            title="Log de criação/inicialização"
          >
            <ChevronRight className={`size-3.5 transition-transform ${logs !== null ? "rotate-90" : ""}`} /> Log
          </Button>
          {!env.isDefault && (
            <Button size="sm" variant="ghost" onClick={remove} disabled={env.status === "deleting"} title="Excluir ambiente">
              <Trash2 className="size-3.5" />
            </Button>
          )}
        </div>
      </div>
      {access && <AccessDialog env={env} onClose={() => setAccess(false)} />}
      {logs !== null && (
        <div className="border-t border-zinc-800 px-4 pb-4">
          {logs.length ? <LogView lines={logs} /> : <p className="pt-3 text-xs text-zinc-500">Sem log nesta sessão do app.</p>}
          {env.kind === "vm" && (
            <button
              className="mt-2 text-xs text-zinc-500 hover:text-zinc-300"
              onClick={async () => setConsole(console_ === null ? await envApi.console(env.id) : null)}
            >
              {console_ === null ? "Ver console serial da VM" : "Esconder console"}
            </button>
          )}
          {console_ !== null && <LogView lines={console_.split("\n")} />}
          {env.dir && <p className="mt-2 text-xs text-zinc-600">Arquivos da VM: {env.dir}</p>}
        </div>
      )}
    </div>
  );
}

const DEFAULT_REQ: CreateEnvRequest = {
  name: "",
  kind: "container",
  image: "notes-lab/polyglot:latest",
  network: "",
  ip: "",
  cpus: 0,
  memoryMb: 0,
  diskGb: 0,
  netAdmin: false,
  desktop: false,
  vboxUuid: "",
  sshUser: "",
  sshPassword: "",
  sudoNoPass: true,
};

/** Instala de novo a chave do app numa VM do VirtualBox (com a senha). */
function AccessDialog({ env, onClose }: { env: Environment; onClose: () => void }) {
  const [user, setUser] = useState(env.sshUser);
  const [password, setPassword] = useState("");
  const [sudo, setSudo] = useState(true);
  const [error, setError] = useState("");
  return (
    <Modal title={`Acesso SSH a ${env.vboxName ?? env.name}`} onClose={onClose}>
      <div className="flex flex-col gap-3 p-4 text-sm">
        <p className="text-zinc-400">
          O app entra na VM por SSH com a própria chave. Informe a senha do usuário para instalar a chave de novo (ela não é guardada).
        </p>
        <Field label="Usuário da VM">
          <input className={inputClass} value={user} onChange={(e) => setUser(e.target.value)} />
        </Field>
        <Field label="Senha">
          <input className={inputClass} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
        </Field>
        <label className="flex items-center gap-2 text-zinc-300">
          <input type="checkbox" checked={sudo} onChange={(e) => setSudo(e.target.checked)} className="accent-violet-500" />
          Liberar sudo sem senha para esse usuário (para montar o cofre e instalar pacotes pelas notas)
        </label>
        {error && <p className="text-red-400">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            variant="primary"
            disabled={!user.trim() || !password}
            onClick={() =>
              envApi
                .setupVBoxAccess(env.id, user, password, sudo)
                .then(onClose)
                .catch((e) => setError(errorMessage(e)))
            }
          >
            Configurar
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function CreateForm({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const { system, envs } = useData();
  const [req, setReq] = useState<CreateEnvRequest>(DEFAULT_REQ);
  const [presets, setPresets] = useState<ImagePreset[]>([]);
  const [vms, setVms] = useState<VBoxVM[] | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    envApi.containerImages().then(setPresets);
  }, []);
  useEffect(() => {
    if (req.kind !== "vbox" || vms) return;
    envApi.vboxVMs().then(setVms, (e) => setError(errorMessage(e)));
  }, [req.kind, vms]);

  const set = <K extends keyof CreateEnvRequest>(k: K, v: CreateEnvRequest[K]) => setReq((r) => ({ ...r, [k]: v }));
  const usedBy = (uuid: string) => envs.find((e) => e.kind === "vbox" && e.image === uuid)?.name;
  const vm = vms?.find((v) => v.uuid === req.vboxUuid);

  // redes já usadas, para sugerir
  const networks = [...new Set(envs.filter((e) => e.kind === "container" && e.network).map((e) => e.network))];

  const submit = async () => {
    setSaving(true);
    setError("");
    try {
      await envApi.create(req);
      onCreated();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const tab = (kind: CreateEnvRequest["kind"], label: string, disabled: boolean) => (
    <button
      onClick={() => set("kind", kind)}
      disabled={disabled}
      className={`flex items-center gap-2 rounded-md px-3 py-1.5 text-sm disabled:opacity-40 ${req.kind === kind ? "bg-zinc-800 text-white" : "text-zinc-400 hover:text-zinc-200"}`}
    >
      <EnvIcon kind={kind} /> {label}
    </button>
  );

  const canSubmit =
    !!req.name.trim() && (req.kind === "container" || (!!req.vboxUuid && !!req.sshUser.trim() && !usedBy(req.vboxUuid) && !vm?.windows));

  return (
    <div className="mt-6 rounded-xl border border-violet-500/30 bg-zinc-900/60 p-5">
      <div className="flex items-center gap-1">
        {tab("container", "Container", !system?.docker)}
        {tab("vbox", "VM do VirtualBox", !system?.vbox)}
      </div>

      {req.kind === "container" ? (
        <div className="mt-4 grid grid-cols-2 gap-4">
          <Field label="Nome">
            <input autoFocus className={inputClass} value={req.name} onChange={(e) => set("name", e.target.value)} placeholder="ex.: python-estudos" />
          </Field>
          <Field label="Imagem" hint={presets.find((p) => p.image === req.image)?.description ?? "Qualquer imagem do Docker Hub ou local"}>
            <input className={inputClass} list="image-presets" value={req.image} onChange={(e) => set("image", e.target.value)} />
            <datalist id="image-presets">
              {presets.map((p) => (
                <option key={p.image} value={p.image}>
                  {p.description}
                </option>
              ))}
            </datalist>
          </Field>
          <Field label="Rede Docker (opcional)" hint="Containers na mesma rede se acessam pelo nome do ambiente.">
            <input className={inputClass} list="networks" value={req.network} onChange={(e) => set("network", e.target.value)} placeholder="ex.: cluster" />
            <datalist id="networks">
              {networks.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
          </Field>
          <label className="flex items-center gap-2 self-end pb-1.5 text-sm text-zinc-300">
            <input type="checkbox" checked={req.netAdmin} onChange={(e) => set("netAdmin", e.target.checked)} className="accent-violet-500" />
            Permitir configurar rede (CAP_NET_ADMIN e NET_RAW: iptables, tc, tcpdump)
          </label>
        </div>
      ) : (
        <div className="mt-4 grid grid-cols-2 gap-4">
          <Field label="VM do VirtualBox" hint="O app usa as VMs que já existem no VirtualBox; ele não cria nem apaga VMs.">
            <select
              className={inputClass}
              value={req.vboxUuid}
              onChange={(e) => {
                const v = vms?.find((x) => x.uuid === e.target.value);
                setReq((r) => ({ ...r, vboxUuid: e.target.value, name: r.name || (v?.name ?? "") }));
              }}
            >
              <option value="">{vms ? "Escolha…" : "Carregando…"}</option>
              {vms?.map((v) => (
                <option key={v.uuid} value={v.uuid} disabled={!!usedBy(v.uuid)}>
                  {v.name} · {v.os} · {v.state}
                  {usedBy(v.uuid) ? ` (já é o ambiente ${usedBy(v.uuid)})` : ""}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Nome do ambiente" hint="É o que vai no env: das notas.">
            <input className={inputClass} value={req.name} onChange={(e) => set("name", e.target.value)} placeholder="ex.: ubuntu" />
          </Field>
          <Field label="Usuário da VM" hint="O app entra por SSH com esse usuário.">
            <input className={inputClass} value={req.sshUser} onChange={(e) => set("sshUser", e.target.value)} placeholder="ex.: rafael" />
          </Field>
          <Field label="Senha" hint="Só para instalar a chave do app na VM (não é guardada). Vazio: a chave já está lá.">
            <input className={inputClass} type="password" value={req.sshPassword} onChange={(e) => set("sshPassword", e.target.value)} />
          </Field>
          <label className="col-span-2 flex items-center gap-2 text-sm text-zinc-300">
            <input type="checkbox" checked={req.sudoNoPass} onChange={(e) => set("sudoNoPass", e.target.checked)} className="accent-violet-500" />
            Liberar sudo sem senha para esse usuário (o app precisa para montar o cofre e instalar pacotes pelas notas)
          </label>
          <div className="col-span-2 rounded-md bg-zinc-950/60 p-3 text-xs leading-relaxed text-zinc-400">
            O app liga a VM sem janela (a tela abre pelo botão <b>Tela</b>, na janela do VirtualBox), encaminha uma porta do seu computador
            para o SSH dela (regra <code>notes-lab-ssh</code> na placa NAT) e compartilha o cofre e o workspace como pastas do VirtualBox,
            montadas em <code>/workspace/notes</code> e <code>/workspace</code>. A VM precisa do servidor SSH (<code>openssh-server</code>) e do
            módulo <code>vboxsf</code> (já vem no kernel Linux recente; se não, instale os Guest Additions).
            {vm && !vm.nat && <span className="mt-1 block text-amber-300">A primeira placa de rede desta VM não é NAT: o app vai usar o IP informado pelos Guest Additions.</span>}
            {vm?.windows && <span className="mt-1 block text-amber-300">VMs Windows ainda não são suportadas para rodar notas.</span>}
          </div>
        </div>
      )}

      {req.kind === "container" && req.image === DEFAULT_REQ.image && system && !system.polyglot && (
        <p className="mt-3 text-xs text-amber-300/80">
          A imagem padrão ainda não existe: ela será construída ao criar o ambiente (alguns minutos, ~3 GB, só na primeira vez).
        </p>
      )}
      {error && <p className="mt-3 text-sm text-red-400">{error}</p>}

      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancelar
        </Button>
        <Button variant="primary" onClick={submit} disabled={saving || !canSubmit}>
          {saving ? "Criando…" : "Criar ambiente"}
        </Button>
      </div>
    </div>
  );
}
