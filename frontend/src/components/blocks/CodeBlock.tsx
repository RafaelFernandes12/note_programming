import { Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";
import { ChevronDown, Eraser, Play, RotateCcw, Square } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { renderAnsi } from "../../lib/ansi";
import { languageExtension } from "../../lib/cm";
import { useData } from "../../lib/data";
import type { Block, Environment, OutputChunk } from "../../lib/types";
import { notesTheme } from "../../lib/cmTheme";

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
  const failed = !running && !!out && (!!out.error || out.exitCode !== 0);

  // "rodando há 42 s em redes"
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!running) return;
    const start = Date.now();
    setElapsed(0);
    const t = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(t);
  }, [running]);

  const status = running ? (
    <span className="truncate text-link">
      rodando há {elapsed} s{env ? ` em ${env.name}` : ""}
    </span>
  ) : out ? (
    <span className={`truncate ${failed ? "text-red" : "text-faint"}`} title={out.envName ? `Rodou em ${out.envName}` : undefined}>
      {out.error ? "não rodou" : out.exitCode !== 0 ? `parou com código ${out.exitCode}` : formatMs(out.durationMs)}
      {p.changedFiles > 0 && `, ${p.changedFiles} arquivo${p.changedFiles === 1 ? "" : "s"} alterado${p.changedFiles === 1 ? "" : "s"}`}
    </span>
  ) : null;

  const iconBtn = "flex size-7 shrink-0 items-center justify-center rounded text-muted hover:bg-hover hover:text-text";
  return (
    <div className={`overflow-hidden rounded-lg border bg-alt ${running ? "border-accent" : failed ? "border-red" : "border-line focus-within:border-line-strong"}`}>
      <div className="flex h-[34px] items-center gap-1 px-1.5">
        {running ? (
          <button onClick={p.onCancel} className={iconBtn} title="Parar (interrompe o processo)" aria-label="Parar">
            <Square className="size-[15px] text-red" />
          </button>
        ) : (
          <button onClick={() => p.onRun(false)} className={iconBtn} title="Rodar (Ctrl+Enter)" aria-label="Rodar bloco">
            <Play className="size-[15px] text-link" />
          </button>
        )}

        {/* o nome visível e o <select> transparente por cima (o nativo não encolhe para o texto) */}
        <label className="relative flex h-6 cursor-pointer items-center gap-1 rounded px-1 text-[12px] text-muted hover:text-text">
          <span>{lang?.name ?? block.language}</span>
          <ChevronDown className="size-3" />
          <select
            value={block.language}
            onChange={(e) => p.onChange({ language: e.target.value })}
            aria-label="Linguagem do bloco"
            className="code-lang absolute inset-0 cursor-pointer opacity-0"
          >
            {languages.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>

        <div className="min-w-0 flex-1" />
        <div className="min-w-0 text-[12px] leading-[18px]" title={env ? `Roda em ${env.name}, o ambiente da nota` : undefined}>
          {status}
        </div>
        {lang?.stateful && (
          <button onClick={() => p.onRestartKernel()} className={iconBtn} title="Reiniciar o Python desta nota (apaga as variáveis)" aria-label="Reiniciar">
            <RotateCcw className="size-[15px]" />
          </button>
        )}
        {!running && out && (
          <button onClick={() => p.onChange({ output: undefined })} className={iconBtn} title="Limpar saída" aria-label="Limpar saída">
            <Eraser className="size-[15px]" />
          </button>
        )}
      </div>

      <div className="pr-3.5 pb-3">
        <CodeMirror
          value={block.content}
          onChange={(v) => p.onChange({ content: v })}
          theme={notesTheme}
          autoFocus={p.autoFocus}
          placeholder={lang ? `Código ${lang.name}…` : "Código…"}
          basicSetup={{ highlightActiveLine: false, highlightActiveLineGutter: false, foldGutter: false, syntaxHighlighting: false }}
          extensions={extensions}
        />
      </div>

      {((chunks && chunks.length > 0) || out?.error || (!running && out?.exitCode === 127)) && (
        <div className="run-output max-h-[28rem] overflow-y-auto border-t border-line px-3.5 pt-2.5 pb-3">
          {chunks?.map((c, i) => (
            <span key={i} className={c.stream === "stderr" ? "text-red" : c.stream === "info" ? "text-faint italic" : "text-muted"}>
              {renderAnsi(c.text, `${block.id}-${i}`)}
            </span>
          ))}
          {!running && out?.error && <div className="text-red">{out.error}</div>}
          {!running && out?.exitCode === 127 && !out.error && (
            <p className="pt-1.5 font-sans text-[13px] leading-[18px] whitespace-normal text-muted">
              Falta um programa em {out.envName || env?.name || "o ambiente"}. Instale com <code className="font-mono">apt-get install -y …</code> num
              bloco Bash ou use a imagem padrão notes-lab/polyglot.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function formatMs(ms: number) {
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s`;
  return `${Math.floor(ms / 60000)}min ${Math.round((ms % 60000) / 1000)}s`;
}
