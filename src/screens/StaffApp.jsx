import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { Settings, Copy, Check, LogOut, TrendingUp, CalendarDays, LayoutGrid, Inbox, KeyRound, ChevronLeft, ChevronRight, ShieldAlert, Send, X, Megaphone, Pin, AlertTriangle, Home as HomeIcon, Menu, BookOpen, PhoneCall } from "lucide-react";
import {
  ComposedChart, LineChart, Bar, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ReferenceArea,
} from "recharts";
import { Seg, SortTable } from "../ui";
import { thb, todayIso, monthStart, fmtShort, fmtDate, fmtDateDow, addDays, TH_DOW, dowOf } from "../lib/helpers";
import { Tiles, Chart, ConversionChart, Donut, topN, roll7, money, pctS, k } from "./DeepDive";
import { RichView, textOf } from "../lib/richText";
import ErrorBoundary from "../components/ErrorBoundary";
import { MyPerformance, MyLeads } from "./StaffTsm";
import { CommissionCard, DayDetail, MyRoster, Home, NewsRail, Knowledge, newsWhen, CopyPages } from "./StaffParts";

const n = (v) => Number(v) || 0;
const div = (a, b) => (b ? a / b : null);
const NA = { isAnimationActive: false };
const STAFF_DOMAIN = "@salechat.staff";
export const staffLogin = (u) => (u.includes("@") ? u : u.trim().toLowerCase() + STAFF_DOMAIN);
const ymd = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
const lastDay = (d) => { const x = new Date(d + "T00:00:00"); return ymd(new Date(x.getFullYear(), x.getMonth() + 1, 0)); };
const shiftMonth = (d, m) => { const x = new Date(d + "T00:00:00"); return ymd(new Date(x.getFullYear(), x.getMonth() + m, 1)); };
const TH_MONTH = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
const monthLabel = (d) => { const x = new Date(d + "T00:00:00"); return `${TH_MONTH[x.getMonth()]} ${x.getFullYear() + 543}`; };

/* ---------------- screen protection: view only ---------------- */
const BLOCK_MSG = "คุณไม่ได้รับอนุญาตให้บันทึกภาพหน้าจอ";
function useScreenGuard(supabase, info) {
  const [shield, setShield] = useState(null);      // null | "capture" | "away"
  const [veil, setVeil] = useState(false);         // instant blur the moment the window loses focus (snipping tools grab focus before they freeze the screen)
  const lastLog = useRef({});
  const log = useCallback((kind, detail) => {
    const now = Date.now();
    if (now - (lastLog.current[kind] || 0) < 60000) return;          // at most once a minute per kind
    lastLog.current[kind] = now;
    supabase.rpc("log_screen_event", { p_kind: kind, p_detail: detail || null }).then(() => {}, () => {});
  }, [supabase]);
  useEffect(() => {
    if (!info) return undefined;
    const onKey = (e) => {
      const key = e.key || "";
      if (key === "PrintScreen") {
        setShield("capture"); log("printscreen", navigator.userAgent.slice(0, 120));
        try { navigator.clipboard?.writeText?.(BLOCK_MSG); } catch { /* not allowed in some browsers */ }
      }
      if (e.type !== "keydown") return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.shiftKey && key.toLowerCase() === "p") { e.preventDefault(); setShield("capture"); log("print"); return; }
      if (mod && !e.shiftKey && ["s", "c"].includes(key.toLowerCase())) { e.preventDefault(); return; }
      if (e.metaKey && e.shiftKey && ["3", "4", "5"].includes(key)) { setShield("capture"); log("shortcut", key); }
    };
    // Only hide when the whole window really lost focus for a moment (e.g. a snipping tool took over).
    // Date pickers, drop-downs and clicks inside the page must not trigger it.
    let blurTimer = null;
    const inputLike = (a) => a && /^(INPUT|SELECT|TEXTAREA|IFRAME)$/.test(a.tagName);
    const onBlur = () => {
      clearTimeout(blurTimer);
      // hide at once — waiting even a moment lets PrtSc / Win+Shift+S freeze the screen first
      if (!inputLike(document.activeElement)) setVeil(true);
      blurTimer = setTimeout(() => {
        // focus inside an embedded video / slides (iframe) or a picker is still on this page
        if (!document.hasFocus() && !inputLike(document.activeElement)) setShield((s) => s || "away");
        else setVeil(false);
      }, 700);
    };
    const onFocus = () => { clearTimeout(blurTimer); setVeil(false); };
    const onVis = () => { if (document.visibilityState === "hidden") setShield((s) => s || "away"); };
    const stop = (e) => { if (e.type === "copy" && window.__scAllowCopy) return; e.preventDefault(); };
    const onPrint = () => { setShield("capture"); log("print"); };
    window.addEventListener("keydown", onKey, true); window.addEventListener("keyup", onKey, true);
    window.addEventListener("blur", onBlur); window.addEventListener("focus", onFocus); document.addEventListener("visibilitychange", onVis);
    document.addEventListener("contextmenu", stop); document.addEventListener("copy", stop); document.addEventListener("dragstart", stop);
    window.addEventListener("beforeprint", onPrint);
    return () => {
      window.removeEventListener("keydown", onKey, true); window.removeEventListener("keyup", onKey, true);
      clearTimeout(blurTimer);
      window.removeEventListener("blur", onBlur); window.removeEventListener("focus", onFocus); document.removeEventListener("visibilitychange", onVis);
      document.removeEventListener("contextmenu", stop); document.removeEventListener("copy", stop); document.removeEventListener("dragstart", stop);
      window.removeEventListener("beforeprint", onPrint);
    };
  }, [info, log]);
  return [shield, () => { setShield(null); setVeil(false); }, veil];
}

function Watermark({ text }) {
  const tiles = Array.from({ length: 40 }, (_, i) => i);
  return <div className="staff-watermark" aria-hidden="true">{tiles.map((i) => <span key={i}>{text}</span>)}</div>;
}

/* ---------------- performance ---------------- */
function rangeOf(kind) {
  const t = todayIso();
  if (kind === "prev") { const s = shiftMonth(monthStart(t), -1); return { from: s, to: lastDay(s) }; }
  if (kind === "30") return { from: addDays(t, -29), to: t };
  return { from: monthStart(t), to: t };
}

