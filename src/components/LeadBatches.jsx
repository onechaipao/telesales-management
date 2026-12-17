// ประวัตินำเข้าลีด: ชุดนำเข้าล่าสุด สรุปผลแต่ละกรณี · ยกเลิกชุดที่ยังไม่มีใครแตะ (ผู้ดูแลระบบ)
import { useState, useEffect, useCallback } from "react";
import { Trash2 } from "lucide-react";
import { thb } from "../lib/helpers";
import { CASES } from "../lib/leadImport";

const ACT = Object.fromEntries(Object.values(CASES).flatMap((c) => c.actions));

export default function LeadBatches({ app, reloadKey }) {
  const { supabase, fail, flash, perms } = app;
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => {
    const { data, error } = await supabase.from("lead_batches").select("*").order("created_at", { ascending: false }).limit(20);
    if (error) return fail("โหลดประวัตินำเข้าไม่ได้: " + error.message);
    setRows(data || []);
  }, [supabase, fail]);
  useEffect(() => { load(); }, [load, reloadKey]);
  const who = (id) => (app.profiles || []).find((p) => p.id === id)?.display_name || "";
  const cancel = async (b) => {
    if (!window.confirm(`ยกเลิกชุดนำเข้า "${b.file_name}"? ลีดและรอบที่มาจากชุดนี้จะถูกลบ ทำได้เฉพาะชุดที่ยังไม่มีใครแบ่งหรือบันทึกผล`)) return;
    setBusy(b.id); const { data, error } = await supabase.rpc("lead_batch_cancel", { p_batch: b.id }); setBusy("");
    if (error) return fail(error.message); flash(`ยกเลิกแล้ว: ลบ ${thb(data.rounds)} รอบ · ${thb(data.leads)} ลีด`); load();
  };
  const summary = (b) => Object.entries(b.summary?.counts || {}).flatMap(([c, acts]) => Object.entries(acts).map(([a, n]) => `${CASES[c]?.label.split(" (")[0] || c} → ${ACT[a] || a} ${thb(n)}`));
  return (
    <section className="card" style={{ marginTop: 14 }}>
      <h3 style={{ marginTop: 0 }}>ประวัตินำเข้าลีด</h3>
      {!rows ? <span className="muted small">กำลังโหลด…</span> : !rows.length ? <span className="muted small">ยังไม่มีการนำเข้า</span> :
        <div style={{ overflowX: "auto" }}><table className="tbl" style={{ minWidth: 900 }}><thead><tr><th>เวลา</th><th>ไฟล์</th><th>ทีม</th><th className="num">ในไฟล์</th><th className="num">นำเข้า</th><th className="num">ข้าม</th><th>สรุป</th><th></th></tr></thead>
          <tbody>{rows.map((b) => <tr key={b.id}><td className="small" style={{ whiteSpace: "nowrap" }}>{new Date(b.created_at).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" })}{who(b.created_by) && <div className="muted">{who(b.created_by)}</div>}</td>
            <td>{b.file_name}{b.sheet ? <div className="muted small">{b.sheet}</div> : null}</td><td>{b.team}</td>
            <td className="num">{thb(b.total)}</td><td className="num">{thb(b.imported)}</td><td className="num">{thb(b.skipped)}</td>
            <td className="small">{summary(b).map((s) => <div key={s}>{s}</div>)}{(b.summary?.unknown_holders || []).length > 0 && <div style={{ color: "#B54708" }}>รหัสพนักงานที่ไม่พบ: {b.summary.unknown_holders.join(", ")}</div>}</td>
            <td>{perms.manageUsers && <button className="btn-ghost" onClick={() => cancel(b)} disabled={!!busy}><Trash2 size={14} /> {busy === b.id ? "กำลังยกเลิก…" : "ยกเลิกชุดนี้"}</button>}</td></tr>)}</tbody></table></div>}
      {perms.manageUsers && <p className="muted small" style={{ marginBottom: 0 }}>ยกเลิกได้เฉพาะชุดที่ยังไม่มีใครแบ่ง บันทึกผล หรือย้าย และไม่ได้ไปแก้ลีดเดิม · การยกเลิกมีบันทึกไว้</p>}
    </section>
  );
}
