// Comandos do app (atalhos, paleta, botões). Cada comando tem um id; quem
// executa é o KeymapLayer, que escuta o evento "notes-lab:cmd".

export interface CommandDef {
  id: string;
  label: string;
  group: string;
  keys: string[]; // atalhos padrão, no formato "Ctrl+Shift+P"
}

export const COMMANDS: CommandDef[] = [
  { id: "quickOpen", label: "Abrir nota (busca rápida)", group: "Navegação", keys: ["Ctrl+P", "Ctrl+O"] },
  { id: "palette", label: "Paleta de comandos", group: "Navegação", keys: ["Ctrl+Shift+P"] },
  { id: "search", label: "Buscar no conteúdo", group: "Navegação", keys: ["Ctrl+K", "Ctrl+Shift+F"] },
  { id: "back", label: "Voltar (histórico da aba)", group: "Navegação", keys: ["Alt+ArrowLeft", "Ctrl+["] },
  { id: "forward", label: "Avançar (histórico da aba)", group: "Navegação", keys: ["Alt+ArrowRight", "Ctrl+]"] },
  { id: "home", label: "Ir para o início", group: "Navegação", keys: ["Ctrl+Shift+H"] },
  { id: "graph", label: "Ir para o grafo", group: "Navegação", keys: ["Ctrl+Shift+G"] },
  { id: "claude", label: "Chat com o Claude (painel direito na nota)", group: "Navegação", keys: ["Ctrl+Shift+L"] },
  { id: "claudeTerminal", label: "Claude Code no terminal (no cofre)", group: "Painéis", keys: [] },
  { id: "envs", label: "Ir para os ambientes", group: "Navegação", keys: ["Ctrl+Shift+A"] },

  { id: "newTab", label: "Nova aba", group: "Abas", keys: ["Ctrl+T"] },
  { id: "closeTab", label: "Fechar aba", group: "Abas", keys: ["Ctrl+W"] },
  { id: "reopenTab", label: "Reabrir aba fechada", group: "Abas", keys: ["Ctrl+Shift+T"] },
  { id: "nextTab", label: "Próxima aba", group: "Abas", keys: ["Ctrl+Tab", "Ctrl+PageDown"] },
  { id: "prevTab", label: "Aba anterior", group: "Abas", keys: ["Ctrl+Shift+Tab", "Ctrl+PageUp"] },
  { id: "splitRight", label: "Dividir: passar a aba para a direita", group: "Abas", keys: ["Ctrl+\\"] },
  { id: "splitLeft", label: "Dividir: passar a aba para a esquerda", group: "Abas", keys: ["Ctrl+Shift+\\"] },
  { id: "splitBack", label: "Dividir: trazer o lado de volta para uma aba", group: "Abas", keys: [] },
  { id: "splitClose", label: "Dividir: fechar o lado", group: "Abas", keys: [] },

  { id: "newNote", label: "Nova nota", group: "Notas", keys: ["Ctrl+N"] },
  { id: "focusNote", label: "Focar a nota (editor)", group: "Notas", keys: ["Ctrl+E"] },
  { id: "runAll", label: "Rodar todos os blocos da nota", group: "Notas", keys: ["Ctrl+Shift+Enter"] },
  { id: "addTag", label: "Adicionar tag à nota", group: "Notas", keys: ["Ctrl+Shift+3"] },

  { id: "blockText", label: "Inserir bloco de texto abaixo", group: "Blocos", keys: ["Alt+T"] },
  { id: "blockCode", label: "Inserir bloco de código abaixo", group: "Blocos", keys: ["Alt+C"] },
  { id: "blockDrawing", label: "Inserir desenho abaixo", group: "Blocos", keys: ["Alt+D"] },
  { id: "blockImage", label: "Inserir imagem abaixo", group: "Blocos", keys: ["Alt+I"] },
  { id: "blockTextAbove", label: "Inserir bloco de texto acima", group: "Blocos", keys: ["Alt+Shift+T"] },
  { id: "blockCodeAbove", label: "Inserir bloco de código acima", group: "Blocos", keys: ["Alt+Shift+C"] },
  { id: "blockDrawingAbove", label: "Inserir desenho acima", group: "Blocos", keys: ["Alt+Shift+D"] },
  { id: "blockImageAbove", label: "Inserir imagem acima", group: "Blocos", keys: ["Alt+Shift+I"] },
  { id: "blockUp", label: "Mover bloco para cima", group: "Blocos", keys: ["Ctrl+Shift+ArrowUp"] },
  { id: "blockDown", label: "Mover bloco para baixo", group: "Blocos", keys: ["Ctrl+Shift+ArrowDown"] },

  // formatação: valem com o cursor num bloco de texto (lá têm prioridade sobre os atalhos do app)
  { id: "fmtBold", label: "Negrito", group: "Formatação", keys: ["Ctrl+B"] },
  { id: "fmtItalic", label: "Itálico", group: "Formatação", keys: ["Ctrl+I"] },
  { id: "fmtStrike", label: "Tachado", group: "Formatação", keys: ["Ctrl+Shift+X"] },
  { id: "fmtUnderline", label: "Sublinhado", group: "Formatação", keys: ["Ctrl+U"] },
  { id: "fmtHighlight", label: "Destaque (marca-texto)", group: "Formatação", keys: ["Ctrl+Shift+H"] },
  { id: "fmtCode", label: "Código no texto", group: "Formatação", keys: ["Ctrl+E"] },
  { id: "fmtCodeBlock", label: "Bloco de código (no texto)", group: "Formatação", keys: ["Ctrl+Alt+E"] },
  { id: "fmtH1", label: "Título 1", group: "Formatação", keys: ["Ctrl+1"] },
  { id: "fmtH2", label: "Título 2", group: "Formatação", keys: ["Ctrl+2"] },
  { id: "fmtH3", label: "Título 3", group: "Formatação", keys: ["Ctrl+3"] },
  { id: "fmtH4", label: "Título 4", group: "Formatação", keys: ["Ctrl+4"] },
  { id: "fmtH5", label: "Título 5", group: "Formatação", keys: ["Ctrl+5"] },
  { id: "fmtH6", label: "Título 6", group: "Formatação", keys: ["Ctrl+6"] },
  { id: "fmtParagraph", label: "Texto normal (tira o título)", group: "Formatação", keys: ["Ctrl+0"] },
  { id: "fmtBullet", label: "Lista com marcadores", group: "Formatação", keys: ["Ctrl+Shift+8"] },
  { id: "fmtNumbered", label: "Lista numerada", group: "Formatação", keys: ["Ctrl+Shift+7"] },
  { id: "fmtTask", label: "Tarefa (caixinha) / marcar como feita", group: "Formatação", keys: ["Ctrl+L"] },
  { id: "fmtQuote", label: "Citação", group: "Formatação", keys: ["Ctrl+Shift+."] },
  { id: "fmtLink", label: "Link [texto](url)", group: "Formatação", keys: ["Ctrl+K"] },
  { id: "fmtWikilink", label: "Link para nota [[…]]", group: "Formatação", keys: ["Ctrl+Shift+K"] },
  { id: "fmtTable", label: "Inserir tabela", group: "Formatação", keys: [] },
  { id: "fmtHr", label: "Inserir linha horizontal", group: "Formatação", keys: [] },
  { id: "fmtClear", label: "Limpar formatação", group: "Formatação", keys: ["Ctrl+Shift+Space"] },
  { id: "toggleFormatBar", label: "Mostrar/esconder a barra de formatação", group: "Formatação", keys: [] },

  { id: "toggleLeft", label: "Mostrar/esconder a barra esquerda", group: "Painéis", keys: ["Ctrl+B"] },
  { id: "toggleRight", label: "Mostrar/esconder o painel direito", group: "Painéis", keys: ["Ctrl+Alt+B"] },
  { id: "toggleTerminal", label: "Mostrar/esconder o terminal", group: "Painéis", keys: ["Ctrl+`", "Ctrl+J"] },
  { id: "focusTree", label: "Focar a árvore de notas (setas para navegar)", group: "Painéis", keys: ["Ctrl+Shift+E"] },
  { id: "panelFiles", label: "Painel direito: Arquivos", group: "Painéis", keys: ["Ctrl+Alt+1"] },
  { id: "panelChanges", label: "Painel direito: Alterações", group: "Painéis", keys: ["Ctrl+Alt+2"] },
  { id: "panelLinks", label: "Painel direito: Links", group: "Painéis", keys: ["Ctrl+Alt+3"] },

  { id: "cardQuestion", label: "Card do Anki: usar a seleção como pergunta", group: "Notas", keys: ["Ctrl+Alt+P"] },
  { id: "cardAnswer", label: "Card do Anki: usar a seleção como resposta", group: "Notas", keys: ["Ctrl+Alt+R"] },
  { id: "generateCards", label: "Gerar cards do Anki desta nota com o Claude", group: "Notas", keys: [] },
  { id: "cards", label: "Cards do Anki (por tag ou pasta)", group: "Navegação", keys: [] },
  { id: "panelGraph", label: "Painel direito: Grafo local", group: "Painéis", keys: ["Ctrl+Alt+4"] },
  { id: "dictate", label: "Ditar (segure e fale; solte para inserir)", group: "Notas", keys: ["Ctrl+Shift+D"] },
  { id: "dictationSettings", label: "Opções do ditado…", group: "App", keys: [] },
  { id: "sync", label: "Sincronização com o GitHub…", group: "App", keys: [] },
  { id: "syncNow", label: "Sincronizar com o GitHub agora", group: "App", keys: ["Ctrl+Alt+S"] },
  { id: "shortcuts", label: "Atalhos de teclado…", group: "App", keys: ["F1", "Ctrl+/"] },
];

