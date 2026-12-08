import { useState, useEffect, useMemo, Fragment } from "react";
import { Wand2, Lock, Unlock, Save, Trash2, RefreshCw } from "lucide-react";
import { Modal, Seg, SortTable } from "../ui";
import { byKey, thb, fmtShort, fmtDate, addDays, errText } from "../lib/helpers";
import { chunk } from "../lib/parsers";
import { fetchAll } from "../lib/db";
import { LOGICS, FACTORS, DEFAULT_PARAMS, BIG_SALES, buildPlan, forecastPlan, planDiff, shiftHoursOf, coverageGaps } from "../lib/autoAssign";
import { loadSettings, loadStats } from "../lib/assignData";
import { downloadXlsx } from "../lib/io";

const n = (v) => Number(v) || 0;
const money = (v) => `฿${thb(v)}`;
const mShort = (v) => (Math.abs(v) >= 1e6 ? `฿${(v / 1e6).toFixed(2)}M` : `฿${thb(v)}`);
const GRADE_COLOR = { A: "#0F766E", B: "#3E5C9A", C: "#C98A3A", D: "#C1443B" };

export function GradeChip({ g, title }) {
  if (!g) return <span className="grade-chip none" title={title}>–</span>;
  return <span className="grade-chip" style={{ background: GRADE_COLOR[g] || "#667085" }} title={title}>{g}</span>;
}

// Everything needed to plan a range: who works which day, which pages are in scope, the stats context.
// teams: [] = everyone / every page (no split by team)
// noTeam: pages without a team in the page registry — "none" | "main" (only those the chosen teams mostly handled) | "all"
export function usePlanInputs(app, { dates, teams = [], noTeam = "main", ctx }) {
  const [roster, setRoster] = useState(null);
  const from = dates[0], to = dates[dates.length - 1];
  useEffect(() => {
    if (!from) return;
    let off = false;
    fetchAll(() => app.supabase.from("roster").select("work_date,employee_id,shift_code").gte("work_date", from).lte("work_date", to).order("id"))
      .then(({ data, error }) => { if (off) return; if (error) app.fail("โหลดตารางกะไม่สำเร็จ", error); setRoster(data || []); });
    return () => { off = true; };
  }, [from, to]);
  const tKey = teams.join(",");
  return useMemo(() => {
    if (!roster || !ctx || ctx.empty) return null;
    const { employees, pages, statuses } = app.m;
    const sel = new Set(teams);
    const active = new Set(statuses.filter((s) => s.is_active).map((s) => s.name));
    const emps = employees.filter((e) => active.has(e.status) && (!sel.size || sel.has(e.team)));
    const empBy = byKey(emps);
    const workers = new Map(dates.map((d) => [d, []]));
    const noRoster = roster.length === 0;
    if (noRoster) dates.forEach((d) => workers.set(d, emps.map((e) => ({ id: e.id, code: e.emp_code, shift: null, team: e.team }))));
    else roster.forEach((r) => { const e = empBy[r.employee_id]; if (e && r.shift_code && workers.has(r.work_date)) workers.get(r.work_date).push({ id: e.id, code: e.emp_code, shift: r.shift_code, team: e.team }); });
    workers.forEach((l) => l.sort((a, b) => (a.code || "").localeCompare(b.code || "")));
    // which team a page belongs to: its first team (main team) among the chosen ones; no team = shared by the chosen teams
    const teamOf = byKey(employees);
    const soldBy = new Map();
    if (sel.size) ctx.pair.forEach((x, k) => { const [e, p] = k.split("|"); const t = soldBy.get(p) || { mine: 0, all: 0 }; t.all += x.l; if (sel.has(teamOf[e]?.team)) t.mine += x.l; soldBy.set(p, t); });
    const owner = new Map();
    const scope = pages.filter((p) => {
      if (!p.active) return false;
      const pt = p.teams || [];
      if (!sel.size) return true;
      // a page registered to several chosen teams (e.g. A and B) belongs to all of them, not just the first one
      const mine = pt.filter((t) => sel.has(t));
      if (mine.length) { owner.set(p.id, [...new Set(mine)].sort().join("+")); return true; }
      if (pt.length) return false;
      const sb = soldBy.get(p.id);
      const take = noTeam === "all" || (noTeam === "main" && sb?.all > 0 && sb.mine > 0.5 * sb.all);
      if (take) owner.set(p.id, "");
      return take;
    });
    const plan = scope.map((p) => {
      const g = ctx.grades.get(p.id); const l = ctx.pageLoad.get(p.id) || { leads: 0, sales: 0 };
      return { id: p.id, name: p.name, leads: l.leads, sales: l.sales, grade: g?.grade || null, gscore: g?.score != null ? g.score / 100 : 0.3, minAdmins: p.min_admins || 1, owner: owner.get(p.id) ?? "" };
    });
    const noTeamPages = pages.filter((p) => p.active && !(p.teams || []).length).length;
    return { workers, scope, plan, noRoster, teams: [...sel], noTeamPages, shiftHours: shiftHoursOf(app.m.shifts) };
  }, [roster, ctx, tKey, noTeam, dates.join(",")]);
}

/** split by team: each team's pages go to that team's staff; pages without a team are shared by everyone chosen.
 *  Runs one after another and passes what is already placed as "fixed", so nobody gets double the load. */
