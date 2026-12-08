// First page of a PDF as a small JPEG (data URL) for article cards.
const cache = new Map();
let queue = Promise.resolve();

export async function makePdfThumb(bytes) {
  const { loadPdf } = await import("./pdfRender");
  const doc = await loadPdf(bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes));
  try {
    const c = document.createElement("canvas");
    await doc.renderPage(1, c, 480, 1);
    const url = c.toDataURL("image/jpeg", 0.72);
    return url.startsWith("data:image/jpeg;base64,") && url.length > 2000 && url.length < 390000 ? url : null;
  } finally { try { doc.destroy?.(); } catch { /* ignore */ } }
}

/** cover for a PDF article that has none saved yet: made once per page view, one file at a time */
export function pdfThumbFor(supabase, a) {
  if (!a?.file_path) return Promise.resolve(null);
  if (cache.has(a.file_path)) return cache.get(a.file_path);
  const p = (queue = queue.then(async () => {
    const { data, error } = await supabase.storage.from("kb-files").download(a.file_path);
    if (error || !data) return null;
    return makePdfThumb(new Uint8Array(await data.arrayBuffer()));
  }).catch(() => null));
  cache.set(a.file_path, p);
  return p;
}
