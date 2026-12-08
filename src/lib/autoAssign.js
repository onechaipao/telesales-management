// Automatic page assignment: page grades, admin capacity, the assignment engine and the forecast.
// Pure functions (no React / Supabase) so they can be tested and reused by the manual screen.

const n = (v) => Number(v) || 0;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const median = (a) => { const s = a.filter((x) => Number.isFinite(x)).sort((x, y) => x - y); if (!s.length) return 0; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const quantile = (s, q) => { if (!s.length) return 0; const i = (s.length - 1) * q, lo = Math.floor(i); return s[lo] + (s[Math.min(s.length - 1, lo + 1)] - s[lo]) * (i - lo); };

/* =========================================================================
   Page grades: each metric scored 0–100 against the other pages (percentile),
   weighted like a KPI, grades cut by rank share — so cut-offs move with the
   overall picture; people only set the weights and the shares.
   ========================================================================= */
export const GRADE_METRICS = [
  { key: "sales", label: "ยอดขาย/วัน", hint: "ยอด BC เฉลี่ยต่อวันที่มีข้อมูล" },
  { key: "leads", label: "ลีด/วัน", hint: "ลีดเฉลี่ยต่อวัน" },
  { key: "close", label: "อัตราปิด", hint: "ออเดอร์ BC ÷ ลีด (เฉพาะวันที่ไฟล์ BC มีออเดอร์)" },
  { key: "aov", label: "AOV", hint: "ยอดขาย ÷ ออเดอร์" },
  { key: "consistency", label: "ความสม่ำเสมอ", hint: "สัดส่วนวันที่มียอด และยอดแต่ละวันแกว่งน้อยแค่ไหน" },
  { key: "growth", label: "การเติบโต", hint: "ยอด/วัน เทียบกับช่วงก่อนหน้าที่ยาวเท่ากัน" },
  { key: "spl", label: "ยอดต่อลีด", hint: "ยอดขาย ÷ ลีด" },
];
export const DEFAULT_GRADING = {
  window: 30,
  minDays: 7,
  group: "all",            // all | team : who a page is compared with
  weights: { sales: 35, leads: 20, close: 20, aov: 15, consistency: 10, growth: 0, spl: 0 },
  grades: [{ g: "A", share: 15, color: "#0F766E" }, { g: "B", share: 25, color: "#3E5C9A" }, { g: "C", share: 35, color: "#C98A3A" }, { g: "D", share: 25, color: "#C1443B" }],
};

export function pageMetrics(s) {
  const days = n(s.days);
  if (!days) return null;
  const sales = n(s.sales) / days, leads = n(s.leads) / days;
  const mean = n(s.sales) / days, cv = mean > 0 ? n(s.sd_sales) / mean : 1;
  return {
    sales, leads,
    close: n(s.order_leads) > 0 ? n(s.orders) / n(s.order_leads) : null,
    aov: n(s.orders) > 0 ? n(s.order_sales) / n(s.orders) : null,
    consistency: 0.5 * (n(s.sale_days) / days) + 0.5 / (1 + cv),
    growth: n(s.prev_days) >= 3 && n(s.prev_sales) > 0 ? (sales / (n(s.prev_sales) / n(s.prev_days))) - 1 : null,
    spl: leads > 0 ? sales / leads : null,
  };
}

// stats: page_stats rows; pages: registry; locks: [{page_id, grade}]
// returns Map page_id -> { grade, score, parts: {metric: {value, pct}}, locked, days, reason }
export function gradePages(stats, pages, cfg = DEFAULT_GRADING, locks = []) {
  const W = cfg.weights || {};
  const wsum = Object.values(W).reduce((a, b) => a + n(b), 0) || 1;
  const pageBy = new Map(pages.map((p) => [p.id, p]));
  const lockBy = new Map(locks.map((l) => [l.page_id, l]));
  const out = new Map();
  const rows = stats.map((s) => ({ id: s.page_id, days: n(s.days), m: pageMetrics(s), team: pageBy.get(s.page_id)?.team || "" }))
    .filter((r) => pageBy.has(r.id));
  const eligible = rows.filter((r) => r.m && r.days >= n(cfg.minDays));
  const groups = new Map();
  eligible.forEach((r) => { const k = cfg.group === "team" ? r.team : "_"; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); });
  for (const list of groups.values()) {
    // percentile of each metric within the group (ties share the middle rank; missing = 50)
    const pct = {};
    for (const mt of GRADE_METRICS) {
      const vals = list.map((r) => r.m[mt.key]).filter((v) => v != null && Number.isFinite(v)).sort((a, b) => a - b);
      pct[mt.key] = (v) => {
        if (v == null || !Number.isFinite(v) || vals.length < 2) return 50;
        let lo = 0, eq = 0; for (const x of vals) { if (x < v) lo++; else if (x === v) eq++; }
        return Math.round(((lo + eq / 2) / vals.length) * 100);
      };
    }
    list.forEach((r) => {
      const parts = {}; let sc = 0;
      for (const mt of GRADE_METRICS) {
        const p = pct[mt.key](r.m[mt.key]);
        parts[mt.key] = { value: r.m[mt.key], pct: p };
        sc += p * n(W[mt.key]);
      }
      r.score = Math.round((sc / wsum) * 10) / 10; r.parts = parts;
    });
    // cut grades by rank share
    const sorted = [...list].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    const shares = cfg.grades || DEFAULT_GRADING.grades;
    const tot = shares.reduce((a, g) => a + n(g.share), 0) || 1;
    let i = 0, acc = 0;
    shares.forEach((g, gi) => {
      acc += n(g.share);
      const end = gi === shares.length - 1 ? sorted.length : Math.round((acc / tot) * sorted.length);
      for (; i < end; i++) out.set(sorted[i].id, { grade: g.g, score: sorted[i].score, parts: sorted[i].parts, days: sorted[i].days, rank: i + 1, of: sorted.length });
    });
  }
  rows.filter((r) => !out.has(r.id)).forEach((r) => out.set(r.id, { grade: null, score: null, parts: null, days: r.days, reason: `ข้อมูล ${r.days} วัน (ต้องมีอย่างน้อย ${cfg.minDays} วัน)` }));
  lockBy.forEach((l, id) => { const g = out.get(id) || { score: null, parts: null, days: 0 }; out.set(id, { ...g, computed: g.grade, grade: l.grade, locked: true, note: l.note }); });
  return out;
}

