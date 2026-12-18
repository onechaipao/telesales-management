// TSM: วิเคราะห์เชิงลึก — หน้าเดียวเรียงตามลำดับที่หัวหน้าทีมใช้งาน (ใช้บริหารทีม ไม่ใช่ใบประเมิน)
//   1) ตัวกรอง  2) สรุปทีม  3) ควรพัฒนาเรื่องไหนก่อน  4) ตารางรายคน (กดหัวคอลัมน์เรียงได้)  5) แผนพัฒนารายคน  6) ภาพรวมทีม  7) การมาทำงาน
// ข้อมูล: tls_daily (Runrat) · เป้า: tsm_daily_targets · คะแนน: scores.js (สูตรเดียวกับ Trainer Analysis) · แผนพัฒนา: develop.js
import { useState, useEffect, useMemo } from "react";
import { ResponsiveContainer, ComposedChart, BarChart, ScatterChart, Scatter, Line, Bar, XAxis, YAxis, ZAxis, Tooltip, CartesianGrid, ReferenceLine, Cell, Legend, LineChart } from "recharts";
import { Download, RotateCcw, Target, Lightbulb, ThumbsUp, ChevronLeft, ChevronRight } from "lucide-react";
import { PageHead, Field, Seg, Modal } from "../ui";
import SortTable from "../components/SortTable";
import { thb, fmtDate, todayIso } from "../lib/helpers";
import { fetchAll } from "../lib/db";
import { downloadXlsx } from "../lib/io";
import { monthScores, GROUP } from "../lib/scores";
import { weekdayFactor, attendanceGrid } from "../lib/deep";
import SalesAnalytics from "./SalesAnalytics";
import { stageStats, developPlan, issueSummary, ISSUES, median } from "../lib/develop";

