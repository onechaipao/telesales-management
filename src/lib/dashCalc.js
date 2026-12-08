// Pure calculations behind the dashboard: scorecard, segments, page groups, insights.
// Kept free of React so they can be tested in Node.

const n = (v) => Number(v) || 0;
const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);
const sd = (a) => { const m = mean(a); return a.length > 1 ? Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length) : null; };

// percentile rank 0..100 of each value within its list (nulls stay null)
export function percentiles(values) {
  const ok = values.filter((v) => v != null && !Number.isNaN(v)).sort((a, b) => a - b);
  return values.map((v) => {
    if (v == null || Number.isNaN(v) || ok.length < 2) return v == null ? null : 50;
    const below = ok.filter((x) => x < v).length, eq = ok.filter((x) => x === v).length;
    return Math.round(((below + (eq - 1) / 2) / (ok.length - 1)) * 100);
  });
}

// two-sided Mann-Whitney U (normal approximation, tie-corrected) -> p
export function mannWhitneyP(a, b) {
  if (a.length < 3 || b.length < 3) return null;
  const all = [...a.map((v) => ({ v, g: 0 })), ...b.map((v) => ({ v, g: 1 }))].sort((x, y) => x.v - y.v);
  let i = 0, tie = 0;
  while (i < all.length) {
    let j = i; while (j + 1 < all.length && all[j + 1].v === all[i].v) j++;
    const r = (i + j) / 2 + 1; for (let k = i; k <= j; k++) all[k].r = r;
    const t = j - i + 1; tie += t ** 3 - t; i = j + 1;
  }
  const n1 = a.length, n2 = b.length, N = n1 + n2;
  const R1 = all.filter((x) => x.g === 0).reduce((s, x) => s + x.r, 0);
  const U = R1 - (n1 * (n1 + 1)) / 2, mu = (n1 * n2) / 2;
  const sigma = Math.sqrt(((n1 * n2) / 12) * (N + 1 - tie / (N * (N - 1))));
  if (!sigma) return null;
  const z = (Math.abs(U - mu) - 0.5) / sigma;
  return Math.min(1, 2 * (1 - normCdf(z)));
}
function normCdf(z) { // Abramowitz-Stegun
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

const SEG = { star: "ดาวเด่น", rising: "ดาวรุ่ง", slowing: "ฐานแน่น-เริ่มชะลอ", develop: "ต้องเร่งพัฒนา", thin: "ข้อมูลยังไม่พอ" };
export const SEGMENTS = [
  { key: SEG.star, sub: "ผลงานสูง + ยังโต", color: "#0F766E" },
  { key: SEG.rising, sub: "ผลงานยังต่ำกว่ากลุ่ม แต่โตขึ้น", color: "#3E5C9A" },
  { key: SEG.slowing, sub: "ผลงานสูง แต่ช่วงหลังลดลง", color: "#C98A3A" },
  { key: SEG.develop, sub: "ผลงานต่ำกว่ากลุ่ม + ลดลง", color: "#C1443B" },
  { key: SEG.thin, sub: "วันทำงานหรือลีดยังน้อย", color: "#98A2B3" },
];

// people: rows of report_people; daily: rows of dash_person_daily; dates: every date of the range
export function buildScorecard(people, daily, { from, to, today, groupBy = "team" }) {
  const mid = midDate(from, to);
  const byEmp = new Map();
  daily.forEach((d) => { if (!byEmp.has(d.employee_id)) byEmp.set(d.employee_id, []); byEmp.get(d.employee_id).push(d); });
  const rows = people.map((p) => {
    const ds = (byEmp.get(p.employee_id) || []).filter((d) => n(d.bc_sales) > 0).sort((a, b) => (a.work_date < b.work_date ? -1 : 1));
    const vals = ds.map((d) => n(d.bc_sales));
    const h1 = ds.filter((d) => d.work_date <= mid).map((d) => n(d.bc_sales)), h2 = ds.filter((d) => d.work_date > mid).map((d) => n(d.bc_sales));
    const a1 = mean(h1), a2 = mean(h2);
    const m = mean(vals);
    // trend: least-squares slope per day over active days, x 7, relative to the mean
    let trend = null;
    if (vals.length >= 5 && m) {
      const xs = ds.map((d) => dayNum(d.work_date)), xm = mean(xs);
      const num = xs.reduce((s, x, i) => s + (x - xm) * (vals[i] - m), 0), den = xs.reduce((s, x) => s + (x - xm) ** 2, 0);
      trend = den ? ((num / den) * 7) / m : null;
    }
    const pageDays = (byEmp.get(p.employee_id) || []).reduce((s, d) => s + n(d.pages), 0);
    // month forecast: actual so far + last 7 calendar days' average x days left in the month
    let forecast = null;
    const last = to > today ? today : to;
    if (last.slice(0, 7) === to.slice(0, 7)) {
      const dim = new Date(Date.UTC(+last.slice(0, 4), +last.slice(5, 7), 0)).getUTCDate(), left = dim - +last.slice(8);
      const recent = (byEmp.get(p.employee_id) || []).filter((d) => d.work_date > addDaysIso(last, -7) && d.work_date <= last).reduce((s, d) => s + n(d.bc_sales), 0) / 7;
      const mtd = (byEmp.get(p.employee_id) || []).filter((d) => d.work_date.slice(0, 7) === last.slice(0, 7) && d.work_date <= last).reduce((s, d) => s + n(d.bc_sales), 0);
      forecast = mtd + recent * left;
    }
    return {
      ...p, active_days: vals.length, avg_active: m, h1_avg: a1, h2_avg: a2,
      momentum: a1 && a2 && h1.length >= 2 && h2.length >= 2 ? a2 / a1 - 1 : null,
      change_p: mannWhitneyP(h1, h2), trend_wk: trend, cv: m && vals.length >= 3 ? sd(vals) / m : null,
      per_page_day: pageDays ? n(p.bc_sales) / pageDays : null, forecast,
    };
  });
  // percentiles within each team, so people are compared with their own kind of work
  const teams = new Map(); rows.forEach((r) => { const t = (groupBy === "shift" ? r.main_shift : r.team) || "-"; if (!teams.has(t)) teams.set(t, []); teams.get(t).push(r); });
  for (const list of teams.values()) {
    const lvl = percentiles(list.map((r) => (r.ranked && r.perf_index != null ? n(r.perf_index) : null)));
    const lvlFallback = percentiles(list.map((r) => r.avg_active));
    const mom = percentiles(list.map((r) => r.momentum));
    const cons = percentiles(list.map((r) => (r.cv == null ? null : -r.cv)));
    const close = percentiles(list.map((r) => (r.close_rate == null ? null : n(r.close_rate))));
    const days = percentiles(list.map((r) => r.active_days));
    list.forEach((r, i) => {
      r.s_level = lvl[i] ?? lvlFallback[i];
      const parts = [[r.s_level, 0.4], [mom[i], 0.25], [cons[i], 0.15], [close[i], 0.1], [days[i], 0.1]].filter(([v]) => v != null);
      const w = parts.reduce((s, [, x]) => s + x, 0);
      r.score = w ? Math.round((parts.reduce((s, [v, x]) => s + v * x, 0) / w) * 10) / 10 : null;
      r.segment = r.active_days < 5 || r.momentum == null || r.s_level == null ? SEG.thin
        : r.s_level >= 50 ? (r.momentum >= 0 ? SEG.star : SEG.slowing) : (r.momentum >= 0 ? SEG.rising : SEG.develop);
    });
  }
  return rows;
}

// page groups from the page / JST name: "นายบ้าน ...", "POPME ...", "Luxi Home", "R-..." etc.
export function pageGroup(p) {
  const name = (p.page_name || "").trim(), jst = (p.jst_name || "").trim();
  if (/^นายบ้าน/.test(name)) return "นายบ้าน";
  if (/^popme/i.test(name)) return "POPME";
  if (/luxi/i.test(name) || /luxi/i.test(jst)) return "Luxi Home";
  const m = (jst || name).match(/^([A-Za-z])\s*-/);
  if (m) return m[1].toUpperCase() + "-";
  return "อื่น ๆ";
}
export function buildGroups(pages) {
  const m = new Map(); let all = 0;
  pages.forEach((p) => {
    const g = pageGroup(p); if (!m.has(g)) m.set(g, { group: g, pages: 0, sales: 0, leads: 0, orders: 0, h1: 0, h2: 0 });
    const o = m.get(g); o.pages++; o.sales += n(p.fb_sales); o.leads += n(p.leads); o.orders += n(p.orders); o.h1 += n(p.h1_daily); o.h2 += n(p.h2_daily); all += n(p.fb_sales);
  });
  return [...m.values()].map((o) => ({ ...o, share: all ? o.sales / all : 0, close: o.leads ? o.orders / o.leads : null, growth: o.h1 ? o.h2 / o.h1 - 1 : null })).sort((a, b) => b.sales - a.sales);
}

// plain-language findings, each built only from the numbers on the page
export function buildInsights({ T, groups, score, pages, people, recon, fmt }) {
  const out = [];
  const g0 = groups[0];
  const halfChange = T.h1 && T.h2 ? T.h2 / T.h1 - 1 : null;
  out.push({ title: "ภาพรวม", body: [
    halfChange != null ? `ยอดเพจเฉลี่ยต่อวันครึ่งหลังของช่วง ${halfChange >= 0 ? "เพิ่มขึ้น" : "ลดลง"} ${fmt.pct(Math.abs(halfChange))} เทียบครึ่งแรก` : null,
    g0 ? `กลุ่มเพจ "${g0.group}" ทำยอด ${fmt.pct(g0.share)} ของทั้งหมด${g0.share > 0.5 ? " — ยอดกระจุกตัวสูง ถ้ากลุ่มนี้มีปัญหาจะกระทบยอดรวมทันที" : ""}` : null,
    T.top20 ? `เพจ 20% แรกทำยอด ${T.top20}% ของยอดเพจทั้งหมด` : null,
  ].filter(Boolean) });
  const ok = score.filter((r) => r.momentum != null && r.active_days >= 5);
  const up = [...ok].filter((r) => r.momentum > 0.1).sort((a, b) => b.momentum - a.momentum).slice(0, 4);
  if (up.length) out.push({ title: "แนวโน้มขาขึ้น", body: up.map((r) => `${r.nickname} (${r.emp_code}) ยอด/วันครึ่งหลัง ${fmt.signed(r.momentum)}${r.change_p != null && r.change_p < 0.05 ? " · มีนัยสำคัญ" : ""}`), note: "ควรเพิ่มเพจ/ลีดให้ และถอดบทเรียนว่าทำอะไรต่างไป" });
  const down = [...ok].filter((r) => r.momentum < -0.1).sort((a, b) => a.momentum - b.momentum).slice(0, 4);
  const volatile = [...ok].filter((r) => r.cv != null && r.cv > 0.6).sort((a, b) => b.cv - a.cv).slice(0, 2);
  if (down.length || volatile.length) out.push({ title: "สัญญาณเตือน", body: [
    ...down.map((r) => `${r.nickname} (${r.emp_code}) ยอด/วันครึ่งหลัง ${fmt.signed(r.momentum)}${r.change_p != null && r.change_p < 0.05 ? " · มีนัยสำคัญ" : ""}`),
    ...volatile.map((r) => `${r.nickname} ยอดรายวันผันผวนสูง (CV ${r.cv.toFixed(2)})`),
  ] });
  const steady = [...ok].filter((r) => r.cv != null && r.s_level >= 60).sort((a, b) => a.cv - b.cv).slice(0, 2);
  if (steady.length) out.push({ title: "ความสม่ำเสมอ", body: steady.map((r) => `${r.nickname} ผลงานระดับบน (เปอร์เซ็นไทล์ ${r.s_level}) และยอดนิ่งที่สุด (CV ${r.cv.toFixed(2)})`), note: "เหมาะเป็นพี่เลี้ยงให้คนในทีม" });
  const big = pages.filter((p) => n(p.fb_sales) >= 30000 && n(p.h1_daily) > 0).map((p) => ({ ...p, g: n(p.h2_daily) / n(p.h1_daily) - 1 }));
  const pu = [...big].sort((a, b) => b.g - a.g)[0], pdn = [...big].sort((a, b) => a.g - b.g)[0];
  if (pu || pdn) out.push({ title: "เพจที่เปลี่ยนแรงที่สุด", body: [pu && `${pu.page_name} ${fmt.signed(pu.g)}`, pdn && `${pdn.page_name} ${fmt.signed(pdn.g)}`].filter(Boolean), note: "ยอดเพจเฉลี่ยต่อวัน ครึ่งหลังเทียบครึ่งแรก (เฉพาะเพจยอด ≥ 30,000)" });
  const leaveSales = people.filter((p) => n(p.sold_on_leave_days) > 0);
  out.push({ title: "คุณภาพข้อมูล", body: [
    recon.total ? `ยอดเพจกับยอด BC ตรงกัน ${fmt.pct(recon.ok / recon.total)} ของเพจ-วัน` : null,
    leaveSales.length ? `${leaveSales.length} คนมียอดขายในวันที่ตารางกะบอกว่าหยุด/ลา — ตรวจที่หน้ากระทบยอด` : null,
    score.some((r) => r.segment === SEG.thin) ? `${score.filter((r) => r.segment === SEG.thin).length} คนข้อมูลยังไม่พอจัดกลุ่ม` : null,
  ].filter(Boolean) });
  return out.filter((x) => x.body.length);
}

export function midDate(from, to) { return addDaysIso(from, Math.floor((dayNum(to) - dayNum(from)) / 2)); }
function dayNum(iso) { return Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000; }
function addDaysIso(iso, k) { const d = new Date((dayNum(iso) + k) * 86400000); return d.toISOString().slice(0, 10); }
