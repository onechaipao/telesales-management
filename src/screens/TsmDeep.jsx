// TSM: วิเคราะห์เชิงลึก — มองทีมรอบด้าน 8 มุม (ใช้บริหารทีม ไม่ใช่ใบประเมิน)
// ข้อมูล: tls_daily (Runrat) ของเดือนที่เลือก + เดือนก่อน, เป้าจาก tsm_daily_targets · คะแนนจาก scores.js (สูตรเดียวกับ Trainer Analysis)
import { useState, useEffect, useMemo } from "react";
import { ResponsiveContainer, ComposedChart, BarChart, ScatterChart, Scatter, Line, Bar, XAxis, YAxis, ZAxis, Tooltip, CartesianGrid, ReferenceLine, Cell, Legend, LineChart } from "recharts";
import { PageHead } from "../ui";
import { thb, fmtDate, todayIso } from "../lib/helpers";
import { fetchAll } from "../lib/db";
import { monthScores, GROUP } from "../lib/scores";
import { teamMedian, weekdayFactor, attendanceGrid, funnelOf, LEAVE_COLOR } from "../lib/deep";

const money = (v) => `฿${thb(v || 0)}`;
const pct = (v, d = 1) => `${((v || 0) * 100).toFixed(d)}%`;
const kfmt = (v) => (Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}k` : `${Math.round(v)}`);
const monthEnd = (m) => { const [y, mm] = m.split("-").map(Number); return new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10); };
const shiftM = (m, n) => { const [y, mm] = m.split("-").map(Number); return new Date(Date.UTC(y, mm - 1 + n, 1)).toISOString().slice(0, 7); };
// สีทีม: ผ่านการตรวจตาบอดสีแล้ว (ฟ้า / ทองเข้ม / เขียว) + รูปจุดต่างกัน เพื่อไม่บอกด้วยสีอย่างเดียว
export const TEAM_COLORS = ["#3E7CB1", "#B8791F", "#0E8A6A", "#6A4CE2"];
const SHAPES = ["circle", "square", "diamond", "triangle"];
const GRID = <CartesianGrid stroke="#EEF0F3" vertical={false} />;
// ข้อความในคำอธิบายกราฟใช้สีตัวอักษรปกติ ไม่ใช่สีของเส้น/แท่ง
const legendText = (v) => <span style={{ color: "#344054", fontSize: 12 }}>{v}</span>;
const TABS = [["overview", "ภาพรวม"], ["sales", "ยอดขายและเป้า"], ["calls", "กิจกรรมการโทร"], ["quality", "คุณภาพ"], ["attend", "การมาทำงาน"], ["staffing", "กำลังคน"], ["person", "รายคน"], ["teams", "เทียบทีม"]];
const BANDS = ["สูง", "กลาง", "ต่ำ"];
const GROUP_COLOR = { Star: "#0F766E", "High Performer": "#2F6F5E", "High Potential": "#3E5C9A", "Core Performer": "#667085", "Trusted Professional": "#5FA8A0", "Inconsistent Player": "#B2730D", Enigma: "#8B5E83", "Developing Talent": "#C98A3A", Underperformer: "#C1443B" };
const GAPS = ["ผลลัพธ์", "Conversion", "ประสิทธิภาพ", "ความสม่ำเสมอ"];

function Card({ title, note, children, wide }) {
  return <div className="card" style={wide ? { gridColumn: "1 / -1" } : undefined}><h4>{title}</h4>{children}{note && <p className="muted small" style={{ marginTop: 6 }}>{note}</p>}</div>;
}
function HBars({ items, max, fmt, color }) {
  return <div className="deep-hbars">{items.map((x) => (
    <div key={x.key || x.name} className="deep-hbar" title={`${x.name} · ${fmt(x.v)}`}>
      <span>{x.name}</span><div><i style={{ width: `${Math.max(0, Math.min(100, (x.v / (max || 1)) * 100))}%`, background: x.color || color }} /></div><b>{fmt(x.v)}</b>
    </div>))}</div>;
}
function TeamLegend({ teams }) {
  return <div className="deep-legend">{teams.map((t) => <span key={t.code}><i className={"sh-" + t.shape} style={{ background: t.color }} />{t.name}</span>)}<span>เส้นประ = ค่ากลางทีม</span></div>;
}
function Quad({ data, teams, x, y, xl, yl, fx, fy, note }) {
  const mx = teamMedian(data.map((d) => d[x])), my = teamMedian(data.map((d) => d[y]));
  return <>
    <TeamLegend teams={teams} />
    <ResponsiveContainer width="100%" height={300}><ScatterChart margin={{ top: 10, right: 16, bottom: 18, left: 4 }}>
      <CartesianGrid stroke="#EEF0F3" />
      <XAxis type="number" dataKey={x} name={xl} tickFormatter={fx} tick={{ fontSize: 11 }} domain={["auto", "auto"]} label={{ value: xl, position: "insideBottomRight", offset: -8, fontSize: 11 }} />
      <YAxis type="number" dataKey={y} name={yl} tickFormatter={fy} tick={{ fontSize: 11 }} domain={["auto", "auto"]} label={{ value: yl, angle: -90, position: "insideLeft", fontSize: 11 }} />
      <ZAxis range={[70, 70]} />
      <ReferenceLine x={mx} stroke="#98A2B3" strokeDasharray="4 3" /><ReferenceLine y={my} stroke="#98A2B3" strokeDasharray="4 3" />
      <Tooltip cursor={false} content={({ payload }) => payload?.[0] ? <div className="chart-tip"><b>{payload[0].payload.name}</b><div>{xl} {fx(payload[0].payload[x])}</div><div>{yl} {fy(payload[0].payload[y])}</div></div> : null} />
      {teams.map((t) => <Scatter key={t.code} name={t.name} data={data.filter((d) => d.team === t.code)} fill={t.color} shape={t.shape} stroke="#fff" strokeWidth={2} isAnimationActive={false} />)}
    </ScatterChart></ResponsiveContainer>
    {note && <p className="muted small">{note}</p>}
  </>;
}

export default function TsmDeep({ app }) {
  const [ym, setYm] = useState(todayIso().slice(0, 7));
  const [team, setTeam] = useState("");
  const [tab, setTab] = useState("overview");
  const [who, setWho] = useState("");
  const [rows, setRows] = useState([]);
  const [prev, setPrev] = useState([]);
  const [targets, setTargets] = useState([]);
  const [loading, setLoading] = useState(false);
  const from = ym + "-01", to = monthEnd(ym), pFrom = shiftM(ym, -2) + "-01";

  useEffect(() => {
    let live = true; setLoading(true);
    const cols = "work_date,employee_id,emp_code,team,sales,orders,answered,leads_assigned,leads_called,contactable,talk_hours,status_code";
    Promise.all([
      fetchAll(() => app.supabase.from("tls_daily").select(cols).gte("work_date", pFrom).lte("work_date", to).order("id")),
      app.supabase.rpc("tsm_daily_targets", { p_from: from, p_to: to }),
    ]).then(([a, b]) => {
      if (!live) return;
      if (a.error) app.fail("โหลดข้อมูลไม่สำเร็จ", a.error);
      const all = (a.data || []).filter((r) => r.employee_id);
      setRows(all.filter((r) => r.work_date >= from)); setPrev(all.filter((r) => r.work_date < from)); setTargets(b.data || []); setLoading(false);
    });
    return () => { live = false; };
  }, [ym]);

  const empBy = useMemo(() => new Map(app.m.employees.map((e) => [e.id, e])), [app.m.employees]);
  const teams = useMemo(() => app.m.teams.map((t, i) => ({ code: t.code, name: t.name, color: TEAM_COLORS[i % TEAM_COLORS.length], shape: SHAPES[i % SHAPES.length] })), [app.m.teams]);
  const teamOf = (id, r) => empBy.get(id)?.team || r?.team;
  const name = (id) => empBy.get(id)?.nickname || empBy.get(id)?.emp_code || "?";
  const colorOf = (code) => teams.find((t) => t.code === code)?.color || "#667085";
  // คะแนนคิดจากทุกคนในเดือน (เหมือนชีต) แล้วกรองทีมตอนแสดงผล
  const scores = useMemo(() => monthScores(rows, from).map((p) => ({ ...p, team: teamOf(p.employee_id), name: name(p.employee_id) })), [rows, from, empBy]);
  const inTeam = (id) => !team || teamOf(id) === team;
  const view = scores.filter((p) => inTeam(p.employee_id) && p.days > 0);
  const R = rows.filter((r) => inTeam(r.employee_id));
  const shownTeams = teams.filter((t) => !team || t.code === team);
  const lastDate = rows.reduce((m, r) => (r.work_date > m ? r.work_date : m), "");
  const med = (k) => teamMedian(view.map((p) => p[k]));

  // ----- ข้อมูลรายวัน -----
  const daily = useMemo(() => {
    const m = new Map();
    R.forEach((r) => { const x = m.get(r.work_date) || { d: r.work_date, sales: 0, orders: 0, answered: 0, heads: 0 }; x.sales += +r.sales || 0; x.orders += +r.orders || 0; x.answered += +r.answered || 0; if (r.sales != null) x.heads++; m.set(r.work_date, x); });
    targets.filter((t) => inTeam(t.employee_id)).forEach((t) => { const x = m.get(t.work_date) || { d: t.work_date, sales: 0, orders: 0, answered: 0, heads: 0 }; x.target = (x.target || 0) + +t.target; m.set(t.work_date, x); });
    const a = [...m.values()].sort((p, q) => (p.d < q.d ? -1 : 1));
    let cs = 0, ct = 0;
    return a.map((x, i) => {
      const w = a.slice(Math.max(0, i - 6), i + 1).filter((y) => y.d <= lastDate);
      cs += x.d <= lastDate ? x.sales : 0; ct += x.target || 0;
      return { ...x, label: +x.d.slice(8), ma7: x.d <= lastDate && w.length ? w.reduce((s, y) => s + y.sales, 0) / w.length : null,
        conv: x.answered ? x.orders / x.answered : null, perHead: x.heads ? x.sales / x.heads : null, cum: x.d <= lastDate ? cs : null, cumTarget: ct || null };
    });
  }, [rows, targets, team, lastDate]);

  // ----- ภาพรวม -----
  const up = view.filter((p) => p.latestVsPrior > 0).length, down = view.filter((p) => p.latestVsPrior < 0).length;
  const hist = Array.from({ length: 10 }, (_, i) => ({ b: `${i * 10}`, n: view.filter((p) => Math.min(9, Math.floor(p.overall / 10)) === i).length }));
  const gapRows = GAPS.map((g) => ({ g, ...Object.fromEntries(shownTeams.map((t) => [t.code, view.filter((p) => p.gap === g && p.team === t.code).length])), all: view.filter((p) => p.gap === g).length }));
  const topGap = [...gapRows].sort((a, b) => b.all - a.all)[0];
  const prio = [...view].sort((a, b) => b.priority - a.priority).slice(0, 8);

  // ----- ยอดขาย -----
  const rank = [...view].sort((a, b) => b.sales - a.sales).map((p) => ({ key: p.employee_id, name: p.name, v: p.sales, color: colorOf(p.team) }));
  const change = [...view].filter((p) => p.latestVsPrior).sort((a, b) => Math.abs(b.latestVsPrior) - Math.abs(a.latestVsPrior)).slice(0, 12).sort((a, b) => b.latestVsPrior - a.latestVsPrior)
    .map((p) => ({ name: p.name, v: p.latestVsPrior * 100 }));
  const tgSum = daily.reduce((s, x) => s + (x.target || 0), 0);

  // ----- การโทร -----
  const fun = funnelOf(R);
  const ctRank = [...view].sort((a, b) => b.contact - a.contact).slice(0, 10).map((p) => ({ key: p.employee_id, name: p.name, v: p.contact * 100, color: colorOf(p.team) }));

  // ----- การมาทำงาน / กำลังคน -----
  const leaveCodes = useMemo(() => new Map(app.m.leaves.map((l) => [l.code, l])), [app.m.leaves]);
  const att = useMemo(() => attendanceGrid(R, from, to, leaveCodes), [rows, team, leaveCodes]);
  const wk = useMemo(() => weekdayFactor([...prev, ...rows].filter((r) => inTeam(r.employee_id))), [rows, prev, team]);

  // ----- รายคน -----
  const cur = view.find((p) => p.employee_id === who) || view[0];
  const strips = cur ? [["ยอดขาย", "sales", money, 1], ["ออเดอร์", "orders", thb, 1], ["Conversion", "conversion", (v) => pct(v), 1], ["Contact Rate", "contact", (v) => pct(v), 1],
    ["ยอด/ชม.สนทนา", "perHour", money, 1], ["ยอด/ลีด", "perLead", money, 1], ["Basket", "basket", money, 1], ["ความผันผวน", "cv", (v) => pct(v), -1]].map(([l, k, f, dir]) => {
    const vals = view.map((p) => p[k] * dir), lo = Math.min(...vals), hi = Math.max(...vals), pos = (v) => ((v - lo) / (hi - lo || 1)) * 96 + 2;
    return { l, v: f(cur[k]), me: pos(cur[k] * dir), ticks: vals.map(pos) };
  }) : [];
  const curDaily = cur ? rows.filter((r) => r.employee_id === cur.employee_id).sort((a, b) => (a.work_date < b.work_date ? -1 : 1))
    .map((r) => ({ label: +r.work_date.slice(8), sales: r.sales == null ? null : +r.sales, off: r.sales == null ? r.status_code || "OFF" : "" })) : [];
  const perTarget = cur ? targets.find((t) => t.employee_id === cur.employee_id)?.target : null;

  // ----- เทียบทีม -----
  const teamProfile = shownTeams.map((t) => {
    const ps = view.filter((p) => p.team === t.code), avg = (k) => (ps.length ? ps.reduce((s, p) => s + p[k], 0) / ps.length : 0);
    return { ...t, n: ps.length, cells: [avg("result"), avg("convScore"), avg("efficiency"), avg("consistency"), avg("overall"), avg("potential")], sales: ps.map((p) => ({ name: p.name, s: p.sales })), med: teamMedian(ps.map((p) => p.sales)) };
  });
  const maxSales = Math.max(1, ...view.map((p) => p.sales));
  const weekNames = ["W1", "W2", "W3", "W4", "W5"];
  const weekly = weekNames.map((w, i) => { const o = { w }; shownTeams.forEach((t) => { const ps = view.filter((p) => p.team === t.code); o[t.code] = ps.reduce((s, p) => s + p.weeks[i], 0); }); return o; })
    .filter((o) => shownTeams.some((t) => o[t.code] > 0));

  return (
    <section>
      <PageHead title="วิเคราะห์เชิงลึก" sub={lastDate ? `มองทีมรอบด้าน 8 มุม · ${view.length} คน · ข้อมูลถึง ${fmtDate(lastDate)} · คะแนนแบบเดียวกับ Trainer Analysis` : "ยังไม่มีข้อมูลเดือนนี้ — นำเข้าจากชีต Runrat ที่เมนู นำเข้าข้อมูล"} />
      <div className="filter-bar card">
        <input type="month" aria-label="เดือน" value={ym} onChange={(e) => e.target.value && setYm(e.target.value)} />
        <select aria-label="ทีม" value={team} onChange={(e) => setTeam(e.target.value)}><option value="">ทุกทีม</option>{app.m.teams.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select>
        <button className="btn-secondary no-print" onClick={() => window.print()}>ส่งออกรายงาน (PDF)</button>
      </div>
      <nav className="org-tabs deep-tabs" aria-label="มุมมอง">{TABS.map(([k, l]) => <button key={k} className={"org-tab" + (tab === k ? " active" : "")} aria-current={tab === k ? "page" : undefined} onClick={() => setTab(k)}>{l}</button>)}</nav>
      <div style={{ opacity: loading ? 0.6 : 1 }}>
        {!view.length && !loading && <div className="card muted">ยังไม่มีข้อมูลในเดือนและทีมที่เลือก</div>}

        {view.length > 0 && tab === "overview" && <>
          <div className="deep-hero">
            <p>{topGap?.all ? <>ด้านที่ทีมควรพัฒนามากที่สุดคือ <b>{topGap.g}</b> ({topGap.all} จาก {view.length} คน) · </> : null}สัปดาห์ล่าสุดยอดขึ้น {up} คน ลง {down} คน เทียบสัปดาห์ก่อน</p>
            <div className="deep-hero-kpis">
              <div><b>{money(view.reduce((s, p) => s + p.sales, 0))}</b><span>ยอดขาย</span></div>
              <div><b>{pct(med("conversion"))}</b><span>Conversion ค่ากลาง</span></div>
              <div><b>{money(med("perHour"))}</b><span>ยอด/ชม. ค่ากลาง</span></div>
              <div><b>{up} / {down}</b><span>ยอดขึ้น / ลง</span></div>
              <div><b>{view.filter((p) => p.group === "Star").length}</b><span>Star</span></div>
              <div><b>{view.filter((p) => p.perfBand === "ต่ำ").length}</b><span>ผลงานกลุ่มต่ำ</span></div>
            </div>
          </div>
          <div className="grid-2">
            <Card title="ตาราง 9 ช่อง: ผลงาน × ศักยภาพ" note="แถวบน = ผลงานสูง · คอลัมน์ขวา = ศักยภาพสูง">
              <div className="nine-box"><div className="nb-ylab">ผลงาน →</div>{BANDS.map((pf) => BANDS.slice().reverse().map((pt) => {
                const g = GROUP[pf + "|" + pt], ppl = view.filter((p) => p.perfBand === pf && p.potBand === pt);
                return <div key={pf + pt} className="nb-cell" style={{ "--c": GROUP_COLOR[g] }}><div className="nb-h">{g} <b>{ppl.length}</b></div><div className="nb-names">{ppl.map((p) => p.name).join(", ")}</div></div>;
              }))}<div className="nb-xlab">ศักยภาพ →</div></div>
            </Card>
            <Card title={`การกระจายคะแนนผลงาน (${view.length} คน)`} note="ช่วงคะแนน 0–100 · เบ้ไปทางไหนบอกว่าทีมโดยรวมแข็งหรืออ่อน">
              <ResponsiveContainer width="100%" height={240}><BarChart data={hist}>{GRID}<XAxis dataKey="b" tick={{ fontSize: 11 }} /><YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v) => [`${v} คน`, "จำนวน"]} labelFormatter={(l) => `คะแนน ${l}–${+l + 9.9}`} /><Bar isAnimationActive={false} dataKey="n" fill="#3E7CB1" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer>
            </Card>
            <Card title="ด้านที่ควรพัฒนาก่อน นับรายทีม" note="ใช้วางหัวข้ออบรมของแต่ละทีม">
              <table className="tbl"><thead><tr><th>ด้าน</th>{shownTeams.map((t) => <th key={t.code} className="num">{t.name}</th>)}<th className="num">รวม</th></tr></thead>
                <tbody>{gapRows.map((g) => <tr key={g.g}><td>{g.g}</td>{shownTeams.map((t) => <td key={t.code} className="num" style={{ background: ["", "#E6F2EF", "#B9DCD3", "#7FBFB1", "#5AAE9C"][Math.min(4, g[t.code])] }}>{g[t.code]}</td>)}<td className="num"><b>{g.all}</b></td></tr>)}</tbody></table>
            </Card>
            <Card title="ควรดูแลก่อน (ความเร่งด่วนสูงสุด)" note="100 − (0.7 × ผลงาน + 0.3 × ศักยภาพ) · คลิกชื่อเพื่อดูรายคน">
              <div className="deep-hbars">{prio.map((p) => <button key={p.employee_id} type="button" className="deep-hbar as-btn" onClick={() => { setWho(p.employee_id); setTab("person"); }}>
                <span>{p.name}</span><div><i style={{ width: `${p.priority}%`, background: "#C1443B" }} /></div><b>{p.priority.toFixed(1)} · {p.gap}</b></button>)}</div>
            </Card>
          </div>
        </>}

        {view.length > 0 && tab === "sales" && <div className="grid-2">
          <Card title="ยอดขายรายวัน และค่าเฉลี่ย 7 วัน" note="แท่ง = ยอดวันนั้น · เส้น = ค่าเฉลี่ย 7 วันย้อนหลัง">
            <ResponsiveContainer width="100%" height={260}><ComposedChart data={daily.filter((d) => d.d <= lastDate)}>{GRID}<XAxis dataKey="label" tick={{ fontSize: 11 }} /><YAxis tickFormatter={kfmt} tick={{ fontSize: 11 }} />
              <Tooltip formatter={(v, n) => [money(v), n]} labelFormatter={(l) => `วันที่ ${l}`} /><Legend formatter={legendText} />
              <Bar isAnimationActive={false} dataKey="sales" name="ยอดขาย" fill="#3E7CB1" radius={[4, 4, 0, 0]} /><Line isAnimationActive={false} dataKey="ma7" name="เฉลี่ย 7 วัน" stroke="#0E2A2C" strokeWidth={2} dot={false} /></ComposedChart></ResponsiveContainer>
          </Card>
          <Card title={tgSum ? "ยอดสะสม เทียบเป้าสะสม" : "ยอดสะสม"} note={tgSum ? `เป้ารวมเดือน ${money(tgSum)} · เป้าวัน = เป้าเดือน ÷ จำนวนวันในเดือน` : "ยังไม่ได้ตั้งเป้าเดือนนี้"}>
            <ResponsiveContainer width="100%" height={260}><LineChart data={daily}>{GRID}<XAxis dataKey="label" tick={{ fontSize: 11 }} /><YAxis tickFormatter={kfmt} tick={{ fontSize: 11 }} />
              <Tooltip formatter={(v, n) => [money(v), n]} labelFormatter={(l) => `วันที่ ${l}`} /><Legend formatter={legendText} />
              <Line isAnimationActive={false} dataKey="cum" name="ยอดสะสม" stroke="#0F766E" strokeWidth={2} dot={false} />
              {tgSum > 0 && <Line isAnimationActive={false} dataKey="cumTarget" name="เป้าสะสม" stroke="#B8791F" strokeDasharray="5 4" strokeWidth={2} dot={false} />}</LineChart></ResponsiveContainer>
          </Card>
          <Card title="ยอดสัปดาห์ล่าสุด เทียบสัปดาห์ก่อน" note="12 คนที่เปลี่ยนมากที่สุด · ขวา = เพิ่ม ซ้าย = ลด">
            <ResponsiveContainer width="100%" height={Math.max(160, change.length * 24)}><BarChart data={change} layout="vertical" margin={{ left: 10 }}>
              <XAxis type="number" tickFormatter={(v) => `${Math.round(v)}%`} tick={{ fontSize: 11 }} /><YAxis type="category" dataKey="name" width={80} tick={{ fontSize: 12 }} /><ReferenceLine x={0} stroke="#98A2B3" />
              <Tooltip formatter={(v) => [`${v > 0 ? "+" : ""}${v.toFixed(1)}%`, "เปลี่ยน"]} />
              <Bar isAnimationActive={false} dataKey="v" radius={4}>{change.map((c) => <Cell key={c.name} fill={c.v >= 0 ? "#0E8A6A" : "#C1443B"} />)}</Bar></BarChart></ResponsiveContainer>
          </Card>
          <Card title="Conversion รายวัน" note="ออเดอร์ ÷ สายที่ลูกค้ารับ">
            <ResponsiveContainer width="100%" height={260}><LineChart data={daily.filter((d) => d.d <= lastDate)}>{GRID}<XAxis dataKey="label" tick={{ fontSize: 11 }} /><YAxis tickFormatter={(v) => `${Math.round(v * 100)}%`} tick={{ fontSize: 11 }} />
              <Tooltip formatter={(v) => [pct(v), "Conversion"]} labelFormatter={(l) => `วันที่ ${l}`} /><Line isAnimationActive={false} dataKey="conv" stroke="#3E7CB1" strokeWidth={2} dot={{ r: 3 }} /></LineChart></ResponsiveContainer>
          </Card>
          <Card title="อันดับยอดขาย"><TeamLegend teams={shownTeams} /><HBars items={rank} max={rank[0]?.v} fmt={money} /></Card>
          <Card title="ออเดอร์ × Basket: ขายจำนวนหรือขายมูลค่า">
            <Quad data={view} teams={shownTeams} x="orders" y="basket" xl="ออเดอร์" yl="Basket" fx={(v) => thb(v)} fy={kfmt} note="ขวาบน = ออเดอร์เยอะและมูลค่าต่อออเดอร์สูง · ซ้ายบน = ขายน้อยแต่ชิ้นใหญ่ · ขวาล่าง = ขายเยอะแต่ชิ้นเล็ก" />
          </Card>
        </div>}

        {view.length > 0 && tab === "calls" && <div className="grid-2">
          <Card title="ติดต่อได้ × ปิดการขายได้">
            <Quad data={view} teams={shownTeams} x="contact" y="conversion" xl="Contact Rate" yl="Conversion" fx={(v) => `${Math.round(v * 100)}%`} fy={(v) => `${Math.round(v * 100)}%`}
              note="ขวาบน = ติดต่อได้และปิดได้ · ซ้ายบน = ปิดเก่งแต่ติดต่อได้น้อย ดูคุณภาพลีดหรือเวลาโทร · ขวาล่าง = คุยได้แต่ปิดไม่ได้ ฝึก Closing" />
          </Card>
          <Card title="ยอดต่อชั่วโมงสนทนา × ยอดต่อลีด">
            <Quad data={view} teams={shownTeams} x="perLead" y="perHour" xl="ยอด/ลีด" yl="ยอด/ชม." fx={kfmt} fy={kfmt} note="ขวาบน = ใช้ทั้งเวลาและลีดได้คุ้ม · ซ้ายล่าง = ใช้ลีดและเวลามากต่อยอดขาย" />
          </Card>
          <Card title="ช่องทางรั่วของการขาย" note="ทั้งเดือนของทีมที่เลือก · อัตราเทียบกับขั้นก่อนหน้า">
            <div className="deep-funnel">{fun.map((f) => <div key={f.label}><span>{f.label}</span><div><i className={f.w < 15 ? "out" : ""} style={{ width: `${Math.max(2, f.w)}%` }}><b>{thb(f.n)}</b></i></div><em>{f.rate}</em></div>)}</div>
          </Card>
          <Card title="Contact Rate รายคน (10 อันดับแรก)" note="สายที่ลูกค้ารับ ÷ ลีดที่โทร (เฉพาะวันที่มีการโทร)">
            <HBars items={ctRank} max={Math.max(100, ...ctRank.map((x) => x.v))} fmt={(v) => `${v.toFixed(1)}%`} />
          </Card>
        </div>}

        {tab === "quality" && <div className="card">
          <h4>คุณภาพการขาย (QA)</h4>
          <p className="muted">รอเชื่อมต่อคะแนน QA จากระบบ QAM — เมื่อเชื่อมแล้ว หน้านี้จะแสดง QA × ยอดขาย (ขายดีแต่ QA ต่ำ / QA ดีแต่ยอดต่ำ) และหัวข้อ C1–C16 ที่ทีมพลาดบ่อย</p>
        </div>}

        {view.length > 0 && tab === "attend" && <div className="grid-2">
          <Card wide title="ปฏิทินมาทำงาน รายคน × รายวัน" note="ข้อมูลจากรหัสในชีต Runrat · ช่องว่าง = ไม่มีแถวข้อมูลวันนั้น">
            <div className="deep-cal" style={{ gridTemplateColumns: `90px repeat(${att.days.length}, minmax(16px, 1fr))` }}>
              <span />{att.days.map((d) => <span key={d} className="deep-cal-h">{+d.slice(8)}</span>)}
              {att.people.map((p) => <div key={p.id} style={{ display: "contents" }}><span className="deep-cal-n">{name(p.id)}</span>
                {p.cells.map((c, i) => <i key={i} title={`${name(p.id)} ${fmtDate(att.days[i])} · ${c.label}`} style={{ background: c.color }}>{c.code}</i>)}</div>)}
            </div>
            <div className="deep-legend">{att.legend.map((l) => <span key={l.code}><i style={{ background: l.color }} />{l.label}</span>)}</div>
          </Card>
          <Card title="วันลาแยกประเภท">
            <table className="tbl"><thead><tr><th>ประเภท</th><th className="num">วันรวม</th><th className="num">คน</th></tr></thead>
              <tbody>{att.byCode.map((x) => <tr key={x.code}><td>{x.label}</td><td className="num">{x.days}</td><td className="num">{x.people}</td></tr>)}</tbody></table>
          </Card>
          <Card title="คนที่ลา (ไม่นับวันหยุดปกติ) มากที่สุด">
            <HBars items={att.topLeave.map((x) => ({ key: x.id, name: name(x.id), v: x.n, color: "#8B5E83" }))} max={Math.max(1, ...att.topLeave.map((x) => x.n))} fmt={(v) => `${v} วัน`} />
          </Card>
        </div>}

        {view.length > 0 && tab === "staffing" && <div className="grid-2">
          <Card title="จำนวนคนมาทำงานรายวัน" note="นับคนที่มียอดขายวันนั้น (รวม ฿0)">
            <ResponsiveContainer width="100%" height={240}><BarChart data={daily.filter((d) => d.d <= lastDate)}>{GRID}<XAxis dataKey="label" tick={{ fontSize: 11 }} /><YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
              <Tooltip formatter={(v) => [`${v} คน`, "มาทำงาน"]} labelFormatter={(l) => `วันที่ ${l}`} /><Bar isAnimationActive={false} dataKey="heads" fill="#3E7CB1" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer>
          </Card>
          <Card title="ยอดต่อคนต่อวัน (แกนเวลาเดียวกับกราฟซ้าย)" note="ดูคู่กัน: วันที่คนน้อย ยอดต่อคนสูงขึ้นหรือไม่">
            <ResponsiveContainer width="100%" height={240}><LineChart data={daily.filter((d) => d.d <= lastDate)}>{GRID}<XAxis dataKey="label" tick={{ fontSize: 11 }} /><YAxis tickFormatter={kfmt} tick={{ fontSize: 11 }} />
              <Tooltip formatter={(v) => [money(v), "ยอดต่อคน"]} labelFormatter={(l) => `วันที่ ${l}`} /><Line isAnimationActive={false} dataKey="perHead" stroke="#0F766E" strokeWidth={2} dot={{ r: 3 }} /></LineChart></ResponsiveContainer>
          </Card>
          <Card title="ยอดเฉลี่ยต่อคนตามวันในสัปดาห์" note={`จาก ${wk.weeks} สัปดาห์ (เดือนนี้และ 2 เดือนก่อน) · 100 = ค่าเฉลี่ย · ใช้วางวันหยุดให้วันขายดีมีคนพอ`}>
            <ResponsiveContainer width="100%" height={240}><BarChart data={wk.rows}>{GRID}<XAxis dataKey="d" tick={{ fontSize: 12 }} /><YAxis tick={{ fontSize: 11 }} />
              <ReferenceLine y={100} stroke="#98A2B3" strokeDasharray="4 3" /><Tooltip formatter={(v, n, p) => [`${v.toFixed(0)} · ${money(p.payload.avg)} ต่อคน`, "ดัชนี"]} />
              <Bar isAnimationActive={false} dataKey="idx" fill="#3E7CB1" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer>
          </Card>
          <Card title="คนมาทำงานเฉลี่ยตามวันในสัปดาห์">
            <ResponsiveContainer width="100%" height={240}><BarChart data={wk.rows}>{GRID}<XAxis dataKey="d" tick={{ fontSize: 12 }} /><YAxis tick={{ fontSize: 11 }} />
              <Tooltip formatter={(v) => [`${v.toFixed(1)} คน`, "มาทำงานเฉลี่ย"]} /><Bar isAnimationActive={false} dataKey="heads" fill="#0E8A6A" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer>
          </Card>
        </div>}

        {view.length > 0 && tab === "person" && cur && <div className="card">
          <div className="inline-row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
            <h4 style={{ margin: 0 }}>{cur.name} <span className="muted small">ทีม {cur.team} · {cur.group} · ควรพัฒนา: {cur.gap}</span></h4>
            <select aria-label="เลือกพนักงาน" style={{ maxWidth: 280 }} value={cur.employee_id} onChange={(e) => setWho(e.target.value)}>{view.map((p) => <option key={p.employee_id} value={p.employee_id}>{p.name} · ทีม {p.team}</option>)}</select>
          </div>
          <p className="small" style={{ margin: "6px 0 14px" }}>{cur.tip}</p>
          <div className="grid-2">
            <div><div className="small" style={{ fontWeight: 600, marginBottom: 8 }}>คะแนน 4 ด้าน เทียบค่ากลางทีม (ขีดดำ)</div>
              <div className="deep-hbars">{[["ผลลัพธ์ 30%", "result"], ["Conversion 25%", "convScore"], ["ประสิทธิภาพ 25%", "efficiency"], ["สม่ำเสมอ 20%", "consistency"]].map(([l, k2]) => (
                <div key={k2} className="deep-hbar"><span>{l}</span><div><i style={{ width: `${cur[k2]}%`, background: "#0F766E" }} /><u style={{ left: `${med(k2)}%` }} /></div><b>{cur[k2].toFixed(1)}</b></div>))}</div>
              <div className="small" style={{ fontWeight: 600, margin: "16px 0 8px" }}>อยู่ตรงไหนในทีม (ขีดเทา = 1 คน · ขวา = ดีกว่า)</div>
              <div className="deep-strips">{strips.map((s) => <div key={s.l}><span>{s.l}</span><div>{s.ticks.map((t, i) => <i key={i} style={{ left: `${t}%` }} />)}<b style={{ left: `calc(${s.me}% - 6px)` }} /></div><em>{s.v}</em></div>)}</div>
            </div>
            <div><div className="small" style={{ fontWeight: 600, marginBottom: 8 }}>ยอดรายวัน{perTarget ? ` เทียบเป้าวัน ${money(perTarget)}` : ""}</div>
              <ResponsiveContainer width="100%" height={240}><BarChart data={curDaily}>{GRID}<XAxis dataKey="label" tick={{ fontSize: 11 }} /><YAxis tickFormatter={kfmt} tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v, n, p) => [p.payload.off || money(v), "ยอด"]} labelFormatter={(l) => `วันที่ ${l}`} />
                {perTarget > 0 && <ReferenceLine y={+perTarget} stroke="#0E2A2C" strokeDasharray="5 4" />}
                <Bar isAnimationActive={false} dataKey="sales" radius={[4, 4, 0, 0]}>{curDaily.map((d) => <Cell key={d.label} fill={perTarget && d.sales >= perTarget ? "#0E8A6A" : "#3E7CB1"} />)}</Bar></BarChart></ResponsiveContainer>
              <div className="small" style={{ fontWeight: 600, margin: "12px 0 6px" }}>ยอดรายสัปดาห์</div>
              <HBars items={cur.weeks.map((v, i) => ({ name: weekNames[i], v })).filter((x) => x.v > 0)} max={Math.max(...cur.weeks)} fmt={money} color="#3E7CB1" />
            </div>
          </div>
        </div>}

        {view.length > 0 && tab === "teams" && <div className="grid-2">
          <Card title="ยอดขายรายคน แยกทีม" note="จุด = 1 คน · ขีดดำ = ค่ากลางทีม">
            {teamProfile.map((t) => <div key={t.code} className="deep-dotrow"><b>{t.name}</b><div>{t.sales.map((p, i) => <i key={i} title={`${p.name} ${money(p.s)}`} style={{ left: `calc(${(p.s / maxSales) * 100}% - 6px)`, top: 4 + (i % 3) * 9, background: t.color }} />)}<u style={{ left: `${(t.med / maxSales) * 100}%` }} /></div></div>)}
            <div className="deep-axis"><span>฿0</span><span>{money(maxSales / 2)}</span><span>{money(maxSales)}</span></div>
          </Card>
          <Card title="คะแนนด้านต่างๆ รายทีม (เฉลี่ย)" note="เขียว ≥ 60 · แดง < 45">
            <table className="tbl"><thead><tr><th>ทีม</th><th className="num">คน</th><th className="num">ผลลัพธ์</th><th className="num">Conversion</th><th className="num">ประสิทธิภาพ</th><th className="num">สม่ำเสมอ</th><th className="num">รวม</th><th className="num">ศักยภาพ</th></tr></thead>
              <tbody>{teamProfile.map((t) => <tr key={t.code}><td><b>{t.name}</b></td><td className="num">{t.n}</td>{t.cells.map((v, i) => <td key={i} className="num" style={{ background: v >= 60 ? "#E9F5F2" : v < 45 ? "#FCE7E4" : undefined }}>{v.toFixed(1)}</td>)}</tr>)}</tbody></table>
          </Card>
          <Card wide title="ยอดรายสัปดาห์ แยกทีม">
            <TeamLegend teams={shownTeams} />
            <ResponsiveContainer width="100%" height={260}><BarChart data={weekly}>{GRID}<XAxis dataKey="w" tick={{ fontSize: 12 }} /><YAxis tickFormatter={kfmt} tick={{ fontSize: 11 }} /><Tooltip formatter={(v, n) => [money(v), n]} />
              {shownTeams.map((t) => <Bar key={t.code} isAnimationActive={false} dataKey={t.code} name={t.name} fill={t.color} radius={[4, 4, 0, 0]} />)}</BarChart></ResponsiveContainer>
          </Card>
        </div>}
      </div>
    </section>
  );
}
