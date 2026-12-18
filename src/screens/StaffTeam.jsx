// แอปพนักงาน: ทีมของฉัน · ฟีดทีม (ขึ้นเลเวล / เลื่อนยศ / ทีมถึงเป้า / กำลังใจ) + ปรบมือ + ส่งกำลังใจให้เพื่อน
import { useState, useEffect, useCallback } from "react";
import { Heart, HandHeart, PartyPopper, Trophy, Users, Send , Swords } from "lucide-react";
import { Modal } from "../ui";
import { RANK_STYLE } from "./StaffGame";

const ago = (iso) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "เมื่อสักครู่"; if (m < 60) return `${m} นาทีที่แล้ว`; const h = Math.round(m / 60);
  if (h < 24) return `${h} ชม.ที่แล้ว`; return `${Math.round(h / 24)} วันที่แล้ว`;
};

export function feedText(f) {
    if (f.kind === "level_up") return <><b>{f.nickname}</b> ขึ้น <b>Lv.{f.body.level}</b> แล้ว</>;
    if (f.kind === "rank_up") return <><b>{f.nickname}</b> เลื่อนยศเป็น <b style={{ color: (RANK_STYLE[f.body.rank] || [])[0] }}>{f.body.rank}</b> (Lv.{f.body.level}) 🎉</>;
    if (f.kind === "mission_team") return <>ทีมเราทำภารกิจ <b>“{f.body.title}”</b> สำเร็จ! 🎯</>;
    if (f.kind === "team_target") return <>ทีมเราถึงเป้ารวมของวันแล้ว <b>{f.body.pct}%</b> ทุกคนเก่งมาก</>;
    if (f.kind === "league_champion") return <><b>ทีม {f.body.team}</b> คว้าแชมป์ลีกประจำสัปดาห์ ({f.body.points} แต้ม) 🏆</>;
    if (f.kind === "duel_new" && f.body.proposed) return <>หัวหน้าเปิดดวล <b>{f.body.title}</b>{f.body.mode === "mandatory" ? "" : " (รอผู้เข้าดวลตอบรับ)"} ⚔️</>;
    if (f.kind === "duel_new") return f.body.a_team ? <>เปิดศึก <b>ทีม {f.body.a_team}</b> ปะทะ <b>ทีม {f.body.b_team}</b> ⚔️</> : <><b>{f.nickname}</b> ท้าดวลเพื่อน ⚔️</>;
    if (f.kind === "duel_won" && f.body.title) return f.body.winner === "tie" || !f.body.wname ? <>ดวล <b>{f.body.title}</b> จบเสมอ</> : <><b>{f.body.wname}</b> ชนะดวล <b>{f.body.title}</b> ⚔️</>;
    if (f.kind === "duel_won") return f.body.winner === "tie" ? <>ดวล <b>{f.body.a}</b> vs <b>{f.body.b}</b> จบเสมอ</> : <><b>{f.body.winner === "a" ? f.body.a : f.body.b}</b> ชนะดวลกับ <b>{f.body.winner === "a" ? f.body.b : f.body.a}</b> ({f.body.a_value ?? 0} : {f.body.b_value ?? 0}) ⚔️</>;
    if (f.kind === "kudos") return <><b>{f.nickname}</b> ส่งกำลังใจให้ <b>{f.body.to_nickname}</b>{f.body.note ? <> · “{f.body.note}”</> : null}</>;
    return f.kind;
}
export function feedIcon(k) { return (k === "rank_up" || k === "league_champion" ? <Trophy size={18} /> : k === "duel_new" || k === "duel_won" ? <Swords size={18} /> : k === "level_up" ? <PartyPopper size={18} /> : k === "team_target" ? <Users size={18} /> : <HandHeart size={18} />); }

