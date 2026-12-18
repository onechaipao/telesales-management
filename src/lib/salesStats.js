// สถิติยอดขายจากชีต (ใช้ในหน้าวิเคราะห์ยอดขาย): ค่าเฉลี่ย ค่ากลาง ส่วนเบี่ยงเบน CV แนวโน้มเชิงเส้น สหสัมพันธ์ ฮิสโทแกรม
export const sum = (a) => a.reduce((x, v) => x + (+v || 0), 0);
export const mean = (a) => (a.length ? sum(a) / a.length : 0);
export const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
export const sd = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(sum(a.map((v) => (v - m) ** 2)) / (a.length - 1)); };
export const cv = (a) => { const m = mean(a); return m ? sd(a) / m : null; };
export const quantile = (a, q) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), p = (s.length - 1) * q, i = Math.floor(p); return s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (p - i); };
// y = a + b x
export function linreg(ys) {
  const n = ys.length; if (n < 2) return { a: ys[0] || 0, b: 0, r2: 0 };
  const xs = ys.map((_, i) => i), mx = mean(xs), my = mean(ys);
  const sxy = sum(xs.map((x, i) => (x - mx) * (ys[i] - my))), sxx = sum(xs.map((x) => (x - mx) ** 2)), syy = sum(ys.map((y) => (y - my) ** 2));
  const b = sxx ? sxy / sxx : 0; return { a: my - b * mx, b, r2: sxx && syy ? (sxy * sxy) / (sxx * syy) : 0 };
}
export function corr(xs, ys) {
  const n = Math.min(xs.length, ys.length); if (n < 3) return null;
  const mx = mean(xs), my = mean(ys); let a = 0, bx = 0, by = 0;
  for (let i = 0; i < n; i++) { a += (xs[i] - mx) * (ys[i] - my); bx += (xs[i] - mx) ** 2; by += (ys[i] - my) ** 2; }
  return bx && by ? a / Math.sqrt(bx * by) : null;
}
export function histogram(vals, bins = 10) {
  if (!vals.length) return [];
  const lo = Math.min(...vals), hi = Math.max(...vals), w = (hi - lo) / bins || 1;
  const out = Array.from({ length: bins }, (_, i) => ({ lo: lo + i * w, hi: lo + (i + 1) * w, n: 0 }));
  for (const v of vals) out[Math.min(bins - 1, Math.floor((v - lo) / w))].n++;
  return out;
}
export const rolling = (a, n, f) => a.map((_, i) => (i + 1 >= n ? f(a.slice(i + 1 - n, i + 1)) : null));
export const corrWord = (r) => (r == null ? "ข้อมูลไม่พอ" : Math.abs(r) < 0.2 ? "แทบไม่สัมพันธ์" : Math.abs(r) < 0.5 ? (r > 0 ? "สัมพันธ์ทางบวกเล็กน้อย" : "สัมพันธ์ทางลบเล็กน้อย") : r > 0 ? "สัมพันธ์ทางบวกชัดเจน" : "สัมพันธ์ทางลบชัดเจน");
export const cvWord = (c) => (c == null ? "–" : c < 0.25 ? "สม่ำเสมอ" : c < 0.5 ? "ผันผวนปานกลาง" : "ผันผวนสูง");
