// จอทีวี: รายงานประจำวันแบบแดชบอร์ดเต็มจอ ไม่มีแถบเลื่อน อัปเดตเองทุก 1 นาที
// ศึกทีม (เรียงตาม % เป้า) · ไต่อันดับรายคน (ยอดจากลีด) · ตัวเลขลีด · ขายล่าสุด + แจ้งเตือนเมื่อมีคนปิดการขาย
import { useState, useEffect, useMemo, useRef } from "react";
import { X, Flame, Trophy } from "lucide-react";
import { thb, todayIso, fmtDateDow } from "../lib/helpers";

const TEAM = { A: "#3B82F6", B: "#22C55E", C: "#F97316", SCM: "#A855F7" };
const tc = (t) => TEAM[t] || "#94A3B8";
const OFFS = new Set(["OFF", "EXOFF", "PH"]);
const pct = (a, b) => (b ? a / b : null);
const P0 = (v) => (v == null ? "–" : `${Math.round(v * 100)}%`);
const P1 = (v) => (v == null ? "–" : `${(v * 100).toFixed(1)}%`);
const sum = (rows, k) => rows.reduce((x, r) => x + (+r[k] || 0), 0);
function team(rows) {
  const a = { amt: sum(rows, "amt"), target: sum(rows, "target"), orders: sum(rows, "orders"), called: sum(rows, "called"), contact: sum(rows, "contact"), held: sum(rows, "held"), people: rows.filter((r) => !r.leave).length };
  return { ...a, ach: pct(a.amt, a.target), basket: pct(a.amt, a.orders), success: pct(a.orders, a.contact), pContact: pct(a.contact, a.called) };
}

function Ring({ v, size = 150, color = "#22D3EE" }) {
  const p = Math.max(0, Math.min(1, v || 0)), r = 42, c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} className="tv-ring" aria-hidden="true">
      <circle cx="50" cy="50" r={r} fill="none" stroke="rgba(255,255,255,.1)" strokeWidth="9" />
      <circle cx="50" cy="50" r={r} fill="none" stroke={color} strokeWidth="9" strokeLinecap="round" strokeDasharray={`${c * p} ${c}`} transform="rotate(-90 50 50)" />
      <text x="50" y="56" textAnchor="middle" fontSize="19" fontWeight="800" fill="#fff">{P0(v)}</text>
    </svg>
  );
}

