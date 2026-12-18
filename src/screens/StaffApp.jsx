import { VERSION_TEXT } from "../version";
import TsmLogo from "../components/TsmLogo";
import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { ChevronDown, Bell, Ticket as TicketIcon, MessageCircle, BarChart3, Users as UsersIcon, Eye, Settings, Copy, Check, LogOut, TrendingUp, CalendarDays, LayoutGrid, Inbox, KeyRound, ChevronLeft, ChevronRight, ShieldAlert, Send, X, Megaphone, Pin, AlertTriangle, Home as HomeIcon, Menu, BookOpen, PhoneCall, ShieldCheck , Package , Gift , Swords , Truck } from "lucide-react";
import {
  ComposedChart, LineChart, Bar, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ReferenceArea,
} from "recharts";
import { Seg, SortTable } from "../ui";
import { thb, todayIso, monthStart, fmtShort, fmtDate, fmtDateDow, addDays, TH_DOW, dowOf } from "../lib/helpers";
import { Tiles, Chart, ConversionChart, Donut, topN, roll7, money, pctS, k } from "./DeepDive";
import { RichView, textOf } from "../lib/richText";
import ErrorBoundary from "../components/ErrorBoundary";
import { STAFF_MENUS, canSee, useNavFold } from "../lib/menus";
import { MyPerformance, useLevelChange, LevelBanner } from "./StaffGame";
import { MyCalendar } from "./StaffCalendar";
import StockPage from "./Stock";
import Promotions from "./Promotions";
import Arena from "./Arena";
import { SalesQuality } from "./StaffQuality";
import { MyDeep } from "./StaffDeep";
import { TeamFeed } from "./StaffTeam";
import { Chat } from "./Chat";
import StaffLeads from "./StaffLeads";
import StaffOrderStatus from "./StaffOrderStatus";
import StaffTickets from "./StaffTickets";
import { TsmHome, TsmDayDetail } from "./StaffTsmParts";
import { CommissionCard, Knowledge, newsWhen, CopyPages } from "./StaffParts";
import { STATUS, PSTAT } from "./StaffRequests";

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

// สถานะของคนในวันนั้น (ตารางวันหยุด): ลา/หยุด = ชื่อประเภท · มีกะ = ทำงาน (WO = ทำงานในวันหยุด) · ไม่มีข้อมูล = ยังไม่มีตาราง
const who = (p) => (p?.leave_code ? (p.leave_name || p.leave_code) : p?.shift_code ? `${p.shift_code === "WO" ? "ทำงานในวันหยุด" : "ทำงาน"}${p.work_mode === "WFH" ? " WFH" : ""}` : "ยังไม่มีตาราง");
const works = (p) => !!p?.shift_code && !p?.leave_code;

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
      const allow = e.target?.closest?.("[data-allow-copy]");
      if (mod && !e.shiftKey && ["s", "c"].includes(key.toLowerCase()) && !(allow && key.toLowerCase() === "c")) { e.preventDefault(); return; }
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
    const stop = (e) => { if (e.type === "copy" && (window.__scAllowCopy || e.target?.closest?.("[data-allow-copy]"))) return; e.preventDefault(); };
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

/* ---------------- my pages ---------------- */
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
          <div className="sx-dp-k">{k === "__off" ? "หยุด / ลา" : `ทำงาน · ${who(groups[k][0]).slice(k.length + 1)}`}</div>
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
      <p className="muted small" style={{ margin: "6px 0 0" }}>เปลี่ยนคำตอบได้จนกว่าหัวหน้าจะอนุมัติ · ตกลงแล้วยังต้องรอหัวหน้าอนุมัติ ตารางวันหยุดจึงจะเปลี่ยน</p>
    </div>
  );
}

