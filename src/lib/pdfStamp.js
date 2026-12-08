// Stamps a watermark (who downloaded it and when) on every page of a PDF before it is downloaded.
import { PDFDocument, StandardFonts, rgb, degrees } from "pdf-lib";

/** text must be plain ASCII (the built-in PDF fonts cannot draw Thai) */
export async function stampPdf(bytes, text) {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const small = await doc.embedFont(StandardFonts.Helvetica);
  const safe = String(text).replace(/[^\x20-\x7E]/g, "?");
  for (const page of doc.getPages()) {
    const { width, height } = page.getSize();
    const size = Math.max(14, Math.min(width, height) / 22);
    const tw = font.widthOfTextAtSize(safe, size);
    // repeated diagonal marks across the page
    for (let y = -height; y < height * 1.6; y += size * 7) {
      for (let x = -width; x < width * 1.6; x += tw + size * 4) {
        page.drawText(safe, { x, y, size, font, color: rgb(0.1, 0.2, 0.3), opacity: 0.1, rotate: degrees(30) });
      }
    }
    page.drawText(`Downloaded by ${safe}`, { x: 18, y: 10, size: 8, font: small, color: rgb(0.35, 0.35, 0.35), opacity: 0.8 });
  }
  doc.setSubject(`Watermarked copy: ${safe}`);
  return doc.save();
}
