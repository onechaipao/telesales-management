// แอปพนักงาน: ผลงานของฉัน (แบบมีพลัง) · เลเวลอาชีพ / ยศการขาย / EXP · Streak · ความท้าทาย · ไต่อันดับ · ความเคลื่อนไหวในทีม
import { useState, useEffect, useMemo } from "react";
import { ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import { Flame, TrendingUp, TrendingDown, Star, X, Lightbulb } from "lucide-react";
import { thb, todayIso, addDays } from "../lib/helpers";
import { monthScores } from "../lib/scores";
import { Leaderboard } from "./StaffDeep";
import { TeamPulse } from "./StaffTeam";
import { metricName, fmtMetric, pctOf, dShort, isLead } from "../lib/missions";

const money = (v) => `฿${thb(v || 0)}`;
const monthEnd = (m) => { const [y, mm] = m.split("-").map(Number); return new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10); };
// สีของแต่ละยศ: [สีหลัก, พื้นจาง, ไล่สีตรายศ]
export const RANK_STYLE = {
  Bronze: ["#A0623A", "#F6E7DC", "#F3C9A6,#A0623A"], Silver: ["#64748B", "#EEF1F4", "#E2E8F0,#94A3B8"], Gold: ["#B8860B", "#FBF3D9", "#FDE68A,#D4A017"],
  Platinum: ["#0E7C7B", "#E1F3F2", "#A7F3EC,#14B8A6"], Diamond: ["#2563EB", "#E4ECFC", "#BFDBFE,#3B82F6"], Master: ["#7C3AED", "#F1E6FA", "#E9D5FF,#8B5CF6"],
  Grandmaster: ["#DC2626", "#FBE5E2", "#FECACA,#EF4444"],
};
const rs = (r) => RANK_STYLE[r] || RANK_STYLE.Bronze;
const KIND = {
  perf: "ยอดเทียบเป้า", conv: "Conversion", streak: "ถึงเป้าติดกัน", leads_done: "บันทึกลีดครบ", cb_done: "โทรกลับตามนัด", callback_late: "นัดเลยกำหนด",
  month_target: "เป้าทั้งเดือน", sales_low: "ยอดต่ำ", qa_quality: "คุณภาพการขาย", qa_excellent: "เคส Excellent", qa_improved: "QA ดีขึ้น", qa_low: "QA ต่ำ",
  qa_risk: "เคส Risk", qa_critical: "เคส Critical", returns: "ตีกลับ", mission: "ภารกิจ",
};

// ตรายศ: ทรงข้าวหลามตัด ไล่สีตามยศ เรืองแสงเบาๆ
export function RankBadge({ rank, level, size = 44, glow = false }) {
  const [fg, , g] = rs(rank);
  return (
    <span className={"rank-emblem" + (glow ? " glow" : "")} style={{ width: size, height: size, background: `linear-gradient(135deg, ${g})`, "--rank": fg }} title={`${rank} · Lv.${level}`}>
      <b style={{ fontSize: size * 0.36 }}>{level}</b>{size >= 80 && <small>LEVEL</small>}
    </span>
  );
}

