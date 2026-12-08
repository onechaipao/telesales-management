// TSM: ประมาณยอดขายรายคนรายวันจากสถิติย้อนหลัง (ใช้เฉพาะข้อมูลก่อนวันที่ประมาณ ไม่แอบดูอนาคต)
//
// ยอดที่คาด(คน, วัน) = [ w × ค่าเฉลี่ยของคนนั้น + (1 − w) × ค่าเฉลี่ยต่อคนของทีม ] × ปัจจัยวันในสัปดาห์ของทีม
//   - ค่าเฉลี่ยของคนนั้น: วันที่ทำงานจริงใน 8 สัปดาห์ก่อนหน้า ตัดค่าที่เกิน 3 เท่าของค่ากลางออก (กันพิมพ์ผิด)
//   - w = n / (n + 5): คนที่มีข้อมูลน้อย (พนักงานใหม่) จะใช้ค่าของทีมช่วยมากขึ้น
//   - ปัจจัยวันในสัปดาห์: ยอดเฉลี่ยของทีมในวันนั้น ÷ ยอดเฉลี่ยทุกวัน (12 สัปดาห์ก่อนหน้า) จำกัด 0.75–1.25
// ช่วงที่น่าจะเป็น = ยอดที่คาด ± ส่วนเบี่ยงเบนมาตรฐาน (รวมกันแบบรากของผลรวมกำลังสอง)

export const LOOKBACK_DAYS = 56;
export const DOW_DAYS = 84;
export const SHRINK_K = 5;

const DAY = 86400000;
const t = (iso) => Date.parse(iso + "T00:00:00Z");
const dow = (iso) => new Date(t(iso)).getUTCDay();
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const sd = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const trim = (a) => { const md = median(a); return md > 0 ? a.filter((x) => x <= md * 3) : a; };

// history: [{ work_date, employee_id, team, sales }] — เฉพาะวันที่ทำงานจริง (sales เป็นตัวเลข)
export function makeForecaster(history) {
  const rows = history.filter((r) => Number.isFinite(+r.sales)).map((r) => ({ ...r, sales: +r.sales, ts: t(r.work_date) }));
  const cache = new Map();

  function teamStats(team, date) {
    const key = team + "|" + date;
    if (cache.has(key)) return cache.get(key);
    const end = t(date), long = rows.filter((r) => r.team === team && r.ts < end && r.ts >= end - DOW_DAYS * DAY);
    const recent = long.filter((r) => r.ts >= end - LOOKBACK_DAYS * DAY);
    const all = trim(long.map((r) => r.sales)), avg = mean(all);
    const byDow = Array.from({ length: 7 }, () => []);
    long.forEach((r) => byDow[dow(r.work_date)].push(r.sales));
    const factor = byDow.map((v) => (v.length >= 4 && avg > 0 ? Math.min(1.25, Math.max(0.75, mean(trim(v)) / avg)) : 1));
    const vals = trim(recent.map((r) => r.sales));
    const s = { mean: mean(vals), sd: sd(vals), factor, n: vals.length };
    cache.set(key, s);
    return s;
  }

  // ยอดที่คาดของคนหนึ่งในวันหนึ่ง
  function expect(employeeId, team, date) {
    const end = t(date);
    const mine = trim(rows.filter((r) => r.employee_id === employeeId && r.ts < end && r.ts >= end - LOOKBACK_DAYS * DAY).map((r) => r.sales));
    const ts = teamStats(team, date);
    const n = mine.length;
    if (!n && !ts.n) return { value: null, sd: null, n: 0, basis: "ไม่มีข้อมูล" };
    const w = n / (n + SHRINK_K);
    const base = w * mean(mine) + (1 - w) * ts.mean;
    const f = ts.factor[dow(date)];
    const spread = n >= 3 ? sd(mine) : ts.sd;
    return { value: base * f, sd: spread * f, n, own: n ? mean(mine) : null, team: ts.mean, factor: f, weight: w,
      basis: n >= 10 ? "ประวัติของตัวเอง" : n ? "ประวัติตัวเอง + ค่าเฉลี่ยทีม" : "ค่าเฉลี่ยทีม (ยังไม่มีประวัติ)" };
  }

  // ยอดรวมที่คาดของกลุ่มคนที่มาทำงานในวันนั้น
  function expectDay(people, date) {
    const each = people.map((p) => ({ ...p, ...expect(p.id, p.team, date) }));
    const ok = each.filter((x) => x.value != null);
    const total = ok.reduce((s, x) => s + x.value, 0);
    const spread = Math.sqrt(ok.reduce((s, x) => s + (x.sd || 0) ** 2, 0));
    return { each, total, low: Math.max(0, total - spread), high: total + spread, missing: each.length - ok.length };
  }

  return { expect, expectDay };
}
