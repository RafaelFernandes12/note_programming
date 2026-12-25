import { MoreHorizontal, Power, RefreshCw, Server } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { useNavigate, useParams } from "react-router";
import ViewHeader from "../components/ViewHeader";
import { ContextMenu, StatusDot, STATUS_LABEL } from "../components/ui";
import { envApi } from "../lib/api";
import { useData } from "../lib/data";

const VncViewer = lazy(() => import("../components/viewers/VncViewer"));

/** Tela da VM ocupando a área toda. */
export default function ScreenPage() {
  const { envId = "" } = useParams();
  const { envById } = useData();
  const env = envById.get(envId);
  const navigate = useNavigate();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <ViewHeader
        crumbs={["Ambientes"]}
        title={`Tela de ${env?.name ?? "VM"}`}
        right={
          <button className="ob-icon" title="Mais opções" aria-label="Mais opções" onClick={(e) => setMenu({ x: e.clientX - 200, y: e.clientY + 12 })}>
            <MoreHorizontal className="size-4" />
          </button>
        }
      />
      <Suspense fallback={<p className="p-6 text-[13px] text-muted">Carregando…</p>}>
        <VncViewer envId={envId} />
      </Suspense>
      {env && (
        <div className="pointer-events-none absolute right-0 bottom-0 flex h-[27px] items-center gap-1.5 rounded-tl-lg border-t border-l border-line bg-chrome px-3.5 text-[12px] text-muted">
          <StatusDot status={env.status} /> {env.name} {env.status === "running" ? "ligada" : STATUS_LABEL[env.status]}
        </div>
      )}
      {menu && env && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { label: "Ambientes", icon: <Server className="size-3.5" />, onClick: () => navigate("/envs") },
            env.status === "stopped"
              ? { label: "Ligar", icon: <RefreshCw className="size-3.5" />, onClick: () => envApi.start(env.id) }
              : { label: "Desligar", icon: <Power className="size-3.5" />, onClick: () => envApi.stop(env.id) },
          ]}
        />
      )}
    </div>
  );
}
