import { Box, ChevronDown, Monitor, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { Environment, EnvStatus } from "../lib/types";

export const STATUS_LABEL: Record<EnvStatus, string> = {
  stopped: "desligado",
  running: "rodando",
  booting: "dando boot",
  provisioning: "preparando",
  starting: "ligando",
  stopping: "desligando",
  deleting: "excluindo",
  error: "erro",
};

export type StatusShape = "on" | "boot" | "off" | "err";

export function statusShape(status: EnvStatus): StatusShape {
  return status === "running" ? "on" : status === "stopped" ? "off" : status === "error" ? "err" : "boot";
}

/**
 * Estado do ambiente: a forma muda junto com a cor (cheio = ligado, meio = ligando
 * ou desligando, anel = desligado, X = erro), para dar para ler sem depender da cor.
 */
export function StatusDot({ status, className = "", label }: { status: EnvStatus; className?: string; label?: string }) {
  const shape = statusShape(status);
  const title = label ?? STATUS_LABEL[status];
  if (shape === "on")
    return (
      <svg width="10" height="10" viewBox="0 0 12 12" className={`shrink-0 ${className}`} role="img" aria-label={title}>
        <title>{title}</title>
        <circle cx="6" cy="6" r="4.5" fill="var(--color-green)" />
      </svg>
    );
  if (shape === "err")
    return (
      <svg width="12" height="12" viewBox="0 0 12 12" className={`shrink-0 ${className}`} role="img" aria-label={title}>
        <title>{title}</title>
        <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" stroke="var(--color-red)" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  if (shape === "boot")
    return (
      <svg width="9" height="9" viewBox="0 0 12 12" className={`shrink-0 animate-pulse ${className}`} role="img" aria-label={title}>
        <title>{title}</title>
        <circle cx="6" cy="6" r="4" fill="none" stroke="var(--color-orange)" strokeWidth="1.6" />
        <path d="M6 2a4 4 0 0 0 0 8z" fill="var(--color-orange)" />
      </svg>
    );
  return (
    <svg width="9" height="9" viewBox="0 0 12 12" className={`shrink-0 ${className}`} role="img" aria-label={title}>
      <title>{title}</title>
      <circle cx="6" cy="6" r="4" fill="none" stroke="var(--color-faint)" strokeWidth="1.6" />
    </svg>
  );
}

/** "Container", "VM" ou "VirtualBox". */
export function kindLabel(env: Pick<Environment, "kind">): string {
  return env.kind === "container" ? "Container" : env.kind === "vbox" ? "VirtualBox" : "VM";
}

export function EnvIcon({ kind, className = "size-3.5" }: { kind: Environment["kind"]; className?: string }) {
  return kind === "container" ? <Box className={className} /> : <Monitor className={className} />;
}

export function EnvChip({ env, onClick, title }: { env: Environment; onClick?: () => void; title?: string }) {
  return (
    <button
      onClick={onClick}
      title={title ?? `${kindLabel(env)} · ${env.kind === "vbox" ? env.vboxName : env.image}`}
      className="inline-flex h-[26px] items-center gap-[7px] rounded-[5px] bg-hover px-[9px] text-[14px] text-text hover:bg-raise"
    >
      <EnvIcon kind={env.kind} className="size-3.5 text-muted" />
      {env.name}
      {onClick && <ChevronDown className="size-3.5 text-muted" />}
    </button>
  );
}

/** Janela modal simples (Esc fecha). */
export function Modal({
  title,
  onClose,
  children,
  wide,
  footer,
  top,
  size,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  footer?: ReactNode;
  /** No alto da tela, como a busca rápida do Obsidian. */
  top?: boolean;
  /** lg: 640 px, xl: 680 px (formulários). */
  size?: "lg" | "xl";
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div
      className={`nl-modal fixed inset-0 z-50 flex justify-center bg-veil p-6 ${top ? "items-start pt-[11vh]" : "items-center"}`}
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className={`flex max-h-full w-full flex-col rounded-xl border border-line-strong bg-bg shadow-2xl shadow-black/50 ${wide ? "max-w-5xl" : top ? "max-w-2xl" : size === "lg" ? "max-w-[640px]" : size === "xl" ? "max-w-[680px]" : "max-w-md"}`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex min-w-0 items-center gap-2 px-6 pt-5 pb-1">
          <div className="min-w-0 flex-1 truncate text-[18px] leading-6 font-semibold text-text">{title}</div>
          <button onClick={onClose} aria-label="Fechar" className="ob-icon -mr-2">
            <X className="size-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto">{children}</div>
        {footer && <div className="flex items-center justify-end gap-2 px-6 pt-3.5 pb-5">{footer}</div>}
      </div>
    </div>
  );
}

export type MenuItem =
  | { label: ReactNode; icon?: ReactNode; onClick: () => void; danger?: boolean; disabled?: boolean; hint?: string }
  | "sep";

/** Menu flutuante na posição (x, y), usado como menu de contexto. */
export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    setPos({ x: Math.min(x, window.innerWidth - r.width - 8), y: Math.min(y, window.innerHeight - r.height - 8) });
  }, [x, y]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <>
      <div className="fixed inset-0 z-40" onMouseDown={onClose} onContextMenu={(e) => (e.preventDefault(), onClose())} />
      <div
        ref={ref}
        style={{ left: pos.x, top: pos.y }}
        role="menu"
        className="fixed z-50 min-w-56 rounded-lg border border-line-strong bg-chrome p-1.5 text-[13px] shadow-xl shadow-black/40"
      >
        {items.map((it, i) =>
          it === "sep" ? (
            <div key={i} className="flex h-[9px] items-center px-0.5"><div className="h-px flex-1 bg-line" /></div>
          ) : (
            <button
              key={i}
              disabled={it.disabled}
              onClick={() => {
                onClose();
                it.onClick();
              }}
              role="menuitem"
              className={`flex h-7 w-full items-center gap-2.5 rounded px-2 text-left disabled:opacity-40 ${it.danger ? "text-red hover:bg-red-soft focus-visible:bg-red-soft" : "text-text hover:bg-hover focus-visible:bg-hover"}`}
            >
              <span className={`flex size-4 items-center justify-center ${it.danger ? "text-red" : "text-muted"}`}>{it.icon}</span>
              <span className="flex-1">{it.label}</span>
              {it.hint && <kbd className="ml-6 font-sans text-[12px] text-faint">{it.hint}</kbd>}
            </button>
          ),
        )}
      </div>
    </>
  );
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "ghost" | "danger" | "subtle";
  size?: "sm" | "md";
  children: ReactNode;
};

