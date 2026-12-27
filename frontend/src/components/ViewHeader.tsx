import { ArrowLeft, ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { formatCombo } from "../lib/commands";
import { useTabs } from "../lib/tabs";

/** Cabeçalho da visualização (como o do Obsidian): voltar/avançar, caminho e ações. */
export default function ViewHeader({
  crumbs = [],
  title,
  right,
  nav = true,
  navOverride,
}: {
  crumbs?: string[];
  title: ReactNode;
  right?: ReactNode;
  nav?: boolean;
  /** Histórico de outro grupo de abas (o dividido); padrão: as abas principais. */
  navOverride?: { back: () => void; forward: () => void; canBack: boolean; canForward: boolean };
}) {
  const tabs = useTabs();
  const t = navOverride ?? tabs;
  return (
    <div className="flex h-10 shrink-0 items-center gap-1 px-2 text-sm">
      {nav && (
        <>
          <button className="ob-icon p-1" onClick={t.back} disabled={!t.canBack} title={`Voltar (${formatCombo("Alt+ArrowLeft")})`}>
            <ArrowLeft className="size-4" />
          </button>
          <button className="ob-icon p-1" onClick={t.forward} disabled={!t.canForward} title={`Avançar (${formatCombo("Alt+ArrowRight")})`}>
            <ArrowRight className="size-4" />
          </button>
        </>
      )}
      <div className="flex min-w-0 flex-1 items-center justify-center gap-1 truncate px-2 text-[13px]">
        {crumbs.map((c, i) => (
          <span key={i} className="flex shrink-0 items-center gap-1" style={{ color: "var(--ob-faint)" }}>
            {c}
            <span>/</span>
          </span>
        ))}
        <span className="truncate" style={{ color: "var(--ob-text)" }}>
          {title}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">{right}</div>
    </div>
  );
}