export function planByTeam({ inputs, split, base }) {
  const { buildArgs, fixed } = base;
  const shiftHours = inputs.shiftHours;
  if (!split || inputs.teams.length === 0) return buildPlan({ ...buildArgs, shiftHours, pages: inputs.plan, workers: inputs.workers, fixed });
  let rows = [];
  // one run per group of teams that share pages (A, B, A+B …); pages of A+B go to everyone in team A or B
  const owners = [...new Set(inputs.plan.map((p) => p.owner).filter(Boolean))].sort((a, b) => a.split("+").length - b.split("+").length || a.localeCompare(b));
  const runs = [...owners.map((t) => ({ t, pages: inputs.plan.filter((p) => p.owner === t) })), { t: "", pages: inputs.plan.filter((p) => !p.owner) }];
  for (const r of runs) {
    if (!r.pages.length) continue;
    const ts = r.t ? new Set(r.t.split("+")) : null;
    const workers = new Map([...inputs.workers].map(([d, l]) => [d, ts ? l.filter((w) => ts.has(w.team)) : l]));
    const fx = [...fixed, ...rows];
    const out = buildPlan({ ...buildArgs, shiftHours, pages: r.pages, workers, fixed: fx });
    rows = rows.concat(out.filter((x) => !x.fixed));          // buildPlan hands back the fixed rows too
  }
  return [...fixed.map((f) => ({ ...f, fixed: true })), ...rows];
}

export function forecastOf(ctx, inputs, rows, dates) {
  const f = forecastPlan({
    rows, dates, pagesInScope: inputs.plan.map((p) => p.id), workers: inputs.workers, pageLoad: ctx.pageLoad, pair: ctx.pair,
    pageConv: ctx.pageConv, pageAov: ctx.pageAov, personConv: ctx.personConv, overall: ctx.overall, capacity: ctx.capacity,
    dailyCv: ctx.dailyCv, grades: ctx.grades, calib: ctx.calib,
  });
  f.gaps = coverageGaps({ rows, dates, workers: inputs.workers, pagesInScope: inputs.plan.map((p) => p.id), shiftHours: inputs.shiftHours });
  return f;
}

function Compare({ cols }) {
  const rowsDef = [
    ["ยอดขายคาดการณ์ (ทั้งช่วง)", (f) => <><b>{mShort(f.sales)}</b><div className="muted small">{mShort(f.lo)} – {mShort(f.hi)}</div></>],
    ["ยอดคาดการณ์ / วัน", (f) => money(f.salesPerDay)],
    ["ออเดอร์คาดการณ์ / วัน", (f) => thb(f.ordersPerDay)],
    ["ลีดที่มีคนดูแล / วัน", (f) => `${thb(f.leadsCovered)} / ${thb(f.leadsAll)}`],
    ["เพจที่ไม่มีคนดูแล (บางวันหรือทุกวัน)", (f) => <span style={{ color: f.uncoveredPages ? "var(--coral)" : undefined }}>{f.uncoveredPages}</span>],
    ["เพจ-วันที่มีช่วงเวลาไม่มีคนดูแล (มีคนเข้ากะแต่ไม่ได้ดูเพจนี้)", (f) => <span style={{ color: f.gaps?.pageDays ? "var(--coral)" : undefined }}>{f.gaps?.pageDays ?? 0}{f.gaps?.pages ? ` (${f.gaps.pages} เพจ)` : ""}</span>],
    ["ลีดต่อคนต่อวัน ต่ำสุด – สูงสุด", (f) => `${thb(f.fairness.min)} – ${thb(f.fairness.max)}`],
    ["ความเท่ากันของภาระ (CV ยิ่งต่ำยิ่งเท่ากัน)", (f) => `${(f.fairness.cv * 100).toFixed(0)}%`],
    ["คน-วันที่ลีดเกินเพดาน", (f) => <span style={{ color: f.overDays ? "var(--coral)" : undefined }}>{f.overDays}</span>],
    ["คนที่เข้างานแต่ไม่ได้เพจ (คน-วัน)", (f) => f.idleDays],
    ["ความเชื่อมั่นของคาดการณ์", (f) => f.confidence],
  ];
  return (
    <div className="tbl-wrap">
      <table className="tbl aa-compare">
        <thead><tr><th></th>{cols.map((c) => <th key={c.label} className="num">{c.label}</th>)}</tr></thead>
        <tbody>
          {rowsDef.map(([label, f]) => <tr key={label}><td>{label}</td>{cols.map((c) => <td key={c.label} className="num">{c.f ? f(c.f) : "–"}</td>)}</tr>)}
          {cols.some((c) => c.diff) && <tr><td>เปลี่ยนจากแผนปัจจุบัน</td>{cols.map((c) => <td key={c.label} className="num">{c.diff ? `${c.diff.changedPages} เพจ · +${thb(c.diff.added)} / −${thb(c.diff.removed)} รายการ` : "–"}</td>)}</tr>}
        </tbody>
      </table>
    </div>
  );
}

