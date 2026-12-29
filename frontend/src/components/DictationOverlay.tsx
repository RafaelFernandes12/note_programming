import { Check, Copy, Loader2, Mic, Settings2, Sparkles, X } from "lucide-react";
import { useEffect, useState } from "react";
import { dictationApi, useDictation, type DictStatus } from "../lib/dictation";
import { errorMessage } from "../lib/api";
import { formatCombo, keysFor } from "../lib/commands";
import { Button, FormRow, Modal, Notice, Toggle } from "./ui";

/** Indicador do ditado no pé da tela: gravando, transcrevendo, limpando e o resultado. */
export default function DictationOverlay() {
  const d = useDictation();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (d.state !== "recording") return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [d.state]);
  const secs = Math.max(0, Math.floor((now - d.startedAt) / 1000));
  const key = keysFor("dictate")[0];

  const pill = "pointer-events-auto flex min-h-10 items-center gap-3 rounded-full border border-line-strong bg-raise py-1.5 pr-2 pl-4 text-[13px] text-text shadow-xl shadow-black/40";
  let body: React.ReactNode = null;
  if (d.state === "starting" || d.state === "recording") {
    body = (
      <div role="status" className={pill}>
        <span className="relative flex size-2.5">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-red opacity-60" />
          <span className="relative inline-flex size-2.5 rounded-full bg-red" />
        </span>
        <span>{d.state === "starting" ? "Ligando o microfone…" : `Ouvindo… ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`}</span>
        <span className="text-[12px] text-faint">{key ? `solte ou aperte ${formatCombo(key)} para inserir · Esc cancela` : "Esc cancela"}</span>
        <button className="rounded-full bg-fill px-3 py-1 text-[12px] font-medium text-white hover:bg-accent" onClick={() => d.toggle("button")}>
          Inserir
        </button>
        <button className="flex size-7 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-text" onClick={d.cancel} title="Cancelar (Esc)" aria-label="Cancelar o ditado">
          <X className="size-4" />
        </button>
      </div>
    );
  } else if (d.state === "transcribing" || d.state === "cleaning") {
    body = (
      <div role="status" className={pill + " pr-4"}>
        {d.state === "cleaning" ? <Sparkles className="size-4 text-link" /> : <Loader2 className="size-4 animate-spin text-muted" />}
        <span>{d.state === "transcribing" ? "Transcrevendo…" : "Limpando com o Claude…"}</span>
      </div>
    );
  } else if (d.error) {
    body = (
      <div className="pointer-events-auto w-[min(560px,90vw)]">
        <Notice tone="red" icon={<Mic className="size-4" />} title="O ditado não funcionou" actions={[{ label: "Opções do ditado", onClick: () => d.setSettingsOpen(true) }, { label: "Fechar", onClick: d.clearMessage }]}>
          {d.error}
        </Notice>
      </div>
    );
  } else if (d.last) {
    const l = d.last;
    body = l.text ? (
      <div role="status" className={pill + " max-w-[min(640px,90vw)]"}>
        {l.inserted ? <Check className="size-4 shrink-0 text-green" /> : <Copy className="size-4 shrink-0 text-muted" />}
        <span className="min-w-0 truncate" title={l.cleaned ? `Ouvido: ${l.raw}` : undefined}>
          {l.inserted ? "Inserido" : "Copiado (não havia onde inserir)"}
          {l.warning ? `. ${l.warning}` : l.cleaned ? "" : ", sem limpeza"}
        </span>
        <button className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-text" onClick={d.clearMessage} aria-label="Fechar">
          <X className="size-4" />
        </button>
      </div>
    ) : (
      <div role="status" className={pill}>
        <Mic className="size-4 text-muted" />
        <span>{l.warning ?? "Nada para inserir."}</span>
        <button className="flex size-7 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-text" onClick={d.clearMessage} aria-label="Fechar">
          <X className="size-4" />
        </button>
      </div>
    );
  }

  return (
    <>
      {body && <div className="pointer-events-none fixed inset-x-0 bottom-12 z-[60] flex justify-center">{body}</div>}
      {d.settingsOpen && <DictationSettings onClose={() => d.setSettingsOpen(false)} />}
    </>
  );
}

