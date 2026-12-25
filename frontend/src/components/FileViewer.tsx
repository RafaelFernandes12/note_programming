import { EditorView } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";
import { notesTheme } from "../lib/cmTheme";
import { Loader2, SquareTerminal } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { errorMessage, filesApi } from "../lib/api";
import { languageExtension, languageForPath } from "../lib/cm";
import { useData } from "../lib/data";
import type { FileContent } from "../lib/types";
import { dirname } from "./EnvFileTree";
import { Button, Modal } from "./ui";

/** Mostra (só leitura) um arquivo de dentro do ambiente. */
export default function FileViewer({ envId, path, onClose }: { envId: string; path: string; onClose: () => void }) {
  const { openTerminal } = useData();
  const [file, setFile] = useState<FileContent | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setFile(null);
    setError("");
    filesApi.read(envId, path).then(setFile, (e) => setError(errorMessage(e)));
  }, [envId, path]);

  const extensions = useMemo(() => [...languageExtension(languageForPath(path)), EditorView.editable.of(false)], [path]);

  return (
    <Modal
      wide
      title={<code className="font-mono text-[14px] font-normal">{path}</code>}
      onClose={onClose}
      footer={
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            openTerminal(envId, dirname(path));
            onClose();
          }}
        >
          <SquareTerminal className="size-3.5" /> Terminal nesta pasta
        </Button>
      }
    >
      {error ? (
        <p className="px-6 py-4 text-[13px] text-red">{error}</p>
      ) : !file ? (
        <p className="flex items-center gap-2 px-6 py-4 text-[13px] text-muted">
          <Loader2 className="size-4 animate-spin" /> Lendo…
        </p>
      ) : file.binary ? (
        <p className="px-6 py-4 text-[13px] text-muted">Arquivo binário (não dá para mostrar como texto).</p>
      ) : (
        <div className="px-6 py-3">
          {file.truncated && <p className="pb-2 text-[12px] text-orange">Mostrando só os primeiros 256 KB.</p>}
          <CodeMirror value={file.text} theme={notesTheme} extensions={extensions} basicSetup={{ highlightActiveLine: false, highlightActiveLineGutter: false, foldGutter: false, syntaxHighlighting: false }} />
        </div>
      )}
    </Modal>
  );
}