export function TeamFeed({ supabase, viewing = false }) {
  const [feed, setFeed] = useState(null);
  const [mates, setMates] = useState([]);
  const [send, setSend] = useState(null);
  const [err, setErr] = useState("");
  const load = useCallback(() => supabase.rpc("my_feed").then(({ data, error }) => (error ? setErr(error.message) : setFeed(data || []))), [supabase]);
  useEffect(() => { load(); supabase.rpc("my_teammates").then(({ data }) => setMates(data || [])); }, [load]);
  const clap = async (id) => {
    if (viewing) return;
    const { error } = await supabase.rpc("feed_clap", { p_id: id });
    if (error) setErr(error.message); else load();
  };
  return (
    <div className="sx-stack">
      <div className="card team-kudos">
        <div><h4 style={{ margin: 0 }}><HandHeart size={16} /> ส่งกำลังใจให้เพื่อนในทีม</h4><p className="muted small" style={{ margin: "4px 0 0" }}>เลือกเพื่อนแล้วเขียนสั้นๆ วันละไม่เกิน 5 ครั้ง</p></div>
        <div className="mate-row">{mates.map((m) => <button key={m.employee_id} className="mate" disabled={viewing} onClick={() => setSend(m)}><span className="sx-avatar">{(m.nickname || "?").slice(0, 1)}</span><small>{m.nickname}</small></button>)}</div>
      </div>
      {err && <div className="banner-error">{err}</div>}
      <div className="card"><h4>ความเคลื่อนไหวในทีม</h4>
        {!feed ? <p className="muted">กำลังโหลด…</p> : !feed.length ? <p className="muted small">ยังไม่มีความเคลื่อนไหว · ส่งกำลังใจให้เพื่อนเป็นคนแรกได้เลย</p> : (
          <ul className="feed-list">{feed.map((f) => (
            <li key={f.id} className={"feed-item k-" + f.kind}>
              <span className="feed-ico">{feedIcon(f.kind)}</span>
              <div className="feed-body"><div>{feedText(f)}</div><small className="muted">{ago(f.at)}</small></div>
              <button className={"clap" + (f.clapped ? " on" : "")} disabled={viewing} onClick={() => clap(f.id)} aria-label="ปรบมือ" aria-pressed={f.clapped}>
                <Heart size={14} fill={f.clapped ? "currentColor" : "none"} /> {f.claps || ""}</button>
            </li>))}</ul>
        )}
      </div>
      {send && <KudosModal supabase={supabase} to={send} onClose={() => setSend(null)} onDone={() => { setSend(null); load(); }} />}
    </div>
  );
}

// การ์ดย่อในหน้าผลงาน: ความเคลื่อนไหวล่าสุด 3 รายการ + ปุ่มส่งกำลังใจ
export function TeamPulse({ supabase, viewing = false, go }) {
  const [feed, setFeed] = useState(null);
  const load = useCallback(() => supabase.rpc("my_feed").then(({ data }) => setFeed((data || []).slice(0, 3))), [supabase]);
  useEffect(() => { load(); }, [load]);
  const clap = async (id) => { if (viewing) return; await supabase.rpc("feed_clap", { p_id: id }); load(); };
  return (
    <div className="card pulse"><h4>ความเคลื่อนไหวในทีม</h4>
      {!feed ? <p className="muted small">กำลังโหลด…</p> : !feed.length ? <p className="muted small">ยังไม่มีความเคลื่อนไหว</p> : feed.map((f) => (
        <div key={f.id} className={"pulse-row k-" + f.kind}><span className="feed-ico">{feedIcon(f.kind)}</span><span className="pulse-t">{feedText(f)}</span>
          {f.kind !== "kudos" && <button className={"clap" + (f.clapped ? " on" : "")} disabled={viewing} onClick={() => clap(f.id)} aria-label="ปรบมือ" aria-pressed={f.clapped}><Heart size={13} fill={f.clapped ? "currentColor" : "none"} /> {f.claps || ""}</button>}
        </div>))}
      {go && <button className="btn-primary pulse-btn" disabled={viewing} onClick={() => go("team")}><HandHeart size={15} /> ส่งกำลังใจให้เพื่อน</button>}
    </div>
  );
}

const QUICK = ["สู้ๆ นะ 💪", "วันนี้ปิดสวยมาก 👏", "ขอบคุณที่ช่วยกัน 🙏", "เก่งมาก ไปต่อ! 🚀"];
export function KudosModal({ supabase, to, onClose, onDone }) {
  const [note, setNote] = useState(QUICK[0]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true); const { error } = await supabase.rpc("kudos_send", { p_to: to.employee_id, p_note: note }); setBusy(false);
    if (error) setErr(error.message); else onDone();
  };
  return (
    <Modal title={`ส่งกำลังใจให้ ${to.nickname}`} onClose={onClose}>
      <div className="chip-row" style={{ marginBottom: 10 }}>{QUICK.map((q) => <button key={q} className={"pill-btn" + (note === q ? " on" : "")} onClick={() => setNote(q)}>{q}</button>)}</div>
      <input value={note} maxLength={140} onChange={(e) => setNote(e.target.value)} aria-label="ข้อความ" style={{ width: "100%" }} />
      {err && <div className="banner-error" style={{ marginTop: 8 }}>{err}</div>}
      <div style={{ textAlign: "right", marginTop: 12 }}><button className="btn-primary" disabled={busy} onClick={go}><Send size={14} /> ส่งกำลังใจ</button></div>
    </Modal>
  );
}