// short explanation: the strongest and weakest weighted metrics
export function gradeReason(g, cfg = DEFAULT_GRADING) {
  if (!g) return "";
  if (g.locked) return `ล็อกเกรดโดยหัวหน้า${g.computed ? ` (ระบบคำนวณได้ ${g.computed})` : ""}${g.note ? ` · ${g.note}` : ""}`;
  if (!g.parts) return g.reason || "ยังไม่จัดเกรด";
  const used = GRADE_METRICS.filter((m) => n(cfg.weights?.[m.key]) > 0).map((m) => ({ ...m, p: g.parts[m.key].pct }));
  const hi = [...used].sort((a, b) => b.p - a.p).slice(0, 2), lo = [...used].sort((a, b) => a.p - b.p).slice(0, 1);
  return `คะแนน ${g.score} (อันดับ ${g.rank}/${g.of}) · เด่น: ${hi.map((m) => `${m.label} ${m.p}`).join(", ")} · ต่ำสุด: ${lo.map((m) => `${m.label} ${m.p}`).join(", ")}`;
}

/* =========================================================================
   Capacity: leads per admin per day. Recommended from where extra leads stop
   turning into orders; the Supervisor picks auto (with a strictness level) or fixed numbers.
   ========================================================================= */
export const DEFAULT_CAPACITY = { mode: "auto", level: "normal", target: 600, ceiling: 850, window: 30 };
export const CAPACITY_LEVELS = [{ value: "strict", label: "เข้มงวด", f: 0.85 }, { value: "normal", label: "ปกติ", f: 1 }, { value: "loose", label: "ผ่อนปรน", f: 1.15 }];

export function recommendCapacity(points) {
  const pts = points.map((p) => ({ l: n(p.leads), o: n(p.orders), s: n(p.sales) })).filter((p) => p.l > 0);
  const N = pts.length;
  if (N < 60) return { ok: false, n: N, reason: `ข้อมูลยังไม่พอ (${N} คน-วัน · ต้องมีอย่างน้อย 60)` };
  const L = pts.reduce((a, p) => a + p.l, 0), O = pts.reduce((a, p) => a + p.o, 0);
  const C = O / L;
  const sl = pts.map((p) => p.l).sort((a, b) => a - b);
  const top = quantile(sl, 0.98);
  const step = Math.max(50, Math.round(top / 12 / 50) * 50);
  const bands = [];
  for (let lo = 0; lo < top; lo += step) {
    const b = pts.filter((p) => p.l >= lo && p.l < lo + step);
    if (b.length < 5) continue;
    const bl = b.reduce((a, p) => a + p.l, 0), bo = b.reduce((a, p) => a + p.o, 0);
    bands.push({ lo, hi: lo + step, n: b.length, leads: bl / b.length, orders: bo / b.length, conv: bo / bl, sales: b.reduce((a, p) => a + p.s, 0) / b.length });
  }
  // smoothed orders curve, then marginal orders per extra lead
  const sm = bands.map((b, i) => { const w = bands.slice(Math.max(0, i - 1), i + 2); return { ...b, so: w.reduce((a, x) => a + x.orders * x.n, 0) / w.reduce((a, x) => a + x.n, 0), sl: w.reduce((a, x) => a + x.leads * x.n, 0) / w.reduce((a, x) => a + x.n, 0) }; });
  let target = null, ceiling = null;
  for (let i = 1; i < sm.length; i++) {
    const m = (sm[i].so - sm[i - 1].so) / Math.max(1, sm[i].sl - sm[i - 1].sl);
    sm[i].marginal = m;
    if (target == null && m < C / 2) target = sm[i - 1].sl;
    if (ceiling == null && target != null && m < C * 0.2) ceiling = sm[i - 1].sl;
  }
  let found = true;
  if (target == null) { target = quantile(sl, 0.75); found = false; }
  if (ceiling == null) { ceiling = Math.max(target * 1.3, quantile(sl, 0.95)); found = false; }
  ceiling = Math.max(ceiling, target * 1.15);
  const heavy = pts.filter((p) => p.l > target).length;
  const confidence = !found ? "ต่ำ" : N >= 300 && heavy >= 30 ? "สูง" : N >= 120 && heavy >= 12 ? "ปานกลาง" : "ต่ำ";
  const r10 = (v) => Math.round(v / 10) * 10;
  return { ok: true, n: N, heavy, conv: C, target: r10(target), ceiling: r10(ceiling), confidence, found, bands: sm, medianLeads: median(sl) };
}

