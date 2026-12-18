import { useState, useEffect } from "react";
import { Check, X } from "lucide-react";
import { PageHead, SortTable } from "../ui";
import { byKey, fmtShort, fmtDateDow, errText } from "../lib/helpers";
import { fetchAll } from "../lib/db";

export const STATUS = { pending: ["รออนุมัติ", "#B2730D"], approved: ["อนุมัติแล้ว", "#2F6F5E"], rejected: ["ไม่อนุมัติ", "#C1443B"], cancelled: ["ยกเลิกโดยพนักงาน", "#667085"] };
const EVENT = { printscreen: "กดปุ่ม PrintScreen", print: "สั่งพิมพ์หน้าจอ", shortcut: "กดคีย์ลัดแคปหน้าจอ (Mac)" };
export const PSTAT = { pending: ["รอเพื่อนตอบ", "#B2730D"], accepted: ["เพื่อนตกลงแล้ว", "#2F6F5E"], declined: ["เพื่อนปฏิเสธ", "#C1443B"] };
const when = (t) => new Date(t).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" });

export default function StaffRequests({ app, onChanged }) {
  const [view, setView] = useState("pending");
  const [rows, setRows] = useState(null);
  const [roster, setRoster] = useState({});
  const [events, setEvents] = useState(null);
  const [notes, setNotes] = useState({});
  const [busy, setBusy] = useState("");
  const empBy = byKey(app.m.employees), leaveBy = byKey(app.m.leaves, "code");
  const can = app.perms.manageRoster;

  const load = async () => {
    const q = app.supabase.from("staff_requests").select("*").order("created_at", { ascending: false });
    const { data, error } = view === "pending" ? await q.eq("status", "pending") : await q.neq("status", "pending").limit(300);
    if (error) { app.fail("โหลดคำขอไม่สำเร็จ", error); return; }
    setRows(data || []);
    // current roster of the cells each pending request would change
    const pend = (data || []).filter((r) => r.status === "pending");
    if (pend.length) {
      const dates = [...new Set(pend.flatMap((r) => [r.date_from, r.date_to, r.swap_date].filter(Boolean)))].sort();
      const { data: ro } = await fetchAll(() => app.supabase.from("roster").select("work_date,employee_id,shift_code,leave_code,work_mode,half_leave_code").gte("work_date", dates[0]).lte("work_date", dates.at(-1)).order("id"));
      setRoster(Object.fromEntries((ro || []).map((x) => [`${x.employee_id}|${x.work_date}`, x])));
    }
  };
  const loadEvents = async () => {
    const { data } = await app.supabase.from("staff_screen_events").select("*").order("at", { ascending: false }).limit(300);
    setEvents(data || []);
  };
  useEffect(() => { setRows(null); if (view === "events") loadEvents(); else load(); }, [view]);

  const cell = (e, d) => { const x = roster[`${e}|${d}`]; return x ? (x.leave_code ? leaveBy[x.leave_code]?.name || x.leave_code : `${x.shift_code}${x.work_mode === "WFH" ? " WFH" : ""}${x.half_leave_code ? ` + ${leaveBy[x.half_leave_code]?.name || x.half_leave_code}ครึ่งวัน` : ""}`) : "ไม่มีกะ"; };
  const decide = async (r, approve) => {
    if (!approve && !notes[r.id]?.trim() && !window.confirm("ไม่อนุมัติโดยไม่ใส่เหตุผล?")) return;
    setBusy(r.id);
    const { error } = await app.supabase.rpc("decide_request", { p_id: r.id, p_approve: approve, p_note: notes[r.id] || null });
    setBusy("");
    if (error) { app.fail("บันทึกไม่สำเร็จ", { message: errText(error) }); return; }
    app.flash(approve ? (r.kind === "leave" ? (r.half ? "อนุมัติแล้ว — ใส่ลาครึ่งวันในตารางวันหยุดแล้ว" : "อนุมัติแล้ว — ตารางวันหยุดเปลี่ยนเป็นวันลาเรียบร้อย") : "อนุมัติแล้ว — สลับในตารางกะ (และเพจที่ดูแล) ให้ทั้งสองคนแล้ว") : "บันทึกว่าไม่อนุมัติแล้ว");
    await load(); onChanged?.();
  };
  const name = (id) => (empBy[id] ? `${empBy[id].nickname} (${empBy[id].emp_code})` : "?");
  const what = (r) => (r.kind === "leave"
    ? <>ขอ<b>{leaveBy[r.leave_code]?.name || r.leave_code}{r.half ? "ครึ่งวัน" : ""}</b> {fmtShort(r.date_from)}{r.date_to !== r.date_from ? ` – ${fmtShort(r.date_to)}` : ""}</>
    : r.kind === "move" ? <>ขอ<b>สลับวันหยุดของตัวเอง</b> — มาทำงาน {fmtShort(r.date_from)} แทน · หยุด {fmtShort(r.swap_date)} แทน</>
    : r.kind === "swap" ? <>ขอ<b>สลับกะ</b>กับ {name(r.swap_with)} วันที่ {fmtDateDow(r.date_from)}</>
      : <>ขอ<b>สลับวันหยุด</b>กับ {name(r.swap_with)} — มาทำงาน {fmtShort(r.date_from)} แทน · หยุด {fmtShort(r.swap_date)} แทน</>);
  const pstat = (r) => { if (r.kind === "leave" || r.kind === "move") return null; const [l, c] = PSTAT[r.partner_status] || PSTAT.pending; return <span className="pill" style={{ background: c + "1A", color: c }}>{l}</span>; };

  return (
    <section>
      <PageHead title="คำขอพนักงาน" sub="คำขอลาและสลับวันหยุดจากบัญชีพนักงาน · อนุมัติแล้วระบบแก้ตารางวันหยุดให้เอง และเก็บประวัติก่อน/หลังไว้" />
      <div className="org-tabs">
        <button className={"org-tab" + (view === "pending" ? " active" : "")} onClick={() => setView("pending")}>รออนุมัติ</button>
        <button className={"org-tab" + (view === "done" ? " active" : "")} onClick={() => setView("done")}>ประวัติ</button>
        {app.perms.manageUsers && <button className={"org-tab" + (view === "events" ? " active" : "")} onClick={() => setView("events")}>การพยายามบันทึกหน้าจอ</button>}
      </div>
      {view !== "events" && (!rows ? <div className="card muted">กำลังโหลด…</div> : !rows.length ? <div className="card muted">{view === "pending" ? "ไม่มีคำขอที่รออนุมัติ" : "ยังไม่มีประวัติ"}</div> : (
        <div className="req-list">{rows.map((r) => {
          const [label, color] = STATUS[r.status] || [r.status, "#667085"];
          return (
            <div key={r.id} className="card req-card">
              <div className="req-top">
                <div><b>{name(r.employee_id)}</b> · {what(r)}</div>
                <div className="row-actions">{r.status === "pending" && pstat(r)}<span className="pill" style={{ background: color + "1A", color }}>{label}</span></div>
              </div>
              {r.reason && <div className="small">เหตุผล: {r.reason}</div>}
              {r.rule_warnings?.length > 0 && <div className="banner-warn small" style={{ margin: "4px 0" }}>ผิดกติกาวันหยุด: {r.rule_warnings.join(" · ")}</div>}
              <div className="muted small">ยื่นเมื่อ {when(r.created_at)}{r.decided_at ? ` · ตัดสินโดย ${r.decided_by || "-"} ${when(r.decided_at)}` : ""}{r.decision_note ? ` · หมายเหตุ: ${r.decision_note}` : ""}</div>
              {r.status === "pending" && (
                <>
                  <div className="req-now small">
                    ตอนนี้ในตารางวันหยุด: {r.kind === "leave"
                      ? Array.from({ length: Math.min(31, (new Date(r.date_to) - new Date(r.date_from)) / 864e5 + 1) }, (_, i) => { const d = new Date(new Date(r.date_from).getTime() + i * 864e5).toISOString().slice(0, 10); return `${fmtShort(d)} ${cell(r.employee_id, d)}`; }).join(" · ")
                      : r.kind === "move" ? [r.date_from, r.swap_date].map((d, i) => <span key={d}>{i ? " · " : ""}{fmtShort(d)}: {cell(r.employee_id, d)}</span>)
                      : [...new Set([r.date_from, r.swap_date])].map((d, i) => <span key={d}>{i ? " · " : ""}{fmtShort(d)}: {empBy[r.employee_id]?.nickname} {cell(r.employee_id, d)} ⇄ {empBy[r.swap_with]?.nickname} {cell(r.swap_with, d)}</span>)}
                  </div>
                  {can ? (
                    <div className="req-actions">
                      <input aria-label={`note ${r.id}`} placeholder="หมายเหตุถึงพนักงาน (ไม่บังคับ)" value={notes[r.id] || ""} onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })} />
                      <button className="btn-primary" disabled={busy === r.id || (r.kind !== "leave" && r.kind !== "move" && r.partner_status !== "accepted")} title={r.kind !== "leave" && r.kind !== "move" && r.partner_status !== "accepted" ? "รอเพื่อนที่ถูกขอสลับกดตกลงก่อน" : ""} onClick={() => decide(r, true)}><Check size={14} /> อนุมัติ</button>
                      <button className="btn-ghost" disabled={busy === r.id} onClick={() => decide(r, false)}><X size={14} /> ไม่อนุมัติ</button>
                    </div>
                  ) : <div className="muted small">ต้องมีสิทธิ์จัดตารางวันหยุดจึงอนุมัติได้</div>}
                  {can && r.kind !== "leave" && r.kind !== "move" && r.partner_status !== "accepted" && <div className="muted small">อนุมัติได้หลังจาก {empBy[r.swap_with]?.nickname || "เพื่อน"} กดตกลง{r.partner_status === "declined" ? " (ตอนนี้ปฏิเสธอยู่ — ไม่อนุมัติได้เลย)" : ""}</div>}
                </>
              )}
              {r.status === "approved" && r.applied && (
                <div className="muted small">ก่อนเปลี่ยน: {r.applied.map((x) => `${empBy[x.employee_id]?.nickname || "?"} ${fmtShort(x.work_date)} ${x.leave_code ? leaveBy[x.leave_code]?.name || x.leave_code : x.shift_code || "ไม่มีกะ"}`).join(" · ")}</div>
              )}
            </div>
          );
        })}</div>
      ))}
      {view === "events" && (!events ? <div className="card muted">กำลังโหลด…</div> : (
        <div className="card">
          <p className="muted small" style={{ marginTop: 0 }}>บันทึกเมื่อหน้าของพนักงานตรวจพบการพยายามบันทึกหน้าจอ (ตรวจได้เฉพาะปุ่ม PrintScreen / สั่งพิมพ์ / คีย์ลัดบางแบบ — แคปหน้าจอบนมือถือตรวจไม่ได้) · บันทึกไม่เกิน 1 ครั้ง/นาที/ประเภท</p>
          {!events.length ? <p className="muted">ยังไม่มีรายการ</p> : (
            <SortTable className="tbl">
              <thead><tr><th>เวลา</th><th>พนักงาน</th><th>สิ่งที่ตรวจพบ</th><th>รายละเอียด</th></tr></thead>
              <tbody>{events.map((e) => <tr key={e.id}><td>{when(e.at)}</td><td>{name(e.employee_id)}</td><td>{EVENT[e.kind] || e.kind}</td><td className="muted small">{e.detail || ""}</td></tr>)}</tbody>
            </SortTable>
          )}
        </div>
      ))}
    </section>
  );
}
