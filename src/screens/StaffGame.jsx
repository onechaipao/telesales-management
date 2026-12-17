// แอปพนักงาน: ผลงานของฉัน แบบเกม (เลเวลอาชีพ / ยศการขาย / EXP) · ข้อมูลจาก my_game, my_tls_rows (เฉพาะของฉัน), my_daily_targets, my_roster
import { useState, useEffect, useMemo } from "react";
import { ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import { Flame, Target, Sparkles, TrendingUp, TrendingDown, Trophy, Zap } from "lucide-react";
import { thb, todayIso, addDays } from "../lib/helpers";
import { monthScores } from "../lib/scores";

const money = (v) => `฿${thb(v || 0)}`;
const monthEnd = (m) => { const [y, mm] = m.split("-").map(Number); return new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10); };
export const RANK_STYLE = {
  Bronze: ["#A0623A", "#F6E7DC"], Silver: ["#6B7785", "#EEF1F4"], Gold: ["#B8860B", "#FBF3D9"], Platinum: ["#2C8C8C", "#E1F3F2"],
  Diamond: ["#3B6FD8", "#E4ECFC"], Master: ["#8A3FC7", "#F1E6FA"], Grandmaster: ["#C0392B", "#FBE5E2"],
};
const KIND = {
  perf: "ยอดเทียบเป้า", conv: "Conversion", streak: "Streak", leads_done: "บันทึกลีดครบ", cb_done: "โทรกลับตามนัด", callback_late: "นัดเลยกำหนด",
  month_target: "เป้าทั้งเดือน", sales_low: "ยอดต่ำ", qa_quality: "คุณภาพ QA", qa_excellent: "QA Excellent", qa_improved: "QA ดีขึ้น", qa_low: "QA ต่ำ",
  qa_risk: "QA Risk", qa_critical: "QA Critical", returns: "ตีกลับ",
};

export function RankBadge({ rank, level, size = 44 }) {
  const [fg, bg] = RANK_STYLE[rank] || RANK_STYLE.Bronze;
  return (
    <span className="rank-badge" style={{ width: size, height: size, background: bg, color: fg, borderColor: fg }} title={`${rank} · Lv.${level}`}>
      <b style={{ fontSize: size * 0.36 }}>{level}</b>
    </span>
  );
}