function Performance({ supabase, info }) {
  const [kind, setKind] = useState("this");
  const [custom, setCustom] = useState(() => ({ from: addDays(todayIso(), -6), to: todayIso() }));
  const cOk = custom.from && custom.to && custom.from <= custom.to && (new Date(custom.to) - new Date(custom.from)) / 864e5 <= 92;
  const { from, to } = kind === "custom" ? (cOk ? custom : rangeOf("this")) : rangeOf(kind);
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let off = false; setD(null); setErr("");
    (async () => {
      const [a, b, c, m] = await Promise.all([
        supabase.rpc("my_daily", { p_from: from, p_to: to }),
        supabase.rpc("my_pages", { p_from: from, p_to: to }),
        supabase.rpc("my_rank", { p_from: from, p_to: to }),
        supabase.rpc("my_monthly", { p_to: to, p_months: 6 }),
      ]);
      if (off) return;
      const e = a.error || b.error || c.error || m.error;
      if (e) { setErr(e.message || String(e)); return; }
      setD({ daily: a.data || [], pages: b.data || [], rank: c.data?.[0] || null, monthly: m.data || [] });
    })();
    return () => { off = true; };
  }, [from, to]);

  const calc = useMemo(() => {
    if (!d) return null;
    const by = Object.fromEntries(d.daily.map((r) => [r.work_date, r]));
    const list = [];
    for (let x = from; x <= to; x = addDays(x, 1)) {
      const r = by[x] || {};
      list.push({ d: x, label: fmtShort(x), sales: n(r.bc_sales), orders: r.bc_orders == null ? null : n(r.bc_orders), leads: n(r.est_leads), eo: n(r.est_orders),
        med: r.team_median_conv == null ? null : n(r.team_median_conv), leave: !!r.leave_code && !n(r.bc_sales), leaveCode: r.leave_code, shift: r.shift_code, mode: r.work_mode, hl: n(r.hourly_leads) });
    }
    const c7 = roll7(list, (r) => r.leads, (r) => r.eo);
    list.forEach((r, i) => { r.conv = r.leads > 0 ? r.eo / r.leads : null; r.conv7 = c7[i]; r.aov = r.orders ? r.sales / r.orders : null; });
    const S = list.reduce((a, r) => a + r.sales, 0), known = list.filter((r) => r.orders != null);
    const O = known.reduce((a, r) => a + r.orders, 0), Sk = known.reduce((a, r) => a + r.sales, 0);
    const L = list.reduce((a, r) => a + r.leads, 0), EO = list.reduce((a, r) => a + r.eo, 0), H = list.reduce((a, r) => a + r.hl, 0);
    const worked = list.filter((r) => r.sales > 0).length;
    const grp = {};
    list.filter((r) => r.shift).forEach((r) => {
      const key = `${r.shift}|${r.mode === "WFH" ? "WFH" : "Onsite"}`;
      const g = (grp[key] ||= { shift: r.shift, mode: r.mode === "WFH" ? "WFH" : "Onsite", days: 0, sales: 0, orders: 0, sk: 0, leads: 0, eo: 0 });
      g.days++; g.sales += r.sales; g.leads += r.leads; g.eo += r.eo; if (r.orders != null) { g.orders += r.orders; g.sk += r.sales; }
    });
    const wd = TH_DOW.map((name) => ({ name, s: 0, c: 0 }));
    list.filter((r) => r.sales > 0).forEach((r) => { const w = wd[dowOf(r.d)]; w.s += r.sales; w.c++; });
    const monthly = d.monthly.map((m) => ({ label: monthLabel(m.month), sales: n(m.bc_sales), orders: n(m.bc_orders), aov: n(m.bc_orders) ? n(m.order_sales) / n(m.bc_orders) : null, perDay: div(n(m.bc_sales), n(m.days)) }));
    return { list, S, O, Sk, L, EO, H, worked, groups: Object.values(grp).sort((a, b) => b.days - a.days), wd: [...wd.slice(1), wd[0]].map((w) => ({ ...w, avg: w.c ? w.s / w.c : 0 })), monthly };
  }, [d]);

  const rk = d?.rank;
  return (
    <>
      <div className="staff-bar">
        <Seg value={kind} onChange={setKind} options={[{ value: "this", label: "เดือนนี้" }, { value: "prev", label: "เดือนก่อน" }, { value: "30", label: "30 วันล่าสุด" }, { value: "custom", label: "เลือกช่วงวัน" }]} />
        {kind === "custom" ? (
          <span className="sx-range">
            <input type="date" aria-label="ผลงานตั้งแต่" value={custom.from} max={todayIso()} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
            <span>ถึง</span>
            <input type="date" aria-label="ผลงานถึง" value={custom.to} max={todayIso()} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
            {!cOk && <span className="small" style={{ color: "#C1443B" }}>เลือกช่วงไม่เกิน 3 เดือน</span>}
          </span>
        ) : <span className="muted small">{fmtShort(from)} – {fmtDate(to)}</span>}
      </div>
      {err && <div className="banner-error">{err}</div>}
      {!calc && !err && <div className="card muted">กำลังโหลด…</div>}
      {calc && (
        <>
          <Tiles items={[
            { k: "ยอดขาย (BC)", v: money(calc.S), s: `ขายได้ ${calc.worked} วัน · เฉลี่ย ${money(div(calc.S, calc.worked))}/วัน` },
            { k: "ออเดอร์", v: thb(calc.O) },
            { k: "AOV (ยอดต่อออเดอร์)", v: money(div(calc.Sk, calc.O)) },
            { k: "Conversion (ประมาณ)", v: pctS(div(calc.EO, calc.L)), s: `ลีดที่ได้รับ ~${thb(calc.L)}` },
            { k: "อันดับยอดขายในทีม", v: rk ? `${rk.sales_rank} / ${rk.people}` : "–", s: info.team_name || "" },
          ]} />
          {(kind === "this" || kind === "prev") && <CommissionCard supabase={supabase} month={from} />}
          {rk && (
            <div className="card staff-rank">
              <h4>ตำแหน่งของฉันในทีม <span className="muted small">(เทียบกับค่ากลางของทีม ไม่แสดงชื่อคนอื่น)</span></h4>
              <div className="staff-rank-grid">
                {[["ยอดขาย", rk.sales_rank, money(n(rk.sales)), money(n(rk.team_median_sales))],
                  ["AOV", rk.aov_rank, money(n(rk.aov)), money(n(rk.team_median_aov))],
                  ["Conversion (ประมาณ)", rk.conv_rank, pctS(n(rk.conv)), pctS(n(rk.team_median_conv))]].map(([lbl, r, me, med]) => (
                  <div key={lbl} className="staff-rank-item">
                    <div className="muted small">{lbl}</div>
                    <div className="staff-rank-n">อันดับ {r ?? "–"} <span className="muted">จาก {rk.people}</span></div>
                    <div className="small">ของฉัน <b>{me}</b> · ค่ากลางทีม {med}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
          <p className="muted small staff-note">Conversion = ออเดอร์ ÷ ลีด · ลีดของแต่ละคนเป็นค่าประมาณ (ลีดของเพจแบ่งให้คนที่ดูแลเพจวันนั้น{calc.H > 0 ? ` · ${Math.round((calc.H / calc.L) * 100)}% ใช้ลีดตามเวลาจริง` : ""}) · ยอดขายและออเดอร์มาจาก BC ตามวันที่สั่งซื้อ</p>
          <div className="grid-2">
            <Chart wide title="ยอดขายและออเดอร์รายวัน" sub="แถบเทา = วันลา/วันหยุด">
              <ComposedChart data={calc.list} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="#EEE" vertical={false} />
                {calc.list.filter((r) => r.leave).map((r) => <ReferenceArea key={r.d} x1={r.label} x2={r.label} yAxisId="s" fill="#E4E7EC" fillOpacity={0.6} stroke="none" />)}
                <XAxis dataKey="label" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
                <YAxis yAxisId="s" tickFormatter={k} tick={{ fontSize: 11 }} width={40} />
                <YAxis yAxisId="o" orientation="right" tick={{ fontSize: 11 }} width={30} />
                <Tooltip formatter={(v, name) => [name === "ยอดขาย" ? money(v) : thb(v), name]} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar {...NA} yAxisId="s" dataKey="sales" name="ยอดขาย" fill="#0F766E" radius={[3, 3, 0, 0]} />
                <Line {...NA} yAxisId="o" dataKey="orders" name="ออเดอร์" stroke="#C98A3A" strokeWidth={2} dot={{ r: 2 }} connectNulls={false} />
              </ComposedChart>
            </Chart>
            <ConversionChart rows={calc.list} medianKey="med" sub="จุดจาง = วันที่ลีดน้อยกว่า 20 · เส้นทึบ = เฉลี่ย 7 วัน · เส้นประ = ค่ากลางของทีม" />
            <Chart title="AOV รายวัน" sub="ยอดขาย ÷ ออเดอร์">
              <LineChart data={calc.list} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="#EEE" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
                <YAxis tickFormatter={k} tick={{ fontSize: 11 }} width={40} />
                <Tooltip formatter={(v) => money(v)} />
                <Line {...NA} dataKey="aov" name="AOV" stroke="#3E5C9A" strokeWidth={2} dot={{ r: 2 }} connectNulls={false} />
              </LineChart>
            </Chart>
            <Chart title="ยอดขายรายเดือน">
              <ComposedChart data={calc.monthly} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="#EEE" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis yAxisId="s" tickFormatter={k} tick={{ fontSize: 11 }} width={40} />
                <YAxis yAxisId="o" orientation="right" tick={{ fontSize: 11 }} width={34} />
                <Tooltip formatter={(v, name) => [name === "ออเดอร์" ? thb(v) : money(v), name]} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar {...NA} yAxisId="s" dataKey="sales" name="ยอดขาย" fill="#0F766E" radius={[3, 3, 0, 0]} />
                <Line {...NA} yAxisId="o" dataKey="orders" name="ออเดอร์" stroke="#C98A3A" strokeWidth={2} dot={{ r: 3 }} />
              </ComposedChart>
            </Chart>
            <Chart title="ยอดขายเฉลี่ยตามวันในสัปดาห์" sub="เฉพาะวันที่ขายได้">
              <ComposedChart data={calc.wd} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="#EEE" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                <YAxis tickFormatter={k} tick={{ fontSize: 11 }} width={40} />
                <Tooltip formatter={(v) => money(v)} />
                <Bar {...NA} dataKey="avg" name="ยอด/วัน" fill="#5FA8A0" radius={[3, 3, 0, 0]} />
              </ComposedChart>
            </Chart>
            <Donut title="สัดส่วนยอดขายตามเพจ" data={topN(d.pages.map((p) => ({ name: p.page_name, value: n(p.bc_sales) })))} />
            <Chart title="ยอดเฉลี่ยต่อวัน แยกตามกะ / WFH / Onsite" sub="เฉพาะวันที่มีกะ">
              <ComposedChart data={calc.groups.map((g) => ({ name: `${g.shift} ${g.mode}`, avg: g.days ? g.sales / g.days : 0, conv: g.leads ? (g.eo / g.leads) * 100 : null }))} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="#EEE" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis yAxisId="s" tickFormatter={k} tick={{ fontSize: 11 }} width={40} />
                <YAxis yAxisId="c" orientation="right" tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11 }} width={36} />
                <Tooltip formatter={(v, name) => [name === "Conversion" ? `${Number(v).toFixed(1)}%` : money(v), name]} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar {...NA} yAxisId="s" dataKey="avg" name="ยอด/วัน" fill="#0F766E" radius={[3, 3, 0, 0]} />
                <Line {...NA} yAxisId="c" dataKey="conv" name="Conversion" stroke="#C98A3A" strokeWidth={2} dot={{ r: 3 }} />
              </ComposedChart>
            </Chart>
          </div>
          <div className="card">
            <h4>ผลงานรายเพจ</h4>
            <div className="tbl-wrap deep-scroll">
              <SortTable className="tbl">
                <thead><tr><th>เพจ</th><th className="num">วัน</th><th className="num">ยอดขาย</th><th className="num">ปิดการขาย (ประมาณ)</th><th className="num">ค่าเฉลี่ยของเพจ</th></tr></thead>
                <tbody>{d.pages.map((p) => {
                  const gap = p.close_rate != null && p.page_close_rate != null ? n(p.close_rate) - n(p.page_close_rate) : null;
                  return (
                    <tr key={p.page_name}><td>{p.page_name}</td><td className="num">{p.days}</td><td className="num">{money(n(p.bc_sales))}</td>
                      <td className="num" style={{ color: gap == null ? undefined : gap >= 0 ? "#2F6F5E" : "#C1443B" }}>{p.close_rate == null ? "–" : `${p.close_rate}%`}</td>
                      <td className="num">{p.page_close_rate == null ? "–" : `${p.page_close_rate}%`}</td></tr>
                  );
                })}</tbody>
              </SortTable>
            </div>
          </div>
          <div className="card">
            <h4>แยกตามกะ / WFH / Onsite</h4>
            <SortTable className="tbl">
              <thead><tr><th>กะ</th><th>รูปแบบ</th><th className="num">วัน</th><th className="num">ยอด/วัน</th><th className="num">AOV</th><th className="num">Conversion</th></tr></thead>
              <tbody>{calc.groups.map((g) => (
                <tr key={g.shift + g.mode}><td>{g.shift}</td><td>{g.mode}</td><td className="num">{g.days}</td><td className="num">{money(div(g.sales, g.days))}</td>
                  <td className="num">{money(div(g.sk, g.orders))}</td><td className="num">{pctS(div(g.eo, g.leads))}</td></tr>
              ))}</tbody>
            </SortTable>
          </div>
        </>
      )}
    </>
  );
}

/* ---------------- my pages ---------------- */
function MyPages({ supabase, openDay }) {
  const [mode, setMode] = useState("7");
  const [start, setStart] = useState(todayIso());
  const span = mode === "day" ? 1 : Number(mode);
  const end = addDays(start, span - 1);
  const [rows, setRows] = useState(null);
  const [ros, setRos] = useState({});
  useEffect(() => {
    setRows(null);
    supabase.rpc("my_assignments", { p_from: start, p_to: end }).then(({ data }) => setRows(data || []));
    supabase.rpc("my_roster", { p_from: start, p_to: end }).then(({ data }) => setRos(Object.fromEntries((data || []).map((r) => [r.work_date, r]))));
  }, [start, end]);
  const t = todayIso();
  const days = []; for (let x = start; x <= end; x = addDays(x, 1)) days.push(x);
  const grid = useMemo(() => {
    const m = new Map();
    (rows || []).forEach((r) => { if (!m.has(r.page_name)) m.set(r.page_name, {}); m.get(r.page_name)[r.work_date] = r.shift_code || "✓"; });
    return [...m.entries()].map(([name, by]) => ({ name, by, cnt: Object.keys(by).length })).sort((a, b) => b.cnt - a.cnt || a.name.localeCompare(b.name, "th"));
  }, [rows]);
  const perDay = Object.fromEntries(days.map((d) => [d, grid.filter((g) => g.by[d]).length]));
  return (
    <>
      <div className="staff-bar">
        <Seg value={mode} onChange={setMode} options={[{ value: "day", label: "รายวัน" }, { value: "7", label: "ตาราง 7 วัน" }, { value: "14", label: "ตาราง 14 วัน" }]} />
        <button className="icon-btn" aria-label="ช่วงก่อน" onClick={() => setStart(addDays(start, -span))}><ChevronLeft size={16} /></button>
        <b>{span === 1 ? fmtDateDow(start) : `${fmtShort(start)} – ${fmtDate(end)}`}</b>
        <button className="icon-btn" aria-label="ช่วงถัดไป" onClick={() => setStart(addDays(start, span))}><ChevronRight size={16} /></button>
        {start !== t && <button className="sidebar-link-btn" onClick={() => setStart(t)}>วันนี้</button>}
      </div>
      {!rows ? <div className="card muted">กำลังโหลด…</div> : span === 1 ? (
        <div className="card">
          <h4>เพจที่ฉันดูแล ({grid.length})</h4>
          {!grid.length ? <p className="muted">ยังไม่มีการจัดเพจให้ในวันนี้</p> : (
            <ol className="staff-pages">{grid.map((g) => <li key={g.name}><span>{g.name}</span>{g.by[start] !== "✓" && <span className="pill">{g.by[start]}</span>}</li>)}</ol>
          )}
          <div className="req-actions" style={{ marginTop: 10 }}>
            {grid.length > 0 && <CopyPages names={grid.map((g) => g.name)} day={start} />}
            <button className="sidebar-link-btn" onClick={() => openDay(start)}>{start >= todayIso() ? "ดูกะและเพจของวันนี้ →" : "ดูผลงานของวันนั้น →"}</button>
          </div>
        </div>
      ) : !grid.length ? <div className="card muted">ยังไม่มีการจัดเพจให้ในช่วงนี้</div> : (
        <div className="card no-pad">
          <div className="sx-pg-wrap">
            <table className="sx-pg">
              <thead><tr><th className="sx-pg-name">เพจ ({grid.length})</th>{days.map((d) => {
                const r = ros[d];
                return (
                  <th key={d} className={(d === t ? "today" : "") + (r?.leave_code ? " off" : "")}>
                    <button onClick={() => openDay(d)} aria-label={`ผลงาน ${d}`}><i>{TH_DOW[dowOf(d)]}</i><b>{Number(d.slice(8))}</b><span>{r?.leave_code ? "ลา" : r?.shift_code || "–"}</span></button>
                    {perDay[d] > 0 && <CopyPages icon names={grid.filter((g) => g.by[d]).map((g) => g.name)} day={d} />}
                  </th>
                );
              })}<th className="num">วัน</th></tr></thead>
              <tbody>{grid.map((g) => (
                <tr key={g.name}><td className="sx-pg-name">{g.name}</td>
                  {days.map((d) => <td key={d} className={(d === t ? "today" : "") + (ros[d]?.leave_code ? " off" : "")}>{g.by[d] && <span className="sx-pg-on">{g.by[d] === "✓" ? "●" : g.by[d]}</span>}</td>)}
                  <td className="num">{g.cnt}</td></tr>
              ))}</tbody>
              <tfoot><tr><td className="sx-pg-name">รวมเพจต่อวัน</td>{days.map((d) => <td key={d} className={d === t ? "today" : ""}>{perDay[d] || ""}</td>)}<td /></tr></tfoot>
            </table>
          </div>
          <p className="muted small" style={{ padding: "8px 14px" }}>● = ได้รับมอบหมาย · คลิกหัววันที่เพื่อดูผลงานของวันนั้น · กดไอคอน <Copy size={11} /> ใต้วันที่เพื่อคัดลอกรายชื่อเพจของวันนั้น</p>
        </div>
      )}
    </>
  );
}

/* ---------------- requests ---------------- */
const STATUS = { pending: ["รออนุมัติ", "#B2730D"], approved: ["อนุมัติแล้ว", "#2F6F5E"], rejected: ["ไม่อนุมัติ", "#C1443B"], cancelled: ["ยกเลิกแล้ว", "#667085"] };
const PSTAT = { pending: ["รอเพื่อนตอบ", "#B2730D"], accepted: ["เพื่อนตกลงแล้ว", "#2F6F5E"], declined: ["เพื่อนปฏิเสธ", "#C1443B"] };
const who = (p) => (p.leave_code ? (p.leave_name || p.leave_code) : p.shift_code ? `${p.shift_code} ${(p.start_time || "").slice(0, 5)}–${(p.end_time || "").slice(0, 5)}${p.work_mode === "WFH" ? " WFH" : ""}` : "หยุด");
const works = (p) => !!p?.shift_code && !p?.leave_code;
function DayPeople({ title, people, pick, onPick, candidates }) {
  if (!people) return <p className="muted small">กำลังโหลด…</p>;
  const groups = {};
  people.filter((p) => !p.is_me).forEach((p) => { const k = works(p) ? p.shift_code : "__off"; (groups[k] ||= []).push(p); });
  const keys = Object.keys(groups).sort((x, y) => (x === "__off") - (y === "__off") || x.localeCompare(y));
  return (
    <div className="sx-dp">
      <div className="sx-dp-h">{title}</div>
      {keys.map((k) => (
        <div key={k} className="sx-dp-g">
          <div className="sx-dp-k">{k === "__off" ? "หยุด / ลา" : `กะ ${k} · ${who(groups[k][0]).slice(k.length + 1)}`}</div>
          <div className="sx-dp-list">{groups[k].map((p) => {
            const can = candidates ? candidates.has(p.employee_id) : false;
            return (
              <button key={p.employee_id} type="button" disabled={!can} aria-label={`เลือก ${p.nickname}`}
                className={"sx-dp-p" + (can ? " can" : "") + (pick === p.employee_id ? " on" : "")} onClick={() => onPick(p.employee_id)}>
                <b>{p.nickname}</b><span>{p.emp_code}{k === "__off" && p.leave_code ? ` · ${p.leave_name || p.leave_code}` : ""}</span>
              </button>
            );
          })}</div>
        </div>
      ))}
    </div>
  );
}

function Incoming({ supabase, list, reload }) {
  const [err, setErr] = useState("");
  if (!list?.length) return null;
  const answer = async (r, yes) => {
    setErr("");
    const { error } = await supabase.rpc("respond_request", { p_id: r.id, p_accept: yes });
    if (error) setErr(error.message); else reload();
  };
  const fmt = (r) => (r.kind === "swap" ? `ขอสลับกะวันที่ ${fmtDateDow(r.date_from)}` : `ขอสลับวันหยุด: ${fmtShort(r.date_from)} ⇄ ${fmtShort(r.swap_date)}`);
  return (
    <div className="card sx-incoming">
      <h4>คำขอถึงฉัน <span className="muted small">— เพื่อนในทีมขอสลับกับคุณ</span></h4>
      {err && <div className="banner-error">{err}</div>}
      {list.map((r) => {
        const open = r.status === "pending";
        const pc = (PSTAT[r.partner_status] || ["", "#667085"])[1];
        return (
          <div key={r.id} className={"sx-in" + (open && r.partner_status === "pending" ? " ask" : "")}>
            <div className="sx-in-main">
              <b>{r.from_name}</b> <span className="muted small">{r.from_code}</span> · {fmt(r)}
              <div className="small">ของคุณตอนนี้: <b>{r.my_now}</b> → ถ้าตกลง: <b>{r.my_after}</b></div>
              {r.reason && <div className="muted small">เหตุผล: {r.reason}</div>}
            </div>
            <div className="sx-in-act">
              {!open ? <span className="pill">{r.status === "approved" ? "หัวหน้าอนุมัติแล้ว" : r.status === "rejected" ? "หัวหน้าไม่อนุมัติ" : "ยกเลิกแล้ว"}</span>
                : r.partner_status === "pending" ? (
                  <><button className="btn-primary" onClick={() => answer(r, true)}><Check size={14} /> ตกลง</button>
                    <button className="btn-ghost" onClick={() => answer(r, false)}><X size={14} /> ปฏิเสธ</button></>
                ) : (
                  <><span className="pill" style={{ background: pc + "1A", color: pc }}>{r.partner_status === "accepted" ? "คุณตกลงแล้ว" : "คุณปฏิเสธแล้ว"}</span>
                    <button className="sidebar-link-btn" onClick={() => answer(r, r.partner_status !== "accepted")}>กดผิด? เปลี่ยนเป็น{r.partner_status === "accepted" ? "ปฏิเสธ" : "ตกลง"}</button></>
                )}
            </div>
          </div>
        );
      })}
      <p className="muted small" style={{ margin: "6px 0 0" }}>เปลี่ยนคำตอบได้จนกว่าหัวหน้าจะอนุมัติ · ตกลงแล้วยังต้องรอหัวหน้าอนุมัติ ตารางกะจึงจะเปลี่ยน</p>
    </div>
  );
}

function MyRequests({ supabase, incoming, reloadIncoming }) {
  const [list, setList] = useState(null);
  const [leaves, setLeaves] = useState([]);
  const [kind, setKind] = useState("leave");
  const t0 = todayIso();
  const [f, setF] = useState({ from: t0, to: t0, b: addDays(t0, 1), leave: "SICK", with: "", reason: "" });
  const [dayA, setDayA] = useState(null); const [dayB, setDayB] = useState(null);
  const [err, setErr] = useState(""); const [ok, setOk] = useState(""); const [busy, setBusy] = useState(false);
  const load = () => supabase.rpc("my_requests").then(({ data }) => setList(data || []));
  useEffect(() => {
    load();
    setLeaves([["SICK", "ลาป่วย"], ["PERS", "ลากิจ"], ["VAC", "ลาพักร้อน"], ["NOPAY", "ลาไม่รับค่าจ้าง"]]);
  }, []);
  const people = (d, set) => { set(null); supabase.rpc("my_day_people", { p_date: d }).then(({ data, error }) => set(error ? [] : data || [])); };
  useEffect(() => { if (kind !== "leave") people(f.from, setDayA); }, [kind, f.from]);
  useEffect(() => { if (kind === "dayoff") people(f.b, setDayB); }, [kind, f.b]);
  useEffect(() => { setF((x) => ({ ...x, with: "" })); }, [kind, f.from, f.b]);
  const meA = dayA?.find((p) => p.is_me), meB = dayB?.find((p) => p.is_me);
  const cands = useMemo(() => {
    if (kind === "swap") return new Set((dayA || []).filter((p) => !p.is_me && works(p) && works(meA) && p.shift_code !== meA.shift_code).map((p) => p.employee_id));
    if (kind === "dayoff" && dayA && dayB) { const offB = new Set(dayB.filter((p) => !works(p)).map((p) => p.employee_id)); return new Set(dayA.filter((p) => !p.is_me && works(p) && offB.has(p.employee_id)).map((p) => p.employee_id)); }
    return new Set();
  }, [kind, dayA, dayB, meA]);
  const partner = [...(dayA || [])].find((p) => p.employee_id === f.with);
  const problem = kind === "swap" ? (meA && !works(meA) ? "วันนั้นคุณไม่มีกะ — ถ้าอยากสลับวันหยุด ให้เลือก \"สลับวันหยุด\"" : null)
    : kind === "dayoff" ? (meA && works(meA) ? "วันแรกต้องเป็นวันหยุดของคุณ (วันที่อยากมาทำงานแทน)" : meB && !works(meB) ? "วันที่สองต้องเป็นวันที่คุณมีกะ (วันที่อยากหยุดแทน)" : null) : null;
  const submit = async () => {
    setErr(""); setOk(""); setBusy(true);
    const { error } = await supabase.rpc("submit_request", {
      p_kind: kind, p_from: f.from, p_to: kind === "leave" ? f.to : f.from, p_leave_code: kind === "leave" ? f.leave : null,
      p_with: kind !== "leave" ? f.with || null : null, p_with_date: kind === "dayoff" ? f.b : null, p_reason: f.reason,
    });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setOk(kind === "leave" ? "ส่งคำขอแล้ว — รอหัวหน้าอนุมัติ" : `ส่งคำขอแล้ว — ติดต่อ ${partner?.nickname || "เพื่อน"} ให้กด "ตกลง" ในระบบ แล้วรอหัวหน้าอนุมัติ`);
    setF({ ...f, reason: "", with: "" }); load();
  };
  const cancel = async (id) => { const { error } = await supabase.rpc("cancel_my_request", { p_id: id }); if (error) setErr(error.message); else load(); };
  const label = (r) => (r.kind === "leave" ? (r.leave_name || r.leave_code) : r.kind === "swap" ? `สลับกะกับ ${r.swap_with_name || "?"}` : `สลับวันหยุดกับ ${r.swap_with_name || "?"}`);
  const dates = (r) => (r.kind === "dayoff" ? `ทำงาน ${fmtShort(r.date_from)} · หยุด ${fmtShort(r.swap_date)}` : `${fmtShort(r.date_from)}${r.date_to !== r.date_from ? ` – ${fmtShort(r.date_to)}` : ""}`);
  return (
    <>
      <Incoming supabase={supabase} list={incoming} reload={reloadIncoming} />
      <div className="card">
        <h4>ยื่นคำขอใหม่</h4>
        <Seg value={kind} onChange={(k) => { setKind(k); setErr(""); setOk(""); }} options={[{ value: "leave", label: "ขอลา" }, { value: "dayoff", label: "ขอสลับวันหยุด" }]} />
        <div className="staff-form">
          {kind === "leave" && (
            <>
              <label><span>ประเภท</span><select aria-label="ประเภทการลา" value={f.leave} onChange={(e) => setF({ ...f, leave: e.target.value })}>{leaves.map(([c, nm]) => <option key={c} value={c}>{nm}</option>)}</select></label>
              <label><span>ตั้งแต่</span><input type="date" aria-label="ลาตั้งแต่" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value, to: e.target.value > f.to ? e.target.value : f.to })} /></label>
              <label><span>ถึง</span><input type="date" aria-label="ลาถึง" value={f.to} min={f.from} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
            </>
          )}
          {kind === "swap" && <label><span>วันที่ต้องการสลับกะ</span><input type="date" aria-label="วันที่สลับกะ" min={t0} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>}
          {kind === "dayoff" && (
            <>
              <label><span>วันหยุดของฉันที่จะมาทำงานแทน</span><input type="date" aria-label="วันหยุดที่จะมาทำงาน" min={t0} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
              <label><span>วันทำงานของฉันที่ขอหยุดแทน</span><input type="date" aria-label="วันที่จะหยุดแทน" min={t0} value={f.b} onChange={(e) => setF({ ...f, b: e.target.value })} /></label>
            </>
          )}
        </div>
        {kind !== "leave" && (
          <div className="sx-swap">
            <div className="sx-me-day">
              <span>ของฉัน {fmtShort(f.from)}: <b>{meA ? who(meA) : "…"}</b></span>
              {kind === "dayoff" && <span>ของฉัน {fmtShort(f.b)}: <b>{meB ? who(meB) : "…"}</b></span>}
            </div>
            {problem ? <div className="banner-error">{problem}</div> : (
              <>
                <p className="small" style={{ margin: "8px 0" }}>{kind === "swap" ? "เลือกคนที่อยู่กะที่คุณอยากไปเข้าแทน (กดได้เฉพาะคนที่สลับกันได้)" : "เลือกคนที่ทำงานวันแรกและหยุดวันที่สอง (กดได้เฉพาะคนที่สลับกันได้)"}</p>
                <div className={kind === "dayoff" ? "grid-2" : ""}>
                  <DayPeople title={`ใครเข้ากะ / หยุด วันที่ ${fmtDateDow(f.from)}`} people={dayA} pick={f.with} onPick={(id) => setF({ ...f, with: id })} candidates={cands} />
                  {kind === "dayoff" && <DayPeople title={`ใครเข้ากะ / หยุด วันที่ ${fmtDateDow(f.b)}`} people={dayB} pick={f.with} onPick={(id) => setF({ ...f, with: id })} candidates={cands} />}
                </div>
                {dayA && !cands.size && <p className="muted small">ไม่มีเพื่อนที่สลับด้วยได้ในวันที่เลือก</p>}
              </>
            )}
            {partner && (
              <div className="sx-contact"><AlertTriangle size={16} />
                <span>กรุณา<b>ติดต่อ {partner.nickname} ({partner.emp_code})</b> ให้เข้าระบบแล้วกด <b>"ตกลง"</b> ในเมนู ขอลา / สลับกะ — หัวหน้าจะอนุมัติได้หลังจากเพื่อนตกลงแล้ว</span></div>
            )}
          </div>
        )}
        <div className="staff-form one"><label className="wide"><span>เหตุผล</span><input aria-label="เหตุผล" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder={kind === "leave" ? "เช่น ไม่สบาย มีไข้" : "เช่น ติดธุระช่วงเช้า"} /></label></div>
        {err && <div className="banner-error" style={{ marginTop: 8 }}>{err}</div>}
        {ok && <div className="banner-ok" style={{ marginTop: 8 }}>{ok}</div>}
        <button className="btn-primary" style={{ marginTop: 10 }} disabled={busy || (kind !== "leave" && (!f.with || !!problem))} onClick={submit}><Send size={14} /> ส่งคำขอ</button>
      </div>
      <div className="card">
        <h4>คำขอของฉัน</h4>
        {!list ? <p className="muted">กำลังโหลด…</p> : !list.length ? <p className="muted">ยังไม่มีคำขอ</p> : (
          <div className="staff-reqs">{list.map((r) => {
            const [lb, color] = STATUS[r.status] || [r.status, "#667085"];
            const ps = r.status === "pending" && PSTAT[r.partner_status];
            return (
              <div key={r.id} className="staff-req">
                <div><b>{label(r)}</b> · {dates(r)}
                  {r.reason && <div className="muted small">{r.reason}</div>}
                  {r.decision_note && <div className="small">หัวหน้า: {r.decision_note}</div>}</div>
                <div className="staff-req-r">
                  {ps && <span className="pill" style={{ background: ps[1] + "1A", color: ps[1] }}>{ps[0]}</span>}
                  <span className="pill" style={{ background: color + "1A", color }}>{lb}</span>
                  {r.status === "pending" && <button className="sidebar-link-btn" onClick={() => cancel(r.id)}><X size={12} /> ยกเลิก</button>}</div>
              </div>
            );
          })}</div>
        )}
      </div>
    </>
  );
}

