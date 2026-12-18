import assert from "node:assert/strict";
import { leadTips, vsTeam, dur } from "../src/lib/leadCoach.js";
const team = { n: 6, median: { contact_rate: 40, conv: 30, fc_med_min: 45, call_cover: 90, attempts: 2.5, calls_per_day: 60, upt: 1.5, promo_share: 40, return_rate: 3 }, top: { fc_med_min: 20, conv: 40 },
  rank: { calls_per_day: 1, orders_per_day: 5 }, ranked: { calls_per_day: 6, orders_per_day: 6 } };
const me = { held: 30, untouched: 6, untouched_2d: 2, cb_overdue: 1, cb_today: 3, calls: 300, contact_rate: 25, conv: 20, fc_med_min: 180, fc_1h_pct: 20, call_cover: 70, attempts: 1.4,
  calls_per_day: 70, orders: 10, upt: 1.1, promo_share: 10, return_rate: 6 };
const detail = { hours: [{ h: 10, calls: 40, contacts: 20 }, { h: 14, calls: 40, contacts: 4 }, { h: 19, calls: 30, contacts: 15 }], attempts: [{ n: 3, leads: 5, contact: 2 }] };
const t = leadTips({ me, team, detail });
const ids = t.map((x) => x.id);
assert.equal(ids[0], "stale"); assert.ok(ids.includes("cb")); assert.ok(ids.includes("speed")); assert.ok(ids.includes("contact"));
assert.match(t.find((x) => x.id === "contact").actions[0], /10:00/);
assert.ok(ids.includes("conv") && ids.includes("attempts") && ids.includes("upt") && ids.includes("promo") && ids.includes("return"));
assert.ok(ids.includes("top-calls_per_day"), "จุดแข็งจากอันดับ");
assert.ok(t.every((x) => ["good", "improve", "warn"].includes(x.kind) && x.title));
assert.ok(vsTeam("fc_med_min", { fc_med_min: 20 }, team) > 0); assert.ok(vsTeam("conv", { conv: 10 }, team) < 0);
assert.equal(dur(90), "1.5 ชม."); assert.equal(leadTips({ me: {}, team: {} })[0].id, "empty");
assert.ok(!JSON.stringify(t).includes("เกม"));
console.log("OK lead coach");
