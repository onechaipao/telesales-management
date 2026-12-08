// Loads everything the automatic assignment / forecast needs for a planning range.
import { fetchAll } from "./db";
import { addDays } from "./helpers";
import {
  DEFAULT_GRADING, DEFAULT_CAPACITY, gradePages, recommendCapacity, effectiveCapacity, personTiers, pageMetrics,
  personConvMap, dailyVariation, calibrate,
} from "./autoAssign";

const n = (v) => Number(v) || 0;

export async function loadSettings(app) {
  const [s, l, a] = await Promise.all([
    app.supabase.from("assign_settings").select("*"),
    app.supabase.from("page_grade_locks").select("*"),
    app.supabase.from("app_settings").select("key,value").eq("key", "assign_logics"),
  ]);
  const err = s.error || l.error || a.error;
  if (err) return { error: err };
  const by = Object.fromEntries((s.data || []).map((r) => [r.key, r.value]));
  return {
    grading: { ...DEFAULT_GRADING, ...(by.grading || {}), weights: { ...DEFAULT_GRADING.weights, ...(by.grading?.weights || {}) } },
    capacity: { ...DEFAULT_CAPACITY, ...(by.capacity || {}) },
    locks: l.data || [],
    logics: a.data?.[0]?.value || { balance: true, perf: true, rank: true, fit: true, cont: true },
  };
}

export async function saveSetting(app, key, value) {
  return app.supabase.from("assign_settings").upsert({ key, value, updated_at: new Date().toISOString(), updated_by: app.profile?.email || null }, { onConflict: "key" });
}

// the statistics window ends on the last day with BC data before `from`
export async function statsWindow(app, from, days) {
  const { data } = await app.supabase.from("sales_bc").select("work_date").lt("work_date", from).order("work_date", { ascending: false }).limit(1);
  let end = data?.[0]?.work_date;
  if (!end) { const r = await app.supabase.from("sales_bc").select("work_date").order("work_date", { ascending: false }).limit(1); end = r.data?.[0]?.work_date; }
  if (!end) return null;
  return { from: addDays(end, -(days - 1)), to: end, days };
}

export async function loadStats(app, from, settings) {
  const win = await statsWindow(app, from, settings.grading.window || 30);
  if (!win) return { empty: true };
  const capWin = settings.capacity.window && settings.capacity.window !== win.days ? await statsWindow(app, from, settings.capacity.window) : win;
  const [st, pp, bu, ld] = await Promise.all([
    fetchAll(() => app.supabase.rpc("page_stats", { p_from: win.from, p_to: win.to }).order("page_id")),
    fetchAll(() => app.supabase.rpc("report_people", { p_from: win.from, p_to: win.to }).order("employee_id")),
    app.supabase.rpc("assign_bundle", { p_from: win.from, p_to: win.to, p_cap_from: capWin.from, p_cap_to: capWin.to }),
    fetchAll(() => app.supabase.rpc("page_load", { p_date: from, p_days: 7 }).order("page_id")),
  ]);
  const err = st.error || pp.error || bu.error || ld.error;
  if (err) return { error: err };
  const { perf, points } = unpackBundle(bu.data);
  return buildContext({ app, win, capWin, settings, stats: st.data, people: pp.data, perf, points, load: ld.data });
}

/** assign_bundle sends ids once and rows as arrays; turn them back into the row objects the planner uses */
export function unpackBundle(b) {
  const e = b?.emps || [], p = b?.pages || [];
  return {
    perf: (b?.perf || []).map(([ei, pi, days, l, o, s]) => ({ employee_id: e[ei], page_id: p[pi], days, est_leads: l, est_orders: o, bc_sales: s })),
    points: (b?.cap || []).map(([d, ei, l, o, s]) => ({ work_date: d, employee_id: e[ei], leads: l, orders: o, sales: s })),
  };
}

export function buildContext({ app, win, capWin, settings, stats, people, perf, points, load }) {
  const grades = gradePages(stats, app.m.pages, settings.grading, settings.locks);
  const rec = recommendCapacity(points);
  const capacity = effectiveCapacity(settings.capacity, rec);
  const pair = new Map(perf.map((r) => [`${r.employee_id}|${r.page_id}`, { l: n(r.est_leads), o: n(r.est_orders), s: n(r.bc_sales), days: n(r.days) }]));
  const pageConv = new Map(), pageAov = new Map(), pageLoad = new Map();
  const loadBy = new Map(load.map((r) => [r.page_id, r]));
  stats.forEach((s) => {
    const m = pageMetrics(s); if (!m) return;
    if (m.close) pageConv.set(s.page_id, m.close);
    if (m.aov) pageAov.set(s.page_id, m.aov);
    const l = loadBy.get(s.page_id);
    pageLoad.set(s.page_id, { leads: l ? n(l.avg_leads) : n(s.leads) / win.days, sales: n(s.sales) / win.days });
  });
  loadBy.forEach((l, id) => { if (!pageLoad.has(id)) pageLoad.set(id, { leads: n(l.avg_leads), sales: 0 }); });
  const L = points.reduce((a, p) => a + n(p.leads), 0), O = points.reduce((a, p) => a + n(p.orders), 0), S = points.reduce((a, p) => a + n(p.sales), 0);
  const overall = { conv: L ? O / L : 0.35, aov: O ? S / O : 250 };
  const personConv = personConvMap(people, overall.conv);
  return {
    win, capWin, settings, grades, stats, points, rec, capacity, pair, pageConv, pageAov, pageLoad, overall, personConv,
    tiers: personTiers(people), people, dailyCv: dailyVariation(points), calib: calibrate(points, personConv, overall, capacity),
  };
}
