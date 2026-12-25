import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { Loader2, ZoomIn, ZoomOut, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { errorMessage } from "../../lib/api";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** PDF renderizado com pdf.js (páginas desenhadas sob demanda ao rolar). */
export default function PdfViewer({ url, storeKey }: { url: string; storeKey: string }) {
  const [doc, setDoc] = useState<pdfjs.PDFDocumentProxy | null>(null);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(() => +(localStorage.getItem(`pdf.zoom:${storeKey}`) ?? 1));
  const [page, setPage] = useState(1);
  const [width, setWidth] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    setDoc(null);
    setError("");
    const task = pdfjs.getDocument({ url, disableRange: true, disableStream: true });
    task.promise.then(
      (d) => !cancelled && setDoc(d),
      (e) => !cancelled && setError(errorMessage(e)),
    );
    return () => {
      cancelled = true;
      task.destroy();
    };
  }, [url]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // volta para a última página lida
  useEffect(() => {
    if (!doc) return;
    const last = +(localStorage.getItem(`pdf.page:${storeKey}`) ?? 1);
    if (last > 1) setTimeout(() => scroller.current?.querySelector(`[data-page="${last}"]`)?.scrollIntoView(), 50);
  }, [doc, storeKey]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const pages = el.querySelectorAll<HTMLElement>("[data-page]");
    const mid = el.scrollTop + el.clientHeight / 3;
    for (const p of pages) {
      if (p.offsetTop + p.offsetHeight > mid) {
        const n = +p.dataset.page!;
        if (n !== page) {
          setPage(n);
          localStorage.setItem(`pdf.page:${storeKey}`, String(n));
        }
        break;
      }
    }
  };

  const goPage = (n: number) => scroller.current?.querySelector(`[data-page="${n}"]`)?.scrollIntoView({ block: "start" });

  const setZ = (z: number) => {
    const v = Math.min(3, Math.max(0.4, Math.round(z * 10) / 10));
    setZoom(v);
    localStorage.setItem(`pdf.zoom:${storeKey}`, String(v));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-1 px-3 text-[13px] text-muted">
        <button className="ob-icon disabled:opacity-40" onClick={() => goPage(page - 1)} disabled={!doc || page <= 1} title="Página anterior" aria-label="Página anterior">
          <ChevronLeft className="size-4" />
        </button>
        <span>{doc ? `Página ${page} de ${doc.numPages}` : "PDF"}</span>
        <button className="ob-icon disabled:opacity-40" onClick={() => goPage(page + 1)} disabled={!doc || page >= doc.numPages} title="Próxima página" aria-label="Próxima página">
          <ChevronRight className="size-4" />
        </button>
        <span className="flex-1" />
        <button className="ob-icon" onClick={() => setZ(zoom - 0.1)} title="Diminuir" aria-label="Diminuir">
          <ZoomOut className="size-4" />
        </button>
        <button className="h-7 min-w-11 rounded px-1 hover:bg-hover hover:text-text" onClick={() => setZ(1)} title="Largura do painel">
          {Math.round(zoom * 100)}%
        </button>
        <button className="ob-icon" onClick={() => setZ(zoom + 0.1)} title="Aumentar" aria-label="Aumentar">
          <ZoomIn className="size-4" />
        </button>
      </div>
      <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 overflow-auto bg-raise pt-1">
        {error && <p className="p-4 text-[13px] text-red">Não foi possível abrir o PDF: {error}</p>}
        {!doc && !error && (
          <p className="flex items-center gap-2 p-4 text-[13px] text-muted">
            <Loader2 className="size-4 animate-spin" /> Abrindo…
          </p>
        )}
        {doc &&
          width > 0 &&
          Array.from({ length: doc.numPages }, (_, i) => (
            <PdfPage key={i} doc={doc} n={i + 1} width={Math.max(200, (width - 24) * zoom)} root={scroller.current} />
          ))}
      </div>
    </div>
  );
}

function PdfPage({ doc, n, width, root }: { doc: pdfjs.PDFDocumentProxy; n: number; width: number; root: HTMLElement | null }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ratio, setRatio] = useState(1.414);
  const [visible, setVisible] = useState(n <= 2);

  useEffect(() => {
    doc.getPage(n).then((p) => {
      const v = p.getViewport({ scale: 1 });
      setRatio(v.height / v.width);
    });
  }, [doc, n]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setVisible(true), { root, rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    if (!visible || !canvas.current) return;
    let task: pdfjs.RenderTask | null = null;
    let cancelled = false;
    doc.getPage(n).then((p) => {
      if (cancelled || !canvas.current) return;
      const base = p.getViewport({ scale: 1 });
      const dpr = window.devicePixelRatio || 1;
      const vp = p.getViewport({ scale: (width / base.width) * dpr });
      const c = canvas.current;
      c.width = vp.width;
      c.height = vp.height;
      task = p.render({ canvas: c, viewport: vp });
      task.promise.catch(() => {});
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [visible, doc, n, width]);

  return (
    <div ref={box} data-page={n} className="mx-auto my-3 bg-white shadow-lg" style={{ width, height: width * ratio }}>
      <canvas ref={canvas} style={{ width: "100%", height: "100%" }} />
    </div>
  );
}
