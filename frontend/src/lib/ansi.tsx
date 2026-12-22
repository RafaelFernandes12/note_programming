import type { ReactNode } from "react";

// Conversor mínimo de cores ANSI (SGR) para spans: cobre as 16 cores, negrito e
// reset, o que já resolve a saída de ls/grep/pip/kubectl. Outras sequências
// (movimento de cursor etc.) são removidas.

const COLORS = [
  "#3f3f46", "#f87171", "#4ade80", "#facc15", "#60a5fa", "#c084fc", "#22d3ee", "#e4e4e7",
  "#71717a", "#fca5a5", "#86efac", "#fde047", "#93c5fd", "#d8b4fe", "#67e8f9", "#fafafa",
];

interface Style {
  color?: string;
  bg?: string;
  bold?: boolean;
  dim?: boolean;
}

function apply(style: Style, codes: number[]): Style {
  const s = { ...style };
  if (codes.length === 0) codes = [0];
  for (let i = 0; i < codes.length; i++) {
    const c = codes[i];
    if (c === 0) Object.keys(s).forEach((k) => delete (s as any)[k]);
    else if (c === 1) s.bold = true;
    else if (c === 2) s.dim = true;
    else if (c === 22) s.bold = s.dim = false;
    else if (c >= 30 && c <= 37) s.color = COLORS[c - 30];
    else if (c >= 90 && c <= 97) s.color = COLORS[c - 90 + 8];
    else if (c === 39) delete s.color;
    else if (c >= 40 && c <= 47) s.bg = COLORS[c - 40];
    else if (c === 49) delete s.bg;
    else if ((c === 38 || c === 48) && codes[i + 1] === 5) i += 2; // 256 cores: ignora
    else if ((c === 38 || c === 48) && codes[i + 1] === 2) i += 4; // truecolor: ignora
  }
  return s;
}

// eslint-disable-next-line no-control-regex
const SEQ = /\x1b\[([0-9;?]*)([A-Za-z])|\x1b\][^\x07]*\x07|\r(?!\n)/g;

export function renderAnsi(text: string, baseKey: string): ReactNode[] {
  const out: ReactNode[] = [];
  let style: Style = {};
  let last = 0;
  let n = 0;
  const push = (t: string) => {
    if (!t) return;
    const has = style.color || style.bg || style.bold || style.dim;
    out.push(
      has ? (
        <span
          key={`${baseKey}-${n++}`}
          style={{
            color: style.color,
            background: style.bg,
            fontWeight: style.bold ? 600 : undefined,
            opacity: style.dim ? 0.6 : undefined,
          }}
        >
          {t}
        </span>
      ) : (
        t
      ),
    );
  };
  for (const m of text.matchAll(SEQ)) {
    push(text.slice(last, m.index));
    last = m.index! + m[0].length;
    if (m[2] === "m") {
      style = apply(style, (m[1] || "").split(";").filter(Boolean).map(Number));
    }
  }
  push(text.slice(last));
  return out;
}
