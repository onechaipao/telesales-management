// รายงานประจำวัน (แบบชีต Daily Report เดิม): รวม → ทีม → รายคน
// ลีด (สด): Actual Orders Basket Total Lead Total Call Contactable %Contact Success Rate Utilization · เป้า: Target Count Down %Achieve
// Telesale performance (หลังนำเข้า): Answer Call, Talk Time/Hr, Avg Talk Time/Call · ตารางวันหยุด: OFF / ลา
import { useState, useEffect, useMemo } from "react";
import { Download, ChevronLeft, ChevronRight, Tv } from "lucide-react";
import DailyTV from "./DailyTV";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from "recharts";
import { PageHead } from "../ui";
import { thb, todayIso, addDays, fmtDateDow, errText } from "../lib/helpers";
import { downloadXlsx } from "../lib/io";

const pct = (a, b) => (b ? a / b : null);
const P = (v) => (v == null ? "" : `${(v * 100).toFixed(2)}%`);
const N = (v, d = 0) => (v == null || Number.isNaN(v) ? "" : Number(v).toLocaleString("th-TH", { maximumFractionDigits: d, minimumFractionDigits: d }));
const OFFS = new Set(["OFF", "EXOFF", "PH"]);

function agg(rows) {
  const s = (k) => rows.reduce((x, r) => x + (+r[k] || 0), 0);
  const working = rows.filter((r) => !r.leave), withTls = rows.filter((r) => r.answered != null);
  const a = { people: working.length, nLeave: rows.filter((r) => r.leave && !OFFS.has(r.leave)).length, off: rows.filter((r) => OFFS.has(r.leave)).length,
    amt: s("amt"), orders: s("orders"), target: s("target"), held: s("held"), called: s("called"), contact: s("contact"), answered: s("answered"), talk_hours: s("talk_hours") };
  // แถวรวม/ทีม: Talk Time/Hr = เฉลี่ยต่อคน (แบบชีตเดิม)
  return { ...a, ...calc(a), talk_hours: withTls.length ? a.talk_hours / withTls.length : null, avgPerAgent: a.people ? a.amt / a.people : null };
}
function calc(r) {
  return { gap: r.target ? (+r.amt || 0) - r.target : null, ach: pct(+r.amt || 0, r.target), basket: pct(+r.amt || 0, r.orders), success: pct(r.orders, r.contact),
    util: pct(r.called, r.held), pContact: pct(r.contact, r.called), talkPerCall: r.answered ? (r.talk_hours * 60) / r.answered : null };
}