export function effectiveCapacity(cfg = DEFAULT_CAPACITY, rec) {
  if (cfg.mode === "manual" || !rec?.ok) return { target: n(cfg.target) || 600, ceiling: n(cfg.ceiling) || 850, source: cfg.mode === "manual" ? "manual" : "fallback" };
  const f = CAPACITY_LEVELS.find((x) => x.value === cfg.level)?.f || 1;
  return { target: Math.round(rec.target * f / 10) * 10, ceiling: Math.round(rec.ceiling * f / 10) * 10, source: "auto" };
}

/* =========================================================================
   People: rank tier from the page-adjusted index (report_people).
   ========================================================================= */
export function personTiers(people) {
  const ranked = people.filter((p) => p.ranked && p.perf_index != null).sort((a, b) => n(b.perf_index) - n(a.perf_index));
  const m = new Map();
  ranked.forEach((p, i) => {
    const q = ranked.length > 1 ? 1 - i / (ranked.length - 1) : 0.5;     // 1 = best
    m.set(p.employee_id, { q, tier: q >= 0.7 ? "A" : q >= 0.3 ? "B" : "C", index: n(p.perf_index) });
  });
  people.filter((p) => !m.has(p.employee_id)).forEach((p) => m.set(p.employee_id, { q: 0.4, tier: "ใหม่", index: null }));
  return m;
}

/* =========================================================================
   Basic logics and mixed formulas share one engine: a weighted score per
   (admin, page) with hard limits; logics are fixed weight sets.
   ========================================================================= */
export const FACTORS = [
  { key: "balance", label: "เกลี่ยภาระให้เท่ากัน", hint: "ให้เพจกับคนที่ภาระน้อยที่สุดก่อน" },
  { key: "perf", label: "คนเก่งได้เพจสำคัญ", hint: "จับคู่แรงค์ของคนกับเกรดของเพจ" },
  { key: "rank", label: "กระจายเกรดเพจให้ทั่วถึง", hint: "แต่ละคนได้เพจ A/B/C/D ปนกันใกล้เคียงกัน" },
  { key: "fit", label: "คนที่ทำเพจนั้นได้ดี", hint: "ดูอัตราปิดของคนนั้นบนเพจนั้นในอดีต" },
  { key: "cont", label: "ความต่อเนื่อง", hint: "คนเดิมดูเพจเดิม ลดการย้ายเพจ" },
];
export const LOGICS = [
  { key: "balance", label: "เกลี่ยภาระให้เท่ากัน", desc: "เรียงเพจจากลีดมากไปน้อย แล้วให้คนที่ภาระน้อยที่สุดเสมอ", weights: { balance: 100 } },
  { key: "perf", label: "ตามประสิทธิภาพ", desc: "เพจเกรดสูงไปอยู่กับคนแรงค์สูง ภายใต้เพดานลีดต่อคน", weights: { perf: 70, balance: 30 } },
  { key: "rank", label: "กระจายตามแรงค์", desc: "ทุกคนได้เพจ A/B/C/D ปนกัน คนเก่งกระจายไปทุกกลุ่มเพจ", weights: { rank: 70, balance: 30 } },
  { key: "fit", label: "คนเก่งเพจไหนอยู่เพจนั้น", desc: "ใช้ผลงานจริงของแต่ละคนในแต่ละเพจ (ข้อมูลน้อยจะใช้ค่าเฉลี่ยแทน)", weights: { fit: 70, balance: 30 } },
  { key: "cont", label: "รักษาความต่อเนื่อง", desc: "ย้ายเพจให้น้อยที่สุดจากแผนก่อนหน้า เติมเฉพาะส่วนที่ขาด", weights: { cont: 70, balance: 30 } },
  { key: "piles", label: "แบ่งเป็นกองเท่ากัน", desc: "แบ่งเพจทั้งหมดเป็นกองเท่าจำนวนคนในแต่ละกะ ทุกกองมีจำนวนเพจ ลีด ยอดขาย เพจที่มียอดขาย และเพจยอดขาย 10,000+ ใกล้เคียงกัน แล้วให้คนละกอง (ไม่ดูแรงค์และเพดานลีด)", weights: { balance: 100 }, piles: true },
];
export const DEFAULT_PARAMS = { weights: { balance: 40, perf: 15, rank: 15, fit: 10, cont: 20 }, balanceBy: "leads", cover: false, topNeedsTier: "", scope: "all" };

/* Hours of the day a shift covers, as a 24-bit mask (bit h = the hour h:00–h:59). Crosses midnight when it ends before it starts.
   A shift without times (or no shift at all) counts as covering the whole day, so it never forces extra people. */
