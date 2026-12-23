import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";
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
      title={<code className="text-xs">{path}</code>}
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
        <p className="p-4 text-sm text-red-400">{error}</p>
      ) : !file ? (
        <p className="flex items-center gap-2 p-4 text-sm text-zinc-500">
          <Loader2 className="size-4 animate-spin" /> Lendo…
        </p>
      ) : file.binary ? (
        <p className="p-4 text-sm text-zinc-400">Arquivo binário (não dá para mostrar como texto).</p>
      ) : (
        <div className="text-[13px]">
          {file.truncated && <p className="border-b border-zinc-800 px-4 py-1.5 text-xs text-amber-300/80">Mostrando só os primeiros 256 KB.</p>}
          <CodeMirror value={file.text} theme={oneDark} extensions={extensions} basicSetup={{ highlightActiveLine: false, foldGutter: false }} />
        </div>
      )}
    </Modal>
  );
}
