import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, type SimulationNodeDatum } from "d3-force";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { notesApi } from "../lib/api";
import { useData, usePersistent } from "../lib/data";
import { useTabs } from "../lib/tabs";
import type { Graph } from "../lib/types";
import { PanelHeader, Segmented, Toggle } from "./ui";

interface Node extends SimulationNodeDatum {
  id: string;
  title: string;
  envId?: string;
  ghost: boolean;
  dist: number; // passos até a nota atual
}
interface Link {
  source: Node;
  target: Node;
}

const PALETTE = ["var(--color-cyan)", "var(--color-purple)", "var(--color-orange)", "var(--color-pink)", "var(--color-green)", "var(--color-yellow)", "var(--color-red)", "var(--color-link)"];

/** Grafo local (como no Obsidian): a nota atual e as vizinhas, no painel direito. */
export default function LocalGraph({ noteId }: { noteId: string }) {
  const { notes, envs } = useData();
  const navigate = useNavigate();
  const tabs = useTabs();
  const [graph, setGraph] = useState<Graph | null>(null);
  const [depth, setDepth] = usePersistent<"1" | "2">("localGraph.depth", "1");
  const [ghosts, setGhosts] = usePersistent("localGraph.ghosts", true);
  const [, setTick] = useState(0);
  const [hover, setHover] = useState<string | null>(null);
  const [size, setSize] = useState({ w: 300, h: 300 });
  const box = useRef<HTMLDivElement>(null);
  const envColor = useMemo(() => new Map(envs.map((e, i) => [e.id, PALETTE[i % PALETTE.length]])), [envs]);

  useEffect(() => {
    notesApi.graph().then(setGraph, () => {});
  }, [notes]);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    if (box.current) ro.observe(box.current);
    return () => ro.disconnect();
  }, []);

  const { nodes, links } = useMemo(() => {
    if (!graph) return { nodes: [] as Node[], links: [] as Link[] };
    const adj = new Map<string, Set<string>>();
    for (const e of graph.edges) {
      if (!adj.has(e.source)) adj.set(e.source, new Set());
      if (!adj.has(e.target)) adj.set(e.target, new Set());
      adj.get(e.source)!.add(e.target);
      adj.get(e.target)!.add(e.source);
    }
    // busca em largura até a profundidade escolhida
    const dist = new Map<string, number>([[noteId, 0]]);
    let frontier = [noteId];
    for (let d = 1; d <= +depth; d++) {
      const next: string[] = [];
      for (const id of frontier) for (const n of adj.get(id) ?? []) if (!dist.has(n)) (dist.set(n, d), next.push(n));
      frontier = next;
    }
    const byId = new Map(graph.nodes.map((n) => [n.id, n]));
    const nodes: Node[] = [...dist.entries()]
      .map(([id, d]) => ({ ...byId.get(id)!, dist: d }))
      .filter((n) => n.id && (ghosts || !n.ghost || n.id === noteId))
      .map((n) => ({ ...n, x: n.id === noteId ? 0 : undefined, y: n.id === noteId ? 0 : undefined }));
    const keep = new Map(nodes.map((n) => [n.id, n]));
    const links: Link[] = graph.edges
      .filter((e) => keep.has(e.source) && keep.has(e.target))
      .map((e) => ({ source: keep.get(e.source)!, target: keep.get(e.target)! }));
    return { nodes, links };
  }, [graph, noteId, depth, ghosts]);

  useEffect(() => {
    const center = nodes.find((n) => n.id === noteId);
    if (center) (center.fx = 0), (center.fy = 0); // a nota atual fica no meio
    const sim = forceSimulation<Node>(nodes)
      .force("charge", forceManyBody().strength(-260))
      .force("link", forceLink<Node, Link>(links).distance(70).strength(0.7))
      .force("center", forceCenter(0, 0))
      .force("collide", forceCollide<Node>().radius(22))
      .on("tick", () => setTick((t) => t + 1));
    return () => {
      sim.stop();
    };
  }, [nodes, links, noteId]);

  const neighbors = useMemo(() => {
    if (!hover) return null;
    const s = new Set([hover]);
    for (const l of links) {
      if (l.source.id === hover) s.add(l.target.id);
      if (l.target.id === hover) s.add(l.source.id);
    }
    return s;
  }, [hover, links]);

  // cabe tudo no painel
  const xs = nodes.map((n) => n.x ?? 0);
  const ys = nodes.map((n) => n.y ?? 0);
  const span = Math.max(1, Math.max(...xs.map(Math.abs), ...ys.map(Math.abs), 60) * 2 + 80);
  const k = Math.min(1.4, Math.min(size.w, size.h) / span);

  const open = async (n: Node, e: React.MouseEvent) => {
    if (n.id === noteId) return;
    let id = n.id;
    if (n.ghost) id = (await notesApi.open(n.title, noteId)).id; // cria na pasta e no ambiente da nota atual
    if (e.ctrlKey || e.button === 1) tabs.openNewTab(`/note/${id}`);
    else navigate(`/note/${id}`);
  };

  const others = nodes.length - 1;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PanelHeader title="Grafo local" />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 pb-2">
        <Segmented
          value={depth}
          onChange={setDepth}
          options={[
            { value: "1", label: "Vizinhas", title: "Notas ligadas diretamente" },
            { value: "2", label: "2 passos", title: "Também as vizinhas das vizinhas" },
          ]}
        />
        <span className="flex-1" />
        <label className="flex items-center gap-2 text-[12px] whitespace-nowrap text-muted" title="Mostrar links para notas que ainda não existem">
          Não criadas
          <Toggle checked={ghosts} onChange={setGhosts} label="Mostrar notas ainda não criadas" />
        </label>
      </div>
      <div ref={box} className="relative min-h-0 flex-1">
        {graph && others === 0 && (
          <p className="absolute inset-x-0 top-6 px-6 text-center text-[13px] text-muted">Nenhuma nota liga a esta, nem ela a outras. Use [[Título]] no texto.</p>
        )}
        <svg className="absolute inset-0 size-full" role="img" aria-label="Grafo local da nota">
          <g transform={`translate(${size.w / 2},${size.h / 2}) scale(${k})`}>
            {links.map((l, i) => {
              const lit = neighbors ? neighbors.has(l.source.id) && neighbors.has(l.target.id) : l.source.id === noteId || l.target.id === noteId;
              return (
                <line
                  key={i}
                  x1={l.source.x}
                  y1={l.source.y}
                  x2={l.target.x}
                  y2={l.target.y}
                  stroke={lit ? "var(--color-accent)" : "var(--color-edge)"}
                  strokeOpacity={neighbors && !lit ? 0.25 : 0.9}
                  strokeWidth={1.2 / k}
                />
              );
            })}
            {nodes.map((n) => {
              const me = n.id === noteId;
              const r = me ? 8 : n.dist === 1 ? 5.5 : 4;
              return (
                <g
                  key={n.id}
                  transform={`translate(${n.x ?? 0},${n.y ?? 0})`}
                  className={me ? "" : "cursor-pointer"}
                  opacity={neighbors && !neighbors.has(n.id) ? 0.3 : n.dist === 2 ? 0.75 : 1}
                  onMouseEnter={() => setHover(n.id)}
                  onMouseLeave={() => setHover(null)}
                  onClick={(e) => open(n, e)}
                  onAuxClick={(e) => e.button === 1 && open(n, e)}
                >
                  <title>{n.ghost ? `${n.title} (ainda não criada: clique para criar)` : n.title}</title>
                  <circle
                    r={r}
                    fill={n.ghost ? "transparent" : hover === n.id ? "var(--color-text)" : (envColor.get(n.envId ?? "") ?? PALETTE[0])}
                    stroke={n.ghost ? "var(--color-faint)" : me ? "var(--color-text)" : "var(--color-chrome)"}
                    strokeDasharray={n.ghost ? "3 2" : undefined}
                    strokeWidth={me ? 2 : 1.5}
                  />
                  <text
                    y={r + 14}
                    textAnchor="middle"
                    fontSize={(me ? 13 : 12) / Math.max(k, 0.8)}
                    fontWeight={me ? 600 : 400}
                    fill={n.ghost ? "var(--color-faint)" : me ? "var(--color-text)" : "var(--color-muted)"}
                    style={{ userSelect: "none" }}
                  >
                    {n.title.length > 24 ? n.title.slice(0, 23) + "…" : n.title}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
      </div>
      <p className="border-t border-line px-3.5 py-2 text-[12px] text-muted">
        {others} {others === 1 ? "nota ligada" : "notas ligadas"}
        {depth === "2" ? " em até 2 passos" : ""} · clique abre, Ctrl+clique em nova aba
      </p>
    </div>
  );
}
