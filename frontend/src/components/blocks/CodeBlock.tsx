import { Prec } from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView, keymap } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";
import { Eraser, FileDiff, Loader2, Play, RotateCcw, Square } from "lucide-react";
import { useMemo, useRef } from "react";
import { renderAnsi } from "../../lib/ansi";
import { languageExtension } from "../../lib/cm";
import { useData } from "../../lib/data";
import type { Block, Environment, OutputChunk } from "../../lib/types";
import { EnvIcon, StatusDot } from "../ui";

interface Props {
  block: Block;
  env: Environment | undefined; // ambiente da nota, onde o bloco roda
  running: boolean;
  liveChunks?: OutputChunk[];
  changedFiles: number; // arquivos do ambiente alterados por este bloco
  autoFocus: boolean;
  onChange: (patch: Partial<Block>) => void;
  onRun: (advance: boolean) => void;
  onCancel: () => void;
  onRestartKernel: () => void;
}

export default function CodeBlock(p: Props) {
  const { block, env, running, liveChunks } = p;
  const { languages } = useData();
  const lang = languages.find((l) => l.id === block.language);

  // os atalhos usam sempre o callback mais recente
  const runRef = useRef(p.onRun);
  runRef.current = p.onRun;

  const extensions = useMemo(
    () => [
      ...languageExtension(block.language),
      EditorView.lineWrapping,
      Prec.highest(
        keymap.of([
          { key: "Mod-Enter", run: () => (runRef.current(false), true) },
          { key: "Shift-Enter", run: () => (runRef.current(true), true) },
        ]),
      ),
    ],
    [block.language],
  );

  const chunks = running ? liveChunks : block.output?.chunks;
  const out = block.output;

  return (
    <div className="overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950/70 focus-within:border-zinc-700">
      <div className="flex items-center gap-2 border-b border-zinc-800/80 bg-zinc-900/60 px-2 py-1">
        {running ? (
          <button onClick={p.onCancel} className="rounded p-1 text-red-300 hover:bg-red-500/15" title="Cancelar (interrompe o processo)">
            <Square className="size-3.5 fill-current" />
          </button>
        ) : (
          <button onClick={() => p.onRun(false)} className="rounded p-1 text-emerald-400 hover:bg-emerald-500/15" title="Rodar (Ctrl+Enter)">
            <Play className="size-3.5 fill-current" />
          </button>
        )}

        <select
          value={block.language}
          onChange={(e) => p.onChange({ language: e.target.value })}
          className="h-6 rounded border border-transparent !bg-zinc-900 px-1.5 text-xs text-zinc-300 outline-none hover:border-zinc-700"
        >
          {languages.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>

        {env && (
          <span className="flex items-center gap-1 text-xs text-zinc-500" title={`Roda em ${env.name} (o ambiente da nota)`}>
            <StatusDot status={env.status} className="size-1.5" />
            <EnvIcon kind={env.kind} className="size-3" />
            {env.name}
          </span>
        )}

        <div className="ml-auto flex items-center gap-1 text-xs text-zinc-500">
          {running && <Loader2 className="size-3.5 animate-spin text-violet-400" />}
          {!running && out && (
            <span className={out.error || out.exitCode !== 0 ? "text-red-400" : "text-zinc-500"}>
              {out.error ? "erro" : out.exitCode === 0 ? "ok" : `código ${out.exitCode}`} · {formatMs(out.durationMs)}
            </span>
          )}
          {p.changedFiles > 0 && !running && (
            <span className="flex items-center gap-1 text-amber-300/80" title="Arquivos do ambiente criados/alterados por este bloco (veja a aba Alterações)">
              <FileDiff className="size-3.5" /> {p.changedFiles}
            </span>
          )}
          {lang?.stateful && (
            <button
              onClick={() => p.onRestartKernel()}
              className="rounded p-1 hover:bg-zinc-800 hover:text-zinc-200"
              title="Reiniciar o kernel Python desta nota (apaga as variáveis)"
            >
              <RotateCcw className="size-3.5" />
            </button>
          )}
          {!running && out && (
            <button onClick={() => p.onChange({ output: undefined })} className="rounded p-1 hover:bg-zinc-800 hover:text-zinc-200" title="Limpar saída">
              <Eraser className="size-3.5" />
            </button>
          )}
        </div>
      </div>

      <CodeMirror
        value={block.content}
        onChange={(v) => p.onChange({ content: v })}
        theme={oneDark}
        autoFocus={p.autoFocus}
        placeholder={lang ? `Código ${lang.name}…` : "Código…"}
        basicSetup={{ highlightActiveLine: false, foldGutter: false }}
        extensions={extensions}
      />

      {((chunks && chunks.length > 0) || out?.error) && (
        <div className="run-output max-h-[28rem] overflow-y-auto border-t border-zinc-800 bg-black/30 px-3 py-2">
          {chunks?.map((c, i) => (
            <span
              key={i}
              className={c.stream === "stderr" ? "text-red-300" : c.stream === "info" ? "text-zinc-500 italic" : "text-zinc-200"}
            >
              {renderAnsi(c.text, `${block.id}-${i}`)}
            </span>
          ))}
          {!running && out?.error && <div className="text-red-400">{out.error}</div>}
          {!running && out?.exitCode === 127 && !out.error && (
            <div className="mt-1 text-amber-300/80 not-italic">
              Dica: instale o interpretador no ambiente (ex.: <code>apt-get install -y …</code> num bloco bash) ou use a imagem
              padrão notes-lab/polyglot.
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function formatMs(ms: number) {
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.floor(ms / 60000)}min ${Math.round((ms % 60000) / 1000)}s`;
}