/* ---------------- account ---------------- */
function Profile({ supabase, info }) {
  return (
    <div className="sx-profile">
      <div className="card sx-profile-card">
        <span className="sx-avatar big">{(info.nickname || info.emp_code || "?").slice(0, 1)}</span>
        <div>
          <h2>{info.nickname}</h2>
          <div className="muted">{info.full_name}</div>
          <div className="sx-profile-rows">
            <span>รหัสพนักงาน <b>{info.emp_code}</b></span>
            <span>ทีม <b>{info.team_name || info.team}</b></span>
            <span>ชื่อผู้ใช้สำหรับเข้าระบบ <b>{info.emp_code}</b></span>
          </div>
        </div>
      </div>
      <Account supabase={supabase} />
      <p className="muted small">ถ้าลืมรหัสผ่าน ให้แจ้งหัวหน้าหรือผู้ดูแลระบบเพื่อตั้งรหัสผ่านใหม่ · อย่าบอกรหัสผ่านกับผู้อื่น</p>
    </div>
  );
}

function Account({ supabase, forced, onDone }) {
  const [pw, setPw] = useState(""); const [c, setC] = useState(""); const [err, setErr] = useState(""); const [ok, setOk] = useState(""); const [busy, setBusy] = useState(false);
  const save = async () => {
    setErr(""); setOk("");
    if (pw.length < 8) { setErr("รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร"); return; }
    if (pw !== c) { setErr("รหัสผ่านทั้งสองช่องไม่ตรงกัน"); return; }
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw });
    if (!error) await supabase.rpc("password_changed");
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setOk("เปลี่ยนรหัสผ่านแล้ว"); setPw(""); setC(""); onDone?.();
  };
  return (
    <div className="card" style={{ maxWidth: 420 }}>
      <h4>{forced ? "ตั้งรหัสผ่านใหม่ก่อนเริ่มใช้งาน" : "เปลี่ยนรหัสผ่าน"}</h4>
      <div className="staff-form one">
        <label><span>รหัสผ่านใหม่</span><input type="password" aria-label="รหัสผ่านใหม่" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
        <label><span>ยืนยันรหัสผ่านใหม่</span><input type="password" aria-label="ยืนยันรหัสผ่านใหม่" value={c} onChange={(e) => setC(e.target.value)} /></label>
      </div>
      {err && <div className="banner-error" style={{ marginTop: 8 }}>{err}</div>}
      {ok && <div className="banner-ok" style={{ marginTop: 8 }}>{ok}</div>}
      <button className="btn-primary" style={{ marginTop: 10 }} disabled={busy} onClick={save}><KeyRound size={14} /> บันทึกรหัสผ่าน</button>
    </div>
  );
}