export default function DailyReport({ app }) {
  const { supabase, m } = app;
  const [d, setD] = useState(todayIso());
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState("");
  const [tv, setTv] = useState(() => location.hash === "#tv");
  useEffect(() => { setRows(null); supabase.rpc("daily_report", { p_date: d }).then(({ data, error }) => (error ? setErr(errText(error)) : (setErr(""), setRows(data || [])))); }, [d]);
  const teams = useMemo(() => [...new Set((rows || []).map((r) => r.team))].sort(), [rows]);
  const leaveName = (c) => m.leaves.find((l) => l.code === c)?.name || c;
  const total = useMemo(() => (rows ? agg(rows) : null), [rows]);
  const byTeam = useMemo(() => Object.fromEntries(teams.map((t) => [t, agg(rows.filter((r) => r.team === t))])), [rows, teams]);
  const tlsMissing = rows && !rows.some((r) => r.answered != null);
  const exportXlsx = () => {
    const head = ["TLS Code", "ชื่อเล่น", "ทีม", "Actual", "Orders", "Target", "Count Down", "% Achieve", "Basket", "Total Lead", "Total Call", "Utilization", "Contactable", "%Contact", "Success Rate", "Answer Call", "Talk Time/Hr.", "Avg.Talk Time/Min"];
    const line = (code, name, team, r) => [code, name, team, r.leave ? leaveName(r.leave) : +r.amt || 0, r.orders, r.target ?? "", r.gap ?? "", r.ach ?? "", r.basket ?? "", r.held, r.called, r.util ?? "", r.contact, r.pContact ?? "", r.success ?? "", r.answered ?? "", r.talk_hours ?? "", r.talkPerCall ?? ""];
    downloadXlsx(`Daily Report ${d}.xlsx`, [{ name: "Daily Report", aoa: [[`ยอดขายวันที่ ${d}`], head, line("รวม", "", "", total), ...teams.map((t) => line(`ทีม ${t}`, "", t, byTeam[t])),
      [], ...rows.map((r) => line(r.emp_code, r.nickname, r.team, { ...r, ...calc(r) }))] }]);
  };
  const chart = teams.map((t) => ({ team: `ทีม ${t}`, ยอดขาย: byTeam[t].amt, เป้า: byTeam[t].target }));
  const Row = ({ label, r, cls, sub }) => (
    <tr className={cls}>
      <td>{label}{sub && <div className="muted small">{sub}</div>}</td>
      <td className="num">{r.leave ? <b className={OFFS.has(r.leave) ? "dr-off" : "dr-leave"}>{r.leave}</b> : `฿${thb(r.amt || 0)}`}</td>
      <td className="num">{N(r.orders)}</td><td className="num">{r.target ? `฿${thb(r.target)}` : ""}</td>
      <td className="num" style={{ color: r.gap == null ? undefined : r.gap >= 0 ? "#0F766E" : "#B42318" }}>{r.gap == null ? "" : thb(r.gap)}</td>
      <td className="num"><b>{P(r.ach)}</b></td><td className="num">{N(r.basket)}</td>
      <td className="num dr-lead">{N(r.held)}</td><td className="num dr-lead">{N(r.called)}</td><td className="num dr-lead">{P(r.util)}</td>
      <td className="num dr-lead">{N(r.contact)}</td><td className="num dr-lead">{P(r.pContact)}</td><td className="num dr-lead">{P(r.success)}</td>
      <td className="num dr-tls">{N(r.answered)}</td><td className="num dr-tls">{N(r.talk_hours, 2)}</td><td className="num dr-tls">{N(r.talkPerCall, 2)}</td>
    </tr>
  );
  return (
    <section>
      <PageHead title="รายงานประจำวัน" sub="แบบเดียวกับชีต Daily Report · ยอดและออเดอร์มาจากลีด (อัปเดตทันที ไม่ใช่ยอด BC) · สายและเวลาคุยมาจาก Telesale performance หลังนำเข้า">
        <button className="btn-ghost" aria-label="วันก่อน" onClick={() => setD(addDays(d, -1))}><ChevronLeft size={16} /></button>
        <input type="date" value={d} onChange={(e) => e.target.value && setD(e.target.value)} aria-label="วันที่" />
        <button className="btn-ghost" aria-label="วันถัดไป" onClick={() => setD(addDays(d, 1))}><ChevronRight size={16} /></button>
        <button className="btn-secondary" disabled={!rows?.length} onClick={exportXlsx}><Download size={15} /> ส่งออก Excel</button>
        <button className="btn-primary" onClick={() => setTv(true)}><Tv size={15} /> เปิดจอทีวี</button>
      </PageHead>
      {err ? <div className="banner-error">{err}</div> : !rows ? <p className="muted">กำลังโหลด…</p> : <>
        <div className="dr-top">
          <div className="sx-tiles">
            <div className="sx-tile"><span>ยอดจากลีด · {fmtDateDow(d)}</span><b>฿{thb(total.amt)}</b><small>{total.target ? `เป้า ฿${thb(total.target)} · ${P(total.ach)}` : "ยังไม่มีเป้าของวันนี้"}</small></div>
            <div className="sx-tile"><span>ออเดอร์ / Basket</span><b>{N(total.orders)}</b><small>Basket ฿{N(total.basket)} · เฉลี่ยต่อคน ฿{N(total.avgPerAgent)}</small></div>
            <div className="sx-tile"><span>คนทำงาน / หยุด / ลา</span><b>{total.people} / {total.off} / {total.nLeave}</b><small>ตามตารางวันหยุด</small></div>
            <div className="sx-tile"><span>โทร / ติดต่อได้ / ขายได้</span><b>{N(total.called)} / {N(total.contact)} / {N(total.orders)}</b><small>%Contact {P(total.pContact)} · Success {P(total.success)}</small></div>
          </div>
          <div className="card"><h4>ยอดเทียบเป้า รายทีม</h4>
            <ResponsiveContainer width="100%" height={170}><BarChart data={chart} margin={{ left: 0, right: 6 }}>
              <CartesianGrid stroke="#EEF0F3" vertical={false} /><XAxis dataKey="team" tick={{ fontSize: 12 }} /><YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `${Math.round(v / 1000)}k`} width={36} />
              <Tooltip formatter={(v, n) => [`฿${thb(v)}`, n]} cursor={{ fill: "#F2F4F7" }} /><Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="เป้า" fill="#D0D5DD" isAnimationActive={false} radius={[4, 4, 0, 0]} maxBarSize={30} />
              <Bar dataKey="ยอดขาย" fill="#0F766E" isAnimationActive={false} radius={[4, 4, 0, 0]} maxBarSize={30} />
            </BarChart></ResponsiveContainer></div>
        </div>
        {tlsMissing && <div className="banner-warn">ยังไม่มีข้อมูล Telesale performance ของวันนี้ (สายที่รับ เวลาคุย) · จะขึ้นหลังนำเข้า</div>}
        <div className="card no-pad"><div className="preview-scroll"><table className="rp-tbl dr-tbl">
          <thead>
            <tr className="dr-groups"><th colSpan={7}>ยอดขาย</th><th colSpan={6} className="dr-lead">Lead Performance</th><th colSpan={3} className="dr-tls">Dtac Onecall</th></tr>
            <tr><th>TLS</th><th className="num">Actual</th><th className="num">Orders</th><th className="num">Target</th><th className="num">Count Down</th><th className="num">% Achieve</th><th className="num">Basket</th>
              <th className="num dr-lead">Total Lead</th><th className="num dr-lead">Total Call</th><th className="num dr-lead">Utilization</th><th className="num dr-lead">Contactable</th><th className="num dr-lead">%Contact</th><th className="num dr-lead">Success Rate</th>
              <th className="num dr-tls">Answer Call</th><th className="num dr-tls">Talk Time/Hr.</th><th className="num dr-tls">Avg.Talk/Call (นาที)</th></tr>
          </thead>
          <tbody>
            <Row label={<b>รวม</b>} sub={`${total.people} คนทำงาน`} r={total} cls="dr-total" />
            {teams.map((t) => <Row key={t} label={<b>ทีม {t}</b>} sub={`${byTeam[t].people} คน · หยุด ${byTeam[t].off} · ลา ${byTeam[t].nLeave}`} r={byTeam[t]} cls={`dr-team dr-t-${t}`} />)}
            {teams.map((t) => rows.filter((r) => r.team === t).map((r) => <Row key={r.employee_id} label={<span><span className="mono">{r.emp_code}</span> {r.nickname}</span>} r={{ ...r, ...calc(r) }} cls={`dr-t-${t}`} />))}
          </tbody>
        </table></div></div>
        <p className="muted small">Total Lead = ลีดในมือวันนั้น · Total Call = ลีดที่บันทึกผลวันนั้น · Contactable = ผลที่ไม่ใช่ไม่รับสาย/ไม่มีสัญญาณ · Success Rate = ออเดอร์ ÷ ติดต่อได้ · Utilization = โทร ÷ ลีดในมือ</p>
      </>}
      {tv && <DailyTV supabase={supabase} date={d} onClose={() => { setTv(false); if (location.hash === "#tv") history.replaceState(null, "", location.pathname + location.search); }} />}
    </section>
  );
}
