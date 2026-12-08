import { useState, useEffect, useMemo } from "react";
import { Download, ArrowRight } from "lucide-react";
import {
  ResponsiveContainer, ComposedChart, BarChart, LineChart, ScatterChart, PieChart, Pie, Bar, Line, Scatter, XAxis, YAxis, ZAxis,
  CartesianGrid, Tooltip, Legend, ReferenceLine, Cell,
} from "recharts";
import { Field, PageHead, Seg, SortTable } from "../ui";
import { byKey, thb, todayIso, monthStart, fmtShort, fmtDate, TH_DOW, dowOf, TH_MONTHS_FULL, matchEmp } from "../lib/helpers";
import { downloadXlsx } from "../lib/io";
import { fetchAll } from "../lib/db";
import { buildScorecard, buildGroups, buildInsights, SEGMENTS, midDate, pageGroup } from "../lib/dashCalc";

const C = { jade: "#0F766E", navy: "#1B2A4C", amber: "#C98A3A", coral: "#C1443B", plum: "#8B5E83", blue: "#3E5C9A", grey: "#98A2B3", sand: "#E0A43A", teal2: "#5FA8A0", rose: "#D98880" };
const PIE = [C.jade, C.navy, C.amber, C.plum, C.blue, C.coral, C.teal2, C.sand, C.rose, C.grey];
const n = (v) => Number(v) || 0;
const k = (v) => (Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : Math.abs(v) >= 1e3 ? `${Math.round(v / 1e3)}k` : `${Math.round(v)}`);
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };
const pctS = (v, d = 1) => (v == null || Number.isNaN(v) ? "–" : `${(v * 100).toFixed(d)}%`);
const signed = (v, d = 1) => (v == null || Number.isNaN(v) ? "–" : `${v > 0 ? "+" : ""}${(v * 100).toFixed(d)}%`);
const fmt = { pct: (v) => pctS(v), signed: (v) => signed(v) };
const mShort = (iso) => `${TH_MONTHS_FULL[+iso.slice(5, 7) - 1].slice(0, 3)} ${String(+iso.slice(0, 4) + 543).slice(2)}`;
const tipMoney = (v) => `฿${thb(v)}`;
const tone = (v) => (v == null ? undefined : v > 0 ? "good" : v < 0 ? "bad" : undefined);

function ChartCard({ id, title, sub, children, h = 260, wide, legend }) {
  return (
    <div id={id} className="card chart-card" style={wide ? { gridColumn: "1 / -1" } : undefined}>
      <h4 style={{ marginBottom: sub ? 2 : 12 }}>{title}</h4>
      {sub && <p className="muted small" style={{ margin: "0 0 10px" }}>{sub}</p>}
      {legend}
      <ResponsiveContainer width="100%" height={h}>{children}</ResponsiveContainer>
    </div>
  );
}
function Tile({ label, value, sub, delta, accent }) {
  return (
    <div className={"dash-tile" + (accent ? " accent" : "")}>
      <div className="dash-tile-k">{label}</div>
      <div className="dash-tile-v">{value}</div>
      <div className="dash-tile-s">{delta != null && <span className={"delta " + (tone(delta) || "")}>{signed(delta)} </span>}{sub}</div>
    </div>
  );
}
const Section = ({ id, title, sub }) => <div id={id} className="dash-section"><h3>{title}</h3>{sub && <p className="muted small">{sub}</p>}</div>;
const ChartTip = ({ lines }) => <div className="chart-tip">{lines.map((l, i) => (i === 0 ? <strong key={i}>{l}<br /></strong> : <span key={i}>{l}<br /></span>))}</div>;

function Donut({ id, title, sub, data, money = true }) {
  const total = data.reduce((s, d) => s + d.value, 0);
  return (
    <div id={id} className="card chart-card donut-card">
      <h4 style={{ marginBottom: 2 }}>{title}</h4>
      {sub && <p className="muted small" style={{ margin: "0 0 6px" }}>{sub}</p>}
      <div className="donut-wrap">
        <ResponsiveContainer width="100%" height={190}>
          <PieChart>
            <Pie isAnimationActive={false} data={data} dataKey="value" nameKey="name" innerRadius="58%" outerRadius="92%" paddingAngle={1} stroke="none">
              {data.map((d, i) => <Cell key={i} fill={d.color || PIE[i % PIE.length]} />)}
            </Pie>
            <Tooltip formatter={(v, nm) => [`${money ? "฿" : ""}${thb(v)} · ${pctS(total ? v / total : 0)}`, nm]} />
          </PieChart>
        </ResponsiveContainer>
        <ul className="donut-legend">
          {data.slice(0, 7).map((d, i) => (
            <li key={d.name}><i style={{ background: d.color || PIE[i % PIE.length] }} /><span className="nm">{d.name}</span><b>{pctS(total ? d.value / total : 0)}</b></li>
          ))}
          {data.length > 7 && <li className="muted small">…อีก {data.length - 7} รายการ</li>}
        </ul>
      </div>
    </div>
  );
}

function Heatmap({ people, daily, dates }) {
  const m = new Map(); daily.forEach((d) => m.set(d.employee_id + "|" + d.work_date, n(d.bc_sales)));
  const max = Math.max(1, ...m.values());
  const [tip, setTip] = useState(null);
  return (
    <div className="heat" onMouseLeave={() => setTip(null)}>
      <div className="heat-row heat-head"><span className="heat-name" />{dates.map((d) => <span key={d} className={"heat-day" + ([0, 6].includes(dowOf(d)) ? " wk" : "")}>{+d.slice(8)}</span>)}</div>
      {people.map((p) => (
        <div key={p.employee_id} className="heat-row">
          <span className="heat-name">{p.nickname || p.emp_code} <span className="muted mono">{p.emp_code}</span></span>
          {dates.map((d) => { const v = m.get(p.employee_id + "|" + d) || 0; return (
            <span key={d} className="heat-cell" style={{ background: v ? `rgba(15,118,110,${0.12 + 0.88 * Math.sqrt(v / max)})` : undefined }}
              onMouseEnter={() => setTip({ t: `${p.nickname} · ${fmtShort(d)}`, v })} />
          ); })}
        </div>
      ))}
      <div className="heat-foot muted small">{tip ? <><strong>{tip.t}</strong> · {tip.v ? `฿${thb(tip.v)}` : "ไม่มียอด"}</> : "ชี้ที่ช่องเพื่อดูยอด · สีเข้ม = ยอดสูง · ช่องว่าง = ไม่มียอดวันนั้น"}</div>
    </div>
  );
}