/* ---------------- news ---------------- */
function NewsList({ news, onRead }) {
  const [open, setOpen] = useState(() => new Set());
  if (!news) return <div className="card muted">กำลังโหลด…</div>;
  if (!news.length) return <div className="card muted">ยังไม่มีประกาศ</div>;
  return (
    <div className="req-list">{news.map((a) => {
      const plain = textOf(a.body);
      const isOpen = open.has(a.id) || plain.length < 220;
      return (
        <div key={a.id} className={"card req-card news-card" + (a.is_read ? "" : " unread")}>
          <div className="req-top">
            <div>{a.pinned && <Pin size={13} style={{ verticalAlign: -2, marginRight: 4 }} />}{a.important && <AlertTriangle size={13} style={{ verticalAlign: -2, marginRight: 4, color: "#C1443B" }} />}<b>{a.title}</b></div>
            {!a.is_read && <span className="pill news-new">ใหม่</span>}
          </div>
          {a.body && (isOpen ? <RichView html={a.body} /> : <div className="news-body">{plain.slice(0, 200) + "…"}</div>)}
          <div className="muted small">{newsWhen(a.starts_at)}{a.created_by ? ` · ${a.created_by}` : ""}</div>
          <div className="req-actions">
            {!isOpen && <button className="sidebar-link-btn" onClick={() => { setOpen(new Set([...open, a.id])); onRead(a); }}>อ่านต่อ</button>}
            {!a.is_read && <button className="btn-ghost" onClick={() => onRead(a)}>ทำเครื่องหมายว่าอ่านแล้ว</button>}
          </div>
        </div>
      );
    })}</div>
  );
}