export const FULL_DAY = (1 << 24) - 1;
export function shiftMask(start, end) {
  if (!start || !end) return FULL_DAY;
  const hm = (t) => { const [h, m] = String(t).split(":").map(Number); return h + (m || 0) / 60; };
  const a = Math.floor(hm(start)) % 24, b = Math.ceil(hm(end)) % 24;
  let m = 0, h = a;
  do { m |= 1 << h; h = (h + 1) % 24; } while (h !== b);     // same start and end = all 24 hours
  return m;
}
export function shiftHoursOf(shifts) { return new Map((shifts || []).map((s) => [s.code, shiftMask(s.start_time, s.end_time)])); }
export const bits = (m) => { let c = 0; while (m) { m &= m - 1; c++; } return c; };
const maskOf = (hours, code) => (hours && code && hours.has(code) ? hours.get(code) : FULL_DAY);
export function hoursText(m) {
  const out = []; let h = 0;
  while (h < 24) { if (m & (1 << h)) { const a = h; while (h < 24 && m & (1 << h)) h++; out.push(`${String(a).padStart(2, "0")}–${String(h).padStart(2, "0")}`); } else h++; }
  return out.join(", ");
}

/* Page-days where, in some hour somebody (of the chosen teams) is on shift, nobody is assigned to the page. */
export function coverageGaps({ rows, dates, workers, pagesInScope, shiftHours }) {
  const shiftOn = new Map(); workers.forEach((l, d) => l.forEach((w) => shiftOn.set(`${d}|${w.id}`, w.shift)));
  const by = new Map();
  rows.forEach((r) => {
    const k = `${r.work_date}|${r.page_id}`;
    const sc = shiftOn.has(`${r.work_date}|${r.employee_id}`) ? shiftOn.get(`${r.work_date}|${r.employee_id}`) : r.shift_code;
    by.set(k, (by.get(k) || 0) | maskOf(shiftHours, sc));
  });
  const list = []; const pages = new Set();
  for (const d of dates) {
    const need = (workers.get(d) || []).reduce((a, w) => a | maskOf(shiftHours, w.shift), 0);
    if (!need) continue;
    for (const p of pagesInScope) {
      const have = by.get(`${d}|${p}`);
      if (have === undefined) continue;                       // no one at all — already counted as an uncovered page
      const miss = need & ~have;
      if (miss) { list.push({ date: d, page_id: p, miss }); pages.add(p); }
    }
  }
  return { pageDays: list.length, pages: pages.size, list };
}

// how far one person's page count may go above the least-loaded one (0.15 = +15%, plus 3 pages)
export const PAGE_SPREAD = 0.15;
const TIER_ORDER = { A: 0, B: 1, C: 2, "ใหม่": 3 };

/**
 * dates: ["2026-12-01", ...]
 * workers: Map date -> [{ id, code, shift }]
 * pages: [{ id, leads, sales, grade, gscore (0..1), minAdmins }]
 * tiers: Map employee -> { q, tier }
 * pair: Map "emp|page" -> { l, o }
 * pageConv: Map page -> conv
 * prevPairs: Set "emp|page" (plan just before the range)
 * fixed: [{ work_date, page_id, employee_id, shift_code }] kept as they are (locks / pages not re-planned)
 * shiftHours: Map shift code -> 24-bit hour mask. Default: one owner per page (what people mean by "my pages").
 *   With params.cover every page gets someone in every hour
 *   that anyone in the pool works that day — e.g. a morning + an evening + a night person — not just "someone that day".
 */
