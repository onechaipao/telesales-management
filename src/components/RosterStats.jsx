// กราฟสถิติวันหยุด / การลา ในหน้าตารางวันหยุด (ฝั่งหัวหน้า)
// ใช้ข้อมูลจริงจาก roster (เดือนที่เลือก + 5 เดือนก่อนหน้า), ประเภทลา/กะจากข้อมูลหลัก และคำขอลาใน staff_requests
// แยก 2 ส่วน: RosterStatsTop (สรุป เหนือปฏิทิน) และ RosterStatsDeep (เชิงลึก ใต้ปฏิทิน)
import { useEffect, useMemo, useState } from "react";
import { ResponsiveContainer, ComposedChart, BarChart, LineChart, Bar, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend, ReferenceLine, Cell } from "recharts";
import { BarChart3 } from "lucide-react";
import SortTable from "./SortTable";
import { fetchAll } from "../lib/db";
import { isoDate, daysInMonth, dowOf, TH_DOW, fmtDate } from "../lib/helpers";

// สีชุดเดียวกันทุกกราฟ (สีตามความหมาย ไม่เปลี่ยนตามลำดับ)
export const RS_COLORS = { off: "#257de0", leave: "#f47230", half: "#f2a600", wo: "#00b894", prev: "#b8c2cc", work: "#9aa5b1" };
const SERIES = [["off", "วันหยุด"], ["leave", "ลาเต็มวัน"], ["half", "ลาครึ่งวัน"], ["wo", "ทำงานในวันหยุด (WO)"]];
const GRID = "#EEF0F3", TICK = { fontSize: 11, fill: "#667085" };
const TH_MON = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
const r1 = (n) => Math.round(n * 10) / 10;
const fmt1 = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const ISSUE_KINDS = [["blockedDow", "หยุดในวันในสัปดาห์ที่ห้ามหยุด"], ["blockedDate", "หยุดในวันห้ามหยุด"], ["teamCap", "หยุด/ลาพร้อมกันเกินเพดานทีม"], ["overOff", "OFF เกินโควตาต่อเดือน"]];
const REQ_STATUS = [["pending", "รออนุมัติ", "#f2a600"], ["approved", "อนุมัติ", "#00b894"], ["rejected", "ไม่อนุมัติ", "#ec4647"], ["cancelled", "ยกเลิก", "#9aa5b1"]];
const REQ_KIND = { leave: "ขอลา", swap: "สลับวันหยุด", dayoff: "ขอเปลี่ยนวันหยุด" };

// จัดประเภทช่องปฏิทิน: ว่าง/กะปกติ = ทำงาน · ลาที่เป็นวันหยุด (OFF ฯลฯ) = off · ลาอื่น = leave · กะ WO = wo · กะ + ลาครึ่งวัน = half
function kindOf(r, leaveBy) {
  if (!r) return "work";
  if (r.leave_code) return leaveBy[r.leave_code]?.is_day_off ? "off" : "leave";
  if (r.shift_code === "WO") return "wo";
  return r.half_leave_code ? "half" : "work";
}
const ymOf = (y, m, n) => { const d = new Date(Date.UTC(y, m - 1 + n, 1)); return [d.getUTCFullYear(), d.getUTCMonth() + 1]; };