/* ---------------- shell ---------------- */
const SECTIONS = {
  home: [HomeIcon, "หน้าแรก"], perf: [TrendingUp, "ผลงานของฉัน"], leads: [PhoneCall, "ลีดของฉัน"], roster: [CalendarDays, "วันหยุดของฉัน"],
  req: [Inbox, "ขอลา / สลับวันหยุด"], kb: [BookOpen, "คลังความรู้"], news: [Megaphone, "ข่าวสาร"], acc: [Settings, "โปรไฟล์ / ตั้งค่า"],
};
const SUBTITLE = {
  home: "ภาพรวมวันนี้และเดือนนี้", perf: "ยอดขาย คะแนน และจุดที่ควรพัฒนา เทียบกับทั้งทีม", roster: "ตารางวันหยุดรายเดือน · คลิกวันที่เพื่อดูผลงานวันนั้น",
  pages: "เพจที่ได้รับมอบหมายในแต่ละวัน", leads: "ลีดที่ได้รับวันนี้ และบันทึกผลการโทร", req: "ยื่นและติดตามคำขอลา / สลับวันหยุด", kb: "สคริปต์ ข้อมูลสินค้า และวิธีทำงาน", news: "ประกาศจากหัวหน้าและผู้ดูแล", acc: "ข้อมูลของฉัน และการเปลี่ยนรหัสผ่าน",
};
export default function StaffApp({ supabase, onLogout }) {
  const [info, setInfo] = useState(null);
  const [err, setErr] = useState("");
  const [tab, setTabRaw] = useState("home");
  const [menu, setMenu] = useState(false);
  const [day, setDay] = useState(null);
  const [stamp, setStamp] = useState(() => new Date());
  const setTab = (t) => { setTabRaw(t); setMenu(false); if (document.scrollingElement) document.scrollingElement.scrollTop = 0; };
  const loadInfo = useCallback(() => supabase.rpc("my_info").then(({ data, error }) => { if (error) setErr(error.message); else setInfo(data?.[0] || null); }), [supabase]);
  useEffect(() => { loadInfo(); const t = setInterval(() => setStamp(new Date()), 60000); return () => clearInterval(t); }, []);
  // after the first screen has loaded, help fill the shared report cache (a few small batches, in the background)
  useEffect(() => {
    if (!info) return undefined;
    const w = setTimeout(async () => { for (let i = 0; i < 5; i++) { const { data, error } = await supabase.rpc("ppd_flush", { p_max: 10 }); if (error || !(data > 0)) break; } }, 8000);
    return () => clearTimeout(w);
  }, [info, supabase]);
  const [shield, unshield, veil] = useScreenGuard(supabase, info);
  const [news, setNews] = useState(null);
  const loadNews = useCallback(() => supabase.rpc("my_news").then(({ data }) => setNews(data || [])), [supabase]);
  useEffect(() => { if (!info) return undefined; loadNews(); const t = setInterval(loadNews, 120000); return () => clearInterval(t); }, [info, loadNews]);
  const [incoming, setIncoming] = useState(null);
  const loadIncoming = useCallback(() => supabase.rpc("my_incoming_requests").then(({ data }) => setIncoming(data || [])), [supabase]);
  useEffect(() => { if (!info) return undefined; loadIncoming(); const t = setInterval(loadIncoming, 120000); return () => clearInterval(t); }, [info, loadIncoming]);
  const readNews = async (a) => {
    if (a.is_read) return;
    setNews((l) => l.map((x) => (x.id === a.id ? { ...x, is_read: true } : x)));
    await supabase.rpc("mark_news_read", { p_id: a.id });
  };
  if (err) return <div className="login-wrap"><div className="login-card"><div className="banner-error">{err}</div><button className="btn-ghost login-btn" onClick={onLogout}><LogOut size={15} /> ออกจากระบบ</button></div></div>;
  if (!info) return <div className="loading-screen">กำลังโหลด…</div>;
  const mark = `${info.emp_code} · ${info.nickname || ""} · ${stamp.toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" })}`;
  const unread = (news || []).filter((a) => !a.is_read);
  const popup = !shield && !info.must_change_password ? unread.find((a) => a.important) : null;
  const bar = (news || []).find((a) => !a.is_read) || (news || []).find((a) => a.pinned);
  const toAnswer = (incoming || []).filter((r) => r.status === "pending" && r.partner_status === "pending").length;
  const badge = { news: unread.length, req: toAnswer };
  const [Icon, title] = SECTIONS[tab];
  const initial = (info.nickname || info.emp_code || "?").slice(0, 1);
  const forced = info.must_change_password;
  return (
    <div className={"staff-root" + (menu ? " menu-open" : "")}>
      <aside className="sx-side">
        <div className="sx-brand"><span className="sx-logo">TSM</span><b>Telesales</b><button className="icon-btn sx-close" aria-label="ปิดเมนู" onClick={() => setMenu(false)}><X size={18} /></button></div>
        <button type="button" className={"sx-me" + (tab === "acc" ? " on" : "")} disabled={forced} onClick={() => setTab("acc")} aria-label="โปรไฟล์ของฉัน">
          <span className="sx-avatar">{initial}</span>
          <div><b>{info.nickname}</b><span>{info.emp_code} · {info.team_name || info.team}</span></div>
          {!forced && <Settings size={15} className="sx-me-gear" />}
        </button>
        {!forced && <nav className="sx-nav">{Object.entries(SECTIONS).filter(([key]) => key !== "acc").map(([key, [I, label]]) => (
          <button key={key} className={"staff-tab" + (tab === key ? " on" : "")} onClick={() => setTab(key)}><I size={17} /><span>{label}</span>{badge[key] > 0 && <b className="nav-badge">{badge[key]}</b>}</button>
        ))}</nav>}
        <button className="sx-logout" onClick={onLogout}><LogOut size={16} /> ออกจากระบบ</button>
      </aside>
      {menu && <div className="sx-scrim" onClick={() => setMenu(false)} />}
      <div className={"sx-body staff-main" + (shield || veil ? " shielded" : "")}>
        <div className="sx-center">
          <header className="sx-top">
            <button className="icon-btn sx-burger" aria-label="เมนู" onClick={() => setMenu(true)}><Menu size={20} /></button>
            <div className="sx-title"><Icon size={20} /><div><h1>{forced ? "ตั้งรหัสผ่านใหม่" : title}</h1>{!forced && <span>{SUBTITLE[tab]}</span>}</div></div>
          </header>
          {!forced && bar && tab !== "news" && (
            <button className={"news-bar sx-newsbar" + (bar.is_read ? "" : " unread")} onClick={() => setTab("news")}>
              <Megaphone size={15} /><b>{bar.title}</b><span>{textOf(bar.body).slice(0, 120)}</span><i>อ่าน →</i>
            </button>
          )}
          {!forced && toAnswer > 0 && tab !== "req" && (
            <button className="sx-askbar" onClick={() => setTab("req")}><AlertTriangle size={15} /><b>เพื่อนขอสลับกะ/วันหยุดกับคุณ {toAnswer} รายการ</b><span>กดเพื่อตกลงหรือปฏิเสธ</span><i>ตอบ →</i></button>
          )}
          <main className="sx-content"><ErrorBoundary resetKey={tab}>
            {forced ? <Account supabase={supabase} forced onDone={loadInfo} /> : <>
              {tab === "home" && <Home supabase={supabase} info={info} go={setTab} openDay={setDay} unread={unread.length} />}
              {tab === "news" && <NewsList news={news} onRead={readNews} />}
              {tab === "perf" && <MyPerformance supabase={supabase} />}
              {tab === "leads" && <MyLeads supabase={supabase} />}
              {tab === "roster" && <MyRoster supabase={supabase} openDay={setDay} />}
              {tab === "pages" && <MyPages supabase={supabase} openDay={setDay} />}
              {tab === "req" && <MyRequests supabase={supabase} incoming={incoming} reloadIncoming={loadIncoming} />}
              {tab === "kb" && <Knowledge supabase={supabase} info={info} />}
              {tab === "acc" && <Profile supabase={supabase} info={info} />}
            </>}
          </ErrorBoundary></main>
        </div>
        {!forced && <NewsRail news={news} onRead={readNews} go={setTab} />}
        {day && <DayDetail supabase={supabase} day={day} onClose={() => setDay(null)} />}
      </div>
      {!forced && (
        <nav className="sx-bottom">{["home", "perf", "leads", "roster", "news"].map((key) => {
          const [I, label] = SECTIONS[key];
          return <button key={key} className={tab === key ? "on" : ""} onClick={() => setTab(key)}><I size={19} /><span>{label.replace("ของฉัน", "")}</span>{badge[key] > 0 && <b className="nav-badge">{badge[key]}</b>}</button>;
        })}</nav>
      )}
      <Watermark text={mark} />
      {popup && (
        <div className="staff-shield" role="alertdialog" aria-modal="true">
          <div className="staff-shield-box news-pop">
            <AlertTriangle size={28} />
            <h3>{popup.title}</h3>
            {popup.body && <div className="news-pop-body"><RichView html={popup.body} /></div>}
            <p className="muted small" style={{ marginTop: 8 }}>{newsWhen(popup.starts_at)}{popup.created_by ? ` · ${popup.created_by}` : ""}</p>
            <button className="btn-primary" autoFocus onClick={() => readNews(popup)}>รับทราบ</button>
          </div>
        </div>
      )}
      {shield && (
        <div className="staff-shield" role="alertdialog" aria-modal="true">
          <div className={"staff-shield-box" + (shield === "capture" ? " bad" : "")}>
            <ShieldAlert size={30} />
            <h3>{shield === "capture" ? BLOCK_MSG : "ซ่อนข้อมูลชั่วคราว"}</h3>
            <p>{shield === "capture" ? "ระบบบันทึกการพยายามบันทึกหน้าจอนี้ไว้แล้ว" : "ข้อมูลถูกซ่อนไว้ขณะที่คุณออกจากหน้านี้ เพื่อป้องกันการบันทึกหน้าจอ"}</p>
            <button className="btn-primary" autoFocus onClick={unshield}>{shield === "capture" ? "รับทราบ" : "ดูต่อ"}</button>
          </div>
        </div>
      )}
    </div>
  );
}