export function buildPlan({ dates, workers, pages, tiers, pair, pageConv, prevPairs, fixed = [], params = DEFAULT_PARAMS, capacity, shiftHours }) {
  if (params.piles) return buildPiles({ dates, workers, pages, prevPairs, fixed, cover: params.cover === true, shiftHours });
  const cover = params.cover === true || !!params.perShift;
  const W = params.weights || {};
  const wsum = Object.values(W).reduce((a, b) => a + n(b), 0) || 1;
  const w = Object.fromEntries(FACTORS.map((f) => [f.key, n(W[f.key]) / wsum]));
  const target = n(capacity?.target) || 600, ceiling = n(capacity?.ceiling) || 850;
  const alpha = params.balanceBy === "sales" ? 1 : params.balanceBy === "mix" ? 0.5 : 0;
  const meanL = (pages.reduce((a, p) => a + n(p.leads), 0) / Math.max(1, pages.length)) || 1;
  const meanS = (pages.reduce((a, p) => a + n(p.sales), 0) / Math.max(1, pages.length)) || 1;
  const unitOf = (p) => (1 - alpha) * n(p.leads) / meanL + alpha * n(p.sales) / meanS;
  // largest pages first (packs loads evenly); grade only breaks ties — the score decides who gets what
  const order = [...pages].sort((a, b) => n(b.leads) - n(a.leads) || n(b.gscore) - n(a.gscore) || a.id.localeCompare(b.id));
  const gradeCount = {}; pages.forEach((p) => { gradeCount[p.grade || "-"] = (gradeCount[p.grade || "-"] || 0) + 1; });
  const fixedBy = new Map(); fixed.forEach((f) => { if (!fixedBy.has(f.work_date)) fixedBy.set(f.work_date, []); fixedBy.get(f.work_date).push(f); });
  const fixedPages = new Set(fixed.map((f) => `${f.work_date}|${f.page_id}`));
  const rows = [];
  let prev = prevPairs || new Set();

  const fitOf = (e, p) => {
    const c = pageConv.get(p.id); const x = pair.get(`${e}|${p.id}`);
    if (!c || !x || n(x.l) <= 0) return 0;
    const K = 60; const shr = (n(x.o) + K * c) / (n(x.l) + K);
    return clamp(shr / c - 1, -1, 1);
  };

  for (const d of dates) {
    const pool = workers.get(d) || [];
    const today = new Set();
    if (pool.length) {
      const P = pool.length;
      const mOf = new Map(pool.map((x) => [x.id, maskOf(shiftHours, x.shift)]));
      const need = cover ? pool.reduce((a, x) => a | mOf.get(x.id), 0) : 0;
      const needN = bits(need) || 1;
      const st = new Map(pool.map((x) => [x.id, { unit: 0, leads: 0, pages: 0, g: {} }]));
      const totUnits = pages.reduce((a, p) => a + unitOf(p), 0);
      const avgUnit = totUnits / P || 1;
      // page count is balanced too: lead balance alone let a pairing factor (perf / rank / fit) pile the many
      // low-lead pages onto a few people (seen: 80 vs 300+ pages in one day)
      const avgPages = Math.max(1, pages.reduce((a, p) => a + Math.min(P, Math.max(n(p.minAdmins) || 1, Math.ceil(n(p.leads) / ceiling) || 1)), 0) / P);
      const place = (e, p, k) => {
        const s = st.get(e); if (!s) return;
        s.unit += unitOf(p) / k; s.leads += n(p.leads) / k; s.pages += 1; s.g[p.grade || "-"] = (s.g[p.grade || "-"] || 0) + 1;
        rows.push({ work_date: d, page_id: p.id, employee_id: e, shift_code: pool.find((x) => x.id === e)?.shift || null });
        today.add(`${e}|${p.id}`);
      };
      // pages already fixed for this day (locks / out of scope) count toward the load first
      const fxAll = fixedBy.get(d) || [];
      const fx = fxAll.filter((f) => st.has(f.employee_id));
      const fxPer = new Map(); fxAll.forEach((f) => fxPer.set(f.page_id, (fxPer.get(f.page_id) || 0) + 1));
      const fxMask = new Map(); fxAll.forEach((f) => fxMask.set(f.page_id, (fxMask.get(f.page_id) || 0) | maskOf(shiftHours, f.shift_code)));
      const fxWho = new Map(); fxAll.forEach((f) => { if (!fxWho.has(f.page_id)) fxWho.set(f.page_id, new Set()); fxWho.get(f.page_id).add(f.employee_id); });
      const pageBy = new Map(pages.map((p) => [p.id, p]));
      fx.forEach((f) => { const p = pageBy.get(f.page_id); const s = st.get(f.employee_id); if (p && s) { s.unit += unitOf(p) / fxPer.get(f.page_id); s.leads += n(p.leads) / fxPer.get(f.page_id); s.pages++; s.g[p.grade || "-"] = (s.g[p.grade || "-"] || 0) + 1; today.add(`${f.employee_id}|${p.id}`); } });
      for (const p of order) {
        const isFixed = fixedPages.has(`${d}|${p.id}`);
        let covered = isFixed ? (fxMask.get(p.id) || 0) : 0;
        // a fixed page is only topped up for hours nobody covers yet
        if (isFixed && (!cover || (covered & need) === need)) continue;
        const L = n(p.leads);
        const k = isFixed ? 0 : Math.min(P, Math.max(n(p.minAdmins) || 1, Math.ceil(L / ceiling) || 1));
        const on = new Set(isFixed ? fxWho.get(p.id) : []);
        const picked = [];
        const kk = Math.max(1, k);
        for (let j = 0; j < P; j++) {
          const gap = need & ~covered;
          if (j >= k && !gap) break;
          let cands = pool.filter((x) => !on.has(x.id));
          if (j >= k) cands = cands.filter((x) => mOf.get(x.id) & gap);     // extra people only to fill uncovered hours
          if (params.topNeedsTier && p.grade === "A") {
            const lim = TIER_ORDER[params.topNeedsTier];
            const ok = cands.filter((x) => (TIER_ORDER[tiers.get(x.id)?.tier] ?? 3) <= lim);
            if (ok.length) cands = ok;
          }
          let best = null, bestS = -Infinity;
          // nobody gets far more pages than the least-loaded candidate
          const capPages = Math.min(...cands.map((x) => st.get(x.id)?.pages ?? 0)) * (1 + PAGE_SPREAD) + 3;
          for (const x of cands) {
            const s = st.get(x.id), t = tiers.get(x.id) || { q: 0.4 };
            const addL = L / kk, addU = unitOf(p) / kk;
            let sc = 0;
            sc += w.balance * -((s.unit + addU) / avgUnit);
            sc += w.perf * ((t.q - 0.5) * 2) * ((n(p.gscore) - 0.5) * 2);
            const exp = ((gradeCount[p.grade || "-"] || 1) / P);
            sc += w.rank * -(((s.g[p.grade || "-"] || 0) + 1) / Math.max(0.5, exp));
            sc += w.fit * fitOf(x.id, p);
            sc += w.cont * (prev.has(`${x.id}|${p.id}`) ? 1 : 0);
            if (cover && j > 0) sc += 0.6 * bits(mOf.get(x.id) & gap) / needN;   // prefer people who cover the missing hours
            const after = s.leads + addL;
            if (after > ceiling) sc -= 5 + (after - ceiling) / ceiling;
            else if (after > target) sc -= ((after - target) / target);
            sc -= 0.8 * ((s.pages + 1) / avgPages);             // keep page counts close
            if (s.pages + 1 > capPages) sc -= 5 + (s.pages + 1 - capPages) / avgPages;
            if (sc > bestS + 1e-9 || (Math.abs(sc - bestS) <= 1e-9 && best && (x.code || "") < (best.code || ""))) { bestS = sc; best = x; }
          }
          if (!best) break;
          on.add(best.id); picked.push(best.id); covered |= mOf.get(best.id);
        }
        const share = picked.length + (isFixed ? (fxPer.get(p.id) || 0) : 0);
        picked.forEach((e) => place(e, p, share));
      }
    }
    // fixed rows are returned too, so the plan is complete for the day
    (fixedBy.get(d) || []).forEach((f) => rows.push({ ...f, fixed: true }));
    prev = new Set([...today, ...(fixedBy.get(d) || []).map((f) => `${f.employee_id}|${f.page_id}`)]);
  }
  return rows;
}
/* "Equal piles" (like the Copilot sheet): split the pages into as many piles as there are people in a shift,
   piles as equal as possible on page count, leads, sales, pages with sales and pages with sales >= BIG_SALES;
   each person in that shift takes one pile. With whole-day cover every shift group gets its own set of piles,
   so every page has someone in every shift. Ranks and lead caps are not used. Continuity: a pile goes to the
   person who held most of its pages in the previous plan. */