export function PeopleTable({ f, ctx, app, capacity }) {
  const empBy = byKey(app.m.employees);
  const list = [...f.people].sort((a, b) => b.leadsPerDay - a.leadsPerDay);
  return (
    <div className="tbl-wrap deep-scroll">
      <SortTable className="tbl">
        <thead><tr><th>แอดมิน</th><th>แรงค์</th><th className="num">วัน</th><th className="num">เพจ</th><th className="num">ลีด/วัน</th><th data-nosort>ภาระ</th><th className="num">A</th><th className="num">B</th><th className="num">C</th><th className="num">D</th><th className="num">ยอดคาดการณ์/วัน</th></tr></thead>
        <tbody>{list.map((p) => {
          const e = empBy[p.id]; const t = ctx.tiers.get(p.id);
          const pctT = Math.min(100, (p.leadsPerDay / capacity.ceiling) * 100);
          const tone = p.leadsPerDay > capacity.ceiling ? "var(--coral)" : p.leadsPerDay > capacity.target ? "var(--amber)" : "var(--jade)";
          const per = (g) => (p.grades[g] ? thb(p.grades[g] / p.days, 1) : "–");
          return (
            <tr key={p.id}><td>{e?.nickname || "?"} <span className="muted small mono">{e?.emp_code}</span></td><td>{t?.tier || "–"}</td><td className="num">{p.days}</td><td className="num">{p.pages}</td>
              <td className="num">{thb(p.leadsPerDay)}</td>
              <td><div className="aa-bar" title={`เป้า ${capacity.target} · เพดาน ${capacity.ceiling}`}><span style={{ width: `${pctT}%`, background: tone }} /><i style={{ left: `${(capacity.target / capacity.ceiling) * 100}%` }} /></div></td>
              <td className="num">{per("A")}</td><td className="num">{per("B")}</td><td className="num">{per("C")}</td><td className="num">{per("D")}</td>
              <td className="num">{money(p.salesPerDay)}</td></tr>
          );
        })}</tbody>
      </SortTable>
      <p className="muted small" style={{ margin: "6px 0 0" }}>A–D = จำนวนเพจแต่ละเกรดเฉลี่ยต่อวัน · แถบภาระ: เส้นขีด = เป้า {capacity.target} ลีด, สุดแถบ = เพดาน {capacity.ceiling} ลีด</p>
    </div>
  );
}

