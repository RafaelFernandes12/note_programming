// Cards do Anki: ficam na própria nota, numa cerca ```anki legível:
//
//   P: Quantos passos tem o handshake do TCP?
//   R: Três: `SYN`, `SYN-ACK` e `ACK`.
//   ^c-a1b2c3
//
// P é a pergunta, R a resposta (as duas podem ter várias linhas e Markdown) e
// ^c-… é o id estável, que vira o guid no Anki (reexportar atualiza o card).
import * as CardsSvc from "../../wailsjs/go/cards/Service";
import type { Block, Note } from "./types";

export interface FlashCard {
  id: string;
  front: string;
  back: string;
}

export interface ExportCard extends FlashCard {
  source: string;
  tags: string[];
}

export const newCardId = () => "c-" + Math.random().toString(16).slice(2, 8);

const START = /^(P|Q):\s?(.*)$/;
const ANSWER = /^(R|A):\s?(.*)$/;
const ID = /^\^(c-[\w-]+)\s*$/;
const FENCE = /^\s*(```|~~~)/;

export function parseCards(content: string): FlashCard[] {
  const out: FlashCard[] = [];
  let cur: { front: string[]; back: string[]; id: string } | null = null;
  let mode: "front" | "back" | null = null;
  let inFence = false;
  const push = () => {
    if (cur && (cur.front.join("\n").trim() || cur.back.join("\n").trim())) {
      out.push({ id: cur.id || newCardId(), front: cur.front.join("\n").trim(), back: cur.back.join("\n").trim() });
    }
    cur = null;
    mode = null;
  };
  for (const line of content.split("\n")) {
    if (!inFence) {
      let m = line.match(START);
      if (m && mode !== "front") {
        push();
        cur = { front: [m[2]], back: [], id: "" };
        mode = "front";
        continue;
      }
      m = line.match(ANSWER);
      if (m && cur && mode === "front") {
        cur.back.push(m[2]);
        mode = "back";
        continue;
      }
      m = line.match(ID);
      if (m && cur) {
        cur.id = m[1];
        push();
        continue;
      }
    }
    if (FENCE.test(line)) inFence = !inFence;
    if (cur && mode) (mode === "front" ? cur.front : cur.back).push(line);
  }
  push();
  return out;
}

export function serializeCards(cards: FlashCard[]): string {
  return cards
    .map((c) => `P: ${c.front.trim()}\nR: ${c.back.trim()}\n^${c.id || newCardId()}`)
    .join("\n\n");
}

/** Todos os cards da nota (pode haver mais de um bloco de cards). */
export function cardsOfNote(note: Pick<Note, "blocks">): FlashCard[] {
  return note.blocks.filter((b) => b.type === "cards").flatMap((b) => parseCards(b.content));
}

/** O texto da nota que o Claude lê para criar cards (texto e código, sem os cards). */
export function noteTextForCards(blocks: Block[]): string {
  return blocks
    .filter((b) => b.type === "markdown" || b.type === "code")
    .map((b) => (b.type === "code" ? "```" + (b.language ?? "") + "\n" + b.content + "\n```" : b.content))
    .filter((t) => t.trim())
    .join("\n\n");
}

/**
 * Junta cards a um bloco de cards da nota (o último; cria um no fim se não houver).
 * Devolve os blocos novos e o id do bloco usado.
 */
export function addCardsToBlocks(blocks: Block[], add: (cards: FlashCard[]) => FlashCard[], newBlockId: () => string): { blocks: Block[]; blockId: string } {
  const idx = blocks.map((b) => b.type).lastIndexOf("cards");
  if (idx < 0) {
    const id = newBlockId();
    return { blocks: [...blocks, { id, type: "cards", content: serializeCards(add([])) }], blockId: id };
  }
  const b = blocks[idx];
  const next = [...blocks];
  next[idx] = { ...b, content: serializeCards(add(parseCards(b.content))) };
  return { blocks: next, blockId: b.id };
}

export const cardsApi = {
  generate: (req: { title: string; tags: string[]; content: string; existing: { front: string; back: string }[]; focus?: string }) =>
    CardsSvc.Generate({ focus: "", ...req } as never) as Promise<{ front: string; back: string }[]>,
  export: (deck: string, format: "apkg" | "txt", cards: ExportCard[]) => CardsSvc.Export({ deck, format, cards } as never) as Promise<string>,
};

/** Nome de baralho a partir de uma tag ou pasta ("redes/tcp" → "redes::tcp", a hierarquia do Anki). */
export const deckName = (s: string) => s.replace(/^#/, "").split("/").filter(Boolean).join("::");