/** Atalhos em vigor de um comando (com as trocas feitas em F1). */
export function keysFor(id: string): string[] {
  try {
    const o = JSON.parse(localStorage.getItem("keymap.overrides") ?? "{}") as Record<string, string[]>;
    if (o[id]) return o[id];
  } catch {
    // ignora
  }
  return COMMANDS.find((c) => c.id === id)?.keys ?? [];
}

/** Ação nos blocos da nota (atalhos e menu de contexto). */
export type BlockAction =
  | { action: "insert"; type: "markdown" | "code" | "drawing" | "image"; where: "above" | "below" }
  | { action: "move"; delta: -1 | 1 };

export function runCommand(id: string) {
  window.dispatchEvent(new CustomEvent("notes-lab:cmd", { detail: id }));
}

const CODE_KEYS: Record<string, string> = {
  Backquote: "`", BracketLeft: "[", BracketRight: "]", Slash: "/", Backslash: "\\", Period: ".", Comma: ",",
  Minus: "-", Equal: "=", Semicolon: ";", Quote: "'", IntlRo: "/", IntlBackslash: "\\", Space: "Space",
};

/** "Ctrl+Shift+P" a partir do evento (posição física das teclas; null se for só um modificador). */
export function comboFromEvent(e: KeyboardEvent): string | null {
  if (["Control", "Shift", "Alt", "Meta", "AltGraph", "CapsLock"].includes(e.key)) return null;
  let key: string;
  if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
  else if (/^Numpad\d$/.test(e.code)) key = e.code.slice(6);
  else if (CODE_KEYS[e.code]) key = CODE_KEYS[e.code];
  else key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  const mods = [e.ctrlKey || e.metaKey ? "Ctrl" : "", e.altKey ? "Alt" : "", e.shiftKey ? "Shift" : ""].filter(Boolean);
  return [...mods, key].join("+");
}

const LABELS: Record<string, string> = { ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", PageUp: "PgUp", PageDown: "PgDn" };

export function formatCombo(c: string): string {
  return c
    .split("+")
    .map((p) => LABELS[p] ?? p)
    .join(" ");
}