// the draft seen from each person: grouped by shift, every page they look after listed by name
export function ByPersonView({ rows, plan, app, dates, pins, togglePin }) {
  const [open, setOpen] = useState(() => new Set());
  const flip = (id) => setOpen((o) => { const x = new Set(o); x.has(id) ? x.delete(id) : x.add(id); return x; });
  const empBy = byKey(app.m.employees);
  const pageBy = new Map(plan.map((p) => [p.id, p]));
  const shiftBy = new Map((app.m.shifts || []).map((x) => [x.code, x]));
  const people = new Map();
  rows.forEach((r) => {
    if (!people.has(r.employee_id)) people.set(r.employee_id, { id: r.employee_id, pages: new Map(), days: new Set(), shifts: new Map(), leads: 0, sales: 0 });
    const x = people.get(r.employee_id); const pg = pageBy.get(r.page_id);
    x.pages.set(r.page_id, (x.pages.get(r.page_id) || 0) + 1); x.days.add(r.work_date);
    if (r.shift_code) x.shifts.set(r.shift_code, (x.shifts.get(r.shift_code) || 0) + 1);
    x.leads += n(pg?.leads); x.sales += n(pg?.sales);
  });
  const groups = new Map();
  people.forEach((x) => {
    const sc = [...x.shifts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
    x.shift = sc; x.nd = Math.max(1, x.days.size);
    x.list = [...x.pages.keys()].map((id) => pageBy.get(id)).filter(Boolean).sort((a, b) => b.leads - a.leads);
    x.withSales = x.list.filter((p) => n(p.sales) > 0).length; x.big = x.list.filter((p) => n(p.sales) >= BIG_SALES).length;
    if (!groups.has(sc)) groups.set(sc, []); groups.get(sc).push(x);
  });
  const start = (c) => String(shiftBy.get(c)?.start_time || "99");
  const gl = [...groups.entries()].sort((a, b) => start(a[0]).localeCompare(start(b[0])));
  const hm = (t) => String(t || "").slice(0, 5);
  const nameOf = (e) => empBy[e]?.nickname || "?";
  const exportXlsx = () => {
    const aoa = [["กะ", "รหัสพนักงาน", "ชื่อเล่น", "เพจ", "เกรด", "ลีด/วัน", "ยอดขาย/วัน", "จำนวนวัน"]];
    gl.forEach(([sc, list]) => list.sort((a, b) => (empBy[a.id]?.emp_code || "").localeCompare(empBy[b.id]?.emp_code || "")).forEach((x) => x.list.forEach((p) =>
      aoa.push([sc, empBy[x.id]?.emp_code || "", nameOf(x.id), p.name, p.grade || "", Math.round(n(p.leads) * 10) / 10, Math.round(n(p.sales)), x.pages.get(p.id)]))));
    downloadXlsx(`ร่างแบ่งเพจ_รายคน_${dates[0]}_${dates[dates.length - 1]}.xlsx`, [{ name: "รายคน", aoa, widths: [8, 12, 10, 44, 6, 9, 12, 8] }]);
  };
  return (
    <div>
      <p className="muted small" style={{ marginTop: 0 }}><button type="button" className="btn small" onClick={exportXlsx}>ดาวน์โหลด Excel (คน ↔ เพจ)</button> · กด ▸ หน้าชื่อเพื่อดูรายชื่อเพจของคนนั้น · ตัวเลขต่อวัน = รวมของเพจที่ดูแล เฉลี่ยต่อวันที่เข้ากะ</p>
      {gl.map(([sc, list]) => {
        const sh = shiftBy.get(sc); const pg = new Set(); list.forEach((x) => x.pages.forEach((_, id) => pg.add(id)));
        return (
          <div key={sc || "none"} style={{ marginBottom: 14 }}>
            <h5 style={{ margin: "10px 0 6px" }}>{sc ? `กะ ${sc}` : "ไม่ระบุกะ"}{sh ? ` (${hm(sh.start_time)}–${hm(sh.end_time)})` : ""} · {list.length} คน · {pg.size} เพจ</h5>
            <div className="tbl-wrap">
              <SortTable className="tbl">
                <thead><tr><th>คน</th><th className="num">เพจ</th><th className="num">ลีด/วัน</th><th className="num">ยอดขาย/วัน</th><th className="num">เพจมียอด</th><th className="num">เพจ 10k+</th></tr></thead>
                <tbody>{list.sort((a, b) => b.leads / b.nd - a.leads / a.nd).map((x) => (<Fragment key={x.id}>
                  <tr>
                    <td style={{ whiteSpace: "nowrap" }}><button type="button" className="btn small" aria-expanded={open.has(x.id)} aria-label={`pages of ${nameOf(x.id)}`} onClick={() => flip(x.id)} style={{ marginRight: 6 }}>{open.has(x.id) ? "▾" : "▸"}</button><b>{nameOf(x.id)}</b> <span className="muted small mono">{empBy[x.id]?.emp_code}</span>{x.shifts.size > 1 && <div className="muted small">{[...x.shifts.keys()].join("/")}</div>}</td>
                    <td className="num">{x.list.length}</td><td className="num">{thb(x.leads / x.nd)}</td><td className="num">{money(x.sales / x.nd)}</td>
                    <td className="num">{x.withSales}</td><td className="num">{x.big}</td>
                  </tr>
                  {open.has(x.id) && <tr><td colSpan={6}><div className="assignee-row">{x.list.map((p) => {
                      const on = pins.has(`${p.id}|${x.id}`);
                      return <span key={p.id} className={"assignee" + (on ? " pinned" : "")}>{p.name}{dates.length > 1 && <span className="days">{x.pages.get(p.id)}/{dates.length}</span>}
                        <button type="button" className={"aa-lock" + (on ? " on" : "")} aria-label={`pin ${p.name} ${nameOf(x.id)} (by person)`} title={on ? "กดเพื่อปลดล็อก" : "ล็อกให้คนนี้ดูแลเพจนี้ต่อ"} onClick={() => togglePin(p.id, x.id)}>{on ? <Lock size={12} /> : <Unlock size={12} />}</button></span>;
                    })}</div></td></tr>}
                </Fragment>))}</tbody>
              </SortTable>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function AutoAssign({ app, dates, current, onClose, onSaved }) {
  const from = dates[0], to = dates[dates.length - 1];
  const [settings, setSettings] = useState(null);
  const [ctx, setCtx] = useState(null);
  // how pages are matched to people:
  //   split      — by the page registry: each team's pages to that team's staff only (pages without a team are left out)
  //   split_plus — as split, and pages without a team are shared by the chosen teams' staff
  //   mixed      — no split: the chosen teams' staff may get any of the chosen teams' pages (and pages without a team)
  const [how, setHow] = useState("split");
  const [teams, setTeams] = useState(() => app.m.teams.map((t) => t.code));
  const split = how !== "mixed";
  const noTeam = how === "split" ? "none" : "all";
  const [mode, setMode] = useState("logic");
  const [logic, setLogic] = useState("balance");
  const [formulas, setFormulas] = useState([]);
  const [fid, setFid] = useState("");
  const [params, setParams] = useState(DEFAULT_PARAMS);
  const [scope, setScope] = useState("all");      // all | empty
  const [pins, setPins] = useState(() => new Set());
  const [prevDay, setPrevDay] = useState([]);
  const [draft, setDraft] = useState(null);
  const [older, setOlder] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [fname, setFname] = useState("");

  useEffect(() => {
    (async () => {
      const s = await loadSettings(app);
      if (s.error) { setErr(errText(s.error)); return; }
      setSettings(s);
      const enabled = LOGICS.filter((l) => s.logics[l.key] !== false);
      if (enabled.length && !enabled.some((l) => l.key === logic)) setLogic(enabled[0].key);
      const [c, f, p] = await Promise.all([
        loadStats(app, from, s),
        app.supabase.from("assign_formulas").select("*").order("name"),
        fetchAll(() => app.supabase.from("page_assignments").select("page_id,employee_id").eq("work_date", addDays(from, -1)).order("id")),
      ]);
      if (c.error) { setErr(errText(c.error)); return; }
      setCtx(c); setFormulas(f.data || []); setPrevDay(p.data || []);
    })();
  }, []);

  const inputs = usePlanInputs(app, { dates, teams, noTeam, ctx });
  const reset = () => { setDraft(null); setOlder(null); };
  const scopeIds = useMemo(() => new Set(inputs?.plan.map((p) => p.id) || []), [inputs]);
  const curRows = useMemo(() => current.filter((r) => scopeIds.has(r.page_id)), [current, scopeIds]);
  const curF = useMemo(() => (inputs && ctx ? forecastOf(ctx, inputs, curRows, dates) : null), [inputs, curRows]);
  const enabledLogics = settings ? LOGICS.filter((l) => settings.logics[l.key] !== false) : [];
  const effParams = mode === "logic" ? { ...DEFAULT_PARAMS, weights: LOGICS.find((l) => l.key === logic)?.weights || {}, piles: !!LOGICS.find((l) => l.key === logic)?.piles, cover: params.cover === true } : params;
  const method = mode === "logic" ? LOGICS.find((l) => l.key === logic)?.label : (formulas.find((f) => f.id === fid)?.name || "สูตรที่ปรับเอง");

  const generate = () => {
    if (!inputs || !teams.length) return;
    const worksOn = (d, e) => inputs.workers.get(d)?.some((w) => w.id === e);
    let fixed = [];
    if (scope === "empty") fixed = curRows.filter((r) => worksOn(r.work_date, r.employee_id)).map(({ work_date, page_id, employee_id, shift_code }) => ({ work_date, page_id, employee_id, shift_code }));
    else if (pins.size) dates.forEach((d) => pins.forEach((k) => { const [pid, e] = k.split("|"); if (worksOn(d, e)) fixed.push({ work_date: d, page_id: pid, employee_id: e, shift_code: inputs.workers.get(d).find((w) => w.id === e)?.shift || null }); }));
    const prevPairs = new Set(prevDay.map((r) => `${r.employee_id}|${r.page_id}`));
    if (!prevPairs.size) curRows.forEach((r) => prevPairs.add(`${r.employee_id}|${r.page_id}`));   // nothing the day before: keep what is planned now
    const rows = planByTeam({ inputs, split, base: { fixed, buildArgs: { dates, tiers: ctx.tiers, pair: ctx.pair, pageConv: ctx.pageConv, prevPairs, params: effParams, capacity: ctx.capacity } } });
    const f = forecastOf(ctx, inputs, rows, dates);
    if (typeof window !== "undefined") window.__aaLast = { rows, plan: inputs.plan };   // lets the automated tests check the split
    if (draft) setOlder(draft);
    setDraft({ rows, f, diff: planDiff(curRows, rows), method, mode, params: effParams, scope, team: teams.join(",") });
  };

  const save = async () => {
    if (!draft) return;
    const ins = draft.rows.filter((r) => !r.fixed || draft.scope !== "empty");
    const del = draft.scope === "empty" ? [] : curRows;
    if (!window.confirm(`บันทึกแผน "${draft.method}" ${fmtShort(from)}–${fmtDate(to)}?\n\n• เพิ่ม ${thb(ins.length)} รายการ${del.length ? `\n• แทนที่การจัดเดิม ${thb(del.length)} รายการของ ${scopeIds.size} เพจในขอบเขตนี้` : ""}`)) return;
    setBusy(true); setErr("");
    const f = draft.f;
    const { data: run, error: re } = await app.supabase.from("assign_runs").insert({
      created_by: app.profile?.email || null, date_from: from, date_to: to, team: draft.team || null, mode: draft.mode, method: draft.method,
      params: { ...draft.params, scope: draft.scope, capacity: ctx.capacity, window: ctx.win },
      pages: [...scopeIds], rows_count: ins.length,
      forecast: { sales: Math.round(f.sales), lo: Math.round(f.lo), hi: Math.round(f.hi), orders: Math.round(f.orders), days: f.days, confidence: f.confidence, uncovered: f.uncoveredPages, gaps: f.gaps?.pageDays || 0, cv: f.fairness.cv },
    }).select("id").single();
    if (re) { setBusy(false); setErr(errText(re)); return; }
    for (const part of chunk(del.map((r) => r.id).filter(Boolean), 200)) {
      const { error } = await app.supabase.from("page_assignments").delete().in("id", part);
      if (error) { setBusy(false); setErr(errText(error)); return; }
    }
    for (const part of chunk(ins.map(({ work_date, page_id, employee_id, shift_code }) => ({ work_date, page_id, employee_id, shift_code, run_id: run.id })), 500)) {
      const { error } = await app.supabase.from("page_assignments").upsert(part, { onConflict: "work_date,page_id,employee_id" });
      if (error) { setBusy(false); setErr(errText(error)); return; }
    }
    setBusy(false);
    app.flash(`บันทึกแผน ${draft.method} แล้ว ${thb(ins.length)} รายการ`);
    onSaved();
  };

  // formulas
  const pickFormula = (id) => { setFid(id); const f = formulas.find((x) => x.id === id); if (f) setParams({ ...DEFAULT_PARAMS, ...f.params, weights: { ...f.params.weights } }); setFname(f?.name || ""); };
  const saveFormula = async (asNew) => {
    const name = fname.trim(); if (!name) { setErr("ตั้งชื่อสูตรก่อนบันทึก"); return; }
    const body = { name, params, updated_at: new Date().toISOString() };
    const r = !asNew && fid ? await app.supabase.from("assign_formulas").update(body).eq("id", fid).select().single()
      : await app.supabase.from("assign_formulas").insert({ ...body, created_by: app.profile?.email || null }).select().single();
    if (r.error) { setErr(errText(r.error)); return; }
    const list = await app.supabase.from("assign_formulas").select("*").order("name");
    setFormulas(list.data || []); setFid(r.data.id); app.flash(`บันทึกสูตร "${name}" แล้ว`);
  };
  const delFormula = async () => {
    if (!fid || !window.confirm(`ลบสูตร "${formulas.find((f) => f.id === fid)?.name}"?`)) return;
    const { error } = await app.supabase.from("assign_formulas").delete().eq("id", fid);
    if (error) { setErr(errText(error)); return; }
    setFormulas(formulas.filter((f) => f.id !== fid)); setFid(""); setFname("");
  };
  const wsum = Object.values(params.weights).reduce((a, b) => a + n(b), 0);

  // draft view: page -> admins (with days) for the range
  const draftPages = useMemo(() => {
    if (!draft || !inputs) return [];
    const m = new Map();
    const sh = new Map(); draft.rows.forEach((r) => { const k = `${r.page_id}|${r.employee_id}`; if (!sh.has(k)) sh.set(k, new Set()); if (r.shift_code) sh.get(k).add(r.shift_code); });
    const startOf = new Map((app.m.shifts || []).map((x) => [x.code, String(x.start_time || "99")]));
    const st = (k) => [...(sh.get(k) || [])].map((c) => startOf.get(c) || "99").sort()[0] || "99";
    draft.rows.forEach((r) => { if (!m.has(r.page_id)) m.set(r.page_id, new Map()); const e = m.get(r.page_id); e.set(r.employee_id, (e.get(r.employee_id) || 0) + 1); });
    return inputs.plan.map((p) => {
      const a = m.get(p.id) || new Map();
      const admins = new Map([...a.entries()].sort(([x], [y]) => st(`${p.id}|${x}`).localeCompare(st(`${p.id}|${y}`))));
      const shifts = new Map([...admins.keys()].map((e) => [e, [...(sh.get(`${p.id}|${e}`) || [])].sort((x, y) => (startOf.get(x) || "99").localeCompare(startOf.get(y) || "99")).join("/")]));
      return { ...p, admins, shifts };
    }).sort((a, b) => b.leads - a.leads);
  }, [draft, inputs, app.m.shifts]);
  const empBy = byKey(app.m.employees);
  const [view, setView] = useState("page");
  const togglePin = (pid, e) => setPins((s) => { const k = `${pid}|${e}`; const x = new Set(s); x.has(k) ? x.delete(k) : x.add(k); return x; });

  const loading = !settings || !ctx || (!inputs && !ctx?.empty);
  return (
    <Modal title="จัดเพจอัตโนมัติ" wide="xl" onClose={onClose}>
      <p className="muted small" style={{ marginTop: 0 }}>
        {fmtShort(from)} – {fmtDate(to)} · {dates.length} วัน · ระบบสร้าง "ร่าง" ให้ดูก่อน ยังไม่บันทึกจนกว่าจะกดบันทึก
        {ctx?.win && <> · สถิติจาก {fmtShort(ctx.win.from)}–{fmtShort(ctx.win.to)} ({ctx.win.days} วัน)</>}
      </p>
      {err && <div className="banner-error">{err}</div>}
      {ctx?.empty && <div className="banner-warn">ยังไม่มีข้อมูลยอดขาย BC — ต้องนำเข้าข้อมูลก่อนจึงจะจัดอัตโนมัติได้</div>}
      {loading && !ctx?.empty && !err && <div className="muted">กำลังคำนวณสถิติ…</div>}
      {!loading && inputs && (
        <>
          <div className="aa-controls">
            <div className="field aa-teams"><span>จับคู่เพจกับคน</span>
              <Seg value={how} onChange={(v) => { setHow(v); reset(); }} options={[
                { value: "split", label: "แยกตามทีม (ทะเบียนเพจ)" },
                { value: "split_plus", label: "แยกตามทีม + เพจที่ยังไม่มีทีม" },
                { value: "mixed", label: "จัดรวม ไม่แยกทีม" },
              ]} />
              <p className="aa-how muted small">{how === "split" ? `เพจของทีมไหน ให้คนทีมนั้นดูแลเท่านั้น · เพจที่ทะเบียนยังไม่ระบุทีม (${inputs.noTeamPages} เพจ) จะไม่ถูกจัด`
                : how === "split_plus" ? `เพจของทีมไหน ให้คนทีมนั้นดูแลเท่านั้น · เพจที่ยังไม่มีทีม (${inputs.noTeamPages} เพจ) แบ่งให้คนจากทีมที่เลือกช่วยกันดูแล`
                  : "ไม่ดูทีมในทะเบียนเพจ · คนจากทีมที่เลือกดูแลเพจไหนก็ได้ (รวมเพจที่ยังไม่มีทีม)"}</p>
              <div className="aa-team-chips">
                <span className="small" style={{ alignSelf: "center" }}>ทีมที่จะจัด:</span>
                {app.m.teams.map((t) => {
                  const on = teams.includes(t.code);
                  return <button type="button" key={t.code} aria-label={`aa team ${t.code}`} className={"sx-chip" + (on ? " on" : "")} onClick={() => { setTeams(on ? teams.filter((x) => x !== t.code) : [...teams, t.code]); reset(); }}>{on ? "✓ " : ""}{t.name}</button>;
                })}
                {teams.length < app.m.teams.length && <button type="button" className="sidebar-link-btn" onClick={() => { setTeams(app.m.teams.map((t) => t.code)); reset(); }}>เลือกทุกทีม</button>}
              </div>
              {!teams.length && <div className="banner-warn" style={{ marginTop: 6 }}>เลือกอย่างน้อย 1 ทีม</div>}
            </div>
            <div className="field"><span>วิธีจัด</span>
              <Seg value={mode} onChange={setMode} options={[{ value: "logic", label: "ลอจิกพื้นฐาน" }, { value: "formula", label: "สูตรผสม" }]} />
            </div>
            <div className="field"><span>ขอบเขต</span>
              <select aria-label="aa scope" value={scope} onChange={(e) => setScope(e.target.value)}>
                <option value="all">จัดใหม่ทุกเพจที่เลือก (คู่ที่ล็อกไว้คงเดิม)</option>
                <option value="empty">เติมเฉพาะเพจ/วันที่ยังไม่มีคนดูแล</option>
              </select>
            </div>
            <div className="aa-cap muted small">ความจุ: เป้า <b>{ctx.capacity.target}</b> · เพดาน <b>{ctx.capacity.ceiling}</b> ลีด/คน/วัน ({ctx.capacity.source === "auto" ? "อัตโนมัติจากข้อมูล" : ctx.capacity.source === "manual" ? "ตั้งเอง" : "ค่าเริ่มต้น"})<br />
              {inputs.plan.length} เพจ · คนเข้างานเฉลี่ย {thb(dates.reduce((a, d) => a + (inputs.workers.get(d)?.length || 0), 0) / dates.length, 1)} คน/วัน</div>
          </div>
          {inputs.noRoster && <div className="banner-warn">ยังไม่มีตารางกะในช่วงนี้ — ใช้พนักงานทุกคนในทีมทุกวัน</div>}

          {mode === "logic" ? (
            <div className="aa-logics">
              {enabledLogics.map((l) => (
                <label key={l.key} className={"aa-logic" + (logic === l.key ? " on" : "")}>
                  <input type="radio" name="logic" value={l.key} checked={logic === l.key} onChange={() => setLogic(l.key)} />
                  <b>{l.label}</b><span className="muted small">{l.desc}</span>
                </label>
              ))}
              {!enabledLogics.length && <p className="muted">ผู้ดูแลระบบปิดลอจิกพื้นฐานทั้งหมดไว้ — ใช้สูตรผสมแทน</p>}
              <label className="inline-check small"><input type="checkbox" checked={params.cover === true} onChange={(e) => setParams({ ...params, cover: e.target.checked, perShift: false })} /> ให้ทุกกะมีคนดูแลทุกเพจด้วย (ปกติ: เพจละ 1 เจ้าของ · ติ๊กแล้ว เพจหนึ่งจะมีคนดูแลกะละ 1 คน จำนวนเพจต่อคนจะเพิ่มตามจำนวนกะ)</label>
            </div>
          ) : (
            <div className="card aa-formula">
              <div className="aa-formula-head">
                <select aria-label="formula" value={fid} onChange={(e) => pickFormula(e.target.value)}>
                  <option value="">— สูตรใหม่ / ปรับเอง —</option>{formulas.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
                {app.perms.managePages && <>
                  <input aria-label="formula name" value={fname} onChange={(e) => setFname(e.target.value)} placeholder="ชื่อสูตร เช่น สูตรพี่เอ" />
                  <button className="btn-secondary" onClick={() => saveFormula(false)}><Save size={14} /> {fid ? "บันทึกทับ" : "บันทึกสูตร"}</button>
                  {fid && <button className="btn-ghost" onClick={() => saveFormula(true)}>บันทึกเป็นสูตรใหม่</button>}
                  {fid && <button className="btn-ghost" onClick={delFormula}><Trash2 size={14} /> ลบ</button>}
                </>}
              </div>
              <div className="aa-weights">
                {FACTORS.map((f) => (
                  <label key={f.key} title={f.hint}>
                    <span>{f.label}</span>
                    <input type="range" min="0" max="100" step="5" value={n(params.weights[f.key])} aria-label={`weight ${f.key}`}
                      onChange={(e) => setParams({ ...params, weights: { ...params.weights, [f.key]: +e.target.value } })} />
                    <b>{wsum ? Math.round((n(params.weights[f.key]) / wsum) * 100) : 0}%</b>
                  </label>
                ))}
              </div>
              <div className="aa-conds">
                <label>เกลี่ยภาระตาม <select value={params.balanceBy} onChange={(e) => setParams({ ...params, balanceBy: e.target.value })}><option value="leads">ลีด</option><option value="sales">ยอดขาย</option><option value="mix">ลีด + ยอดขาย</option></select></label>
                <label>เพจเกรด A ต้องเป็นคนแรงค์ <select value={params.topNeedsTier} onChange={(e) => setParams({ ...params, topNeedsTier: e.target.value })}><option value="">ไม่จำกัด</option><option value="A">A</option><option value="B">B ขึ้นไป</option><option value="C">C ขึ้นไป</option></select></label>
                <label className="inline-check"><input type="checkbox" checked={params.cover === true} onChange={(e) => setParams({ ...params, cover: e.target.checked, perShift: false })} /> ให้ทุกกะมีคนดูแลทุกเพจด้วย (ปกติ: เพจละ 1 เจ้าของ)</label>
              </div>
              <p className="muted small" style={{ margin: 0 }}>น้ำหนักถูกแปลงเป็นสัดส่วนให้รวม 100% เอง · ทุกสูตรเคารพเพดานลีดต่อคน และจำนวนคนขั้นต่ำของเพจ</p>
            </div>
          )}
          <div className="aa-actions">
            <button className="btn-primary" onClick={generate} disabled={busy || (mode === "logic" && !enabledLogics.length)}><Wand2 size={15} /> {draft ? "สร้างร่างใหม่" : "สร้างร่าง"}</button>
            {pins.size > 0 && <span className="muted small">ล็อกไว้ {pins.size} คู่ (คน + เพจ) <button className="sidebar-link-btn" onClick={() => setPins(new Set())}>ปลดล็อกทั้งหมด</button></span>}
            {draft && <button className="btn-primary" onClick={save} disabled={busy || !app.perms.managePages}><Save size={15} /> บันทึกแผนนี้</button>}
          </div>

          {(draft || curF) && (
            <div className="card">
              <h4>สรุปและคาดการณ์</h4>
              <Compare cols={[
                { label: "แผนปัจจุบัน", f: curRows.length ? curF : null },
                ...(older ? [{ label: `ร่างก่อนหน้า · ${older.method}`, f: older.f, diff: older.diff }] : []),
                ...(draft ? [{ label: `ร่างนี้ · ${draft.method}`, f: draft.f, diff: draft.diff }] : []),
              ]} />
              <p className="muted small" style={{ margin: "8px 0 0" }}>
                คาดการณ์ = ลีดของเพจ × อัตราปิดของคนนั้นบนเพจนั้น (ข้อมูลน้อยใช้ค่าเฉลี่ยของเพจ) × AOV ของเพจ · ลีดที่เกินเป้าปิดได้ราวครึ่งหนึ่ง เกินเพดานแทบไม่เพิ่ม ·
                ปรับระดับจากผลจริงย้อนหลัง ×{ctx.calib.toFixed(2)} · ช่วงคาดการณ์ ~80% · สมมติว่าลีดเข้าเหมือน 7 วันล่าสุด
              </p>
            </div>
          )}
          {draft && (
            <>
              <div className="card"><h4>ภาระรายคน (ร่างนี้)</h4><PeopleTable f={draft.f} ctx={ctx} app={app} capacity={ctx.capacity} /></div>
              <div className="card">
                <h4 style={{ display: "flex", gap: 10, alignItems: "center" }}>เพจในร่างนี้ <Seg value={view} onChange={setView} options={[{ value: "page", label: "ตามเพจ" }, { value: "person", label: "ตามคน" }]} /></h4>
                {view === "person" ? <ByPersonView rows={draft.rows} plan={inputs.plan} app={app} dates={dates} pins={pins} togglePin={togglePin} /> : <>
                <p className="muted small" style={{ marginTop: 0 }}>กด <Lock size={11} /> ข้างชื่อ เพื่อล็อกให้คนนั้นดูแลเพจนั้นต่อ (ไม่ถูกย้ายเมื่อกด "สร้างร่างใหม่") · ตัวเลขหลังชื่อ = จำนวนวันในช่วง</p>
                <div className="tbl-wrap deep-scroll">
                  <SortTable className="tbl">
                    <thead><tr><th>เพจ</th><th>เกรด</th><th className="num">ลีด/วัน</th><th>ผู้ดูแล</th></tr></thead>
                    <tbody>{draftPages.map((p) => (
                      <tr key={p.id}><td>{p.name}</td><td><GradeChip g={p.grade} /></td><td className="num">{thb(p.leads, 1)}</td>
                        <td><div className="assignee-row">
                          {[...p.admins.entries()].map(([e, c]) => {
                            const on = pins.has(`${p.id}|${e}`);
                            return <span key={e} className={"assignee" + (on ? " pinned" : "")}>{empBy[e]?.nickname || "?"}{p.shifts.get(e) && <b className="shift-code"> {p.shifts.get(e)}</b>}{dates.length > 1 && <span className="days">{c}/{dates.length}</span>}
                              <button type="button" className={"aa-lock" + (on ? " on" : "")} aria-label={`pin ${p.name} ${empBy[e]?.nickname}`} title={on ? "กดเพื่อปลดล็อก" : "ล็อกให้คนนี้ดูแลเพจนี้ต่อ"} onClick={() => togglePin(p.id, e)}>{on ? <><Lock size={12} /> ล็อกแล้ว</> : <><Unlock size={12} /> ล็อก</>}</button></span>;
                          })}
                          {!p.admins.size && <span className="muted small">ไม่มีคนดูแล</span>}
                        </div></td></tr>
                    ))}</tbody>
                  </SortTable>
                </div>
                </>}
              </div>
            </>
          )}
          {!draft && <p className="muted small"><RefreshCw size={11} /> เลือกวิธีจัดแล้วกด "สร้างร่าง" — สร้างได้หลายครั้งเพื่อเทียบกัน (เก็บร่างก่อนหน้าไว้ 1 ร่าง)</p>}
        </>
      )}
    </Modal>
  );
}