function MyRequests({ supabase, incoming, reloadIncoming }) {
  const [list, setList] = useState(null);
  const [leaves, setLeaves] = useState([]);
  const [kind, setKind] = useState("leave");
  const t0 = todayIso();
  const [f, setF] = useState({ from: t0, to: t0, b: addDays(t0, 1), leave: "", half: false, with: "", reason: "" });
  const [dayA, setDayA] = useState(null); const [dayB, setDayB] = useState(null);
  const [err, setErr] = useState(""); const [ok, setOk] = useState(""); const [busy, setBusy] = useState(false);
  const load = () => supabase.rpc("my_requests").then(({ data }) => setList(data || []));
  useEffect(() => {
    load();
    // ประเภทลาตามข้อมูลหลัก (ที่เปิดให้พนักงานยื่นเอง · ไม่รวมวันหยุด)
    supabase.rpc("my_leave_types").then(({ data }) => {
      const ls = (data || []).filter((l) => !l.is_day_off);
      setLeaves(ls); if (ls.length) setF((x) => (ls.some((l) => l.code === x.leave) ? x : { ...x, leave: ls[0].code }));
    });
  }, []);
  const people = (d, set) => { set(null); supabase.rpc("my_day_people", { p_date: d }).then(({ data, error }) => set(error ? [] : data || [])); };
  useEffect(() => { if (kind !== "leave") people(f.from, setDayA); }, [kind, f.from]);
  useEffect(() => { if (kind === "dayoff" || kind === "move") people(f.b, setDayB); }, [kind, f.b]);
  useEffect(() => { setF((x) => ({ ...x, with: "" })); }, [kind, f.from, f.b]);
  const halfOk = !!leaves.find((l) => l.code === f.leave)?.allow_half;
  const meA = dayA?.find((p) => p.is_me), meB = dayB?.find((p) => p.is_me);
  const cands = useMemo(() => {
    if (kind === "swap") return new Set((dayA || []).filter((p) => !p.is_me && works(p) && works(meA) && p.shift_code !== meA.shift_code).map((p) => p.employee_id));
    if (kind === "dayoff" && dayA && dayB) { const offB = new Set(dayB.filter((p) => !works(p)).map((p) => p.employee_id)); return new Set(dayA.filter((p) => !p.is_me && works(p) && offB.has(p.employee_id)).map((p) => p.employee_id)); }
    return new Set();
  }, [kind, dayA, dayB, meA]);
  const partner = [...(dayA || [])].find((p) => p.employee_id === f.with);
  const noRoster = (dayA && !meA?.shift_code && !meA?.leave_code) || ((kind === "dayoff" || kind === "move") && dayB && !meB?.shift_code && !meB?.leave_code);
  const problem = noRoster ? "ยังไม่มีตารางวันหยุดของคุณในวันที่เลือก — ให้หัวหน้านำเข้าหรือจัดตารางเดือนนั้นก่อน"
    : kind === "swap" ? (meA && !works(meA) ? "วันนั้นคุณไม่มีกะ — ถ้าอยากสลับวันหยุด ให้เลือก \"สลับวันหยุด\"" : null)
    : kind === "dayoff" || kind === "move" ? (meA && works(meA) ? "วันแรกต้องเป็นวันหยุดของคุณ (วันที่อยากมาทำงานแทน)" : meB && !works(meB) ? "วันที่สองต้องเป็นวันทำงานของคุณ (วันที่อยากหยุดแทน)" : null) : null;
  const submit = async () => {
    setErr(""); setOk(""); setBusy(true);
    const { error } = await supabase.rpc("submit_request", {
      p_kind: kind, p_from: f.from, p_to: kind === "leave" && !(halfOk && f.half) ? f.to : f.from, p_leave_code: kind === "leave" ? f.leave : null,
      p_with: kind === "swap" || kind === "dayoff" ? f.with || null : null, p_with_date: kind === "dayoff" || kind === "move" ? f.b : null, p_reason: f.reason, p_half: kind === "leave" && halfOk && f.half,
    });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setOk(kind === "leave" || kind === "move" ? "ส่งคำขอแล้ว — รอหัวหน้าอนุมัติ" : `ส่งคำขอแล้ว — ติดต่อ ${partner?.nickname || "เพื่อน"} ให้กด "ตกลง" ในระบบ แล้วรอหัวหน้าอนุมัติ`);
    setF({ ...f, reason: "", with: "" }); load();
  };
  const cancel = async (id) => { const { error } = await supabase.rpc("cancel_my_request", { p_id: id }); if (error) setErr(error.message); else load(); };
  const label = (r) => (r.kind === "leave" ? `${r.leave_name || r.leave_code}${r.half ? " (ครึ่งวัน)" : ""}` : r.kind === "move" ? "สลับวันหยุดของฉัน" : r.kind === "swap" ? `สลับกะกับ ${r.swap_with_name || "?"}` : `สลับวันหยุดกับ ${r.swap_with_name || "?"}`);
  const dates = (r) => (r.kind === "dayoff" || r.kind === "move" ? `ทำงาน ${fmtShort(r.date_from)} · หยุด ${fmtShort(r.swap_date)}` : `${fmtShort(r.date_from)}${r.date_to !== r.date_from ? ` – ${fmtShort(r.date_to)}` : ""}`);
  return (
    <>
      <Incoming supabase={supabase} list={incoming} reload={reloadIncoming} />
      <div className="card">
        <h4>ยื่นคำขอใหม่</h4>
        <Seg value={kind} onChange={(k) => { setKind(k); setErr(""); setOk(""); }} options={[{ value: "leave", label: "ขอลา" }, { value: "move", label: "สลับวันของฉัน" }, { value: "dayoff", label: "สลับวันหยุดกับเพื่อน" }]} />
        <div className="staff-form">
          {kind === "leave" && (
            <>
              <label><span>ประเภท</span><select aria-label="ประเภทการลา" value={f.leave} onChange={(e) => setF({ ...f, leave: e.target.value })}>{leaves.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}</select></label>
              <label><span>ตั้งแต่</span><input type="date" aria-label="ลาตั้งแต่" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value, to: e.target.value > f.to ? e.target.value : f.to })} /></label>
              {!halfOk || !f.half ? <label><span>ถึง</span><input type="date" aria-label="ลาถึง" value={f.to} min={f.from} onChange={(e) => setF({ ...f, to: e.target.value })} /></label> : <span />}
              {halfOk && <label style={{ flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "end" }}><input type="checkbox" aria-label="ลาครึ่งวัน" style={{ width: "auto" }} checked={f.half} onChange={(e) => setF({ ...f, half: e.target.checked, to: f.from })} /> <span>ลาครึ่งวัน (วันเดียว)</span></label>}
            </>
          )}
          {kind === "swap" && <label><span>วันที่ต้องการสลับกะ</span><input type="date" aria-label="วันที่สลับกะ" min={t0} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>}
          {(kind === "dayoff" || kind === "move") && (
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
              {(kind === "dayoff" || kind === "move") && <span>ของฉัน {fmtShort(f.b)}: <b>{meB ? who(meB) : "…"}</b></span>}
            </div>
            {problem ? <div className="banner-error">{problem}</div> : kind === "move" ? <p className="small" style={{ margin: "8px 0" }}>ย้ายวันหยุดของคุณเอง ไม่ต้องมีเพื่อนกดตกลง ส่งแล้วรอหัวหน้าอนุมัติ</p> : (
              <>
                <p className="small" style={{ margin: "8px 0" }}>{kind === "swap" ? "เลือกคนที่อยู่กะที่คุณอยากไปเข้าแทน (กดได้เฉพาะคนที่สลับกันได้)" : "เลือกคนที่ทำงานวันแรกและหยุดวันที่สอง (กดได้เฉพาะคนที่สลับกันได้)"}</p>
                <div className={kind === "dayoff" ? "grid-2" : ""}>
                  <DayPeople title={`ใครทำงาน / หยุด วันที่ ${fmtDateDow(f.from)}`} people={dayA} pick={f.with} onPick={(id) => setF({ ...f, with: id })} candidates={cands} />
                  {kind === "dayoff" && <DayPeople title={`ใครทำงาน / หยุด วันที่ ${fmtDateDow(f.b)}`} people={dayB} pick={f.with} onPick={(id) => setF({ ...f, with: id })} candidates={cands} />}
                </div>
                {dayA && !cands.size && <p className="muted small">ไม่มีเพื่อนที่สลับด้วยได้ในวันที่เลือก</p>}
              </>
            )}
            {partner && (
              <div className="sx-contact"><AlertTriangle size={16} />
                <span>กรุณา<b>ติดต่อ {partner.nickname} ({partner.emp_code})</b> ให้เข้าระบบแล้วกด <b>"ตกลง"</b> ในเมนู ขอลา / สลับวันหยุด — หัวหน้าจะอนุมัติได้หลังจากเพื่อนตกลงแล้ว</span></div>
            )}
          </div>
        )}
        <div className="staff-form one"><label className="wide"><span>เหตุผล</span><input aria-label="เหตุผล" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder={kind === "leave" ? "เช่น ไม่สบาย มีไข้" : "เช่น ติดธุระช่วงเช้า"} /></label></div>
        {err && <div className="banner-error" style={{ marginTop: 8 }}>{err}</div>}
        {ok && <div className="banner-ok" style={{ marginTop: 8 }}>{ok}</div>}
        <button className="btn-primary" style={{ marginTop: 10 }} disabled={busy || (kind !== "leave" && (!!problem || (kind !== "move" && !f.with)))} onClick={submit}><Send size={14} /> ส่งคำขอ</button>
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
function Profile({ supabase, info, viewing }) {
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
      {viewing ? <div className="card muted small">กำลังดูในมุมมองพนักงาน: ส่วนเปลี่ยนรหัสผ่านซ่อนไว้</div> : <Account supabase={supabase} />}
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
// เมนูด้านซ้ายแบ่งกลุ่ม ให้พอดีความสูงจอ (ปุ่มย่อตามพื้นที่ ไม่มีแถบเลื่อน)
const SECTIONS = {
  home: [HomeIcon, "หน้าแรก"], leads: [PhoneCall, "ลีดของฉัน"], perf: [TrendingUp, "ผลงานของฉัน"], orders: [Truck, "สถานะออเดอร์"], tickets: [TicketIcon, "Ticket ของฉัน"], deep: [BarChart3, "วิเคราะห์เชิงลึก"], qa: [ShieldCheck, "คุณภาพการขาย"],
  roster: [CalendarDays, "ปฏิทินของฉัน"], team: [UsersIcon, "ทีมของฉัน"], chat: [MessageCircle, "แชท"], req: [Inbox, "ขอลา / สลับวันหยุด"], arena: [Swords, "Telesale Arena"], stock: [Package, "สต็อกสินค้า"], promos: [Gift, "โปรโมชั่น"], kb: [BookOpen, "คลังความรู้"], news: [Megaphone, "ข่าวสาร"], acc: [Settings, "โปรไฟล์ / ตั้งค่า"],
};
const SUBTITLE = {
  orders: "ออเดอร์ของฉันที่ยังไม่สำเร็จ พร้อมคำแนะนำ · เทียบค่าเฉลี่ยทีมเป็น % · ติ๊กเลือกออเดอร์เพื่อเปิด Ticket ถึงหัวหน้า",
  tickets: "แจ้งเรื่องถึงหัวหน้า ติดตามคำตอบ และปิดเรื่องที่จบแล้ว",
  home: "ภาพรวมวันนี้และเดือนนี้", leads: "ลีดในมือ วางแผนโทรเอง กดแถวเพื่อบันทึกผล", qa: "ส่วนที่ดี ส่วนที่ต้องปรับปรุง และคำแนะนำ · จากระบบ QAM ทุกวัน 19:00", perf: "เลเวลอาชีพ ความท้าทาย ไต่อันดับ และคำแนะนำจากผลงาน", roster: "วันทำงาน วันหยุด ยอดรายวัน และนัดโทรกลับ",
  deep: "จุดแข็ง จุดอ่อน แนวโน้ม และอันดับในทีม", team: "ความเคลื่อนไหวในทีม ปรบมือ และส่งกำลังใจ", chat: "คุยกับทีม ปรึกษาซุป และแชทส่วนตัว",
  stock: "สต็อกสินค้าในลีดของฉันและสต็อกทั้งหมด · ก่อนเสนอขายเช็กว่ายังมีของ", promos: "โปรโมชั่นและเซ็ตสินค้าที่ใช้ได้วันนี้", arena: "ศึกทีม ลีก อันดับทั้งบริษัท ความเคลื่อนไหวรวม และท้าดวลข้ามทีม", pages: "เพจที่ได้รับมอบหมายในแต่ละวัน", req: "ยื่นและติดตามคำขอลา / สลับวันหยุด", kb: "สคริปต์ ข้อมูลสินค้า และวิธีทำงาน", news: "ประกาศจากหัวหน้าและผู้ดูแล", acc: "ข้อมูลของฉัน และการเปลี่ยนรหัสผ่าน",
};
export default function StaffApp({ supabase, onLogout, viewAs = null }) {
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
  const [chatUnread, setChatUnread] = useState(0);
  const [chatDraft, setChatDraft] = useState(null);
  useEffect(() => {
    if (!info || viewAs) return undefined;
    const f = () => supabase.rpc("chat_unread_total").then(({ data }) => setChatUnread(data || 0));
    f(); const t = setInterval(f, 30000); return () => clearInterval(t);
  }, [info, viewAs, tab]);
  const [lvMsg, closeLv] = useLevelChange(supabase, !viewAs);
  const [newMissions, setNewMissions] = useState(0);
  useEffect(() => { if (!info) return undefined; const f = () => supabase.rpc("my_missions").then(({ data }) => setNewMissions((data || []).filter((m) => m.new && m.status !== "ended").length)); f(); const t = setInterval(f, 300000); return () => clearInterval(t); }, [info, tab]);
  const askSup = viewAs ? null : (msg) => { setChatDraft(msg); setTab("chat"); };
  const [news, setNews] = useState(null);
  const loadNews = useCallback(() => supabase.rpc("my_news").then(({ data }) => setNews(data || [])), [supabase]);
  useEffect(() => { if (!info) return undefined; loadNews(); const t = setInterval(loadNews, 120000); return () => clearInterval(t); }, [info, loadNews]);
  const [incoming, setIncoming] = useState(null);
  const loadIncoming = useCallback(() => supabase.rpc("my_incoming_requests").then(({ data }) => setIncoming(data || [])), [supabase]);
  const [tkBadge, setTkBadge] = useState(0);
  const [tkFocus, setTkFocus] = useState(0);
  const [tkOpen, setTkOpen] = useState(null);
  const [sp, setSp] = useState({});
  useEffect(() => { if (info) supabase.rpc("my_staff_perms").then(({ data }) => setSp(data || {}), () => {}); }, [info, supabase]);
  const loadTkBadge = useCallback(() => supabase.rpc("my_ticket_badge").then(({ data }) => setTkBadge(+data || 0), () => {}), [supabase]);
  useEffect(() => { if (!info) return undefined; loadTkBadge(); const t = setInterval(loadTkBadge, 120000); return () => clearInterval(t); }, [info, loadTkBadge]);
  useEffect(() => { if (!info) return undefined; loadIncoming(); const t = setInterval(loadIncoming, 120000); return () => clearInterval(t); }, [info, loadIncoming]);
  const readNews = async (a) => {
    if (a.is_read) return;
    setNews((l) => l.map((x) => (x.id === a.id ? { ...x, is_read: true } : x)));
    await supabase.rpc("mark_news_read", { p_id: a.id });
  };
  // เมนูตามบทบาทพนักงาน (ซ่อนเมนูได้ที่ ผู้ดูแลระบบ > บทบาทและสิทธิ์) · พับกลุ่มได้ ไม่ต้องเลื่อน
  const navGroups = STAFF_MENUS.map(([g, items]) => [g, items.filter(([k, , need]) => SECTIONS[k] && canSee(sp, k, need)).map(([k]) => k)]).filter(([, keys]) => keys.length);
  const shown = (k) => k === "acc" || navGroups.some(([, keys]) => keys.includes(k));
  const view = shown(tab) ? tab : "home";
  const fold = useNavFold(`tsm-staffnav:${info?.emp_code || ""}`, navGroups, view);
  if (err) return <div className="login-wrap"><div className="login-card"><div className="banner-error">{err}</div><button className="btn-ghost login-btn" onClick={onLogout}><LogOut size={15} /> ออกจากระบบ</button></div></div>;
  if (!info) return <div className="loading-screen">กำลังโหลด…</div>;
  const mark = `${info.emp_code} · ${info.nickname || ""} · ${stamp.toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" })}`;
  const unread = (news || []).filter((a) => !a.is_read);
  const popup = !shield && !info.must_change_password ? unread.find((a) => a.important) : null;
  const bar = (news || []).find((a) => !a.is_read) || (news || []).find((a) => a.pinned);
  const toAnswer = (incoming || []).filter((r) => r.status === "pending" && r.partner_status === "pending").length;
  const badge = { news: unread.length, req: toAnswer, chat: chatUnread, perf: newMissions, tickets: tkBadge };
  const [Icon, title] = SECTIONS[view];
  const initial = (info.nickname || info.emp_code || "?").slice(0, 1);
  const forced = info.must_change_password;
  return (
    <div className={"staff-root" + (menu ? " menu-open" : "")}>
      <aside className="sx-side">
        <div className="sx-brand"><TsmLogo size={30} /><b>Telesales</b><button className="icon-btn sx-close" aria-label="ปิดเมนู" onClick={() => setMenu(false)}><X size={18} /></button></div>
        <button type="button" className={"sx-me" + (tab === "acc" ? " on" : "")} disabled={forced} onClick={() => setTab("acc")} aria-label="โปรไฟล์ของฉัน">
          <span className="sx-avatar">{initial}</span>
          <div><b>{info.nickname}</b><span>{info.emp_code} · {info.team_name || info.team}</span></div>
          {!forced && <Settings size={15} className="sx-me-gear" />}
        </button>
        {!forced && <nav className="sx-nav" aria-label="เมนูพนักงาน">{navGroups.map(([g, keys]) => { const open = fold.isOpen(g), sum = keys.reduce((x, k) => x + (badge[k] || 0), 0); return (
          <div key={g} className="sx-nav-group"><button type="button" className={"sx-nav-h" + (fold.here === g ? " here" : "")} aria-expanded={open} onClick={() => fold.toggle(g)}>
            <span>{g}</span>{!open && sum > 0 && <b className="nav-badge">{sum}</b>}<ChevronDown size={13} className="nav-chev" /></button>
            {open && keys.map((key) => { const [I, label] = SECTIONS[key]; return (
              <button key={key} className={"staff-tab" + (view === key ? " on" : "")} aria-current={view === key ? "page" : undefined} onClick={() => setTab(key)}><I size={17} /><span>{label}</span>{badge[key] > 0 && <b className="nav-badge">{badge[key]}</b>}</button>); })}
          </div>); })}</nav>}
        <div className="sx-foot">
          <button className="sx-logout" onClick={onLogout}><LogOut size={15} /> {viewAs ? "ออกจากมุมมองพนักงาน" : "ออกจากระบบ"}</button>
          <span className="app-version">{VERSION_TEXT}</span>
        </div>
      </aside>
      {menu && <div className="sx-scrim" onClick={() => setMenu(false)} />}
      <div className={"sx-body staff-main" + (shield || veil ? " shielded" : "")}>
        <div className="sx-center">
          {viewAs && <div className="view-as-bar" role="status"><Eye size={16} /> <span>กำลังดูในมุมมองของ <b>{viewAs.nickname || ""} ({viewAs.emp_code})</b> · ดูอย่างเดียว แก้ไขอะไรไม่ได้</span><button className="btn-ghost" onClick={onLogout}><X size={14} /> ออก</button></div>}
          <header className="sx-top">
            <button className="icon-btn sx-burger" aria-label="เมนู" onClick={() => setMenu(true)}><Menu size={20} /></button>
            <div className="sx-title"><Icon size={20} /><div><h1>{forced ? "ตั้งรหัสผ่านใหม่" : title}</h1>{!forced && <span>{SUBTITLE[view]}</span>}</div></div>
          {!forced && <div className="sx-top-icons">
              <button className={"top-ico" + (tab === "chat" ? " on" : "")} aria-label={`แชท${chatUnread ? ` ยังไม่อ่าน ${chatUnread}` : ""}`} onClick={() => setTab("chat")}><MessageCircle size={19} />{chatUnread > 0 && <b className="nav-badge">{chatUnread}</b>}</button>
              {shown("tickets") && <button className={"top-ico tk-ico" + (tkBadge > 0 ? " hot" : "")} aria-label={`Ticket ของฉัน${tkBadge ? ` หัวหน้าตอบใหม่ ${tkBadge}` : ""}`} title={tkBadge ? `หัวหน้าตอบ Ticket ใหม่ ${tkBadge} รายการ` : "Ticket ของฉัน"} onClick={() => { setTab("tickets"); setTkFocus((n) => n + 1); }}><TicketIcon size={19} />{tkBadge > 0 && <b className="nav-badge">{tkBadge > 99 ? "99+" : tkBadge}</b>}</button>}
              <button className={"top-ico" + (tab === "news" ? " on" : "")} aria-label={`ประกาศ${unread.length ? ` ยังไม่อ่าน ${unread.length}` : ""}`} onClick={() => setTab("news")}><Bell size={19} />{unread.length > 0 && <b className="nav-badge">{unread.length}</b>}</button>
            </div>}
          </header>
          {!forced && toAnswer > 0 && tab !== "req" && (
            <button className="sx-askbar" onClick={() => setTab("req")}><AlertTriangle size={15} /><b>เพื่อนขอสลับวันหยุดกับคุณ {toAnswer} รายการ</b><span>กดเพื่อตกลงหรือปฏิเสธ</span><i>ตอบ →</i></button>
          )}
          <main className="sx-content">{lvMsg && <LevelBanner msg={lvMsg} onClose={closeLv} onOpen={() => { closeLv(); setTab("perf"); }} />}<ErrorBoundary resetKey={view}>
            {forced ? <Account supabase={supabase} forced onDone={loadInfo} /> : <>
              {view === "home" && <TsmHome supabase={supabase} info={info} go={setTab} openDay={setDay} unread={unread.length} />}
              {view === "news" && <NewsList news={news} onRead={readNews} />}
              {view === "leads" && <StaffLeads supabase={supabase} />}
              {view === "qa" && <SalesQuality supabase={supabase} askSup={askSup} />}
              {view === "orders" && <StaffOrderStatus supabase={supabase} onTickets={loadTkBadge} canTicket={sp.ticketOpen !== false} onOpenTicket={(id) => { setTkOpen(id); setTab("tickets"); }} />}
              {view === "tickets" && <StaffTickets supabase={supabase} onTickets={loadTkBadge} canTicket={sp.ticketOpen !== false && !(sp.hideMenus || []).includes("orders")} canClose={sp.ticketClose !== false} focusTk={tkFocus} onFocusDone={() => setTkFocus(0)} openId={tkOpen} onOpenDone={() => setTkOpen(null)} />}
              {view === "perf" && <MyPerformance supabase={supabase} viewing={!!viewAs} go={setTab} />}
              {view === "deep" && <MyDeep supabase={supabase} />}
              {view === "roster" && <MyCalendar supabase={supabase} openDay={setDay} goLeads={() => setTab("leads")} />}
              {view === "team" && <TeamFeed supabase={supabase} viewing={!!viewAs} />}
              {view === "chat" && (viewAs ? <div className="card muted">แชทไม่แสดงในมุมมองพนักงาน เพื่อความเป็นส่วนตัวของพนักงาน</div> : <Chat supabase={supabase} draft={chatDraft} onDraftUsed={() => setChatDraft(null)} />)}
              {view === "req" && <MyRequests supabase={supabase} incoming={incoming} reloadIncoming={loadIncoming} />}
              {view === "kb" && <Knowledge supabase={supabase} info={info} />}
              {view === "stock" && <StockPage supabase={supabase} staff />}
              {view === "promos" && <Promotions supabase={supabase} />}
              {view === "arena" && <Arena supabase={supabase} viewing={!!viewAs} canDuel={sp.duelCreate !== false} />}
              {view === "acc" && <Profile supabase={supabase} info={info} viewing={!!viewAs} />}
            </>}
          </ErrorBoundary></main>
        </div>
        {day && <TsmDayDetail supabase={supabase} day={day} onClose={() => setDay(null)} />}
      </div>
      {!forced && (
        <nav className="sx-bottom">{["home", "leads", "perf", "chat", "roster"].filter(shown).map((key) => {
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
