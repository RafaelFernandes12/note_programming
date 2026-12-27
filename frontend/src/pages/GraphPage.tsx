import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, type SimulationNodeDatum } from "d3-force";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { notesApi } from "../lib/api";
import { useData } from "../lib/data";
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
  const envColor = useMemo(() => new Map(envs.map((e, i) => [e.id, PALETTE[i % PALETTE.length]])), [envs]);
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
    const nodes: Node[] = graph.nodes.map((n) => ({ ...n, degree: 0, x: prev.get(n.id)?.x, y: prev.get(n.id)?.y }));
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
  }, [graph]);

  useEffect(() => {
    const sim = forceSimulation<Node>(nodes)
      .force("charge", forceManyBody().strength(-220))
      .force("link", forceLink<Node, Link>(links).distance(90).strength(0.6))
      .force("center", forceCenter(0, 0))
      .force("collide", forceCollide<Node>().radius((n) => radius(n) + 6))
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

  return (
    <div className="relative h-full">
      <div className="pointer-events-none absolute top-4 left-6 z-10">
        <h1 className="text-lg font-semibold">Grafo</h1>
        <p className="text-xs text-zinc-500">
          {nodes.filter((n) => !n.ghost).length} notas · {links.length} links · tracejado = nota ainda não criada
        </p>
        <div className="mt-2 flex flex-wrap gap-3 text-xs text-zinc-400">
          {envs.map((e) => (
            <span key={e.id} className="flex items-center gap-1">
              <span className="size-2 rounded-full" style={{ background: envColor.get(e.id) }} /> {e.name}
            </span>
          ))}
        </div>
      </div>
      {nodes.length === 0 && graph && (
        <div className="absolute inset-0 flex items-center justify-center text-sm text-zinc-500">
          Crie notas e ligue-as com [[links]] para ver o grafo.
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
                  stroke={lit ? "#a78bfa" : "#3f3f46"}
                  strokeOpacity={neighbors && !lit ? 0.25 : 0.9}
                  strokeWidth={lit ? 1.6 : 1}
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
                    r={radius(n)}
                    fill={n.ghost ? "transparent" : hover === n.id ? "#e4e4e7" : (envColor.get(n.envId ?? "") ?? PALETTE[0])}
                    stroke={n.ghost ? "#71717a" : "#18181b"}
                    strokeDasharray={n.ghost ? "3 2" : undefined}
                    strokeWidth={1.5}
                  />
                  <text y={radius(n) + 13} textAnchor="middle" fontSize={11} fill={n.ghost ? "#71717a" : "#d4d4d8"} style={{ userSelect: "none" }}>
                    {n.title.length > 28 ? n.title.slice(0, 27) + "…" : n.title}
                  </text>
                </g>
              );
            })}
          </g>
        </g>
      </svg>
    </div>
  );
}

// cor de cada ambiente no grafo
const PALETTE = ["#8b5cf6", "#38bdf8", "#34d399", "#fbbf24", "#f472b6", "#fb923c", "#a3e635", "#f87171"];

function radius(n: Node) {
  return 5 + Math.min(10, Math.sqrt(n.degree) * 2.5);
}