// การ์ดเลเวลหลัก (พื้นเข้ม) · compact = ใช้ในหน้าแรก
export function LevelCard({ g, rankPos, compact = false }) {
  const lv = g.level, [fg, , grad] = rs(lv.rank), light = grad.split(",")[0];
  const span = (lv.next || lv.floor + 1) - lv.floor, inLevel = lv.exp - lv.floor, pct = Math.max(0, Math.min(100, (inLevel / span) * 100));
  const wk = g.week_gain ?? null, pw = g.prev_week_gain ?? null, trend = wk != null && pw > 0 ? ((wk - pw) / Math.abs(pw)) * 100 : null;
  return (
    <div className={"level-hero" + (compact ? " compact" : "")}>
      <RankBadge rank={lv.rank} level={lv.level} size={compact ? 64 : 104} glow />
      <div className="level-main">
        <div className="level-title"><b style={{ color: light }}>{lv.rank.toUpperCase()}</b>
          <span>เลเวลอาชีพ {lv.level}{rankPos ? ` · อันดับ ${rankPos} ในทีม` : ""}</span></div>
        <div className="level-bar" role="progressbar" aria-label="ความคืบหน้าเลเวล" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
          <i style={{ width: `${pct}%`, background: `linear-gradient(90deg, #5EEAD4, ${light})` }} /></div>
        <div className="level-sub"><span>{thb(inLevel)} / {thb(span)} EXP</span><span>อีก {thb(Math.max(0, (lv.next || 0) - lv.exp))} EXP ถึง Lv.{lv.level + 1}</span></div>
        {!compact && <div className="level-chips">
          {g.today_gain !== 0 && <span className="chip teal">{g.today_gain > 0 ? "+" : ""}{thb(g.today_gain)} EXP วันนี้</span>}
          {trend != null && <span className={"chip " + (trend >= 0 ? "gold" : "red")}>{trend >= 0 ? "▲" : "▼"} {Math.abs(trend).toFixed(0)}% จากสัปดาห์ก่อน</span>}
          <span className="chip dim">{g.month_gain >= 0 ? "+" : ""}{thb(g.month_gain)} EXP เดือนนี้</span>
        </div>}
      </div>
      <span className="level-hero-glow" style={{ background: fg }} aria-hidden="true" />
    </div>
  );
}

// แถบแจ้งขึ้น/ลงเลเวลด้านบน (ไม่บังงาน ปิดเองใน 8 วินาที) · จำเลเวลที่เห็นล่าสุดไว้ในเครื่อง
export function useLevelChange(supabase, enabled) {
  const [msg, setMsg] = useState(null);
  useEffect(() => {
    if (!enabled) return undefined;
    let t;
    supabase.rpc("my_game").then(({ data: g }) => {
      if (!g) return;
      let seen = null; try { seen = JSON.parse(localStorage.getItem("tsm.level.seen") || "null"); } catch { /* ignore */ }
      const now = { level: g.level.level, rank: g.level.rank };
      if (seen && now.level !== seen.level) {
        setMsg({ ...now, up: now.level > seen.level, rankChanged: now.rank !== seen.rank });
        t = setTimeout(() => setMsg(null), 8000);
      }
      try { localStorage.setItem("tsm.level.seen", JSON.stringify(now)); } catch { /* ignore */ }
    });
    return () => clearTimeout(t);
  }, [enabled]);
  return [msg, () => setMsg(null)];
}

export function LevelBanner({ msg, onClose, onOpen }) {
  const text = msg.up
    ? (msg.rankChanged ? <><b>เลื่อนยศเป็น {msg.rank}!</b> ตอนนี้คุณอยู่เลเวลอาชีพ {msg.level}</> : <><b>ขึ้นเลเวลอาชีพ {msg.level}!</b> ยศ {msg.rank} · ไปต่ออีกนิด</>)
    : <><b>เลเวลลดเป็น {msg.level}</b> ({msg.rank}) · ดูว่าเสีย EXP จากอะไร แล้วเก็บคืนได้</>;
  return (
    <div className={"level-banner " + (msg.up ? "up" : "down")} role="status">
      <Star size={20} aria-hidden="true" />
      <span>{text}</span>
      <button className="lb-link" onClick={onOpen}>ดูรายละเอียด</button>
      <button className="lb-close" aria-label="ปิด" onClick={onClose}><X size={16} /></button>
    </div>
  );
}

