import { autocompletion, type CompletionContext } from "@codemirror/autocomplete";
import { cpp } from "@codemirror/lang-cpp";
import { go } from "@codemirror/lang-go";
import { java } from "@codemirror/lang-java";
import { javascript } from "@codemirror/lang-javascript";
import { markdown } from "@codemirror/lang-markdown";
import { php } from "@codemirror/lang-php";
import { python } from "@codemirror/lang-python";
import { rust } from "@codemirror/lang-rust";
import { sql } from "@codemirror/lang-sql";
import { yaml } from "@codemirror/lang-yaml";
import { StreamLanguage } from "@codemirror/language";
import { lua } from "@codemirror/legacy-modes/mode/lua";
import { perl } from "@codemirror/legacy-modes/mode/perl";
import { ruby } from "@codemirror/legacy-modes/mode/ruby";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import type { Extension } from "@codemirror/state";

const EXT_LANG: Record<string, string> = {
  py: "python", js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascript", json: "javascript",
  ts: "typescript", tsx: "typescript", java: "java", go: "go", c: "c", h: "c", cpp: "cpp", cc: "cpp", hpp: "cpp",
  rs: "rust", sql: "sql", php: "php", yaml: "kubernetes", yml: "kubernetes", rb: "ruby", lua: "lua", pl: "perl",
  sh: "bash", bash: "bash", zsh: "bash", conf: "bash", md: "markdown",
};

/** Linguagem para colorir um arquivo, pela extensão (ou pelo nome, ex.: Dockerfile). */
export function languageForPath(path: string): string | undefined {
  const name = path.split("/").pop() ?? "";
  if (/^(Dockerfile|Makefile|\.bashrc|\.profile)$/.test(name)) return "bash";
  const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  return EXT_LANG[ext];
}

export function languageExtension(id: string | undefined): Extension[] {
  switch (id) {
    case "python":
    case "python-script":
      return [python()];
    case "javascript":
      return [javascript()];
    case "typescript":
      return [javascript({ typescript: true })];
    case "java":
      return [java()];
    case "go":
      return [go()];
    case "c":
    case "cpp":
      return [cpp()];
    case "rust":
      return [rust()];
    case "sql":
      return [sql()];
    case "php":
      return [php()];
    case "kubernetes":
      return [yaml()];
    case "markdown":
      return [markdown()];
    case "ruby":
      return [StreamLanguage.define(ruby)];
    case "lua":
      return [StreamLanguage.define(lua)];
    case "perl":
      return [StreamLanguage.define(perl)];
    case "bash":
    case "sh":
      return [StreamLanguage.define(shell)];
    default:
      return [];
  }
}

/** Autocomplete de [[links]] (títulos das notas) e de #tags (tags em uso). */
export function wikilinkCompletion(
  getTitles: () => string[],
  getTags: () => string[] = () => [],
  getFiles: () => string[] = () => [],
): Extension {
  return autocompletion({
    override: [
      (ctx: CompletionContext) => {
        const m = ctx.matchBefore(/(?:^|[\s(\[,;])#[\p{L}\p{N}_/-]*/u);
        if (!m) return null;
        const hash = m.text.indexOf("#");
        const typed = m.text.slice(hash + 1);
        if (!typed && !ctx.explicit) return null; // "# " de título não abre a lista
        return {
          from: m.from + hash + 1,
          options: getTags().map((t) => ({ label: t, type: "keyword" })),
          validFor: /^[\p{L}\p{N}_/-]*$/u,
        };
      },
      (ctx: CompletionContext) => {
        const m = ctx.matchBefore(/\[\[[^\]\n|#]*/);
        if (!m) return null;
        const after = ctx.state.sliceDoc(ctx.pos, ctx.pos + 2);
        const close = after === "]]" ? "" : "]]";
        // ![[ sugere primeiro as imagens/arquivos de assets/
        const embed = m.from > 0 && ctx.state.sliceDoc(m.from - 1, m.from) === "!";
        const files = embed ? getFiles().map((f) => ({ label: f, apply: f + close, type: "variable", boost: 1 })) : [];
        return {
          from: m.from + 2,
          options: [...files, ...getTitles().map((t) => ({ label: t, apply: t + close, type: "text" }))],
          validFor: /^[^\]\n|#]*$/,
        };
      },
    ],
  });
}
