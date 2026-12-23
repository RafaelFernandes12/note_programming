import { Box, ChevronDown, Code2, Link2, Monitor, MoreHorizontal, PenTool, Plus, Sparkles, Terminal, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import ViewHeader from "../components/ViewHeader";
import { Button, ContextMenu, EnvIcon, Notice, StatusDot, STATUS_LABEL } from "../components/ui";
import { envApi, notesApi } from "../lib/api";
import { runCommand } from "../lib/commands";
import { folderOf, useData, usePersistent } from "../lib/data";
import { timeAgo, useSync } from "../lib/sync";
import { useTabs } from "../lib/tabs";

/** "há 5 h", "ontem", "há 3 dias". */
function ago(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "agora";
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  if (s < 2 * 86400) return "ontem";
  if (s < 30 * 86400) return `há ${Math.floor(s / 86400)} dias`;
  return new Date(iso).toLocaleDateString("pt-BR");
}

export default function Home() {
  const { notes, envs, envById, system, defaultEnv } = useData();
  const navigate = useNavigate();
  const tabs = useTabs();
  const { status: sync } = useSync();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [tipsOpen, setTipsOpen] = usePersistent("home.tips", false);

  // a última nota aberta (ou a editada por último) e as recentes depois dela
  const ordered = useMemo(() => {
    const byId = new Map(notes.map((n) => [n.id, n]));
    const opened = tabs.recentNotes().map((id) => byId.get(id)).filter((n): n is NonNullable<typeof n> => !!n);
    const rest = [...notes].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).filter((n) => !opened.includes(n));
    return [...opened, ...rest];
  }, [notes, tabs]);
  const last = ordered[0];
  const recent = ordered.slice(1, 6);

  // aviso da última nota: o primeiro bloco de código que terminou com erro
  const [lastIssue, setLastIssue] = useState<string>("");
  useEffect(() => {
    setLastIssue("");
    if (!last) return;
    notesApi.get(last.id).then(
      (n) => {
        const code = n.blocks.filter((b) => b.type === "code");
        const i = code.findIndex((b) => b.output && (b.output.error || b.output.exitCode !== 0));
        setLastIssue(i >= 0 ? `O bloco ${i + 1} terminou com erro` : "");
      },
      () => {},
    );
  }, [last?.id, last?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const create = async () => {
    const n = await notesApi.create("", "Sem título");
    navigate(`/note/${n.id}`);
  };

  const active = envs.filter((e) => e.status !== "stopped");
  const off = envs.filter((e) => e.status === "stopped");
  const stateText = (e: (typeof envs)[number]) =>
    e.status === "running" ? ["ligado", e.keepOn ? "fixado por você" : ""].filter(Boolean).join(", ") : e.status === "error" ? "não está funcionando" : STATUS_LABEL[e.status];

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <ViewHeader
        title="Início"
        right={
          <button className="ob-icon" title="Mais opções" aria-label="Mais opções" onClick={(e) => setMenu({ x: e.clientX - 200, y: e.clientY + 12 })}>
            <MoreHorizontal className="size-4" />
          </button>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[764px] flex-col gap-9 px-8 py-14">
          {defaultEnv && (defaultEnv.status === "provisioning" || defaultEnv.error) && (
            <Notice tone={defaultEnv.error ? "red" : "orange"} icon={<Box className="size-4" />} title={defaultEnv.error ? "O ambiente main não pôde ser criado" : "Preparando o ambiente main"}>
              {defaultEnv.error ?? "Na primeira vez a imagem com as linguagens é construída e pode levar alguns minutos. Você já pode escrever notas."}
            </Notice>
          )}
          {system && (!system.docker || !system.vm) && (
            <Notice icon={<TriangleAlert className="size-4" />} title={!system.docker ? "Containers indisponíveis" : "VMs indisponíveis"}>
              {!system.docker && <span className="block">{system.dockerError}</span>}
              {!system.vm && system.docker && <span className="block">{system.vmError}</span>}
            </Notice>
          )}

          {last ? (
            <section className="flex flex-col gap-1.5">
              <h1 className="text-[26px] leading-8 font-bold tracking-[-0.015em] text-text">Continue de onde parou</h1>
              <div className="flex items-center gap-3.5 pt-3.5">
                <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
                  <button onClick={() => navigate(`/note/${last.id}`)} className="truncate text-left text-[18px] leading-6 font-semibold text-link hover:underline">
                    {last.title}
                  </button>
                  <div className="flex items-center gap-1.5 text-[13px] leading-[18px]">
                    {lastIssue && (
                      <span className="flex items-center gap-1.5 text-muted">
                        <TriangleAlert className="size-3.5 text-orange" /> {lastIssue}
                      </span>
                    )}
                    <span className={`text-faint ${lastIssue ? "pl-1.5" : ""}`}>{ago(last.updatedAt)}</span>
                  </div>
                </div>
                <Button variant="primary" onClick={() => navigate(`/note/${last.id}`)}>
                  Abrir
                </Button>
              </div>
            </section>
          ) : (
            <section className="flex flex-col items-center gap-2.5 rounded-lg border border-line px-6 py-7 text-center">
              <h1 className="text-[18px] leading-6 font-semibold text-text">Nenhuma nota ainda</h1>
              <p className="text-[13px] leading-[19px] text-muted">A primeira roda em main, que já vem com as linguagens instaladas.</p>
              <button onClick={create} className="text-[15px] text-link hover:underline">
                Criar nota (Ctrl N)
              </button>
            </section>
          )}

          {recent.length > 0 && (
            <section className="flex flex-col">
              <h2 className="pb-1.5 text-[13px] leading-[18px] font-semibold text-muted">Recentes</h2>
              {recent.map((n) => {
                const env = envById.get(n.envId);
                return (
                  <button
                    key={n.id}
                    onClick={(e) => (e.ctrlKey ? tabs.openNewTab(`/note/${n.id}`) : navigate(`/note/${n.id}`))}
                    className="flex h-9 items-center gap-4 border-t border-line text-left hover:bg-hover"
                  >
                    <span className="min-w-0 flex-1 truncate text-[15px] leading-[18px] text-text">{n.title}</span>
                    <span className="w-[90px] shrink-0 truncate text-[13px] text-faint">{folderOf(n.path).split("/").pop() || "—"}</span>
                    <span className="flex w-[120px] shrink-0 items-center gap-[7px]">
                      {env && <EnvIcon kind={env.kind} className="size-3.5 text-muted" />}
                      <span className="min-w-0 flex-1 truncate text-[13px] text-muted">{env?.name ?? n.envName}</span>
                      {env && <StatusDot status={env.status} />}
                    </span>
                    <span className="w-[72px] shrink-0 text-right text-[13px] text-faint">{ago(n.updatedAt)}</span>
                  </button>
                );
              })}
            </section>
          )}

          <section className="flex flex-col">
            <div className="flex items-center pb-1.5">
              <h2 className="text-[13px] leading-[18px] font-semibold text-muted">Ambientes agora</h2>
              <span className="flex-1" />
              <button onClick={() => navigate("/envs")} className="text-[13px] leading-6 text-link hover:underline">
                Gerenciar
              </button>
            </div>
            {active.map((e) => (
              <div key={e.id} className="flex h-9 items-center gap-2.5 border-t border-line">
                <EnvIcon kind={e.kind} className="size-3.5 text-muted" />
                <span className="w-[150px] truncate text-[15px] leading-[18px] text-text">{e.name}</span>
                <StatusDot status={e.status} />
                <span className={`min-w-0 flex-1 truncate text-[13px] ${e.status === "error" ? "text-red" : "text-muted"}`} title={e.error}>
                  {stateText(e)}
                </span>
                {e.status === "error" && (
                  <button onClick={() => envApi.start(e.id)} className="text-[13px] text-link hover:underline">
                    Tentar de novo
                  </button>
                )}
              </div>
            ))}
            {off.length > 0 && (
              <p className="flex min-h-9 items-center border-t border-line py-2 text-[13px] leading-[18px] text-faint">
                {off.length === 1
                  ? `${off[0].name} está desligado e liga quando você abrir uma nota dele.`
                  : `${off.map((e) => e.name).join(", ")} estão desligados e ligam quando você abrir uma nota deles.`}
              </p>
            )}
          </section>

          <section className="flex flex-col">
            <button onClick={() => setTipsOpen((o) => !o)} aria-expanded={tipsOpen} className="flex items-center gap-1.5 self-start pb-1.5 text-[13px] font-semibold text-muted hover:text-text">
              <ChevronDown className={`size-3.5 transition-transform ${tipsOpen ? "" : "-rotate-90"}`} /> Dicas
            </button>
            {tipsOpen && (
        <section className="grid grid-cols-2 gap-x-8 gap-y-6 pt-4 text-[13px] leading-[19px] text-muted">
          <Tip icon={<Code2 className="size-4" />} title="Blocos de código">
            Bash, Python, JS/TS, Java, Go, C/C++, Rust, SQL, YAML do Kubernetes e outros. <kbd>Ctrl Enter</kbd> roda,{" "}
            <kbd>Shift Enter</kbd> roda e vai para o próximo. Python mantém estado entre blocos, como no Jupyter.
          </Tip>
          <Tip icon={<Link2 className="size-4" />} title="Links entre notas">
            Digite <code>[[</code> para linkar outra nota. Links para notas que não existem criam a nota ao clicar. Veja os
            backlinks à direita e o grafo no menu.
          </Tip>
          <Tip icon={<Box className="size-4" />} title="Cofre e ambientes">
            As notas ficam num cofre (pastas e arquivos de verdade), que aparece em <code>/workspace/notes</code> em todos os
            ambientes. Cada nota roda num ambiente (<code>env:</code>; sem ele, no <code>main</code>), que liga quando você abre a
            nota e desliga quando sai. A aba Alterações mostra o que cada nota modificou.
          </Tip>
          <Tip icon={<Monitor className="size-4" />} title="VMs do VirtualBox">
            Use as VMs que você já tem no VirtualBox como ambiente: o app entra por SSH, monta o cofre e suspende a VM quando
            nenhuma nota a usa. A tela abre na janela do VirtualBox.
          </Tip>
          <Tip icon={<Sparkles className="size-4" />} title="Claude">
            <kbd>Ctrl Shift L</kbd> abre um chat com o Claude Code que trabalha no cofre: resume, cria exercícios e edita notas.
          </Tip>
          <Tip icon={<PenTool className="size-4" />} title="Desenhos">
            Blocos de Excalidraw para diagramar conceitos no meio da nota. Novos blocos: <kbd>Alt T</kbd> texto,{" "}
            <kbd>Alt C</kbd> código, <kbd>Alt D</kbd> desenho, <kbd>Alt I</kbd> imagem, ou botão direito na nota.
          </Tip>
          <Tip icon={<Terminal className="size-4" />} title="Terminal">
            Abra um terminal interativo em qualquer ambiente pelo cabeçalho da nota ou pela tela de ambientes.
          </Tip>
        </section>
            )}
          </section>
        </div>
      </div>
      <div className="absolute right-0 bottom-0 flex h-[27px] items-center gap-4 rounded-tl-lg border-t border-l border-line bg-chrome px-3.5 text-[12px] text-muted">
        <span>
          {notes.length} {notes.length === 1 ? "nota" : "notas"}
        </span>
        {sync?.config.remote && <span>{sync.lastError ? "Erro ao sincronizar" : `Sincronizado ${timeAgo(sync.lastSync)}`}</span>}
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { label: "Nova nota", icon: <Plus className="size-3.5" />, onClick: create },
            { label: "Ambientes", icon: <Box className="size-3.5" />, onClick: () => navigate("/envs") },
            { label: "Atalhos", icon: <Code2 className="size-3.5" />, onClick: () => runCommand("shortcuts") },
          ]}
        />
      )}
    </div>
  );
}

function Tip({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1 flex items-center gap-2 text-[14px] font-medium text-text">
        <span className="text-link">{icon}</span>
        {title}
      </div>
      <p className="leading-relaxed [&_code]:font-mono [&_code]:text-text [&_kbd]:rounded [&_kbd]:bg-raise [&_kbd]:px-1 [&_kbd]:text-[12px] [&_kbd]:text-text">
        {children}
      </p>
    </div>
  );
}
