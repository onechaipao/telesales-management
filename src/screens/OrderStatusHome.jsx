// สถานะออเดอร์บนหน้าแรก (ผู้ดูแล: ภาพรวมผลงาน · พนักงาน: หน้าหลัก) · ใช้ returns_daily_stats เดิม
// พนักงานได้เฉพาะของตัวเอง (RPC บังคับ) · ผู้ดูแลตามทีมที่เลือก · เดือนเดียว
import { useState, useEffect, useMemo } from "react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Cell } from "recharts";
import { Package } from "lucide-react";
import { thb, addDays, monthStart } from "../lib/helpers";
import { returnsDailyStats, statusOf } from "./SalesAnalytics";

const ST = [["dl", "จัดส่งสำเร็จ", "#0E8A6A"], ["tr", "อยู่ระหว่างขนส่ง", "#3E7CB1"], ["rt", "ตีกลับ", "#B8791F"], ["cn", "ยกเลิก", "#667085"]];
const MON = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
const money = (v) => (v == null || !Number.isFinite(v) ? "—" : `฿${thb(Math.round(v))}`);
const pc = (v) => (v == null || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(1)}%`);
const dl = (s) => `${+s.slice(8)}/${+s.slice(5, 7)}`;
const monEnd = (m) => addDays(monthStart(addDays(m, 32)), -1);

// from = วันที่ 1 ของเดือน · fallback: เดือนนี้ยังไม่มีข้อมูล ให้แสดงเดือนล่าสุดที่มีข้อมูลแทน (หน้าพนักงาน)
export default function OrderStatusHome({ supabase, from, team = "", fallback = false, onMore, moreLabel = "ดูละเอียดในวิเคราะห์เชิงลึก →" }) {
  const [rng, setRng] = useState(from);
  const [rd, setRd] = useState(null);
  const [by, setBy] = useState("o");
  useEffect(() => { setRng(from); }, [from]);
  useEffect(() => {
    let live = true; setRd(null);
    supabase.rpc("returns_daily_stats", { p_from: rng, p_to: monEnd(rng), p_team: team || null, p_emp: null }).then(({ data, error }) => {
      if (!live) return;
      const d = error ? { days: [], err: true } : data || { days: [] };
      const ld = d.last_date;
      if (fallback && rng === from && ld && ld < rng && !(d.days || []).some((x) => x.d >= rng)) { setRng(monthStart(ld)); return; }
      setRd(d);
    });
    return () => { live = false; };
  }, [supabase, rng, team, fallback, from]);
  const R = useMemo(() => (rd ? returnsDailyStats(rd, rng, monEnd(rng)) : null), [rd, rng]);
  const T = useMemo(() => (R ? statusOf(R) : null), [R]);
  const mLabel = `${MON[+rng.slice(5, 7) - 1]} ${+rng.slice(0, 4) + 543}`;
  const head = <div className="card-head-row"><h4 style={{ margin: 0 }}><Package size={16} style={{ verticalAlign: -3 }} /> สถานะออเดอร์ {mLabel}{rng !== from ? " (ข้อมูลล่าสุด)" : ""}</h4>
    <span className="muted small">{R?.lastD ? `จาก BC ข้อมูลถึง ${dl(R.lastD)} · นับตามวันที่สั่งซื้อ` : ""}</span>
    {onMore && <button type="button" className="btn-link" onClick={onMore}>{moreLabel}</button>}</div>;
  if (!rd) return <div className="card os-home">{head}<p className="muted">กำลังโหลด…</p></div>;
  if (!R || !T || !T.to) return <div className="card os-home">{head}<p className="muted">{rd.err ? "โหลดข้อมูลสถานะออเดอร์ไม่สำเร็จ" : "ยังไม่มีข้อมูลสถานะออเดอร์ในเดือนนี้ ผู้ดูแลนำเข้าไฟล์ Sales Lines จาก BC ที่เมนู นำเข้าข้อมูล"}</p></div>;
  const bars = R.rows.map((x) => { const s = statusOf(x); return { d: x.d, label: x.label, fresh: x.fresh, ...Object.fromEntries(ST.map(([k]) => [k, (by === "a" ? s.a : s.o)[k]])) }; });
  return (
    <div className="card os-home">
      {head}
      <div className="os-share" aria-label="สัดส่วนออเดอร์ตามสถานะ">{ST.map(([k, l, c]) => (T.po[k] ? <span key={k} title={`${l} ${pc(T.po[k])}`} style={{ width: `${T.po[k] * 100}%`, background: c }} /> : null))}</div>
      <div className="os-tiles">
        <div className="os-tile" style={{ borderTopColor: "#1F2937" }}><span>ออเดอร์ทั้งหมด</span><b>{thb(T.to)}</b><small>{money(T.ta)}</small><small className="muted">รวมทุกสถานะ</small></div>
        {ST.map(([k, l, c]) => <div key={k} className="os-tile" style={{ borderTopColor: c }}><span>{l}</span><b style={{ color: c }}>{thb(T.o[k])}</b><small>{money(T.a[k])}</small>
          <small className="muted">{pc(T.po[k])} ของออเดอร์ · {pc(T.pa[k])} ของยอดเงิน</small></div>)}
      </div>
      <div className="os-chart">
        <div className="os-chart-head"><span className="muted small">รายวัน (แท่งจาง = ภายใน 14 วันล่าสุด ตัวเลขยังเปลี่ยนได้)</span>
          <span className="seg" style={{ margin: 0 }}>{[["o", "ออเดอร์"], ["a", "บาท"]].map(([k, l]) => <button key={k} type="button" className={"seg-btn" + (by === k ? " on" : "")} onClick={() => setBy(k)}>{l}</button>)}</span></div>
        <ResponsiveContainer width="100%" height={170}><BarChart data={bars} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}><CartesianGrid stroke="#EEF0F3" vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 11 }} minTickGap={10} /><YAxis tick={{ fontSize: 11 }} width={by === "a" ? 52 : 36} tickFormatter={(v) => (by === "a" ? (v >= 1000 ? `${Math.round(v / 1000)}k` : v) : thb(v))} />
          <Tooltip formatter={(v) => (by === "a" ? money(v) : `${thb(v)} ออเดอร์`)} labelFormatter={(l, p) => `${l}${p?.[0]?.payload?.fresh ? " (ยังไม่นิ่ง)" : ""}`} />
          {ST.map(([k, l, c]) => <Bar key={k} dataKey={k} name={l} stackId="s" fill={c}>{bars.map((x) => <Cell key={x.d} fillOpacity={x.fresh ? 0.45 : 1} />)}</Bar>)}
        </BarChart></ResponsiveContainer>
      </div>
    </div>
  );
}
