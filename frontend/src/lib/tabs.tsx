// Abas acima da nota, como num navegador: cada aba tem o próprio histórico
// (voltar/avançar) e mostra uma rota do app (nota, grafo, ambientes…).
// Navegar (clique na árvore, link, etc.) muda a aba ativa; abrir "em nova aba"
// cria outra. As abas ficam salvas entre sessões.
import { createContext, useCallback, useContext, useEffect, useRef, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import { useData, usePersistent } from "./data";

export interface Tab {
  key: string;
  history: string[];
  index: number;
}

interface Tabs {
  tabs: Tab[];
  active: string;
  current: (t: Tab) => string;
  openNewTab: (path?: string) => void;
  switchTo: (key: string) => void;
  close: (key: string) => void;
  next: (delta: number) => void;
  goTo: (n: number) => void;
  back: () => void;
  forward: () => void;
  canBack: boolean;
  canForward: boolean;
  reopen: () => void;
  move: (from: string, to: string) => void;
  recentNotes: () => string[];
}

const Ctx = createContext<Tabs | null>(null);
const MAX_HISTORY = 50;

const newKey = () => Math.random().toString(36).slice(2, 10);
const mkTab = (path: string): Tab => ({ key: newKey(), history: [path], index: 0 });
const cur = (t: Tab) => t.history[t.index] ?? "/";

export function TabsProvider({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { notes } = useData();
  const path = location.pathname;
  const [tabs, setTabs] = usePersistent<Tab[]>("tabs.list", []);
  const [active, setActive] = usePersistent<string>("tabs.active", "");
  const [recent, setRecent] = usePersistent<string[]>("tabs.recent", []);
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const activeRef = useRef(active);
  activeRef.current = active;
  const expected = useRef<string | null>(null); // navegação feita por nós (trocar de aba, voltar…)
  const pendingNew = useRef(false);
  const closed = useRef<Tab[]>([]);
  const started = useRef(false);

  const go = useCallback(
    (to: string) => {
      if (to === window.location.hash.replace(/^#/, "")) return;
      expected.current = to;
      navigate(to, { replace: true });
    },
    [navigate],
  );

  // na abertura do app: restaura a aba ativa
  useEffect(() => {
    started.current = true;
    const list = tabsRef.current;
    const t = list.find((x) => x.key === activeRef.current) ?? list[0];
    if (!t) {
      const nt = mkTab(path);
      setTabs([nt]);
      setActive(nt.key);
      return;
    }
    setActive(t.key);
    go(cur(t));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // toda navegação vira histórico da aba ativa (ou de uma aba nova)
  const firstPath = useRef(true);
  useEffect(() => {
    if (firstPath.current) {
      firstPath.current = false;
      return;
    }
    const m = path.match(/^\/note\/(.+)$/);
    if (m) setRecent((r) => [m[1], ...r.filter((x) => x !== m[1])].slice(0, 30));
    if (expected.current !== null) {
      const was = expected.current;
      expected.current = null;
      if (was === path) return;
    }
    if (pendingNew.current) {
      pendingNew.current = false;
      const nt = mkTab(path);
      setTabs((ts) => {
        const i = ts.findIndex((t) => t.key === activeRef.current);
        const next = [...ts];
        next.splice(i + 1, 0, nt);
        return next;
      });
      setActive(nt.key);
      return;
    }
    setTabs((ts) =>
      ts.map((t) => {
        if (t.key !== activeRef.current || cur(t) === path) return t;
        const history = [...t.history.slice(0, t.index + 1), path].slice(-MAX_HISTORY);
        return { ...t, history, index: history.length - 1 };
      }),
    );
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps

  // notas excluídas: fecha as abas que estavam nelas
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    const ids = new Set(notes.map((n) => n.id));
    const prev = known.current;
    known.current = ids;
    if (!prev || notes.length === 0) return;
    const gone = [...prev].filter((id) => !ids.has(id));
    if (gone.length === 0) return;
    for (const t of tabsRef.current) {
      const m = cur(t).match(/^\/note\/(.+)$/);
      if (m && gone.includes(m[1])) close(t.key);
    }
  }, [notes]); // eslint-disable-line react-hooks/exhaustive-deps

  const switchTo = useCallback(
    (key: string) => {
      const t = tabsRef.current.find((x) => x.key === key);
      if (!t) return;
      setActive(key);
      go(cur(t));
    },
    [go, setActive],
  );

  const openNewTab = useCallback(
    (to = "/") => {
      if (to === path) {
        const nt = mkTab(to);
        setTabs((ts) => {
          const i = ts.findIndex((t) => t.key === activeRef.current);
          const next = [...ts];
          next.splice(i + 1, 0, nt);
          return next;
        });
        setActive(nt.key);
        return;
      }
      pendingNew.current = true;
      navigate(to);
    },
    [navigate, path, setTabs, setActive],
  );

  const close = useCallback(
    (key: string) => {
      const list = tabsRef.current;
      const i = list.findIndex((t) => t.key === key);
      if (i < 0) return;
      closed.current.push(list[i]);
      const rest = list.filter((t) => t.key !== key);
      if (rest.length === 0) {
        const nt = mkTab("/");
        setTabs([nt]);
        setActive(nt.key);
        go("/");
        return;
      }
      setTabs(rest);
      if (key === activeRef.current) {
        const n = rest[Math.min(i, rest.length - 1)];
        setActive(n.key);
        go(cur(n));
      }
    },
    [go, setTabs, setActive],
  );

  const next = useCallback(
    (delta: number) => {
      const list = tabsRef.current;
      const i = list.findIndex((t) => t.key === activeRef.current);
      if (list.length) switchTo(list[(i + delta + list.length) % list.length].key);
    },
    [switchTo],
  );

  const goTo = useCallback(
    (n: number) => {
      const list = tabsRef.current;
      const t = n >= 9 ? list.at(-1) : list[n - 1]; // Ctrl+9 = última, como no navegador
      if (t) switchTo(t.key);
    },
    [switchTo],
  );

  const step = useCallback(
    (delta: number) => {
      const t = tabsRef.current.find((x) => x.key === activeRef.current);
      if (!t) return;
      const index = t.index + delta;
      if (index < 0 || index >= t.history.length) return;
      setTabs((ts) => ts.map((x) => (x.key === t.key ? { ...x, index } : x)));
      go(t.history[index]);
    },
    [go, setTabs],
  );

  const reopen = useCallback(() => {
    const t = closed.current.pop();
    if (!t) return;
    setTabs((ts) => [...ts, t]);
    setActive(t.key);
    go(cur(t));
  }, [go, setTabs, setActive]);

  const move = useCallback(
    (from: string, to: string) =>
      setTabs((ts) => {
        const a = ts.findIndex((t) => t.key === from);
        const b = ts.findIndex((t) => t.key === to);
        if (a < 0 || b < 0 || a === b) return ts;
        const next = [...ts];
        const [x] = next.splice(a, 1);
        next.splice(b, 0, x);
        return next;
      }),
    [setTabs],
  );

  const activeTab = tabs.find((t) => t.key === active);
  const value: Tabs = {
    tabs,
    active,
    current: cur,
    openNewTab,
    switchTo,
    close,
    next,
    goTo,
    back: () => step(-1),
    forward: () => step(1),
    canBack: !!activeTab && activeTab.index > 0,
    canForward: !!activeTab && activeTab.index < activeTab.history.length - 1,
    reopen,
    move,
    recentNotes: () => recent,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTabs(): Tabs {
  const v = useContext(Ctx);
  if (!v) throw new Error("useTabs fora do TabsProvider");
  return v;
}
