// เมนู "Ticket ของฉัน" ของพนักงาน: รายการซ้าย บทสนทนาขวา (มือถือเปิดทีละเรื่อง) · แท็บ ยังไม่ปิด / ปิดแล้ว
// ฟอร์มเปิด Ticket ใช้ร่วมกับหน้าสถานะออเดอร์ (ติ๊กเลือกออเดอร์แล้วเปิดได้เหมือนเดิม)
import { useState, useEffect, useMemo } from "react";
import { Ticket, Plus, X, ArrowLeft, Search } from "lucide-react";
import { Modal } from "../ui";
import { URG, TST, Pill, tkRef, fmtDT, TicketBody, CatChip } from "../components/TicketThread";
import { thb, todayIso, errText } from "../lib/helpers";

const isoMinus = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") - n * 864e5).toISOString().slice(0, 10);

// ฟอร์มเปิด Ticket · initial: [{id, no}] ออเดอร์ที่ติ๊กมาจากหน้าสถานะออเดอร์ · ค้นและเลือกออเดอร์เพิ่มได้ในฟอร์ม
export function TicketForm({ supabase, initial = [], onClose, onDone }) {
  const [f, setF] = useState({ subject: "", category: "", urgency: "normal", note: "" });
  const [docs, setDocs] = useState(initial);
  const [cats, setCats] = useState([]);
  const [all, setAll] = useState(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => { supabase.from("ticket_categories").select("id,label").eq("active", true).order("sort_order").then(({ data }) => setCats(data || [])); }, [supabase]);
  useEffect(() => {
    const today = todayIso();
    supabase.rpc("my_order_status", { p_from: isoMinus(today, 90), p_to: today }).then(({ data, error }) =>
      setAll(error ? [] : (data?.orders || []).map(([doc, od, , , , , , , , on]) => ({ id: doc, no: on || doc, d: od }))), () => setAll([]));
  }, [supabase]);
  const picked = new Set(docs.map((x) => x.id));
  const hits = useMemo(() => { const s = q.trim().toLowerCase(); if (!s || !all) return [];
    return all.filter((o) => !picked.has(o.id) && (String(o.no).toLowerCase().includes(s) || String(o.id).toLowerCase().includes(s))).slice(0, 8); }, [q, all, docs]); // eslint-disable-line react-hooks/exhaustive-deps
  const submit = async () => {
    setBusy(true); setMsg("");
    const { data, error } = await supabase.rpc("my_ticket_open", { p_docs: docs.map((o) => o.id), p_urgency: f.urgency, p_note: f.note, p_subject: f.subject, p_category: f.category });
    setBusy(false);
    if (error) { setMsg(errText(error)); return; }
    onDone(data);
  };
  return (
    <Modal title="เปิด Ticket ถึงหัวหน้า" onClose={() => !busy && onClose()}>
      <div className="tkf">
        <label className="tkf-l">หัวข้อ <span className="muted">จำเป็น</span>
          <input type="text" maxLength={150} value={f.subject} placeholder="เช่น ลูกค้าถามสถานะพัสดุ" onChange={(e) => setF({ ...f, subject: e.target.value })} autoFocus /></label>
        <label className="tkf-l">หมวดหมู่ปัญหา <span className="muted">จำเป็น</span>
          <select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
            <option value="">— เลือกหมวดหมู่ —</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
        <div className="tkf-l">ความเร่งด่วน
          <div className="seg" style={{ margin: 0 }}>{Object.entries(URG).map(([k, [l]]) =>
            <button key={k} type="button" className={"seg-btn" + (f.urgency === k ? " on" : "")} onClick={() => setF({ ...f, urgency: k })}>{l}</button>)}</div></div>
        <div className="tkf-l">ออเดอร์ที่เกี่ยวข้อง <span className="muted">ไม่บังคับ</span>
          {docs.length > 0 && <div className="tkf-chips">{docs.map((o) => <span key={o.id} className="tkf-chip">{o.no}
            <button type="button" aria-label={`นำออเดอร์ ${o.no} ออก`} onClick={() => setDocs((l) => l.filter((x) => x.id !== o.id))}><X size={12} /></button></span>)}</div>}
          <div className="tkf-search"><Search size={14} /><input type="search" value={q} placeholder={all ? "ค้นเลขออเดอร์ของฉัน (90 วันล่าสุด)" : "กำลังโหลดออเดอร์…"} disabled={!all} onChange={(e) => setQ(e.target.value)} /></div>
          {q.trim() && all && <div className="tkf-hits">{hits.length ? hits.map((o) => <button key={o.id} type="button" onClick={() => { setDocs((l) => [...l, o]); setQ(""); }}><Plus size={13} /> {o.no}</button>)
            : <span className="muted small">ไม่พบออเดอร์นี้ในรายการของคุณ</span>}</div>}
        </div>
        <label className="tkf-l">รายละเอียดถึงหัวหน้า <span className="muted">ไม่บังคับ</span>
          <textarea rows={4} maxLength={2000} value={f.note} placeholder="เช่น ลูกค้าโทรตามของ ขอให้ช่วยประสานขนส่ง" onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
        {msg && <p className="os-warn" style={{ margin: 0 }}>{msg}</p>}
        <div className="tkf-acts">
          <button type="button" className="btn-ghost" disabled={busy} onClick={onClose}>ยกเลิก</button>
          <button type="button" className="btn-primary" disabled={busy || !f.subject.trim() || !f.category} onClick={submit}>{busy ? "กำลังส่ง…" : "เปิด Ticket"}</button>
        </div>
      </div>
    </Modal>
  );
}