// คำแนะนำจากตัวเลขจริงของเดือนนี้
function tips(me, med, pctTarget, perShift) {
  const t = [];
  if (pctTarget != null && pctTarget < 100 && perShift) t.push(["target", `ต้องการอีกวันละ ${money(perShift)} ในกะที่เหลือ ถึงจะทันเป้าเดือนนี้`]);
  if (me && med.conversion && me.conversion < med.conversion) t.push(["conv", `Conversion ${(me.conversion * 100).toFixed(1)}% ต่ำกว่าค่ากลางทีม ${(med.conversion * 100).toFixed(1)}% · ฝึกถามความต้องการและการปิดการขาย`]);
  if (me && med.basket && me.basket < med.basket) t.push(["basket", "ยอดต่อออเดอร์ต่ำกว่าค่ากลางทีม · เสนอสินค้าคู่ (Upsell / Cross-sell) ทุกสาย"]);
  if (me && med.perHour && me.perHour < med.perHour) t.push(["hour", "ยอดต่อชั่วโมงสนทนายังต่ำ · โทรลีดที่มีโอกาสสูงก่อน และกระชับบทพูดช่วงเปิดสาย"]);
  if (!t.length) t.push(["good", "ผลงานเดือนนี้อยู่ระดับดีทุกด้าน รักษาจังหวะนี้ไว้ แล้วลองทำลายสถิติตัวเอง"]);
  return t;
}

export function Ring({ pct, color, label }) {
  const p = Math.max(0, Math.min(100, pct));
  return (
    <span className="ring" style={{ background: `conic-gradient(${color} 0 ${p}%, #E4E7EC ${p}% 100%)` }}>
      <b>{label}</b>
    </span>
  );
}

