// TSM แอปพนักงาน: หน้าแรก ปฏิทินวันหยุดของฉัน และรายละเอียดรายวัน (ข้อมูลจาก Runrat)
import { useState, useEffect, useRef } from "react";
import { ChevronLeft, ChevronRight, CalendarDays, TrendingUp, Megaphone, Trophy, Flame, PhoneCall, ShoppingBag, Wallet, Star } from "lucide-react";
import { Modal } from "../ui";
import { thb, todayIso, fmtDateDow, fmtShort, addDays, monthStart } from "../lib/helpers";
import { monthScores } from "../lib/scores";
import { LevelCard, Ring, RankBadge } from "./StaffGame";
import { pctOf } from "../lib/missions";
import { ArenaToday } from "./Arena";
import OrderStatusHome from "./OrderStatusHome";

const money = (v) => `฿${thb(v || 0)}`;
const lastDay = (m) => { const [y, mm] = m.split("-").map(Number); return new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10); };
const shiftM = (m, k) => { const [y, mm] = m.split("-").map(Number); return new Date(Date.UTC(y, mm - 1 + k, 1)).toISOString().slice(0, 10); };
const TH_M = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const monthLabel = (m) => `${TH_M[+m.slice(5, 7) - 1]} ${+m.slice(0, 4) + 543}`;
const status = (r) => (r?.leave_code ? r.leave_name || r.leave_code : r?.shift_code ? "วันทำงาน" : "ยังไม่มีตารางกะของวันนี้");