export function LevelCard({ g, compact = false }) {
  const lv = g.level, [fg] = RANK_STYLE[lv.rank] || RANK_STYLE.Bronze;
  const span = (lv.next || lv.floor + 1) - lv.floor, inLevel = lv.exp - lv.floor, pct = Math.max(0, Math.min(100, (inLevel / span) * 100));
  return (
    <div className={"card level-card" + (compact ? " compact" : "")} style={{ "--rank": fg }}>
      <RankBadge rank={lv.rank} level={lv.level} size={compact ? 46 : 64} />
      <div className="level-main">
        <div className="level-title"><b>{lv.rank}</b><span>Lv.{lv.level}</span><em>เลเวลอาชีพ</em></div>
        <div className="level-bar" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${pct}%` }} /></div>
        <div className="level-sub"><span>{thb(inLevel)} / {thb(span)} EXP</span><span>อีก {thb(Math.max(0, (lv.next || 0) - lv.exp))} EXP ขึ้น Lv.{lv.level + 1}</span></div>
      </div>
      {!compact && <div className="level-side">
        <div><Flame size={16} /> <b>{g.streak}</b><span>วันถึงเป้าติดกัน</span></div>
        <div><Zap size={16} /> <b>{g.month_gain >= 0 ? "+" : ""}{thb(g.month_gain)}</b><span>EXP เดือนนี้</span></div>
      </div>}
    </div>
  );
}

// ฉลองตอนขึ้นเลเวลหรือยศ (จำเลเวลที่เห็นล่าสุดไว้ในเครื่อง)
function useLevelUp(g, viewing) {
  const [up, setUp] = useState(null);
  useEffect(() => {
    if (!g || viewing) return;
    let seen = null; try { seen = JSON.parse(localStorage.getItem("tsm.level.seen") || "null"); } catch { /* ignore */ }
    const now = { level: g.level.level, rank: g.level.rank };
    if (seen && now.level > seen.level) setUp({ ...now, rankUp: now.rank !== seen.rank });
    try { localStorage.setItem("tsm.level.seen", JSON.stringify(now)); } catch { /* ignore */ }
  }, [g, viewing]);
  return [up, () => setUp(null)];
}

function Celebrate({ up, onClose }) {
  const [fg, bg] = RANK_STYLE[up.rank] || RANK_STYLE.Bronze;
  return (
    <div className="celebrate" role="dialog" aria-label="ขึ้นเลเวล" onClick={onClose}>
      <div className="celebrate-card" style={{ borderColor: fg, background: bg }}>
        <div className="confetti" aria-hidden="true">{Array.from({ length: 18 }, (_, i) => <i key={i} style={{ "--i": i }} />)}</div>
        <Trophy size={40} color={fg} />
        <h2 style={{ color: fg }}>{up.rankUp ? `เลื่อนยศเป็น ${up.rank}!` : `ขึ้น Lv.${up.level}!`}</h2>
        <p>{up.rankUp ? `ยินดีด้วย ตอนนี้คุณอยู่ Lv.${up.level}` : `ยศ ${up.rank} · ไปต่อเลย`}</p>
        <button className="btn-primary" onClick={onClose}>ลุยต่อ</button>
      </div>
    </div>
  );
}

// คำแนะนำจากตัวเลขจริงของเดือนนี้
function tips(me, med, pctTarget, perShift) {
  const t = [];
  if (pctTarget != null && pctTarget < 100 && perShift) t.push(["target", `ต้องการอีกวันละ ${money(perShift)} ในกะที่เหลือ ถึงจะทันเป้าเดือนนี้`]);
  if (me && med.conversion && me.conversion < med.conversion) t.push(["conv", `Conversion ${(me.conversion * 100).toFixed(1)}% ต่ำกว่าค่ากลางทีม ${(med.conversion * 100).toFixed(1)}% · ฝึกถามความต้องการและการปิดการขาย`]);
  if (me && med.basket && me.basket < med.basket) t.push(["basket", `ยอดต่อออเดอร์ต่ำกว่าค่ากลางทีม · ลองเสนอสินค้าคู่ (Upsell / Cross-sell) ทุกสาย`]);
  if (me && med.perHour && me.perHour < med.perHour) t.push(["hour", `ยอดต่อชั่วโมงสนทนายังต่ำ · จัดลำดับลีดที่มีโอกาสสูงก่อน และกระชับบทพูดช่วงเปิดสาย`]);
  if (!t.length) t.push(["good", "ผลงานเดือนนี้อยู่ระดับดีทุกด้าน รักษาจังหวะนี้ไว้ และลองท้าทายสถิติตัวเอง"]);
  return t;
}

export function MyPerformance({ supabase, viewing = false }) {
  const ym = todayIso().slice(0, 7), from = ym + "-01", to = monthEnd(ym), t = todayIso();
  const [g, setG] = useState(null);
  const [rows, setRows] = useState(null);
  const [tg, setTg] = useState([]);
  const [future, setFuture] = useState(0);
  const [err, setErr] = useState("");
  useEffect(() => {
    Promise.all([
      supabase.rpc("my_game"),
      supabase.rpc("my_tls_rows", { p_from: from, p_to: to }),
      supabase.rpc("my_daily_targets", { p_from: from, p_to: to }),
      supabase.rpc("my_roster", { p_from: addDays(t, 1), p_to: to }),
    ]).then(([a, b, c, d]) => {
      if (a.error) setErr(a.error.message); else setG(a.data);
      setRows((b.data || []).map((r) => ({ ...r, employee_id: r.who }))); setTg(c.data || []);
      setFuture((d.data || []).filter((r) => r.shift_code && !r.leave_code).length);
    });
  }, []);
  const [up, closeUp] = useLevelUp(g, viewing);
  const all = useMemo(() => (rows ? monthScores(rows, from) : []), [rows]);
  const me = all.find((p) => p.employee_id === "me");
  const med = useMemo(() => { const o = {}; for (const k of ["conversion", "basket", "perHour"]) { const v = all.map((p) => p[k]).filter((x) => x != null).sort((a, b) => a - b); o[k] = v.length ? v[v.length >> 1] : 0; } return o; }, [all]);
  const mine = (rows || []).filter((r) => r.who === "me");
  const sales = mine.reduce((s, r) => s + (+r.sales || 0), 0), orders = mine.reduce((s, r) => s + (+r.orders || 0), 0);
  const tgAll = tg.reduce((s, x) => s + +x.target, 0), last = mine.reduce((m, r) => (r.work_date > m ? r.work_date : m), "");
  const tgTo = tg.filter((x) => x.work_date <= (last || from)).reduce((s, x) => s + +x.target, 0);
  const pctTarget = tgAll ? (sales / (tgTo || tgAll)) * 100 : null;
  const left = Math.max(0, tgAll - sales), perShift = future ? left / future : null;
  const tgBy = new Map(tg.map((x) => [x.work_date, +x.target]));
  const daily = mine.filter((r) => r.sales != null).sort((a, b) => (a.work_date < b.work_date ? -1 : 1)).map((r) => ({ d: +r.work_date.slice(8), sales: +r.sales || 0, target: tgBy.get(r.work_date) }));
  const best = daily.reduce((m, x) => Math.max(m, x.sales), 0);
  const lastRow = mine.find((r) => r.work_date === last), lastTg = tgBy.get(last);
  if (err) return <div className="card coral">{err}</div>;
  if (!g || !rows) return <p className="muted">กำลังโหลด…</p>;
  return (
    <div className="sx-stack">
      {up && <Celebrate up={up} onClose={closeUp} />}
      <LevelCard g={g} />
      <div className="sx-tiles">
        <div className="sx-tile"><span>ยอดขายเดือนนี้</span><b>{money(sales)}</b><small>{orders} ออเดอร์</small></div>
        <div className="sx-tile"><span>เทียบเป้า</span><b style={{ color: pctTarget == null ? undefined : pctTarget >= 100 ? "#0F766E" : "#B2730D" }}>{pctTarget == null ? "–" : `${pctTarget.toFixed(0)}%`}</b>
          <small>{tgAll ? `เป้าทั้งเดือน ${money(tgAll)}` : "ยังไม่ได้ตั้งเป้า"}</small></div>
        <div className="sx-tile"><span>Conversion</span><b>{me ? `${(me.conversion * 100).toFixed(1)}%` : "–"}</b><small>ออเดอร์ ÷ สายที่ลูกค้ารับ</small></div>
        <div className="sx-tile"><span>สถิติสูงสุดวันเดียว</span><b>{money(best)}</b><small>เดือนนี้</small></div>
      </div>

      <div className="card mission-card">
        <h4><Target size={16} /> ภารกิจ</h4>
        <ul className="mission-list">
          {lastTg ? <Mission label={`ทำยอดให้ถึงเป้ารายวัน (${last.slice(8)}/${last.slice(5, 7)})`} cur={+lastRow?.sales || 0} max={lastTg} unit="฿" reward="สูงสุด +150 EXP" /> : null}
          {tgAll ? <Mission label="ถึงเป้าทั้งเดือน" cur={sales} max={tgAll} unit="฿" reward="+500 EXP" /> : null}
          <Mission label={`ถึงเป้าติดกัน ${Math.ceil((g.streak + 1) / 5) * 5} วัน`} cur={g.streak} max={Math.ceil((g.streak + 1) / 5) * 5} reward="+50 EXP" />
          {perShift ? <li className="mission-note">เหลืออีก {future} กะ · ต้องทำวันละ <b>{money(perShift)}</b> ถึงจะทันเป้าเดือนนี้</li> : null}
        </ul>
      </div>

      <div className="card"><h4>ยอดขายรายวัน{tgAll ? " เทียบเป้า" : ""}</h4>
        {daily.length ? <ResponsiveContainer width="100%" height={220}><ComposedChart data={daily}><CartesianGrid stroke="#EEF0F3" vertical={false} />
          <XAxis dataKey="d" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `${Math.round(v / 1000)}k`} width={36} />
          <Tooltip formatter={(v, n) => [money(v), n]} labelFormatter={(d) => `วันที่ ${d}`} />
          <Bar isAnimationActive={false} dataKey="sales" name="ยอดขาย" fill="#0F766E" radius={[3, 3, 0, 0]} />
          {tgAll > 0 && <Line isAnimationActive={false} dataKey="target" name="เป้า" stroke="#C98A3A" strokeDasharray="4 3" dot={false} />}
        </ComposedChart></ResponsiveContainer> : <p className="muted small">ยังไม่มีข้อมูลเดือนนี้</p>}
      </div>

      <div className="card"><h4><Sparkles size={16} /> โค้ชแนะนำ</h4>
        <ul className="tip-list">{tips(me, med, pctTarget, perShift).map(([k, x]) => <li key={k}>{x}</li>)}</ul>
      </div>

      <div className="card"><h4>EXP ล่าสุด</h4>
        {g.ledger.length ? <ul className="exp-list">{g.ledger.map((l, i) => (
          <li key={i}><span className={"exp-pts " + (l.points >= 0 ? "up" : "down")}>{l.points >= 0 ? <TrendingUp size={13} /> : <TrendingDown size={13} />} {l.points > 0 ? "+" : ""}{l.points}</span>
            <span className="exp-kind">{KIND[l.kind] || l.kind}</span><span className="exp-note">{l.note}</span><span className="muted small">{l.day.slice(8)}/{l.day.slice(5, 7)}</span></li>
        ))}</ul> : <p className="muted small">ยังไม่มีรายการ EXP · ระบบคำนวณทุกคืน</p>}
        <p className="muted small" style={{ marginTop: 8 }}>EXP ได้จากยอดเทียบเป้า Conversion วินัยลีด คุณภาพการขาย และอัตราตีกลับ · ระบบคำนวณใหม่ทุกคืน</p>
      </div>
    </div>
  );
}

function Mission({ label, cur, max, unit, reward }) {
  const pct = Math.max(0, Math.min(100, (cur / (max || 1)) * 100)), done = cur >= max;
  return (
    <li className={"mission" + (done ? " done" : "")}>
      <div className="mission-top"><span>{done ? "✅ " : ""}{label}</span><em>{reward}</em></div>
      <div className="level-bar small"><i style={{ width: `${pct}%` }} /></div>
      <div className="muted small">{unit === "฿" ? `${money(cur)} / ${money(max)}` : `${cur} / ${max}`}</div>
    </li>
  );
}
