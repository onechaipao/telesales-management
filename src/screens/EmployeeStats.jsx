// สถิติพนักงาน (หน้าพนักงาน): จำนวนคนแต่ละทีม คนใหม่/คนเดิม อายุงาน และเข้า-ออกรายเดือน
import { useMemo } from "react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from "recharts";
import { todayIso } from "../lib/helpers";

const NEW_DAYS = 90;
const TH_M = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5);
const BUCKETS = [["< 1 เดือน", 30], ["1–3 เดือน", 90], ["3–6 เดือน", 182], ["6–12 เดือน", 365], ["1–2 ปี", 730], ["2 ปีขึ้นไป", Infinity]];
const C_NEW = "#14B8A6", C_OLD = "#0F4C5C", C_IN = "#0F766E", C_OUT = "#E5484D";

export default function EmployeeStats({ employees, statuses, teamFilter }) {
  const s = useMemo(() => {
    const t = todayIso(), active = new Set(statuses.filter((x) => x.is_active).map((x) => x.name));
    const pool = employees.filter((e) => !teamFilter || e.team === teamFilter);
    const cur = pool.filter((e) => active.has(e.status));
    const tenure = (e) => (e.start_date ? daysBetween(e.start_date, t) : null);
    const isNew = (e) => tenure(e) != null && tenure(e) < NEW_DAYS;
    const teams = {};
    for (const e of cur) { const k = e.team || "ไม่ระบุทีม"; teams[k] = teams[k] || { team: k, ใหม่: 0, เดิม: 0 }; teams[k][isNew(e) ? "ใหม่" : "เดิม"]++; }
    const buckets = BUCKETS.map(([label]) => ({ label, คน: 0 }));
    let noStart = 0, sum = 0, n = 0;
    for (const e of cur) {
      const d = tenure(e); if (d == null) { noStart++; continue; }
      sum += d; n++; buckets[BUCKETS.findIndex(([, max]) => d < max)].คน++;
    }
    // เข้า-ออก 6 เดือนล่าสุด
    const now = new Date(t), months = [];
    for (let i = 5; i >= 0; i--) { const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)); months.push({ key: d.toISOString().slice(0, 7), label: `${TH_M[d.getUTCMonth()]} ${String(d.getUTCFullYear() + 543).slice(2)}`, เข้าใหม่: 0, ลาออก: 0 }); }
    const mBy = Object.fromEntries(months.map((m) => [m.key, m]));
    for (const e of pool) {
      if (e.start_date && mBy[e.start_date.slice(0, 7)]) mBy[e.start_date.slice(0, 7)].เข้าใหม่++;
      if (e.end_date && !active.has(e.status) && mBy[e.end_date.slice(0, 7)]) mBy[e.end_date.slice(0, 7)].ลาออก++;
    }
    const left6 = months.reduce((x, m) => x + m.ลาออก, 0);
    const byStatus = {}; for (const e of cur) byStatus[e.status] = (byStatus[e.status] || 0) + 1;
    return { cur: cur.length, nNew: cur.filter(isNew).length, avg: n ? sum / n : null, noStart, teams: Object.values(teams).sort((a, b) => String(a.team).localeCompare(b.team)),
      buckets, months, left6, joined6: months.reduce((x, m) => x + m.เข้าใหม่, 0), byStatus };
  }, [employees, statuses, teamFilter]);
  const avgTxt = s.avg == null ? "–" : s.avg >= 365 ? `${(s.avg / 365).toFixed(1)} ปี` : `${Math.round(s.avg / 30)} เดือน`;
  const tip = { contentStyle: { borderRadius: 10, fontSize: 12.5 } };
  return (
    <div className="emp-stats">
      <div className="sx-tiles">
        <div className="sx-tile"><span>พนักงานปัจจุบัน{teamFilter ? ` · ทีม ${teamFilter}` : ""}</span><b>{s.cur} คน</b>
          <small>{Object.entries(s.byStatus).map(([k, v]) => `${k} ${v}`).join(" · ") || "–"}</small></div>
        <div className="sx-tile"><span>คนใหม่ (เริ่มงานไม่ถึง {NEW_DAYS} วัน)</span><b>{s.nNew} คน</b><small>{s.cur ? `${Math.round((s.nNew / s.cur) * 100)}% ของทั้งหมด` : ""}</small></div>
        <div className="sx-tile"><span>อายุงานเฉลี่ย</span><b>{avgTxt}</b><small>{s.noStart ? `${s.noStart} คนยังไม่ใส่วันเริ่มงาน` : "นับจากวันที่เริ่มงาน"}</small></div>
        <div className="sx-tile"><span>เข้า / ออก 6 เดือนล่าสุด</span><b><span style={{ color: C_IN }}>+{s.joined6}</span> / <span style={{ color: C_OUT }}>−{s.left6}</span></b><small>นับจากวันเริ่มงานและวันสิ้นสุด</small></div>
      </div>
      <div className="emp-charts">
        <div className="card"><h4>จำนวนคนแต่ละทีม (ใหม่ / เดิม)</h4>
          <ResponsiveContainer width="100%" height={210}><BarChart data={s.teams} margin={{ left: -18, right: 6 }}>
            <CartesianGrid stroke="#EEF0F3" vertical={false} /><XAxis dataKey="team" tick={{ fontSize: 12 }} /><YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
            <Tooltip {...tip} cursor={{ fill: "#F2F4F7" }} /><Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
            <Bar isAnimationActive={false} dataKey="เดิม" stackId="a" fill={C_OLD} maxBarSize={44} />
            <Bar isAnimationActive={false} dataKey="ใหม่" stackId="a" fill={C_NEW} radius={[4, 4, 0, 0]} maxBarSize={44} />
          </BarChart></ResponsiveContainer></div>
        <div className="card"><h4>อายุงาน</h4>
          <ResponsiveContainer width="100%" height={210}><BarChart data={s.buckets} margin={{ left: -18, right: 6 }}>
            <CartesianGrid stroke="#EEF0F3" vertical={false} /><XAxis dataKey="label" tick={{ fontSize: 11 }} interval={0} /><YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
            <Tooltip {...tip} cursor={{ fill: "#F2F4F7" }} formatter={(v) => [`${v} คน`, "จำนวน"]} />
            <Bar isAnimationActive={false} dataKey="คน" fill={C_OLD} radius={[4, 4, 0, 0]} maxBarSize={40} />
          </BarChart></ResponsiveContainer></div>
        <div className="card"><h4>เข้าใหม่ / ลาออก รายเดือน</h4>
          <ResponsiveContainer width="100%" height={210}><BarChart data={s.months} margin={{ left: -18, right: 6 }}>
            <CartesianGrid stroke="#EEF0F3" vertical={false} /><XAxis dataKey="label" tick={{ fontSize: 11 }} /><YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
            <Tooltip {...tip} cursor={{ fill: "#F2F4F7" }} /><Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
            <Bar isAnimationActive={false} dataKey="เข้าใหม่" fill={C_IN} radius={[4, 4, 0, 0]} maxBarSize={22} />
            <Bar isAnimationActive={false} dataKey="ลาออก" fill={C_OUT} radius={[4, 4, 0, 0]} maxBarSize={22} />
          </BarChart></ResponsiveContainer></div>
      </div>
    </div>
  );
}