export function TsmHome({ supabase, info, go, openDay, unread }) {
  const t = todayIso(), m = monthStart(t);
  const [d, setD] = useState(null);
  useEffect(() => {
    Promise.all([
      supabase.rpc("my_roster", { p_from: t, p_to: addDays(t, 6) }),
      supabase.rpc("my_tls_rows", { p_from: m, p_to: lastDay(m) }),
      supabase.rpc("my_daily_targets", { p_from: m, p_to: lastDay(m) }),
      supabase.rpc("my_game"),
      supabase.rpc("my_today_leads"),
      supabase.rpc("my_missions"),
      supabase.rpc("my_leaderboard", { p_period: "month" }),
    ]).then(([a, b, c, g, l, mi, lb]) => setD({ week: a.data || [], rows: (b.data || []).map((r) => ({ ...r, employee_id: r.who })), tg: c.data || [], game: g.data || null, live: l.data || null, missions: mi.data || [], lb: lb.data || [] }));
  }, []);
  if (!d) return <p className="muted">กำลังโหลด…</p>;
  const all = monthScores(d.rows, m), me = all.find((p) => p.employee_id === "me");
  const mine = d.rows.filter((r) => r.who === "me"), last = mine.reduce((x, r) => (r.work_date > x ? r.work_date : x), "");
  const tgAll = d.tg.reduce((s, x) => s + +x.target, 0), tgTo = d.tg.filter((x) => x.work_date <= (last || m)).reduce((s, x) => s + +x.target, 0);
  const byDay = Object.fromEntries(d.week.map((r) => [r.work_date, r]));
  const week = Array.from({ length: 7 }, (_, i) => addDays(t, i));
  return (
    <div className="sx-stack home-v2">
      <div className="sx-hero hero-wow">
        <div className="hero-hi">
          <div className="sx-hero-k">สวัสดี {info?.nickname || ""} · วันนี้ {fmtDateDow(t)}</div>
          <b>{status(byDay[t])}</b>
          <div className="sx-hero-btns">
            <button className="sx-btn-light" onClick={() => go("perf")}><TrendingUp size={14} /> ผลงานของฉัน</button>
            {last && <button className="sx-btn-light" onClick={() => openDay(last)}>ผลงานล่าสุด ({fmtShort(last)})</button>}
            {unread > 0 && <button className="sx-btn-light" onClick={() => go("news")}><Megaphone size={14} /> ข่าวใหม่ {unread}</button>}
          </div>
        </div>
        <HeroStats d={d} t={t} mine={mine} go={go} />
      </div>
      <div className="home-chase">
        {d.game && <NextLevel g={d.game} missions={d.missions} go={go} />}
        <MissionCard missions={d.missions} go={go} />
      </div>
      <LiveToday live={d.live} />
      <ArenaToday supabase={supabase} compact go={() => go("arena")} />
      <OrderStatusHome supabase={supabase} from={m} fallback chartH={120} onMore={() => go("orders")} moreLabel="ดูออเดอร์ที่ยังไม่สำเร็จ →" />
      <div className="asof">ผลงานเดือนนี้ · {last ? `ข้อมูลถึงวันที่ ${fmtShort(last)} (จากการนำเข้า ไม่ใช่ตัวเลขสด)` : "ยังไม่มีข้อมูลนำเข้าเดือนนี้"}</div>
      <div className="sx-tiles">
        <div className="sx-tile"><span>ยอดขายเดือนนี้</span><b>{money(me?.sales)}</b><small>{me ? `${mine.reduce((x, r) => x + (+r.orders || 0), 0)} ออเดอร์` : "ยังไม่มีข้อมูล"}</small></div>
        <div className="sx-tile"><span>เทียบเป้า</span><b>{tgAll ? `${(((me?.sales || 0) / (tgTo || tgAll)) * 100).toFixed(0)}%` : "–"}</b><small>{tgAll ? `เป้าทั้งเดือน ${money(tgAll)} · ยังขาด ${money(Math.max(0, tgAll - (me?.sales || 0)))}` : "หัวหน้ายังไม่ได้ตั้งเป้า"}</small></div>
        <div className="sx-tile"><span>Conversion</span><b>{me ? `${(me.conversion * 100).toFixed(1)}%` : "–"}</b><small>ออเดอร์ ÷ สายที่ลูกค้ารับ</small></div>
        <div className="sx-tile"><span>กลุ่ม</span><b style={{ fontSize: 17 }}>{me?.group || "–"}</b><small>{me ? `ควรพัฒนา: ${me.gap}` : ""}</small></div>
      </div>
      <div className="card home-week"><div className="card-head-row"><h4 style={{ margin: 0 }}>7 วันข้างหน้า</h4><button className="btn-link" onClick={() => go("roster")}><CalendarDays size={13} /> ดูทั้งเดือน</button></div>
        <div className="sx-week">{week.map((x) => <button key={x} type="button" className={"sx-week-d" + (x === t ? " today" : "") + (byDay[x]?.leave_code ? " off" : "")} onClick={() => openDay(x)}>
          <span>{fmtShort(x)}</span><b>{byDay[x]?.leave_code || (byDay[x]?.shift_code ? "ทำงาน" : "–")}</b></button>)}</div>
      </div>
    </div>
  );
}

// ตัวเลขนับขึ้นตอนโหลด/เปลี่ยนค่า (ปิดเองถ้าผู้ใช้ตั้งลดการเคลื่อนไหว)
export function CountUp({ value, fmt = (v) => thb(Math.round(v)) }) {
  const v = +value || 0;
  const [n, setN] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    const raf = typeof window !== "undefined" && window.requestAnimationFrame;
    const still = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    if (!raf || still || !v) { setN(v); from.current = v; return undefined; }
    const a = from.current, t0 = performance.now(); let id;
    const step = (now) => { const k = Math.min(1, (now - t0) / 800), e = 1 - (1 - k) ** 3; setN(a + (v - a) * e); if (k < 1) id = raf(step); else from.current = v; };
    id = raf(step);
    return () => window.cancelAnimationFrame?.(id);
  }, [v]);
  return <>{fmt(n)}</>;
}

