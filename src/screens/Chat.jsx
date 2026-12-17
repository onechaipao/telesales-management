// แชท (ใช้ทั้งแอปพนักงานและระบบหลัก): ห้องทีม · ปรึกษาซุป · แชทส่วนตัว · ห้องรวม
// สิทธิ์อ่าน/ส่งตรวจในฐานข้อมูลทุกครั้ง · ข้อความใหม่มาทันทีผ่าน Realtime (ถ้าเปิด) และโหลดซ้ำทุก 15 วินาทีเผื่อไว้
import { useState, useEffect, useRef, useCallback } from "react";
import { Send, Plus, Flag, Users, Headset, Lock, Globe, ArrowLeft, ShieldAlert } from "lucide-react";
import { Modal } from "../ui";

const PHONE = /(?:\+?66|0)\s?-?\d{1,2}\s?-?\d{3}\s?-?\d{4}|\b\d{9,10}\b/;
const ICON = { team: Users, consult: Headset, dm: Lock, all: Globe };
const time = (iso) => new Date(iso).toLocaleString("th-TH", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function Chat({ supabase, draft = null, onDraftUsed, staff = true }) {
  const [rooms, setRooms] = useState(null);
  const [room, setRoom] = useState(null);
  const [msgs, setMsgs] = useState([]);
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const [people, setPeople] = useState(null);
  const [settings, setSettings] = useState({});
  const endRef = useRef(null);
  const loadRooms = useCallback(() => supabase.rpc("chat_my_rooms").then(({ data, error }) => { if (error) setErr(error.message); else setRooms(data || []); return data || []; }), [supabase]);
  useEffect(() => {
    supabase.rpc("game_get_setting", { p_key: "chat" }).then(({ data }) => setSettings(data || {}));
    loadRooms().then((rs) => {
      if (draft) { const c = rs.find((r) => r.kind === "consult"); if (c) { setRoom(c); setText(draft); } onDraftUsed?.(); }
    });
  }, []);
  const loadMsgs = useCallback(async (r) => {
    if (!r) return;
    const { data, error } = await supabase.rpc("chat_list", { p_room: r.id });
    if (error) { setErr(error.message); return; }
    setMsgs(data || []);
    const last = (data || []).at(-1);
    if (last) supabase.rpc("chat_mark_read", { p_room: r.id, p_last: last.id }).then(() => loadRooms());
  }, [supabase]);
  useEffect(() => {
    if (!room) return undefined;
    loadMsgs(room);
    let ch = null;
    try {
      ch = supabase.channel("chat-" + room.id).on("postgres_changes", { event: "INSERT", schema: "public", table: "chat_messages", filter: `room_id=eq.${room.id}` }, () => loadMsgs(room)).subscribe();
    } catch { ch = null; }
    const t = setInterval(() => loadMsgs(room), 15000);
    return () => { clearInterval(t); if (ch) supabase.removeChannel(ch); };
  }, [room?.id]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [msgs.length]);
  const send = async () => {
    const b = text.trim(); if (!b || !room) return;
    if (settings.warn_phone !== false && PHONE.test(b) && !window.confirm("ข้อความนี้ดูเหมือนมีเบอร์โทรหรือข้อมูลลูกค้า · ห้ามส่งข้อมูลลูกค้าในแชท ยืนยันส่งต่อไหม?")) return;
    const { error } = await supabase.rpc("chat_send", { p_room: room.id, p_body: b });
    if (error) { setErr(error.message); return; }
    setText(""); setErr(""); loadMsgs(room);
  };
  const report = async (m) => {
    if (!window.confirm("รายงานข้อความนี้ให้ผู้ดูแลระบบดู? ผู้ดูแลจะเห็นเฉพาะข้อความนี้")) return;
    const { error } = await supabase.rpc("chat_report", { p_msg: m.id });
    if (error) setErr(error.message); else loadMsgs(room);
  };
  const openPeople = async () => { const { data, error } = await supabase.rpc("chat_people"); if (error) setErr(error.message); else setPeople(data || []); };
  const startDm = async (p) => {
    const { data, error } = await supabase.rpc("chat_open_dm", { p_profile: p.profile_id });
    if (error) { setErr(error.message); return; }
    setPeople(null); const rs = await loadRooms(); setRoom(rs.find((r) => r.id === data) || null);
  };
  if (!rooms) return err ? <div className="banner-error">{err}</div> : <p className="muted">กำลังโหลด…</p>;
  return (
    <div className={"chat-wrap" + (room ? " has-room" : "")}>
      <aside className="chat-rooms">
        <div className="chat-rooms-head"><b>ห้องแชท</b>{settings.rooms?.dm && <button className="btn-ghost" onClick={openPeople}><Plus size={14} /> แชทส่วนตัว</button>}</div>
        {!rooms.length && <p className="muted small" style={{ padding: 12 }}>ยังไม่มีห้องที่เปิดใช้</p>}
        {rooms.map((r) => { const I = ICON[r.kind] || Users; return (
          <button key={r.id} className={"chat-room" + (room?.id === r.id ? " on" : "")} onClick={() => { setRoom(r); setErr(""); }}>
            <span className={"chat-ico k-" + r.kind}><I size={15} /></span>
            <span className="chat-room-t"><b>{r.title}</b><small>{r.subtitle || "ยังไม่มีข้อความ"}</small></span>
            {r.unread > 0 && <em className="nav-badge">{r.unread}</em>}
          </button>); })}
      </aside>
      <section className="chat-main">
        {!room ? <div className="chat-empty muted">{staff ? "เลือกห้องทางซ้าย · มีเรื่องอยากถาม กด “ปรึกษาซุป” ได้เลย" : "เลือกห้องทางซ้ายเพื่อดูข้อความ"}</div> : <>
          <header className="chat-head">
            <button className="icon-btn chat-back" aria-label="กลับไปรายการห้อง" onClick={() => setRoom(null)}><ArrowLeft size={16} /></button>
            <div><b>{room.title}</b><small className="muted"><ShieldAlert size={11} /> อ่านได้: {room.readers}</small></div>
          </header>
          <div className="chat-msgs" role="log" aria-live="polite">
            {!msgs.length && <p className="muted small chat-empty">ยังไม่มีข้อความ เริ่มคุยได้เลย</p>}
            {msgs.map((m) => (
              <div key={m.id} className={"chat-msg" + (m.mine ? " mine" : "")}>
                {!m.mine && <small className="chat-from">{m.sender_name}</small>}
                <div className="chat-bubble">{m.body}</div>
                <small className="chat-meta">{time(m.created_at)}{m.reported ? " · รายงานแล้ว" : ""}
                  {!m.mine && !m.reported && settings.report !== false && <button className="chat-report" onClick={() => report(m)} aria-label="รายงานข้อความ" title="รายงานข้อความ"><Flag size={11} /></button>}</small>
              </div>
            ))}
            <div ref={endRef} />
          </div>
          {err && <div className="banner-error" style={{ margin: "0 12px" }}>{err}</div>}
          <div className="chat-input">
            <textarea rows={2} value={text} maxLength={2000} placeholder="พิมพ์ข้อความ · Enter เพื่อส่ง · Shift+Enter ขึ้นบรรทัดใหม่" aria-label="ข้อความ"
              onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }} />
            <button className="btn-primary" onClick={send} disabled={!text.trim()} aria-label="ส่ง"><Send size={15} /></button>
          </div>
        </>}
      </section>
      {people && (
        <Modal title="เริ่มแชทส่วนตัว" onClose={() => setPeople(null)}>
          <p className="muted small">แชทส่วนตัวอ่านได้เฉพาะ 2 คน{settings.admin_read?.dm ? " และผู้ดูแลระบบ" : ""}</p>
          <ul className="people-list">{people.map((p) => <li key={p.profile_id}><button onClick={() => startDm(p)}><b>{p.name}</b><small className="muted">{p.sub}</small></button></li>)}</ul>
        </Modal>
      )}
    </div>
  );
}
