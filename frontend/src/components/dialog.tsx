// Diálogos de confirmação e de texto que funcionam como promessas, sem depender
// de window.confirm/prompt (que nem sempre existem no webview do Wails).
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { notesApi } from "../lib/api";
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
          <Button autoFocus className="focus:outline focus:outline-1 focus:-outline-offset-1 focus:outline-accent" onClick={cancel}>
            Cancelar
          </Button>
          <Button variant={o.danger ? "danger" : "primary"} onClick={() => done({ ok: true, checked })}>
            {o.confirmLabel ?? "Confirmar"}
          </Button>
        </>
      }
    >
      <div className="space-y-2 px-6 pt-2 pb-1 text-[14px] leading-[21px] text-muted">
        {o.message}
        {o.checkbox && (
          <label className="flex items-center gap-2 text-text">
            <input type="checkbox" className="accent-accent" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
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
          <Button onClick={() => p.done(null)}>
            Cancelar
          </Button>
          <Button variant="primary" disabled={!v.trim()} onClick={() => p.done(v.trim())}>
            OK
          </Button>
        </>
      }
    >
      <div className="px-6 pt-2 pb-1">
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

/** Confirmação de excluir nota, dizendo quantas notas apontam para ela. */
export async function confirmDeleteNote(id: string, title: string): Promise<boolean> {
  let links = 0;
  try {
    links = (await notesApi.backlinks(id)).length;
  } catch {
    // sem contagem: pergunta do mesmo jeito
  }
  const { ok } = await confirmDialog({
    title: `Excluir ${title}?`,
    message: (
      <>
        {links > 0 && (
          <p>{links === 1 ? "1 nota aponta para ela, e esse link vai ficar sem destino." : `${links} notas apontam para ela, e esses links vão ficar sem destino.`}</p>
        )}
        <p>Não dá para desfazer.</p>
      </>
    ),
    confirmLabel: "Excluir nota",
    danger: true,
  });
  return ok;
}