function useNow(ms) { const [n, setN] = useState(() => Date.now()); useEffect(() => { const id = setInterval(() => setN(Date.now()), ms); return () => clearInterval(id); }, [ms]); return n; }
export function useLeft(t) {
  const now = useNow(30000), end = new Date(addDays(t, 1) + "T00:00:00+07:00").getTime(), left = Math.max(0, end - now);
  return `${Math.floor(left / 3600e3)} ชม. ${String(Math.floor((left % 3600e3) / 60e3)).padStart(2, "0")} นาที`;
}

// กลางแถบเขียว: เป้าวันนี้ (วงแหวน) · อันดับของฉันในทีม (ตามออเดอร์เดือนนี้) · ถึงเป้าติดกัน
export function HeroStats({ d, t, mine, go }) {
  const left = useLeft(t);
  const tgToday = +(d.tg.find((x) => x.work_date === t)?.target || 0), amt = +(d.live?.amt || 0), p = tgToday ? (amt / tgToday) * 100 : 0;
  const tgBy = new Map(d.tg.map((x) => [x.work_date, +x.target]));
  const own = [...mine].filter((r) => r.sales != null).sort((a, b) => (a.work_date < b.work_date ? -1 : 1));
  let bestRun = 0, run = 0; for (const r of own) { if (!tgBy.has(r.work_date)) continue; run = +r.sales >= tgBy.get(r.work_date) ? run + 1 : 0; bestRun = Math.max(bestRun, run); }
  const streak = d.game?.streak ?? 0;
  const lb = (d.lb || []).filter((r) => r.orders != null).sort((x, y) => y.orders - x.orders), i = lb.findIndex((r) => r.is_me);
  const gap = i > 0 ? lb[i - 1].orders - lb[i].orders + 1 : null;
  return (
    <div className="hero-stats">
      <div className="hero-stat">
        <Ring pct={p} color={p >= 100 ? "#5EEAD4" : "#FBBF24"} label={tgToday ? `${Math.min(999, Math.round(p))}%` : "–"} />
        <div><span>เป้าวันนี้</span><b>{tgToday ? (p >= 100 ? "ถึงเป้าแล้ว!" : `อีก ${money(tgToday - amt)}`) : amt > 0 ? `โบนัส ${money(amt)}` : "วันนี้ไม่มีเป้า"}</b>
          <small>{tgToday ? `เหลือเวลา ${left} · ยอดจากลีดภายในวัน` : "วันหยุด/ไม่มีเป้า · ยอดวันนี้นับรวมเดือน ไม่ทำให้ถึงเป้าติดกันขาด"}</small></div>
      </div>
      <button type="button" className="hero-stat" onClick={() => go("perf")}>
        <span className="hero-ico"><Trophy size={22} /></span>
        <div><span>อันดับในทีมเดือนนี้</span><b>{i >= 0 ? <>#{i + 1} <small>/ {lb.length} คน</small></> : "–"}</b>
          <small>{i < 0 ? "ยังไม่มีผลงานนำเข้าเดือนนี้" : i === 0 ? "คุณนำทีมอยู่! รักษาไว้" : `อีก ${thb(gap)} ออเดอร์ แซงอันดับ ${i}`}</small></div>
      </button>
      <button type="button" className={"hero-stat" + (streak > 0 ? " hot" : "")} onClick={() => go("perf")}>
        <span className="hero-ico"><Flame size={22} /></span>
        <div><span>ถึงเป้าติดกัน</span><b>{streak} <small>วัน</small></b>
          <small>{streak > 0 && streak > bestRun ? "กำลังทำสถิติใหม่!" : bestRun > 0 ? `สถิติเดือนนี้ ${bestRun} วัน · อีก ${bestRun - streak + 1} วันทำลายสถิติ` : "ถึงเป้าวันนี้เพื่อเริ่มนับ"}</small></div>
      </button>
    </div>
  );
}

// วันนี้ (จากลีด): ไอคอน สี ตัวเลขนับขึ้น และเทียบเมื่อวาน
const LIVE = [["called", "ลีดที่โทรแล้ว", PhoneCall, "#2563EB", (v) => thb(Math.round(v))], ["sold", "ลีดที่ขายได้", ShoppingBag, "#0F766E", (v) => thb(Math.round(v))], ["amt", "ยอดจากลีด", Wallet, "#B45309", (v) => money(Math.round(v))]];
export function LiveToday({ live }) {
  if (!live) return null;
  const prev = live.prev || null;
  return (
    <div className="card live-card">
      <div className="card-head-row"><h4 style={{ margin: 0 }}><span className="live-dot" aria-hidden="true" /> วันนี้ (จากลีด)</h4><span className="muted small">อัปเดตทันทีที่บันทึกผลลีด</span></div>
      <div className="live-nums wow">{LIVE.map(([k, l, I, c, f]) => {
        const v = +live[k] || 0, y = prev ? +prev[k] || 0 : null, diff = y == null ? null : v - y;
        return (
          <div key={k} className="live-num" style={{ "--lc": c }}>
            <span className="live-ico"><I size={20} /></span>
            <div><b><CountUp value={v} fmt={f} /></b><span>{l}</span>
              {y != null && <em className={diff >= 0 && y > 0 ? "up" : ""}>{y === 0 ? (v > 0 ? "เมื่อวาน 0 · วันนี้นำแล้ว" : "เมื่อวาน 0") : diff >= 0 ? `▲ ${f(diff)} จากเมื่อวาน (${f(y)})` : `อีก ${f(-diff)} เท่าเมื่อวาน (${f(y)})`}</em>}</div>
          </div>);
      })}</div>
      <p className="muted small" style={{ margin: 0 }}>ยอดเบื้องต้นจากที่บันทึกในลีด ยอดจริงตาม BC จะเข้าระบบหลังนำเข้าข้อมูล และอาจไม่ตรงกัน</p>
    </div>
  );
}

// การ์ดเลเวล + สิ่งที่ไล่ตามต่อ: เลเวลถัดไป ยศถัดไป และ EXP จากภารกิจที่เปิดอยู่
export function nextRankInfo(g) {
  const lv = g?.level, ranks = g?.ranks || [];
  if (!lv || !ranks.length) return null;
  let acc = 0; const starts = ranks.map((r) => { const s = acc + 1; acc += +r.levels || 0; return { ...r, start: s }; });
  const rankAt = (L) => { for (const r of starts) if (!(+r.levels) || L < r.start + +r.levels) return r; return starts[starts.length - 1]; };
  const nx = starts.find((r) => r.start > lv.level);
  if (!nx) return { next: lv.level + 1, nextRank: null };
  let need = Math.max(0, (lv.next || 0) - lv.exp); for (let L = lv.level + 2; L <= nx.start; L++) need += +rankAt(L).exp || 0;
  return { next: lv.level + 1, nextRank: nx.name, at: nx.start, need, newRankNext: nx.start === lv.level + 1 };
}
export function NextLevel({ g, missions, go }) {
  const ni = nextRankInfo(g), lv = g.level;
  const open = (missions || []).filter((m) => m.status !== "ended" && m.status !== "upcoming" && !m.me?.done);
  const expM = open.reduce((s, m) => s + (+m.exp || 0), 0);
  return (
    <button type="button" className="level-link home-level" onClick={() => go("perf")} aria-label="ดูผลงานของฉัน">
      <LevelCard g={g} compact />
      {ni && <div className="next-up">
        <div className="next-up-main">
          {ni.nextRank ? <RankBadge rank={ni.nextRank} level={ni.at} size={46} glow /> : <span className="hero-ico dark"><Star size={20} /></span>}
          <div><span>สิ่งที่รออยู่ข้างหน้า</span>
            <b>{ni.newRankNext ? `Lv.${ni.next} = ขึ้นยศ ${ni.nextRank.toUpperCase()}!` : ni.nextRank ? `ยศ ${ni.nextRank.toUpperCase()} ที่ Lv.${ni.at}` : `Lv.${ni.next}`}</b>
            <small>{ni.nextRank ? `อีก ${thb(ni.need)} EXP · ปลดล็อกตรายศใหม่` : `อีก ${thb(Math.max(0, (lv.next || 0) - lv.exp))} EXP`}</small></div>
        </div>
        <div className="next-up-chips">
          {g.today_gain !== 0 && <span className="chip teal">{g.today_gain > 0 ? "+" : ""}{thb(g.today_gain)} EXP วันนี้</span>}
          {expM > 0 && <span className="chip gold">ภารกิจที่เปิดอยู่ รวม +{thb(expM)} EXP</span>}
          <span className="chip dim">ยอดเทียบเป้ารายวันได้ EXP ทุกวัน</span>
        </div>
      </div>}
    </button>
  );
}

// ภารกิจที่ใกล้สำเร็จ (ย้ายมาจากแถวชวนลุ้นเดิม)
export function MissionCard({ missions, go }) {
  const ms = (missions || []).filter((m) => m.status !== "ended" && m.status !== "upcoming" && !m.me?.done)
    .map((m) => ({ ...m, p: pctOf(m.mode === "team_sum" ? m.team_value : m.me?.value, m.target, m.compare) })).sort((a, b) => b.p - a.p);
  const near = ms.filter((m) => m.p >= 70 && m.p < 100), showM = (near.length ? near : ms).slice(0, 3);
  return (
    <button type="button" className="hype-card home-missions" onClick={() => go("perf")}>
      <h4>{near.length ? "ภารกิจที่ใกล้สำเร็จ" : "ภารกิจของคุณ"}</h4>
      {showM.length ? showM.map((m) => <div key={m.id} className="hype-body"><Ring pct={m.p} color="#7C3AED" label={`${Math.round(m.p)}%`} />
        <div><b>{m.title}</b><span>{m.p >= 70 ? `อีกนิดเดียว รับ +${m.exp} EXP` : `ทำสำเร็จรับ +${m.exp} EXP`}</span></div></div>)
        : <p className="muted small" style={{ margin: 0 }}>ยังไม่มีภารกิจที่เปิดอยู่ตอนนี้</p>}
    </button>
  );
}

export function TsmRoster({ supabase, openDay }) {
  const [m, setM] = useState(monthStart(todayIso()));
  const [rows, setRows] = useState(null);
  const [sales, setSales] = useState({});
  useEffect(() => {
    setRows(null); setSales({});
    supabase.rpc("my_roster", { p_from: m, p_to: lastDay(m) }).then(({ data }) => setRows(data || []));
    supabase.rpc("my_tls_rows", { p_from: m, p_to: lastDay(m) }).then(({ data }) => setSales(Object.fromEntries((data || []).filter((r) => r.who === "me").map((r) => [r.work_date, r]))));
  }, [m]);
  const by = Object.fromEntries((rows || []).map((r) => [r.work_date, r]));
  const lead = (new Date(m + "T00:00:00").getDay() + 6) % 7, t = todayIso();
  const days = []; for (let x = m; x <= lastDay(m); x = addDays(x, 1)) days.push(x);
  const work = (rows || []).filter((r) => r.shift_code).length, off = (rows || []).filter((r) => r.leave_code).length;
  const total = Object.values(sales).reduce((s, r) => s + (+r.sales || 0), 0);
  return (
    <>
      <div className="staff-bar">
        <button className="icon-btn" aria-label="เดือนก่อน" onClick={() => setM(shiftM(m, -1))}><ChevronLeft size={16} /></button>
        <b className="sx-month">{monthLabel(m)}</b>
        <button className="icon-btn" aria-label="เดือนถัดไป" onClick={() => setM(shiftM(m, 1))}><ChevronRight size={16} /></button>
        <span className="sx-chip">ทำงาน {work} วัน</span><span className="sx-chip off">หยุด/ลา {off} วัน</span>
        {total > 0 && <span className="sx-chip money">ยอดขาย {money(total)}</span>}
        <span className="muted small sx-hint">คลิกวันที่เพื่อดูผลงานของวันนั้น</span>
      </div>
      <div className="card staff-cal">
        {["จ", "อ", "พ", "พฤ", "ศ", "ส", "อา"].map((x) => <div key={x} className="staff-cal-h">{x}</div>)}
        {[...Array(lead).fill(null), ...days].map((x, i) => {
          if (!x) return <div key={"e" + i} />;
          const r = by[x], s = +sales[x]?.sales || 0;
          return (
            <button type="button" key={x} onClick={() => openDay(x)} className={"staff-cal-d" + (x === t ? " today" : "") + (r?.leave_code ? " off" : "") + (x > t ? " future" : "")}>
              <div className="staff-cal-n">{+x.slice(8)}</div>
              {r?.leave_code ? <b>{r.leave_name || r.leave_code}</b> : r?.shift_code ? <span>ทำงาน</span> : null}
              {s > 0 && <em className="staff-cal-s">฿{thb(s)}</em>}
            </button>
          );
        })}
      </div>
    </>
  );
}

export function TsmDayDetail({ supabase, day, onClose }) {
  const [d, setD] = useState(null);
  useEffect(() => {
    Promise.all([supabase.rpc("my_roster", { p_from: day, p_to: day }), supabase.rpc("my_tls_rows", { p_from: day, p_to: day }), supabase.rpc("my_daily_targets", { p_from: day, p_to: day })])
      .then(([a, b, c]) => setD({ ros: a.data?.[0] || null, rows: b.data || [], tg: c.data?.[0]?.target }));
  }, [day]);
  const me = d?.rows.find((r) => r.who === "me");
  const sold = (d?.rows || []).filter((r) => +r.sales > 0).sort((a, b) => b.sales - a.sales);
  const rank = me && +me.sales > 0 ? sold.findIndex((r) => r.who === "me") + 1 : null;
  const K = (l, v, sub) => <div><span>{l}</span><b>{v}</b>{sub && <i>{sub}</i>}</div>;
  return (
    <Modal title={fmtDateDow(day)} wide onClose={onClose}>
      {!d ? <p className="muted">กำลังโหลด…</p> : (
        <div className="sx-day">
          <div className="sx-day-shift"><b>{status(d.ros)}</b>{d.tg ? <span className="muted small" style={{ marginLeft: "auto" }}>เป้าวันนี้ {money(d.tg)}</span> : null}</div>
          {!me ? <p className="muted">{day > todayIso() ? "ยังไม่ถึงวันนี้" : "ยังไม่มีข้อมูลของวันนี้ (ขึ้นหลังหัวหน้านำเข้าข้อมูลจาก Runrat)"}</p>
            : me.status_code ? <p>ในชีตบันทึกไว้ว่า <b>{me.status_code}</b></p> : (
            <div className="sx-kpis">
              {K("ยอดขาย", money(me.sales), d.tg ? `${((me.sales / d.tg) * 100).toFixed(0)}% ของเป้า` : null)}
              {K("ออเดอร์", thb(me.orders))}
              {K("Conversion", me.answered ? `${((me.orders / me.answered) * 100).toFixed(1)}%` : "–", "ออเดอร์ ÷ สายที่ลูกค้ารับ")}
              {K("ลีดที่โทร / สายที่ลูกค้ารับ", `${thb(me.leads_called)} / ${thb(me.answered)}`)}
              {K("เวลาสนทนา", me.talk_hours != null ? `${Math.floor(me.talk_hours)} ชม. ${Math.round((me.talk_hours % 1) * 60)} นาที` : "–", me.talk_hours > 0 ? `ยอด/ชม. ${money(me.sales / me.talk_hours)}` : null)}
              {K("อันดับยอดขายวันนี้", rank ? `${rank} / ${sold.length}` : "–")}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
