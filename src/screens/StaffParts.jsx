import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { ChevronLeft, ChevronRight, Clock, Store, ArrowRight, Trophy, TrendingUp, Megaphone, Pin, AlertTriangle, Search, BookOpen, ExternalLink, Copy, Check, Target, Lightbulb, ThumbsUp, Activity, TrendingDown, FileText, Eye, CheckCircle2 } from "lucide-react";
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip } from "recharts";
import { coachTips, diagnose } from "../lib/coach";
import { Modal } from "../ui";
import { thb, todayIso, monthStart, fmtDate, fmtDateDow, addDays, TH_DOW, dowOf } from "../lib/helpers";
import { money, pctS } from "./DeepDive";
import { TierTable, planSummary } from "./Commission";
import { safeUrl } from "./Knowledge";
import PdfView from "../components/PdfView";
import KbCard from "../components/KbCard";
import { pdfThumbFor } from "../lib/pdfThumb";
import { RichView, textOf, headingIds, sanitizeHtml, readMinutes, catColor } from "../lib/richText";

const n = (v) => Number(v) || 0;
const div = (a, b) => (b ? a / b : null);
const ymd = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
const lastDay = (d) => { const x = new Date(d + "T00:00:00"); return ymd(new Date(x.getFullYear(), x.getMonth() + 1, 0)); };
const shiftMonth = (d, m) => { const x = new Date(d + "T00:00:00"); return ymd(new Date(x.getFullYear(), x.getMonth() + m, 1)); };
const TH_MONTH = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const monthLabel = (d) => { const x = new Date(d + "T00:00:00"); return `${TH_MONTH[x.getMonth()]} ${x.getFullYear() + 543}`; };
const fmtShortD = (d) => `${Number(d.slice(8))} ${["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."][Number(d.slice(5, 7)) - 1]}`;
const kS = (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(v >= 1e5 ? 0 : 1)}k` : thb(v));
export const newsWhen = (t) => new Date(t).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" });

/* ---------------- copy the day's page names (the only copy the staff view allows) ---------------- */
export async function copyText(text) {
  try { if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; } } catch { /* fall back below */ }
  const ta = document.createElement("textarea");
  ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
  document.body.appendChild(ta); ta.select();
  window.__scAllowCopy = true;
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  window.__scAllowCopy = false; ta.remove();
  return ok;
}
export function CopyPages({ names, day, icon }) {
  const [done, setDone] = useState("");
  const run = async () => {
    const ok = await copyText(names.join("\n"));
    setDone(ok ? `คัดลอก ${names.length} เพจแล้ว` : "คัดลอกไม่สำเร็จ");
    setTimeout(() => setDone(""), 2500);
  };
  if (icon) {
    return (
      <button type="button" className={"sx-copy-ic" + (done ? " done" : "")} onClick={run} aria-label={`คัดลอกรายชื่อเพจ ${day}`} title={done || `คัดลอกรายชื่อเพจ (${names.length})`}>
        {done ? <Check size={12} /> : <Copy size={12} />}
      </button>
    );
  }
  return (
    <span className="sx-copy">
      <button type="button" className="btn-secondary" onClick={run} aria-label={`คัดลอกรายชื่อเพจ ${day}`}><Copy size={14} /> คัดลอกรายชื่อเพจ</button>
      {done && <span className="small" style={{ color: "#2F6F5E" }}>{done}</span>}
    </span>
  );
}

/* ---------------- commission estimate ---------------- */
export function CommissionCard({ supabase, month }) {
  const [c, setC] = useState(undefined);
  useEffect(() => { let off = false; setC(undefined); supabase.rpc("my_commission", { p_month: month }).then(({ data }) => { if (!off) setC(data?.[0] || null); }); return () => { off = true; }; }, [month]);
  if (!c || !c.plan_name) return null;
  const pct = c.next_tier ? Math.min(100, (n(c.sales) / n(c.next_tier)) * 100) : 100;
  return (
    <div className="card comm-card">
      <h4>ค่าคอมมิชชั่น (ประมาณการ) <span className="muted small">· {c.plan_name}</span></h4>
      <div className="comm-card-grid">
        <div><div className="muted small">ได้แล้วจากยอดถึง {fmtDate(c.data_to)}</div><div className="comm-big">{money(n(c.commission))}</div><div className="small">ยอดขาย {money(n(c.sales))}</div></div>
        <div><div className="muted small">ถ้าขายแบบนี้ต่อจนสิ้นเดือน (อีก {c.remaining_shifts} กะ)</div><div className="comm-big">{money(n(c.projected_commission))}</div><div className="small">ยอดคาดการณ์ {money(n(c.projected_sales))}</div></div>
      </div>
      {c.next_tier && (
        <div className="comm-progress"><div className="small">อีก <b>{money(n(c.next_tier) - n(c.sales))}</b> ถึงขั้นถัดไป ({money(n(c.next_tier))}) → ค่าคอม {money(n(c.next_tier_commission))}</div>
          <div className="comm-bar"><span style={{ width: `${pct}%` }} /></div></div>
      )}
      <details className="comm-more"><summary>วิธีคิดค่าคอม</summary>
        <div className="small" style={{ marginTop: 8 }}>{planSummary(c)}</div>
        <TierTable plan={c} />
        {c.note && <p className="small">{c.note}</p>}
      </details>
      <p className="muted small">เป็นตัวเลขประมาณการจากยอดขาย BC ในระบบ ไม่ใช่ยอดจ่ายจริง</p>
    </div>
  );
}

/* ---------------- one day: shift, pages and how it went ---------------- */
export function DayDetail({ supabase, day, onClose }) {
  const [d, setD] = useState(null);
  useEffect(() => {
    let off = false;
    Promise.all([
      supabase.rpc("my_daily", { p_from: day, p_to: day }), supabase.rpc("my_pages", { p_from: day, p_to: day }),
      supabase.rpc("my_assignments", { p_from: day, p_to: day }), supabase.rpc("my_roster", { p_from: day, p_to: day }),
      supabase.rpc("my_rank", { p_from: day, p_to: day }),
    ]).then(([a, b, c, r, k]) => { if (!off) setD({ day: a.data?.[0] || {}, pages: b.data || [], asg: c.data || [], ros: r.data?.[0] || null, rank: k.data?.[0] || null }); });
    return () => { off = true; };
  }, [day]);
  const future = day > todayIso();
  const x = d?.day || {};
  const sales = n(x.bc_sales), orders = x.bc_orders == null ? null : n(x.bc_orders), leads = n(x.est_leads), eo = n(x.est_orders);
  const conv = leads > 0 ? eo / leads : null, med = x.team_median_conv == null ? null : n(x.team_median_conv);
  const pageRows = useMemo(() => {
    if (!d) return [];
    const by = new Map(d.pages.map((p) => [p.page_name, p]));
    d.asg.forEach((a) => { if (!by.has(a.page_name)) by.set(a.page_name, { page_name: a.page_name }); });
    return [...by.values()].sort((p, q) => n(q.bc_sales) - n(p.bc_sales) || n(q.est_leads) - n(p.est_leads));
  }, [d]);
  const ros = d?.ros;
  return (
    <Modal title={fmtDateDow(day)} wide onClose={onClose}>
      {!d ? <p className="muted">กำลังโหลด…</p> : (
        <div className="sx-day">
          <div className="sx-day-shift">
            <Clock size={16} />
            {ros?.leave_code ? <span><b>{ros.leave_name || ros.leave_code}</b></span>
              : ros?.shift_code ? <span>กะ <b>{ros.shift_code}</b> {(ros.start_time || "").slice(0, 5)}–{(ros.end_time || "").slice(0, 5)}{ros.work_mode && <span className="pill" style={{ marginLeft: 6 }}>{ros.work_mode === "WFH" ? "WFH" : "Onsite"}</span>}</span>
                : <span className="muted">ไม่มีกะในวันนี้</span>}
            <span className="muted small" style={{ marginLeft: "auto" }}>ดูแล {pageRows.length} เพจ</span>
          </div>
          {day === todayIso() && <p className="muted small" style={{ margin: "0 0 8px" }}>ยอดขายของวันนี้จะขึ้นหลังนำเข้าข้อมูลรอบถัดไป (ไม่ใช่เรียลไทม์)</p>}
          {future ? <p className="muted">ยังไม่ถึงวันนี้ — แสดงกะและเพจที่ได้รับมอบหมายไว้</p> : (
            <div className="sx-kpis">
              <div><span>ยอดขาย</span><b>{money(sales)}</b></div>
              <div><span>ออเดอร์</span><b>{orders == null ? "–" : thb(orders)}</b></div>
              <div><span>AOV</span><b>{money(div(sales, orders))}</b></div>
              <div><span>ลีด (ประมาณ)</span><b>{thb(leads)}</b></div>
              <div><span>Conversion</span><b>{pctS(conv)}</b>{med != null && <i className={conv != null && conv >= med ? "up" : "down"}>ค่ากลางทีม {pctS(med)}</i>}</div>
              <div><span>อันดับยอดขายในทีม</span><b>{d.rank?.sales_rank ? `${d.rank.sales_rank} / ${d.rank.people}` : "–"}</b></div>
            </div>
          )}
          <div className="card-head-row" style={{ margin: "14px 0 6px" }}><h4 style={{ margin: 0 }}>เพจของวันนั้น</h4>{pageRows.length > 0 && <CopyPages names={pageRows.map((p) => p.page_name)} day={day} />}</div>
          {!pageRows.length ? <p className="muted">ไม่มีการจัดเพจ</p> : (
            <div className="tbl-wrap">
              <table className="tbl">
                <thead><tr><th>เพจ</th>{!future && <><th className="num">ลีด (ประมาณ)</th><th className="num">ปิดการขาย</th><th className="num">ยอดขาย</th></>}</tr></thead>
                <tbody>{pageRows.map((p) => (
                  <tr key={p.page_name}><td>{p.page_name}</td>
                    {!future && <><td className="num">{p.est_leads == null ? "–" : thb(n(p.est_leads))}</td><td className="num">{p.close_rate == null ? "–" : `${p.close_rate}%`}</td><td className="num">{p.bc_sales == null ? "–" : money(n(p.bc_sales))}</td></>}</tr>
                ))}</tbody>
              </table>
            </div>
          )}
          {!future && <p className="muted small" style={{ marginTop: 8 }}>ลีดและการปิดการขายรายคนเป็นค่าประมาณ · ยอดขายและออเดอร์จาก BC ตามวันที่สั่งซื้อ</p>}
        </div>
      )}
    </Modal>
  );
}

/* ---------------- my shifts (calendar) ---------------- */
export function MyRoster({ supabase, openDay }) {
  const [m, setM] = useState(monthStart(todayIso()));
  const [rows, setRows] = useState(null);
  const [daily, setDaily] = useState({});
  useEffect(() => {
    setRows(null); setDaily({});
    const t = todayIso();
    supabase.rpc("my_roster", { p_from: m, p_to: lastDay(m) }).then(({ data }) => setRows(data || []));
    if (m <= t) supabase.rpc("my_daily", { p_from: m, p_to: lastDay(m) < t ? lastDay(m) : t }).then(({ data }) => setDaily(Object.fromEntries((data || []).map((r) => [r.work_date, r]))));
  }, [m]);
  const by = Object.fromEntries((rows || []).map((r) => [r.work_date, r]));
  const first = new Date(m + "T00:00:00"); const lead = (first.getDay() + 6) % 7;
  const days = []; for (let x = m; x <= lastDay(m); x = addDays(x, 1)) days.push(x);
  const cells = [...Array(lead).fill(null), ...days];
  const t = todayIso();
  const work = (rows || []).filter((r) => r.shift_code).length, off = (rows || []).filter((r) => r.leave_code).length;
  const mSales = Object.values(daily).reduce((a, r) => a + n(r.bc_sales), 0);
  return (
    <>
      <div className="staff-bar">
        <button className="icon-btn" aria-label="เดือนก่อน" onClick={() => setM(shiftMonth(m, -1))}><ChevronLeft size={16} /></button>
        <b className="sx-month">{monthLabel(m)}</b>
        <button className="icon-btn" aria-label="เดือนถัดไป" onClick={() => setM(shiftMonth(m, 1))}><ChevronRight size={16} /></button>
        <span className="sx-chip">ทำงาน {work} วัน</span><span className="sx-chip off">หยุด/ลา {off} วัน</span>
        {mSales > 0 && <span className="sx-chip money">ยอดขาย {money(mSales)}</span>}
        <span className="muted small sx-hint">คลิกวันที่เพื่อดูผลงานของวันนั้น</span>
      </div>
      <div className="card staff-cal">
        {["จ", "อ", "พ", "พฤ", "ศ", "ส", "อา"].map((d) => <div key={d} className="staff-cal-h">{d}</div>)}
        {cells.map((d, i) => {
          if (!d) return <div key={"e" + i} />;
          const r = by[d], s = n(daily[d]?.bc_sales);
          return (
            <button type="button" key={d} aria-label={`วันที่ ${d}`} onClick={() => openDay(d)}
              className={"staff-cal-d" + (d === t ? " today" : "") + (r?.leave_code ? " off" : "") + (d > t ? " future" : "")}>
              <div className="staff-cal-n">{Number(d.slice(8))}{r?.work_mode === "WFH" && <i>WFH</i>}</div>
              {r?.shift_code && <><b>{r.shift_code}</b><span>{(r.start_time || "").slice(0, 5)}–{(r.end_time || "").slice(0, 5)}</span></>}
              {r?.leave_code && <b>{r.leave_name || r.leave_code}</b>}
              {s > 0 && <em className="staff-cal-s">฿{kS(s)}</em>}
            </button>
          );
        })}
      </div>
    </>
  );
}

/* ---------------- home ---------------- */
// summarise my_daily rows (one per day) into days worked / leave / off and sales figures
function summarise(rows, dayOff) {
  const o = { days: rows.length, work: 0, wfh: 0, onsite: 0, off: 0, leave: 0, leaveBy: {}, sales: 0, orders: 0, sk: 0, leads: 0, eo: 0, saleDays: 0, med: [], best: null };
  rows.forEach((r) => {
    const s = n(r.bc_sales);
    if (r.leave_code && !s) {
      if (dayOff.has(r.leave_code)) o.off++; else { o.leave++; o.leaveBy[r.leave_code] = (o.leaveBy[r.leave_code] || 0) + 1; }
    } else if (r.shift_code || s) { o.work++; if (r.work_mode === "WFH") o.wfh++; else o.onsite++; }
    o.sales += s; o.leads += n(r.est_leads); o.eo += n(r.est_orders);
    if (r.bc_orders != null) { o.orders += n(r.bc_orders); o.sk += s; }
    if (s > 0) { o.saleDays++; if (!o.best || s > o.best.s) o.best = { d: r.work_date, s }; }
    if (r.team_median_conv != null && n(r.est_leads) > 0) o.med.push(n(r.team_median_conv));
  });
  o.perDay = div(o.sales, o.saleDays); o.aov = div(o.sk, o.orders); o.conv = div(o.eo, o.leads); o.ordersDay = div(o.orders, o.saleDays);
  o.teamConv = o.med.length ? o.med.reduce((x, y) => x + y, 0) / o.med.length : null;
  return o;
}
function DaysBar({ s }) {
  const tot = s.work + s.leave + s.off || 1;
  const seg = [["work", s.work - s.wfh, "Onsite", "#0F766E"], ["wfh", s.wfh, "WFH", "#5FA8A0"], ["leave", s.leave, "ลา", "#C98A3A"], ["off", s.off, "หยุด", "#B8C1CC"]];
  return (
    <div className="sx-days">
      <div className="sx-days-bar">{seg.map(([k, v, , c]) => v > 0 && <span key={k} style={{ width: `${(v / tot) * 100}%`, background: c }} />)}</div>
      <div className="sx-days-leg">{seg.map(([k, v, l, c]) => <span key={k}><i style={{ background: c }} />{l} <b>{v}</b> วัน <em>({Math.round((v / tot) * 100)}%)</em></span>)}</div>
    </div>
  );
}
const cmp = (a, b) => (a == null || b == null || !b ? null : (a - b) / b);
function Delta({ v, suffix = "" }) {
  if (v == null || !Number.isFinite(v)) return null;
  return <em className={v >= 0 ? "up" : "down"}>{v >= 0 ? "▲" : "▼"} {Math.abs(Math.round(v * 100))}%{suffix}</em>;
}

export function Home({ supabase, info, go, openDay, unread }) {
  const t = todayIso(), ms = monthStart(t), from7 = addDays(t, -7);
  const [d, setD] = useState(null);
  useEffect(() => {
    let off = false;
    (async () => {
    // all-time: from the first day this person has data (capped at 3 years), loaded in 90-day pieces
    const { data: first } = await supabase.rpc("my_first_date");
    const cap = shiftMonth(ms, -36);
    let hFrom = monthStart(first && first < t ? first : shiftMonth(ms, -1));
    if (hFrom < cap) hFrom = cap;
    const pFrom = shiftMonth(ms, -1) < hFrom ? shiftMonth(ms, -1) : hFrom;
    const f30 = addDays(t, -29);
    const start = [pFrom, from7, f30].sort()[0];
    const chunks = []; for (let x = start; x <= t; x = addDays(x, 90)) chunks.push([x, addDays(x, 89) < t ? addDays(x, 89) : t]);
    await Promise.all([
      supabase.rpc("my_roster", { p_from: ms, p_to: lastDay(ms) }), supabase.rpc("my_assignments", { p_from: t, p_to: t }),
      supabase.rpc("my_rank", { p_from: ms, p_to: t }), supabase.rpc("my_requests"), supabase.rpc("my_leave_types"),
      supabase.rpc("my_roster", { p_from: t, p_to: addDays(t, 6) }),
      supabase.rpc("my_commission", { p_month: ms }), supabase.rpc("my_target", { p_month: ms }),
      supabase.rpc("my_rank", { p_from: f30, p_to: t }), supabase.rpc("my_pages", { p_from: ms, p_to: t }), supabase.rpc("my_pages", { p_from: f30, p_to: t }),
      ...chunks.map(([a, b]) => supabase.rpc("my_daily", { p_from: a, p_to: b })),
    ]).then(([ro, a, rk, rq, lt, nx, cm, tg, rk30, pgM, pg30, ...dd]) => {
      if (off) return;
      const daily = dd.flatMap((x) => x.data || []);
      setD({ ros: ro.data || [], next: nx.data || [], asg: a.data || [], rank: rk.data?.[0] || null, reqs: rq.data || [], lt: lt.data || [], daily, hFrom, f30,
        comm: cm.data?.[0] || null, target: tg.data?.[0] || null, rank30: rk30.data?.[0] || null, pagesM: pgM.data || [], pages30: pg30.data || [] });
    });
    })();
    return () => { off = true; };
  }, []);
  const hr = new Date().getHours();
  const hello = hr < 12 ? "สวัสดีตอนเช้า" : hr < 17 ? "สวัสดีตอนบ่าย" : "สวัสดีตอนเย็น";
  const calc = useMemo(() => {
    if (!d) return null;
    const dayOff = new Set(d.lt.filter((x) => x.is_day_off).map((x) => x.code));
    const ltName = Object.fromEntries(d.lt.map((x) => [x.code, x.name]));
    const mtdRows = d.daily.filter((r) => r.work_date >= ms && r.work_date <= t);
    const by0 = Object.fromEntries(d.daily.map((r) => [r.work_date, r]));
    const hFrom = d.hFrom;
    const histRows = d.daily.filter((r) => r.work_date >= hFrom && r.work_date <= t);
    const mtd = summarise(mtdRows, dayOff), hist = summarise(histRows, dayOff);
    // same days of last month, for a fair comparison
    const dayN = Number(t.slice(8)), pms = shiftMonth(ms, -1), pTo = addDays(pms, Math.min(dayN, Number(lastDay(pms).slice(8))) - 1);
    const prev = summarise(d.daily.filter((r) => r.work_date >= pms && r.work_date <= pTo), dayOff);
    const months = [];
    for (let m = hFrom; m <= ms; m = shiftMonth(m, 1)) {
      const s = summarise(d.daily.filter((r) => r.work_date >= m && r.work_date <= lastDay(m)), dayOff);
      months.push({ m, ...s });
    }
    while (months.length > 1 && !months[0].sales && !months[0].work && !months[0].leave) months.shift();   // start at the first month with data
    const maxM = Math.max(1, ...months.map((x) => x.sales));
    const wd = TH_DOW.map((name, i) => ({ name, i, s: 0, c: 0 }));
    histRows.filter((r) => n(r.bc_sales) > 0).forEach((r) => { const w = wd[dowOf(r.work_date)]; w.s += n(r.bc_sales); w.c++; });
    const wdAvg = wd.filter((w) => w.c >= 2).map((w) => ({ ...w, avg: w.s / w.c })).sort((x, y) => y.avg - x.avg);
    const byShift = {};
    histRows.filter((r) => r.shift_code && n(r.bc_sales) > 0).forEach((r) => { const k = `${r.shift_code} · ${r.work_mode === "WFH" ? "WFH" : "Onsite"}`; const g = (byShift[k] ||= { k, s: 0, c: 0 }); g.s += n(r.bc_sales); g.c++; });
    const shifts = Object.values(byShift).filter((g) => g.c >= 3).map((g) => ({ ...g, avg: g.s / g.c })).sort((x, y) => y.avg - x.avg);
    const planned = d.ros.filter((r) => r.shift_code && !r.leave_code).length;
    const left = d.ros.filter((r) => r.work_date > t && r.shift_code && !r.leave_code).length;
    const monthsWithData = months.filter((x) => x.saleDays > 0).length;
    const lastData = d.daily.filter((r) => n(r.bc_sales) > 0 || n(r.est_leads) > 0).map((r) => r.work_date).sort().at(-1) || null;
    // this month's trend: cumulative sales vs the target pace (spread over my rostered shifts) and a projection
    const T = n(d.target?.target_sales) || null;
    const shiftDays = new Set(d.ros.filter((r) => r.shift_code && !r.leave_code).map((r) => r.work_date));
    const perDayNow = mtd.perDay || hist.perDay || 0;
    const projected = d.comm?.projected_sales != null ? n(d.comm.projected_sales) : mtd.sales + perDayNow * left;
    const trend = []; let cum = 0, cumShift = 0, proj = null;
    const lastIn = lastData && lastData >= ms ? lastData : null;
    for (let x = ms; x <= lastDay(ms); x = addDays(x, 1)) {
      if (shiftDays.has(x)) cumShift++;
      const row = { label: String(Number(x.slice(8))), d: x };
      if (!lastIn || x <= lastIn) { cum += n(by0[x]?.bc_sales); row.actual = cum; }
      if (lastIn && x >= lastIn) { proj = proj == null ? cum : proj + (shiftDays.has(x) && x > lastIn ? perDayNow : 0); row.proj = proj; }
      if (!lastIn && x >= t) { proj = proj == null ? 0 : proj + (shiftDays.has(x) ? perDayNow : 0); row.proj = proj; }
      if (T && planned) row.pace = (T * cumShift) / planned;
      trend.push(row);
    }
    const useMonth = mtd.saleDays >= 5;
    const curFrom = useMonth ? ms : d.f30;
    const curRows = d.daily.filter((r) => r.work_date >= curFrom && r.work_date <= t);
    const baseRows = d.daily.filter((r) => r.work_date >= hFrom && r.work_date < curFrom);
    const diag = diagnose({ cur: curRows, base: baseRows, rank: useMonth ? d.rank : d.rank30, dayOff });
    const baseFrom = baseRows.find((r) => n(r.bc_sales) > 0)?.work_date || null;
    const tips = coachTips({ diag,
      daily: useMonth ? mtdRows : d.daily.filter((r) => r.work_date >= d.f30 && r.work_date <= t),
      rank: useMonth ? d.rank : d.rank30, pages: useMonth ? d.pagesM : d.pages30,
      target: d.target, month: { sales: mtd.sales, remainingShifts: left, projected },
    });
    const order = [1, 2, 3, 4, 5, 6, 0];
    const week = order.map((i) => ({ name: TH_DOW[i], c: wd[i].c, avg: wd[i].c ? wd[i].s / wd[i].c : 0 }));
    const weekMax = Math.max(1, ...week.map((w) => w.avg));
    const topW = week.reduce((m, w) => (w.avg > (m?.avg || 0) ? w : m), null); if (topW) topW.best = true;
    const md = { wfh: [0, 0], onsite: [0, 0] };
    histRows.filter((r) => n(r.bc_sales) > 0).forEach((r) => { const k = r.work_mode === "WFH" ? md.wfh : md.onsite; k[0] += n(r.bc_sales); k[1]++; });
    const modeAvg = md.wfh[1] && md.onsite[1] ? { wfh: md.wfh[0] / md.wfh[1], onsite: md.onsite[0] / md.onsite[1] } : null;
    const bestMonth = months.filter((x) => x.sales > 0).reduce((m, x) => (!m || x.sales > m.sales ? x : m), null);
    return { mtd, hist, prev, months, maxM, wdAvg, shifts, planned, left, ltName, monthsWithData, lastData, hFrom, T, projected, trend, tips, useMonth, diag, curFrom, baseFrom, week, weekMax, modeAvg, bestMonth };
  }, [d]);
  if (!d || !calc) return <div className="card muted">กำลังโหลด…</div>;
  const { mtd, hist, prev, months, maxM, wdAvg, shifts, ltName, bestMonth } = calc;
  const today = d.next.find((r) => r.work_date === t);
  const by = Object.fromEntries(d.daily.map((r) => [r.work_date, r]));
  const last7 = []; for (let x = from7; x < t; x = addDays(x, 1)) last7.push({ d: x, s: n(by[x]?.bc_sales), off: !!by[x]?.leave_code && !n(by[x]?.bc_sales) });
  const max7 = Math.max(1, ...last7.map((x) => x.s));
  const pending = d.reqs.filter((r) => r.status === "pending").length;
  const leaveList = (s) => Object.entries(s.leaveBy).map(([c, v]) => `${ltName[c] || c} ${v}`).join(" · ") || "ไม่มีวันลา";
  const nm = calc.monthsWithData || 1;
  return (
    <>
      <div className="sx-hero">
        <div className="sx-hero-main">
          <div className="sx-hero-k">{hello}</div>
          <h2>{info.nickname || info.full_name}</h2>
          <div className="sx-hero-s">{fmtDateDow(t)} · {info.team_name || info.team} · ผลงานเดือน{monthLabel(ms)}</div>
        </div>
        <div className="sx-hero-today">
          <div className="sx-hero-k">วันนี้</div>
          {today?.leave_code ? <b>{today.leave_name || today.leave_code}</b>
            : today?.shift_code ? <b>กะ {today.shift_code} · {(today.start_time || "").slice(0, 5)}–{(today.end_time || "").slice(0, 5)}</b> : <b>ไม่มีกะ</b>}
          <div className="sx-hero-s">{today?.work_mode ? (today.work_mode === "WFH" ? "WFH · " : "Onsite · ") : ""}ดูแล {d.asg.length} เพจ{pending ? ` · คำขอรออนุมัติ ${pending}` : ""}{unread ? ` · ข่าวใหม่ ${unread}` : ""}</div>
          <div className="sx-hero-btns">
            <button className="sx-btn-light" onClick={() => go("pages")}><Store size={14} /> เพจวันนี้</button>
            {calc.lastData && <button className="sx-btn-light" onClick={() => openDay(calc.lastData)}><TrendingUp size={14} /> ผลงานล่าสุด ({fmtShortD(calc.lastData)})</button>}
          </div>
          <div className="sx-hero-note">ยอดขายอัปเดตตามรอบนำเข้า · ล่าสุดถึง {calc.lastData ? fmtDate(calc.lastData) : "–"}</div>
        </div>
        <div className="sx-hero-kpis">
            <div><span>ค่าคอมสะสม</span><b>{d.comm?.plan_name ? money(n(d.comm.commission)) : "–"}</b><i>{d.comm?.plan_name ? `คาดการณ์สิ้นเดือน ${money(n(d.comm.projected_commission))}` : "ยังไม่มีแผนค่าคอม"}</i></div>
            <div><span>ยอดขายสะสม</span><b>{money(mtd.sales)}</b><i>{calc.T ? `${Math.round((mtd.sales / calc.T) * 100)}% ของเป้า ${money(calc.T)}` : `${mtd.saleDays} วันที่ขายได้`}</i></div>
            <div><span>ยอดเฉลี่ยต่อวัน</span><b>{money(mtd.perDay)}</b><i>{mtd.ordersDay == null ? "–" : `${mtd.ordersDay.toFixed(1)} ออเดอร์/วัน · AOV ${money(mtd.aov)}`}</i></div>
            <div><span>Conversion เฉลี่ย</span><b>{pctS(mtd.conv)}</b><i>{d.target?.target_conv != null ? `เป้า ${n(d.target.target_conv)}% · ` : ""}ทีม {pctS(mtd.teamConv)}</i></div>
          </div>
      </div>

      <Diagnosis diag={calc.diag} curLabel={calc.useMonth ? `เดือนนี้ (${fmtShortD(ms)} – ${fmtShortD(t)})` : `30 วันล่าสุด (${fmtShortD(calc.curFrom)} – ${fmtShortD(t)})`}
        baseLabel={calc.baseFrom ? `${fmtShortD(calc.baseFrom)} – ${fmtShortD(addDays(calc.curFrom, -1))}` : null} />

      <div className="sx-top2">
        <div className="card sx-goal">
          <div className="card-head-row"><h4><Target size={16} /> เป้าหมายเดือนนี้</h4>{d.target?.source && <span className="muted small">{d.target.source === "person" ? "เป้ารายบุคคล" : "เป้าของทีม"}</span>}</div>
          {calc.T ? (
            <>
              <div className="sx-goal-nums">
                <div><span>ทำได้แล้ว</span><b>{money(mtd.sales)}</b></div>
                <div><span>เป้า</span><b>{money(calc.T)}</b></div>
                <div><span>คาดว่าจะได้</span><b className={calc.projected >= calc.T ? "up" : "down"}>{money(calc.projected)}</b></div>
              </div>
              <div className="sx-goal-bar">
                <span className="got" style={{ width: `${Math.min(100, (mtd.sales / calc.T) * 100)}%` }} />
                <span className="proj" style={{ width: `${Math.min(100, (calc.projected / calc.T) * 100)}%` }} />
                <em>{Math.round((mtd.sales / calc.T) * 100)}%</em>
              </div>
              <p className="small" style={{ margin: "8px 0 0" }}>
                {mtd.sales >= calc.T ? "ถึงเป้าแล้ว 🎉" : calc.left ? <>เหลืออีก <b>{money(calc.T - mtd.sales)}</b> ใน {calc.left} กะ → ต้องได้เฉลี่ย <b>{money((calc.T - mtd.sales) / calc.left)}</b> ต่อกะ</> : "ไม่มีกะเหลือในเดือนนี้"}
              </p>
              {(d.target.target_conv != null || d.target.target_aov) && <p className="muted small" style={{ margin: "4px 0 0" }}>
                {d.target.target_conv != null && <>เป้า Conversion {n(d.target.target_conv)}% (ทำได้ {pctS(mtd.conv)}) </>}
                {d.target.target_aov && <>· เป้า AOV {money(n(d.target.target_aov))} (ทำได้ {money(mtd.aov)})</>}</p>}
              {d.target.note && <p className="muted small" style={{ margin: "4px 0 0" }}>{d.target.note}</p>}
            </>
          ) : <p className="muted small">หัวหน้ายังไม่ได้ตั้งเป้ายอดขายเดือนนี้</p>}
          <div className="sx-trend">
            <div className="muted small">แนวโน้มยอดสะสมเดือนนี้{calc.T ? " เทียบเส้นเป้า (กระจายตามกะของคุณ)" : ""}</div>
            <div className="sx-trend-box"><ResponsiveContainer width="100%" height="100%">
              <LineChart data={calc.trend} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="#EEE" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 10 }} interval={4} />
                <YAxis tickFormatter={(v) => kS(v)} tick={{ fontSize: 10 }} width={40} />
                <Tooltip formatter={(v, name) => [money(v), name]} labelFormatter={(l) => `วันที่ ${l}`} />
                {calc.T && <Line isAnimationActive={false} dataKey="pace" name="เส้นเป้า" stroke="#C98A3A" strokeDasharray="5 4" dot={false} strokeWidth={1.5} />}
                <Line isAnimationActive={false} dataKey="actual" name="ยอดสะสม" stroke="#0F766E" strokeWidth={2.5} dot={false} connectNulls={false} />
                <Line isAnimationActive={false} dataKey="proj" name="คาดการณ์" stroke="#14B8A6" strokeDasharray="3 3" strokeWidth={2} dot={false} connectNulls={false} />
              </LineChart>
            </ResponsiveContainer></div>
          </div>
        </div>
        <Coach tips={calc.tips} basis="เรียงตามสาเหตุที่กระทบยอดมากที่สุด" go={go} />
      </div>

      <div className="sx-sec"><h3>เดือนนี้ · {monthLabel(ms)}</h3><span className="muted small">รายละเอียดเดือนนี้ · เทียบกับช่วงเดียวกันของเดือนก่อนและภาพรวม</span></div>
      <div className="sx-stats">
        <button className="sx-stat" onClick={() => go("perf")}><span>เทียบช่วงเดียวกันเดือนก่อน</span><b>{money(prev.sales)}</b><i>เดือนนี้ {money(mtd.sales)} <Delta v={cmp(mtd.sales, prev.sales)} /></i></button>
        <button className="sx-stat" onClick={() => go("perf")}><span>ยอดเฉลี่ย/วัน เทียบภาพรวม</span><b>{money(hist.perDay)}</b><i>เดือนนี้ {money(mtd.perDay)} <Delta v={cmp(mtd.perDay, hist.perDay)} /></i></button>
        <button className="sx-stat" onClick={() => go("perf")}><span>ออเดอร์เดือนนี้</span><b>{thb(mtd.orders)}</b><i>{mtd.ordersDay == null ? "–" : `${mtd.ordersDay.toFixed(1)} ออเดอร์/วัน`} · AOV {money(mtd.aov)}</i></button>
        <button className="sx-stat" onClick={() => go("roster")}><span>วันทำงานเดือนนี้</span><b>{mtd.work} <small>/ {calc.planned} กะ</small></b><i>เหลืออีก {calc.left} กะ · ลา {mtd.leave} · หยุด {mtd.off}</i></button>
      </div>
      <div className="grid-2 sx-eq">
        <RankCard rank={d.rank?.sales_rank ? d.rank : d.rank30} label={d.rank?.sales_rank ? "เดือนนี้" : "30 วันล่าสุด"} team={info.team_name || info.team} />
        <CommissionCard supabase={supabase} month={ms} />
      </div>
      <div className="grid-2 sx-eq">
        <div className="card">
          <div className="card-head-row"><h4>ยอดขาย 7 วันที่ผ่านมา</h4><span className="muted small">คลิกแท่งเพื่อดูรายละเอียด</span></div>
          <div className="sx-bars">{last7.map((x) => (
            <button key={x.d} className={"sx-bar" + (x.off ? " off" : "")} onClick={() => openDay(x.d)} aria-label={`ผลงาน ${x.d}`}>
              <em>{x.s ? kS(x.s) : x.off ? "หยุด" : "–"}</em>
              <span style={{ height: `${Math.max(4, (x.s / max7) * 100)}%` }} />
              <i>{TH_DOW[dowOf(x.d)]} {Number(x.d.slice(8))}</i>
            </button>
          ))}</div>
        </div>
        <div className="card">
          <div className="card-head-row"><h4>กะ 7 วันข้างหน้า</h4><button className="sidebar-link-btn" onClick={() => go("roster")}>ดูทั้งเดือน <ArrowRight size={13} /></button></div>
          <div className="sx-week">{Array.from({ length: 7 }, (_, i) => addDays(t, i)).map((x) => {
            const r = d.next.find((y) => y.work_date === x);
            return (
              <button key={x} className={"sx-week-d" + (r?.leave_code ? " off" : "") + (x === t ? " today" : "")} onClick={() => openDay(x)}>
                <i>{TH_DOW[dowOf(x)]}</i><b>{Number(x.slice(8))}</b><span>{r?.leave_code ? (r.leave_name || r.leave_code) : r?.shift_code || "–"}</span>
              </button>
            );
          })}</div>
          <h4 style={{ margin: "16px 0 8px" }}>สัดส่วนวันทำงาน / ลา / หยุด (เดือนนี้)</h4>
          <DaysBar s={mtd} />
          <p className="muted small" style={{ margin: "8px 0 0" }}>วันลา: {leaveList(mtd)}</p>
        </div>
      </div>

      <div className="sx-sec"><h3>วิเคราะห์ Performance ภาพรวม</h3><span className="muted small">จากข้อมูลทั้งหมดของคุณที่มีในระบบ · {fmtDate(months[0]?.m || calc.hFrom)} – {fmtDate(calc.lastData || t)}</span></div>
      {!hist.saleDays && !hist.work ? <div className="card muted">ยังไม่มีข้อมูลย้อนหลัง</div> : (
        <>
          <div className="sx-stats">
            <div className="sx-stat"><span>ยอดขายรวมทั้งหมด</span><b>{money(hist.sales)}</b><i>เฉลี่ย {money(hist.sales / nm)} / เดือน</i></div>
            <div className="sx-stat"><span>ยอดเฉลี่ยต่อวันที่ขาย</span><b>{money(hist.perDay)}</b><i>ขายได้ {hist.saleDays} วัน</i></div>
            <div className="sx-stat"><span>Conversion เฉลี่ย (ประมาณ)</span><b>{pctS(hist.conv)}</b><i>ค่ากลางทีม {pctS(hist.teamConv)}</i></div>
            <div className="sx-stat"><span>AOV เฉลี่ย</span><b>{money(hist.aov)}</b><i>{hist.ordersDay == null ? "–" : `${hist.ordersDay.toFixed(1)} ออเดอร์/วัน`}</i></div>
            <div className="sx-stat"><span>วันที่ขายดีที่สุด</span><b>{hist.best ? money(hist.best.s) : "–"}</b><i>{hist.best ? fmtDateDow(hist.best.d) : ""}</i></div>
            <div className="sx-stat"><span>เดือนที่ดีที่สุด</span><b>{bestMonth ? money(bestMonth.sales) : "–"}</b><i>{bestMonth ? monthLabel(bestMonth.m) : ""}</i></div>
            <div className="sx-stat"><span>วันทำงาน</span><b>{hist.work} <small>วัน</small></b><i>WFH {hist.wfh} · Onsite {hist.onsite}</i></div>
            <div className="sx-stat"><span>ลา / หยุด</span><b>{hist.leave} <small>/ {hist.off} วัน</small></b><i>{leaveList(hist)}</i></div>
          </div>
          <div className="grid-2 sx-eq">
            <div className="card"><h4>สัดส่วนวันทำงาน / ลา / หยุด (ภาพรวม)</h4><DaysBar s={hist} />
              <div className="sx-insights">
                {wdAvg[0] && <div><span>วันที่ขายได้ดีที่สุด</span><b>วัน{wdAvg[0].name}</b> เฉลี่ย {money(wdAvg[0].avg)}{wdAvg.length > 1 && <em> · น้อยสุด วัน{wdAvg.at(-1).name} {money(wdAvg.at(-1).avg)}</em>}</div>}
                {shifts[0] && <div><span>กะที่ทำยอดได้ดีที่สุด</span><b>{shifts[0].k}</b> เฉลี่ย {money(shifts[0].avg)}/วัน ({shifts[0].c} วัน){shifts.length > 1 && <em> · รองลงมา {shifts[1].k} {money(shifts[1].avg)}</em>}</div>}
                {hist.wfh >= 2 && hist.onsite >= 2 && calc.modeAvg && <div><span>WFH เทียบ Onsite</span>WFH {money(calc.modeAvg.wfh)}/วัน · Onsite {money(calc.modeAvg.onsite)}/วัน</div>}
              </div>
            </div>
            <div className="card">
              <div className="card-head-row"><h4>ยอดเฉลี่ยตามวันในสัปดาห์</h4><span className="muted small">เฉพาะวันที่ขายได้</span></div>
              <div className="sx-bars">{calc.week.map((w) => (
                <div key={w.name} className={"sx-bar static" + (w.best ? " best" : "")}>
                  <em>{w.avg ? kS(w.avg) : "–"}</em>
                  <span style={{ height: `${Math.max(4, (w.avg / calc.weekMax) * 100)}%` }} />
                  <i>{w.name}{w.c ? ` (${w.c})` : ""}</i>
                </div>
              ))}</div>
            </div>
          </div>
          <div className="card no-pad">
            <div className="card-head-row" style={{ padding: "14px 18px 0" }}><h4>รายเดือน</h4></div>
            <div className="tbl-wrap">
              <table className="tbl">
                <thead><tr><th style={{ whiteSpace: "nowrap" }}>เดือน</th><th style={{ minWidth: 140 }}></th><th className="num">ยอดขาย</th><th className="num">ทำงาน</th><th className="num">ลา</th><th className="num">หยุด</th><th className="num">เฉลี่ย/วัน</th><th className="num">AOV</th><th className="num">Conversion</th><th className="num">ทีม</th></tr></thead>
                <tbody>{[...months].reverse().map((x) => (
                  <tr key={x.m}><td style={{ whiteSpace: "nowrap" }}>{monthLabel(x.m)}{x.m === ms ? <span className="muted small"> (ถึงวันนี้)</span> : ""}</td><td><span className="sx-mrow-bar"><i style={{ width: `${(x.sales / maxM) * 100}%` }} /></span></td>
                    <td className="num"><b>{money(x.sales)}</b></td><td className="num">{x.work}</td><td className="num">{x.leave}</td><td className="num">{x.off}</td><td className="num">{money(x.perDay)}</td><td className="num">{money(x.aov)}</td>
                    <td className="num" style={{ color: x.conv != null && x.teamConv != null ? (x.conv >= x.teamConv ? "#2F6F5E" : "#C1443B") : undefined }}>{pctS(x.conv)}</td><td className="num muted">{pctS(x.teamConv)}</td></tr>
                ))}</tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </>
  );
}

/* ---------------- my place in the team (no names) ---------------- */
function RankCard({ rank, label, team }) {
  if (!rank?.sales_rank) return <div className="card"><h4><Trophy size={16} /> อันดับในทีม</h4><p className="muted small">ยังไม่มีข้อมูลพอสำหรับจัดอันดับ</p></div>;
  const P = rank.people;
  const rows = [["ยอดขาย", rank.sales_rank, money(n(rank.sales)), money(n(rank.team_median_sales))], ["AOV", rank.aov_rank, money(n(rank.aov)), money(n(rank.team_median_aov))],
    ["Conversion", rank.conv_rank, pctS(n(rank.conv)), pctS(n(rank.team_median_conv))]];
  return (
    <div className="card sx-rank">
      <div className="card-head-row"><h4><Trophy size={16} /> อันดับในทีม {team}</h4><span className="muted small">{label} · {P} คน · ไม่แสดงชื่อคนอื่น</span></div>
      <div className="sx-rank-big"><b>{rank.sales_rank}</b><span>/ {P}</span><em>อันดับยอดขาย{rank.sales_rank === 1 ? " — อันดับ 1 ของทีม!" : rank.sales_rank <= Math.ceil(P / 3) ? " — กลุ่มบนของทีม" : rank.sales_rank > P - Math.ceil(P / 3) ? " — กลุ่มล่างของทีม" : " — กลางทีม"}</em></div>
      {rows.map(([k, r, me, med]) => (
        <div key={k} className="sx-rank-row">
          <div className="sx-rank-l"><b>{k}</b><span>ของฉัน {me} · ค่ากลาง {med}</span></div>
          <div className="sx-rank-track">{Array.from({ length: P }, (_, i) => <i key={i} className={i + 1 === r ? "me" : ""} />)}</div>
          <div className="sx-rank-n">{r ?? "–"}<small>/{P}</small></div>
        </div>
      ))}
      <p className="muted small" style={{ margin: "8px 0 0" }}>จุดซ้ายสุด = อันดับ 1</p>
    </div>
  );
}

/* ---------------- why my results changed ---------------- */
const fv = (f, v) => (v == null ? "–" : f === "baht" ? money(v) : f === "pct" ? pctS(v) : f === "days" ? `${v.toFixed(1)} วัน` : v.toFixed(0));
function Diagnosis({ diag, curLabel, baseLabel }) {
  if (!diag || diag.cur.saleDays === 0) return null;
  const tone = (f, v) => (v == null || Math.abs(v) < 0.03 ? "" : (f.lowerBetter ? v < 0 : v > 0) ? "up" : "down");
  return (
    <div className={"card sx-diag " + diag.status}>
      <div className="sx-diag-head">
        <div>
          <h4><Activity size={16} /> วิเคราะห์ผลงานของคุณ {diag.segment && <span className={"sx-seg " + diag.segment[0]}>{diag.segment[0]}</span>}</h4>
          <p className="sx-diag-hl">{diag.headline}</p>
          {diag.segment && <p className="muted small" style={{ margin: 0 }}>{diag.segment[1]} (เทียบกับทีม และยอดครึ่งหลังเทียบครึ่งแรกของช่วงนี้)</p>}
        </div>
      </div>
      {diag.causes.length > 0 && (
        <div className="sx-causes">
          <b>{diag.status === "up" ? "อะไรทำให้ยอดดีขึ้น" : "สาเหตุที่กระทบผลงาน"}</b>
          <ul>{diag.causes.map((c) => <li key={c.key} className={c.tone}>{c.tone === "down" ? <TrendingDown size={14} /> : <TrendingUp size={14} />}<span>{c.text}</span></li>)}</ul>
        </div>
      )}
      <div className="tbl-wrap">
        <table className="tbl sx-factors">
          <thead><tr><th>ตัวชี้วัด</th><th className="num">ช่วงนี้</th>{diag.hasBase && <><th className="num">ปกติของคุณ</th><th className="num">เปลี่ยน</th></>}<th className="num">ค่ากลางทีม</th></tr></thead>
          <tbody>{diag.factors.map((f) => (
            <tr key={f.key} className={f.result ? "res" : ""}><td>{f.label}</td><td className="num"><b>{fv(f.fmt, f.now)}</b></td>{diag.hasBase && <><td className="num">{fv(f.fmt, f.base)}</td>
              <td className={"num " + tone(f, f.vsBase)}>{f.vsBase == null ? "–" : `${f.vsBase >= 0 ? "+" : "−"}${Math.abs(Math.round(f.vsBase * 100))}%`}</td></>}
              <td className="num muted">{f.team == null ? "–" : fv(f.fmt, f.team)}</td></tr>
          ))}</tbody>
        </table>
      </div>
      <p className="muted small" style={{ margin: "6px 0 0" }}>ช่วงนี้ = {curLabel} · ปกติของคุณ = {baseLabel || "ยังไม่มีข้อมูลก่อนหน้า"} · ยอดขายต่อวัน = ลีดต่อวัน × Conversion × AOV · ลีดและ Conversion รายคนเป็นค่าประมาณ</p>
    </div>
  );
}

/* ---------------- personal coaching ---------------- */
const TIP = { warn: ["#C1443B", AlertTriangle], improve: ["#B2730D", Lightbulb], good: ["#2F6F5E", ThumbsUp] };
function Coach({ tips, basis, go }) {
  const [open, setOpen] = useState(() => new Set(tips.filter((x) => x.kind !== "good").slice(0, 1).map((x) => x.id)));
  return (
    <div className="card sx-coach">
      <div className="card-head-row"><h4><Lightbulb size={16} /> คำแนะนำสำหรับคุณ</h4><span className="muted small">{basis}</span></div>
      {!tips.length ? <p className="muted small">ยังมีข้อมูลไม่พอสำหรับคำแนะนำ</p> : tips.slice(0, 6).map((x) => {
        const [c, I] = TIP[x.kind]; const isOpen = open.has(x.id);
        return (
          <div key={x.id} className={"sx-tip " + x.kind}>
            <button className="sx-tip-h" onClick={() => setOpen((o) => { const s2 = new Set(o); if (s2.has(x.id)) s2.delete(x.id); else s2.add(x.id); return s2; })}>
              <I size={16} style={{ color: c, flex: "none" }} /><div><b>{x.title}</b><span>{x.detail}</span></div><ChevronRight size={15} className={"sx-tip-chev" + (isOpen ? " open" : "")} />
            </button>
            {isOpen && <ul>{x.actions.map((a, i) => <li key={i}>{a}</li>)}</ul>}
          </div>
        );
      })}
      <button className="sidebar-link-btn" style={{ marginTop: 8 }} onClick={() => go("kb")}>ดูสคริปต์และเทคนิคในคลังความรู้ →</button>
    </div>
  );
}

/* ---------------- news panel (always visible on wide screens) ---------------- */
export function NewsRail({ news, onRead, go }) {
  const [open, setOpen] = useState(null);
  const list = (news || []).slice().sort((x, y) => (x.is_read === y.is_read ? 0 : x.is_read ? 1 : -1));
  return (
    <aside className="sx-rail">
      <div className="sx-rail-head"><Megaphone size={16} /><b>ข่าวสาร / ประกาศ</b><button className="sidebar-link-btn" onClick={() => go("news")}>ทั้งหมด</button></div>
      {!news ? <p className="muted small">กำลังโหลด…</p> : !list.length ? <p className="muted small">ยังไม่มีประกาศ</p> : list.slice(0, 15).map((a) => {
        const isOpen = open === a.id;
        return (
          <div key={a.id} className={"sx-news" + (a.is_read ? "" : " unread") + (a.important ? " important" : "")}>
            <button className="sx-news-t" onClick={() => { setOpen(isOpen ? null : a.id); onRead(a); }}>
              {!a.is_read && <span className="sx-dot" />}{a.pinned && <Pin size={12} />}{a.important && <AlertTriangle size={12} />}<b>{a.title}</b>
            </button>
            {a.body && (isOpen ? <RichView html={a.body} className="sx-news-full" /> : <div className="sx-news-b">{textOf(a.body)}</div>)}
            <div className="muted small">{newsWhen(a.starts_at)}{a.created_by ? ` · ${a.created_by}` : ""}</div>
          </div>
        );
      })}
    </aside>
  );
}

/* ---------------- knowledge library (e-learning style) ---------------- */
function Lesson({ supabase, info, a, lessons, onBack, onGo, onDone }) {
  const [readers, setReaders] = useState(null);
  const [done, setDone] = useState(!!a.completed);
  const [prog, setProg] = useState(0);
  const body = useRef(null), end = useRef(null);
  const { toc } = useMemo(() => headingIds(sanitizeHtml(a.body || "")), [a.body]);
  const idx = lessons.findIndex((x) => x.id === a.id);
  const prev = idx > 0 ? lessons[idx - 1] : null, next = idx >= 0 && idx < lessons.length - 1 ? lessons[idx + 1] : null;
  const nd = new Date(), p2 = (x) => String(x).padStart(2, "0");
  const mark = `${info.emp_code} ${nd.getFullYear()}-${p2(nd.getMonth() + 1)}-${p2(nd.getDate())} ${p2(nd.getHours())}:${p2(nd.getMinutes())} Sale Chat`;
  const complete = useCallback(async () => {
    if (done) return;
    setDone(true);
    await supabase.rpc("kb_log", { p_id: a.id, p_kind: "complete" });
    onDone?.();
  }, [done, a.id]);
  useEffect(() => {
    setDone(!!a.completed); setReaders(null); setProg(0);
    if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
    supabase.rpc("kb_log", { p_id: a.id, p_kind: "view" }).then(() => supabase.rpc("kb_readers", { p_id: a.id }).then(({ data }) => setReaders(data || [])));
  }, [a.id]);
  // reading progress for articles; reaching the end marks the lesson as read
  // (end reached = the end box has come into view, after at least 8 seconds on the page, so a quick glance does not count)
  useEffect(() => {
    if (a.kind === "pdf") return undefined;
    const t0 = Date.now();
    const check = () => {
      const el = body.current; if (!el) return;
      const r = el.getBoundingClientRect(), vh = window.innerHeight || 800;
      const total = Math.max(1, r.height - vh * 0.6);
      setProg(Math.max(0, Math.min(1, (-r.top + vh * 0.2) / total)));
      const e = end.current?.getBoundingClientRect();
      if (e && e.top < vh - 10 && Date.now() - t0 >= 8000) complete();
    };
    window.addEventListener("scroll", check, { passive: true }); check();
    const timer = setInterval(check, 2000);
    return () => { window.removeEventListener("scroll", check); clearInterval(timer); };
  }, [a.id, complete]);
  const jump = (id) => { const el = body.current?.querySelector(`#${id}`); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" }); };
  const color = a.category_color || catColor(a.category);
  return (
    <div className="sx-lesson">
      {a.kind !== "pdf" && <div className="sx-readbar"><span style={{ width: `${Math.round(prog * 100)}%`, background: color }} /></div>}
      <div className="sx-lesson-grid">
        <article className="card sx-article" ref={body}>
          <div className="sx-crumbs">
            <button className="sidebar-link-btn sx-back" onClick={onBack}><ChevronLeft size={14} /> คลังความรู้</button>
            <span>›</span><span style={{ color, fontWeight: 600 }}>{a.category}</span>
            {lessons.length > 1 && idx >= 0 && <><span>›</span><span>บทที่ {idx + 1} / {lessons.length}</span></>}
          </div>
          <h2>{a.title}</h2>
          <div className="sx-lesson-meta">
            {a.kind === "pdf" ? <span><FileText size={13} /> เอกสาร PDF</span> : <span><Clock size={13} /> อ่านประมาณ {readMinutes(a.body)} นาที</span>}
            <span>อัปเดต {newsWhen(a.updated_at)}</span>
            {done && <span className="sx-done-tag"><CheckCircle2 size={13} /> อ่านจบแล้ว</span>}
          </div>
          {a.kind === "pdf" && a.file_path && (
            <PdfView supabase={supabase} path={a.file_path} fileName={a.file_name} watermark={mark}
              onPage={(pg, n) => { if (n && pg >= n) complete(); }}
              onDownload={() => supabase.rpc("kb_log", { p_id: a.id, p_kind: "download" }).then(() => {})} />
          )}
          <RichView html={a.body} className="sx-article-body" withIds />
          {safeUrl(a.link_url) && <a className="btn-secondary" href={a.link_url} target="_blank" rel="noreferrer noopener" style={{ marginTop: 12, display: "inline-flex" }}><ExternalLink size={14} /> เปิดลิงก์ประกอบ</a>}
          <div ref={end} className="sx-lesson-end">
            {done ? <span className="sx-done-big"><CheckCircle2 size={18} /> คุณอ่านบทนี้จบแล้ว</span>
              : <button className="btn-primary" onClick={complete}><CheckCircle2 size={15} /> ทำเครื่องหมายว่าอ่านจบแล้ว</button>}
          </div>
          <div className="sx-lesson-nav">
            {prev ? <button className="sx-navbtn" onClick={() => onGo(prev)}><ChevronLeft size={16} /><span><em>บทก่อนหน้า</em>{prev.title}</span></button> : <span />}
            {next ? <button className="sx-navbtn next" onClick={() => onGo(next)}><span><em>บทถัดไป</em>{next.title}</span><ChevronRight size={16} /></button> : <span />}
          </div>
          <div className="sx-readers">
            <b><Eye size={14} /> ผู้ที่อ่านแล้ว {readers ? `${readers.length} คน` : ""}</b>
            {!readers ? <p className="muted small">กำลังโหลด…</p> : (
              <div className="kb-readers">{readers.map((r) => <span key={r.employee_id}>{r.nickname}{r.completed ? " ✓" : ""} <em className="muted">· {r.views} ครั้ง</em></span>)}</div>
            )}
          </div>
        </article>
        <aside className="sx-lesson-side">
          {toc.length > 1 && (
            <div className="card sx-toc"><b>สารบัญ</b>
              <ul>{toc.map((t) => <li key={t.id} className={"l" + t.level}><button onClick={() => jump(t.id)}>{t.text}</button></li>)}</ul>
            </div>
          )}
          {lessons.length > 1 && (
            <div className="card sx-outline"><b style={{ color }}>{a.category}</b>
              <span className="muted small">อ่านจบ {lessons.filter((x) => x.completed || (x.id === a.id && done)).length} / {lessons.length} บท</span>
              <ol>{lessons.map((x, i) => (
                <li key={x.id} className={(x.id === a.id ? "on " : "") + (x.completed || (x.id === a.id && done) ? "ok" : "")}>
                  <button onClick={() => onGo(x)}><span className="n">{x.completed || (x.id === a.id && done) ? "✓" : i + 1}</span>{x.title}</button></li>
              ))}</ol>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

export function Knowledge({ supabase, info }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState("");
  const [q, setQ] = useState(""); const [cat, setCat] = useState("");
  const [sort, setSort] = useState("new"); const [unread, setUnread] = useState(false); const [limit, setLimit] = useState(12);
  const [open, setOpen] = useState(null);
  const load = () => supabase.rpc("my_kb").then(({ data, error }) => { if (error) setErr(error.message); setRows(data || []); });
  useEffect(() => { load(); }, []);
  // categories in the order the admin set, each with its lessons in order
  const courses = useMemo(() => {
    const m = new Map();
    (rows || []).forEach((r) => {
      const k = r.category_id || r.category;
      if (!m.has(k)) m.set(k, { key: k, name: r.category, color: r.category_color || catColor(r.category), desc: r.category_desc, sort: r.category_sort ?? 999, lessons: [] });
      m.get(k).lessons.push(r);
    });
    const l = [...m.values()].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, "th"));
    l.forEach((c) => c.lessons.sort((a, b) => (a.lesson - b.lesson) || a.title.localeCompare(b.title, "th")));
    return l;
  }, [rows]);
  const loadThumb = (a) => pdfThumbFor(supabase, a);
  const recent = (r) => Date.now() - new Date(r.updated_at).getTime() < 7 * 864e5;
  const course = courses.find((c) => c.key === cat);
  const all = (course ? course.lessons : rows || []).filter((r) => (!unread || !r.completed)
    && (!q || (r.title + " " + textOf(r.body) + " " + r.category + " " + (r.file_name || "")).toLowerCase().includes(q.toLowerCase())));
  if (!course) all.sort((a, b) => (b.pinned - a.pinned) || (sort === "views" ? b.views - a.views : sort === "title" ? a.title.localeCompare(b.title, "th") : String(b.updated_at).localeCompare(String(a.updated_at))));
  const list = all.slice(0, limit);
  const lessonsOf = (r) => courses.find((c) => c.key === (r.category_id || r.category))?.lessons || [r];
  if (open) {
    const cur = (rows || []).find((r) => r.id === open.id) || open;
    return <Lesson supabase={supabase} info={info} a={cur} lessons={lessonsOf(cur)} onBack={() => { setOpen(null); load(); }} onGo={(r) => setOpen(r)} onDone={load} />;
  }
  const total = (rows || []).length, doneAll = (rows || []).filter((r) => r.completed).length;
  return (
    <>
      <div className="sx-kb-search"><Search size={16} /><input aria-label="ค้นหาความรู้" placeholder="ค้นหาหัวข้อหรือเนื้อหา…" value={q} onChange={(e) => { setQ(e.target.value); setLimit(12); }} /></div>
      {err && <div className="banner-error">{err}</div>}
      {!rows ? <div className="card muted">กำลังโหลด…</div> : !total ? <div className="card muted"><BookOpen size={16} style={{ verticalAlign: -3 }} /> ยังไม่มีบทความในคลังความรู้</div> : (
        <>
          <div className="sx-courses">
            <button className={"sx-course all" + (!cat ? " on" : "")} onClick={() => { setCat(""); setLimit(12); }}>
              <b>ทั้งหมด</b><span>{total} บทความ</span>
              <span className="sx-course-bar"><i style={{ width: `${(doneAll / total) * 100}%` }} /></span><em>อ่านจบ {doneAll} / {total}</em>
            </button>
            {courses.map((c) => {
              const d = c.lessons.filter((x) => x.completed).length;
              return (
                <button key={c.key} className={"sx-course" + (cat === c.key ? " on" : "")} style={{ "--c": c.color }} onClick={() => { setCat(c.key); setLimit(50); }}>
                  <b>{c.name}</b><span>{c.desc || `${c.lessons.length} บทความ`}</span>
                  <span className="sx-course-bar"><i style={{ width: `${(d / c.lessons.length) * 100}%` }} /></span><em>อ่านจบ {d} / {c.lessons.length}{d === c.lessons.length ? " ✓" : ""}</em>
                </button>
              );
            })}
          </div>
          <div className="sx-kb-tools">
            <b className="sx-kb-h">{course ? `${course.name} · ${course.lessons.length} บท` : "บทความทั้งหมด"}</b>
            <div className="sx-kb-sort">
              <label className="inline-check"><input type="checkbox" aria-label="เฉพาะที่ยังอ่านไม่จบ" checked={unread} onChange={(e) => { setUnread(e.target.checked); setLimit(12); }} /> ยังอ่านไม่จบ</label>
              {!course && <select aria-label="เรียงความรู้" value={sort} onChange={(e) => setSort(e.target.value)}><option value="new">อัปเดตล่าสุด</option><option value="views">อ่านมากที่สุด</option><option value="title">ชื่อ ก–ฮ</option></select>}
            </div>
          </div>
          {!list.length ? <div className="card muted">ไม่พบบทความ</div> : (
            <div className="kb-grid">{list.map((r) => {
              const n = course ? course.lessons.indexOf(r) + 1 : 0;
              return (
                <KbCard key={r.id} a={{ ...r }} onOpen={() => setOpen(r)} loadThumb={loadThumb}
                  badge={<>{n > 0 && <span className="kb-tag">บทที่ {n}</span>}{r.completed ? <span className="kb-tag done">✓ อ่านจบ</span> : !r.my_views ? <span className="kb-tag new">ใหม่</span> : recent(r) && <span className="kb-tag pin">อัปเดต</span>}</>}>
                  {r.completed ? <span>อ่านจบแล้ว</span> : r.my_views ? <span>อ่านแล้ว {r.my_views} ครั้ง (ยังไม่จบ)</span> : <span className="new">ยังไม่ได้อ่าน</span>}
                  <span><Eye size={11} /> {r.readers} คนอ่าน</span>
                </KbCard>
              );
            })}</div>
          )}
          {all.length > list.length && <div style={{ textAlign: "center", marginTop: 16 }}><button className="btn-secondary" onClick={() => setLimit(limit + 12)}>แสดงเพิ่ม (อีก {all.length - list.length} บทความ)</button></div>}
        </>
      )}
    </>
  );
}
