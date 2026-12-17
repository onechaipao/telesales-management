// ติดตามลีดวันนี้ (ผู้ใช้ภายใน): รายคน · คืนลีดค้างตอนนี้ (ซุป) · ชุดนำเข้าล่าสุด + ยกเลิกชุดที่ยังไม่มีใครแตะ (ผู้ดูแล)
import { useState, useEffect, useCallback } from "react";
import { RotateCcw, Trash2, RefreshCw } from "lucide-react";
import { PageHead, Kpi } from "../ui";
import SortTable from "../components/SortTable";
import { thb } from "../lib/helpers";

export default function LeadTrack({ app }) {
  const { supabase, fail, flash, perms } = app;
  const teams = (app.m.teams || []).filter((t) => t.code !== "P");
  const [team, setTeam] = useState("C");
  const [rows, setRows] = useState(null);
  const [batches, setBatches] = useState([]);
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    const [t, b] = await Promise.all([supabase.rpc("lead_track", { p_team: team }), supabase.from("lead_batches").select("*").order("created_at", { ascending: false }).limit(10)]);
    if (t.error) return fail("โหลดการติดตามไม่ได้: " + t.error.message);
    setRows(t.data || []); setBatches(b.data || []);
  }, [supabase, team, fail]);
  useEffect(() => { setRows(null); load(); }, [load]);

  const autoReturn = async () => {
    if (!window.confirm("คืนลีดที่มอบไปแล้วแต่ยังไม่มีผลการโทรเกินจำนวนวันที่ตั้งไว้ (ทุกทีม) กลับเข้าคลังตอนนี้?")) return;
    setBusy("ret"); const { data, error } = await supabase.rpc("lead_auto_return_now"); setBusy("");
    if (error) return fail(error.message); flash(`คืนเข้าคลัง ${thb(data)} ลีด`); load();
  };
  const cancel = async (b) => {
    if (!window.confirm(`ยกเลิกชุดนำเข้า "${b.file_name}"? ลีดและรอบที่มาจากชุดนี้จะถูกลบ ทำได้เฉพาะชุดที่ยังไม่มีใครแบ่งหรือบันทึกผล`)) return;
    setBusy(b.id); const { data, error } = await supabase.rpc("lead_batch_cancel", { p_batch: b.id }); setBusy("");
    if (error) return fail(error.message); flash(`ยกเลิกแล้ว: ลบ ${thb(data.rounds)} รอบ · ${thb(data.leads)} ลีด`); load();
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
  return (
    <div>
      <PageHead title="ติดตามลีดวันนี้" sub="รายคน นับตามเวลาไทย · ค้างเกินกำหนด = มอบไปแล้วยังไม่มีผลการโทรเกินจำนวนวัน &quot;คืนลีดอัตโนมัติ&quot; ของทีม (ระบบคืนให้ทุกคืน 00:05)">
        <select aria-label="ทีม" value={team} onChange={(e) => setTeam(e.target.value)}>{teams.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select>
        <button className="btn-secondary" onClick={load}><RefreshCw size={14} /> โหลดใหม่</button>
        {perms.manageLeads && <button className="btn-secondary" onClick={autoReturn} disabled={!!busy}><RotateCcw size={14} /> {busy === "ret" ? "กำลังคืน…" : "คืนลีดค้างตอนนี้"}</button>}
      </PageHead>
      <div className="kpi-row" style={{ marginBottom: 14 }}>
        <Kpi label="ในมือพนักงาน" value={thb(sum("hold"))} sub={`ยังไม่โทร ${thb(sum("untouched"))}`} />
        <Kpi label="บันทึกผลวันนี้" value={thb(sum("touched_today"))} sub={`ปิดแล้ว ${thb(sum("closed_today"))}`} />
        <Kpi label="ขายได้วันนี้" value={thb(sum("sold_today"))} sub={"฿" + thb(sum("sales_today"))} tone="jade" />
        <Kpi label="ค้างเกินกำหนด" value={thb(sum("stale"))} tone={sum("stale") ? "coral" : "ink"} sub={`นัดโทรถึงวันนี้ ${thb(sum("cb_due"))}`} />
      </div>
      <section className="card" style={{ padding: 0, overflowX: "auto", marginBottom: 14 }}>
        {!rows ? <div className="muted" style={{ padding: 16 }}>กำลังโหลด…</div> : <SortTable columns={cols} rows={rows} rowKey={(r) => r.employee_id} initialSort={{ key: "hold", dir: -1 }} minWidth={900} emptyText="ทีมนี้ยังไม่มีพนักงาน" />}
      </section>
      <section className="card">
        <h3 style={{ marginTop: 0 }}>ชุดนำเข้าล่าสุด</h3>
        <table className="tbl"><thead><tr><th>เวลา</th><th>ไฟล์</th><th>ทีม</th><th className="num">นำเข้า</th><th className="num">ข้าม</th><th></th></tr></thead>
          <tbody>{batches.map((b) => <tr key={b.id}><td className="small">{new Date(b.created_at).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" })}</td>
            <td>{b.file_name}{b.sheet ? <span className="muted small"> · {b.sheet}</span> : ""}</td><td>{b.team}</td><td className="num">{thb(b.imported)}</td><td className="num">{thb(b.skipped)}</td>
            <td>{perms.manageUsers && <button className="btn-ghost" onClick={() => cancel(b)} disabled={!!busy}><Trash2 size={14} /> ยกเลิกชุดนี้</button>}</td></tr>)}
            {!batches.length && <tr><td colSpan={6} className="muted">ยังไม่มีการนำเข้า</td></tr>}</tbody></table>
        {perms.manageUsers && <p className="muted small" style={{ marginBottom: 0 }}>ยกเลิกได้เฉพาะชุดที่ยังไม่มีใครแบ่ง บันทึกผล หรือย้าย และไม่ได้ไปแก้ลีดเดิม · การยกเลิกมีบันทึกไว้</p>}
      </section>
    </div>
  );
}
