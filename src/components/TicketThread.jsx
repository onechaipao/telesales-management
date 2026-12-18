// Ticket ติดตามออเดอร์: ค่าคงที่ + ส่วนแสดงรายการออเดอร์ / หมายเหตุ / การตอบกลับ ใช้ร่วมกันทั้งฝั่งพนักงานและหัวหน้า
import { useState, useEffect, useRef } from "react";
import { CheckCircle2, PlayCircle, RotateCcw, Send, X, ChevronDown, ChevronRight } from "lucide-react";
import { thb, fmtDMY } from "../lib/helpers";

export const URG = { normal: ["ปกติ", "#667085"], urgent: ["ด่วน", "#9A6212"], critical: ["ด่วนมาก", "#B42318"] };
export const TST = { open: ["เปิด", "#2F6A9C"], doing: ["กำลังดำเนินการ", "#9A6212"], closed: ["ปิดแล้ว", "#0B7558"] };
export const OST = { dl: ["จัดส่งสำเร็จ", "#0B7558"], tr: ["อยู่ระหว่างขนส่ง", "#2F6A9C"], rt: ["ตีกลับ", "#9A6212"], cn: ["ยกเลิก", "#667085"] };
export const Pill = ({ m, k }) => <span className="os-badge" style={{ background: m[k]?.[1] || "#999" }}>{m[k]?.[0] || k}</span>;
export const CatChip = ({ t }) => (t.category ? <span className="tk-cat">{t.category}</span> : null);
export const tkRef = (r) => `TK-${String(r).padStart(4, "0")}`;
const pad = (n) => String(n).padStart(2, "0");
// วันเวลาแบบเต็ม (วัน/เดือน/ปี พ.ศ. เวลา) ตามเวลาไทย
export const fmtDT = (ts) => { if (!ts) return ""; const d = new Date(new Date(ts).getTime() + 7 * 3600e3); return `${fmtDMY(d.toISOString().slice(0, 10))} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
export const tkDate = (ts) => (ts ? new Date(new Date(ts).getTime() + 7 * 3600e3).toISOString().slice(0, 10) : "");

// หน้าต่าง Ticket (ใช้ทั้งพนักงานและหัวหน้า): หัวคงที่ (หัวข้อ สถานะ ✕) · ข้อความเลื่อนตรงกลาง · ช่องตอบ/ปุ่มอยู่ล่างเสมอ
// ปิดหน้าต่างได้ด้วย ✕ / Esc / กดนอกกรอบ · "ปิด Ticket" (จบเรื่อง) แยกไว้ล่าง และต้องยืนยันก่อน
// mgr: onSend({ body, status }) · พนักงาน: onSend({ body }) และ onClose(note) เมื่อมีสิทธิ์ปิด (canClose)
export function TicketModal({ t, onDismiss, onSend, onClose, canReply, canClose, mgr, busy, who, msg }) {
  const [body, setBody] = useState("");
  const [closing, setClosing] = useState(false);
  const [note, setNote] = useState("");
  const [showItems, setShowItems] = useState(false);
  const scroller = useRef(null), panel = useRef(null);
  const closed = t.status === "closed";
  const allowClose = !closed && (mgr ? canReply : canClose);
  const canWrite = canReply && (mgr || !closed);
  useEffect(() => { const el = scroller.current; if (el) el.scrollTop = el.scrollHeight; }, [t.id, t.msgs.length]);
  useEffect(() => { setClosing(false); setNote(""); setBody(""); setShowItems(false); }, [t.id]);
  useEffect(() => {
    const k = (e) => {
      if (e.key === "Escape") { e.stopPropagation(); if (closing) setClosing(false); else onDismiss(); return; }
      if (e.key !== "Tab" || !panel.current) return; // กัน Tab หลุดออกนอกหน้าต่าง
      const f = [...panel.current.querySelectorAll("button:not([disabled]), textarea, input, select, [href]")].filter((x) => x.offsetParent !== null || x === document.activeElement);
      if (!f.length) return; const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [closing, onDismiss]);
  useEffect(() => { // เปิดแล้วโฟกัสหน้าต่าง · ปิดแล้วคืนโฟกัสให้ปุ่มที่กดเปิด · ล็อกการเลื่อนหน้าหลัง
    const back = document.activeElement; panel.current?.focus();
    const ov = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = ov; if (back && back.focus && document.contains(back)) back.focus(); };
  }, []);
  const send = async () => { if (await onSend({ body })) setBody(""); };
  const setStatus = (status) => onSend({ body: "", status });
  const doClose = async () => {
    const ok = mgr ? await onSend({ body: note, status: "closed" }) : await onClose(note);
    if (ok) { setClosing(false); setNote(""); }
  };
  const nos = t.items.map((x) => x[1] || x[0]);
  return (
    <div className="tkm-overlay" onMouseDown={(e) => e.target === e.currentTarget && onDismiss()}>
      <div className="tkm-panel" role="dialog" aria-modal="true" aria-labelledby="tkm-title" tabIndex={-1} ref={panel}>
        <header className="tkm-head">
          <div className="tkm-title">
            <h3 id="tkm-title">{t.subject || (nos.length ? `ออเดอร์ ${nos.slice(0, 3).join(", ")}` : tkRef(t.ref))}</h3>
            <div className="tkm-meta"><Pill m={TST} k={t.status} /><Pill m={URG} k={t.urgency} /><CatChip t={t} />
              <span className="muted small">{tkRef(t.ref)} · เปิด {fmtDT(t.created_at)}{who ? ` · ${who}` : ""}</span></div>
            {closed && <div className="tkm-closed small">ปิดเมื่อ {fmtDT(t.closed_at)}{t.closed_by ? ` โดย ${t.closed_by}` : ""}</div>}
          </div>
          <button type="button" className="tkm-x" aria-label="ปิดหน้าต่าง" title="ปิดหน้าต่าง (Esc)" onClick={onDismiss}><X size={20} /></button>
        </header>
        <div className="tkm-scroll" ref={scroller}>
          {nos.length > 0 ? <div className="tkm-orders">
            <button type="button" className="tkm-orders-btn" aria-expanded={showItems} onClick={() => setShowItems((v) => !v)}>
              {showItems ? <ChevronDown size={15} /> : <ChevronRight size={15} />} แนบ {thb(nos.length)} ออเดอร์: <b>{nos.slice(0, 4).join(", ")}{nos.length > 4 ? " …" : ""}</b></button>
            {showItems && <table className="tbl tk-items"><thead><tr><th>เลขออเดอร์</th><th>วันที่สั่งซื้อ</th><th>สถานะตอนเปิด Ticket</th><th className="num">ยอดเงิน</th></tr></thead>
              <tbody>{t.items.map(([doc, no, d, st, amt]) => <tr key={doc}><td><b>{no || doc}</b></td><td>{fmtDMY(d)}</td><td><Pill m={OST} k={st} /></td><td className="num">฿{thb(Math.round(+amt || 0))}</td></tr>)}</tbody></table>}
          </div> : <p className="muted small tkm-orders">ไม่ได้แนบออเดอร์</p>}
          <div className="tk-msgs">
            <div className={"tk-msg " + (mgr ? "them" : "me")}><small>{fmtDT(t.created_at)} · เปิด Ticket</small><p>{t.note || <span className="muted">ไม่มีรายละเอียดเพิ่ม</span>}</p></div>
            {t.msgs.map(([staff, by, b, ns, at], i) => (
              <div key={i} className={"tk-msg " + (staff === !mgr ? "me" : "them") + (ns === "closed" ? " tk-msg-close" : "")}>
                <small>{fmtDT(at)} · {by}{ns === "closed" ? <> · ปิด Ticket</> : ns ? <> · เปลี่ยนสถานะเป็น <Pill m={TST} k={ns} /></> : null}</small>
                {b && <p>{b}</p>}
              </div>))}
          </div>
        </div>
        <footer className="tkm-foot">
          {msg && <p className="os-warn" style={{ margin: 0 }}>{msg}</p>}
          {closing ? <div className="tk-close-box">
            <b>ปิด {tkRef(t.ref)} เพราะเรื่องจบแล้วใช่ไหม</b>
            <span className="muted small">{mgr ? "พนักงานจะเห็นว่าปิดแล้ว และตอบกลับใน Ticket นี้ไม่ได้อีก" : "หัวหน้าจะเห็นว่าคุณปิดเรื่องนี้แล้ว ถ้ามีปัญหาอีกให้เปิด Ticket ใหม่"}</span>
            <textarea rows={2} value={note} maxLength={2000} placeholder="หมายเหตุตอนปิด (ไม่บังคับ) เช่น ลูกค้าได้รับของแล้ว" onChange={(e) => setNote(e.target.value)} autoFocus />
            <div className="tk-reply-row"><button type="button" className="btn-secondary" onClick={() => { setClosing(false); setNote(""); }}>ยกเลิก</button>
              <button type="button" className="btn-primary tk-close-btn" disabled={busy} onClick={doClose}><CheckCircle2 size={15} /> ยืนยันปิด Ticket</button></div>
          </div> : <>
            {canWrite && <textarea className="tkm-input" rows={2} value={body} maxLength={2000} aria-label="ข้อความตอบกลับ" placeholder={mgr ? "พิมพ์ข้อความตอบพนักงาน" : "พิมพ์ข้อความถึงหัวหน้า"} onChange={(e) => setBody(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && body.trim() && !busy) send(); }} />}
            {!canWrite && closed && <p className="muted small" style={{ margin: 0 }}>Ticket นี้ปิดแล้ว{mgr ? "" : " · ถ้ามีปัญหาอีก เปิด Ticket ใหม่ได้ที่ปุ่ม เปิด Ticket ใหม่"}</p>}
            <div className="tk-reply-row">
              {mgr && canReply && t.status === "open" && <button type="button" className="btn-secondary" disabled={busy} onClick={() => setStatus("doing")}><PlayCircle size={15} /> รับเรื่อง / กำลังดำเนินการ</button>}
              {mgr && canReply && closed && <button type="button" className="btn-secondary" disabled={busy} onClick={() => setStatus("open")}><RotateCcw size={15} /> เปิด Ticket อีกครั้ง</button>}
              {allowClose && <button type="button" className="btn-secondary tk-close-out" disabled={busy} onClick={() => setClosing(true)}><CheckCircle2 size={15} /> ปิด Ticket</button>}
              {canWrite && <button type="button" className="btn-primary" disabled={busy || !body.trim()} onClick={send}><Send size={15} /> {busy ? "กำลังส่ง…" : "ส่งข้อความ"}</button>}
            </div>
          </>}
        </footer>
      </div>
    </div>
  );
}
