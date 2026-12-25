import { CloudOff, ExternalLink, FolderGit2, GitBranch, GitFork, Loader2, RefreshCw, TriangleAlert, Unplug } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useData } from "../lib/data";
import { useSplitActions } from "./SplitView";
import { BrowserOpenURL } from "../../wailsjs/runtime/runtime";
import { errorMessage } from "../lib/api";
import { formatSize, syncApi, timeAgo, useSync } from "../lib/sync";
import { Button, FormRow, inputClass, Modal, Notice, Segmented, Toggle } from "./ui";

/** Janela "Sincronização com o GitHub": ligar o cofre a um repositório, opções e estado. */
export default function SyncDialog() {
  const { status, open, setOpen, refresh } = useSync();
  const { notes } = useData();
  const navigate = useNavigate();
  const split = useSplitActions();
  const [tab, setTab] = useState<"create" | "url">("create");
  const [name, setName] = useState("notas");
  const [priv, setPriv] = useState(true);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [auto, setAuto] = useState(true);
  const [interval, setIntervalMin] = useState(5);
  const [maxMB, setMaxMB] = useState(25);

  useEffect(() => {
    if (!open) return;
    refresh();
    setError("");
  }, [open, refresh]);
  useEffect(() => {
    if (!status) return;
    setAuto(status.config.auto);
    setIntervalMin(status.config.intervalMin);
    setMaxMB(status.config.maxFileMB);
    if (!status.ghUser) setTab("url");
  }, [status?.config.auto, status?.config.intervalMin, status?.config.maxFileMB, status?.ghUser]); // eslint-disable-line react-hooks/exhaustive-deps

  // opções salvam sozinhas (números com uma pequena espera)
  const saveTimer = useRef(0);
  const saveOptions = (a: boolean, i: number, m: number) => {
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      if (!status || i < 1 || m < 1 || m > 95) return;
      if (a === status.config.auto && i === status.config.intervalMin && m === status.config.maxFileMB) return;
      syncApi.setOptions(a, i, m).then(refresh, (e) => setError(errorMessage(e)));
    }, 600);
  };

  if (!open) return null;
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const connected = !!status?.config.remote;
  const largeTotal = (status?.large ?? []).reduce((s, f) => s + f.size, 0);
  const noteByPath = (p: string) => notes.find((n) => n.path === p);
  const openBoth = (copy: string) => {
    const original = copy.replace(/ \(conflito do GitHub [^)]*\)(\.[^.]+)$/, "$1");
    const a = noteByPath(original);
    const b = noteByPath(copy);
    setOpen(false);
    if (a) navigate(`/note/${a.id}`);
    if (b) setTimeout(() => split.open({ kind: "note", id: b.id }, "right"), 50);
  };
  const title = (p: string) => p.split("/").pop()!.replace(/ \(conflito do GitHub [^)]*\)/, "").replace(/\.md$/, "");
  const numInput = "h-[30px] w-16 rounded-[5px] border border-line-strong bg-raise px-2 text-[13px] text-text outline-none focus:border-accent";

  return (
    <Modal title="Sincronização com o GitHub" onClose={() => setOpen(false)} size="xl">
      <div className="flex flex-col px-6 pt-1 pb-5 text-[13px] text-text">
        {!status ? (
          <p className="flex items-center gap-2 py-2 text-muted">
            <Loader2 className="size-4 animate-spin" /> Carregando…
          </p>
        ) : !status.gitInstalled ? (
          <Notice tone="red" icon={<TriangleAlert className="size-4" />} title="O git não está instalado neste computador">
            Instale com <code className="font-mono">sudo dnf install git</code> e abra esta janela de novo.
          </Notice>
        ) : !connected ? (
          <div className="flex flex-col gap-3.5">
            <p className="text-[14px] leading-[21px] text-muted">
              O cofre vira um repositório git e cada sincronização grava suas mudanças, busca as do GitHub e envia tudo. Notas e imagens vão para o
              GitHub; arquivos maiores que o limite (livros, vídeos) ficam só neste computador.
            </p>
            <Segmented
              value={tab}
              onChange={setTab}
              options={[
                { value: "create", label: "Criar repositório novo", disabled: !status.ghUser, title: status.ghUser ? undefined : "Precisa do GitHub CLI (gh) logado" },
                { value: "url", label: "Usar um que já existe" },
              ]}
            />
            {tab === "create" ? (
              <div className="flex flex-col">
                <FormRow label="Conta do GitHub" hint="Do GitHub CLI (gh).">
                  <span className="flex items-center gap-1.5 text-[13px] text-text">
                    <GitBranch className="size-3.5 text-muted" /> {status.ghUser}
                  </span>
                </FormRow>
                <FormRow label="Nome do repositório">
                  <input className={`${inputClass} w-full`} value={name} onChange={(e) => setName(e.target.value)} aria-label="Nome do repositório" />
                </FormRow>
                <FormRow label="Privado" hint="Recomendado: só você vê.">
                  <Toggle checked={priv} onChange={setPriv} label="Repositório privado" />
                </FormRow>
                <div className="flex justify-end border-t border-line pt-3.5">
                  <Button variant="primary" disabled={busy || !name.trim()} onClick={() => run(() => syncApi.createRepo(name.trim(), priv))}>
                    {busy ? <Loader2 className="size-3.5 animate-spin" /> : <FolderGit2 className="size-3.5" />} Criar e sincronizar
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col">
                <FormRow label="Endereço do repositório" hint="https ou SSH. Se ele já tiver notas de outro computador, elas são juntadas com as daqui.">
                  <input className={`${inputClass} w-full`} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://github.com/voce/notas.git" aria-label="Endereço do repositório" />
                </FormRow>
                <div className="flex justify-end border-t border-line pt-3.5">
                  <Button variant="primary" disabled={busy || !url.trim()} onClick={() => run(() => syncApi.connect(url.trim()))}>
                    {busy ? <Loader2 className="size-3.5 animate-spin" /> : <FolderGit2 className="size-3.5" />} Ligar e sincronizar
                  </Button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="flex items-center gap-3 pb-4">
              <GitFork className="size-4 shrink-0 text-muted" />
              <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
                <button
                  className="flex max-w-full items-center gap-[5px] truncate text-left text-[15px] leading-5 text-link hover:underline"
                  onClick={() => status.webUrl && BrowserOpenURL(status.webUrl)}
                  title="Abrir no navegador"
                >
                  <span className="truncate">{(status.webUrl || status.config.remote).replace(/^https?:\/\//, "")}</span>
                  {status.webUrl && <ExternalLink className="size-3.5 shrink-0" />}
                </button>
                <p className="text-[13px] leading-[18px] text-muted">
                  {status.running ? (
                    <span className="flex items-center gap-1.5 text-link">
                      <Loader2 className="size-3.5 animate-spin" /> sincronizando…
                    </span>
                  ) : (
                    <>
                      Sincronizado {timeAgo(status.lastSync)}
                      {status.pending > 0 && `, ${status.pending} ${status.pending === 1 ? "arquivo com mudanças" : "arquivos com mudanças"}`}
                    </>
                  )}
                </p>
              </div>
              <Button variant="primary" disabled={status.running} onClick={() => run(() => syncApi.syncNow())}>
                <RefreshCw className={`size-3.5 ${status.running ? "animate-spin" : ""}`} /> Sincronizar agora
              </Button>
            </div>
            {status.lastError && (
              <div className="pb-4">
                <Notice tone="red" icon={<TriangleAlert className="size-4" />} title="A última sincronização falhou">
                  {status.lastError}
                </Notice>
              </div>
            )}
            {(status.conflicts ?? []).map((c) => (
              <div key={c} className="pb-4">
                <Notice
                  icon={<TriangleAlert className="size-4" />}
                  title={`${title(c)} mudou aqui e em outro computador`}
                  actions={noteByPath(c) ? [{ label: "Abrir as duas lado a lado", onClick: () => openBoth(c) }] : undefined}
                >
                  Ficou a versão daqui. A outra foi guardada como cópia na mesma pasta.
                </Notice>
              </div>
            ))}

            <FormRow label="Sincronizar sozinho" hint="Grava suas mudanças, busca as do GitHub e envia tudo.">
              <Toggle
                checked={auto}
                onChange={(v) => {
                  setAuto(v);
                  saveOptions(v, interval, maxMB);
                }}
                label="Sincronizar sozinho"
              />
            </FormRow>
            <FormRow label="Intervalo">
              <span className="flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  className={numInput}
                  value={interval}
                  disabled={!auto}
                  aria-label="Intervalo em minutos"
                  onChange={(e) => {
                    setIntervalMin(+e.target.value);
                    saveOptions(auto, +e.target.value, maxMB);
                  }}
                />
                <span className="w-14 text-muted">minutos</span>
              </span>
            </FormRow>
            <FormRow label="Limite por arquivo" hint="Arquivos maiores ficam só neste computador. O GitHub recusa acima de 100 MB.">
              <span className="flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  max={95}
                  className={numInput}
                  value={maxMB}
                  aria-label="Limite por arquivo em MB"
                  onChange={(e) => {
                    setMaxMB(+e.target.value);
                    saveOptions(auto, interval, +e.target.value);
                  }}
                />
                <span className="w-14 text-muted">MB</span>
              </span>
            </FormRow>

            <div className="flex flex-col pt-3.5">
              <div className="flex items-center gap-[7px] pb-1.5">
                <CloudOff className="size-3.5 text-muted" />
                <span className="font-semibold text-text">Ficam só neste computador</span>
                <span className="text-[12px] text-faint">
                  {status.large.length === 1 ? "1 arquivo" : `${status.large.length} arquivos`}
                  {largeTotal > 0 && `, ${formatSize(largeTotal)}`}
                </span>
              </div>
              {status.large.length === 0 ? (
                <p className="border-t border-line py-1.5 text-[12px] text-muted">Nenhum arquivo passa de {status.config.maxFileMB} MB.</p>
              ) : (
                <div className="max-h-40 overflow-y-auto">
                  {status.large.map((f) => (
                    <div key={f.path} className="flex h-[30px] items-center gap-3 border-t border-line">
                      <span className="min-w-0 flex-1 truncate font-mono text-[12.5px] text-muted">{f.path}</span>
                      <span className="shrink-0 text-[12px] text-faint">{formatSize(f.size)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex justify-end pt-3.5">
              <Button disabled={busy} onClick={() => run(() => syncApi.disconnect())}>
                <Unplug className="size-3.5" /> Parar de sincronizar
              </Button>
            </div>
          </>
        )}
        {error && <p className="mt-3 rounded-lg bg-red-soft px-3.5 py-2.5 text-[13px] text-red">{error}</p>}
      </div>
    </Modal>
  );
}
