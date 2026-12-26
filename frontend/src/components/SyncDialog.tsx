import { CloudOff, ExternalLink, FolderGit2, GitBranch, Loader2, RefreshCw, TriangleAlert, Unplug } from "lucide-react";
import { useEffect, useState } from "react";
import { BrowserOpenURL } from "../../wailsjs/runtime/runtime";
import { errorMessage } from "../lib/api";
import { formatSize, syncApi, timeAgo, useSync } from "../lib/sync";
import { Button, inputClass, Modal } from "./ui";

/** Janela "Sincronização com o GitHub": ligar o cofre a um repositório, opções e estado. */
export default function SyncDialog() {
  const { status, open, setOpen, refresh } = useSync();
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
  const optsChanged = status && (auto !== status.config.auto || interval !== status.config.intervalMin || maxMB !== status.config.maxFileMB);
  const largeTotal = (status?.large ?? []).reduce((s, f) => s + f.size, 0);

  return (
    <Modal title="Sincronização com o GitHub" onClose={() => setOpen(false)} wide>
      <div className="space-y-5 p-5 text-sm text-zinc-300">
        {!status ? (
          <p className="flex items-center gap-2 text-zinc-500">
            <Loader2 className="size-4 animate-spin" /> Carregando…
          </p>
        ) : !status.gitInstalled ? (
          <p className="text-amber-300">O git não está instalado neste computador (sudo dnf install git).</p>
        ) : !connected ? (
          <>
            <p className="text-zinc-400">
              O cofre vira um repositório git e cada sincronização grava suas mudanças, busca as do GitHub e envia tudo. Notas e
              imagens vão para o GitHub; arquivos maiores que o limite (livros, vídeos) ficam só neste computador.
            </p>
            <div className="flex gap-1 rounded-md bg-zinc-900 p-1 text-xs">
              <button
                className={`flex-1 rounded px-3 py-1.5 ${tab === "create" ? "bg-[var(--ob-active)] text-zinc-100" : "text-zinc-500"}`}
                onClick={() => setTab("create")}
                disabled={!status.ghUser}
                title={status.ghUser ? "" : "Precisa do GitHub CLI (gh) logado"}
              >
                Criar repositório novo
              </button>
              <button className={`flex-1 rounded px-3 py-1.5 ${tab === "url" ? "bg-[var(--ob-active)] text-zinc-100" : "text-zinc-500"}`} onClick={() => setTab("url")}>
                Usar um repositório que já existe
              </button>
            </div>
            {tab === "create" ? (
              <div className="space-y-3">
                <p className="flex items-center gap-2 text-xs text-zinc-500">
                  <GitBranch className="size-3.5" /> Conta do GitHub: <span className="text-zinc-300">{status.ghUser}</span> (do GitHub CLI)
                </p>
                <label className="block">
                  <span className="text-xs text-zinc-500">Nome do repositório</span>
                  <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} />
                </label>
                <label className="flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={priv} onChange={(e) => setPriv(e.target.checked)} /> Privado (recomendado: só você vê)
                </label>
                <Button variant="primary" disabled={busy || !name.trim()} onClick={() => run(() => syncApi.createRepo(name.trim(), priv))}>
                  {busy ? <Loader2 className="size-3.5 animate-spin" /> : <FolderGit2 className="size-3.5" />} Criar e sincronizar
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                <label className="block">
                  <span className="text-xs text-zinc-500">URL do repositório (https ou SSH)</span>
                  <input className={inputClass} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://github.com/voce/notas.git" />
                </label>
                <p className="text-xs text-zinc-500">
                  Se o repositório já tiver notas (de outro computador), elas são trazidas e juntadas com as daqui.
                </p>
                <Button variant="primary" disabled={busy || !url.trim()} onClick={() => run(() => syncApi.connect(url.trim()))}>
                  {busy ? <Loader2 className="size-3.5 animate-spin" /> : <FolderGit2 className="size-3.5" />} Ligar e sincronizar
                </Button>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="flex items-start gap-3 rounded-md border border-zinc-800 bg-zinc-900/60 p-3">
              <GitBranch className="mt-0.5 size-5 text-zinc-400" />
              <div className="min-w-0 flex-1">
                <button
                  className="flex max-w-full items-center gap-1 truncate text-zinc-100 hover:underline"
                  onClick={() => status.webUrl && BrowserOpenURL(status.webUrl)}
                  title="Abrir no navegador"
                >
                  <span className="truncate">{status.webUrl || status.config.remote}</span>
                  {status.webUrl && <ExternalLink className="size-3 shrink-0" />}
                </button>
                <p className="mt-0.5 text-xs text-zinc-500">
                  {status.running ? (
                    <span className="flex items-center gap-1 text-violet-300">
                      <Loader2 className="size-3 animate-spin" /> sincronizando…
                    </span>
                  ) : (
                    <>
                      Última sincronização: {timeAgo(status.lastSync)}
                      {status.lastResult && ` · ${status.lastResult}`}
                      {status.pending > 0 && ` · ${status.pending} arquivo(s) com mudanças`}
                    </>
                  )}
                </p>
              </div>
              <Button size="sm" variant="primary" disabled={status.running} onClick={() => run(() => syncApi.syncNow())}>
                <RefreshCw className={`size-3.5 ${status.running ? "animate-spin" : ""}`} /> Sincronizar agora
              </Button>
            </div>
            {status.lastError && (
              <p className="flex items-start gap-2 rounded-md bg-red-500/10 px-3 py-2 text-xs text-red-300">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" /> {status.lastError}
              </p>
            )}
            {!!status.conflicts?.length && (
              <div className="rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                A mesma nota mudou aqui e em outro computador. Ficou a versão daqui; a outra foi guardada como cópia:
                <ul className="mt-1 list-disc pl-5">
                  {status.conflicts.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="grid grid-cols-3 gap-3">
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Sincronizar sozinho
              </label>
              <label className="flex items-center gap-2 text-xs">
                a cada
                <input type="number" min={1} className={`${inputClass} w-16`} value={interval} onChange={(e) => setIntervalMin(+e.target.value)} /> min
              </label>
              <label className="flex items-center gap-2 text-xs" title="Arquivos maiores que isto ficam só neste computador (o GitHub recusa acima de 100 MB)">
                limite
                <input type="number" min={1} max={95} className={`${inputClass} w-16`} value={maxMB} onChange={(e) => setMaxMB(+e.target.value)} /> MB
              </label>
            </div>
            {optsChanged && (
              <Button size="sm" disabled={busy} onClick={() => run(() => syncApi.setOptions(auto, interval, maxMB))}>
                Salvar opções
              </Button>
            )}

            <div>
              <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-400">
                <CloudOff className="size-3.5" /> Ficam só neste computador ({status.large.length}
                {largeTotal > 0 && ` · ${formatSize(largeTotal)}`})
              </p>
              {status.large.length === 0 ? (
                <p className="text-xs text-zinc-600">Nenhum arquivo passa de {status.config.maxFileMB} MB.</p>
              ) : (
                <ul className="max-h-40 overflow-y-auto rounded-md border border-zinc-800 text-xs">
                  {status.large.map((f) => (
                    <li key={f.path} className="flex items-center gap-2 border-b border-zinc-800/60 px-2.5 py-1 last:border-0">
                      <span className="min-w-0 flex-1 truncate text-zinc-400">{f.path}</span>
                      <span className="shrink-0 text-zinc-600">{formatSize(f.size)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex justify-end">
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => syncApi.disconnect())}>
                <Unplug className="size-3.5" /> Parar de sincronizar
              </Button>
            </div>
          </>
        )}
        {error && <p className="rounded-md bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</p>}
      </div>
    </Modal>
  );
}
