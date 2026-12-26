import { ChevronRight, Hammer, KeyRound, Monitor, MonitorDown, MoreHorizontal, Plus, ScrollText, SquareTerminal, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { confirmDialog } from "../components/dialog";
import ViewHeader from "../components/ViewHeader";
import { Button, ContextMenu, EnvIcon, Field, FormRow, inputClass, kindLabel, Modal, Segmented, StatusDot, STATUS_LABEL, Toggle, type MenuItem } from "../components/ui";
import { envApi, errorMessage } from "../lib/api";
import { useData } from "../lib/data";
import { useEvent } from "../lib/events";
import { useTabs } from "../lib/tabs";
import type { CreateEnvRequest, Environment, ImagePreset, VBoxVM } from "../lib/types";

/** Quantas notas abertas (abas e divisão) e terminais usam cada ambiente agora. */
function useEnvUsage() {
  const { notes, terminals, split } = useData();
  const tabs = useTabs();
  return useMemo(() => {
    const envOf = new Map(notes.map((n) => [n.id, n.envId]));
    const paths = [...tabs.tabs.map((t) => tabs.current(t)), ...(split?.tabs.map((t) => t.history[t.index]) ?? [])];
    const open = new Map<string, Set<string>>();
    for (const p of paths) {
      const m = p?.match(/^\/note\/([^/]+)/);
      const env = m && envOf.get(m[1]);
      if (env) open.set(env, (open.get(env) ?? new Set()).add(m[1]));
    }
    const term = new Map<string, number>();
    for (const t of terminals) term.set(t.envId, (term.get(t.envId) ?? 0) + 1);
    return (id: string) => ({ notes: open.get(id)?.size ?? 0, terminals: term.get(id) ?? 0 });
  }, [notes, terminals, split, tabs]);
}

function usageText(u: { notes: number; terminals: number }) {
  const parts = [];
  if (u.notes) parts.push(u.notes === 1 ? "1 nota aberta" : `${u.notes} notas abertas`);
  if (u.terminals) parts.push(u.terminals === 1 ? "1 terminal" : `${u.terminals} terminais`);
  return parts.join(" e ");
}

export default function EnvironmentsPage() {
  const { envs, system, notes, refreshEnvs, refreshSystem } = useData();
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState<string | null>(params.get("novo"));
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [building, setBuilding] = useState(false);
  const [buildLog, setBuildLog] = useState<string[]>([]);
  const [showBuildLog, setShowBuildLog] = useState(false);
  const usage = useEnvUsage();

  useEvent<{ envId: string; line: string }>("env:log", (ev) => {
    if (ev.envId !== "polyglot") return;
    setBuildLog((l) => [...l.slice(-400), ev.line]);
    if (ev.line.startsWith("Imagem ") || ev.line.startsWith("Erro:")) {
      setBuilding(false);
      refreshSystem();
    }
  });
  const build = () => {
    setBuildLog([]);
    setBuilding(true);
    setShowBuildLog(true);
    envApi.buildPolyglot();
  };

  const on = envs.filter((e) => e.status === "running").length;
  const starting = envs.filter((e) => ["starting", "booting", "provisioning"].includes(e.status)).length;

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <ViewHeader
        title="Ambientes"
        right={
          <button className="ob-icon" title="Mais opções" aria-label="Mais opções" onClick={(e) => setMenu({ x: e.clientX - 230, y: e.clientY + 12 })}>
            <MoreHorizontal className="size-4" />
          </button>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1064px] px-8 pt-6 pb-16">
          <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
            <div className="min-w-[260px] flex-1">
              <h1 className="text-[26px] leading-8 font-bold tracking-[-0.015em] text-text">Ambientes</h1>
              <p className="mt-2 max-w-[640px] text-[14px] leading-[21px] text-muted">
                Onde o código das notas roda. Cada um liga quando você abre uma nota dele e desliga quando ninguém mais usa. Se você ligar
                por aqui, ele fica fixado até você desligar.
              </p>
            </div>
            <Button variant="primary" onClick={() => setCreating("")}>
              <Plus className="size-4" /> Novo ambiente
            </Button>
          </div>

          <div role="table" aria-label="Ambientes" className="@container mt-8">
            <div role="row" className="grid grid-cols-[minmax(130px,1.15fr)_minmax(110px,1.2fr)_minmax(80px,1fr)_44px_212px] items-center gap-x-3 @max-[720px]:grid-cols-[minmax(120px,1.15fr)_minmax(100px,1.2fr)_minmax(70px,1fr)_40px_136px] h-8 border-b border-line text-[12px] text-faint">
              <span role="columnheader">Nome</span>
              <span role="columnheader">Origem</span>
              <span role="columnheader">Rede</span>
              <span role="columnheader">Notas</span>
              <span />
            </div>
            {envs.map((e) => (
              <EnvRow key={e.id} env={e} noteCount={notes.filter((n) => n.envId === e.id).length} usage={usage(e.id)} />
            ))}
          </div>

          {system && (
            <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-muted">
              <span className="flex items-center gap-2" title={system.dockerError}>
                <StatusDot status={system.docker ? "running" : "error"} label={system.docker ? "Docker funcionando" : "Docker indisponível"} /> Docker
                {!system.docker && <span className="text-red">indisponível</span>}
              </span>
              <span className="flex items-center gap-2" title={system.vboxError}>
                <StatusDot status={system.vbox ? "running" : "stopped"} label={system.vbox ? "VirtualBox encontrado" : "VirtualBox não encontrado"} /> VirtualBox
                {!system.vbox && <span className="text-faint">não encontrado</span>}
              </span>
              {system.docker && (
                <>
                  <span>{building ? "Construindo a imagem padrão…" : system.polyglot ? "Imagem padrão pronta" : "Imagem padrão não construída"}</span>
                  <button className="text-link hover:underline disabled:opacity-50" disabled={building} onClick={build}>
                    {system.polyglot ? "Reconstruir imagem" : "Construir imagem"}
                  </button>
                  {buildLog.length > 0 && (
                    <button className="flex items-center gap-1 text-muted hover:text-text" onClick={() => setShowBuildLog((v) => !v)}>
                      <ScrollText className="size-3.5" /> {showBuildLog ? "Esconder log" : "Ver log"}
                    </button>
                  )}
                </>
              )}
            </div>
          )}
          {showBuildLog && buildLog.length > 0 && <LogView lines={buildLog} />}
        </div>
      </div>
      {(on > 0 || starting > 0) && (
        <div className="absolute right-0 bottom-0 flex h-[27px] items-center gap-4 rounded-tl-lg border-t border-l border-line bg-chrome px-3.5 text-[12px] text-muted">
          {on > 0 && <span>{on === 1 ? "1 ligado" : `${on} ligados`}</span>}
          {starting > 0 && <span>{starting === 1 ? "1 ligando" : `${starting} ligando`}</span>}
        </div>
      )}
      {creating !== null && (
        <CreateForm
          initialName={creating}
          onClose={() => {
            setCreating(null);
            if (params.has("novo")) setParams({}, { replace: true });
          }}
          onCreated={() => {
            setCreating(null);
            if (params.has("novo")) setParams({}, { replace: true });
            refreshEnvs();
          }}
        />
      )}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { label: "Novo ambiente", icon: <Plus className="size-3.5" />, onClick: () => setCreating("") },
            {
              label: system?.polyglot ? "Reconstruir a imagem padrão" : "Construir a imagem padrão",
              icon: <Hammer className="size-3.5" />,
              disabled: !system?.docker || building,
              onClick: build,
            },
          ]}
        />
      )}
    </div>
  );
}

