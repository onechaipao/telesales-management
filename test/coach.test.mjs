import { coachTips, diagnose } from "../src/lib/coach.js";
let fails = 0; const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) fails++; };
const day = (i, s, o, l, eo, mode = "Onsite") => ({ work_date: `2026-11-${String(i).padStart(2, "0")}`, bc_sales: s, bc_orders: o, est_leads: l, est_orders: eo, work_mode: mode });
const daily = Array.from({ length: 14 }, (_, i) => day(i + 1, 20000, 50, 300, 45));
// weak closer, low AOV, behind target
let t = coachTips({ daily, rank: { people: 5, sales: 280000, sales_rank: 4, team_median_sales: 300000, aov: 400, team_median_aov: 480, conv: 0.15, team_median_conv: 0.25 },
  pages: [{ page_name: "เพจ A", est_leads: 100, close_rate: 10, page_close_rate: 25 }], target: { target_sales: 600000 }, month: { sales: 280000, remainingShifts: 10, projected: 480000 } });
ok(t[0].id === "target" && t[0].kind === "warn" && t[0].detail.includes("฿32,000"), "behind target first: needs ฿32,000 per shift");
ok(t.some((x) => x.id === "conv") && t.some((x) => x.id === "pages" && x.detail.includes("เพจ A")), "low conversion tip + a page tip naming the weak page");
ok(!t.some((x) => x.actions.some((a) => a.includes("หัวหน้า"))), "tips are about self-improvement, not asking the supervisor to change things");
ok(t.some((x) => x.id === "aov"), "low AOV tip");
// strong performer
t = coachTips({ daily, rank: { people: 5, sales: 500000, sales_rank: 1, team_median_sales: 300000, aov: 600, team_median_aov: 480, conv: 0.4, team_median_conv: 0.25 }, target: { target_sales: 200000 }, month: { sales: 280000, remainingShifts: 5, projected: 400000 } });
ok(t[0].id === "target-done" && t.some((x) => x.id === "conv-good") && !t.some((x) => x.kind === "improve"), "strong performer: target reached, strengths, nothing to improve");
// dropping trend + weak WFH
const d2 = [...Array.from({ length: 7 }, (_, i) => day(i + 1, 30000, 60, 300, 60)), ...Array.from({ length: 7 }, (_, i) => day(i + 8, 15000, 30, 300, 30, "WFH"))];
t = coachTips({ daily: d2 });
ok(t.some((x) => x.id === "trend-down"), "falling trend flagged");
// diagnosis: conversion fell, AOV fell a little, more leave
const mk = (i, s, o, l, eo, lv) => ({ work_date: `2026-10-${String(i).padStart(2, "0")}`, bc_sales: s, bc_orders: o, est_leads: l, est_orders: eo, shift_code: lv ? null : "M08", leave_code: lv || null });
const base = Array.from({ length: 30 }, (_, i) => (i === 10 ? mk(i + 1, 0, 0, 0, 0, "SICK") : mk(i + 1, 30000, 60, 200, 60)));
const cur = Array.from({ length: 30 }, (_, i) => ([3, 9, 15, 21].includes(i) ? mk(i + 1, 0, 0, 0, 0, "SICK") : mk(i + 1, 19200, 40, 200, 40)));
const dg = diagnose({ cur, base, rank: { team_median_conv: 0.28, team_median_aov: 500, sales_rank: 4, people: 5 }, dayOff: new Set(["OFF"]) });
ok(dg.status === "down" && dg.headline.includes("ต่ำกว่า") && dg.headline.includes("36%"), `diagnosis headline: ${dg.headline}`);
ok(dg.causes[0].key === "conv" && dg.causes[0].text.includes("20.0% จากปกติ 30.0%"), `main cause = conversion: ${dg.causes[0].text}`);
ok(dg.causes.some((c) => c.key === "aov") && dg.causes.some((c) => c.key === "leave"), "AOV drop and extra leave are listed too");
ok(dg.causes.some((c) => c.key === "conv-team"), "conversion below team median noted");
console.log(fails ? `${fails} FAILED` : "ALL PASSED"); process.exit(fails ? 1 : 0);
