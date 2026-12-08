// Renders PDF pages to <canvas> with pdf.js (loaded only when a PDF is opened).
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export async function loadPdf(bytes) {
  const task = pdfjs.getDocument({ data: bytes, isEvalSupported: false });
  const doc = await task.promise;
  return {
    numPages: doc.numPages,
    async pageSize(n) { const v = (await doc.getPage(n)).getViewport({ scale: 1 }); return { width: v.width, height: v.height }; },
    async renderPage(n, canvas, width, dpr = window.devicePixelRatio || 1) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const scale = (width / base.width) * dpr;
      const viewport = page.getViewport({ scale });
      canvas.width = Math.floor(viewport.width); canvas.height = Math.floor(viewport.height);
      canvas.style.width = "100%"; canvas.style.aspectRatio = `${viewport.width} / ${viewport.height}`;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, canvas.width, canvas.height);   // white paper (also for the JPEG cover)
      await page.render({ canvas, canvasContext: ctx, viewport, background: "rgb(255,255,255)" }).promise;
    },
    destroy() { try { const r = task.destroy?.(); if (r?.catch) r.catch(() => {}); } catch { /* already closed */ } },
  };
}