export function Button({ variant = "subtle", size = "md", className = "", children, ...rest }: BtnProps) {
  const v = {
    primary: "bg-fill font-medium text-white hover:bg-accent disabled:opacity-50",
    subtle: "bg-raise text-text hover:bg-line-strong disabled:opacity-50",
    ghost: "text-muted hover:text-text hover:bg-hover disabled:opacity-40",
    danger: "bg-raise text-red hover:bg-red-soft disabled:opacity-50",
  }[variant];
  const s = size === "sm" ? "h-7 px-2.5 text-[12px] gap-1" : "h-[30px] px-3 text-[13px] gap-1.5";
  return (
    <button
      className={`inline-flex shrink-0 items-center justify-center rounded-[5px] whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed ${v} ${s} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

/** Chave liga/desliga (40×22). */
export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`flex h-[22px] w-10 shrink-0 items-center rounded-full px-0.5 transition-colors disabled:opacity-50 ${checked ? "justify-end bg-accent" : "justify-start bg-edge"}`}
    >
      <span className="size-[18px] rounded-full bg-white" />
    </button>
  );
}

/** Escolha entre opções (abas pequenas), como "VM do VirtualBox | Container". */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: ReactNode; icon?: ReactNode; disabled?: boolean; title?: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div role="tablist" className="flex w-fit items-center gap-[3px] self-start rounded-[7px] bg-raise p-[3px]">
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={value === o.value}
          disabled={o.disabled}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={`flex h-7 items-center gap-[7px] rounded-[5px] px-3 text-[13px] whitespace-nowrap disabled:opacity-40 ${value === o.value ? "bg-edge font-medium text-text" : "text-muted hover:text-text"}`}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Aviso dentro da nota (erro ao salvar, arquivo mudou fora do app, ambiente que não existe). */
export function Notice({
  tone = "orange",
  icon,
  title,
  children,
  actions,
}: {
  tone?: "red" | "orange";
  icon?: ReactNode;
  title: ReactNode;
  children?: ReactNode;
  actions?: { label: string; onClick: () => void }[];
}) {
  return (
    <div role={tone === "red" ? "alert" : "status"} className={`flex items-start gap-2.5 rounded-lg px-3.5 py-3 ${tone === "red" ? "bg-red-soft" : "bg-orange-soft"}`}>
      {icon && <span className={`mt-px shrink-0 ${tone === "red" ? "text-red" : "text-orange"}`}>{icon}</span>}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="text-[13px] leading-[18px] font-semibold text-text">{title}</div>
        {children && <div className="text-[13px] leading-[19px] text-muted">{children}</div>}
        {actions && actions.length > 0 && (
          <div className="flex flex-wrap items-center gap-4 pt-1">
            {actions.map((a) => (
              <button key={a.label} onClick={a.onClick} className="text-[13px] leading-[18px] text-link hover:underline">
                {a.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: ReactNode; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5 text-[13px]">
      <span className="text-text">{label}</span>
      {children}
      {error ? <span className="text-[12px] text-red">{error}</span> : hint && <span className="text-[12px] text-faint">{hint}</span>}
    </label>
  );
}

/** Linha de formulário do design: rótulo e explicação à esquerda, controle à direita. */
export function FormRow({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center gap-6 border-t border-line py-3.5">
      <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <div className="text-[15px] leading-5 text-text">{label}</div>
        {hint && <div className="text-[12px] leading-[17px] text-muted">{hint}</div>}
      </div>
      <div className="flex w-[min(260px,50%)] shrink-0 justify-end">{children}</div>
    </div>
  );
}

export const inputClass =
  "h-[30px] rounded-[5px] border border-line-strong bg-raise px-2 text-[13px] text-text outline-none focus:border-accent placeholder:text-faint aria-invalid:border-red";

/** Cabeçalho de uma vista do painel (36px): título e ações. */
export function PanelHeader({ title, children }: { title: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="flex h-9 shrink-0 items-center gap-0.5 pr-1.5 pl-3.5">
      <h2 className="min-w-0 flex-1 truncate text-[13px] leading-[18px] font-medium text-text">{title}</h2>
      {children}
    </div>
  );
}