export function useRosterStats({ enabled, supabase, year, month, dates, rows, emps, allEmps, leaves, leaveBy, teams, rules, cellIssues, overOff, team, keyOf, fail }) {
  const [hist, setHist] = useState([]); // roster 5 เดือนก่อนหน้า
  const [reqs, setReqs] = useState([]);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const [fy, fm] = ymOf(year, month, -5), [ly, lm] = ymOf(year, month, -1);
    const from = isoDate(fy, fm, 1), to = isoDate(ly, lm, daysInMonth(ly, lm));
    fetchAll(() => supabase.from("roster").select("id,work_date,employee_id,leave_code,shift_code,half_leave_code").gte("work_date", from).lte("work_date", to).order("id"))
      .then(({ data, error }) => { if (!live) return; if (error) fail?.("โหลดตารางวันหยุดย้อนหลังไม่สำเร็จ", error); setHist(data || []); });
    supabase.from("staff_requests").select("id,employee_id,kind,date_from,date_to,leave_code,half,status,created_at").lte("date_from", dates[dates.length - 1]).gte("date_to", dates[0]).limit(5000)
      .then(({ data, error }) => { if (!live) return; if (error) fail?.("โหลดคำขอลาไม่สำเร็จ", error); setReqs(data || []); });
    return () => { live = false; };
  }, [enabled, supabase, year, month, dates]);

  return useMemo(() => {
    if (!enabled) return null;
    const ids = new Set(emps.map((e) => e.id));
    const nEmp = emps.length || 0, nDay = dates.length;
    const empty = () => ({ off: 0, leave: 0, half: 0, wo: 0 });
    const tot = empty(), byType = {}, issueKinds = Object.fromEntries(ISSUE_KINDS.map(([k]) => [k, 0]));
    const daily = dates.map((d) => ({ d, day: +d.slice(8), dow: TH_DOW[dowOf(d)], ...empty() }));
    const dowAgg = Array.from({ length: 7 }, () => ({ n: 0, ...empty() }));
    dates.forEach((d) => { dowAgg[dowOf(d)].n++; });
    let adj = 0, monFri = 0, leaveDays = 0;
    const per = emps.map((e) => {
      const p = { id: e.id, name: e.nickname || e.first_name || e.emp_code, code: e.emp_code, team: e.team, ...empty(), issues: 0, adj: 0, longest: 0, types: {} };
      let run = 0;
      dates.forEach((d, i) => {
        const r = rows.get(keyOf(d, e.id)), k = kindOf(r, leaveBy), dw = dowOf(d);
        if (k === "leave") { run++; p.longest = Math.max(p.longest, run); } else run = 0;
        if (k === "work") return;
        p[k]++; tot[k]++; daily[i][k]++; dowAgg[dw][k]++;
        const code = k === "half" ? r.half_leave_code : k === "wo" ? null : r.leave_code;
        if (code) { const w = k === "half" ? 0.5 : 1; byType[code] = (byType[code] || 0) + w; p.types[code] = (p.types[code] || 0) + w; }
        if (k === "leave") {
          leaveDays++;
          const near = [dates[i - 1], dates[i + 1]].some((x) => x && kindOf(rows.get(keyOf(x, e.id)), leaveBy) === "off");
          if (near) { adj++; p.adj++; }
          if (dw === 1 || dw === 5) monFri++;
        }
        cellIssues(d, e, r).forEach((t) => {
          p.issues++;
          if (t.startsWith("ทีม")) issueKinds.teamCap++; else if (t === "วันห้ามหยุด") issueKinds.blockedDate++; else issueKinds.blockedDow++;
        });
      });
      if (overOff(e)) { p.issues++; issueKinds.overOff++; }
      p.away = p.off + p.leave + p.half * 0.5;
      return p;
    });
    daily.forEach((x) => { x.away = x.off + x.leave + x.half; x.pct = nEmp ? r1(((x.off + x.leave + x.half * 0.5) / nEmp) * 100) : 0; });

    // เดือนก่อนหน้า + แนวโน้ม 6 เดือน (เฉพาะพนักงานในทีมที่เลือก)
    const months = [-5, -4, -3, -2, -1].map((n) => { const [y, m] = ymOf(year, month, n); return { key: `${y}-${String(m).padStart(2, "0")}`, label: `${TH_MON[m - 1]} ${String(y + 543).slice(2)}`, ...empty(), types: {} }; });
    const mBy = Object.fromEntries(months.map((m) => [m.key, m]));
    hist.forEach((r) => {
      if (!ids.has(r.employee_id)) return;
      const m = mBy[r.work_date.slice(0, 7)], k = kindOf(r, leaveBy);
      if (!m || k === "work") return;
      m[k]++;
      const code = k === "half" ? r.half_leave_code : k === "wo" ? null : r.leave_code;
      if (code) m.types[code] = (m.types[code] || 0) + (k === "half" ? 0.5 : 1);
    });
    const cur = { key: dates[0].slice(0, 7), label: `${TH_MON[month - 1]} ${String(year + 543).slice(2)}`, ...tot, types: byType };
    const trend = [...months, cur].map((m) => ({ label: m.label, off: nEmp ? r1(m.off / nEmp) : 0, leave: nEmp ? r1((m.leave + m.half * 0.5) / nEmp) : 0, wo: nEmp ? r1(m.wo / nEmp) : 0 }));
    const prev = months[months.length - 1];

    const typeRows = Object.keys({ ...byType, ...prev.types }).map((code) => ({ code, name: leaveBy[code]?.name || code, color: leaveBy[code]?.color, dayOff: !!leaveBy[code]?.is_day_off, cur: byType[code] || 0, prev: prev.types[code] || 0 }))
      .sort((a, b) => b.cur - a.cur || b.prev - a.prev);

    // เทียบทีม (ทุกทีม เดือนนี้) · ค่าเฉลี่ยต่อคน
    const tAgg = {};
    allEmps.forEach((e) => {
      const t = (tAgg[e.team || "-"] ||= { team: e.team || "-", n: 0, ...empty() }); t.n++;
      dates.forEach((d) => { const k = kindOf(rows.get(keyOf(d, e.id)), leaveBy); if (k !== "work") t[k]++; });
    });
    const teamName = Object.fromEntries(teams.map((t) => [t.code, t.name || t.code]));
    const teamRows = Object.values(tAgg).map((t) => ({ team: t.team, name: teamName[t.team] || t.team, n: t.n, off: r1(t.off / t.n), leave: r1((t.leave + t.half * 0.5) / t.n), wo: r1(t.wo / t.n) }))
      .sort((a, b) => a.team.localeCompare(b.team));

    const dowRows = [1, 2, 3, 4, 5, 6, 0].map((dw) => { const a = dowAgg[dw]; return { dow: TH_DOW[dw], n: a.n, off: a.n ? r1(a.off / a.n) : 0, leave: a.n ? r1((a.leave + a.half * 0.5) / a.n) : 0, wo: a.n ? r1(a.wo / a.n) : 0 }; });

    // คำขอจากพนักงาน (คาบเกี่ยวเดือนนี้)
    const myReqs = reqs.filter((q) => ids.has(q.employee_id));
    const reqStatus = REQ_STATUS.map(([k, label, color]) => ({ k, label, color, n: myReqs.filter((q) => q.status === k).length }));
    const leads = myReqs.filter((q) => q.kind === "leave" && q.created_at).map((q) => {
      const c = q.created_at.slice(0, 10); return Math.round((Date.parse(q.date_from) - Date.parse(c)) / 86400000);
    });
    const leadBuckets = [["ย้อนหลัง/วันเดียวกัน", (x) => x <= 0], ["ล่วงหน้า 1–2 วัน", (x) => x >= 1 && x <= 2], ["3–6 วัน", (x) => x >= 3 && x <= 6], ["7 วันขึ้นไป", (x) => x >= 7]]
      .map(([label, f]) => ({ label, n: leads.filter(f).length }));
    const reqKinds = Object.entries(myReqs.reduce((a, q) => ((a[q.kind] = (a[q.kind] || 0) + 1), a), {})).map(([k, n]) => ({ label: REQ_KIND[k] || k, n }));
    const sortedLeads = [...leads].sort((a, b) => a - b);
    const medLead = sortedLeads.length ? sortedLeads[Math.floor(sortedLeads.length / 2)] : null;

    const peak = daily.reduce((a, x) => (x.away > (a?.away ?? -1) ? x : a), null);
    const capOn = !!team && rules?.max_away_team_day != null;
    return {
      nEmp, nDay, tot, prev, cur, daily, peak, capOn, cap: rules?.max_away_team_day, typeRows, trend, teamRows, dowRows, per,
      adj, monFri, leaveDays, issueKinds, issueTotal: Object.values(issueKinds).reduce((a, b) => a + b, 0),
      reqStatus, reqKinds, leadBuckets, medLead, reqTotal: myReqs.length,
      awayRate: nEmp && nDay ? ((tot.off + tot.leave + tot.half * 0.5) / (nEmp * nDay)) * 100 : 0,
    };
  }, [enabled, emps, allEmps, dates, rows, leaveBy, hist, reqs, teams, rules, cellIssues, overOff, team, keyOf, year, month]);
}

