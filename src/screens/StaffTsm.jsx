// TSM แอปพนักงาน: ผลงานของฉัน (คะแนนแบบเดียวกับ Trainer Analysis)
import { useState, useEffect, useMemo } from "react";
import { ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import { thb, todayIso, fmtDateDow } from "../lib/helpers";
import { monthScores } from "../lib/scores";

const money = (v) => `฿${thb(v || 0)}`;
const monthEnd = (m) => { const [y, mm] = m.split("-").map(Number); return new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10); };

export function MyPerformance({ supabase }) {
  const [ym, setYm] = useState(todayIso().slice(0, 7));
  const [rows, setRows] = useState(null);
  const [tg, setTg] = useState([]);
  const [err, setErr] = useState("");
  useEffect(() => {
    setRows(null); setErr("");
    const from = ym + "-01", to = monthEnd(ym);
    Promise.all([supabase.rpc("my_tls_rows", { p_from: from, p_to: to }), supabase.rpc("my_daily_targets", { p_from: from, p_to: to })]).then(([a, b]) => {
      if (a.error) { setErr(a.error.message); setRows([]); return; }
      setRows((a.data || []).map((r) => ({ ...r, employee_id: r.who }))); setTg(b.data || []);
    });
  }, [ym]);
  const all = useMemo(() => (rows ? monthScores(rows, ym + "-01") : []), [rows, ym]);
  const me = all.find((p) => p.employee_id === "me");
  const rank = me ? all.indexOf(me) + 1 : null;
  const mine = (rows || []).filter((r) => r.who === "me");
  const tgSum = tg.reduce((s, t) => s + +t.target, 0), last = mine.reduce((m, r) => (r.work_date > m ? r.work_date : m), "");
  const tgToDate = tg.filter((t) => t.work_date <= (last || ym + "-01")).reduce((s, t) => s + +t.target, 0);
  const tgBy = new Map(tg.map((t) => [t.work_date, +t.target]));
  const daily = mine.filter((r) => r.sales != null || tgBy.has(r.work_date)).sort((a, b) => (a.work_date < b.work_date ? -1 : 1)).map((r) => ({ d: +r.work_date.slice(8), sales: +r.sales || 0, target: tgBy.get(r.work_date) }));
  const median = (k) => { const v = all.map((p) => p[k]).sort((a, b) => a - b); return v.length ? v[v.length >> 1] : 0; };
  const cmp = [["ยอดขาย", "sales", money], ["Conversion", "conversion", (v) => `${(v * 100).toFixed(1)}%`], ["ยอด/ชม.สนทนา", "perHour", money], ["ยอด/ลีด", "perLead", money], ["Basket", "basket", money]];
  return (
    <div className="sx-stack">
      <div className="sx-row"><input type="month" value={ym} onChange={(e) => e.target.value && setYm(e.target.value)} /></div>
      {err && <div className="card coral">{err}</div>}
      {rows && !me && <div className="card muted">ยังไม่มีข้อมูลของคุณในเดือนนี้</div>}
      {me && <>
        <div className="sx-tiles">
          <div className="sx-tile"><span>ยอดขาย</span><b>{money(me.sales)}</b><small>อันดับ {rank} จาก {all.length} คน</small></div>
          <div className="sx-tile"><span>เทียบเป้า</span><b>{tgSum ? `${((me.sales / (tgToDate || tgSum)) * 100).toFixed(0)}%` : "–"}</b><small>{tgSum ? `เป้าทั้งเดือน ${money(tgSum)}` : "ยังไม่ได้ตั้งเป้า"}</small></div>
          <div className="sx-tile"><span>คะแนนผลงาน</span><b>{me.overall.toFixed(1)}</b><small>ศักยภาพ {me.potential.toFixed(1)} · {me.group}</small></div>
          <div className="sx-tile"><span>ควรพัฒนา</span><b style={{ fontSize: 16 }}>{me.gap}</b><small>{me.tip}</small></div>
        </div>
        <div className="card"><h4>ยอดขายรายวัน{tgSum ? " เทียบเป้า" : ""}</h4>
          <ResponsiveContainer width="100%" height={220}><ComposedChart data={daily}><CartesianGrid stroke="#EEF0F3" vertical={false} /><XAxis dataKey="d" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `${Math.round(v / 1000)}k`} /><Tooltip formatter={(v, n) => [money(v), n]} />
            <Bar isAnimationActive={false} dataKey="sales" name="ยอดขาย" fill="#0F766E" radius={[3, 3, 0, 0]} />{tgSum > 0 && <Line isAnimationActive={false} dataKey="target" name="เป้า" stroke="#C98A3A" strokeDasharray="4 3" dot={false} />}</ComposedChart></ResponsiveContainer>
        </div>
        <div className="card"><h4>เทียบกับค่ากลางของทีมทั้งหมด</h4>
          <table className="rp-tbl"><thead><tr><th></th><th className="num">ของฉัน</th><th className="num">ค่ากลาง</th></tr></thead>
            <tbody>{cmp.map(([l, k, f]) => <tr key={k}><td>{l}</td><td className="num"><b style={{ color: me[k] >= median(k) ? "#0F766E" : "#B42318" }}>{f(me[k])}</b></td><td className="num muted">{f(median(k))}</td></tr>)}</tbody></table>
          <p className="muted small">คะแนนคำนวณแบบเดียวกับที่หัวหน้าใช้ (Trainer Analysis) เทียบกับทุกคนในเดือนเดียวกัน</p>
        </div>
      </>}
    </div>
  );
}