export const BIG_SALES = 10000;
export function splitPiles(pages, m) {
  const M = Math.max(1, m);
  const piles = Array.from({ length: M }, () => ({ pages: [], count: 0, leads: 0, sales: 0, withSales: 0, big: 0 }));
  const add = (x, p) => { x.pages.push(p); x.count++; x.leads += n(p.leads); x.sales += n(p.sales); if (n(p.sales) > 0) x.withSales++; if (n(p.sales) >= BIG_SALES) x.big++; };
  const pick = (ok, key, tie) => piles.reduce((b, x) => (!ok(x) ? b : !b || x[key] < b[key] - 1e-9 || (Math.abs(x[key] - b[key]) <= 1e-9 && tie(x) < tie(b)) ? x : b), null);
  const byId = (a, b) => String(a.id).localeCompare(String(b.id));
  const selling = pages.filter((p) => n(p.sales) > 0).sort((a, b) => n(b.sales) - n(a.sales) || n(b.leads) - n(a.leads) || byId(a, b));
  const rest = pages.filter((p) => !(n(p.sales) > 0)).sort((a, b) => n(b.leads) - n(a.leads) || byId(a, b));
  // how many of each kind every pile takes: equal, the remainder one each to the first piles
  const quota = (total) => Array.from({ length: M }, (_, i) => Math.floor(total / M) + (i < total % M ? 1 : 0));
  const qBig = quota(selling.filter((p) => n(p.sales) >= BIG_SALES).length), qWs = quota(selling.length), qAll = quota(pages.length);
  piles.forEach((x, i) => { x.i = i; });
  // 1) pages with sales, biggest first, to the pile with the lowest sales (equal numbers of selling and 10k+ pages per pile)
  for (const p of selling) {
    const big = n(p.sales) >= BIG_SALES;
    const x = pick((x) => x.withSales < qWs[x.i] && (big ? x.big < qBig[x.i] : x.withSales - x.big < qWs[x.i] - qBig[x.i]), "sales", (x) => x.leads) || pick(() => true, "sales", (x) => x.leads);
    add(x, p);
  }
  // 2) pages without sales, most chats first, to the pile with the fewest chats (equal page counts)
  for (const p of rest) add(pick((x) => x.count < qAll[x.i], "leads", (x) => x.count) || pick(() => true, "count", (x) => x.leads), p);
  // 3) even out chats and sales together: swap two pages of the same kind (selling / 10k+ / none) between piles
  //    while that brings both piles closer to the fair share; counts per kind never change
  const tS = pages.reduce((a, p) => a + n(p.sales), 0) / M || 1, tL = pages.reduce((a, p) => a + n(p.leads), 0) / M || 1;
  const dev = (s, l) => ((s - tS) / tS) ** 2 + ((l - tL) / tL) ** 2;
  const kind = (p) => (n(p.sales) >= BIG_SALES ? 2 : n(p.sales) > 0 ? 1 : 0);
  for (let pass = 0; pass < 6 && M > 1; pass++) {
    let moved = false;
    for (let i = 0; i < M; i++) for (let j = i + 1; j < M; j++) {
      const X = piles[i], Y = piles[j];
      for (let a = 0; a < X.pages.length; a++) {
        const p = X.pages[a]; let bestB = -1, bestGain = 1e-9;
        const before = dev(X.sales, X.leads) + dev(Y.sales, Y.leads);
        for (let b = 0; b < Y.pages.length; b++) {
          const q = Y.pages[b]; if (kind(p) !== kind(q)) continue;
          const ds = n(q.sales) - n(p.sales), dl = n(q.leads) - n(p.leads);
          const gain = before - dev(X.sales + ds, X.leads + dl) - dev(Y.sales - ds, Y.leads - dl);
          if (gain > bestGain) { bestGain = gain; bestB = b; }
        }
        if (bestB < 0) continue;
        const q = Y.pages[bestB], ds = n(q.sales) - n(p.sales), dl = n(q.leads) - n(p.leads);
        X.pages[a] = q; Y.pages[bestB] = p; X.sales += ds; X.leads += dl; Y.sales -= ds; Y.leads -= dl; moved = true;
      }
    }
    if (!moved) break;
  }
  return piles;
}
function buildPiles({ dates, workers, pages, prevPairs, fixed, cover, shiftHours }) {
  const rows = []; let prev = prevPairs || new Set();
  const fixedBy = new Map(); fixed.forEach((f) => { if (!fixedBy.has(f.work_date)) fixedBy.set(f.work_date, []); fixedBy.get(f.work_date).push(f); });
  for (const d of dates) {
    const pool = workers.get(d) || [], fx = fixedBy.get(d) || [], today = new Set();
    // shift groups: people with the same hours share one set of piles (no cover: everyone is one group)
    const groups = cover ? [...groupBy(pool, (x) => maskOf(shiftHours, x.shift)).entries()] : [[FULL_DAY, pool]];
    for (const [gm, people] of groups) {
      // a page already locked to someone covering all of this group's hours is not re-planned for this group
      const done = new Set(fx.filter((f) => (maskOf(shiftHours, f.shift_code) & gm) === gm).map((f) => f.page_id));
      const piles = splitPiles(pages.filter((p) => !done.has(p.id)), people.length);
      const free = [...people];
      // hand piles out biggest overlap with the previous plan first
      const pairs = [];
      piles.forEach((pl, i) => free.forEach((x) => pairs.push({ i, x, o: pl.pages.reduce((a, p) => a + (prev.has(`${x.id}|${p.id}`) ? 1 : 0), 0) })));
      pairs.sort((a, b) => b.o - a.o || a.i - b.i || String(a.x.code || "").localeCompare(String(b.x.code || "")));
      const gotPile = new Set(), gotPerson = new Set();
      for (const { i, x } of pairs) {
        if (gotPile.has(i) || gotPerson.has(x.id)) continue;
        gotPile.add(i); gotPerson.add(x.id);
        for (const p of piles[i].pages) { rows.push({ work_date: d, page_id: p.id, employee_id: x.id, shift_code: x.shift || null }); today.add(`${x.id}|${p.id}`); }
      }
    }
    fx.forEach((f) => rows.push({ ...f, fixed: true }));
    prev = new Set([...today, ...fx.map((f) => `${f.employee_id}|${f.page_id}`)]);
  }
  return rows;
}
function groupBy(list, f) { const m = new Map(); list.forEach((x) => { const k = f(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); }); return m; }

