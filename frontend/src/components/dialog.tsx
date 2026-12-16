// Diálogos de confirmação e de texto que funcionam como promessas, sem depender
// de window.confirm/prompt (que nem sempre existem no webview do Wails).
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Button, inputClass, Modal } from "./ui";

interface ConfirmOptions {
  title: string;
  message?: React.ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  checkbox?: { label: string; checked: boolean };
}

function mount<T>(render: (done: (v: T) => void) => React.ReactNode): Promise<T> {
  return new Promise((resolve) => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const done = (v: T) => {
      root.unmount();
      host.remove();
      resolve(v);
    };
    root.render(render(done));
  });
}

/** Pergunta sim/não. Com checkbox, devolve também se ela ficou marcada. */
export function confirmDialog(o: ConfirmOptions): Promise<{ ok: boolean; checked: boolean }> {
  return mount((done) => <Confirm o={o} done={done} />);
}

function Confirm({ o, done }: { o: ConfirmOptions; done: (v: { ok: boolean; checked: boolean }) => void }) {
  const [checked, setChecked] = useState(o.checkbox?.checked ?? false);
  const cancel = () => done({ ok: false, checked });
  return (
    <Modal
      title={o.title}
      onClose={cancel}
      footer={
        <>
          <Button variant="ghost" onClick={cancel}>
            Cancelar
          </Button>
          <Button autoFocus variant={o.danger ? "danger" : "primary"} onClick={() => done({ ok: true, checked })}>
            {o.confirmLabel ?? "Confirmar"}
          </Button>
        </>
      }
    >
      <div className="space-y-3 px-4 py-3 text-sm text-zinc-300">
        {o.message}
        {o.checkbox && (
          <label className="flex items-center gap-2 text-zinc-200">
            <input type="checkbox" className="accent-violet-500" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
            {o.checkbox.label}
          </label>
        )}
      </div>
    </Modal>
  );
}

/** Pede um texto (ex.: nome de pasta). Devolve null se cancelado. */
export function promptDialog(title: string, initial = "", placeholder = ""): Promise<string | null> {
  return mount((done) => <Prompt title={title} initial={initial} placeholder={placeholder} done={done} />);
}

function Prompt(p: { title: string; initial: string; placeholder: string; done: (v: string | null) => void }) {
  const [v, setV] = useState(p.initial);
  return (
    <Modal
      title={p.title}
      onClose={() => p.done(null)}
      footer={
        <>
          <Button variant="ghost" onClick={() => p.done(null)}>
            Cancelar
          </Button>
          <Button variant="primary" disabled={!v.trim()} onClick={() => p.done(v.trim())}>
            OK
          </Button>
        </>
      }
    >
      <div className="px-4 py-3">
        <input
          autoFocus
          className={`${inputClass} w-full`}
          value={v}
          placeholder={p.placeholder}
          onChange={(e) => setV(e.target.value)}
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => e.key === "Enter" && v.trim() && p.done(v.trim())}
        />
      </div>
    </Modal>
  );
}
