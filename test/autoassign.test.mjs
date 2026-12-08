// Unit tests for the automatic page-assignment engine (pure functions).
import * as A from "../src/lib/autoAssign.js";
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log("FAIL", m); } else console.log("ok  ", m); };

// ---- page grades: percentile within group, cut by share, locks win, too-few-days excluded
const pages = Array.from({ length: 20 }, (_, i) => ({ id: `p${String(i).padStart(2, "0")}`, team: i < 10 ? "X" : "Y" }));
const stats = pages.map((p, i) => ({ page_id: p.id, days: i === 19 ? 3 : 30, leads: 100 * (i + 1) * 30, sales: 1000 * (i + 1) * 30, orders: 30 * (i + 1) * 30, order_leads: 100 * (i + 1) * 30, order_sales: 1000 * (i + 1) * 30, sale_days: 30, sd_sales: 100, prev_days: 30, prev_sales: 900 * (i + 1) * 30 }));
const g = A.gradePages(stats, pages, A.DEFAULT_GRADING, [{ page_id: "p00", grade: "A" }]);
const cnt = (gr) => [...g.values()].filter((x) => x.grade === gr).length;
ok(g.get("p19").grade === null && g.get("p19").reason.includes("3 วัน"), "page with fewer days than the minimum is not graded");
ok(g.get("p18").grade === "A" && g.get("p01").grade === "D", "bigger page ranks higher");
ok(g.get("p00").grade === "A" && g.get("p00").locked && g.get("p00").computed === "D", "locked grade overrides the computed one");
ok(cnt("A") + cnt("B") + cnt("C") + cnt("D") === 19 && Math.abs(cnt("B") - 19 * 0.25) <= 1, "grades cut by share (15/25/35/25)");
const gt = A.gradePages(stats, pages, { ...A.DEFAULT_GRADING, group: "team" }, []);
ok(gt.get("p09").grade === "A" && gt.get("p10").grade === "D", "group = team: each team graded against itself");
ok(A.gradeReason(g.get("p18")).includes("เด่น"), "grade explanation names the strongest metrics");

// ---- capacity: synthetic saturation at ~600 leads -> recommends near the knee
const pts = []; for (let i = 0; i < 400; i++) { const l = 50 + (i % 40) * 30; const o = l <= 600 ? 0.4 * l : 240 + 0.05 * (l - 600); pts.push({ leads: l, orders: o, sales: o * 200, work_date: `2026-11-${String(1 + (i % 28)).padStart(2, "0")}` }); }
const rec = A.recommendCapacity(pts);
ok(rec.ok && rec.target >= 450 && rec.target <= 700, `capacity target found near the knee (${rec.target})`);
ok(rec.ceiling > rec.target && rec.ceiling <= 1100, `ceiling above target (${rec.ceiling})`);
ok(!A.recommendCapacity(pts.slice(0, 30)).ok, "too few points: no recommendation");
const eff = A.effectiveCapacity({ mode: "auto", level: "strict" }, rec);
ok(eff.target < rec.target && eff.source === "auto", "strict level lowers the automatic capacity");
ok(A.effectiveCapacity({ mode: "manual", target: 500, ceiling: 700 }, rec).ceiling === 700, "manual capacity is used as typed");

