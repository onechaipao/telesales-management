import { useState, useEffect, useRef, useCallback } from "react";
import { Download, FileText, ChevronLeft, ChevronRight, ZoomIn, ZoomOut, Maximize2, Minimize2, MoveHorizontal, Square } from "lucide-react";

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];

/** e-book style PDF reader for files in the kb-files bucket: one page at a time, zoom, full screen,
 *  keyboard / swipe to turn pages. No browser PDF viewer, so no built-in download/print.
 *  "download" gives a copy with a watermark stamped on every page. */
export default function PdfView({ supabase, path, fileName, watermark, onDownload, canDownload = true, onPage }) {
  const [state, setState] = useState({ pages: 0, err: "", loading: true });
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);          // 1 = page fits the width of the reader
  const [fitPage, setFitPage] = useState(false); // whole page visible (height fits)
  const [full, setFull] = useState(false);
  const [busy, setBusy] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const bytes = useRef(null);
  const docRef = useRef(null);
  const wrap = useRef(null), stage = useRef(null), canvas = useRef(null);
  const job = useRef(0);
  const [stageW, setStageW] = useState(800);

  useEffect(() => {
    let off = false, doc = null;
    (async () => {
      setState({ pages: 0, err: "", loading: true }); setPage(1);
      const { data, error } = await supabase.storage.from("kb-files").download(path);
      if (off) return;
      if (error || !data) { setState({ pages: 0, err: "เปิดไฟล์ไม่ได้", loading: false }); return; }
      bytes.current = new Uint8Array(await data.arrayBuffer());
      try {
        const { loadPdf } = await import("../lib/pdfRender");
        doc = await loadPdf(bytes.current.slice());
        if (off) { try { doc.destroy?.(); } catch { /* ignore */ } return; }
        docRef.current = doc;
        setState({ pages: doc.numPages, err: "", loading: false });
      } catch { if (!off) setState({ pages: 0, err: "ไฟล์ PDF เสียหรือเปิดไม่ได้", loading: false }); }
    })();
    return () => { off = true; docRef.current = null; try { doc?.destroy?.(); } catch { /* ignore */ } };
  }, [path]);

  // follow the reader's width (window resize, full screen, phone rotation)
  useEffect(() => {
    const el = stage.current; if (!el) return undefined;
    const upd = () => setStageW(Math.max(240, el.clientWidth - 24));
    upd();
    let ro = null;
    if (typeof ResizeObserver !== "undefined") { ro = new ResizeObserver(upd); ro.observe(el); }
    window.addEventListener("resize", upd);
    return () => { ro?.disconnect(); window.removeEventListener("resize", upd); };
  }, [state.pages, full]);

  // draw the current page (into a spare canvas first, so a fast page turn never mixes two renders)
  useEffect(() => {
    const doc = docRef.current; if (!doc || !state.pages) return;
    const my = ++job.current;
    (async () => {
      setDrawing(true);
      try {
        let w = stageW * zoom;
        if (fitPage && doc.pageSize) {
          const sz = await doc.pageSize(page);
          const h = (stage.current?.clientHeight || window.innerHeight) - 24;
          w = Math.min(stageW, (sz.width / sz.height) * h);
        }
        const off = document.createElement("canvas");
        await doc.renderPage(page, off, w);
        if (my !== job.current || !canvas.current) return;
        const c = canvas.current;
        c.width = off.width; c.height = off.height; c.style.width = `${Math.round(w)}px`; c.style.height = "auto";
        const ctx = c.getContext && c.getContext("2d");
        if (ctx) ctx.drawImage(off, 0, 0); else c.setAttribute("data-page", off.getAttribute("data-page") || String(page));
        c.setAttribute("data-page", String(page));
      } catch { /* a cancelled or failed draw just leaves the old page */ }
      finally { if (my === job.current) setDrawing(false); }
    })();
    onPage?.(page, state.pages);
  }, [state.pages, page, zoom, fitPage, stageW]);

  const go = useCallback((d) => setPage((p) => Math.min(state.pages || 1, Math.max(1, p + d))), [state.pages]);
  const zoomBy = (d) => { setFitPage(false); setZoom((z) => ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, ZOOMS.indexOf(ZOOMS.reduce((a, b) => (Math.abs(b - z) < Math.abs(a - z) ? b : a))) + d))]); };

  // keyboard: ← → PageUp PageDown Home End + −
  useEffect(() => {
    const onKey = (e) => {
      const t = e.target; if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      if (t?.isContentEditable) return;
      if (["ArrowRight", "PageDown"].includes(e.key)) { e.preventDefault(); go(1); }
      else if (["ArrowLeft", "PageUp"].includes(e.key)) { e.preventDefault(); go(-1); }
      else if (e.key === "Home") setPage(1);
      else if (e.key === "End") setPage(state.pages || 1);
      else if (e.key === "+" || e.key === "=") zoomBy(1);
      else if (e.key === "-") zoomBy(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, state.pages]);

  // full screen
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === wrap.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const toggleFull = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (wrap.current?.requestFullscreen) await wrap.current.requestFullscreen();
      else setFull((f) => !f);           // browsers without the API: fill the window instead
    } catch { setFull((f) => !f); }
  };

  // swipe on phones (only when not zoomed in, so zoomed pages can be panned)
  const touch = useRef(null);
  const onTouchStart = (e) => { touch.current = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null; };
  const onTouchEnd = (e) => {
    const t0 = touch.current; touch.current = null;
    if (!t0 || zoom > 1) return;
    const dx = e.changedTouches[0].clientX - t0.x, dy = e.changedTouches[0].clientY - t0.y;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
  };

  const download = async () => {
    if (!bytes.current) return;
    setBusy(true);
    try {
      const { stampPdf } = await import("../lib/pdfStamp");
      const out = await stampPdf(bytes.current.slice(), watermark);
      const blob = new Blob([out], { type: "application/pdf" });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = (fileName || "document.pdf").replace(/\.pdf$/i, "") + "_" + String(watermark).split(" ")[0] + ".pdf";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => window.URL.revokeObjectURL(url), 30000);
      onDownload?.();
    } finally { setBusy(false); }
  };

  const marks = watermark ? Array.from({ length: 12 }, (_, i) => <span key={i}>{watermark}</span>) : null;
  return (
    <div className={"pdf-reader" + (full ? " full" : "")} ref={wrap}>
      <div className="pdf-bar">
        <span className="pdf-name"><FileText size={15} /><b>{fileName || "PDF"}</b></span>
        {state.pages > 0 && (
          <>
            <span className="pdf-nav">
              <button className="icon-btn" aria-label="หน้าก่อน" disabled={page <= 1} onClick={() => go(-1)}><ChevronLeft size={18} /></button>
              <span className="pdf-pageno"><input aria-label="ไปหน้า" type="number" min="1" max={state.pages} value={page} onChange={(e) => { const v = Number(e.target.value); if (v >= 1 && v <= state.pages) setPage(v); }} /> / {state.pages}</span>
              <button className="icon-btn" aria-label="หน้าถัดไป" disabled={page >= state.pages} onClick={() => go(1)}><ChevronRight size={18} /></button>
            </span>
            <span className="pdf-zoom">
              <button className="icon-btn" aria-label="ซูมออก" onClick={() => zoomBy(-1)}><ZoomOut size={16} /></button>
              <span className="pdf-zv">{fitPage ? "ทั้งหน้า" : `${Math.round(zoom * 100)}%`}</span>
              <button className="icon-btn" aria-label="ซูมเข้า" onClick={() => zoomBy(1)}><ZoomIn size={16} /></button>
              <button className={"icon-btn" + (!fitPage && zoom === 1 ? " on" : "")} aria-label="พอดีความกว้าง" title="พอดีความกว้าง" onClick={() => { setFitPage(false); setZoom(1); }}><MoveHorizontal size={16} /></button>
              <button className={"icon-btn" + (fitPage ? " on" : "")} aria-label="เห็นทั้งหน้า" title="เห็นทั้งหน้า" onClick={() => setFitPage(true)}><Square size={15} /></button>
              <button className="icon-btn" aria-label={full ? "ออกจากเต็มจอ" : "เต็มจอ"} title={full ? "ออกจากเต็มจอ" : "เต็มจอ"} onClick={toggleFull}>{full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button>
            </span>
          </>
        )}
        {canDownload && <button className="btn-secondary pdf-dl" disabled={busy || !state.pages} onClick={download}><Download size={14} /> {busy ? "กำลังเตรียมไฟล์…" : "ดาวน์โหลด (มีลายน้ำ)"}</button>}
      </div>
      {state.err && <div className="banner-error">{state.err}</div>}
      {state.loading && <p className="muted small" style={{ padding: 12 }}>กำลังเปิดไฟล์…</p>}
      {state.pages > 0 && (
        <div className={"pdf-stage" + (zoom > 1 && !fitPage ? " zoomed" : "")} ref={stage} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
          <button className="pdf-side prev" aria-label="พลิกไปหน้าก่อน" disabled={page <= 1} onClick={() => go(-1)}><ChevronLeft size={28} /></button>
          <div className="pdf-paper">
            <canvas ref={canvas} aria-label={`หน้า ${page}`} />
            {marks && <div className="pdf-mark" aria-hidden="true">{marks}</div>}
            {drawing && <div className="pdf-drawing" />}
          </div>
          <button className="pdf-side next" aria-label="พลิกไปหน้าถัดไป" disabled={page >= state.pages} onClick={() => go(1)}><ChevronRight size={28} /></button>
        </div>
      )}
      {state.pages > 1 && <div className="pdf-progress"><span style={{ width: `${(page / state.pages) * 100}%` }} /></div>}
    </div>
  );
}