export default function DailyTV({ supabase, date, onClose }) {
  const [d] = useState(date || todayIso());
  const [rows, setRows] = useState(null);
  const [feed, setFeed] = useState([]);
  const [now, setNow] = useState(new Date());
  const [toast, setToast] = useState(null);
  const seen = useRef(null);
  const load = () => Promise.all([supabase.rpc("daily_report", { p_date: d }), supabase.rpc("daily_sales_feed", { p_date: d, p_limit: 10 })]).then(([a, b]) => {
    if (a.data) setRows(a.data);
    const f = b.data || [];
    const key = (x) => `${x.at}|${x.emp_code}`;
    if (seen.current && f.length && !seen.current.has(key(f[0]))) { setToast(f[0]); setTimeout(() => setToast(null), 7000); }
    seen.current = new Set(f.map(key)); setFeed(f);
  });
  useEffect(() => { load(); const t = setInterval(load, 60000), c = setInterval(() => setNow(new Date()), 1000); return () => { clearInterval(t); clearInterval(c); }; }, []);
  useEffect(() => {
    const k = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    document.documentElement.requestFullscreen?.().catch(() => {});
    return () => { window.removeEventListener("keydown", k); if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {}); };
  }, []);
  const v = useMemo(() => {
    if (!rows) return null;
    const work = rows.filter((r) => !r.leave);
    const teams = [...new Set(rows.map((r) => r.team))].sort().map((t) => ({ t, ...team(rows.filter((r) => r.team === t)) }))
      .sort((a, b) => (b.ach ?? -1) - (a.ach ?? -1) || b.amt - a.amt);
    const board = work.map((r) => ({ ...r, ach: pct(+r.amt || 0, r.target) })).sort((a, b) => (+b.amt || 0) - (+a.amt || 0) || (b.orders || 0) - (a.orders || 0));
    const away = rows.filter((r) => r.leave);
    return { all: team(rows), teams, board, away, maxAmt: Math.max(1, ...board.map((r) => +r.amt || 0)) };
  }, [rows]);
  const half = v ? Math.ceil(v.board.length / 2) : 0;
  const clock = now.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const Board = ({ list, offset }) => (
    <ol className="tv-board" start={offset + 1}>{list.map((r, i) => { const rank = offset + i + 1, w = ((+r.amt || 0) / v.maxAmt) * 100;
      return (
        <li key={r.employee_id} className={rank <= 3 ? `top t${rank}` : ""}>
          <span className="tv-rank">{rank <= 3 ? <Trophy size={18} /> : rank}</span>
          <span className="tv-name"><i style={{ background: tc(r.team) }} />{r.nickname}</span>
          <span className="tv-bar"><b style={{ width: `${w}%`, background: `linear-gradient(90deg, ${tc(r.team)}55, ${tc(r.team)})` }} /></span>
          <span className="tv-amt">฿{thb(r.amt || 0)}</span>
          <span className="tv-ord">{r.orders || 0} ออเดอร์</span>
          <span className={"tv-ach" + (r.ach >= 1 ? " hit" : "")}>{r.target ? P0(r.ach) : ""}</span>
        </li>); })}</ol>
  );
  return (
    <div className="tv" role="dialog" aria-label="รายงานประจำวัน จอทีวี">
      <button className="tv-close" onClick={onClose} aria-label="ออกจากจอทีวี"><X size={18} /></button>
      {!v ? <div className="tv-loading">กำลังโหลด…</div> : <>
        <header className="tv-head">
          <div className="tv-title"><span className="tv-live"><i />LIVE</span><h1>ยอดขายวันนี้</h1><p>{fmtDateDow(d)} · {clock} · อัปเดตทุก 1 นาที</p></div>
          <div className="tv-total">
            <Ring v={v.all.ach} color={v.all.ach >= 1 ? "#22C55E" : "#22D3EE"} />
            <div><span>ยอดรวมทั้งทีม</span><b>฿{thb(v.all.amt)}</b><em>{v.all.target ? `เป้า ฿${thb(v.all.target)}` : "ยังไม่ตั้งเป้าวันนี้"}</em></div>
          </div>
          <div className="tv-gap">{v.all.target ? (v.all.amt >= v.all.target
            ? <><Flame size={34} /><b>เกินเป้าแล้ว!</b><span>+฿{thb(v.all.amt - v.all.target)}</span></>
            : <><span>อีกนิดเดียว ต้องการอีก</span><b>฿{thb(v.all.target - v.all.amt)}</b><span>ถึงเป้าวันนี้</span></>) : <><span>ออเดอร์วันนี้</span><b>{v.all.orders}</b></>}</div>
        </header>
        <section className="tv-teams">{v.teams.map((t, i) => (
          <div key={t.t} className={"tv-team" + (i === 0 && t.amt > 0 ? " lead" : "")} style={{ "--tc": tc(t.t) }}>
            <div className="tv-team-h"><b>ทีม {t.t}</b><span className="tv-pos">#{i + 1}</span></div>
            <div className="tv-team-amt">฿{thb(t.amt)}<small>{t.target ? ` / ฿${thb(t.target)}` : ""}</small></div>
            <div className="tv-prog"><b style={{ width: `${Math.min(100, (t.ach || 0) * 100)}%` }} /><span>{P0(t.ach)}</span></div>
            <div className="tv-team-k"><span><b>{t.orders}</b>ออเดอร์</span><span><b>฿{thb(t.basket || 0)}</b>Basket</span><span><b>{P1(t.success)}</b>Success</span><span><b>{t.people}</b>คนทำงาน</span></div>
          </div>))}</section>
        <section className="tv-main">
          <div className="tv-panel tv-lb"><h2>ไต่อันดับวันนี้ <small>ยอดจากลีด</small></h2>
            <div className="tv-cols"><Board list={v.board.slice(0, half)} offset={0} /><Board list={v.board.slice(half)} offset={half} /></div>
            {v.away.length > 0 && <p className="tv-away">วันนี้หยุด/ลา: {v.away.map((r) => `${r.nickname} (${OFFS.has(r.leave) ? "หยุด" : r.leave})`).join(" · ")}</p>}
          </div>
          <div className="tv-side">
            <div className="tv-kpis">
              <div><span>โทรแล้ว</span><b>{thb(v.all.called)}</b></div>
              <div><span>ติดต่อได้</span><b>{thb(v.all.contact)}</b><em>{P1(v.all.pContact)}</em></div>
              <div><span>Success Rate</span><b>{P1(v.all.success)}</b></div>
              <div><span>Basket</span><b>฿{thb(v.all.basket || 0)}</b></div>
            </div>
            <div className="tv-panel tv-feed"><h2>ขายล่าสุด</h2>
              {feed.length ? <ul>{feed.map((f, i) => (
                <li key={`${f.at}${i}`} className={i === 0 ? "new" : ""}><time>{new Date(f.at).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" })}</time>
                  <span><i style={{ background: tc(f.team) }} /><b>{f.nickname}</b> {f.product}</span><b className="tv-feed-amt">{f.amt != null ? `฿${thb(f.amt)}` : ""}</b></li>))}</ul>
                : <p className="tv-empty">ยังไม่มีออเดอร์วันนี้ · ใครจะเปิดออเดอร์แรก?</p>}
            </div>
          </div>
        </section>
        {toast && <div className="tv-toast" style={{ "--tc": tc(toast.team) }}><Flame size={36} /><div><b>{toast.nickname} ปิดการขาย!</b><span>{toast.product}{toast.amt != null ? ` · ฿${thb(toast.amt)}` : ""}</span></div></div>}
      </>}
    </div>
  );
}