/* =========================================================================
   Summary + forecast of any plan (automatic, formula or hand-made).
   ========================================================================= */
/**
 * rows: [{ work_date, page_id, employee_id }]
 * pageLoad: Map page -> { leads, sales }   (expected per day)
 * pageConv / pageAov: Map page -> number
 * personConv: Map employee -> conv (shrunk); overall: { conv, aov }
 * dailyCv: day-to-day variation of total sales (relative)
 */
export function forecastPlan({ rows, dates, pagesInScope, workers, pageLoad, pair, pageConv, pageAov, personConv, overall, capacity, dailyCv = 0.15, grades, calib = 1 }) {
  const target = n(capacity?.target) || 600, ceiling = n(capacity?.ceiling) || 850;
  const C = overall?.conv || 0.35, A = overall?.aov || 250;
  const K = 150;                       // strong pull toward the page x person average: past pair results regress to the mean
  const per = new Map();               // employee -> accum
  let orders = 0, sales = 0, leadsCovered = 0, leadsAll = 0, known = 0, knownBase = 0, overDays = 0, personDays = 0;
  const uncovered = [];                // { date, page, leads }
  const byDate = groupBy(rows, (r) => r.work_date);
  for (const d of dates) {
    const rs = byDate.get(d) || [];
    const byPage = groupBy(rs, (r) => r.page_id);
    for (const pid of pagesInScope) {
      const L = n(pageLoad.get(pid)?.leads); leadsAll += L;
      if (!byPage.has(pid)) { if (L > 0) uncovered.push({ date: d, page_id: pid, leads: L }); continue; }
      leadsCovered += L;
    }
    const pd = new Map();              // employee -> { leads, rawOrders, sales }
    byPage.forEach((list, pid) => {
      const L = n(pageLoad.get(pid)?.leads), k = list.length;
      const cp = pageConv.get(pid) || C, ap = pageAov.get(pid) || A;
      list.forEach((r) => {
        const e = r.employee_id, sh = L / k;
        const f = (personConv.get(e) || C) / C;
        const x = pair.get(`${e}|${pid}`);
        const conv = x && n(x.l) > 0 ? (n(x.o) + K * cp * f) / (n(x.l) + K) : cp * f;
        if (x && n(x.l) >= 30) known += sh; knownBase += sh;
        const q = pd.get(e) || { leads: 0, raw: 0, salesRaw: 0, pages: new Set(), grades: {} };
        q.leads += sh; q.raw += sh * conv; q.salesRaw += sh * conv * ap; q.pages.add(pid);
        const g = grades?.get(pid)?.grade || "-"; q.grades[g] = (q.grades[g] || 0) + 1;
        pd.set(e, q);
      });
    });
    pd.forEach((q, e) => {
      // saturation seen in the data: past the target extra leads convert at about half, past the ceiling almost nothing
      const eff = q.leads <= target ? 1 : (target + 0.5 * (Math.min(q.leads, ceiling) - target) + 0.1 * Math.max(0, q.leads - ceiling)) / q.leads;
      const o = q.raw * eff * calib, s = q.salesRaw * eff * calib;
      orders += o; sales += s; personDays++;
      if (q.leads > ceiling) overDays++;
      const a = per.get(e) || { days: 0, leads: 0, orders: 0, sales: 0, pages: new Set(), grades: {}, over: 0 };
      a.days++; a.leads += q.leads; a.orders += o; a.sales += s; q.pages.forEach((p) => a.pages.add(p));
      Object.entries(q.grades).forEach(([g, c]) => { a.grades[g] = (a.grades[g] || 0) + c; });
      if (q.leads > ceiling) a.over++;
      per.set(e, a);
    });
  }
  const D = Math.max(1, dates.length);
  const knownShare = knownBase ? known / knownBase : 0;
  const rel = Math.sqrt((dailyCv / Math.sqrt(D)) ** 2 + (0.05 + 0.1 * (1 - knownShare)) ** 2);
  const people = [...per.entries()].map(([id, a]) => ({ id, days: a.days, leadsPerDay: a.leads / a.days, ordersPerDay: a.orders / a.days, salesPerDay: a.sales / a.days, pages: a.pages.size, grades: a.grades, overDays: a.over }));
  const lpd = people.map((p) => p.leadsPerDay);
  const mean = lpd.reduce((a, b) => a + b, 0) / Math.max(1, lpd.length);
  const sd = Math.sqrt(lpd.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, lpd.length));
  const working = workers ? dates.reduce((a, d) => a + (workers.get(d)?.length || 0), 0) : personDays;
  return {
    days: D, orders, sales, salesPerDay: sales / D, ordersPerDay: orders / D,
    lo: sales * (1 - 1.28 * rel), hi: sales * (1 + 1.28 * rel), rel,
    confidence: knownShare >= 0.6 && D >= 3 ? "สูง" : knownShare >= 0.3 ? "ปานกลาง" : "ต่ำ", knownShare,
    leadsAll: leadsAll / D, leadsCovered: leadsCovered / D, uncovered, uncoveredPages: new Set(uncovered.map((u) => u.page_id)).size,
    people, fairness: { mean, cv: mean ? sd / mean : 0, max: Math.max(0, ...lpd), min: lpd.length ? Math.min(...lpd) : 0 },
    overDays, personDays, idleDays: Math.max(0, working - personDays),
  };
}

