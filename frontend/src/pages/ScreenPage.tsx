import { ArrowLeft } from "lucide-react";
import { lazy, Suspense } from "react";
import { useNavigate, useParams } from "react-router";

const VncViewer = lazy(() => import("../components/viewers/VncViewer"));

/** Tela da VM ocupando a área toda. */
export default function ScreenPage() {
  const { envId = "" } = useParams();
  const navigate = useNavigate();
  return (
    <div className="flex h-full flex-col">
      <button onClick={() => navigate(-1)} className="flex items-center gap-1 border-b border-line px-3 py-1.5 text-left text-xs text-faint hover:text-text">
        <ArrowLeft className="size-3.5" /> voltar
      </button>
      <Suspense fallback={<p className="p-4 text-sm text-faint">Carregando…</p>}>
        <VncViewer envId={envId} />
      </Suspense>
    </div>
  );
}
