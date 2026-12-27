import { Box, Code2, Link2, Monitor, PenTool, Sparkles, Terminal } from "lucide-react";
import { useNavigate } from "react-router";
import { Button } from "../components/ui";
import { notesApi } from "../lib/api";
import { useData } from "../lib/data";

export default function Home() {
  const { notes, envs, envById, system, defaultEnv } = useData();
  const navigate = useNavigate();
  const recent = [...notes].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 8);

  const create = async () => {
    const n = await notesApi.create("", "Sem título");
    navigate(`/note/${n.id}`);
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl px-10 py-14">
        <h1 className="text-3xl font-semibold tracking-tight text-zinc-100">Notes Lab</h1>
        <p className="mt-2 text-zinc-400">
          Notas com texto, código executável e desenhos, ligadas por <code className="text-violet-300">[[links]]</code> e
          rodando em ambientes isolados.
        </p>

        <div className="mt-6 flex gap-2">
          <Button variant="primary" onClick={create}>
            Nova nota
          </Button>
          <Button onClick={() => navigate("/envs")}>Gerenciar ambientes ({envs.length})</Button>
        </div>

        {defaultEnv && (defaultEnv.status === "provisioning" || defaultEnv.error) && (
          <div className="mt-6 rounded-lg border border-violet-500/30 bg-violet-500/10 p-3 text-sm text-violet-200">
            {defaultEnv.error
              ? `O ambiente padrão main não pôde ser criado: ${defaultEnv.error}`
              : "Preparando o ambiente padrão main (na primeira vez a imagem com as linguagens é construída; pode levar alguns minutos). Você já pode escrever notas."}
          </div>
        )}

        {system && (!system.docker || !system.vm) && (
          <div className="mt-6 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
            {!system.docker && <p>Containers indisponíveis: {system.dockerError}</p>}
            {!system.vm && <p>VMs indisponíveis: {system.vmError}</p>}
          </div>
        )}

        {recent.length > 0 && (
          <section className="mt-10">
            <h2 className="mb-2 text-xs font-medium tracking-wider text-zinc-500 uppercase">Recentes</h2>
            <div className="grid grid-cols-2 gap-2">
              {recent.map((n) => (
                <button
                  key={n.id}
                  onClick={() => navigate(`/note/${n.id}`)}
                  className="truncate rounded-lg border border-zinc-800 bg-zinc-900/50 px-3 py-2.5 text-left text-sm text-zinc-200 hover:border-zinc-700 hover:bg-zinc-900"
                >
                  {n.title}
                  <span className="block truncate text-[11px] text-zinc-600">
                    {envById.get(n.envId)?.name} · {n.path}
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}

        <section className="mt-12 grid grid-cols-2 gap-x-8 gap-y-6 text-sm text-zinc-400">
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
      </div>
    </div>
  );
}

function Tip({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1 flex items-center gap-2 font-medium text-zinc-200">
        <span className="text-violet-400">{icon}</span>
        {title}
      </div>
      <p className="leading-relaxed [&_code]:text-violet-300 [&_kbd]:rounded [&_kbd]:bg-zinc-800 [&_kbd]:px-1 [&_kbd]:text-xs">
        {children}
      </p>
    </div>
  );
}