// difference between two plans
export function planDiff(oldRows, newRows) {
  const key = (r) => `${r.work_date}|${r.page_id}|${r.employee_id}`;
  const a = new Set(oldRows.map(key)), b = new Set(newRows.map(key));
  let same = 0; b.forEach((k) => { if (a.has(k)) same++; });
  const pagesOf = (rows) => { const m = new Map(); rows.forEach((r) => { const k = `${r.work_date}|${r.page_id}`; m.set(k, [...(m.get(k) || []), r.employee_id].sort().join(",")); }); return m; };
  const pa = pagesOf(oldRows), pb = pagesOf(newRows);
  const changedPages = new Set(); pb.forEach((v, k) => { if (pa.get(k) !== v) changedPages.add(k.split("|")[1]); });
  pa.forEach((v, k) => { if (!pb.has(k)) changedPages.add(k.split("|")[1]); });
  return { added: b.size - same, removed: a.size - same, same, changedPages: changedPages.size };
}

// per-person conversion shrunk to the overall (for the forecast)
export function personConvMap(people, overallConv) {
  const K = 200, m = new Map();
  people.forEach((p) => { const l = n(p.est_leads), o = n(p.est_orders); m.set(p.employee_id, (o + K * overallConv) / (l + K)); });
  return m;
}

// relative day-to-day variation of total sales (from capacity points)
export function dailyVariation(points) {
  const t = new Map(); points.forEach((p) => t.set(p.work_date, (t.get(p.work_date) || 0) + n(p.sales)));
  const v = [...t.values()]; if (v.length < 3) return 0.15;
  const m = v.reduce((a, b) => a + b, 0) / v.length; const sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length);
  return m ? sd / m : 0.15;
}

// level correction from the past window: actual sales vs what the model says for the same admin-days
export function calibrate(points, personConv, overall, capacity) {
  const target = n(capacity?.target) || 600, ceiling = n(capacity?.ceiling) || 850;
  let model = 0, actual = 0;
  points.forEach((p) => {
    const l = n(p.leads); if (l <= 0) return;
    const eff = l <= target ? 1 : (target + 0.5 * (Math.min(l, ceiling) - target) + 0.1 * Math.max(0, l - ceiling)) / l;
    model += l * (personConv.get(p.employee_id) || overall.conv) * eff * overall.aov; actual += n(p.sales);
  });
  return model > 0 ? clamp(actual / model, 0.7, 1.3) : 1;
}