function LogView({ lines }: { lines: string[] }) {
  const ref = useRef<HTMLPreElement>(null);
  useEffect(() => {
    ref.current?.scrollTo(0, ref.current.scrollHeight);
  }, [lines]);
  return (
    <pre ref={ref} className="mt-3 max-h-64 overflow-y-auto rounded-lg bg-alt px-3 py-2.5 font-mono text-[12.5px] leading-5 whitespace-pre-wrap text-muted">
      {lines.join("\n")}
    </pre>
  );
}

function EnvRow({ env, noteCount, usage }: { env: Environment; noteCount: number; usage: { notes: number; terminals: number } }) {
  const { openTerminal, setSearchQuery } = useData();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [logs, setLogs] = useState<string[] | null>(null);
  const [console_, setConsole] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [error, setError] = useState("");
  const [access, setAccess] = useState(false);
  const busy = !["running", "stopped", "error"].includes(env.status);

  useEvent<{ envId: string; line: string }>("env:log", (ev) => {
    if (ev.envId === env.id) setLogs((l) => [...(l ?? []), ev.line].slice(-500));
  });
  // abre o log automaticamente enquanto o ambiente é preparado
  useEffect(() => {
    if (env.status === "provisioning" && logs === null) {
      setOpen(true);
      envApi.logs(env.id).then(setLogs);
    }
  }, [env.status, env.id, logs]);
  useEffect(() => {
    if (open && logs === null) envApi.logs(env.id).then(setLogs, () => setLogs([]));
  }, [open, logs, env.id]);

  const remove = async () => {
    const { ok } = await confirmDialog({
      title: `Excluir o ambiente ${env.name}?`,
      message: (
        <>
          <p>
            {env.kind === "vbox" ? (
              <>
                A VM {env.vboxName} continua no VirtualBox: o app só tira a regra de SSH e as pastas compartilhadas que criou nela. A pasta /workspace
                do ambiente é apagada.
              </>
            ) : env.kind === "vm" ? (
              <>A VM, o disco dela e a pasta /workspace serão apagados.</>
            ) : (
              <>O container, os pacotes instalados e a pasta /workspace dele serão apagados.</>
            )}{" "}
            Não dá para desfazer.
          </p>
          {noteCount > 0 && <p>{noteCount === 1 ? "A nota continua no cofre e passa a rodar em main." : `As ${noteCount} notas continuam no cofre e passam a rodar em main.`}</p>}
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

  const stop = async () => {
    const u = usageText(usage);
    if (u) {
      const { ok } = await confirmDialog({
        title: `Desligar ${env.name}?`,
        message: `${u} ${usage.notes + usage.terminals === 1 ? "usa" : "usam"} este ambiente. Ele só volta a ligar quando você rodar um bloco ou clicar em Ligar.`,
        confirmLabel: "Desligar",
      });
      if (!ok) return;
    }
    envApi.stop(env.id);
  };

  const state = [
    env.status === "running" ? "ligado" : env.status === "error" ? (env.error ? "com erro" : "erro") : STATUS_LABEL[env.status],
    env.isDefault ? "padrão" : "",
    env.keepOn && env.status === "running" ? "fixado por você" : "",
    env.heldOff && env.status === "stopped" ? "desligado por você" : "",
  ]
    .filter(Boolean)
    .join(", ");
  const origin = env.kind === "vbox" ? `${env.vboxName ?? "?"}${env.vboxOs ? `, ${env.vboxOs}` : ""}` : env.kind === "vm" ? `${env.cpus} vCPU, ${env.memoryMb} MB` : env.image;
  const net =
    env.kind === "container"
      ? { name: env.network || "bridge", addr: env.ip || "" }
      : { name: "SSH", addr: env.sshPort ? `${env.sshUser || "lab"}@127.0.0.1:${env.sshPort}` : "" };

  const items: MenuItem[] = [
    { label: open ? "Esconder detalhes e log" : "Detalhes e log", icon: <ChevronRight className="size-3.5" />, onClick: () => setOpen((o) => !o) },
    { label: "Terminal", icon: <SquareTerminal className="size-3.5" />, disabled: env.status === "deleting", onClick: () => openTerminal(env.id, "/workspace/notes") },
    ...(env.kind === "vm"
      ? ([
          { label: "Tela da VM", icon: <Monitor className="size-3.5" />, onClick: () => navigate(`/screen/${env.id}`) },
          ...(!env.desktop
            ? [
                {
                  label: "Instalar interface gráfica",
                  icon: <MonitorDown className="size-3.5" />,
                  disabled: env.status !== "running",
                  onClick: () => envApi.installDesktop(env.id).catch((e) => setError(errorMessage(e))),
                },
              ]
            : []),
          { label: "Console serial", icon: <ScrollText className="size-3.5" />, onClick: async () => (setOpen(true), setConsole(await envApi.console(env.id))) },
        ] as MenuItem[])
      : []),
    ...(env.kind === "vbox" ? ([{ label: "Acesso SSH (instalar a chave)…", icon: <KeyRound className="size-3.5" />, onClick: () => setAccess(true) }] as MenuItem[]) : []),
    ...(!env.isDefault ? (["sep", { label: "Excluir ambiente", icon: <Trash2 className="size-3.5" />, danger: true, disabled: env.status === "deleting", onClick: remove }] as MenuItem[]) : []),
  ];

  return (
    <div role="row" className="border-b border-line">
      <div className="grid grid-cols-[minmax(130px,1.15fr)_minmax(110px,1.2fr)_minmax(80px,1fr)_44px_212px] items-center gap-x-3 @max-[720px]:grid-cols-[minmax(120px,1.15fr)_minmax(100px,1.2fr)_minmax(70px,1fr)_40px_136px] min-h-[66px] py-3" onDoubleClick={() => setOpen((o) => !o)}>
        <div role="cell" className="flex min-w-0 items-start gap-3">
          <EnvIcon kind={env.kind} className="mt-0.5 size-[18px] text-muted" />
          <div className="min-w-0">
            <button className="block truncate text-left text-[15px] leading-5 font-medium text-text hover:underline" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
              {env.name}
            </button>
            <div className={`mt-0.5 flex items-center gap-1.5 text-[12px] leading-[18px] ${env.status === "error" ? "text-red" : "text-muted"}`}>
              <StatusDot status={env.status} /> <span className="truncate">{state}</span>
            </div>
          </div>
        </div>
        <div role="cell" className="min-w-0">
          <div className="text-[13px] leading-[18px] text-text">{env.kind === "container" ? "Container" : kindLabel(env) === "VirtualBox" ? "VM do VirtualBox" : "VM"}</div>
          <div className="truncate font-mono text-[12px] leading-[18px] text-faint" title={origin}>
            {origin}
          </div>
        </div>
        <div role="cell" className="min-w-0">
          {net.addr || env.kind === "container" ? (
            <>
              <div className="text-[13px] leading-[18px] text-text">{net.name}</div>
              {net.addr && <div className="truncate font-mono text-[12px] leading-[18px] text-faint">{net.addr}</div>}
            </>
          ) : (
            <span className="text-[13px] text-faint">sem rede</span>
          )}
        </div>
        <div role="cell">
          {noteCount > 0 ? (
            <button className="text-[13px] text-link hover:underline" title="Ver as notas deste ambiente" onClick={() => (setSearchQuery(""), navigate("/"))}>
              {noteCount}
            </button>
          ) : (
            <span className="text-[13px] text-faint">0</span>
          )}
        </div>
        <div role="cell" className="flex items-center justify-end gap-1.5">
          {env.kind === "vbox" ? (
            <Button className="@max-[720px]:hidden" onClick={() => envApi.showScreen(env.id).catch((e) => setError(errorMessage(e)))} disabled={env.status === "deleting"} title="Abre a tela na janela do VirtualBox">
              Tela
            </Button>
          ) : env.kind === "vm" ? (
            <Button className="@max-[720px]:hidden" onClick={() => navigate(`/screen/${env.id}`)} disabled={env.status === "deleting"}>
              Tela
            </Button>
          ) : (
            env.status === "running" && (
              <Button className="@max-[720px]:hidden" onClick={() => openTerminal(env.id, "/workspace/notes")}>
                Terminal
              </Button>
            )
          )}
          {env.status === "error" ? (
            <Button onClick={() => envApi.start(env.id)}>Tentar de novo</Button>
          ) : env.status === "running" || env.status === "booting" || env.status === "starting" ? (
            <Button onClick={stop} disabled={busy && env.status !== "booting" && env.status !== "starting"}>
              Desligar
            </Button>
          ) : (
            <Button onClick={() => envApi.start(env.id)} disabled={busy}>
              Ligar
            </Button>
          )}
          <button className="ob-icon" title="Mais opções" aria-label={`Mais opções de ${env.name}`} onClick={(e) => setMenu({ x: e.clientX - 230, y: e.clientY + 12 })}>
            <MoreHorizontal className="size-4" />
          </button>
        </div>
      </div>
      {(env.error || error) && <p className="-mt-1 pb-3 pl-[30px] text-[13px] leading-[19px] text-red">{env.error || error}</p>}
      {env.notice && <p className="-mt-1 pb-3 pl-[30px] text-[13px] leading-[19px] text-orange">{env.notice}</p>}
      {open && (
        <div className="pb-4 pl-[30px]">
          <dl className="grid grid-cols-[90px_1fr] gap-x-0 gap-y-2 text-[13px] leading-[18px]">
            <dt className="text-muted">Pasta</dt>
            <dd className="truncate font-mono text-[12.5px] text-text" title="Pasta do seu computador montada em /workspace">
              {env.workspacePath}
            </dd>
            {env.netAdmin && (
              <>
                <dt className="text-muted">Permissões</dt>
                <dd className="text-text">Pode configurar a rede (NET_ADMIN)</dd>
              </>
            )}
            {env.subnet && (
              <>
                <dt className="text-muted">Sub-rede</dt>
                <dd className="font-mono text-[12.5px] text-text">{env.subnet}</dd>
              </>
            )}
            <dt className="text-muted">Em uso por</dt>
            <dd className="text-text">{usageText(usage) || "ninguém agora"}</dd>
            {env.dir && (
              <>
                <dt className="text-muted">Arquivos</dt>
                <dd className="truncate font-mono text-[12.5px] text-text">{env.dir}</dd>
              </>
            )}
          </dl>
          {logs && logs.length > 0 ? <LogView lines={logs} /> : <p className="mt-3 text-[12px] text-muted">Sem log nesta sessão do app.</p>}
          {console_ !== null && <LogView lines={console_.split("\n")} />}
        </div>
      )}
      {access && <AccessDialog env={env} onClose={() => setAccess(false)} />}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={items} onClose={() => setMenu(null)} />}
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
      <div className="flex flex-col gap-3 px-6 pt-2 pb-5 text-[13px]">
        <p className="text-[14px] leading-[21px] text-muted">
          O app entra na VM por SSH com a própria chave. Informe a senha do usuário para instalar a chave de novo (ela não é guardada).
        </p>
        <Field label="Usuário da VM">
          <input className={inputClass} value={user} onChange={(e) => setUser(e.target.value)} />
        </Field>
        <Field label="Senha">
          <input className={inputClass} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
        </Field>
        <div className="flex items-center gap-6 pt-1">
          <div className="flex-1">
            <div className="text-[13px] text-text">Liberar sudo sem senha</div>
            <div className="text-[12px] text-muted">Para montar o cofre e instalar pacotes pelas notas.</div>
          </div>
          <Toggle checked={sudo} onChange={setSudo} label="Liberar sudo sem senha" />
        </div>
        {error && <p className="text-red">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <Button onClick={onClose}>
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

function CreateForm({ initialName, onClose, onCreated }: { initialName: string; onClose: () => void; onCreated: () => void }) {
  const { system, envs } = useData();
  const [req, setReq] = useState<CreateEnvRequest>({ ...DEFAULT_REQ, name: initialName, kind: system && !system.docker && system.vbox ? "vbox" : "container" });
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
  const nameTaken = envs.some((e) => e.name.toLowerCase() === req.name.trim().toLowerCase());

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

  const canSubmit =
    !!req.name.trim() && !nameTaken && (req.kind === "container" || (!!req.vboxUuid && !!req.sshUser.trim() && !usedBy(req.vboxUuid) && !vm?.windows));
  const wide = `${inputClass} w-full`;

  return (
    <Modal
      title="Novo ambiente"
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={submit} disabled={saving || !canSubmit}>
            {saving ? "Criando…" : "Criar ambiente"}
          </Button>
        </>
      }
    >
      <div className="px-6 pt-3">
        <Segmented
          value={req.kind}
          onChange={(k) => set("kind", k)}
          options={[
            { value: "container", label: "Container", icon: <EnvIcon kind="container" />, disabled: !system?.docker, title: system?.docker ? undefined : "Docker não está disponível" },
            { value: "vbox", label: "VM do VirtualBox", icon: <EnvIcon kind="vbox" />, disabled: !system?.vbox, title: system?.vbox ? undefined : "VirtualBox não encontrado" },
          ]}
        />
        <div className="mt-3.5">
          {req.kind === "container" ? (
            <>
              <FormRow label="Nome" hint={nameTaken ? <span className="text-red">Já existe um ambiente chamado {req.name.trim()}. Escolha outro nome.</span> : "É o que você escreve em env: nas notas."}>
                <input autoFocus aria-invalid={nameTaken} className={wide} value={req.name} onChange={(e) => set("name", e.target.value)} placeholder="python-estudos" />
              </FormRow>
              <FormRow label="Imagem" hint={presets.find((p) => p.image === req.image)?.description ?? "A padrão tem todas as linguagens do app. Aceita qualquer imagem do Docker Hub."}>
                <input className={`${wide} font-mono`} list="image-presets" value={req.image} onChange={(e) => set("image", e.target.value)} />
                <datalist id="image-presets">
                  {presets.map((p) => (
                    <option key={p.image} value={p.image}>
                      {p.description}
                    </option>
                  ))}
                </datalist>
              </FormRow>
              <FormRow label="Rede Docker" hint="Opcional. Containers na mesma rede se acessam pelo nome.">
                <input className={wide} list="networks" value={req.network} onChange={(e) => set("network", e.target.value)} placeholder="cluster" />
                <datalist id="networks">
                  {networks.map((n) => (
                    <option key={n} value={n} />
                  ))}
                </datalist>
              </FormRow>
              <FormRow label="Pode configurar a rede" hint="Para usar iptables, tc e tcpdump.">
                <Toggle checked={req.netAdmin} onChange={(v) => set("netAdmin", v)} label="Pode configurar a rede" />
              </FormRow>
              {req.image === DEFAULT_REQ.image && system && !system.polyglot && (
                <p className="pb-2 text-[12px] leading-[17px] text-orange">
                  A imagem padrão ainda não existe: ela será construída ao criar o ambiente (alguns minutos, cerca de 3 GB, só na primeira vez).
                </p>
              )}
            </>
          ) : (
            <>
              <FormRow label="VM" hint="O app usa as VMs que você já tem. Ele não cria nem apaga VMs.">
                <select
                  className={wide}
                  value={req.vboxUuid}
                  onChange={(e) => {
                    const v = vms?.find((x) => x.uuid === e.target.value);
                    setReq((r) => ({ ...r, vboxUuid: e.target.value, name: r.name || (v?.name ?? "") }));
                  }}
                  aria-label="VM do VirtualBox"
                >
                  <option value="">{vms ? "Escolha…" : "Carregando…"}</option>
                  {vms?.map((v) => (
                    <option key={v.uuid} value={v.uuid} disabled={!!usedBy(v.uuid)}>
                      {v.name} · {v.os}
                      {usedBy(v.uuid) ? ` (já é o ambiente ${usedBy(v.uuid)})` : ""}
                    </option>
                  ))}
                </select>
              </FormRow>
              <FormRow label="Nome" hint={nameTaken ? <span className="text-red">Já existe um ambiente chamado {req.name.trim()}. Escolha outro nome.</span> : "É o que você escreve em env: nas notas."}>
                <input aria-invalid={nameTaken} className={wide} value={req.name} onChange={(e) => set("name", e.target.value)} placeholder="ubuntu" />
              </FormRow>
              <FormRow label="Usuário da VM">
                <input className={wide} value={req.sshUser} onChange={(e) => set("sshUser", e.target.value)} placeholder="lab" />
              </FormRow>
              <FormRow label="Senha" hint="Usada uma vez para instalar a chave do app. Não fica guardada. Vazio: a chave já está lá.">
                <input className={wide} type="password" value={req.sshPassword} onChange={(e) => set("sshPassword", e.target.value)} />
              </FormRow>
              <FormRow label="Liberar sudo sem senha" hint="Para montar o cofre e instalar pacotes pelas notas.">
                <Toggle checked={req.sudoNoPass} onChange={(v) => set("sudoNoPass", v)} label="Liberar sudo sem senha" />
              </FormRow>
              <p className="border-t border-line pt-3 pb-1 text-[12px] leading-[17px] text-muted">
                A VM precisa do servidor SSH (openssh-server) e do módulo vboxsf. O app liga a VM sem janela, encaminha uma porta para o SSH dela e
                compartilha o cofre em /workspace/notes.
                {vm && !vm.nat && <span className="mt-1 block text-orange">A primeira placa de rede desta VM não é NAT: o app vai usar o IP informado pelos Guest Additions.</span>}
                {vm?.windows && <span className="mt-1 block text-orange">VMs Windows ainda não são suportadas para rodar notas.</span>}
              </p>
            </>
          )}
          {error && <p className="pt-2 text-[13px] text-red">{error}</p>}
        </div>
      </div>
    </Modal>
  );
}