const money = (v) => (v == null ? "—" : `฿${thb(v)}`);
const pct = (v, d = 1) => (v == null ? "—" : `${(v * 100).toFixed(d)}%`);
const kfmt = (v) => (Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}k` : `${Math.round(v)}`);
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = new Date(s + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const monthEnd = (m) => { const [y, mm] = m.split("-").map(Number); return iso(new Date(Date.UTC(y, mm, 0))); };
// สีทีม (ผ่านการตรวจตาบอดสีแล้ว) + รูปจุดต่างกัน ไม่บอกด้วยสีอย่างเดียว
export const TEAM_COLORS = ["#3E7CB1", "#B8791F", "#0E8A6A", "#6A4CE2"];
const SHAPES = ["circle", "square", "diamond", "triangle"];
const GRID = <CartesianGrid stroke="#EEF0F3" vertical={false} />;
const legendText = (v) => <span style={{ color: "#344054", fontSize: 12 }}>{v}</span>;
const BANDS = ["สูง", "กลาง", "ต่ำ"];
const GROUP_COLOR = { Star: "#0F766E", "High Performer": "#2F6F5E", "High Potential": "#3E5C9A", "Core Performer": "#667085", "Trusted Professional": "#5FA8A0", "Inconsistent Player": "#B2730D", Enigma: "#8B5E83", "Developing Talent": "#C98A3A", Underperformer: "#C1443B" };
// สีพื้นช่องเทียบค่ากลาง: ต่ำกว่า 90% = แดงอ่อน · สูงกว่า 110% = เขียวอ่อน
const tint = (ratio) => (ratio == null ? undefined : ratio < 0.9 ? "#FCE7E4" : ratio >= 1.1 ? "#E9F5F2" : undefined);

function Section({ title, sub, children, right }) {
  return <section className="deep-sec"><div className="deep-sec-h"><div><h3>{title}</h3>{sub && <p className="muted small">{sub}</p>}</div>{right}</div>{children}</section>;
}
function Card({ title, note, children, wide }) {
  return <div className="card" style={wide ? { gridColumn: "1 / -1" } : undefined}><h4>{title}</h4>{children}{note && <p className="muted small" style={{ marginTop: 6 }}>{note}</p>}</div>;
}
function TeamLegend({ teams }) {
  return <div className="deep-legend">{teams.map((t) => <span key={t.code}><i className={"sh-" + t.shape} style={{ background: t.color }} />{t.name}</span>)}</div>;
}

export default function TsmDeep({ app }) {
  const today = todayIso();
  const [period, setPeriod] = useState("month");
  const [ym, setYm] = useState(today.slice(0, 7));
  const [cFrom, setCFrom] = useState(today.slice(0, 8) + "01");
  const [cTo, setCTo] = useState(today);
  const [team, setTeam] = useState("");
  const [grp, setGrp] = useState("");
  const [issue, setIssue] = useState("");
  const [q, setQ] = useState("");
  const [baseMode, setBaseMode] = useState("all");
  const [sel, setSel] = useState("");
  const [rows, setRows] = useState([]);
  const [targets, setTargets] = useState([]);
  const [loading, setLoading] = useState(false);
  const [lastData, setLastData] = useState(today);

  // ช่วงเวลา: เดือน · 7 / 30 วันล่าสุด (นับถึงวันล่าสุดที่มีข้อมูล) · กำหนดเอง
  useEffect(() => { app.supabase.from("tls_daily").select("work_date").order("work_date", { ascending: false }).limit(1).then(({ data }) => data?.[0] && setLastData(data[0].work_date)); }, []);
  const [from, to] = period === "month" ? [ym + "-01", monthEnd(ym)] : period === "7" ? [addDays(lastData, -6), lastData] : period === "30" ? [addDays(lastData, -29), lastData] : [cFrom, cTo];

  useEffect(() => {
    if (!from || !to || from > to) return;
    let live = true; setLoading(true);
    const cols = "work_date,employee_id,emp_code,team,sales,orders,answered,leads_assigned,leads_called,contactable,talk_hours,status_code";
    Promise.all([
      fetchAll(() => app.supabase.from("tls_daily").select(cols).gte("work_date", addDays(from, -63)).lte("work_date", to).order("id")), // ย้อน 9 สัปดาห์ สำหรับยอดตามวันในสัปดาห์
      app.supabase.rpc("tsm_daily_targets", { p_from: from, p_to: to }),
    ]).then(([a, b]) => {
      if (!live) return;
      if (a.error) app.fail("โหลดข้อมูลไม่สำเร็จ", a.error);
      setRows((a.data || []).filter((r) => r.employee_id)); setTargets(b.data || []); setLoading(false);
    });
    return () => { live = false; };
  }, [from, to]);

  const empBy = useMemo(() => new Map(app.m.employees.map((e) => [e.id, e])), [app.m.employees]);
  const teams = useMemo(() => app.m.teams.map((t, i) => ({ code: t.code, name: t.name, color: TEAM_COLORS[i % TEAM_COLORS.length], shape: SHAPES[i % SHAPES.length] })), [app.m.teams]);
  const colorOf = (code) => teams.find((t) => t.code === code)?.color || "#667085";
  const leaveCodes = useMemo(() => new Map(app.m.leaves.map((l) => [l.code, l])), [app.m.leaves]);

  // ----- คะแนนและค่ากลางคิดจากทุกคนในช่วง (ตัวกรองแค่ซ่อนแถว อันดับจึงไม่เปลี่ยนตามตัวกรอง) -----
  const R = useMemo(() => rows.filter((r) => r.work_date >= from && r.work_date <= to), [rows, from, to]);
  const lastDate = R.reduce((m, r) => (r.work_date > m ? r.work_date : m), "");
  const tgtBy = useMemo(() => { const m = new Map(); targets.forEach((t) => { if (t.work_date <= lastDate) m.set(t.employee_id, (m.get(t.employee_id) || 0) + +t.target); }); return m; }, [targets, lastDate]);
  const plans = useMemo(() => {
    const isLeave = (c) => !!c && (leaveCodes.has(c) ? !leaveCodes.get(c).is_day_off : c !== "OFF");
    const sc = monthScores(R, from.slice(0, 8) + "01", period === "month" ? null : from).filter((p) => p.days > 0)
      .map((p) => { const e = empBy.get(p.employee_id); return { ...p, team: e?.team || R.find((r) => r.employee_id === p.employee_id)?.team, name: e?.nickname || e?.emp_code || "?", code: e?.emp_code || "" }; });
    const byTeam = new Map(); sc.forEach((p) => byTeam.set(p.team, [...(byTeam.get(p.team) || []), p]));
    return developPlan(sc, stageStats(R, isLeave), baseMode === "team" ? (p) => byTeam.get(p.team) || sc : () => sc)
      .map((p) => { const t = tgtBy.get(p.employee_id); return { ...p, target: t || null, pctTarget: t ? p.sales / t : null }; });
  }, [R, empBy, baseMode, tgtBy, leaveCodes, period, from]);
  const shown = plans.filter((p) => (!team || p.team === team) && (!grp || p.group === grp) && (!issue || p.main === issue)
    && (!q || `${p.name} ${p.code}`.toLowerCase().includes(q.trim().toLowerCase())));
  const ids = useMemo(() => new Set(shown.map((p) => p.employee_id)), [shown.map((p) => p.employee_id).join()]);
  const RS = useMemo(() => R.filter((r) => ids.has(r.employee_id)), [R, ids]);
  const shownTeams = teams.filter((t) => shown.some((p) => p.team === t.code));
  // แผนพัฒนารายคนเปิดเป็นป๊อปอัป · ปุ่มก่อนหน้า/ถัดไป เรียงตามยอดที่เพิ่มได้ (เหมือนลำดับเริ่มต้นของตาราง)
  const cur = shown.find((p) => p.employee_id === sel);
  const order = [...shown].sort((a, b) => (b.opp[b.main] || 0) - (a.opp[a.main] || 0));
  const at = cur ? order.findIndex((p) => p.employee_id === cur.employee_id) : -1;
  const step = (d) => at >= 0 && order.length && setSel(order[(at + d + order.length) % order.length].employee_id);
  useEffect(() => {
    if (!cur) return;
    const k = (e) => { if (e.key === "Escape") setSel(""); else if (e.key === "ArrowRight" && e.target.tagName !== "SELECT") step(1); else if (e.key === "ArrowLeft" && e.target.tagName !== "SELECT") step(-1); };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  });
  const issues = issueSummary(shown);
  const filtered = !!(team || grp || issue || q);
  const pick = (id) => setSel(id);

  // ----- รายวัน (เฉพาะคนที่แสดง) -----
  const daily = useMemo(() => {
    const m = new Map(), blank = (d) => ({ d, sales: 0, orders: 0, answered: 0, heads: 0, target: 0 });
    RS.forEach((r) => { const x = m.get(r.work_date) || blank(r.work_date); x.sales += +r.sales || 0; x.orders += +r.orders || 0; x.answered += +r.answered || 0; if (r.sales != null) x.heads++; m.set(r.work_date, x); });
    targets.filter((t) => ids.has(t.employee_id)).forEach((t) => { const x = m.get(t.work_date) || blank(t.work_date); x.target += +t.target; m.set(t.work_date, x); });
    const a = [...m.values()].sort((p, q2) => (p.d < q2.d ? -1 : 1)); let cs = 0, ct = 0;
    return a.map((x, i) => { const w = a.slice(Math.max(0, i - 6), i + 1).filter((y) => y.d <= lastDate); cs += x.d <= lastDate ? x.sales : 0; ct += x.target;
      return { ...x, label: x.d.slice(8) + "/" + x.d.slice(5, 7), ma7: x.d <= lastDate && w.length ? w.reduce((s, y) => s + y.sales, 0) / w.length : null,
        perHead: x.heads ? x.sales / x.heads : null, cum: x.d <= lastDate ? cs : null, cumTarget: ct || null }; });
  }, [RS, targets, ids, lastDate]);
  const wk = useMemo(() => weekdayFactor(rows.filter((r) => ids.has(r.employee_id) && r.work_date <= to)), [rows, ids, to]);
  const att = useMemo(() => attendanceGrid(RS, from, to, leaveCodes), [RS, from, to, leaveCodes]);

  // ----- สรุป -----
  const tTarget = shown.reduce((s, p) => s + (p.target || 0), 0), tSales = shown.reduce((s, p) => s + p.sales, 0);
  const topIssue = issues.find((x) => x.key !== "none");
  const teamRows = shownTeams.map((t) => {
    const ps = shown.filter((p) => p.team === t.code), avg = (k) => ps.reduce((s, p) => s + p[k], 0) / (ps.length || 1);
    const days = ps.reduce((s, p) => s + p.days, 0), sales = ps.reduce((s, p) => s + p.sales, 0), tg = ps.reduce((s, p) => s + (p.target || 0), 0);
    return { ...t, n: ps.length, sales, perDay: days ? sales / days : null, pctTarget: tg ? sales / tg : null, close: median(ps.map((p) => p.stats.close)), contact: median(ps.map((p) => p.stats.contact)),
      basket: median(ps.map((p) => p.stats.basket)), overall: avg("overall"), potential: avg("potential"), opp: ps.reduce((s, p) => s + (p.opp[p.main] || 0), 0) };
  });

  const exportXlsx = () => downloadXlsx(`TSM-แผนพัฒนา-${from}_${to}.xlsx`, [{ name: "แผนพัฒนารายคน", widths: [16, 6, 18, 12, 9, 10, 10, 10, 12, 10, 10, 8, 8, 22, 12, 70], aoa: [
    ["พนักงาน", "ทีม", "กลุ่ม", "ยอดขาย", "% เป้า", "โทรลีดครบ %", "ลูกค้ารับสาย %", "ปิดการขาย %", "มูลค่า/ออเดอร์", "ยอด/ชม.", "ความผันผวน %", "วันลา", "คะแนนรวม", "ควรพัฒนาก่อน", "ยอดที่เพิ่มได้", "สิ่งที่ควรทำ"],
    ...shown.map((p) => [p.name, p.team, p.group, Math.round(p.sales), p.pctTarget == null ? "" : +(p.pctTarget * 100).toFixed(1),
      ...["coverage", "contact", "close"].map((k) => (p.stats[k] == null ? "" : +(p.stats[k] * 100).toFixed(1))),
      p.stats.basket == null ? "" : Math.round(p.stats.basket), Math.round(p.perHour || 0), +((p.cv || 0) * 100).toFixed(1), p.stats.leave || 0, +p.overall.toFixed(1),
      p.issue.label, Math.round(p.opp[p.main] || 0), p.issue.actions.join(" / ")])] }]);
  const reset = () => { setTeam(""); setGrp(""); setIssue(""); setQ(""); };

  // ----- ตารางรายคน -----
  const st = (k, fmt) => ({ key: k, num: true, value: (p) => p.stats[k], render: (p) => <span title={`ค่ากลาง ${fmt(p.base[k])}`}>{fmt(p.stats[k])}</span>,
    cellStyle: (p) => ({ background: tint(p.stats[k] != null && p.base[k] ? p.stats[k] / p.base[k] : null) }) });
  const COLS = [
    { key: "name", label: "พนักงาน", value: (p) => p.name, render: (p) => <span className="deep-name"><i style={{ background: colorOf(p.team) }} aria-hidden="true" /><b>{p.name}</b> <span className="muted small">{p.team}</span></span> },
    { key: "group", label: "กลุ่ม", render: (p) => <span className="pill" style={{ background: GROUP_COLOR[p.group], color: "#fff" }}>{p.group}</span> },
    { key: "sales", label: "ยอดขาย", num: true, render: (p) => money(p.sales) },
    { key: "pctTarget", label: "% เป้า", num: true, title: "ยอดขาย ÷ เป้าถึงวันล่าสุดที่มีข้อมูล", render: (p) => pct(p.pctTarget, 0), cellStyle: (p) => ({ background: tint(p.pctTarget) }) },
    { ...st("coverage", (v) => pct(v, 0)), label: "โทรลีดครบ", title: "ลีดที่โทร ÷ ลีดที่ได้รับ" },
    { ...st("contact", (v) => pct(v, 0)), label: "ลูกค้ารับสาย", title: "สายที่ลูกค้ารับ ÷ ลีดที่โทร" },
    { ...st("close", (v) => pct(v)), label: "ปิดการขาย", title: "ออเดอร์ ÷ สายที่ลูกค้ารับ (Conversion)" },
    { ...st("basket", money), label: "มูลค่า/ออเดอร์", title: "ยอดขาย ÷ ออเดอร์ (Basket)" },
    { key: "perHour", label: "ยอด/ชม.", num: true, title: "ยอดขาย ÷ ชั่วโมงสนทนา", render: (p) => money(p.perHour) },
    { key: "cv", label: "ความผันผวน", num: true, title: "ยิ่งน้อยยิ่งสม่ำเสมอ", render: (p) => pct(p.cv, 0), cellStyle: (p) => ({ background: p.steadyFlag ? "#FCE7E4" : undefined }) },
    { key: "trend", label: "สัปดาห์ล่าสุด", num: true, title: "ยอดสัปดาห์ล่าสุด เทียบสัปดาห์ก่อน", value: (p) => p.latestVsPrior || null,
      render: (p) => (p.latestVsPrior ? <span style={{ color: p.latestVsPrior > 0 ? "#0B5A54" : "#9A2B22" }}>{p.latestVsPrior > 0 ? "▲" : "▼"} {Math.abs(p.latestVsPrior * 100).toFixed(0)}%</span> : "—") },
    { key: "leave", label: "วันลา", num: true, value: (p) => p.stats.leave, render: (p) => p.stats.leave || "—" },
    { key: "overall", label: "คะแนนรวม", num: true, render: (p) => p.overall.toFixed(1) },
    { key: "main", label: "ควรพัฒนาก่อน", value: (p) => p.issue.label, render: (p) => <b>{p.issue.label}</b> },
    { key: "opp", label: "ยอดที่เพิ่มได้", num: true, title: "ประมาณยอดที่เพิ่มได้ ถ้าเรื่องที่ควรพัฒนาทำได้เท่าค่ากลาง", value: (p) => p.opp[p.main] || 0, render: (p) => (p.opp[p.main] ? money(p.opp[p.main]) : "—") },
  ];
  const medOf = (k) => median(plans.map((p) => p[k]));

  return (
    <section className="deep-page">
      <PageHead title="วิเคราะห์เชิงลึก" sub={lastDate ? `${fmtDate(from)} – ${fmtDate(lastDate)} · ${shown.length}${filtered ? ` จาก ${plans.length}` : ""} คน · คะแนนแบบเดียวกับ Trainer Analysis` : "ยังไม่มีข้อมูลช่วงนี้ — นำเข้าจากชีต Runrat ที่เมนู นำเข้าข้อมูล"} />

      {/* 1) ตัวกรอง */}
      <div className="card deep-filters no-print">
        <div className="deep-frow">
          <Field label="ช่วงเวลา" plain><Seg value={period} onChange={setPeriod} options={[{ value: "month", label: "รายเดือน" }, { value: "7", label: "7 วันล่าสุด" }, { value: "30", label: "30 วันล่าสุด" }, { value: "custom", label: "กำหนดเอง" }]} /></Field>
          {period === "month" && <Field label="เดือน"><input type="month" value={ym} onChange={(e) => e.target.value && setYm(e.target.value)} /></Field>}
          {period === "custom" && <><Field label="ตั้งแต่"><input type="date" value={cFrom} max={cTo} onChange={(e) => e.target.value && setCFrom(e.target.value)} /></Field>
            <Field label="ถึง"><input type="date" value={cTo} min={cFrom} onChange={(e) => e.target.value && setCTo(e.target.value)} /></Field></>}
          <Field label="เทียบกับ" plain><Seg value={baseMode} onChange={setBaseMode} options={[{ value: "all", label: "ค่ากลางทุกคน" }, { value: "team", label: "ค่ากลางทีมเดียวกัน" }]} /></Field>
        </div>
        <div className="deep-frow">
          <Field label="ทีม"><select value={team} onChange={(e) => setTeam(e.target.value)}><option value="">ทุกทีม</option>{app.m.teams.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select></Field>
          <Field label="กลุ่ม"><select value={grp} onChange={(e) => setGrp(e.target.value)}><option value="">ทุกกลุ่ม</option>{[...new Set(plans.map((p) => p.group))].sort().map((g) => <option key={g}>{g}</option>)}</select></Field>
          <Field label="ควรพัฒนาเรื่อง"><select value={issue} onChange={(e) => setIssue(e.target.value)}><option value="">ทุกเรื่อง</option>{Object.entries(ISSUES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></Field>
          <Field label="ค้นหาพนักงาน"><input type="search" placeholder="ชื่อหรือรหัส" value={q} onChange={(e) => setQ(e.target.value)} /></Field>
          <div className="deep-factions">
            {filtered && <button type="button" className="btn-ghost" onClick={reset}><RotateCcw size={14} /> ล้างตัวกรอง</button>}
            <button type="button" className="btn-secondary" onClick={exportXlsx} disabled={!shown.length}><Download size={14} /> ส่งออก Excel</button>
          </div>
        </div>
      </div>

      <div style={{ opacity: loading ? 0.6 : 1 }}>
        {!shown.length && !loading && <div className="card muted">{plans.length ? "ไม่มีพนักงานที่ตรงกับตัวกรอง" : "ยังไม่มีข้อมูลในช่วงเวลานี้"}</div>}
        {shown.length > 0 && <>
          {/* 2) สรุป */}
          <div className="deep-hero">
            <p>{topIssue ? <>เรื่องที่ควรพัฒนามากที่สุดคือ <b>{topIssue.label}</b> ({topIssue.n} คน) ถ้าทำได้เท่าค่ากลาง ยอดจะเพิ่มประมาณ <b>{money(topIssue.opp)}</b> · </> : "ทุกคนทำได้เท่าหรือดีกว่าค่ากลางทุกขั้น · "}
              สัปดาห์ล่าสุดยอดขึ้น {shown.filter((p) => p.latestVsPrior > 0).length} คน ลง {shown.filter((p) => p.latestVsPrior < 0).length} คน</p>
            <div className="deep-hero-kpis">
              <div><b>{money(tSales)}</b><span>ยอดขาย</span></div>
              <div><b>{tTarget ? pct(tSales / tTarget, 0) : "—"}</b><span>ของเป้าถึงวันล่าสุด</span></div>
              <div><b>{pct(median(shown.map((p) => p.stats.close)))}</b><span>ปิดการขาย ค่ากลาง</span></div>
              <div><b>{money(median(shown.map((p) => p.perHour)))}</b><span>ยอด/ชม. ค่ากลาง</span></div>
              <div><b>{money(shown.reduce((s, p) => s + (p.opp[p.main] || 0), 0))}</b><span>ยอดที่เพิ่มได้รวม</span></div>
            </div>
          </div>

          {/* 3) ควรพัฒนาเรื่องไหนก่อน */}
          <Section title="ควรพัฒนาเรื่องไหนก่อน" sub="นับตามเรื่องที่เพิ่มยอดได้มากที่สุดของแต่ละคน · กดการ์ดเพื่อดูเฉพาะคนกลุ่มนั้น">
            <div className="deep-issues">{issues.map((x) => (
              <button key={x.key} type="button" className={"deep-issue" + (issue === x.key ? " on" : "") + (x.key === "none" ? " good" : "")} onClick={() => setIssue(issue === x.key ? "" : x.key)} aria-pressed={issue === x.key}>
                <span className="deep-issue-h">{x.label}<b>{x.n} คน</b></span>
                {x.opp > 0 && <span className="deep-issue-v">เพิ่มได้ ~{money(x.opp)}</span>}
                <span className="deep-issue-n">{x.people.slice(0, 6).map((p) => p.name).join(", ")}{x.people.length > 6 ? ` +${x.people.length - 6}` : ""}</span>
              </button>))}</div>
          </Section>

          {/* 4) ตารางรายคน */}
          <Section title="รายคน" sub={`กดหัวคอลัมน์เพื่อเรียง · กดแถวเพื่อเปิดแผนพัฒนา · พื้นแดง = ต่ำกว่า${baseMode === "team" ? "ค่ากลางทีม" : "ค่ากลาง"}เกิน 10% · พื้นเขียว = สูงกว่าเกิน 10%`}>
            <div className="card no-pad"><SortTable columns={COLS} rows={shown} rowKey={(p) => p.employee_id} initialSort={{ key: "opp", dir: -1 }} onRowClick={(p) => pick(p.employee_id)} selectedKey={cur?.employee_id} minWidth={1500} caption="ตารางวิเคราะห์รายคน" /></div>
          </Section>

          {/* 5) แผนพัฒนารายคน: ป๊อปอัป */}
          {cur && <Modal wide="xl" title={`แผนพัฒนา: ${cur.name}`} onClose={() => setSel("")}>
            <div className="deep-pop-bar">
              <span className="muted small">ทีม {cur.team} · <span className="pill" style={{ background: GROUP_COLOR[cur.group], color: "#fff" }}>{cur.group}</span> · {cur.days} วันทำงาน · เทียบ{baseMode === "team" ? "ค่ากลางทีมเดียวกัน" : "ค่ากลางทุกคน"}</span>
              <div className="deep-pop-nav">
                <button type="button" className="btn-ghost" onClick={() => step(-1)} aria-label="คนก่อนหน้า"><ChevronLeft size={16} /></button>
                <select aria-label="เลือกพนักงาน" value={cur.employee_id} onChange={(e) => setSel(e.target.value)}>{order.map((p, i) => <option key={p.employee_id} value={p.employee_id}>{i + 1}. {p.name} · ทีม {p.team}</option>)}</select>
                <span className="muted small">{at + 1}/{order.length}</span>
                <button type="button" className="btn-ghost" onClick={() => step(1)} aria-label="คนถัดไป"><ChevronRight size={16} /></button>
              </div>
            </div>
            <div className="grid-2">
              <div className="card">
                <h4>ขั้นการขาย เทียบค่ากลาง</h4>
                <div className="deep-stages">{cur.stages.map((s) => {
                  const r = s.ratio, w = r == null ? 0 : Math.min(50, Math.abs(r - 1) * 100), f = s.pct ? (v) => pct(v, 1) : money; // ต่าง 50% ขึ้นไป = เต็มครึ่งแถบ
                  return <div key={s.key} className={"deep-stage" + (cur.main === s.key ? " main" : "")} title={s.hint}>
                    <span>{s.label}</span>
                    <div className="deep-div" aria-hidden="true"><i className={r != null && r < 1 ? "neg" : "pos"} style={{ width: `${w}%` }} /></div>
                    <em>{f(s.value)} <small>ค่ากลาง {f(s.base)}</small></em>
                    <b>{s.opp > 0 ? `+${money(s.opp)}` : ""}</b>
                  </div>; })}</div>
                <p className="muted small">แถบซ้ายของเส้นกลาง = ต่ำกว่าค่ากลาง · แถบขวา = สูงกว่า (สุดแถบ = ต่าง 50%) · ตัวเลขขวาสุด = ยอดที่เพิ่มได้ถ้าขั้นนั้นเท่าค่ากลาง</p>
                <div className="deep-plan">
                  <div className="deep-plan-h"><Target size={16} aria-hidden="true" /> ควรพัฒนาก่อน: <b>{cur.issue.label}</b>{cur.opp[cur.main] > 0 && <span className="pill" style={{ background: "#E9F5F2", color: "#0B5A54" }}>เพิ่มได้ ~{money(cur.opp[cur.main])}</span>}</div>
                  <p className="small">{cur.issue.why}</p>
                  <ul>{cur.issue.actions.map((a) => <li key={a}>{a}</li>)}</ul>
                  {cur.second && <p className="small"><Lightbulb size={14} aria-hidden="true" /> เรื่องถัดไป: <b>{ISSUES[cur.second].label}</b>{cur.opp[cur.second] > 0 ? ` (เพิ่มได้ ~${money(cur.opp[cur.second])})` : ""}</p>}
                  {cur.strengths.length > 0 && <p className="small"><ThumbsUp size={14} aria-hidden="true" /> จุดแข็ง: {cur.strengths.join(", ")}</p>}
                  {cur.stats.leave > 0 && <p className="small muted">วันลาในช่วงนี้ {cur.stats.leave} วัน (ค่ากลาง {cur.base.leave ?? 0})</p>}
                </div>
              </div>
              <div className="card">
                <h4>ยอดรายวัน{cur.target ? ` · ${pct(cur.pctTarget, 0)} ของเป้า` : ""}</h4>
                <PersonDaily rows={R.filter((r) => r.employee_id === cur.employee_id)} targets={targets.filter((t) => t.employee_id === cur.employee_id)} />
                <h4 style={{ marginTop: 14 }}>คะแนน 4 ด้าน เทียบค่ากลาง (ขีดดำ)</h4>
                <div className="deep-hbars">{[["ผลลัพธ์ 30%", "result"], ["Conversion 25%", "convScore"], ["ประสิทธิภาพ 25%", "efficiency"], ["สม่ำเสมอ 20%", "consistency"]].map(([l, k]) => (
                  <div key={k} className="deep-hbar"><span>{l}</span><div><i style={{ width: `${cur[k]}%`, background: "#0F766E" }} /><u style={{ left: `${medOf(k)}%` }} /></div><b>{cur[k].toFixed(1)}</b></div>))}</div>
                <h4 style={{ marginTop: 14 }}>ยอดรายสัปดาห์</h4>
                <div className="deep-hbars">{cur.weeks.map((v, i) => ({ v, i })).filter((x) => x.v > 0).map((x) => (
                  <div key={x.i} className="deep-hbar"><span>สัปดาห์ {x.i + 1}</span><div><i style={{ width: `${(x.v / Math.max(...cur.weeks)) * 100}%`, background: "#3E7CB1" }} /></div><b>{money(x.v)}</b></div>))}</div>
              </div>
            </div>
          </Modal>}

          {/* 5.5) วิเคราะห์ยอดขายแบบนักวิเคราะห์ข้อมูล */}
          <Section title="วิเคราะห์ยอดขายเชิงสถิติ" sub="แนวโน้ม ความถี่ ความผันผวน วันลา/วันหยุด กรวยการขาย ตีกลับ ค่าคอมคาดการณ์ พร้อมข้อดี ข้อเสีย ความเสี่ยงและคำแนะนำ · ใช้ช่วงเวลาและทีมจากตัวกรองด้านบน">
            <SalesAnalytics supabase={app.supabase} from={from} to={to} team={team || null} />
          </Section>

          {/* 6) ภาพรวมทีม */}
          <Section title="ภาพรวมทีม" sub="ทุกกราฟแสดงเฉพาะคนที่ผ่านตัวกรอง · กดจุดหรือชื่อเพื่อดูแผนพัฒนาของคนนั้น">
            <div className="grid-2">
              <Card title="ลูกค้ารับสาย × ปิดการขาย" note="ขวาบน = ติดต่อได้และปิดได้ · ซ้ายบน = ปิดเก่งแต่ติดต่อได้น้อย · ขวาล่าง = คุยได้แต่ปิดไม่ได้ · เส้นประ = ค่ากลาง">
                <TeamLegend teams={shownTeams} />
                <ResponsiveContainer width="100%" height={300}><ScatterChart margin={{ top: 10, right: 16, bottom: 18, left: 4 }}>
                  <CartesianGrid stroke="#EEF0F3" />
                  <XAxis type="number" dataKey="x" name="ลูกค้ารับสาย" tickFormatter={(v) => `${Math.round(v * 100)}%`} tick={{ fontSize: 11 }} domain={["auto", "auto"]} label={{ value: "ลูกค้ารับสาย", position: "insideBottomRight", offset: -8, fontSize: 11 }} />
                  <YAxis type="number" dataKey="y" name="ปิดการขาย" tickFormatter={(v) => `${Math.round(v * 100)}%`} tick={{ fontSize: 11 }} domain={["auto", "auto"]} />
                  <ZAxis range={[80, 80]} />
                  <ReferenceLine x={median(shown.map((p) => p.stats.contact))} stroke="#98A2B3" strokeDasharray="4 3" /><ReferenceLine y={median(shown.map((p) => p.stats.close))} stroke="#98A2B3" strokeDasharray="4 3" />
                  <Tooltip cursor={false} content={({ payload }) => payload?.[0] ? <div className="chart-tip"><b>{payload[0].payload.name}</b><div>ลูกค้ารับสาย {pct(payload[0].payload.x)}</div><div>ปิดการขาย {pct(payload[0].payload.y)}</div></div> : null} />
                  {shownTeams.map((t) => <Scatter key={t.code} name={t.name} fill={t.color} shape={t.shape} stroke="#fff" strokeWidth={2} isAnimationActive={false} cursor="pointer" onClick={(d) => pick(d.id ?? d.payload?.id)}
                    data={shown.filter((p) => p.team === t.code && p.stats.contact != null && p.stats.close != null).map((p) => ({ id: p.employee_id, name: p.name, x: p.stats.contact, y: p.stats.close }))} />)}
                </ScatterChart></ResponsiveContainer>
              </Card>
              <Card title="ตาราง 9 ช่อง: ผลงาน × ศักยภาพ" note="แถวบน = ผลงานสูง · คอลัมน์ขวา = ศักยภาพสูง · กดชื่อเพื่อดูแผนพัฒนา">
                <div className="nine-box"><div className="nb-ylab">ผลงาน →</div>{BANDS.map((pf) => BANDS.slice().reverse().map((pt) => {
                  const g = GROUP[pf + "|" + pt], ppl = shown.filter((p) => p.perfBand === pf && p.potBand === pt);
                  return <div key={pf + pt} className="nb-cell" style={{ "--c": GROUP_COLOR[g] }}><div className="nb-h">{g} <b>{ppl.length}</b></div>
                    <div className="nb-names">{ppl.map((p, i) => <span key={p.employee_id}>{i ? ", " : ""}<button type="button" className="link-btn" onClick={() => pick(p.employee_id)}>{p.name}</button></span>)}</div></div>;
                }))}<div className="nb-xlab">ศักยภาพ →</div></div>
              </Card>
              <Card title="ยอดขายรายวัน และค่าเฉลี่ย 7 วัน">
                <ResponsiveContainer width="100%" height={260}><ComposedChart data={daily.filter((d) => d.d <= lastDate)}>{GRID}<XAxis dataKey="label" tick={{ fontSize: 11 }} /><YAxis tickFormatter={kfmt} tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v, n) => [money(v), n]} /><Legend formatter={legendText} />
                  <Bar isAnimationActive={false} dataKey="sales" name="ยอดขาย" fill="#3E7CB1" radius={[4, 4, 0, 0]} /><Line isAnimationActive={false} dataKey="ma7" name="เฉลี่ย 7 วัน" stroke="#0E2A2C" strokeWidth={2} dot={false} /></ComposedChart></ResponsiveContainer>
              </Card>
              <Card title={tTarget ? "ยอดสะสม เทียบเป้าสะสม" : "ยอดสะสม"} note={tTarget ? `เป้าช่วงนี้ ${money(daily.at(-1)?.cumTarget)} · เป้าวัน = เป้าเดือน ÷ จำนวนวันในเดือน` : "ยังไม่ได้ตั้งเป้าของคนกลุ่มนี้"}>
                <ResponsiveContainer width="100%" height={260}><LineChart data={daily}>{GRID}<XAxis dataKey="label" tick={{ fontSize: 11 }} /><YAxis tickFormatter={kfmt} tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v, n) => [money(v), n]} /><Legend formatter={legendText} />
                  <Line isAnimationActive={false} dataKey="cum" name="ยอดสะสม" stroke="#0F766E" strokeWidth={2} dot={false} />
                  {tTarget > 0 && <Line isAnimationActive={false} dataKey="cumTarget" name="เป้าสะสม" stroke="#B8791F" strokeDasharray="5 4" strokeWidth={2} dot={false} />}</LineChart></ResponsiveContainer>
              </Card>
              <Card wide title="เทียบทีม" note="ลูกค้ารับสาย / ปิดการขาย / มูลค่าต่อออเดอร์ = ค่ากลางของทีม · คะแนน = เฉลี่ย · กดหัวคอลัมน์เพื่อเรียง">
                <SortTable rowKey={(t) => t.code} rows={teamRows} initialSort={{ key: "sales", dir: -1 }} columns={[
                  { key: "name", label: "ทีม", render: (t) => <span className="deep-name"><i style={{ background: t.color }} aria-hidden="true" /><b>{t.name}</b></span> },
                  { key: "n", label: "คน", num: true }, { key: "sales", label: "ยอดขาย", num: true, render: (t) => money(t.sales) },
                  { key: "pctTarget", label: "% เป้า", num: true, render: (t) => pct(t.pctTarget, 0) }, { key: "perDay", label: "ยอด/คน/วัน", num: true, render: (t) => money(t.perDay) },
                  { key: "contact", label: "ลูกค้ารับสาย", num: true, render: (t) => pct(t.contact, 0) }, { key: "close", label: "ปิดการขาย", num: true, render: (t) => pct(t.close) },
                  { key: "basket", label: "มูลค่า/ออเดอร์", num: true, render: (t) => money(t.basket) },
                  { key: "overall", label: "คะแนนรวม", num: true, render: (t) => t.overall.toFixed(1), cellStyle: (t) => ({ background: t.overall >= 60 ? "#E9F5F2" : t.overall < 45 ? "#FCE7E4" : undefined }) },
                  { key: "potential", label: "ศักยภาพ", num: true, render: (t) => t.potential.toFixed(1) }, { key: "opp", label: "ยอดที่เพิ่มได้", num: true, render: (t) => money(t.opp) }]} />
              </Card>
              <Card title="ยอดเฉลี่ยต่อคนตามวันในสัปดาห์" note={`จาก ${wk.weeks} สัปดาห์ล่าสุด · 100 = ค่าเฉลี่ย · ใช้วางวันหยุดให้วันขายดีมีคนพอ`}>
                <ResponsiveContainer width="100%" height={220}><BarChart data={wk.rows}>{GRID}<XAxis dataKey="d" tick={{ fontSize: 12 }} /><YAxis tick={{ fontSize: 11 }} />
                  <ReferenceLine y={100} stroke="#98A2B3" strokeDasharray="4 3" /><Tooltip formatter={(v, n, p) => [`${v.toFixed(0)} · ${money(p.payload.avg)} ต่อคน · มาทำงานเฉลี่ย ${p.payload.heads.toFixed(1)} คน`, "ดัชนี"]} />
                  <Bar isAnimationActive={false} dataKey="idx" fill="#3E7CB1" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer>
              </Card>
              <Card title="คนมาทำงาน และยอดต่อคน รายวัน" note="สองกราฟใช้แกนเวลาเดียวกัน: วันที่คนน้อย ยอดต่อคนสูงขึ้นหรือไม่">
                <ResponsiveContainer width="100%" height={100}><BarChart data={daily.filter((d) => d.d <= lastDate)} syncId="staff">{GRID}<XAxis dataKey="label" hide /><YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={40} />
                  <Tooltip formatter={(v) => [`${v} คน`, "มาทำงาน"]} /><Bar isAnimationActive={false} dataKey="heads" fill="#0E8A6A" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer>
                <ResponsiveContainer width="100%" height={130}><LineChart data={daily.filter((d) => d.d <= lastDate)} syncId="staff">{GRID}<XAxis dataKey="label" tick={{ fontSize: 11 }} /><YAxis tickFormatter={kfmt} tick={{ fontSize: 11 }} width={40} />
                  <Tooltip formatter={(v) => [money(v), "ยอดต่อคน"]} /><Line isAnimationActive={false} dataKey="perHead" stroke="#3E7CB1" strokeWidth={2} dot={{ r: 2 }} /></LineChart></ResponsiveContainer>
              </Card>
            </div>
          </Section>

          {/* 7) การมาทำงาน (พับไว้) */}
          <details className="deep-sec deep-more">
            <summary><h3>การมาทำงาน</h3><span className="muted small">ปฏิทินรายคน × รายวัน และวันลาแยกประเภท · กดเพื่อเปิด</span></summary>
            <div className="grid-2">
              <Card wide title="ปฏิทินมาทำงาน" note="ข้อมูลจากรหัสในชีต Runrat · ช่องว่าง = ไม่มีแถวข้อมูลวันนั้น · กดชื่อเพื่อดูแผนพัฒนา">
                <div className="deep-cal" style={{ gridTemplateColumns: `90px repeat(${att.days.length}, minmax(16px, 1fr))` }}>
                  <span />{att.days.map((d) => <span key={d} className="deep-cal-h">{+d.slice(8)}</span>)}
                  {att.people.map((p) => <div key={p.id} style={{ display: "contents" }}><button type="button" className="deep-cal-n link-btn" onClick={() => pick(p.id)}>{empBy.get(p.id)?.nickname || "?"}</button>
                    {p.cells.map((c, i) => <i key={i} title={`${empBy.get(p.id)?.nickname} ${fmtDate(att.days[i])} · ${c.label}`} style={{ background: c.color }}>{c.code}</i>)}</div>)}
                </div>
                <div className="deep-legend">{att.legend.map((l) => <span key={l.code}><i style={{ background: l.color }} />{l.label}</span>)}</div>
              </Card>
              <Card title="วันลาแยกประเภท">
                <SortTable rowKey={(x) => x.code} rows={att.byCode} initialSort={{ key: "days", dir: -1 }} columns={[{ key: "label", label: "ประเภท" }, { key: "days", label: "วันรวม", num: true }, { key: "people", label: "คน", num: true }]} />
              </Card>
              <Card title="วันลามากที่สุด (ไม่นับวันหยุดประจำ)">
                <SortTable rowKey={(x) => x.id} rows={att.topLeave.map((x) => ({ ...x, name: empBy.get(x.id)?.nickname || "?", team: empBy.get(x.id)?.team }))} initialSort={{ key: "n", dir: -1 }} onRowClick={(x) => pick(x.id)}
                  columns={[{ key: "name", label: "พนักงาน" }, { key: "team", label: "ทีม" }, { key: "n", label: "วันลา", num: true }]} />
              </Card>
            </div>
          </details>
        </>}
      </div>
    </section>
  );
}

function PersonDaily({ rows, targets }) {
  const data = [...rows].sort((a, b) => (a.work_date < b.work_date ? -1 : 1))
    .map((r) => ({ label: r.work_date.slice(8) + "/" + r.work_date.slice(5, 7), sales: r.sales == null ? null : +r.sales, off: r.sales == null ? r.status_code || "OFF" : "" }));
  const perTarget = targets[0]?.target ? +targets[0].target : null;
  return (
    <ResponsiveContainer width="100%" height={220}><BarChart data={data}>{GRID}<XAxis dataKey="label" tick={{ fontSize: 11 }} /><YAxis tickFormatter={kfmt} tick={{ fontSize: 11 }} />
      <Tooltip formatter={(v, n, p) => [p.payload.off || money(v), "ยอด"]} />
      {perTarget > 0 && <ReferenceLine y={perTarget} stroke="#0E2A2C" strokeDasharray="5 4" label={{ value: `เป้าวัน ${money(perTarget)}`, position: "insideBottomLeft", fontSize: 11, fill: "#344054" }} />}
      <Bar isAnimationActive={false} dataKey="sales" radius={[4, 4, 0, 0]}>{data.map((d, i) => <Cell key={i} fill={perTarget && d.sales >= perTarget ? "#0E8A6A" : "#3E7CB1"} />)}</Bar></BarChart></ResponsiveContainer>
  );
}