export function MyPerformance({ supabase, viewing = false, go }) {
  const ym = todayIso().slice(0, 7), from = ym + "-01", to = monthEnd(ym), t = todayIso();
  const [g, setG] = useState(null);
  const [rows, setRows] = useState(null);
  const [tg, setTg] = useState([]);
  const [future, setFuture] = useState(0);
  const [cb, setCb] = useState([]);
  const [rankPos, setRankPos] = useState(null);
  const [rk, setRk] = useState(null); // อันดับ (ตามออเดอร์) · ระยะห่างจากอันดับก่อนหน้า · อันดับเมื่อวันข้อมูลก่อนหน้า
  const [missions, setMissions] = useState([]);
  const [live, setLive] = useState(null); // ยอดที่บันทึกในลีดวันนี้ (BC เข้าช้า 1 วัน)
  const [err, setErr] = useState("");
  useEffect(() => {
    Promise.all([
      supabase.rpc("my_game"),
      supabase.rpc("my_tls_rows", { p_from: from, p_to: to }),
      supabase.rpc("my_daily_targets", { p_from: from, p_to: to }),
      supabase.rpc("my_roster", { p_from: addDays(t, 1), p_to: to }),
      supabase.rpc("my_callbacks", { p_from: t, p_to: t }),
      supabase.rpc("my_leaderboard", { p_period: "month" }),
      supabase.rpc("my_missions"),
      supabase.rpc("my_today_leads"),
    ]).then(([a, b, c, d, e, f, mi, lv]) => {
      setMissions(mi.data || []);
      setLive(lv?.data || null);
      if (!viewing && (mi.data || []).some((m) => m.new)) supabase.rpc("my_missions_seen");
      if (a.error) setErr(a.error.message); else setG(a.data);
      setRows((b.data || []).map((r) => ({ ...r, employee_id: r.who }))); setTg(c.data || []);
      setFuture((d.data || []).filter((r) => r.shift_code && !r.leave_code).reduce((n, r) => n + (r.half_leave_code ? 0.5 : 1), 0));
      setCb(e.data || []);
      const lb = (f.data || []).filter((r) => r.orders != null).sort((x, y) => y.orders - x.orders), i = lb.findIndex((r) => r.is_me);
      setRankPos(i >= 0 ? i + 1 : null);
      if (i >= 0) {
        // อันดับเทียบวันข้อมูลก่อนหน้า (ยอดเข้าจากการนำเข้า) · ห่างเป็นจำนวนออเดอร์ ซึ่งพนักงานเห็นในกระดานอยู่แล้ว ไม่เปิดเผยยอดเงินของคนอื่น
        const lastD = (b.data || []).reduce((x, r) => (r.work_date > x ? r.work_date : x), ""), prev = lastD ? addDays(lastD, -1) : "";
        const base = { pos: i + 1, n: lb.length, gap: i > 0 ? lb[i - 1].orders - lb[i].orders + 1 : null, ahead: i > 0 ? i : null, lastD };
        setRk(base);
        if (prev && prev >= from) supabase.rpc("my_leaderboard", { p_period: "month", p_date: prev }).then(({ data }) => {
          const l2 = (data || []).filter((r) => r.orders != null && +r.orders > 0).sort((x, y) => y.orders - x.orders), j = l2.findIndex((r) => r.is_me);
          setRk({ ...base, prevPos: j >= 0 ? j + 1 : null, prevD: prev });
        });
      }
    });
  }, []);
  const all = useMemo(() => (rows ? monthScores(rows, from) : []), [rows]);
  const me = all.find((p) => p.employee_id === "me");
  const med = useMemo(() => { const o = {}; for (const k of ["conversion", "basket", "perHour"]) { const v = all.map((p) => p[k]).filter((x) => x != null).sort((a, b) => a - b); o[k] = v.length ? v[v.length >> 1] : 0; } return o; }, [all]);
  const mine = (rows || []).filter((r) => r.who === "me" && r.sales != null).sort((a, b) => (a.work_date < b.work_date ? -1 : 1));
  const tgBy = new Map(tg.map((x) => [x.work_date, +x.target]));
  const sales = mine.reduce((s, r) => s + (+r.sales || 0), 0), orders = mine.reduce((s, r) => s + (+r.orders || 0), 0);
  const tgAll = tg.reduce((s, x) => s + +x.target, 0), last = mine.at(-1)?.work_date || "";
  const tgTo = tg.filter((x) => x.work_date <= (last || from)).reduce((s, x) => s + +x.target, 0);
  const pctTarget = tgAll ? (sales / (tgTo || tgAll)) * 100 : null;
  const left = Math.max(0, tgAll - sales), perShift = future ? left / future : null;
  const daily = mine.map((r) => ({ d: +r.work_date.slice(8), sales: +r.sales || 0, target: tgBy.get(r.work_date) }));
  const best = daily.reduce((m, x) => Math.max(m, x.sales), 0);
  const lastSales = +mine.at(-1)?.sales || 0;
  const todaySales = +live?.amt || 0, todayTg = tgBy.get(t), todayLabel = `${+t.slice(8)}/${+t.slice(5, 7)}`;
  // วันทำงานล่าสุด 7 วัน: ถึงเป้าไหม (สำหรับแถบ Streak) และสถิติ Streak สูงสุดเดือนนี้
  const hits = mine.filter((r) => tgBy.has(r.work_date)).map((r) => +r.sales >= tgBy.get(r.work_date));
  let bestStreak = 0, run = 0; for (const h of hits) { run = h ? run + 1 : 0; bestStreak = Math.max(bestStreak, run); }
  const last7 = hits.slice(-7);
  if (err) return <div className="card coral">{err}</div>;
  if (!g || !rows) return <p className="muted">กำลังโหลด…</p>;
  const nextStreak = Math.ceil((g.streak + 1) / 5) * 5, cbDone = cb.filter((c) => c.done).length;
  const lastLabel = last ? `${+last.slice(8)}/${+last.slice(5, 7)}` : "";
  const challenges = [
    todayTg ? { k: "day", pct: (todaySales / todayTg) * 100, color: "#0F766E", label: `${Math.min(999, Math.round((todaySales / todayTg) * 100))}%`, title: todaySales >= todayTg ? "ถึงเป้ารายวันแล้ว" : `ขาดอีก ${money(todayTg - todaySales)}`, sub: `เป้าวันนี้ (${todayLabel}) · ยอดจากลีดภายในวัน`, reward: "ได้สูงสุด +150 EXP" } : null,
    best > 0 ? { k: "best", pct: (lastSales / best) * 100, color: "#2563EB", label: `${Math.round((lastSales / best) * 100)}%`, title: "ทำลายสถิติตัวเอง", sub: `${money(lastSales)} / ${money(best)}`, reward: "สถิติใหม่ = ภูมิใจเต็มๆ" } : null,
    cb.length ? { k: "cb", pct: (cbDone / cb.length) * 100, color: "#7C3AED", label: `${cbDone}/${cb.length}`, title: "โทรกลับตามนัดให้ครบ", sub: `นัดวันนี้ ${cb.length} ราย`, reward: "ครบ รับ +10 EXP" }
      : tgAll ? { k: "month", pct: (sales / tgAll) * 100, color: "#7C3AED", label: `${Math.round((sales / tgAll) * 100)}%`, title: "ถึงเป้าทั้งเดือน", sub: `${money(sales)} / ${money(tgAll)}`, reward: "ถึงเป้า รับ +500 EXP" } : null,
  ].filter(Boolean);
  return (
    <div className="sx-stack">
      <div className="perf-top">
        <LevelCard g={g} rankPos={rankPos} />
        <div className="streak-card">
          <div className="streak-head"><Flame size={42} aria-hidden="true" /><div><b>{g.streak} วัน</b><span>ถึงเป้าติดกัน</span></div></div>
          <div className="streak-bars" aria-label="7 วันทำงานล่าสุด">{Array.from({ length: 7 }, (_, i) => { const h = last7[i - (7 - last7.length)]; return <i key={i} className={h === true ? "hit" : h === false ? "miss" : ""} />; })}</div>
          <p>อีก {nextStreak - g.streak} วันถึง <b>{nextStreak} วันติด</b> รับ +50 EXP · สถิติสูงสุดเดือนนี้ {bestStreak} วัน</p>
        </div>
        <RankCard rk={rk} />
      </div>

      <div className="asof">{last ? `ยอดขายและผลงาน: ข้อมูลถึงวันที่ ${lastLabel} (จากการนำเข้า ไม่ใช่ตัวเลขสด)` : "ยังไม่มีข้อมูลนำเข้าเดือนนี้"}</div>
      <div className="sx-tiles">
        <div className="sx-tile"><span>ยอดขายเดือนนี้</span><b>{money(sales)}</b><small>{orders} ออเดอร์</small></div>
        <div className="sx-tile"><span>เทียบเป้า</span><b style={{ color: pctTarget == null ? undefined : pctTarget >= 100 ? "#0F766E" : "#B2730D" }}>{pctTarget == null ? "–" : `${pctTarget.toFixed(0)}%`}</b>
          <small>{tgAll ? `เป้าทั้งเดือน ${money(tgAll)}` : "ยังไม่ได้ตั้งเป้า"}</small></div>
        <div className="sx-tile"><span>Conversion</span><b>{me ? `${(me.conversion * 100).toFixed(1)}%` : "–"}</b><small>ออเดอร์ ÷ สายที่ลูกค้ารับ</small></div>
        <div className="sx-tile"><span>สถิติสูงสุดวันเดียว</span><b>{money(best)}</b><small>เดือนนี้</small></div>
      </div>

      {missions.length > 0 && <>
        <div className="sec-head"><h3>ภารกิจจากหัวหน้า</h3><span>ทำสำเร็จรับ EXP เพิ่ม · ไม่สำเร็จไม่หัก</span></div>
        <div className="challenge-grid">{missions.map((m) => <MissionTile key={m.id} m={m} />)}</div>
      </>}
      {challenges.length > 0 && <>
        <div className="sec-head"><h3>ความท้าทาย</h3>{lastLabel && <span>จากข้อมูลล่าสุด {lastLabel}{perShift ? ` · เหลือ ${future} กะ ต้องทำวันละ ${money(perShift)}` : ""}</span>}</div>
        <div className="challenge-grid">{challenges.map((c) => (
          <div key={c.k} className={"challenge" + (c.pct >= 100 ? " done" : "")}>
            <Ring pct={c.pct} color={c.color} label={c.label} />
            <div><b>{c.title}</b><span>{c.sub}</span><em>{c.reward}</em></div>
          </div>))}</div>
      </>}

      <div className="perf-two">
        <Leaderboard supabase={supabase} podium />
        <TeamPulse supabase={supabase} viewing={viewing} go={go} />
      </div>

      <div className="card"><h4>ยอดขายรายวัน{tgAll ? " เทียบเป้า" : ""}</h4>
        {daily.length ? <ResponsiveContainer width="100%" height={220}><ComposedChart data={daily}><CartesianGrid stroke="#EEF0F3" vertical={false} />
          <XAxis dataKey="d" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `${Math.round(v / 1000)}k`} width={36} />
          <Tooltip formatter={(v, n) => [money(v), n]} labelFormatter={(d) => `วันที่ ${d}`} />
          <Bar isAnimationActive={false} dataKey="sales" name="ยอดขาย" fill="#0F766E" radius={[3, 3, 0, 0]} />
          {tgAll > 0 && <Line isAnimationActive={false} dataKey="target" name="เป้า" stroke="#C98A3A" strokeDasharray="4 3" dot={false} />}
        </ComposedChart></ResponsiveContainer> : <p className="muted small">ยังไม่มีข้อมูลเดือนนี้</p>}
      </div>

      <div className="card"><h4><Lightbulb size={16} /> คำแนะนำจากผลงาน</h4>
        <ul className="tip-list">{tips(me, med, pctTarget, perShift).map(([k, x]) => <li key={k}>{x}</li>)}</ul>
      </div>

      <div className="card"><h4>EXP ล่าสุด</h4>
        {g.ledger.length ? <ul className="exp-list">{g.ledger.map((l, i) => (
          <li key={i}><span className={"exp-pts " + (l.points >= 0 ? "up" : "down")}>{l.points >= 0 ? <TrendingUp size={13} /> : <TrendingDown size={13} />} {l.points > 0 ? "+" : ""}{l.points}</span>
            <span className="exp-kind">{KIND[l.kind] || l.kind}</span><span className="exp-note">{l.note}</span><span className="muted small">{l.day.slice(8)}/{l.day.slice(5, 7)}</span></li>
        ))}</ul> : <p className="muted small">ยังไม่มีรายการ EXP · ระบบคำนวณทุกคืน</p>}
        {(g.returns_pending || []).length > 0 && <ul className="exp-list" style={{ marginTop: 8 }}>{g.returns_pending.map(r => (
          <li key={r.month}><span className="exp-pts">รอตัดรอบ</span><span className="exp-kind">{KIND.returns}</span>
            <span className="exp-note">ยอดขายเดือน {r.month.slice(5, 7)}/{r.month.slice(0, 4)} ตอนนี้ตีกลับ {r.rate == null ? "-" : Number(r.rate).toFixed(1) + "%"} ({r.returned}/{r.orders} ออเดอร์)</span>
            <span className="muted small">ให้ EXP {r.settle_on.slice(8)}/{r.settle_on.slice(5, 7)}</span></li>
        ))}</ul>}
        <p className="muted small" style={{ marginTop: 8 }}>EXP ได้จากยอดเทียบเป้า Conversion วินัยลีด และคุณภาพการขาย ซึ่งคำนวณใหม่ทุกคืน · EXP จากอัตราตีกลับให้เดือนละครั้ง: ยอดขายแต่ละเดือนนับเฉพาะตีกลับที่เกิดไม่เกินสิ้นเดือนถัดไป และให้ EXP วันที่ 1 ของเดือนถัดจากนั้น</p>
      </div>
    </div>
  );
}

