import { Box, Monitor, X } from "lucide-react";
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

export function StatusDot({ status, className = "" }: { status: EnvStatus; className?: string }) {
  const color =
    status === "running"
      ? "bg-green"
      : status === "stopped"
        ? "bg-edge"
        : status === "error"
          ? "bg-red"
          : "bg-orange animate-pulse";
  return <span className={`inline-block size-2 shrink-0 rounded-full ${color} ${className}`} title={STATUS_LABEL[status]} />;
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
      className="inline-flex items-center gap-1.5 rounded-full border border-line-strong bg-raise/70 py-0.5 pr-2 pl-2 text-xs text-text hover:border-edge hover:text-white"
    >
      <StatusDot status={env.status} />
      <EnvIcon kind={env.kind} className="size-3 text-muted" />
      {env.name}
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
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  footer?: ReactNode;
  /** No alto da tela, como a busca rápida do Obsidian. */
  top?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div
      className={`nl-modal fixed inset-0 z-50 flex justify-center p-6 ${top ? "items-start bg-black/40 pt-[11vh]" : "items-center bg-black/60"}`}
      onMouseDown={onClose}
    >
      <div
        className={`flex max-h-full w-full flex-col rounded-lg border border-line-strong bg-[var(--ob-bg-2)] shadow-2xl ${wide ? "max-w-5xl" : top ? "max-w-2xl" : "max-w-md"}`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex min-w-0 items-center gap-2 border-b border-line px-4 py-2.5">
          <div className="min-w-0 flex-1 truncate text-sm font-medium text-text">{title}</div>
          <button onClick={onClose} className="rounded p-1 text-faint hover:bg-raise hover:text-text">
            <X className="size-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-line px-4 py-2.5">{footer}</div>}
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
        className="fixed z-50 min-w-48 rounded-lg border border-line-strong bg-chrome p-1 text-sm shadow-xl"
      >
        {items.map((it, i) =>
          it === "sep" ? (
            <div key={i} className="my-1 h-px bg-raise" />
          ) : (
            <button
              key={i}
              disabled={it.disabled}
              onClick={() => {
                onClose();
                it.onClick();
              }}
              className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left disabled:opacity-40 ${it.danger ? "text-red hover:bg-red/15" : "text-text hover:bg-raise"}`}
            >
              <span className="flex size-4 items-center justify-center text-faint">{it.icon}</span>
              <span className="flex-1">{it.label}</span>
              {it.hint && <kbd className="ml-6 font-sans text-[11px] text-faint">{it.hint}</kbd>}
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
    primary: "bg-fill text-white hover:bg-accent disabled:bg-accent-soft disabled:text-link",
    subtle: "bg-raise text-text hover:bg-line-strong border border-line-strong disabled:opacity-50",
    ghost: "text-muted hover:text-text hover:bg-raise disabled:opacity-40",
    danger: "text-red hover:bg-red/15 border border-red/30 disabled:opacity-50",
  }[variant];
  const s = size === "sm" ? "h-7 px-2 text-xs gap-1" : "h-8 px-3 text-sm gap-1.5";
  return (
    <button
      className={`inline-flex items-center justify-center rounded-md font-medium transition-colors disabled:cursor-not-allowed ${v} ${s} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="text-muted">{label}</span>
      {children}
      {hint && <span className="text-xs text-faint">{hint}</span>}
    </label>
  );
}

export const inputClass =
  "h-8 rounded-md border border-line-strong bg-chrome px-2 text-sm text-text outline-none focus:border-accent placeholder:text-faint";
