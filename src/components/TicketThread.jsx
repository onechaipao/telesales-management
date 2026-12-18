// Ticket ติดตามออเดอร์: ค่าคงที่ + ส่วนแสดงรายการออเดอร์ / หมายเหตุ / การตอบกลับ ใช้ร่วมกันทั้งฝั่งพนักงานและหัวหน้า
import { useState } from "react";
import { thb, fmtDMY } from "../lib/helpers";

export const URG = { normal: ["ปกติ", "#667085"], urgent: ["ด่วน", "#B8791F"], critical: ["ด่วนมาก", "#B42318"] };
export const TST = { open: ["เปิด", "#3E7CB1"], doing: ["กำลังดำเนินการ", "#B8791F"], closed: ["ปิดแล้ว", "#0E8A6A"] };
export const OST = { dl: ["จัดส่งสำเร็จ", "#0E8A6A"], tr: ["อยู่ระหว่างขนส่ง", "#3E7CB1"], rt: ["ตีกลับ", "#B8791F"], cn: ["ยกเลิก", "#667085"] };
export const Pill = ({ m, k }) => <span className="os-badge" style={{ background: m[k]?.[1] || "#999" }}>{m[k]?.[0] || k}</span>;
export const tkRef = (r) => `TK-${String(r).padStart(4, "0")}`;
const pad = (n) => String(n).padStart(2, "0");
// วันเวลาแบบเต็ม (วัน/เดือน/ปี พ.ศ. เวลา) ตามเวลาไทย
export const fmtDT = (ts) => { if (!ts) return ""; const d = new Date(new Date(ts).getTime() + 7 * 3600e3); return `${fmtDMY(d.toISOString().slice(0, 10))} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
export const tkDate = (ts) => (ts ? new Date(new Date(ts).getTime() + 7 * 3600e3).toISOString().slice(0, 10) : "");

export function TicketBody({ t, onSend, canReply, mgr, busy }) {
  const [body, setBody] = useState("");
  const [st, setSt] = useState("");
  const send = async () => { if (await onSend({ body, status: st })) { setBody(""); setSt(""); } };
  return (
    <div className="tk-body">
      <table className="tbl tk-items"><thead><tr><th>เลขออเดอร์</th><th>วันที่สั่งซื้อ</th><th>สถานะตอนเปิด Ticket</th><th className="num">ยอดเงิน</th></tr></thead>
        <tbody>{t.items.map(([doc, no, d, s, amt]) => <tr key={doc}><td><b>{no || doc}</b></td><td>{fmtDMY(d)}</td><td><Pill m={OST} k={s} /></td><td className="num">฿{thb(Math.round(+amt || 0))}</td></tr>)}</tbody></table>
      <div className="tk-msgs">
        <div className="tk-msg me"><small>{fmtDT(t.created_at)} · เปิด Ticket · <Pill m={URG} k={t.urgency} /></small><p>{t.note || <span className="muted">ไม่มีหมายเหตุ</span>}</p></div>
        {t.msgs.map(([staff, who, b, ns, at], i) => (
          <div key={i} className={"tk-msg" + (staff ? " me" : " sup")}>
            <small>{fmtDT(at)} · {who}{ns ? <> · เปลี่ยนสถานะเป็น <Pill m={TST} k={ns} /></> : null}</small>
            {b && <p>{b}</p>}
          </div>))}
      </div>
      {canReply && <div className="tk-reply">
        <textarea rows={2} value={body} maxLength={2000} placeholder={mgr ? "ตอบกลับพนักงาน" : "เพิ่มข้อความถึงหัวหน้า"} onChange={(e) => setBody(e.target.value)} />
        <div className="tk-reply-row">
          {mgr && <span className="seg" style={{ margin: 0 }}>{Object.entries(TST).map(([k, [l]]) =>
            <button key={k} type="button" className={"seg-btn" + ((st || t.status) === k ? " on" : "")} onClick={() => setSt(k === t.status ? "" : k)}>{l}</button>)}</span>}
          <button type="button" className="btn-primary" disabled={busy || (!body.trim() && !st)} onClick={send}>{mgr ? "บันทึก" : "ส่งข้อความ"}</button>
        </div>
      </div>}
    </div>
  );
}