export default function Dashboard({ app }) {
  const { teams } = app.m;
  const teamBy = byKey(teams, "code");
  const [from, setFrom] = useState(monthStart(todayIso()));
  const [to, setTo] = useState(todayIso());
  const [team, setTeam] = useState("");
  const [D, setD] = useState({ daily: [], people: [], pages: [], modes: [], pdaily: [], monthly: [], mdays: [] });
  const [loading, setLoading] = useState(false);
  const [scSort, setScSort] = useState("score");
  const [scTeam, setScTeam] = useState("");
  const [scQ, setScQ] = useState("");
  const [scBy, setScBy] = useState("team");
  const [pgGroup, setPgGroup] = useState("");
  const [pgQ, setPgQ] = useState("");
  const [mMetric, setMMetric] = useState("sales");

  useEffect(() => {
    if (!from || !to || from > to) return;
    (async () => {
      setLoading(true);
      const t = team || null;
      const r = await Promise.all([
        fetchAll(() => app.supabase.rpc("dash_daily", { p_from: from, p_to: to, p_team: t })),
        fetchAll(() => app.supabase.rpc("report_people", { p_from: from, p_to: to, p_team: t })),
        fetchAll(() => app.supabase.rpc("report_page_metrics", { p_from: from, p_to: to })),
        app.supabase.rpc("report_work_mode", { p_from: from, p_to: to }),
        fetchAll(() => app.supabase.rpc("dash_person_daily", { p_from: from, p_to: to, p_team: t })),
        app.supabase.rpc("dash_monthly", { p_to: to, p_months: 6, p_team: t }),
        fetchAll(() => app.supabase.rpc("dash_month_days", { p_to: to, p_team: t })),
      ]);
      setLoading(false);
      const err = r.find((x) => x.error)?.error;
      if (err) { app.fail("โหลดรายงานไม่สำเร็จ", err); return; }
      const [daily, people, pages, modes, pdaily, monthly, mdays] = r.map((x) => x.data || []);
      setD({ daily, people, pages, modes, pdaily, monthly, mdays });
    })();
  }, [from, to, team]);

  const { daily, people, pages, modes, pdaily, monthly, mdays } = D;
  const mid = midDate(from, to);
  const sum = (rows, f) => rows.reduce((s, r) => s + n(r[f]), 0);
  const dataDays = (f, half) => daily.filter((d) => n(d[f]) && (half === 1 ? d.work_date <= mid : half === 2 ? d.work_date > mid : true));
  const T = useMemo(() => {
    const fbD1 = dataDays("fb_sales", 1), fbD2 = dataDays("fb_sales", 2), bcD = dataDays("bc_sales");
    const s = pages.map((p) => n(p.fb_sales)).filter((v) => v > 0).sort((a, b) => b - a); const st = s.reduce((a, b) => a + b, 0);
    const best = [...daily].sort((a, b) => n(b.fb_sales) - n(a.fb_sales))[0];
    return {
      fb: sum(daily, "fb_sales"), bc: sum(daily, "bc_sales"), leads: sum(daily, "leads"), orders: sum(daily, "orders"),
      inbox: sum(daily, "inbox"), comment: sum(daily, "comment"), ok: sum(daily, "recon_ok"), rt: sum(daily, "recon_total"), sellers: sum(daily, "sellers"),
      daysBc: bcD.length, h1: fbD1.length ? sum(fbD1, "fb_sales") / fbD1.length : 0, h2: fbD2.length ? sum(fbD2, "fb_sales") / fbD2.length : 0,
      top20: st ? Math.round((s.slice(0, Math.ceil(s.length * 0.2)).reduce((a, b) => a + b, 0) / st) * 100) : 0,
      best, pagesWithSales: s.length,
      aov1: sum(fbD1, "orders") ? sum(fbD1, "fb_sales") / sum(fbD1, "orders") : null, aov2: sum(fbD2, "orders") ? sum(fbD2, "fb_sales") / sum(fbD2, "orders") : null,
      bcOrders: sum(daily, "bc_orders"), bcSalesWithOrders: daily.filter((d) => d.bc_orders != null).reduce((a, d) => a + n(d.bc_sales), 0),
    };
  }, [daily, pages, mid]);
  const score = useMemo(() => buildScorecard(people, pdaily, { from, to, today: todayIso(), groupBy: scBy }), [people, pdaily, from, to, scBy]);
  const groups = useMemo(() => buildGroups(pages), [pages]);
  const insights = useMemo(() => buildInsights({ T, groups, score, pages, people, recon: { ok: T.ok, total: T.rt }, fmt }), [T, groups, score, pages, people]);
  const dates = useMemo(() => [...new Set(pdaily.map((d) => d.work_date))].sort(), [pdaily]);

  // ---- monthly
  const curM = to.slice(0, 7), prevM = (() => { const d = new Date(Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 2, 1)); return d.toISOString().slice(0, 7); })();
  const mData = monthly.map((m) => ({
    name: mShort(m.month), "ยอดเพจ (JST)": n(m.fb_sales), "ยอด BC": n(m.bc_sales), "ลีด": n(m.leads), "ออเดอร์": n(m.orders),
    "% ปิดการขาย": n(m.leads) ? +(n(m.orders) / n(m.leads) * 100).toFixed(1) : null,
    "ยอดเพจ/วัน": m.fb_days ? Math.round(n(m.fb_sales) / m.fb_days) : null, "ยอด BC/วัน": m.bc_days ? Math.round(n(m.bc_sales) / m.bc_days) : null,
    "AOV เพจ": n(m.orders) ? Math.round(n(m.fb_sales) / n(m.orders)) : null, "AOV BC": n(m.bc_orders) ? Math.round(n(m.bc_sales_with_orders) / n(m.bc_orders)) : null,
  }));
  const cum = useMemo(() => {
    const rows = Array.from({ length: 31 }, (_, i) => ({ day: i + 1 }));
    let a = 0, b = 0;
    for (let i = 1; i <= 31; i++) {
      const cur = mdays.find((d) => d.month.slice(0, 7) === curM && d.day === i), prv = mdays.find((d) => d.month.slice(0, 7) === prevM && d.day === i);
      if (cur) a += n(cur.fb_sales) || n(cur.bc_sales); if (prv) b += n(prv.fb_sales) || n(prv.bc_sales);
      rows[i - 1][`${mShort(curM + "-01")} (สะสม)`] = cur || i <= +to.slice(8) ? (a || null) : null;
      rows[i - 1][`${mShort(prevM + "-01")} (สะสม)`] = mdays.some((d) => d.month.slice(0, 7) === prevM && d.day >= i) ? b : null;
    }
    return rows;
  }, [mdays, curM, prevM, to]);
  const curRow = monthly.find((m) => m.month.slice(0, 7) === curM), prevRow = monthly.find((m) => m.month.slice(0, 7) === prevM);
  const mom = (f, days) => (curRow && prevRow && n(prevRow[f]) && prevRow[days] && curRow[days] ? (n(curRow[f]) / curRow[days]) / (n(prevRow[f]) / prevRow[days]) - 1 : null);
  const hasPrev = !!(prevRow && (n(prevRow.fb_sales) || n(prevRow.bc_sales)));

  // ---- shares (donuts)
  const teamShare = useMemo(() => {
    const m = new Map(); people.forEach((p) => { const t = p.team || "-"; m.set(t, (m.get(t) || 0) + n(p.bc_sales)); });
    return [...m.entries()].map(([t, v]) => ({ name: teamBy[t]?.name || t, value: v, color: teamBy[t]?.color })).filter((x) => x.value > 0).sort((a, b) => b.value - a.value);
  }, [people, teams]);
  const groupShare = groups.filter((g) => g.sales > 0).map((g) => ({ name: g.group, value: g.sales }));
  const leadShare = [{ name: "แชท (Inbox)", value: T.inbox, color: C.blue }, { name: "คอมเมนต์", value: T.comment, color: C.sand }].filter((x) => x.value > 0);
  const modeShare = useMemo(() => { let o = 0, h = 0; modes.forEach((m) => (m.work_mode === "WFH" ? (h += n(m.bc_sales)) : (o += n(m.bc_sales)))); return [{ name: "Onsite", value: o, color: C.jade }, { name: "WFH", value: h, color: C.blue }].filter((x) => x.value > 0); }, [modes]);
  const adminShare = useMemo(() => {
    const s = [...people].sort((a, b) => n(b.bc_sales) - n(a.bc_sales)).filter((p) => n(p.bc_sales) > 0);
    const top = s.slice(0, 8).map((p) => ({ name: p.nickname || p.emp_code, value: n(p.bc_sales) }));
    const rest = s.slice(8).reduce((a, p) => a + n(p.bc_sales), 0);
    return rest ? [...top, { name: `อื่น ๆ (${s.length - 8} คน)`, value: rest, color: C.grey }] : top;
  }, [people]);

  // ---- daily series
  const dSeries = daily.map((d) => ({
    name: fmtShort(d.work_date), date: d.work_date, "ลีด": n(d.leads), "ออเดอร์": n(d.orders), "% ปิดการขาย": n(d.leads) ? +(n(d.orders) / n(d.leads) * 100).toFixed(1) : null,
    "ยอดเพจ (JST)": n(d.fb_sales) || null, "ยอด BC": n(d.bc_sales) || null, Inbox: n(d.inbox), Comment: n(d.comment),
    Onsite: n(d.on_shift) - n(d.wfh), WFH: n(d.wfh), "หยุด/ลา": n(d.on_leave), "ไม่มีในตารางกะ": n(d.no_roster), "คนที่มียอดขาย": n(d.sellers) || null,
    "% ยอดตรงกัน": n(d.recon_total) ? +(n(d.recon_ok) / n(d.recon_total) * 100).toFixed(1) : null,
    "% ยอดตามแผน": n(d.planned_day_sales) ? +(n(d.plan_sales) / n(d.planned_day_sales) * 100).toFixed(1) : null,
    "AOV เพจ": n(d.orders) ? Math.round(n(d.fb_sales) / n(d.orders)) : null, "AOV BC": n(d.bc_orders) ? Math.round(n(d.bc_sales) / n(d.bc_orders)) : null,
  }));
  const hasPlan = dSeries.some((d) => d["% ยอดตามแผน"] != null);
  const dow = useMemo(() => {
    const m = TH_DOW.map((label) => ({ name: label, leads: 0, orders: 0, sales: 0, days: 0 }));
    daily.forEach((d) => { if (!n(d.leads) && !n(d.fb_sales)) return; const x = m[dowOf(d.work_date)]; x.leads += n(d.leads); x.orders += n(d.orders); x.sales += n(d.fb_sales); x.days++; });
    return [1, 2, 3, 4, 5, 6, 0].map((i) => m[i]).map((x) => ({ name: x.name, "ยอดเฉลี่ย/วัน": x.days ? Math.round(x.sales / x.days) : 0, "% ปิดการขาย": x.leads ? +(x.orders / x.leads * 100).toFixed(1) : null }));
  }, [daily]);

  // ---- people
  const segCount = SEGMENTS.map((s) => ({ ...s, n: score.filter((r) => r.segment === s.key).length }));
  const quad = score.filter((r) => r.s_level != null && r.momentum != null).map((r) => ({ name: r.nickname || r.emp_code, x: r.s_level, y: +(r.momentum * 100).toFixed(1), z: n(r.bc_sales), team: r.team, r }));
  const teamColors = Object.fromEntries(teams.map((t, i) => [t.code, t.color || PIE[i]]));
  const scatterPeople = people.filter((p) => n(p.est_leads) > 0 && p.close_rate != null).map((p) => ({ name: p.nickname || p.emp_code, x: Math.round(n(p.est_leads)), y: n(p.close_rate), z: n(p.bc_sales) }));
  const medX = median(scatterPeople.map((p) => p.x)), medY = median(scatterPeople.map((p) => p.y));
  const closeAov = people.filter((p) => p.avg_order != null && p.close_rate != null && n(p.bc_orders) >= 20).map((p) => ({ name: `${p.nickname || p.emp_code} (${p.emp_code})`, x: n(p.close_rate), y: n(p.avg_order), z: n(p.bc_sales), o: n(p.bc_orders), team: p.team }));
  const cMedX = median(closeAov.map((p) => p.x)), cMedY = median(closeAov.map((p) => p.y));
  const aovPeople = people.filter((p) => p.avg_order != null && n(p.bc_orders) >= 20).sort((a, b) => n(b.avg_order) - n(a.avg_order)).map((p) => ({ name: p.nickname || p.emp_code, AOV: Math.round(n(p.avg_order)), o: n(p.bc_orders), team: p.team }));
  const aovPages = pages.filter((p) => n(p.orders) >= 30 && p.avg_order != null).map((p) => ({ name: p.page_name, x: n(p.orders), y: n(p.avg_order), z: n(p.fb_sales) }));
  const teamAov = useMemo(() => {
    const m = new Map(); people.forEach((p) => { if (p.bc_orders == null) return; const t = p.team || "-"; const x = m.get(t) || [0, 0]; x[0] += n(p.bc_sales); x[1] += n(p.bc_orders); m.set(t, x); });
    return [...m.entries()].filter(([, x]) => x[1]).map(([t, x]) => ({ name: teamBy[t]?.name || t, AOV: Math.round(x[0] / x[1]) }));
  }, [people, teams]);
  const aovBars = [
    ...groups.filter((g) => g.orders > 0).map((g) => ({ name: g.group, AOV: Math.round(g.sales / g.orders), kind: "group" })),
    ...teamAov.map((t) => ({ ...t, kind: "team" })),
  ];
  const teamRows = useMemo(() => {
    const m = new Map();
    people.forEach((p) => { const t = p.team || "-"; const x = m.get(t) || { sales: 0, wd: 0, leads: 0, onl: 0, eo: 0, heads: 0 };
      x.sales += n(p.bc_sales); x.wd += n(p.work_days); x.leads += n(p.est_leads); x.onl += n(p.sales_on_leads); x.eo += n(p.est_orders); x.heads++; m.set(t, x); });
    return [...m.entries()].map(([t, x]) => ({ name: teamBy[t]?.name || t, "ยอด/วันทำงาน": x.wd ? Math.round(x.sales / x.wd) : 0, "ยอด/ลีด": x.leads ? +(x.onl / x.leads).toFixed(1) : 0, "% ปิดการขาย": x.leads ? +(x.eo / x.leads * 100).toFixed(1) : 0, heads: x.heads, sales: x.sales }));
  }, [people, teams]);
  const scRows = score.filter((r) => (!scTeam || r.team === scTeam) && matchEmp(r, scQ)).sort((a, b) => (n(b[scSort] ?? -1e12) - n(a[scSort] ?? -1e12)));
  const heatPeople = [...score].filter((r) => n(r.bc_sales) > 0).sort((a, b) => n(b.bc_sales) - n(a.bc_sales));

  // ---- pages
  const pageScatter = pages.filter((p) => n(p.leads) >= 30 && p.close_rate != null).map((p) => ({ name: p.page_name, x: n(p.leads), y: n(p.close_rate), z: n(p.fb_sales) }));
  const pMedX = median(pageScatter.map((p) => p.x)), pMedY = median(pageScatter.map((p) => p.y));
  const pareto = useMemo(() => {
    const s = pages.map((p) => n(p.fb_sales)).filter((v) => v > 0).sort((a, b) => b - a); const tot = s.reduce((a, b) => a + b, 0);
    let c = 0; const step = Math.max(1, Math.floor(s.length / 40));
    return s.map((v, i) => { c += v; return { i: i + 1, pct: +(c / tot * 100).toFixed(1) }; }).filter((x, i) => i % step === 0 || i === s.length - 1).map((x) => ({ name: `${Math.round(x.i / s.length * 100)}%`, "% ยอดสะสม": x.pct }));
  }, [pages]);
  const dep = useMemo(() => {
    const b = [["< 40%", 0, C.jade], ["40–60%", 0, C.sand], ["60–80%", 0, C.amber], ["≥ 80%", 0, C.coral]];
    pages.filter((p) => p.top_share != null && n(p.bc_sales) > 0).forEach((p) => { const v = n(p.top_share); b[v < 40 ? 0 : v < 60 ? 1 : v < 80 ? 2 : 3][1]++; });
    return b.map(([name, v, c]) => ({ name, "จำนวนเพจ": v, c }));
  }, [pages]);
  const withGroup = useMemo(() => pages.map((p, i) => ({ ...p, rank: i + 1, group: pageGroup(p) })), [pages]);
  const movers = pages.filter((p) => n(p.fb_sales) >= 30000 && n(p.h1_daily) > 0).map((p) => ({ ...p, g: n(p.h2_daily) / n(p.h1_daily) - 1 })).sort((a, b) => b.g - a.g);
  const pgRows = withGroup.filter((p) => (!pgGroup || p.group === pgGroup) && (!pgQ || p.page_name.toLowerCase().includes(pgQ.toLowerCase()))).slice(0, 50);

  const exportXlsx = () => downloadXlsx(`ภาพรวม_${from}_${to}.xlsx`, [
    { name: "รายวัน", widths: [12, 10, 10, 10, 10, 10, 14, 14, 10, 10, 8, 8, 10], aoa: [
      ["วันที่", "ลีด", "Inbox", "Comment", "ออเดอร์", "% ปิดการขาย", "ยอดเพจ (JST)", "ยอด BC", "คนที่มียอดขาย", "เข้ากะ", "WFH", "หยุด/ลา", "% ยอดตรงกัน"],
      ...daily.map((d, i) => [d.work_date, n(d.leads), n(d.inbox), n(d.comment), n(d.orders), dSeries[i]["% ปิดการขาย"] ?? "", n(d.fb_sales), n(d.bc_sales), d.sellers, d.on_shift, d.wfh, d.on_leave, dSeries[i]["% ยอดตรงกัน"] ?? ""]),
    ] },
    { name: "รายเดือน", widths: [10, 14, 14, 10, 10, 10], aoa: [["เดือน", "ยอดเพจ (JST)", "ยอด BC", "ลีด", "ออเดอร์", "% ปิดการขาย"], ...mData.map((m) => [m.name, m["ยอดเพจ (JST)"], m["ยอด BC"], m["ลีด"], m["ออเดอร์"], m["% ปิดการขาย"] ?? ""])] },
    { name: "Scorecard", widths: [12, 10, 8, 14, 8, 12, 12, 12, 10, 8, 10, 8, 12, 14, 8, 16], aoa: [
      ["รหัส", "ชื่อเล่น", "ทีม", "ยอด BC", "วันมียอด", "เฉลี่ย/วัน", "ครึ่งแรก/วัน", "ครึ่งหลัง/วัน", "โมเมนตัม", "p", "แนวโน้ม/สัปดาห์", "CV", "% ปิด", "฿/ออเดอร์", "ยอด/เพจ-วัน", "คาดการณ์ทั้งเดือน", "คะแนน", "กลุ่ม"],
      ...score.map((r) => [r.emp_code, r.nickname, r.team || "", n(r.bc_sales), r.active_days, Math.round(r.avg_active || 0), Math.round(r.h1_avg || 0), Math.round(r.h2_avg || 0), r.momentum ?? "", r.change_p ?? "", r.trend_wk ?? "", r.cv ?? "", r.close_rate ?? "", r.avg_order ?? "", Math.round(r.per_page_day || 0), Math.round(r.forecast || 0), r.score ?? "", r.segment]),
    ] },
    { name: "กลุ่มเพจ", widths: [14, 8, 14, 10, 12, 12, 10], aoa: [["กลุ่มเพจ", "เพจ", "ยอดเพจ", "สัดส่วน", "เฉลี่ย/วัน ครึ่งแรก", "เฉลี่ย/วัน ครึ่งหลัง", "เปลี่ยนแปลง"], ...groups.map((g) => [g.group, g.pages, Math.round(g.sales), g.share, Math.round(g.h1), Math.round(g.h2), g.growth ?? ""])] },
  ]);

  const empty = !daily.some((d) => n(d.leads) || n(d.bc_sales));
  const xTick = { fontSize: 11 };
  const halfLabel = `${fmtShort(from)}–${fmtShort(mid)} เทียบ ${fmtShort(mid > to ? to : (() => { const d = new Date(Date.UTC(+mid.slice(0, 4), +mid.slice(5, 7) - 1, +mid.slice(8) + 1)); return d.toISOString().slice(0, 10); })())}–${fmtShort(to)}`;
  return (
    <section className="dash">
      <PageHead title="ภาพรวมผลงาน" sub={`${fmtDate(from)} – ${fmtDate(to)}${team ? ` · ${teamBy[team]?.name} (ตัวเลข BC / กะ / รายคน)` : " · ทุกทีม"}`}>
        <button className="btn-secondary" onClick={() => app.setTab("analysis")}>วิเคราะห์รายคน / รายเพจ <ArrowRight size={15} /></button>
        <button className="btn-secondary" onClick={exportXlsx}><Download size={15} /> ส่งออก Excel</button>
      </PageHead>
      <div className="filter-bar card">
        <div className="field date-range-group"><span>ช่วงวันที่</span>
          <div className="date-range"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /><span className="date-range-sep">ถึง</span><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        </div>
        <Field label="ทีม"><select value={team} onChange={(e) => setTeam(e.target.value)}><option value="">ทุกทีม</option>{teams.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select></Field>
      </div>

      {empty ? <div className="card"><p className="muted">ยังไม่มีข้อมูลในช่วงนี้ — นำเข้าไฟล์ BC และรายงานเพจก่อน</p></div> : (
        <div style={{ opacity: loading ? 0.6 : 1 }}>
          <p className="dash-lead" id="lead">
            ยอดเพจรวม <b>฿{thb(T.fb)}</b> จากลีด <b>{thb(T.leads)}</b> ราย ปิดการขายได้ <b>{pctS(T.leads ? T.orders / T.leads : null)}</b>
            {T.h1 && T.h2 ? <> · ยอดต่อวันครึ่งหลังของช่วง <b className={tone(T.h2 / T.h1 - 1)}>{signed(T.h2 / T.h1 - 1)}</b> เทียบครึ่งแรก</> : null}
            {groups[0] ? <> · กลุ่มเพจ &quot;{groups[0].group}&quot; ทำยอด <b>{pctS(groups[0].share)}</b> ของทั้งหมด</> : null}
            {T.best ? <> · วันที่ยอดสูงสุดคือ <b>{fmtDate(T.best.work_date)}</b> (฿{thb(T.best.fb_sales)})</> : null}
          </p>

          <div className="dash-tiles" id="kpis">
            <Tile accent label="ยอดเพจ (JST)" value={`฿${thb(T.fb)}`} sub={`ยอด BC${team ? " ทีมนี้" : ""} ฿${thb(T.bc)}`} />
            <Tile label="ลีด" value={thb(T.leads)} sub={`แชท ${pctS(T.inbox / (T.inbox + T.comment || 1), 0)} · คอมเมนต์ ${pctS(T.comment / (T.inbox + T.comment || 1), 0)}`} />
            <Tile label="อัตราปิดการขาย" value={pctS(T.leads ? T.orders / T.leads : null)} sub={`ออเดอร์ ${thb(T.orders)}`} />
            <Tile label="Basket size (AOV)" value={T.orders ? `฿${thb(T.fb / T.orders)}` : "–"} delta={T.aov1 && T.aov2 ? T.aov2 / T.aov1 - 1 : null} sub={`ต่อออเดอร์ (เพจ)${T.bcOrders ? ` · BC ฿${thb(T.bcSalesWithOrders / T.bcOrders)}` : ""} · ยอด/ลีด ฿${T.leads ? thb(T.fb / T.leads, 1) : "–"}`} />
            <Tile label="ยอดเพจเฉลี่ย/วัน" value={`฿${thb(T.h2 || T.h1)}`} delta={T.h1 && T.h2 ? T.h2 / T.h1 - 1 : null} sub="ครึ่งหลังเทียบครึ่งแรก" />
            <Tile label="ยอดเพจกับ BC ตรงกัน" value={pctS(T.rt ? T.ok / T.rt : null, 0)} sub={`${thb(T.rt - T.ok)} เพจ-วันที่ไม่ตรง`} />
            <Tile label="ยอด BC ต่อคน-วัน" value={T.sellers ? `฿${thb(T.bc / T.sellers)}` : "–"} sub={T.bcOrders ? `ออเดอร์ BC ${thb(T.bcOrders)} ใบ · ฿${thb(T.bcSalesWithOrders / T.bcOrders)}/ใบ` : `แอดมินมียอด ${T.daysBc ? (T.sellers / T.daysBc).toFixed(1) : "–"} คน/วัน`} />
            <Tile label="ยอด 20% เพจแรก" value={`${T.top20}%`} sub={`ของยอดเพจ · มียอด ${thb(T.pagesWithSales)} เพจ`} />
          </div>

          <Section id="monthly" title="เทียบรายเดือน" sub={hasPrev ? `เดือนนี้เทียบเดือนก่อน (เฉลี่ยต่อวันที่มีข้อมูล): ยอดเพจ ${signed(mom("fb_sales", "fb_days"))} · ยอด BC ${signed(mom("bc_sales", "bc_days"))}` : "ยังไม่มีข้อมูลเดือนก่อนหน้า — กราฟจะเทียบได้เมื่อนำเข้าข้อมูลเดือนก่อน ๆ"} />
          <div className="grid-2">
            <ChartCard id="month-bars" title="ยอดรายเดือน (6 เดือนล่าสุด)" sub="แท่ง = ยอดรวม · เส้น = % ปิดการขาย (แกนขวา)" legend={<div style={{ marginBottom: 6 }}><Seg value={mMetric} onChange={setMMetric} options={[{ value: "sales", label: "ยอดรวม" }, { value: "daily", label: "เฉลี่ย/วัน" }, { value: "leads", label: "ลีด / ออเดอร์" }, { value: "aov", label: "AOV (฿/ออเดอร์)" }]} /></div>}>
              <ComposedChart data={mData}><CartesianGrid stroke="#eee" vertical={false} /><XAxis dataKey="name" tick={xTick} /><YAxis yAxisId="l" tick={xTick} tickFormatter={k} /><YAxis yAxisId="r" orientation="right" tick={xTick} unit="%" />
                <Tooltip formatter={(v, nm) => (String(nm).startsWith("%") ? `${v}%` : thb(v))} /><Legend wrapperStyle={{ fontSize: 12 }} />
                {mMetric === "sales" && <><Bar isAnimationActive={false} yAxisId="l" dataKey="ยอดเพจ (JST)" fill={C.jade} radius={[3, 3, 0, 0]} /><Bar isAnimationActive={false} yAxisId="l" dataKey="ยอด BC" fill={C.navy} radius={[3, 3, 0, 0]} /></>}
                {mMetric === "daily" && <><Bar isAnimationActive={false} yAxisId="l" dataKey="ยอดเพจ/วัน" fill={C.jade} radius={[3, 3, 0, 0]} /><Bar isAnimationActive={false} yAxisId="l" dataKey="ยอด BC/วัน" fill={C.navy} radius={[3, 3, 0, 0]} /></>}
                {mMetric === "aov" && <><Bar isAnimationActive={false} yAxisId="l" dataKey="AOV เพจ" fill={C.plum} radius={[3, 3, 0, 0]} /><Bar isAnimationActive={false} yAxisId="l" dataKey="AOV BC" fill={C.amber} radius={[3, 3, 0, 0]} /></>}
                {mMetric === "leads" && <><Bar isAnimationActive={false} yAxisId="l" dataKey="ลีด" fill={C.blue} radius={[3, 3, 0, 0]} /><Bar isAnimationActive={false} yAxisId="l" dataKey="ออเดอร์" fill={C.amber} radius={[3, 3, 0, 0]} /></>}
                <Line isAnimationActive={false} yAxisId="r" dataKey="% ปิดการขาย" stroke={C.coral} strokeWidth={2} /></ComposedChart>
            </ChartCard>
            <ChartCard id="month-cum" title="ยอดสะสมรายวัน: เดือนนี้ vs เดือนก่อน" sub="ยอดเพจสะสมตั้งแต่วันที่ 1 (ถ้าวันไหนไม่มีไฟล์เพจ ใช้ยอด BC) · เส้นเดือนนี้อยู่สูงกว่า = ทำได้ดีกว่าเดือนก่อน ณ วันเดียวกัน">
              <LineChart data={cum}><CartesianGrid stroke="#eee" vertical={false} /><XAxis dataKey="day" tick={xTick} /><YAxis tick={xTick} tickFormatter={k} /><Tooltip formatter={tipMoney} labelFormatter={(d) => `วันที่ ${d}`} /><Legend wrapperStyle={{ fontSize: 12 }} />
                <Line isAnimationActive={false} dataKey={`${mShort(curM + "-01")} (สะสม)`} stroke={C.jade} strokeWidth={2.5} dot={false} />
                <Line isAnimationActive={false} dataKey={`${mShort(prevM + "-01")} (สะสม)`} stroke={C.grey} strokeWidth={2} strokeDasharray="5 3" dot={false} /></LineChart>
            </ChartCard>
          </div>

          <Section id="shares" title="สัดส่วน (% แชร์)" sub="ยอดมาจากไหน แบ่งตามทีม กลุ่มเพจ แอดมิน ช่องทางลีด และสถานที่ทำงาน" />
          <div className="grid-donut">
            <Donut id="share-team" title="ยอด BC ตามทีม" data={teamShare} />
            <Donut id="share-group" title="ยอดเพจตามกลุ่มเพจ" sub="จัดกลุ่มจากคำนำหน้าชื่อเพจ / ชื่อร้าน JST" data={groupShare} />
            <Donut id="share-admin" title="ยอด BC ตามแอดมิน" sub="8 อันดับแรก + ที่เหลือ" data={adminShare} />
            <Donut id="share-lead" title="ที่มาของลีด" data={leadShare} money={false} />
            <Donut id="share-mode" title="ยอด BC: Onsite vs WFH" sub="เฉพาะวันที่มีกะในตาราง" data={modeShare} />
          </div>

          <Section id="trend" title="แนวโน้มรายวัน" sub={`เส้นประแนวตั้ง = กึ่งกลางช่วง (${halfLabel})`} />
          <div className="grid-2">
            <ChartCard title="ลีดและอัตราปิดการขายรายวัน" sub="แท่ง = ลีด / ออเดอร์ · เส้น = % ปิดการขาย (แกนขวา)">
              <ComposedChart data={dSeries}><CartesianGrid stroke="#eee" vertical={false} /><XAxis dataKey="name" tick={xTick} /><YAxis yAxisId="l" tick={xTick} tickFormatter={k} /><YAxis yAxisId="r" orientation="right" tick={xTick} unit="%" />
                <Tooltip /><Legend wrapperStyle={{ fontSize: 12 }} /><ReferenceLine yAxisId="l" x={fmtShort(mid)} stroke={C.grey} strokeDasharray="4 3" />
                <Bar isAnimationActive={false} yAxisId="l" dataKey="ลีด" fill={C.navy} radius={[3, 3, 0, 0]} /><Bar isAnimationActive={false} yAxisId="l" dataKey="ออเดอร์" fill={C.jade} radius={[3, 3, 0, 0]} />
                <Line isAnimationActive={false} yAxisId="r" dataKey="% ปิดการขาย" stroke={C.amber} strokeWidth={2} dot={false} /></ComposedChart>
            </ChartCard>
            <ChartCard title="ยอดเพจ (JST) เทียบยอด BC รายวัน" sub="สองเส้นควรซ้อนกัน — ห่างกันวันไหน ไปดูที่หน้ากระทบยอด · เส้นขาด = วันนั้นยังไม่ได้นำเข้าไฟล์">
              <ComposedChart data={dSeries}><CartesianGrid stroke="#eee" vertical={false} /><XAxis dataKey="name" tick={xTick} /><YAxis tick={xTick} tickFormatter={k} /><Tooltip formatter={tipMoney} /><Legend wrapperStyle={{ fontSize: 12 }} />
                <ReferenceLine x={fmtShort(mid)} stroke={C.grey} strokeDasharray="4 3" />
                {T.h1 ? <ReferenceLine segment={[{ x: dSeries[0]?.name, y: T.h1 }, { x: fmtShort(mid), y: T.h1 }]} stroke={C.navy} label={{ value: `เฉลี่ย ${k(T.h1)}`, fontSize: 11, position: "insideTopLeft" }} /> : null}
                {T.h2 ? <ReferenceLine segment={[{ x: fmtShort(mid), y: T.h2 }, { x: dSeries.at(-1)?.name, y: T.h2 }]} stroke={C.navy} label={{ value: `เฉลี่ย ${k(T.h2)}`, fontSize: 11, position: "insideTopRight" }} /> : null}
                <Bar isAnimationActive={false} dataKey="ยอดเพจ (JST)" fill={C.jade} radius={[3, 3, 0, 0]} /><Line isAnimationActive={false} dataKey="ยอด BC" stroke={C.coral} strokeWidth={2} dot={false} /></ComposedChart>
            </ChartCard>
            <ChartCard title="ที่มาของลีดรายวัน" sub="แชท (Inbox) เทียบคอมเมนต์">
              <BarChart data={dSeries}><CartesianGrid stroke="#eee" vertical={false} /><XAxis dataKey="name" tick={xTick} /><YAxis tick={xTick} tickFormatter={k} /><Tooltip /><Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar isAnimationActive={false} dataKey="Inbox" stackId="a" fill={C.blue} /><Bar isAnimationActive={false} dataKey="Comment" stackId="a" fill={C.sand} radius={[3, 3, 0, 0]} /></BarChart>
            </ChartCard>
            <ChartCard title="วันไหนในสัปดาห์ขายดี" sub="ยอดเพจเฉลี่ยต่อวัน · เส้น = % ปิดการขาย">
              <ComposedChart data={dow}><CartesianGrid stroke="#eee" vertical={false} /><XAxis dataKey="name" tick={xTick} /><YAxis yAxisId="l" tick={xTick} tickFormatter={k} /><YAxis yAxisId="r" orientation="right" tick={xTick} unit="%" />
                <Tooltip /><Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar isAnimationActive={false} yAxisId="l" dataKey="ยอดเฉลี่ย/วัน" radius={[3, 3, 0, 0]}>{dow.map((d, i) => <Cell key={i} fill={d["ยอดเฉลี่ย/วัน"] === Math.max(...dow.map((x) => x["ยอดเฉลี่ย/วัน"])) ? C.jade : "#B7C4C2"} />)}</Bar>
                <Line isAnimationActive={false} yAxisId="r" dataKey="% ปิดการขาย" stroke={C.amber} strokeWidth={2} /></ComposedChart>
            </ChartCard>
          </div>

          <Section id="aov" title="Basket size (AOV) — ยอดเฉลี่ยต่อออเดอร์" sub={`AOV เพจ = ยอดเพจ ÷ ออเดอร์เพจ · AOV BC = ยอด BC ÷ ออเดอร์ BC${T.bcOrders ? "" : " (ยังไม่มีไฟล์ BC ที่มีออเดอร์ในช่วงนี้)"}`} />
          <div className="grid-2">
            <ChartCard id="aov-daily" title="AOV รายวัน" sub="เส้นประ = AOV เฉลี่ยทั้งช่วง (เพจ) · AOV ขึ้น = ลูกค้าซื้อต่อบิลมากขึ้น">
              <LineChart data={dSeries}><CartesianGrid stroke="#eee" vertical={false} /><XAxis dataKey="name" tick={xTick} /><YAxis tick={xTick} domain={["auto", "auto"]} /><Tooltip formatter={tipMoney} /><Legend wrapperStyle={{ fontSize: 12 }} />
                {T.orders ? <ReferenceLine y={Math.round(T.fb / T.orders)} stroke={C.grey} strokeDasharray="4 3" /> : null}
                <Line isAnimationActive={false} dataKey="AOV เพจ" stroke={C.plum} strokeWidth={2} dot={false} connectNulls />
                <Line isAnimationActive={false} dataKey="AOV BC" stroke={C.amber} strokeWidth={2} strokeDasharray="5 3" dot={false} /></LineChart>
            </ChartCard>
            <ChartCard id="aov-group" title="AOV ตามกลุ่มเพจ และทีม" sub="กลุ่มเพจ: ยอดเพจ ÷ ออเดอร์เพจ · ทีม: ยอด BC ÷ ออเดอร์ BC">
              <BarChart data={aovBars} layout="vertical" margin={{ left: 10, right: 30 }}><CartesianGrid stroke="#eee" horizontal={false} /><XAxis type="number" tick={xTick} tickFormatter={k} /><YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} width={110} interval={0} />
                <Tooltip formatter={tipMoney} /><Bar isAnimationActive={false} dataKey="AOV" radius={[0, 3, 3, 0]} label={{ position: "right", fontSize: 11, formatter: (v) => thb(v) }}>{aovBars.map((d, i) => <Cell key={i} fill={d.kind === "team" ? C.amber : C.plum} />)}</Bar></BarChart>
            </ChartCard>
            {aovPeople.length > 0 && <ChartCard id="aov-people" title="AOV รายคน" sub={`ยอด BC ÷ ออเดอร์ BC · เส้นประ = ค่ากลาง ฿${thb(median(aovPeople.map((p) => p.AOV)))} · เฉพาะคนที่มี ≥ 20 ออเดอร์`} h={Math.max(260, aovPeople.length * 16)}>
              <BarChart data={aovPeople} layout="vertical" margin={{ left: 10, right: 30 }}><CartesianGrid stroke="#eee" horizontal={false} /><XAxis type="number" tick={xTick} tickFormatter={k} /><YAxis type="category" dataKey="name" tick={{ fontSize: 10 }} width={80} interval={0} />
                <Tooltip formatter={(v, nm, it) => [`฿${thb(v)} · ${thb(it.payload.o)} ออเดอร์`, "AOV"]} /><ReferenceLine x={median(aovPeople.map((p) => p.AOV))} stroke={C.grey} strokeDasharray="4 3" />
                <Bar isAnimationActive={false} dataKey="AOV" radius={[0, 3, 3, 0]}>{aovPeople.map((d, i) => <Cell key={i} fill={teamColors[d.team] || C.blue} />)}</Bar></BarChart>
            </ChartCard>}
            <ChartCard id="aov-pages" title="AOV × จำนวนออเดอร์ รายเพจ" sub="เพจบิลใหญ่ (บน) เทียบเพจที่ขายบ่อย (ขวา) · เฉพาะเพจที่มี ≥ 30 ออเดอร์" h={Math.max(260, aovPeople.length * 16)}>
              <ScatterChart margin={{ right: 20, top: 10 }}><CartesianGrid stroke="#eee" /><XAxis type="number" dataKey="x" tick={xTick} tickFormatter={(v) => thb(v)} name="ออเดอร์" /><YAxis type="number" dataKey="y" tick={xTick} tickFormatter={(v) => thb(v)} /><ZAxis type="number" dataKey="z" range={[20, 300]} />
                <Tooltip content={({ payload }) => payload?.[0] ? <ChartTip lines={[payload[0].payload.name, `฿${thb(payload[0].payload.y)}/ออเดอร์ · ${thb(payload[0].payload.x)} ออเดอร์`, `ยอด ฿${thb(payload[0].payload.z)}`]} /> : null} />
                <Scatter isAnimationActive={false} data={aovPages} fill={C.plum} fillOpacity={0.6} /></ScatterChart>
            </ChartCard>
          </div>

          <Section id="people" title="ประสิทธิภาพรายคน" sub="คะแนนและกลุ่มเทียบกับคนในทีมเดียวกัน · โมเมนตัม = ยอดเฉลี่ยต่อวันที่มียอด ครึ่งหลังเทียบครึ่งแรกของช่วง" />
          <div className="seg-tiles">
            {segCount.map((s) => <div key={s.key} className="seg-tile" style={{ borderTopColor: s.color }}><div className="muted small">{s.key}</div><div className="seg-n">{s.n}</div><div className="muted small">{s.sub}</div></div>)}
          </div>
          <div className="grid-2">
            <ChartCard id="quad" title="แผนภาพศักยภาพ: ระดับผลงาน × โมเมนตัม" sub="แกนนอน = เปอร์เซ็นไทล์ผลงานในทีม (ดัชนีเทียบเพจ) · แกนตั้ง = โมเมนตัม · จุดใหญ่ = ยอดมาก" h={380}
              legend={<div className="mini-legend">{teams.map((t) => <span key={t.code}><i style={{ background: teamColors[t.code] }} />{t.name}</span>)}</div>}>
              <ScatterChart margin={{ right: 20, top: 10 }}><CartesianGrid stroke="#eee" /><XAxis type="number" dataKey="x" domain={[0, 100]} tick={xTick} /><YAxis type="number" dataKey="y" unit="%" tick={xTick} /><ZAxis type="number" dataKey="z" range={[40, 420]} />
                <ReferenceLine x={50} stroke={C.grey} strokeDasharray="4 3" /><ReferenceLine y={0} stroke={C.grey} strokeDasharray="4 3" />
                <ReferenceLine x={98} stroke="none" label={{ value: "ดาวเด่น", position: "insideTopRight", fontSize: 12, fontWeight: 600, fill: C.jade }} />
                <ReferenceLine x={2} stroke="none" label={{ value: "ดาวรุ่ง", position: "insideTopLeft", fontSize: 12, fontWeight: 600, fill: C.blue }} />
                <ReferenceLine x={98} stroke="none" label={{ value: "ฐานแน่น-เริ่มชะลอ", position: "insideBottomRight", fontSize: 12, fontWeight: 600, fill: C.amber }} />
                <ReferenceLine x={2} stroke="none" label={{ value: "ต้องเร่งพัฒนา", position: "insideBottomLeft", fontSize: 12, fontWeight: 600, fill: C.coral }} />
                <Tooltip content={({ payload }) => payload?.[0] ? <ChartTip lines={[`${payload[0].payload.r.nickname} (${payload[0].payload.r.emp_code})`, `คะแนน ${payload[0].payload.r.score ?? "–"} · ${payload[0].payload.r.segment}`, `เปอร์เซ็นไทล์ ${payload[0].payload.x} · โมเมนตัม ${signed(payload[0].payload.r.momentum)}`, `ยอด ฿${thb(payload[0].payload.z)}`]} /> : null} />
                <Scatter isAnimationActive={false} data={quad} fillOpacity={0.8}>{quad.map((q, i) => <Cell key={i} fill={teamColors[q.team] || C.blue} />)}</Scatter></ScatterChart>
            </ChartCard>
            <ChartCard id="lead-close" title="ลีดที่ได้ × อัตราปิดการขาย" sub="เส้นประ = ค่ากลาง · ขวาบน = ลีดเยอะและปิดเก่ง · ซ้ายล่าง = ควรติดตาม · % ปิด = ออเดอร์ BC ÷ ลีดที่แบ่งให้" h={380}>
              <ScatterChart margin={{ right: 20, top: 10 }}><CartesianGrid stroke="#eee" /><XAxis type="number" dataKey="x" name="ลีด" tick={xTick} tickFormatter={k} /><YAxis type="number" dataKey="y" unit="%" tick={xTick} /><ZAxis type="number" dataKey="z" range={[40, 400]} />
                <Tooltip content={({ payload }) => payload?.[0] ? <ChartTip lines={[payload[0].payload.name, `ลีด ${thb(payload[0].payload.x)} · ปิด ${payload[0].payload.y}%`, `ยอด ฿${thb(payload[0].payload.z)}`]} /> : null} />
                <ReferenceLine x={medX} stroke={C.grey} strokeDasharray="4 3" /><ReferenceLine y={medY} stroke={C.grey} strokeDasharray="4 3" />
                <Scatter isAnimationActive={false} data={scatterPeople} fill={C.blue} fillOpacity={0.7} /></ScatterChart>
            </ChartCard>
            {closeAov.length > 0 && <ChartCard id="close-aov" title="ปิดเก่ง × บิลใหญ่" sub="แกนนอน = % ปิดการขาย · แกนตั้ง = ราคาเฉลี่ยต่อออเดอร์ (BC) · ขวาบน = ปิดเก่งและบิลใหญ่ · ซ้ายล่าง = ควรติดตาม" h={340} wide>
              <ScatterChart margin={{ right: 20, top: 10 }}><CartesianGrid stroke="#eee" /><XAxis type="number" dataKey="x" unit="%" tick={xTick} /><YAxis type="number" dataKey="y" tick={xTick} tickFormatter={k} /><ZAxis type="number" dataKey="z" range={[40, 400]} />
                <ReferenceLine x={cMedX} stroke={C.grey} strokeDasharray="4 3" /><ReferenceLine y={cMedY} stroke={C.grey} strokeDasharray="4 3" />
                <Tooltip content={({ payload }) => payload?.[0] ? <ChartTip lines={[payload[0].payload.name, `ปิด ${payload[0].payload.x}% · ฿${thb(payload[0].payload.y)}/ออเดอร์`, `ออเดอร์ ${thb(payload[0].payload.o)} · ยอด ฿${thb(payload[0].payload.z)}`]} /> : null} />
                <Scatter isAnimationActive={false} data={closeAov} fillOpacity={0.8}>{closeAov.map((q, i) => <Cell key={i} fill={teamColors[q.team] || C.blue} />)}</Scatter></ScatterChart>
            </ChartCard>}
            <ChartCard title="เทียบรายทีม" sub="ยอดต่อวันทำงาน (แท่ง) · % ปิดการขาย (เส้น แกนขวา)">
              <ComposedChart data={teamRows}><CartesianGrid stroke="#eee" vertical={false} /><XAxis dataKey="name" tick={xTick} /><YAxis yAxisId="l" tick={xTick} tickFormatter={k} /><YAxis yAxisId="r" orientation="right" tick={xTick} unit="%" />
                <Tooltip /><Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar isAnimationActive={false} yAxisId="l" dataKey="ยอด/วันทำงาน" fill={C.jade} radius={[3, 3, 0, 0]} /><Line isAnimationActive={false} yAxisId="r" dataKey="% ปิดการขาย" stroke={C.amber} strokeWidth={2} /></ComposedChart>
            </ChartCard>
            <ChartCard title="ดัชนีเทียบเพจ" sub="1.00 = เท่าค่าปกติของเพจที่ได้รับ · เขียว ≥ 1.10 · แดง ≤ 0.90" h={260}>
              <BarChart data={[...people].filter((p) => p.ranked && p.perf_index != null).sort((a, b) => n(b.perf_index) - n(a.perf_index)).map((p) => ({ name: p.nickname || p.emp_code, v: n(p.perf_index) }))}>
                <CartesianGrid stroke="#eee" vertical={false} /><XAxis dataKey="name" tick={{ fontSize: 10 }} interval={0} angle={-45} textAnchor="end" height={50} /><YAxis tick={xTick} /><Tooltip formatter={(v) => v.toFixed(2)} />
                <ReferenceLine y={1} stroke={C.navy} strokeDasharray="4 3" />
                <Bar isAnimationActive={false} dataKey="v" name="ดัชนี" radius={[3, 3, 0, 0]}>{people.filter((p) => p.ranked && p.perf_index != null).sort((a, b) => n(b.perf_index) - n(a.perf_index)).map((p, i) => <Cell key={i} fill={n(p.perf_index) >= 1.1 ? C.jade : n(p.perf_index) <= 0.9 ? C.coral : C.sand} />)}</Bar></BarChart>
            </ChartCard>
          </div>

          <div className="card" id="scorecard">
            <h4 style={{ marginBottom: 2 }}>Scorecard รายคน</h4>
            <p className="muted small" style={{ margin: "0 0 8px" }}>คะแนน 0–100 = ระดับผลงาน 40% + โมเมนตัม 25% + ความสม่ำเสมอ 15% + % ปิดการขาย 10% + วันที่มียอด 10% (เปอร์เซ็นไทล์ใน{scBy === "shift" ? "กะหลักเดียวกัน — กะที่คนนั้นเข้าบ่อยที่สุดในช่วงนี้" : "ทีมเดียวกัน"}) · p &lt; 0.05 = เปลี่ยนแปลงอย่างมีนัยสำคัญทางสถิติ (ตัวหนา)</p>
            <div className="inline-row" style={{ marginBottom: 8, gap: 8, flexWrap: "wrap" }}>
              <input aria-label="scorecard search" value={scQ} onChange={(e) => setScQ(e.target.value)} placeholder="ค้นหาชื่อเล่น ชื่อ หรือรหัส" style={{ width: 200 }} />
              <select aria-label="scorecard compare by" value={scBy} onChange={(e) => setScBy(e.target.value)}><option value="team">คะแนนเทียบกับคนในทีมเดียวกัน</option><option value="shift">คะแนนเทียบกับคนในกะเดียวกัน (กะหลัก)</option></select>
              <select aria-label="scorecard team" value={scTeam} onChange={(e) => setScTeam(e.target.value)}><option value="">ทุกทีม</option>{teams.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select>
              <select aria-label="scorecard sort" value={scSort} onChange={(e) => setScSort(e.target.value)}>
                <option value="score">เรียงตามคะแนน</option><option value="bc_sales">เรียงตามยอดรวม</option><option value="momentum">เรียงตามโมเมนตัม</option><option value="avg_active">เรียงตามยอด/วัน</option><option value="close_rate">เรียงตาม % ปิดการขาย</option><option value="avg_order">เรียงตาม AOV</option>
              </select>
            </div>
            <div className="preview-scroll" style={{ maxHeight: 520 }}>
              <SortTable className="tbl sc-table sticky-first">
                <thead><tr><th>พนักงาน</th><th>ทีม</th><th className="num">ยอดรวม</th><th className="num">วันมียอด</th><th className="num">เฉลี่ย/วัน</th><th className="num">ครึ่งแรก</th><th className="num">ครึ่งหลัง</th><th className="num">โมเมนตัม</th><th className="num">p</th><th className="num">แนวโน้ม/สัปดาห์</th><th className="num">CV</th><th className="num">% ปิด</th><th className="num">AOV</th><th className="num">ยอด/เพจ-วัน</th><th className="num">คาดการณ์ทั้งเดือน</th><th className="num">คะแนน</th><th>กลุ่ม</th><th>กะหลัก</th></tr></thead>
                <tbody>{scRows.map((r) => (
                  <tr key={r.employee_id}>
                    <td><strong>{r.nickname}</strong> <span className="muted small mono">{r.emp_code}</span></td><td>{teamBy[r.team]?.name || r.team || ""}</td>
                    <td className="num">฿{thb(r.bc_sales)}</td><td className="num">{r.active_days}</td><td className="num">{r.avg_active ? thb(r.avg_active) : "–"}</td>
                    <td className="num">{r.h1_avg ? thb(r.h1_avg) : "–"}</td><td className="num">{r.h2_avg ? thb(r.h2_avg) : "–"}</td>
                    <td className={"num " + (tone(r.momentum) || "")}>{signed(r.momentum)}</td>
                    <td className="num" style={{ fontWeight: r.change_p != null && r.change_p < 0.05 ? 700 : 400 }}>{r.change_p == null ? "–" : r.change_p.toFixed(3)}</td>
                    <td className={"num " + (tone(r.trend_wk) || "")}>{signed(r.trend_wk)}</td><td className="num">{r.cv == null ? "–" : r.cv.toFixed(2)}</td>
                    <td className="num">{r.close_rate == null ? "–" : `${r.close_rate}%`}</td><td className="num">{r.avg_order == null ? "–" : thb(r.avg_order)}</td><td className="num">{r.per_page_day ? thb(r.per_page_day) : "–"}</td>
                    <td className="num">{r.forecast ? thb(r.forecast) : "–"}</td><td className="num"><strong>{r.score ?? "–"}</strong></td>
                    <td><span className="seg-chip" style={{ borderColor: SEGMENTS.find((s) => s.key === r.segment)?.color, color: SEGMENTS.find((s) => s.key === r.segment)?.color }}>{r.segment}</span></td>
                    <td>{r.main_shift || "–"}</td>
                  </tr>
                ))}</tbody>
              </SortTable>
            </div>
          </div>

          <div className="card" id="heat-card" style={{ marginTop: 16 }}>
            <h4 style={{ marginBottom: 2 }}>ปฏิทินยอดขาย รายคน × รายวัน</h4>
            <p className="muted small" style={{ margin: "0 0 8px" }}>ยอด BC ต่อวัน · เรียงตามยอดรวม · ช่องว่างตรงวันทำงาน = ควรเช็กกับตารางกะ</p>
            <div className="preview-scroll"><Heatmap people={heatPeople} daily={pdaily} dates={dates} /></div>
          </div>

          <Section id="pages-sec" title="ประสิทธิภาพรายเพจ" />
          <div className="grid-2">
            <div className="card" id="groups-card">
              <h4>ยอดตามกลุ่มเพจ</h4>
              <div className="preview-scroll"><SortTable className="tbl">
                <thead><tr><th>กลุ่มเพจ</th><th className="num">เพจ</th><th className="num">ยอดเพจ</th><th className="num">สัดส่วน</th><th className="num">% ปิด</th><th className="num">AOV</th><th className="num">เฉลี่ย/วัน ครึ่งแรก</th><th className="num">ครึ่งหลัง</th><th className="num">เปลี่ยนแปลง</th></tr></thead>
                <tbody>{groups.map((g) => <tr key={g.group}><td>{g.group}</td><td className="num">{g.pages}</td><td className="num">฿{thb(g.sales)}</td><td className="num">{pctS(g.share)}</td><td className="num">{pctS(g.close)}</td><td className="num">{g.orders ? `฿${thb(g.sales / g.orders)}` : "–"}</td><td className="num">{thb(g.h1)}</td><td className="num">{thb(g.h2)}</td><td className={"num " + (tone(g.growth) || "")}>{signed(g.growth)}</td></tr>)}</tbody>
              </SortTable></div>
            </div>
            <div className="card" id="movers-card">
              <h4 style={{ marginBottom: 2 }}>เพจที่โต / ลดลงมากที่สุด</h4>
              <p className="muted small" style={{ margin: "0 0 8px" }}>เฉพาะเพจยอด ≥ 30,000 บาท · ยอดเฉลี่ยต่อวัน ครึ่งหลังเทียบครึ่งแรก</p>
              <div className="preview-scroll"><SortTable className="tbl">
                <thead><tr><th>เพจ</th><th className="num">ยอดเพจ</th><th className="num">เปลี่ยนแปลง</th></tr></thead>
                <tbody>
                  {movers.slice(0, 6).map((p) => <tr key={p.page_id}><td>{p.page_name}</td><td className="num">฿{thb(p.fb_sales)}</td><td className="num good">{signed(p.g)}</td></tr>)}
                  {movers.length > 12 && <tr><td colSpan={3} className="muted">· · ·</td></tr>}
                  {movers.slice(-6).filter((p) => !movers.slice(0, 6).includes(p)).map((p) => <tr key={p.page_id}><td>{p.page_name}</td><td className="num">฿{thb(p.fb_sales)}</td><td className={"num " + (tone(p.g) || "")}>{signed(p.g)}</td></tr>)}
                </tbody>
              </SortTable></div>
            </div>
            <ChartCard title="ลีด × อัตราปิดการขาย รายเพจ" sub="ขวาล่าง = ลีดเยอะแต่ปิดได้น้อย → โอกาสเพิ่มยอด · เฉพาะเพจที่มีลีด ≥ 30" h={320}>
              <ScatterChart margin={{ right: 20 }}><CartesianGrid stroke="#eee" /><XAxis type="number" dataKey="x" tick={xTick} tickFormatter={k} /><YAxis type="number" dataKey="y" unit="%" tick={xTick} /><ZAxis type="number" dataKey="z" range={[20, 300]} />
                <Tooltip content={({ payload }) => payload?.[0] ? <ChartTip lines={[payload[0].payload.name, `ลีด ${thb(payload[0].payload.x)} · ปิด ${payload[0].payload.y}%`, `ยอด ฿${thb(payload[0].payload.z)}`]} /> : null} />
                <ReferenceLine x={pMedX} stroke={C.grey} strokeDasharray="4 3" /><ReferenceLine y={pMedY} stroke={C.grey} strokeDasharray="4 3" />
                <Scatter isAnimationActive={false} data={pageScatter} fill={C.plum} fillOpacity={0.6} /></ScatterChart>
            </ChartCard>
            <ChartCard title="ยอดกระจุกตัวแค่ไหน (Pareto)" sub={`เพจ 20% แรกทำยอด ${T.top20}% ของทั้งหมด`} h={320}>
              <LineChart data={pareto}><CartesianGrid stroke="#eee" vertical={false} /><XAxis dataKey="name" tick={xTick} /><YAxis tick={xTick} unit="%" domain={[0, 100]} />
                <Tooltip formatter={(v) => `${v}%`} /><ReferenceLine y={80} stroke={C.grey} strokeDasharray="4 3" />
                <Line isAnimationActive={false} dataKey="% ยอดสะสม" stroke={C.navy} strokeWidth={2} dot={false} /></LineChart>
            </ChartCard>
            <ChartCard title="15 เพจยอดสูงสุด" h={340}>
              <BarChart data={pages.slice(0, 15).map((p) => ({ name: p.page_name.length > 22 ? p.page_name.slice(0, 21) + "…" : p.page_name, "ยอดเพจ": n(p.fb_sales) }))} layout="vertical" margin={{ left: 10, right: 20 }}>
                <CartesianGrid stroke="#eee" horizontal={false} /><XAxis type="number" tick={xTick} tickFormatter={k} /><YAxis type="category" dataKey="name" tick={{ fontSize: 10, width: 230 }} width={200} interval={0} />
                <Tooltip formatter={tipMoney} /><Bar isAnimationActive={false} dataKey="ยอดเพจ" fill={C.jade} radius={[0, 3, 3, 0]} /></BarChart>
            </ChartCard>
            <ChartCard title="เพจพึ่งแอดมินคนเดียวแค่ไหน" sub="จำนวนเพจ แบ่งตาม % ยอด BC ที่มาจากแอดมินหลักคนเดียว (ยิ่งสูงยิ่งเสี่ยงถ้าคนนั้นหยุด)" h={340}>
              <BarChart data={dep}><CartesianGrid stroke="#eee" vertical={false} /><XAxis dataKey="name" tick={xTick} /><YAxis tick={xTick} allowDecimals={false} /><Tooltip />
                <Bar isAnimationActive={false} dataKey="จำนวนเพจ" radius={[3, 3, 0, 0]}>{dep.map((d, i) => <Cell key={i} fill={d.c} />)}</Bar></BarChart>
            </ChartCard>
          </div>
          <div className="card" id="pages-card">
            <h4>ตารางเพจ</h4>
            <div className="inline-row" style={{ marginBottom: 8, gap: 8, flexWrap: "wrap" }}>
              <select aria-label="page group" value={pgGroup} onChange={(e) => setPgGroup(e.target.value)}><option value="">ทุกกลุ่มเพจ</option>{groups.map((g) => <option key={g.group}>{g.group}</option>)}</select>
              <input aria-label="page search" value={pgQ} onChange={(e) => setPgQ(e.target.value)} placeholder="ค้นหาชื่อเพจ" />
              <span className="muted small">แสดง 50 อันดับแรกที่ตรงเงื่อนไข · ดูทั้งหมดที่หน้าวิเคราะห์ผลงาน</span>
            </div>
            <div className="preview-scroll" style={{ maxHeight: 520 }}><SortTable className="tbl">
              <thead><tr><th className="num">#</th><th>เพจ</th><th>กลุ่ม</th><th className="num">ยอดเพจ</th><th className="num">ลีด</th><th className="num">% ปิด</th><th className="num">AOV</th><th className="num">ครึ่งแรก/วัน</th><th className="num">ครึ่งหลัง/วัน</th><th className="num">เปลี่ยนแปลง</th><th>แอดมินหลัก</th><th className="num">สัดส่วน</th></tr></thead>
              <tbody>{pgRows.map((p) => { const g = n(p.h1_daily) ? n(p.h2_daily) / n(p.h1_daily) - 1 : null; return (
                <tr key={p.page_id}><td className="num muted">{p.rank}</td><td>{p.page_name}</td><td>{p.group}</td><td className="num">฿{thb(p.fb_sales)}</td><td className="num">{thb(p.leads)}</td><td className="num">{p.close_rate == null ? "–" : `${p.close_rate}%`}</td><td className="num">{p.avg_order == null ? "–" : `฿${thb(p.avg_order)}`}</td>
                  <td className="num">{thb(p.h1_daily)}</td><td className="num">{thb(p.h2_daily)}</td><td className={"num " + (tone(g) || "")}>{signed(g)}</td><td>{p.top_admin || "–"}</td><td className="num">{p.top_share == null ? "–" : `${p.top_share}%`}</td></tr>
              ); })}</tbody>
            </SortTable></div>
          </div>

          <Section id="workforce" title="กำลังคนและคุณภาพข้อมูล" />
          <div className="grid-2">
            <ChartCard title="กำลังคนรายวัน" sub="เข้ากะ Onsite / WFH, หยุด-ลา และพนักงานที่ยังไม่มีในตารางกะ · เส้น = คนที่มียอดขายจริง (BC) — ถ้าเส้นสูงกว่าแท่งเขียว+น้ำเงิน แปลว่าตารางกะยังไม่ครบ">
              <ComposedChart data={dSeries}><CartesianGrid stroke="#eee" vertical={false} /><XAxis dataKey="name" tick={xTick} /><YAxis tick={xTick} allowDecimals={false} /><Tooltip /><Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar isAnimationActive={false} dataKey="Onsite" stackId="a" fill={C.jade} /><Bar isAnimationActive={false} dataKey="WFH" stackId="a" fill={C.blue} /><Bar isAnimationActive={false} dataKey="หยุด/ลา" stackId="a" fill={C.grey} /><Bar isAnimationActive={false} dataKey="ไม่มีในตารางกะ" stackId="a" fill="#F3D9D6" stroke="#C1443B" strokeDasharray="3 2" radius={[3, 3, 0, 0]} />
                <Line isAnimationActive={false} dataKey="คนที่มียอดขาย" stroke={C.coral} strokeWidth={2} dot={false} /></ComposedChart>
            </ChartCard>
            <ChartCard title={hasPlan ? "ความแม่นของข้อมูล และการขายตามแผน" : "ความแม่นของข้อมูล"} sub={hasPlan ? "% เพจ-วันที่ยอดเพจกับ BC ตรงกัน · % ยอดที่ขายบนเพจที่ซุปจัดไว้ล่วงหน้า" : "% เพจ-วันที่ยอดเพจกับ BC ตรงกัน (ยังไม่มีการจัดเพจล่วงหน้าในช่วงนี้)"}>
              <LineChart data={dSeries}><CartesianGrid stroke="#eee" vertical={false} /><XAxis dataKey="name" tick={xTick} /><YAxis tick={xTick} unit="%" domain={[0, 100]} /><Tooltip /><Legend wrapperStyle={{ fontSize: 12 }} />
                <Line isAnimationActive={false} dataKey="% ยอดตรงกัน" stroke={C.jade} strokeWidth={2} dot={false} connectNulls />
                {hasPlan && <Line isAnimationActive={false} dataKey="% ยอดตามแผน" stroke={C.amber} strokeWidth={2} dot={false} connectNulls />}</LineChart>
            </ChartCard>
          </div>

          <Section id="insights" title="บทวิเคราะห์" sub="สรุปอัตโนมัติจากตัวเลขในหน้านี้ ปรับตามช่วงวันที่และทีมที่เลือก" />
          <div className="ins-grid">
            {insights.map((x, i) => (
              <div key={i} className="card ins-card"><h4>{i + 1} · {x.title}</h4><ul>{x.body.map((b, j) => <li key={j}>{b}</li>)}</ul>{x.note && <p className="muted small">{x.note}</p>}</div>
            ))}
          </div>

          <details className="card method" id="method">
            <summary>วิธีคำนวณและข้อจำกัด</summary>
            <p>· <b>ยอดเพจ / ลีด / ออเดอร์</b> มาจากไฟล์รายงานเพจ · <b>ยอดรายคน</b> มาจากไฟล์ BC · ทุกตัวเลขคิดวันต่อวัน<br />
            · <b>ครึ่งแรก / ครึ่งหลัง</b> แบ่งช่วงวันที่ที่เลือกเป็นสองส่วน ({halfLabel}) · <b>โมเมนตัม</b> = ยอดเฉลี่ยต่อวันที่มียอด ครึ่งหลัง ÷ ครึ่งแรก − 1 · <b>p</b> = Mann-Whitney U ของยอดรายวันสองครึ่ง<br />
            · <b>แนวโน้ม/สัปดาห์</b> = ความชันถดถอยเชิงเส้นของยอดรายวัน × 7 ÷ ค่าเฉลี่ย · <b>CV</b> = ส่วนเบี่ยงเบนมาตรฐาน ÷ ค่าเฉลี่ย (ยิ่งต่ำยิ่งสม่ำเสมอ)<br />
            · <b>ระดับผลงาน</b> = เปอร์เซ็นไทล์ของดัชนีเทียบเพจในทีมเดียวกัน (คนที่ลีดไม่ถึงขั้นต่ำใช้ยอดเฉลี่ยต่อวันแทน)<br />
            · <b>คาดการณ์ทั้งเดือน</b> = ยอดจริงตั้งแต่ต้นเดือน + ยอดเฉลี่ย 7 วันล่าสุด × วันที่เหลือของเดือน (run-rate อย่างง่าย)<br />
            · <b>% ปิดการขายรายคน</b> = ออเดอร์จริงจาก BC ÷ ลีดที่แบ่งเท่ากันระหว่างคนดูแลเพจ (วันที่ไฟล์ BC ไม่มีคอลัมน์ออเดอร์ ใช้ค่าประมาณจากสัดส่วนยอด) · <b>฿/ออเดอร์</b> = ยอด BC ÷ ออเดอร์ BC<br />
            · <b>กลุ่มเพจ</b> จัดจากคำนำหน้าชื่อเพจ (นายบ้าน, POPME, Luxi Home) หรือตัวอักษรนำหน้าชื่อร้าน JST (R-, P-, M- …)</p>
          </details>
        </div>
      )}
    </section>
  );
}