export default function StaffTickets({ supabase, onTickets, canTicket = true, canClose = true, focusTk = 0, onFocusDone, openId = null, onOpenDone }) {
  const [tks, setTks] = useState(null);
  const [tab, setTab] = useState("active");
  const [cur, setCur] = useState(null);
  const [form, setForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const load = () => supabase.rpc("my_tickets").then(({ data, error }) => setTks(error ? { err: errText(error) } : data || []));
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t); }, [supabase]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = Array.isArray(tks) ? tks : [];
  const n = { active: list.filter((t) => t.status !== "closed").length, closed: list.filter((t) => t.status === "closed").length };
  const view = list.filter((t) => (tab === "closed" ? t.status === "closed" : t.status !== "closed"))
    .sort((a, b) => (b.unread - a.unread) || String(b.updated_at).localeCompare(String(a.updated_at)));
  const sel = list.find((t) => t.id === cur) || null;
  const pick = (t) => {
    if (cur === t.id) { setCur(null); return; }
    setCur(t.id); setMsg("");
    if (t.unread) supabase.rpc("my_ticket_seen", { p_id: t.id }).then(() => { setTks((l) => l.map((x) => (x.id === t.id ? { ...x, unread: false } : x))); onTickets?.(); }, () => {});
  };
  // ไอคอน Ticket ด้านบน: เปิดเรื่องที่หัวหน้าตอบใหม่ก่อน · จากหน้าสถานะออเดอร์: เปิดเรื่องที่ระบุ
  useEffect(() => {
    if (!Array.isArray(tks)) return;
    if (openId) { const t = tks.find((x) => x.id === openId); if (t) { setTab(t.status === "closed" ? "closed" : "active"); pick(t); } onOpenDone?.(); return; }
    if (focusTk) { const t = tks.find((x) => x.unread); if (t) { setTab(t.status === "closed" ? "closed" : "active"); pick(t); } onFocusDone?.(); }
  }, [focusTk, openId, tks]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!cur) return; const k = (e) => { if (e.key === "Escape" && !document.querySelector(".modal-panel")) setCur(null); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [cur]);
  const send = async (t, { body }) => {
    setBusy(true);
    const { error } = await supabase.rpc("my_ticket_reply", { p_id: t.id, p_body: body });
    setBusy(false);
    if (error) { setMsg(errText(error)); return false; }
    setMsg(""); load(); onTickets?.(); return true;
  };
  const close = async (t, note) => {
    setBusy(true);
    const { error } = await supabase.rpc("my_ticket_close", { p_id: t.id, p_body: note || null });
    setBusy(false);
    if (error) { setMsg(errText(error)); return false; }
    setMsg(`ปิด ${tkRef(t.ref)} แล้ว`); load(); onTickets?.(); return true;
  };

  return (
    <div className="sx-stack">
      <div className={"tk-split tk-mine" + (sel ? " has-sel" : "")}>
        <div className="card tk-side">
          <div className="card-head-row"><h3 style={{ margin: 0 }}><Ticket size={18} style={{ verticalAlign: -3 }} /> Ticket ของฉัน</h3>
            {canTicket && <button type="button" className="btn-primary" style={{ marginLeft: "auto" }} onClick={() => { setMsg(""); setForm(true); }}><Plus size={15} /> เปิด Ticket ใหม่</button>}</div>
          <div className="seg" style={{ margin: "10px 0" }}>{[["active", "ยังไม่ปิด"], ["closed", "ปิดแล้ว"]].map(([k, l]) =>
            <button key={k} type="button" className={"seg-btn" + (tab === k ? " on" : "")} onClick={() => setTab(k)}>{l} <b>{thb(n[k])}</b></button>)}</div>
          {msg && !sel && <p className="os-warn" style={{ margin: "0 0 8px" }}>{msg}</p>}
          {tks?.err ? <p className="muted">โหลด Ticket ไม่สำเร็จ: {tks.err}</p> : !tks ? <p className="muted">กำลังโหลด…</p>
            : !view.length ? <p className="muted">{tab === "closed" ? "ยังไม่มี Ticket ที่ปิดแล้ว" : "ไม่มี Ticket ที่ยังไม่ปิด"}{canTicket && tab !== "closed" ? " · กด เปิด Ticket ใหม่ เพื่อแจ้งเรื่องถึงหัวหน้า" : ""}</p>
            : <div className="tk-rows">{view.map((t) => (
              <button key={t.id} type="button" className={"tk-row" + (cur === t.id ? " on" : "")} style={{ borderLeftColor: URG[t.urgency]?.[1] }} onClick={() => pick(t)}>
                <span className="tk-row-top"><b className="tk-row-subj">{t.subject || (t.items.length ? `ออเดอร์ ${t.items.map((x) => x[1] || x[0]).slice(0, 3).join(", ")}` : tkRef(t.ref))}</b>
                  {t.unread && <i className="tk-dot" aria-label="หัวหน้าตอบใหม่" />}</span>
                <span className="tk-row-meta"><CatChip t={t} /><Pill m={TST} k={t.status} />{t.urgency !== "normal" && <Pill m={URG} k={t.urgency} />}
                  <span className="muted small">อัปเดต {fmtDT(t.updated_at)}</span></span>
                <span className="tk-row-sub muted small">{tkRef(t.ref)}{t.items.length ? ` · ออเดอร์ ${t.items.map((x) => x[1] || x[0]).join(", ")}` : ""}</span>
              </button>))}</div>}
        </div>
        <div className="card tk-detail">
          {!sel ? <p className="muted">เลือก Ticket ทางซ้ายเพื่ออ่านและตอบกลับ{canTicket ? " หรือกด เปิด Ticket ใหม่" : ""}</p> : <>
            <button type="button" className="btn-ghost tk-back" onClick={() => setCur(null)}><ArrowLeft size={14} /> กลับไปรายการ</button>
            <div className="tk-d-head"><h3 className="tk-d-title">{sel.subject || tkRef(sel.ref)}</h3>
              <button type="button" className="btn-ghost tk-x" aria-label="ปิดหน้าต่างนี้" title="ปิด (Esc)" onClick={() => setCur(null)}><X size={16} /> ปิดการดู</button></div>
            <p className="tk-row-meta" style={{ margin: "4px 0 10px" }}><CatChip t={sel} /><Pill m={URG} k={sel.urgency} />
              <span className="muted small">{tkRef(sel.ref)} · เปิด {fmtDT(sel.created_at)}{sel.items.length ? "" : " · ไม่ได้แนบออเดอร์"}</span></p>
            {msg && <p className="os-warn" style={{ margin: "0 0 8px" }}>{msg}</p>}
            <TicketBody key={sel.id} t={sel} canReply={sel.status !== "closed"} canClose={canClose} busy={busy} onSend={(x) => send(sel, x)} onClose={(note) => close(sel, note)} />
          </>}
        </div>
      </div>
      {form && <TicketForm supabase={supabase} onClose={() => setForm(false)} onDone={(d) => { setForm(false); setTab("active"); setMsg(`เปิด ${tkRef(d.ref)} ถึงหัวหน้าแล้ว`); load().then(() => setCur(d.id)); onTickets?.(); }} />}
    </div>
  );
}