const MODEL_HINT: Record<string, string> = {
  tiny: "o mais rápido, erra bastante",
  base: "rápido, erra mais em português",
  small: "rápido, ainda mais com GPU (padrão)",
  medium: "erra um pouco menos, mas é bem mais lento (cerca de 7× numa GTX 1650)",
  "large-v3-turbo": "quase tão bom quanto o large e bem mais rápido; baixa ~1,6 GB na primeira vez",
  "large-v3": "o melhor, mais lento; baixa ~3 GB na primeira vez",
};

/** Opções do ditado: modelo do Whisper, limpeza com o Claude e idioma. */
export function DictationSettings({ onClose }: { onClose: () => void }) {
  const [st, setSt] = useState<DictStatus | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    dictationApi.status().then(setSt, (e) => setError(errorMessage(e)));
  }, []);
  const save = (patch: Partial<DictStatus["config"]>) => {
    if (!st) return;
    const c = { ...st.config, ...patch };
    setSt({ ...st, config: c });
    dictationApi.setOptions(c.model, c.clean, c.language, c.cleanModel).catch((e) => setError(errorMessage(e)));
  };
  const key = keysFor("dictate")[0];
  return (
    <Modal title="Ditado" onClose={onClose} size="lg" footer={<Button onClick={onClose}>Fechar</Button>}>
      <div className="flex flex-col px-6 pt-2 text-[13px]">
        <p className="pb-3 text-[14px] leading-[21px] text-muted">
          {key ? (
            <>
              Segure <b className="font-medium text-text">{formatCombo(key)}</b> e fale; solte para inserir. Um toque rápido liga, outro desliga.
            </>
          ) : (
            "Use o botão de microfone na barra de formatação."
          )}{" "}
          O áudio é transcrito neste computador pelo Whisper. Só o texto vai para o Claude, que tira os “ééé” e “hum”, escreve notação (WA = vermelho) e formata em Markdown quando o texto entra numa nota.
        </p>
        {st && !st.ready && (
          <div className="pb-3">
            <Notice tone="red" icon={<Settings2 className="size-4" />} title="O ditado ainda não pode ser usado">
              {st.problem}
            </Notice>
          </div>
        )}
        {st && (
          <>
            <FormRow label="Modelo do Whisper" hint={MODEL_HINT[st.config.model]}>
              <select className="h-[30px] w-full rounded-[5px] border border-line-strong bg-raise px-2 text-[13px] text-text" value={st.config.model} onChange={(e) => save({ model: e.target.value })} aria-label="Modelo do Whisper">
                {st.models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </FormRow>
            <FormRow label="Limpar com o Claude" hint={st.claude ? "Tira hesitações e autocorreções, escreve notação (WA = vermelho) e formata em Markdown." : "Claude Code não encontrado: o texto entra como foi ouvido."}>
              <Toggle checked={st.config.clean} disabled={!st.claude} onChange={(v) => save({ clean: v })} label="Limpar com o Claude" />
            </FormRow>
            {st.config.clean && st.claude && (
              <FormRow label="Modelo da limpeza" hint={st.config.cleanModel === "sonnet" ? "Mais fiel ao que você disse; 2 a 5 s (padrão)." : "Mais rápido; às vezes erra siglas e notação."}>
                <select className="h-[30px] w-full rounded-[5px] border border-line-strong bg-raise px-2 text-[13px] text-text" value={st.config.cleanModel} onChange={(e) => save({ cleanModel: e.target.value })} aria-label="Modelo da limpeza">
                  <option value="sonnet">Claude Sonnet (esforço médio)</option>
                  <option value="haiku">Claude Haiku (esforço médio)</option>
                </select>
              </FormRow>
            )}
            <FormRow label="Idioma" hint="Fixar o idioma acerta mais que detectar sozinho.">
              <select className="h-[30px] w-full rounded-[5px] border border-line-strong bg-raise px-2 text-[13px] text-text" value={st.config.language} onChange={(e) => save({ language: e.target.value })} aria-label="Idioma">
                <option value="pt">Português</option>
                <option value="en">Inglês</option>
                <option value="es">Espanhol</option>
                <option value="">Detectar</option>
              </select>
            </FormRow>
            <p className="border-t border-line py-3 text-[12px] leading-[17px] text-muted">
              Gravação: {st.recorder ?? "nenhum programa"} · Whisper: {st.python ?? "não encontrado"}
              {st.device ? ` · rodando em ${st.device === "cuda" ? "GPU" : "processador"}` : ""}
            </p>
          </>
        )}
        {error && <p className="pb-3 text-red">{error}</p>}
      </div>
    </Modal>
  );
}