// การ์ดไต่อันดับ: อันดับตอนนี้ ขึ้นลงจากวันข้อมูลก่อนหน้า และต้องขายอีกกี่ออเดอร์จะแซงอันดับถัดไป (นับเป็นออเดอร์ ไม่แสดงยอดเงินของคนอื่น)
export function RankCard({ rk }) {
  if (!rk) return <div className="rank-card"><div className="rank-head"><b>–</b><span>อันดับในทีม (ออเดอร์เดือนนี้)</span></div><p>ยังไม่มีข้อมูลเดือนนี้</p></div>;
  const ch = rk.prevPos ? rk.prevPos - rk.pos : null;
  return (
    <div className="rank-card">
      <div className="rank-head"><b>#{rk.pos}<small>/{rk.n}</small></b><span>อันดับในทีม<br />ออเดอร์เดือนนี้</span></div>
      {ch != null && <div className={"rank-move " + (ch > 0 ? "up" : ch < 0 ? "down" : "same")}>{ch > 0 ? `▲ ขึ้น ${ch} อันดับ` : ch < 0 ? `▼ ลง ${-ch} อันดับ` : "● อันดับเท่าเดิม"} <span>จากวันที่ {rk.prevD.slice(8)}/{rk.prevD.slice(5, 7)}</span></div>}
      <p>{rk.pos === 1 ? "คุณอยู่อันดับ 1 ของทีม รักษาไว้!" : <>ขายอีก <b>{thb(rk.gap)} ออเดอร์</b> จะแซงขึ้นอันดับ {rk.ahead}</>}</p>
    </div>
  );
}

