// ติดตามลีดวันนี้ (ผู้ใช้ภายใน): รายคน · คืนลีดค้างตอนนี้ (ซุป) · ประวัตินำเข้าอยู่ที่หน้านำเข้าลีด
import { useState, useEffect, useCallback } from "react";
import { RotateCcw, RefreshCw } from "lucide-react";
import { PageHead, Kpi, Modal } from "../ui";
import SortTable from "../components/SortTable";
import { PersonLeadDeep } from "./LeadDeep";
import LeadProducts from "./LeadProducts";
import { LEAD_METRICS, dur } from "../lib/leadCoach";
import { todayIso, addDays } from "../lib/helpers";
import { thb } from "../lib/helpers";

export default function LeadTrack({ app }) {
  const { supabase, fail, flash, perms } = app;
  const teams = (app.m.teams || []).filter((t) => t.code !== "P");
  const [team, setTeam] = useState("C");
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState("");
  const [open, setOpen] = useState(null);
  const [range, setRange] = useState(7);
  const [deep, setDeep] = useState(null);
  const loadDeep = useCallback(async () => {
    const t = todayIso();
    const r = await supabase.rpc("lead_stats_team", { p_team: team, p_from: addDays(t, -range + 1), p_to: t });
    if (r.error) return fail("โหลดสถิติลีดเชิงลึกไม่ได้: " + r.error.message);
    setDeep(r.data?.rows || []);
  }, [supabase, team, range, fail]);
  useEffect(() => { setDeep(null); loadDeep(); const i = setInterval(() => { if (!document.hidden) loadDeep(); }, 60000); return () => clearInterval(i); }, [loadDeep]);

  const load = useCallback(async () => {
    const t = await supabase.rpc("lead_track", { p_team: team });
    if (t.error) return fail("โหลดการติดตามไม่ได้: " + t.error.message);
    setRows(t.data || []);
  }, [supabase, team, fail]);
  useEffect(() => { setRows(null); load(); }, [load]);

  const autoReturn = async () => {
    if (!window.confirm("คืนลีดที่มอบไปแล้วแต่ยังไม่มีผลการโทรเกินจำนวนวันที่ตั้งไว้ (ทุกทีม) กลับเข้าคลังตอนนี้?")) return;
    setBusy("ret"); const { data, error } = await supabase.rpc("lead_auto_return_now"); setBusy("");
    if (error) return fail(error.message); flash(`คืนเข้าคลัง ${thb(data)} ลีด`); load();
  };

  const sum = (k) => (rows || []).reduce((s, r) => s + +r[k], 0);
  const cols = [
    { key: "nickname", label: "พนักงาน", value: (r) => r.nickname, render: (r) => <><b>{r.nickname}</b> <span className="muted small">{r.emp_code}</span></> },
    { key: "hold", label: "ในมือ", num: true, value: (r) => r.hold },
    { key: "untouched", label: "ยังไม่โทร", num: true, value: (r) => r.untouched },
    { key: "stale", label: "ค้างเกินกำหนด", num: true, value: (r) => r.stale, render: (r) => (r.stale ? <b style={{ color: "#B42318" }}>{thb(r.stale)}</b> : "—") },
    { key: "cb_due", label: "นัดโทรถึงวันนี้", num: true, value: (r) => r.cb_due, render: (r) => (r.cb_due ? thb(r.cb_due) : "—") },
    { key: "touched_today", label: "บันทึกผลวันนี้", num: true, value: (r) => r.touched_today },
    { key: "closed_today", label: "ปิดวันนี้", num: true, value: (r) => r.closed_today },
    { key: "sold_today", label: "ขายได้วันนี้", num: true, value: (r) => r.sold_today },
    { key: "sales_today", label: "ยอดขายวันนี้", num: true, value: (r) => +r.sales_today, render: (r) => (+r.sales_today ? "฿" + thb(r.sales_today) : "—") },
  ];
  const mcol = (k) => ({ key: k, label: LEAD_METRICS[k].label, num: true, value: (r) => (r[k] == null ? null : +r[k]), render: (r) => LEAD_METRICS[k].fmt(r[k]) });
  const deepCols = [
    { key: "nickname", label: "พนักงาน", value: (r) => r.nickname, render: (r) => <><b>{r.nickname}</b> <span className="muted small">{r.emp_code}</span></> },
    { key: "calls", label: "สาย", num: true, value: (r) => +r.calls }, { key: "leads_called", label: "ลีดที่โทร", num: true, value: (r) => +r.leads_called },
    { key: "orders", label: "ออเดอร์", num: true, value: (r) => +r.orders },
    { key: "sales", label: "ยอด", num: true, value: (r) => +r.sales, render: (r) => "฿" + thb(r.sales) },
    mcol("contact_rate"), mcol("conv"), mcol("call_cover"),
    { key: "fc_med_min", label: "ถึงสายแรก (ค่ากลาง)", num: true, value: (r) => (r.fc_med_min == null ? null : +r.fc_med_min), render: (r) => dur(r.fc_med_min) },
    mcol("fc_1h_pct"), mcol("attempts"), mcol("cb_kept_pct"), mcol("upt"), mcol("promo_share"),
    { key: "last_call_at", label: "โทรล่าสุด", value: (r) => r.last_call_at || "", render: (r) => (r.last_call_at ? new Date(r.last_call_at).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" }) : "—") },
  ];
  return (
    <div>
      <PageHead title="ติดตามลีดวันนี้" sub="รายคน นับตามเวลาไทย · ค้างเกินกำหนด = มอบไปแล้วยังไม่มีผลการโทรเกินจำนวนวัน &quot;คืนลีดอัตโนมัติ&quot; ของทีม (ระบบคืนให้ทุกคืน 00:05)">
        <select aria-label="ทีม" value={team} onChange={(e) => setTeam(e.target.value)}>{teams.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select>
        <button className="btn-secondary" onClick={() => { load(); loadDeep(); }}><RefreshCw size={14} /> โหลดใหม่</button>
        {perms.manageLeads && <button className="btn-secondary" onClick={autoReturn} disabled={!!busy}><RotateCcw size={14} /> {busy === "ret" ? "กำลังคืน…" : "คืนลีดค้างตอนนี้"}</button>}
      </PageHead>
      <div className="kpi-row" style={{ marginBottom: 14 }}>
        <Kpi label="ในมือพนักงาน" value={thb(sum("hold"))} sub={`ยังไม่โทร ${thb(sum("untouched"))}`} />
        <Kpi label="บันทึกผลวันนี้" value={thb(sum("touched_today"))} sub={`ปิดแล้ว ${thb(sum("closed_today"))}`} />
        <Kpi label="ขายได้วันนี้" value={thb(sum("sold_today"))} sub={"฿" + thb(sum("sales_today"))} tone="jade" />
        <Kpi label="ค้างเกินกำหนด" value={thb(sum("stale"))} tone={sum("stale") ? "coral" : "ink"} sub={`นัดโทรถึงวันนี้ ${thb(sum("cb_due"))}`} />
      </div>
      <section className="card" style={{ padding: 0, overflowX: "auto" }}>
        {!rows ? <div className="muted" style={{ padding: 16 }}>กำลังโหลด…</div> : <SortTable columns={cols} rows={rows} rowKey={(r) => r.employee_id} initialSort={{ key: "hold", dir: -1 }} minWidth={900} emptyText="ทีมนี้ยังไม่มีพนักงาน" onRowClick={(r) => setOpen(r)} />}
      </section>
      <section className="card" style={{ padding: 0, overflowX: "auto", marginTop: 14 }}>
        <div className="stk-sec"><h4>สถิติการจัดการลีดเชิงลึกรายคน</h4>
          <div className="seg">{[[1, "วันนี้"], [7, "7 วัน"], [30, "30 วัน"], [90, "90 วัน"]].map(([v, l]) => <button key={v} type="button" className={"seg-btn" + (range === v ? " on" : "")} onClick={() => setRange(v)}>{l}</button>)}</div>
          <span className="muted small">อัปเดตเองทุก 1 นาที · กดแถวเพื่อดูเชิงลึกและคำแนะนำของคนนั้น</span></div>
        {!deep ? <div className="muted" style={{ padding: 16 }}>กำลังโหลด…</div> : <SortTable columns={deepCols} rows={deep} rowKey={(r) => r.employee_id} initialSort={{ key: "calls", dir: -1 }} minWidth={1300} emptyText="ทีมนี้ยังไม่มีพนักงาน" onRowClick={(r) => setOpen(r)} />}
      </section>
      <section style={{ marginTop: 14 }}><LeadProducts supabase={supabase} team={team} range={Math.max(range, 7)} /></section>
      {open && <Modal wide="xl" title={`วิเคราะห์ลีดเชิงลึก: ${open.nickname} (${open.emp_code})`} onClose={() => setOpen(null)}><PersonLeadDeep supabase={supabase} emp={open.employee_id} name={open.nickname} /></Modal>}
    </div>
  );
}
