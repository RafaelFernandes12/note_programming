import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, type SimulationNodeDatum } from "d3-force";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { ChevronDown, Crosshair, MoreHorizontal, Search, X } from "lucide-react";
import ViewHeader from "../components/ViewHeader";
import { ContextMenu, Toggle } from "../components/ui";
import { useTabs } from "../lib/tabs";
import { notesApi } from "../lib/api";
import { useData, usePersistent } from "../lib/data";
import type { Graph } from "../lib/types";

interface Node extends SimulationNodeDatum {
  id: string;
  title: string;
  envId?: string;
  ghost: boolean;
  degree: number;
}
interface Link {
  source: Node;
  target: Node;
}

export default function GraphPage() {
  const { notes, envs } = useData();
  const tabs = useTabs();
  const envColor = useMemo(() => new Map(envs.map((e, i) => [e.id, PALETTE[i % PALETTE.length]])), [envs]);
  const [filter, setFilter] = useState("");
  const [showGhosts, setShowGhosts] = usePersistent("graph.ghosts", true);
  const [panel, setPanel] = usePersistent("graph.panel", { filters: true, envs: true });
  const [hiddenEnvs, setHiddenEnvs] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const current = tabs.recentNotes()[0];
  const navigate = useNavigate();
  const [graph, setGraph] = useState<Graph | null>(null);
  const [, setTick] = useState(0);
  const [hover, setHover] = useState<string | null>(null);
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const svgRef = useRef<SVGSVGElement>(null);
  const simRef = useRef<ReturnType<typeof forceSimulation<Node>> | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(svgRef.current!);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    notesApi.graph().then(setGraph);
  }, [notes]);

  const { nodes, links } = useMemo(() => {
    if (!graph) return { nodes: [] as Node[], links: [] as Link[] };
    const prev = new Map((simRef.current?.nodes() ?? []).map((n) => [n.id, n]));
    const f = filter.trim().toLowerCase();
    const keep = (n: Graph["nodes"][number]) =>
      (showGhosts || !n.ghost) && (!f || n.title.toLowerCase().includes(f)) && (n.ghost || !hiddenEnvs.has(n.envId ?? ""));
    const nodes: Node[] = graph.nodes.filter(keep).map((n) => ({ ...n, degree: 0, x: prev.get(n.id)?.x, y: prev.get(n.id)?.y }));
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const links: Link[] = [];
    for (const e of graph.edges) {
      const s = byId.get(e.source);
      const t = byId.get(e.target);
      if (s && t) {
        links.push({ source: s, target: t });
        s.degree++;
        t.degree++;
      }
    }
    return { nodes, links };
  }, [graph, filter, showGhosts, hiddenEnvs]);

  useEffect(() => {
    const sim = forceSimulation<Node>(nodes)
      .force("charge", forceManyBody().strength(-380))
      .force("link", forceLink<Node, Link>(links).distance(130).strength(0.5))
      .force("center", forceCenter(0, 0))
      .force("collide", forceCollide<Node>().radius((n) => radius(n) + 26))
      .on("tick", () => setTick((t) => t + 1));
    simRef.current = sim;
    return () => {
      sim.stop();
    };
  }, [nodes, links]);

  const neighbors = useMemo(() => {
    if (!hover) return null;
    const set = new Set([hover]);
    for (const l of links) {
      if (l.source.id === hover) set.add(l.target.id);
      if (l.target.id === hover) set.add(l.source.id);
    }
    return set;
  }, [hover, links]);

  // pan com o fundo, zoom com a roda
  const onWheel = (e: React.WheelEvent) => {
    const rect = svgRef.current!.getBoundingClientRect();
    const mx = e.clientX - rect.left - rect.width / 2;
    const my = e.clientY - rect.top - rect.height / 2;
    const k = Math.min(4, Math.max(0.2, view.k * (e.deltaY < 0 ? 1.1 : 0.9)));
    setView((v) => ({ k, x: mx - ((mx - v.x) * k) / v.k, y: my - ((my - v.y) * k) / v.k }));
  };

  const dragBackground = (e: React.MouseEvent) => {
    if (e.target !== svgRef.current) return;
    const sx = e.clientX;
    const sy = e.clientY;
    const start = view;
    const move = (ev: MouseEvent) => setView({ ...start, x: start.x + ev.clientX - sx, y: start.y + ev.clientY - sy });
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const dragNode = (e: React.MouseEvent, n: Node) => {
    e.stopPropagation();
    const sx = e.clientX;
    const sy = e.clientY;
    let moved = false;
    const sim = simRef.current!;
    sim.alphaTarget(0.3).restart();
    n.fx = n.x;
    n.fy = n.y;
    const ox = n.x ?? 0;
    const oy = n.y ?? 0;
    const move = (ev: MouseEvent) => {
      moved = moved || Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) > 3;
      n.fx = ox + (ev.clientX - sx) / view.k;
      n.fy = oy + (ev.clientY - sy) / view.k;
    };
    const up = async () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      sim.alphaTarget(0);
      n.fx = n.fy = null;
      if (!moved) {
        if (n.ghost) {
          // cria no ambiente/pasta de uma nota que aponta para ela
          const from = links.find((l) => l.target.id === n.id)?.source.id ?? "";
          const created = await notesApi.open(n.title, from);
          navigate(`/note/${created.id}`);
        } else navigate(`/note/${n.id}`);
      }
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const counts = new Map<string, number>();
  for (const n of graph?.nodes ?? []) if (!n.ghost && n.envId) counts.set(n.envId, (counts.get(n.envId) ?? 0) + 1);
  const realNotes = (graph?.nodes ?? []).filter((n) => !n.ghost).length;

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <ViewHeader
        title="Grafo"
        right={
          <button className="ob-icon" title="Mais opções" aria-label="Mais opções" onClick={(e) => setMenu({ x: e.clientX - 220, y: e.clientY + 12 })}>
            <MoreHorizontal className="size-4" />
          </button>
        }
      />
      <div className="relative min-h-0 flex-1">
      <div className="absolute top-3 right-4 z-10 flex w-60 flex-col rounded-lg border border-line bg-chrome px-3 pt-1.5 pb-3">
        <button className="flex h-[30px] items-center gap-1.5 text-left text-[13px] font-medium text-text" onClick={() => setPanel((p) => ({ ...p, filters: !p.filters }))} aria-expanded={panel.filters}>
          <ChevronDown className={`size-3.5 text-muted transition-transform ${panel.filters ? "" : "-rotate-90"}`} /> Filtros
        </button>
        {panel.filters && (
          <>
            <label className="flex h-[30px] items-center gap-1.5 rounded-[5px] border border-line-strong bg-raise px-2 focus-within:border-accent">
              <Search className="size-3.5 shrink-0 text-muted" />
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filtrar notas"
                aria-label="Filtrar notas"
                className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-text outline-none placeholder:text-faint"
              />
            </label>
            <div className="flex h-9 items-center gap-2">
              <span className="flex-1 text-[13px] text-muted">Notas ainda não criadas</span>
              <Toggle checked={showGhosts} onChange={setShowGhosts} label="Mostrar notas ainda não criadas" />
            </div>
          </>
        )}
        <button className="flex h-[30px] items-center gap-1.5 border-t border-line text-left text-[13px] font-medium text-text" onClick={() => setPanel((p) => ({ ...p, envs: !p.envs }))} aria-expanded={panel.envs}>
          <ChevronDown className={`size-3.5 text-muted transition-transform ${panel.envs ? "" : "-rotate-90"}`} /> Ambientes
        </button>
        {panel.envs &&
          envs.map((e) => {
            const hidden = hiddenEnvs.has(e.id);
            return (
              <button
                key={e.id}
                onClick={() => setHiddenEnvs((h) => (h.has(e.id) ? new Set([...h].filter((x) => x !== e.id)) : new Set([...h, e.id])))}
                className={`flex h-[27px] items-center gap-[9px] rounded pl-[3px] text-left ${hidden ? "opacity-50" : ""}`}
                title={hidden ? `Mostrar as notas de ${e.name}` : `Esconder as notas de ${e.name}`}
                aria-pressed={!hidden}
              >
                <span className="size-2 shrink-0 rounded-full" style={{ background: envColor.get(e.id) }} />
                <span className={`min-w-0 flex-1 truncate text-[13px] ${hidden ? "text-faint line-through" : "text-muted"}`}>{e.name}</span>
                <span className="text-[12px] text-faint">{counts.get(e.id) ?? 0}</span>
              </button>
            );
          })}
      </div>
      {nodes.length === 0 && graph && (
        <div className="absolute inset-0 flex items-center justify-center text-[13px] text-muted">
          {realNotes === 0 ? "Crie notas e ligue-as com [[links]] para ver o grafo." : "Nenhuma nota com esse filtro."}
        </div>
      )}
      <svg ref={svgRef} className="h-full w-full cursor-grab active:cursor-grabbing" onWheel={onWheel} onMouseDown={dragBackground}>
        <g transform={`translate(${size.w / 2},${size.h / 2})`}>
          <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
            {links.map((l, i) => {
              const lit = neighbors && neighbors.has(l.source.id) && neighbors.has(l.target.id);
              return (
                <line
                  key={i}
                  x1={l.source.x}
                  y1={l.source.y}
                  x2={l.target.x}
                  y2={l.target.y}
                  stroke={lit || (!neighbors && (l.source.id === current || l.target.id === current)) ? "var(--color-accent)" : "var(--color-edge)"}
                  strokeOpacity={neighbors && !lit ? 0.25 : 0.9}
                  strokeWidth={lit ? 1.6 : 1.2}
                />
              );
            })}
            {nodes.map((n) => {
              const dim = neighbors && !neighbors.has(n.id);
              return (
                <g
                  key={n.id}
                  transform={`translate(${n.x ?? 0},${n.y ?? 0})`}
                  onMouseDown={(e) => dragNode(e, n)}
                  onMouseEnter={() => setHover(n.id)}
                  onMouseLeave={() => setHover(null)}
                  className="cursor-pointer"
                  opacity={dim ? 0.3 : 1}
                >
                  <circle
                    r={radius(n) + (n.id === current ? 3 : 0)}
                    fill={n.ghost ? "transparent" : hover === n.id ? "var(--color-text)" : (envColor.get(n.envId ?? "") ?? PALETTE[0])}
                    stroke={n.ghost ? "var(--color-faint)" : n.id === current ? "var(--color-text)" : "var(--color-bg)"}
                    strokeDasharray={n.ghost ? "3 2" : undefined}
                    strokeWidth={n.id === current ? 2 : 1.5}
                  />
                  <text
                    y={radius(n) + (n.id === current ? 22 : 17)}
                    textAnchor="middle"
                    fontSize={n.id === current ? 15 : 13}
                    fontWeight={n.id === current ? 600 : 400}
                    fill={n.ghost ? "var(--color-faint)" : n.id === current ? "var(--color-text)" : "var(--color-muted)"}
                    style={{ userSelect: "none" }}
                  >
                    {n.title.length > 28 ? n.title.slice(0, 27) + "…" : n.title}
                  </text>
                </g>
              );
            })}
          </g>
        </g>
      </svg>
      </div>
      <div className="absolute right-0 bottom-0 flex h-[27px] items-center gap-4 rounded-tl-lg border-t border-l border-line bg-chrome px-3.5 text-[12px] text-muted">
        <span>{realNotes === 1 ? "1 nota" : `${realNotes} notas`}</span>
        <span>{links.length === 1 ? "1 link" : `${links.length} links`}</span>
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { label: "Centralizar", icon: <Crosshair className="size-3.5" />, onClick: () => setView({ x: 0, y: 0, k: 1 }) },
            { label: "Limpar filtros", icon: <X className="size-3.5" />, onClick: () => (setFilter(""), setHiddenEnvs(new Set()), setShowGhosts(true)) },
          ]}
        />
      )}
    </div>
  );
}

// cor de cada ambiente no grafo
const PALETTE = ["var(--color-cyan)", "var(--color-purple)", "var(--color-orange)", "var(--color-pink)", "var(--color-green)", "var(--color-yellow)", "var(--color-red)", "var(--color-link)"];

function radius(n: Node) {
  return 4 + Math.min(6, Math.sqrt(n.degree) * 1.8);
}