// ภารกิจที่หัวหน้ามอบหมาย: วงแหวนความคืบหน้า · ภารกิจทีมรวม = ยอดรวมทีม
function MissionTile({ m }) {
  const team = m.mode === "team_sum", v = team ? m.team_value : m.me?.value;
  const p = pctOf(v, m.target, m.compare), done = m.me?.done, ended = m.status === "ended";
  const daily = !!m.group_id, today = todayIso();
  const when = m.status === "upcoming" ? `เริ่ม ${dShort(m.d_from)}` : daily ? (m.d_from === today ? "ภารกิจวันนี้" : `ภารกิจวันที่ ${dShort(m.d_from)}`) : `${dShort(m.d_from)}–${dShort(m.d_to)}`;
  return (
    <div className={"challenge mission-tile" + (done ? " done" : "") + (ended && !done ? " missed" : "")}>
      <Ring pct={p} color={done ? "#0F766E" : team ? "#7C3AED" : "#D97706"} label={done ? "✓" : `${Math.round(p)}%`} />
      <div>
        <b>{m.title}{m.new && <span className="new-dot">ใหม่</span>}</b>
        <span>{team ? (m.team === "*" ? "ทั้งบริษัทรวมกัน · " : `ทีม${m.team ? " " + m.team : ""} รวมกัน · `) : ""}{metricName(m.metric)}{isLead(m.metric) && m.params?.product ? ` (${m.params.product})` : ""} {fmtMetric(m.metric, v)} / {fmtMetric(m.metric, m.target)}</span>
        <span>{when} · จาก {m.by || "หัวหน้า"}{m.d_from === m.d_to && (isLead(m.metric) || ["sales", "orders", "pct_target"].includes(m.metric)) ? " · ยอดจากลีดภายในวัน" : ""}</span>
        {m.note && <span className="mission-msg">“{m.note}”</span>}
        <em>{done ? `สำเร็จแล้ว ได้ +${m.exp} EXP` : ended ? "ไม่สำเร็จ ครั้งหน้าเอาใหม่" : p >= 100 ? `ถึงเป้าแล้ว! รับ +${m.exp} EXP ตอนระบบคำนวณคืนนี้` : `สำเร็จ รับ +${m.exp} EXP`}</em>
      </div>
    </div>
  );
}