// ---- engine
const dates = ["2026-12-01", "2026-12-02"];
const ppl = ["e1", "e2", "e3", "e4"].map((id, i) => ({ id, code: id, shift: i < 2 ? "M06" : "A15" }));
const workers = new Map([[dates[0], ppl], [dates[1], ppl.filter((p) => p.id !== "e4")]]);
const plist = Array.from({ length: 12 }, (_, i) => ({ id: `q${i}`, leads: 50 + i * 20, sales: 5000 + i * 1000, grade: ["A", "B", "C", "D"][i % 4], gscore: (12 - i) / 12, minAdmins: i === 0 ? 2 : 1 }));
const tiers = new Map([["e1", { q: 1, tier: "A" }], ["e2", { q: 0.6, tier: "B" }], ["e3", { q: 0.3, tier: "C" }], ["e4", { q: 0, tier: "C" }]]);
const base = { dates, workers, pages: plist, tiers, pair: new Map(), pageConv: new Map(), prevPairs: new Set(), capacity: { target: 600, ceiling: 850 } };
const bal = A.buildPlan({ ...base, params: { ...A.DEFAULT_PARAMS, weights: { balance: 100 } } });
const day1 = bal.filter((r) => r.work_date === dates[0]);
ok(new Set(day1.map((r) => r.page_id)).size === 12, "every page covered");
ok(day1.filter((r) => r.page_id === "q0").length === 2, "page with min 2 admins gets 2");
ok(!bal.some((r) => r.work_date === dates[1] && r.employee_id === "e4"), "nobody is given pages on a day they don't work");
const loadOf = (rows, d) => { const per = {}; const k = {}; rows.filter((r) => r.work_date === d).forEach((r) => { k[r.page_id] = (k[r.page_id] || 0) + 1; }); rows.filter((r) => r.work_date === d).forEach((r) => { per[r.employee_id] = (per[r.employee_id] || 0) + plist.find((p) => p.id === r.page_id).leads / k[r.page_id]; }); return Object.values(per); };
const l1 = loadOf(bal, dates[0]);
ok(Math.max(...l1) - Math.min(...l1) < 120, `balance logic: loads close (${l1.map(Math.round).join(", ")})`);
// capacity forces a 2nd admin on a huge page
const big = A.buildPlan({ ...base, pages: [{ id: "big", leads: 1500, sales: 1, grade: "A", gscore: 1, minAdmins: 1 }], params: A.DEFAULT_PARAMS });
ok(big.filter((r) => r.work_date === dates[0]).length === 2, "page above the ceiling gets a 2nd admin");
// performance: best person gets the A pages
const perf = A.buildPlan({ ...base, params: { ...A.DEFAULT_PARAMS, weights: { perf: 100 } }, capacity: { target: 5000, ceiling: 9000 } });
const aOf = (rows, e) => rows.filter((r) => r.work_date === dates[0] && r.employee_id === e && plist.find((p) => p.id === r.page_id).gscore > 0.6).length;
ok(aOf(perf, "e1") > aOf(perf, "e4"), "performance logic: top tier gets the top pages");
// continuity: keeps yesterday's pairs
const prev = new Set(plist.map((p, i) => `${ppl[i % 3].id}|${p.id}`));
const cont = A.buildPlan({ ...base, prevPairs: prev, params: { ...A.DEFAULT_PARAMS, weights: { cont: 100 } } });
const kept = cont.filter((r) => r.work_date === dates[0] && prev.has(`${r.employee_id}|${r.page_id}`)).length;
ok(kept >= 11, `continuity logic keeps the previous pairs (${kept}/12)`);
const keptDay2 = cont.filter((r) => r.work_date === dates[1]).filter((r) => cont.some((x) => x.work_date === dates[0] && x.page_id === r.page_id && x.employee_id === r.employee_id)).length;
ok(keptDay2 >= 10, "continuity carries from day to day inside the range");
// rank spread: each person gets a mix of grades
const rk = A.buildPlan({ ...base, params: { ...A.DEFAULT_PARAMS, weights: { rank: 100 } } });
const gradesOf = (e) => new Set(rk.filter((r) => r.work_date === dates[0] && r.employee_id === e).map((r) => plist.find((p) => p.id === r.page_id).grade)).size;
ok(["e1", "e2", "e3", "e4"].every((e) => gradesOf(e) >= 2), "rank logic: everyone gets more than one grade");
// fixed rows stay, A pages need tier B+
const fx = A.buildPlan({ ...base, fixed: [{ work_date: dates[0], page_id: "q5", employee_id: "e4", shift_code: "A15" }], params: { ...A.DEFAULT_PARAMS, topNeedsTier: "B" } });
ok(fx.some((r) => r.work_date === dates[0] && r.page_id === "q5" && r.employee_id === "e4") && fx.filter((r) => r.work_date === dates[0] && r.page_id === "q5").length === 1, "pinned pair is kept and the page is not re-planned");
ok(fx.filter((r) => plist.find((p) => p.id === r.page_id).grade === "A").every((r) => ["e1", "e2"].includes(r.employee_id)), "grade-A pages only go to tier B or better");
// per shift: each page covered by both shifts
const ps = A.buildPlan({ ...base, shiftHours: A.shiftHoursOf([{ code: "M06", start_time: "06:00", end_time: "15:00" }, { code: "A15", start_time: "15:00", end_time: "00:00" }]), params: { ...A.DEFAULT_PARAMS, perShift: true } });
ok(plist.every((p) => new Set(ps.filter((r) => r.work_date === dates[0] && r.page_id === p.id).map((r) => r.shift_code)).size === 2), "per-shift option: every page has someone on each shift");

