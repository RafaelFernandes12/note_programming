// A nota aberta na área principal, para o que fica fora dela: painel direito
// (global, como no Obsidian) e barra de status. Valor e setter ficam em
// contextos separados: quem só publica não re-renderiza a cada tecla.
import { createContext, useContext, useState, type ReactNode } from "react";
import type { AsideContext } from "../components/NoteEditor";

const Value = createContext<AsideContext | null>(null);
const Setter = createContext<(v: AsideContext | null) => void>(() => {});

/** Grupo de abas com o foco (o último clicado): é a nota dele que o painel direito mostra. */
export type Pane = "main" | "split";
const PaneCtx = createContext<[Pane, (p: Pane) => void]>(["main", () => {}]);

export function ActiveNoteProvider({ children }: { children: ReactNode }) {
  const [v, setV] = useState<AsideContext | null>(null);
  const pane = useState<Pane>("main");
  return (
    <PaneCtx.Provider value={pane}>
      <Setter.Provider value={setV}>
        <Value.Provider value={v}>{children}</Value.Provider>
      </Setter.Provider>
    </PaneCtx.Provider>
  );
}

export const useActivePane = () => useContext(PaneCtx);

export const useActiveNote = () => useContext(Value);
export const useSetActiveNote = () => useContext(Setter);
