import { useEffect, useMemo } from "react";
import { Outlet, useLocation } from "react-router";
import { OnFileDrop } from "../wailsjs/runtime/runtime";
import { envApi, labApi } from "./lib/api";
import KeymapLayer from "./components/KeymapLayer";
import Sidebar from "./components/Sidebar";
import TerminalPanel from "./components/TerminalPanel";
import { HOST_PREFIX, useData } from "./lib/data";
import { sideKey } from "./lib/side";
import { TabsProvider } from "./lib/tabs";
import { ActiveNoteProvider, useActiveNote } from "./lib/activeNote";
import Ribbon from "./components/Ribbon";
import RightPanel, { ClaudeSide } from "./components/RightPanel";
import { ClaudeProvider } from "./lib/claude";
import { SplitArea } from "./components/SplitView";
import WindowControls from "./components/WindowControls";
import SyncDialog from "./components/SyncDialog";
import { SyncProvider } from "./lib/sync";
import { DictationProvider } from "./lib/dictation";
import DictationOverlay from "./components/DictationOverlay";

function App() {
  return (
    <TabsProvider>
      <ClaudeProvider>
        <ActiveNoteProvider>
          <SyncProvider>
            <DictationProvider>
              <Layout />
              <SyncDialog />
              <DictationOverlay />
            </DictationProvider>
          </SyncProvider>
        </ActiveNoteProvider>
      </ClaudeProvider>
    </TabsProvider>
  );
}

/** Painel direito global (como no Obsidian): com nota aberta, as abas da nota; sem, o chat do Claude. */
function RightSide() {
  const a = useActiveNote();
  const { rightOpen } = useData();
  const { pathname } = useLocation();
  if (!rightOpen) return null;
  if (pathname === "/claude") return <ClaudeSide list />;
  if (a) return <RightPanel note={a.note} env={a.env} changes={a.changes} onClearChanges={a.clearChanges} onOpenTitle={a.openLink} />;
  return <ClaudeSide />;
}

/**
 * Arquivos soltos na janela: o Wails entrega o caminho no disco; quem estiver
 * embaixo do ponto (a nota) decide o que fazer. Links arrastados de um
 * navegador não podem cair fora de uma nota, senão a janela navega para eles.
 */
function useWindowDrops() {
  useEffect(() => {
    labApi.base().catch(() => {}); // as imagens das notas usam a URL do servidor local já na 1ª renderização
    try {
      OnFileDrop((x, y, paths) => {
        window.dispatchEvent(new CustomEvent("notes-lab:file-drop", { detail: { x, y, paths } }));
      }, false);
    } catch {
      // fora do Wails (navegador do wails dev): só o drop do HTML
    }
    const external = (e: DragEvent) =>
      !!e.dataTransfer && (e.dataTransfer.types.includes("Files") || e.dataTransfer.types.includes("text/uri-list")) &&
      !e.dataTransfer.types.includes("text/x-note-id") && !e.dataTransfer.types.includes("text/x-tab");
    const block = (e: DragEvent) => {
      if (external(e) && !e.defaultPrevented && !(e.target as Element).closest?.(".excalidraw")) {
        e.preventDefault();
        if (e.type === "dragover") e.dataTransfer!.dropEffect = "none";
      }
    };
    window.addEventListener("dragover", block);
    window.addEventListener("drop", block);
    return () => {
      window.removeEventListener("dragover", block);
      window.removeEventListener("drop", block);
    };
  }, []);
}

/**
 * Liga/desliga automático: diz ao backend quais ambientes estão em uso agora
 * (nota aberta, nota ou tela da VM ao lado, terminais). Os desligados ligam; os
 * que ficam sem uso desligam sozinhos depois de um tempo (menos os fixados na
 * tela de ambientes).
 */
function useEnvsInUse() {
  const { notes, terminals, sideItems, sideActive, rightOpen, split } = useData();
  const { pathname } = useLocation();
  const ids = useMemo(() => {
    const out = new Set<string>();
    const noteEnv = (id: string) => notes.find((n) => n.id === id)?.envId;
    let m = pathname.match(/^\/note\/([^/]+)/);
    if (m) {
      const e = noteEnv(m[1]);
      if (e) out.add(e);
    }
    m = pathname.match(/^\/screen\/([^/]+)/);
    if (m) out.add(m[1]);
    if (rightOpen) {
      const it = sideItems.find((x) => sideKey(x) === sideActive);
      if (it?.kind === "note") {
        const e = noteEnv(it.id);
        if (e) out.add(e);
      } else if (it?.kind === "screen") out.add(it.envId);
    }
    if (split) {
      const t = split.tabs.find((x) => x.key === split.active);
      const sm = t?.history[t.index]?.match(/^\/note\/([^/]+)/);
      const e = sm && noteEnv(sm[1]);
      if (e) out.add(e);
    }
    for (const t of terminals) if (!t.envId.startsWith(HOST_PREFIX)) out.add(t.envId);
    return [...out].sort();
  }, [notes, terminals, sideItems, sideActive, rightOpen, split, pathname]);
  const key = ids.join(",");
  useEffect(() => {
    const send = () => envApi.setInUse(key ? key.split(",") : []).catch(() => {});
    send();
    const t = setInterval(send, 20000);
    return () => clearInterval(t);
  }, [key]);
}

/**
 * Janela estreita (o mínimo é 900×600): se a área central ficaria com menos de
 * MIN_CENTER px, recolhe o painel direito e depois a lateral, como o Obsidian.
 */
const MIN_CENTER = 480;
function useAutoCollapse() {
  const { leftOpen, setLeftOpen, rightOpen, setRightOpen } = useData();
  useEffect(() => {
    const width = (key: string, def: number) => {
      try {
        return Number(JSON.parse(localStorage.getItem(key) ?? "null")) || def;
      } catch {
        return def;
      }
    };
    const check = () => {
      const center = window.innerWidth - 44 - (leftOpen ? width("sidebar.width", 272) : 0) - (rightOpen ? width("right.width", 300) : 0);
      if (center >= MIN_CENTER) return;
      if (rightOpen) setRightOpen(false);
      else if (leftOpen && window.innerWidth - 44 < MIN_CENTER + 200) setLeftOpen(false);
    };
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, [leftOpen, rightOpen, setLeftOpen, setRightOpen]);
}

function Layout() {
  const { leftOpen } = useData();
  useWindowDrops();
  useEnvsInUse();
  useAutoCollapse();
  return (
    <div className="relative flex h-full">
      <Ribbon />
      {leftOpen && <Sidebar />}
      <div className="flex min-w-0 flex-1 flex-col">
        <SplitArea>
          <main className="ob-bg h-full overflow-hidden">
            <Outlet />
          </main>
        </SplitArea>
        <TerminalPanel />
      </div>
      <RightSide />
      <WindowControls />
      <KeymapLayer />
    </div>
  );
}

export default App;