// ---- forecast
const pageLoad = new Map(plist.map((p) => [p.id, { leads: p.leads, sales: p.sales }]));
const pageConv = new Map(plist.map((p) => [p.id, 0.4])), pageAov = new Map(plist.map((p) => [p.id, 200]));
const fc = (rows, cap = { target: 600, ceiling: 850 }) => A.forecastPlan({ rows, dates, pagesInScope: plist.map((p) => p.id), workers, pageLoad, pair: new Map(), pageConv, pageAov, personConv: new Map(), overall: { conv: 0.4, aov: 200 }, capacity: cap });
const f1 = fc(bal, { target: 5000, ceiling: 9000 });
const leadsPerDay = plist.reduce((a, p) => a + p.leads, 0);
ok(Math.abs(f1.sales - leadsPerDay * 2 * 0.4 * 200) < 1, "forecast = leads × conversion × AOV when nobody is over capacity");
ok(f1.lo < f1.sales && f1.hi > f1.sales && f1.uncoveredPages === 0, "forecast has a range; no uncovered pages");
const f2 = fc(bal, { target: 100, ceiling: 150 });
ok(f2.sales < f1.sales && f2.overDays > 0, "over capacity: fewer orders forecast and over-ceiling days counted");
const f3 = fc(bal.filter((r) => r.page_id !== "q11"), { target: 5000, ceiling: 9000 });
ok(f3.uncoveredPages === 1 && f3.sales < f1.sales, "a page without admins is reported and its leads are lost");
const d = A.planDiff(bal, cont);
ok(d.same + d.added === cont.length && d.changedPages >= 0, "plan difference counts kept / added / removed");
// ---- whole-day coverage: every page gets someone in every hour that anyone works
{
  ok(A.hoursText(A.shiftMask("22:00:00", "07:00:00")) === "00–07, 22–24" && A.hoursText(A.shiftMask("15:00", "00:00")) === "15–24" && A.shiftMask(null, null) === A.FULL_DAY, "shift hours, across midnight too");
  const sh = A.shiftHoursOf([{ code: "M", start_time: "08:00", end_time: "17:00" }, { code: "E", start_time: "15:00", end_time: "00:00" }, { code: "N", start_time: "22:00", end_time: "08:00" }]);
  const dd = "2026-12-01"; const ws = ["M", "M", "M", "E", "E", "N"].map((s, i) => ({ id: `w${i}`, code: `W${i}`, shift: s }));
  const pg = Array.from({ length: 10 }, (_, i) => ({ id: `q${i}`, leads: 100 + 10 * i, sales: 0, grade: "B", gscore: 0.5, minAdmins: 1 }));
  const base = { dates: [dd], workers: new Map([[dd, ws]]), pages: pg, tiers: new Map(), pair: new Map(), pageConv: new Map(), prevPairs: new Set(), capacity: { target: 600, ceiling: 850 }, shiftHours: sh };
  const gapsOf = (rows) => A.coverageGaps({ rows, dates: [dd], workers: base.workers, pagesInScope: pg.map((p) => p.id), shiftHours: sh });
  const on = A.buildPlan({ ...base, params: { ...A.DEFAULT_PARAMS, cover: true } });
  const off = A.buildPlan({ ...base, params: { ...A.DEFAULT_PARAMS, cover: false } });
  ok(gapsOf(on).pageDays === 0 && pg.every((p) => new Set(on.filter((r) => r.page_id === p.id).map((r) => r.shift_code)).size === 3), "cover on: every page has a morning, an evening and a night person");
  ok(gapsOf(off).pageDays > 0 && off.length === pg.length, "cover off (default): one owner per page, gaps reported");
  const lk = A.buildPlan({ ...base, params: { ...A.DEFAULT_PARAMS, cover: true }, fixed: [{ work_date: dd, page_id: "q0", employee_id: "w0", shift_code: "M" }] });
  const q0 = lk.filter((r) => r.page_id === "q0");
  ok(q0.some((r) => r.fixed && r.employee_id === "w0") && q0.filter((r) => !r.fixed).every((r) => r.shift_code !== "M") && gapsOf(lk).pageDays === 0, "a locked morning person stays; only the evening and night are added");
  ok(A.buildPlan({ ...base, shiftHours: undefined, params: A.DEFAULT_PARAMS }).length === pg.length, "shifts without times never force extra people");
}
// ---- page counts stay balanced even when a pairing factor dominates (many low-lead pages)
{
  const pz = Array.from({ length: 300 }, (_, i) => ({ id: `z${String(i).padStart(3, "0")}`, leads: i % 2 ? 0 : (i % 50) * 4, sales: 1, grade: i % 2 ? "D" : "B", gscore: i % 2 ? 0 : 0.6, minAdmins: 1 }));
  const wk = Array.from({ length: 6 }, (_, i) => ({ id: `w${i}`, code: `w${i}`, shift: "M" }));
  const tz = new Map(wk.map((x, i) => [x.id, { q: i / 5, tier: "B" }]));
  const rz = A.buildPlan({ dates: ["2026-12-01"], workers: new Map([["2026-12-01", wk]]), pages: pz, tiers: tz, pair: new Map(), pageConv: new Map(), prevPairs: new Set(), capacity: { target: 600, ceiling: 850 }, params: { ...A.DEFAULT_PARAMS, weights: { perf: 70, balance: 30 } } });
  const cz = wk.map((x) => rz.filter((r) => r.employee_id === x.id).length);
  ok(Math.max(...cz) <= Math.min(...cz) * 1.3 + 3, `pairing logic keeps page counts close (${cz.join(", ")})`);
}
// ---- equal piles (Copilot style): every pile near-identical on pages, chats, sales, selling pages and 10k+ pages
{
  const pp = Array.from({ length: 400 }, (_, i) => ({ id: `y${String(i).padStart(3, "0")}`, leads: (i * 37) % 41, sales: i % 3 ? 0 : i < 18 ? 12000 + i * 100 : (i * 53) % 900, grade: "B", gscore: 0.5, minAdmins: 1 }));
  const piles = A.splitPiles(pp, 6);
  const rng = (k) => { const v = piles.map((x) => x[k]); return Math.max(...v) - Math.min(...v); };
  ok(rng("count") <= 1 && rng("withSales") <= 1 && rng("big") <= 1, `piles: equal page / selling / 10k+ counts (${piles.map((x) => x.count).join(",")})`);
  const tS = piles.reduce((a, x) => a + x.sales, 0) / 6, tL = piles.reduce((a, x) => a + x.leads, 0) / 6;
  ok(rng("sales") <= tS * 0.03 && rng("leads") <= tL * 0.03, "piles: sales and chats within 3% of each other");
  const wk = [["m1", "M"], ["m2", "M"], ["e1", "E"], ["e2", "E"], ["e3", "E"]].map(([id, shift]) => ({ id, code: id, shift }));
  const sh = new Map([["M", A.shiftMask("08:00", "17:00")], ["E", A.shiftMask("15:00", "24:00")]]);
  const rp = A.buildPlan({ dates: ["2026-12-01"], workers: new Map([["2026-12-01", wk]]), pages: pp, tiers: new Map(), pair: new Map(), pageConv: new Map(), prevPairs: new Set(), shiftHours: sh, params: { ...A.DEFAULT_PARAMS, piles: true, cover: true } });
  const cnt = (id) => rp.filter((r) => r.employee_id === id).length;
  ok(cnt("m1") + cnt("m2") === 400 && cnt("e1") + cnt("e2") + cnt("e3") === 400 && Math.abs(cnt("e1") - cnt("e3")) <= 1, "piles: each shift splits every page among its own people");
  const rn = A.buildPlan({ dates: ["2026-12-01"], workers: new Map([["2026-12-01", wk]]), pages: pp, tiers: new Map(), pair: new Map(), pageConv: new Map(), prevPairs: new Set(), shiftHours: sh, params: { ...A.DEFAULT_PARAMS, piles: true, cover: false } });
  ok(rn.length === 400 && wk.every((x) => Math.abs(rn.filter((r) => r.employee_id === x.id).length - 80) <= 1), "piles without whole-day cover: one person per page, 80 each");
}
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
