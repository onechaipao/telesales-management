// Ticket ติดตามออเดอร์: ค่าคงที่ + ส่วนแสดงรายการออเดอร์ / หมายเหตุ / การตอบกลับ ใช้ร่วมกันทั้งฝั่งพนักงานและหัวหน้า
import { useState } from "react";
import { CheckCircle2, PlayCircle, RotateCcw, Send } from "lucide-react";
import { thb, fmtDMY } from "../lib/helpers";

export const URG = { normal: ["ปกติ", "#667085"], urgent: ["ด่วน", "#B8791F"], critical: ["ด่วนมาก", "#B42318"] };
export const TST = { open: ["เปิด", "#3E7CB1"], doing: ["กำลังดำเนินการ", "#B8791F"], closed: ["ปิดแล้ว", "#0E8A6A"] };
export const OST = { dl: ["จัดส่งสำเร็จ", "#0E8A6A"], tr: ["อยู่ระหว่างขนส่ง", "#3E7CB1"], rt: ["ตีกลับ", "#B8791F"], cn: ["ยกเลิก", "#667085"] };
export const Pill = ({ m, k }) => <span className="os-badge" style={{ background: m[k]?.[1] || "#999" }}>{m[k]?.[0] || k}</span>;
export const CatChip = ({ t }) => (t.category ? <span className="tk-cat">{t.category}</span> : null);
export const tkRef = (r) => `TK-${String(r).padStart(4, "0")}`;
const pad = (n) => String(n).padStart(2, "0");
// วันเวลาแบบเต็ม (วัน/เดือน/ปี พ.ศ. เวลา) ตามเวลาไทย
export const fmtDT = (ts) => { if (!ts) return ""; const d = new Date(new Date(ts).getTime() + 7 * 3600e3); return `${fmtDMY(d.toISOString().slice(0, 10))} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
export const tkDate = (ts) => (ts ? new Date(new Date(ts).getTime() + 7 * 3600e3).toISOString().slice(0, 10) : "");

// โฟลว์: แถบสถานะด้านบน (ปุ่มเปลี่ยนสถานะ / ปิด Ticket แยกชัด) → รายการออเดอร์ → ประวัติข้อความ → ช่องตอบกลับ (ส่งข้อความอย่างเดียว)
// mgr: onSend({ body, status }) · พนักงาน: onSend({ body }) และ onClose(body) เมื่อมีสิทธิ์ปิด (canClose)
export function TicketBody({ t, onSend, onClose, canReply, canClose, mgr, busy }) {
  const [body, setBody] = useState("");
  const [closing, setClosing] = useState(false);
  const [note, setNote] = useState("");
  const closed = t.status === "closed";
  const send = async () => { if (await onSend({ body })) setBody(""); };
  const setStatus = (status) => onSend({ body: "", status });
  const doClose = async () => {
    const ok = mgr ? await onSend({ body: note, status: "closed" }) : await onClose(note);
    if (ok) { setClosing(false); setNote(""); }
  };
  const allowClose = !closed && (mgr ? canReply : canClose);
  return (
    <div className="tk-body">
      <div className={"tk-state" + (closed ? " done" : "")}>
        <div className="tk-state-txt">
          <span className="muted small">สถานะ</span> <Pill m={TST} k={t.status} />
          {closed && <span className="small">ปิดเมื่อ {fmtDT(t.closed_at)}{t.closed_by ? ` โดย ${t.closed_by}` : ""}</span>}
        </div>
        <div className="tk-state-acts">
          {mgr && canReply && t.status === "open" && <button type="button" className="btn-secondary" disabled={busy} onClick={() => setStatus("doing")}><PlayCircle size={15} /> รับเรื่อง / กำลังดำเนินการ</button>}
          {mgr && canReply && closed && <button type="button" className="btn-secondary" disabled={busy} onClick={() => setStatus("open")}><RotateCcw size={15} /> เปิด Ticket อีกครั้ง</button>}
          {allowClose && !closing && <button type="button" className="btn-primary tk-close-btn" disabled={busy} onClick={() => setClosing(true)}><CheckCircle2 size={15} /> ปิด Ticket</button>}
        </div>
        {closing && <div className="tk-close-box">
          <b>ปิด {tkRef(t.ref)}?</b> <span className="muted small">{mgr ? "พนักงานจะเห็นว่าปิดแล้ว และตอบกลับใน Ticket นี้ไม่ได้อีก" : "หัวหน้าจะเห็นว่าคุณปิดเรื่องนี้แล้ว ถ้ามีปัญหาอีกให้เปิด Ticket ใหม่"}</span>
          <textarea rows={2} value={note} maxLength={2000} placeholder="หมายเหตุตอนปิด (ไม่บังคับ) เช่น ลูกค้าได้รับของแล้ว" onChange={(e) => setNote(e.target.value)} />
          <div className="tk-reply-row"><button type="button" className="btn-secondary" onClick={() => { setClosing(false); setNote(""); }}>ยกเลิก</button>
            <button type="button" className="btn-primary tk-close-btn" disabled={busy} onClick={doClose}><CheckCircle2 size={15} /> ยืนยันปิด Ticket</button></div>
        </div>}
      </div>
      {t.items.length > 0 && <table className="tbl tk-items"><thead><tr><th>เลขออเดอร์</th><th>วันที่สั่งซื้อ</th><th>สถานะตอนเปิด Ticket</th><th className="num">ยอดเงิน</th></tr></thead>
        <tbody>{t.items.map(([doc, no, d, s, amt]) => <tr key={doc}><td><b>{no || doc}</b></td><td>{fmtDMY(d)}</td><td><Pill m={OST} k={s} /></td><td className="num">฿{thb(Math.round(+amt || 0))}</td></tr>)}</tbody></table>}
      <div className="tk-msgs">
        <div className="tk-msg me"><small>{fmtDT(t.created_at)} · เปิด Ticket · <Pill m={URG} k={t.urgency} /></small><p>{t.note || <span className="muted">ไม่มีหมายเหตุ</span>}</p></div>
        {t.msgs.map(([staff, who, b, ns, at], i) => (
          <div key={i} className={"tk-msg" + (staff ? " me" : " sup") + (ns === "closed" ? " tk-msg-close" : "")}>
            <small>{fmtDT(at)} · {who}{ns === "closed" ? <> · ปิด Ticket</> : ns ? <> · เปลี่ยนสถานะเป็น <Pill m={TST} k={ns} /></> : null}</small>
            {b && <p>{b}</p>}
          </div>))}
      </div>
      {canReply && (mgr || !closed) && <div className="tk-reply">
        <textarea rows={2} value={body} maxLength={2000} placeholder={mgr ? "ตอบกลับพนักงาน" : "เพิ่มข้อความถึงหัวหน้า"} onChange={(e) => setBody(e.target.value)} />
        <div className="tk-reply-row">
          <button type="button" className="btn-primary" disabled={busy || !body.trim()} onClick={send}><Send size={15} /> ส่งข้อความ</button>
        </div>
      </div>}
    </div>
  );
}