function Delta({ cur, prev, unit = "วัน" }) {
  if (prev == null) return null;
  const d = r1(cur - prev);
  if (!d) return <span className="muted">เท่ากับเดือนก่อน</span>;
  return <span className={d > 0 ? "rs-up" : "rs-down"}>{d > 0 ? "▲" : "▼"} {fmt1(Math.abs(d))} {unit} จากเดือนก่อน ({fmt1(prev)})</span>;
}
const Card = ({ title, sub, children, className = "" }) => (
  <div className={"card rs-card " + className}><div className="rs-head"><h4>{title}</h4>{sub && <span className="muted small">{sub}</span>}</div>{children}</div>
);
const Empty = ({ text = "ยังไม่มีข้อมูลในช่วงนี้" }) => <p className="muted small rs-empty">{text}</p>;
const ttStyle = { borderRadius: 10, border: "1px solid #E4E7EC", fontSize: 12 };

// ---------- ส่วนสรุป (เหนือปฏิทิน) ----------
export function RosterStatsTop({ st, teamLabel, monthLabel }) {
  if (!st) return null;
  const { tot, prev, nEmp, nDay } = st;
  const tiles = [
    ["off", "วันหยุดรวม", tot.off, prev.off, `เฉลี่ย ${fmt1(r1(tot.off / (nEmp || 1)))} วัน/คน`],
    ["leave", "ลาเต็มวัน", tot.leave, prev.leave, `${st.typeRows.filter((t) => !t.dayOff && t.cur).length} ประเภทลา`],
    ["half", "ลาครึ่งวัน", tot.half, prev.half, `= ${fmt1(tot.half / 2)} วันทำงาน`],
    ["wo", "ทำงานในวันหยุด (WO)", tot.wo, prev.wo, `${st.per.filter((p) => p.wo).length} คน`],
  ];
  return (
    <div className="rs-top">
      <div className="rs-title"><BarChart3 size={16} /> <b>สถิติวันหยุดและการลา</b> <span className="muted small">{monthLabel} · {teamLabel} · {nEmp} คน · {nDay} วัน · นับเป็นคน-วัน (ครึ่งวัน = 0.5 ในค่าเฉลี่ย)</span></div>
      <div className="rs-kpis">
        {tiles.map(([k, label, v, pv, sub]) => (
          <div key={k} className="rs-kpi" style={{ "--rs-c": RS_COLORS[k] }}>
            <span>{label}</span><b>{fmt1(v)}</b><i>{sub}</i><i><Delta cur={v} prev={pv} unit={k === "half" ? "ครั้ง" : "วัน"} /></i>
          </div>
        ))}
        <div className="rs-kpi" style={{ "--rs-c": "#475467" }}>
          <span>สัดส่วนหยุด/ลาของทีม</span><b>{st.awayRate.toFixed(1)}%</b><i>ของคน-วันทั้งเดือน</i>
          <i>{st.peak?.away ? <>วันที่หยุด/ลามากสุด {st.peak.dow} {st.peak.day} ({st.peak.away} คน)</> : "ยังไม่มีวันหยุด/ลา"}</i>
        </div>
        <div className={"rs-kpi" + (st.issueTotal ? " rs-bad" : "")} style={{ "--rs-c": st.issueTotal ? "#dc3c3d" : "#0aac23" }}>
          <span>ผิดกติกาวันหยุด</span><b>{st.issueTotal}</b><i>{st.issueTotal ? "จุด · ดูรายละเอียดใต้ปฏิทิน" : "ไม่มีจุดผิดกติกา"}</i>
          <i>คำขอรออนุมัติ {st.reqStatus.find((x) => x.k === "pending")?.n || 0} รายการ</i>
        </div>
      </div>
      <div className="rs-grid-21">
        <Card title="คนหยุด / ลา รายวัน" sub={st.capOn ? `เส้นประ = เพดานหยุด/ลาพร้อมกัน ${st.cap} คน/ทีม/วัน` : "ชี้ที่แท่งเพื่อดูจำนวนแต่ละประเภท"}>
          <ResponsiveContainer width="100%" height={250}>
            <ComposedChart data={st.daily} margin={{ top: 8, right: 8, left: -18, bottom: 0 }} barCategoryGap="18%">
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="day" tick={TICK} interval={0} tickLine={false} axisLine={{ stroke: "#D0D5DD" }} />
              <YAxis tick={TICK} allowDecimals={false} tickLine={false} axisLine={false} />
              <Tooltip contentStyle={ttStyle} labelFormatter={(l, p) => (p?.[0] ? `${p[0].payload.dow} ${fmtDate(p[0].payload.d)} · หยุด/ลา ${p[0].payload.pct}% ของทีม` : l)} formatter={(v, n) => [`${v} คน`, n]} />
              <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
              {st.capOn && <ReferenceLine y={st.cap} stroke="#dc3c3d" strokeDasharray="4 4" />}
              <Bar dataKey="off" name="วันหยุด" stackId="a" fill={RS_COLORS.off} stroke="#fff" strokeWidth={1} isAnimationActive={false} />
              <Bar dataKey="leave" name="ลาเต็มวัน" stackId="a" fill={RS_COLORS.leave} stroke="#fff" strokeWidth={1} isAnimationActive={false} />
              <Bar dataKey="half" name="ลาครึ่งวัน" stackId="a" fill={RS_COLORS.half} stroke="#fff" strokeWidth={1} radius={[4, 4, 0, 0]} isAnimationActive={false} />
              <Line dataKey="wo" name="ทำงานในวันหยุด (WO)" type="monotone" stroke={RS_COLORS.wo} strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </Card>
        <Card title="วันหยุด / ลา แยกประเภท" sub="คน-วัน เดือนนี้เทียบเดือนก่อน (ครึ่งวัน = 0.5)">
          {st.typeRows.length ? (
            <ResponsiveContainer width="100%" height={Math.max(200, st.typeRows.length * 34 + 50)}>
              <BarChart data={st.typeRows} layout="vertical" margin={{ top: 0, right: 16, left: 4, bottom: 0 }} barGap={2}>
                <CartesianGrid stroke={GRID} horizontal={false} />
                <XAxis type="number" tick={TICK} allowDecimals={false} tickLine={false} axisLine={false} />
                <YAxis type="category" dataKey="name" width={96} tick={{ fontSize: 12, fill: "#344054" }} tickLine={false} axisLine={false} />
                <Tooltip contentStyle={ttStyle} formatter={(v, n) => [`${fmt1(v)} วัน`, n]} />
                <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="cur" name="เดือนนี้" radius={[0, 4, 4, 0]} barSize={11} isAnimationActive={false}>
                  {st.typeRows.map((t) => <Cell key={t.code} fill={t.dayOff ? RS_COLORS.off : RS_COLORS.leave} />)}
                </Bar>
                <Bar dataKey="prev" name="เดือนก่อน" fill={RS_COLORS.prev} radius={[0, 4, 4, 0]} barSize={11} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          ) : <Empty />}
        </Card>
      </div>
    </div>
  );
}

