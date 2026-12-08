// e2e stand-in for pdf.js (jsdom has no canvas): pretends every PDF has 2 pages of 400x300
export async function loadPdf(bytes) {
  if (!bytes || !bytes.byteLength) throw new Error("empty pdf");
  return {
    numPages: 2,
    async pageSize() { return { width: 400, height: 300 }; },
    async renderPage(n, canvas, width) { canvas.setAttribute("data-page", String(n)); canvas.width = Math.round(width); canvas.height = Math.round(width * 0.75); },
    destroy() {},
  };
}