// ---------- ส่วนเชิงลึก (ใต้ปฏิทิน) ----------
export function RosterStatsDeep({ st, leaveBy }) {
  if (!st) return null;
  const top = [...st.per].filter((p) => p.away || p.wo).sort((a, b) => b.away - a.away || b.wo - a.wo).slice(0, 10)
    .map((p) => ({ ...p, label: `${p.name} (${p.code})` }));
  const adjPct = st.leaveDays ? Math.round((st.adj / st.leaveDays) * 100) : 0;
  const mfPct = st.leaveDays ? Math.round((st.monFri / st.leaveDays) * 100) : 0;
  const issueRows = ISSUE_KINDS.map(([k, label]) => ({ label, n: st.issueKinds[k] }));
  const usedTypes = st.typeRows.filter((t) => t.cur).map((t) => t.code);
  const cols = [
    { key: "name", label: "พนักงาน", value: (p) => p.name, render: (p) => <span><b>{p.name}</b> <span className="muted small">{p.code}{p.team ? ` · ${p.team}` : ""}</span></span> },
    { key: "off", label: "วันหยุด", num: true },
    { key: "leave", label: "ลาเต็มวัน", num: true },
    { key: "half", label: "ลาครึ่งวัน", num: true },
    ...usedTypes.filter((c) => !leaveBy[c]?.is_day_off).map((c) => ({ key: "t_" + c, label: leaveBy[c]?.name || c, num: true, value: (p) => p.types[c] || 0, render: (p) => fmt1(p.types[c] || 0), title: `${c} (รวมครึ่งวันเป็น 0.5)` })),
    { key: "wo", label: "ทำงานในวันหยุด", num: true },
    { key: "away", label: "หยุด+ลารวม", num: true, render: (p) => <b>{fmt1(p.away)}</b> },
    { key: "adj", label: "ลาติดวันหยุด", num: true, title: "วันลาเต็มวันที่อยู่ติดวันหยุดก่อนหรือหลัง" },
    { key: "longest", label: "ลาติดกันนานสุด", num: true, render: (p) => (p.longest ? `${p.longest} วัน` : "-") },
    { key: "issues", label: "ผิดกติกา", num: true, render: (p) => (p.issues ? <span className="rs-bad-txt">{p.issues}</span> : "-") },
  ];
  return (
    <div className="rs-deep">
      <div className="rs-title"><BarChart3 size={16} /> <b>วิเคราะห์เชิงลึก</b> <span className="muted small">รูปแบบการหยุดและการลา รายบุคคล ทีม และย้อนหลัง</span></div>
      <div className="rs-grid-3">
        <Card title="รูปแบบตามวันในสัปดาห์" sub="เฉลี่ยคนต่อวัน (หยุด / ลา / WO)">
          <ResponsiveContainer width="100%" height={230}>
            <BarChart data={st.dowRows} margin={{ top: 8, right: 8, left: -18, bottom: 0 }} barGap={2}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="dow" tick={{ fontSize: 12, fill: "#344054" }} tickLine={false} axisLine={{ stroke: "#D0D5DD" }} />
              <YAxis tick={TICK} tickLine={false} axisLine={false} />
              <Tooltip contentStyle={ttStyle} labelFormatter={(l, p) => (p?.[0] ? `วัน${l} (${p[0].payload.n} วันในเดือนนี้)` : l)} formatter={(v, n) => [`${fmt1(v)} คน/วัน`, n]} />
              <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="off" name="วันหยุด" fill={RS_COLORS.off} radius={[4, 4, 0, 0]} isAnimationActive={false} />
              <Bar dataKey="leave" name="ลา" fill={RS_COLORS.leave} radius={[4, 4, 0, 0]} isAnimationActive={false} />
              <Bar dataKey="wo" name="WO" fill={RS_COLORS.wo} radius={[4, 4, 0, 0]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </Card>
        <Card title="แนวโน้ม 6 เดือน" sub="เฉลี่ยวันต่อคน (พนักงานในทีมที่เลือกตอนนี้)">
          <ResponsiveContainer width="100%" height={230}>
            <LineChart data={st.trend} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="label" tick={TICK} tickLine={false} axisLine={{ stroke: "#D0D5DD" }} />
              <YAxis tick={TICK} tickLine={false} axisLine={false} />
              <Tooltip contentStyle={ttStyle} formatter={(v, n) => [`${fmt1(v)} วัน/คน`, n]} />
              <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
              <Line dataKey="off" name="วันหยุด" stroke={RS_COLORS.off} strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
              <Line dataKey="leave" name="ลา" stroke={RS_COLORS.leave} strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
              <Line dataKey="wo" name="WO" stroke={RS_COLORS.wo} strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </Card>
        <Card title="เทียบทุกทีม เดือนนี้" sub="เฉลี่ยวันต่อคน">
          {st.teamRows.length ? (
            <ResponsiveContainer width="100%" height={230}>
              <BarChart data={st.teamRows} margin={{ top: 8, right: 8, left: -18, bottom: 0 }} barGap={2}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="team" tick={{ fontSize: 12, fill: "#344054" }} tickLine={false} axisLine={{ stroke: "#D0D5DD" }} />
                <YAxis tick={TICK} tickLine={false} axisLine={false} />
                <Tooltip contentStyle={ttStyle} labelFormatter={(l, p) => (p?.[0] ? `${p[0].payload.name} · ${p[0].payload.n} คน` : l)} formatter={(v, n) => [`${fmt1(v)} วัน/คน`, n]} />
                <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="off" name="วันหยุด" fill={RS_COLORS.off} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="leave" name="ลา" fill={RS_COLORS.leave} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="wo" name="WO" fill={RS_COLORS.wo} radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          ) : <Empty />}
        </Card>
      </div>
      <div className="rs-grid-21">
        <Card title="หยุด / ลา มากสุด 10 อันดับ" sub="คน-วันเดือนนี้ · ตารางเต็มทุกคนอยู่ด้านล่าง">
          {top.length ? (
            <ResponsiveContainer width="100%" height={Math.max(180, top.length * 30 + 50)}>
              <BarChart data={top} layout="vertical" margin={{ top: 0, right: 16, left: 4, bottom: 0 }}>
                <CartesianGrid stroke={GRID} horizontal={false} />
                <XAxis type="number" tick={TICK} allowDecimals={false} tickLine={false} axisLine={false} />
                <YAxis type="category" dataKey="label" width={150} tick={{ fontSize: 12, fill: "#344054" }} tickLine={false} axisLine={false} />
                <Tooltip contentStyle={ttStyle} formatter={(v, n) => [`${v} ${n === "ลาครึ่งวัน" ? "ครั้ง" : "วัน"}`, n]} />
                <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                {SERIES.map(([k, label], i) => <Bar key={k} dataKey={k} name={label} stackId="p" fill={RS_COLORS[k]} stroke="#fff" strokeWidth={1} radius={i === SERIES.length - 1 ? [0, 4, 4, 0] : 0} barSize={14} isAnimationActive={false} />)}
              </BarChart>
            </ResponsiveContainer>
          ) : <Empty />}
        </Card>
        <div className="rs-stack">
          <Card title="ลาติดวันหยุด / วันจันทร์-ศุกร์" sub={`จากวันลาเต็มวัน ${st.leaveDays} วัน`}>
            {st.leaveDays ? (
              <div className="rs-bars">
                <div><span>ลาติดวันหยุด (ก่อนหรือหลัง)</span><b>{st.adj} วัน · {adjPct}%</b><div className="rs-track"><i style={{ width: adjPct + "%", background: RS_COLORS.leave }} /></div></div>
                <div><span>ลาวันจันทร์หรือวันศุกร์</span><b>{st.monFri} วัน · {mfPct}%</b><div className="rs-track"><i style={{ width: mfPct + "%", background: RS_COLORS.leave }} /></div></div>
              </div>
            ) : <Empty text="เดือนนี้ยังไม่มีวันลาเต็มวัน" />}
          </Card>
          <Card title="ผิดกติกาวันหยุด แยกประเภท" sub={`${st.issueTotal} จุด`}>
            <div className="rs-bars">
              {issueRows.map((x) => { const w = st.issueTotal ? Math.round((x.n / st.issueTotal) * 100) : 0; return (
                <div key={x.label}><span>{x.label}</span><b>{x.n}</b><div className="rs-track"><i style={{ width: w + "%", background: "#dc3c3d" }} /></div></div>); })}
            </div>
          </Card>
          <Card title="คำขอจากพนักงาน (คาบเกี่ยวเดือนนี้)" sub={`${st.reqTotal} รายการ${st.medLead != null ? ` · ขอลาล่วงหน้ากลาง ${st.medLead} วัน` : ""}`}>
            {st.reqTotal ? (
              <>
                <div className="rs-chips">{st.reqStatus.map((x) => <span key={x.k} className="rs-chip"><i style={{ background: x.color }} />{x.label} <b>{x.n}</b></span>)}</div>
                <div className="rs-chips">{st.reqKinds.map((x) => <span key={x.label} className="rs-chip">{x.label} <b>{x.n}</b></span>)}</div>
                <div className="rs-bars">
                  {st.leadBuckets.map((x) => { const all = st.leadBuckets.reduce((a, b) => a + b.n, 0) || 1, w = Math.round((x.n / all) * 100); return (
                    <div key={x.label}><span>ขอลา {x.label}</span><b>{x.n}</b><div className="rs-track"><i style={{ width: w + "%", background: RS_COLORS.half }} /></div></div>); })}
                </div>
              </>
            ) : <Empty text="ยังไม่มีคำขอในเดือนนี้" />}
          </Card>
        </div>
      </div>
      <Card title="ตารางรายบุคคล" sub="กดหัวคอลัมน์เพื่อเรียง · ลาครึ่งวันนับ 0.5 ในคอลัมน์ประเภทลาและหยุด+ลารวม">
        <SortTable columns={cols} rows={st.per} initialSort={{ key: "away", dir: -1 }} emptyText="ไม่มีพนักงานในทีมนี้" />
      </Card>
    </div>
  );
}
