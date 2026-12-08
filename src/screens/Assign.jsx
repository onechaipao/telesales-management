import { useState, useEffect, useMemo, useCallback } from "react";
import { ChevronLeft, ChevronRight, Copy, Download, Upload, X, UserPlus, Search, AlertTriangle, CalendarRange, Wand2, SlidersHorizontal, ChevronDown, ChevronUp } from "lucide-react";
import { PageHead, CodeChip, FileButton, Seg, ImportPreviewModal, NewItemsModal, SortTable } from "../ui";
import { byKey, addDays, todayIso, fmtDateDow, fmtShort, fmtDate, thb, errText, dowOf, monthStart, monthEnd } from "../lib/helpers";
import { readWorkbook, downloadXlsx } from "../lib/io";
import { ASSIGN_HEADERS, parseAssignRows, sheetAoa, chunk, normName } from "../lib/parsers";
import { scanAssign, remapAssign, applyDecisions, suggest } from "../lib/newItems";
import { fetchAll } from "../lib/db";
import AutoAssign, { GradeChip, usePlanInputs, forecastOf, PeopleTable } from "./AutoAssign";
import AssignSettings from "./AssignSettings";
import { loadSettings, loadStats } from "../lib/assignData";
import { gradeReason } from "../lib/autoAssign";

const MAX_DAYS = 62;
const rangeDates = (from, to) => { const out = []; for (let d = from; d <= to && out.length < MAX_DAYS; d = addDays(d, 1)) out.push(d); return out; };
const weekStart = (iso) => addDays(iso, -((dowOf(iso) + 6) % 7));   // Monday

export default function Assign({ app }) {
  const { employees, pages, shifts, leaves, statuses, teams } = app.m;
  const can = app.perms.managePages;
  const [from, setFrom] = useState(todayIso());
  const [to, setTo] = useState(todayIso());
  const [roster, setRoster] = useState([]);
  const [asg, setAsg] = useState([]);
  const [load, setLoad] = useState({});
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const [view, setView] = useState("all");      // all | empty | partial | emp
  const [focusEmp, setFocusEmp] = useState(null);
  const [sel, setSel] = useState(() => new Set());
  const [bulkEmp, setBulkEmp] = useState("");
  const [onlyWorkDays, setOnlyWorkDays] = useState(true);
  const [preview, setPreview] = useState(null);
  const [ask, setAsk] = useState(null);
  const [showInactive, setShowInactive] = useState(false);
  const [autoOpen, setAutoOpen] = useState(false);
  const [setOpen, setSetOpen] = useState(false);
  const [ctx, setCtx] = useState(null);
  const [sumOpen, setSumOpen] = useState(false);
  const shiftBy = byKey(shifts, "code"), leaveBy = byKey(leaves, "code"), empBy = byKey(employees), teamBy = byKey(teams, "code"), pageBy = byKey(pages);
  const activeStatus = new Set(statuses.filter((s) => s.is_active).map((s) => s.name));
  const dates = useMemo(() => (from && to && from <= to ? rangeDates(from, to) : []), [from, to]);
  const N = dates.length;
  const last = dates[N - 1] || from;
  const single = N === 1;

  const setRange = (a, b) => { setFrom(a); setTo(b < a ? a : b); };
  const shiftRange = (dir) => { const n = Math.max(1, N); setRange(addDays(from, dir * n), addDays(last, dir * n)); };

  const refresh = useCallback(async () => {
    if (!N) return;
    setBusy(true);
    const [r, a, l] = await Promise.all([
      fetchAll(() => app.supabase.from("roster").select("*").gte("work_date", from).lte("work_date", last).order("id")),
      fetchAll(() => app.supabase.from("page_assignments").select("*").gte("work_date", from).lte("work_date", last).order("id")),
      fetchAll(() => app.supabase.rpc("page_load", { p_date: from, p_days: 7 })),
    ]);
    setBusy(false);
    if (r.error || a.error || l.error) { app.fail("โหลดข้อมูลการจัดเพจไม่สำเร็จ", r.error || a.error || l.error); return; }
    setRoster(r.data || []); setAsg(a.data || []); setLoad(byKey(l.data || [], "page_id")); setSel(new Set());
  }, [from, last, N]);
  useEffect(() => { refresh(); }, [refresh]);
  const loadCtx = useCallback(async () => {
    const st = await loadSettings(app); if (st.error) return;
    const c = await loadStats(app, from, st); if (!c.error) setCtx(c);
  }, [from]);
  useEffect(() => { if (from) loadCtx(); }, [loadCtx]);
  const planInputs = usePlanInputs(app, { dates, team: "", ctx: sumOpen ? ctx : null });
  const curForecast = useMemo(() => (sumOpen && planInputs && ctx && !ctx.empty ? forecastOf(ctx, planInputs, asg, dates) : null), [sumOpen, planInputs, ctx, asg]);

  // roster in the range
  const rosterKey = useMemo(() => new Map(roster.map((r) => [`${r.work_date}|${r.employee_id}`, r])), [roster]);
  const noRoster = roster.length === 0;
  const workDays = useCallback((empId) => (noRoster ? dates : dates.filter((d) => rosterKey.get(`${d}|${empId}`)?.shift_code)), [noRoster, dates, rosterKey]);
  const mainShift = (empId) => {
    const c = {}; dates.forEach((d) => { const s = rosterKey.get(`${d}|${empId}`)?.shift_code; if (s) c[s] = (c[s] || 0) + 1; });
    return Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  };
  const working = employees.filter((e) => activeStatus.has(e.status) && workDays(e.id).length > 0)
    .map((e) => ({ ...e, wd: workDays(e.id).length, shift: mainShift(e.id) }))
    .sort((a, b) => (a.shift || "").localeCompare(b.shift || "") || a.emp_code.localeCompare(b.emp_code));
  const offList = employees.map((e) => ({ e, n: dates.filter((d) => rosterKey.get(`${d}|${e.id}`)?.leave_code).length })).filter((x) => x.n > 0);

  // page -> employee -> { ids, days:Set }
  const byPage = useMemo(() => {
    const m = new Map();
    asg.forEach((a) => {
      if (!m.has(a.page_id)) m.set(a.page_id, new Map());
      const pm = m.get(a.page_id);
      if (!pm.has(a.employee_id)) pm.set(a.employee_id, { ids: [], days: new Set() });
      const x = pm.get(a.employee_id); x.ids.push(a.id); x.days.add(a.work_date);
    });
    return m;
  }, [asg]);
  const coverage = useMemo(() => {   // page -> number of days with at least one admin
    const m = new Map(); asg.forEach((a) => { if (!m.has(a.page_id)) m.set(a.page_id, new Set()); m.get(a.page_id).add(a.work_date); });
    return m;
  }, [asg]);
  const empStats = useMemo(() => {
    const perDay = new Map(); asg.forEach((a) => { const k = `${a.work_date}|${a.page_id}`; perDay.set(k, (perDay.get(k) || 0) + 1); });
    const s = {};
    asg.forEach((a) => {
      const n = perDay.get(`${a.work_date}|${a.page_id}`) || 1;
      const x = (s[a.employee_id] ||= { pages: new Set(), leads: 0, sales: 0 });
      x.pages.add(a.page_id); x.leads += (Number(load[a.page_id]?.avg_leads) || 0) / n; x.sales += (Number(load[a.page_id]?.avg_sales) || 0) / n;
    });
    return s;
  }, [asg, load]);
  const totalLeads = Object.values(load).reduce((t, l) => t + (Number(l.avg_leads) || 0), 0);
  const loadWin = (() => { const l = Object.values(load)[0]; return l?.win_from ? { f: l.win_from, t: l.win_to, n: l.win_days } : null; })();
  const assignedLeadsPerDay = N ? Object.values(empStats).reduce((t, x) => t + x.leads, 0) / N : 0;

  const list = useMemo(() => {
    const needle = normName(q);
    return pages.filter((p) => {
      const cov = coverage.get(p.id)?.size || 0;
      if (!p.active && !showInactive && !cov) return false;
      if (needle && !normName(p.name).includes(needle) && !normName(p.jst_name).includes(needle)) return false;
      if (view === "empty" && cov) return false;
      if (view === "partial" && (cov === 0 || cov === N)) return false;
      if (view === "emp" && focusEmp && !byPage.get(p.id)?.has(focusEmp)) return false;
      return true;
    }).sort((a, b) => (Number(load[b.id]?.avg_leads) || 0) - (Number(load[a.id]?.avg_leads) || 0) || a.name.localeCompare(b.name));
  }, [pages, coverage, byPage, q, view, focusEmp, load, showInactive, N]);
  const activePages = pages.filter((p) => p.active);
  const emptyCount = activePages.filter((p) => !(coverage.get(p.id)?.size)).length;
  const partialCount = N > 1 ? activePages.filter((p) => { const c = coverage.get(p.id)?.size || 0; return c > 0 && c < N; }).length : 0;

  const add = async (pageIds, empId) => {
    if (!empBy[empId]) return;
    const days = onlyWorkDays ? workDays(empId) : dates;
    if (!days.length) { app.flash(`${empBy[empId].nickname || empBy[empId].emp_code} ไม่มีวันเข้ากะในช่วงนี้`); return; }
    const rows = [];
    for (const pid of pageIds) {
      const have = byPage.get(pid)?.get(empId)?.days || new Set();
      for (const d of days) if (!have.has(d)) rows.push({ work_date: d, page_id: pid, employee_id: empId, shift_code: rosterKey.get(`${d}|${empId}`)?.shift_code || null });
    }
    if (!rows.length) return;
    setBusy(true);
    for (const part of chunk(rows, 500)) {
      const { error } = await app.supabase.from("page_assignments").insert(part);
      if (error) { app.fail("จัดเพจไม่สำเร็จ", error); break; }
    }
    await refresh();
  };
  const removeIds = async (ids) => {
    setBusy(true);
    for (const part of chunk(ids, 200)) {
      const { error } = await app.supabase.from("page_assignments").delete().in("id", part);
      if (error) { app.fail("นำออกไม่สำเร็จ", error); break; }
    }
    await refresh();
  };
  const copyPrev = async () => {
    const src = addDays(from, -1);
    const existing = asg.length;
    if (!window.confirm(`คัดลอกการจัดเพจของ ${fmtDateDow(src)} ไปใส่ทุกวันในช่วง ${fmtDate(from)} – ${fmtDate(last)} (${N} วัน)?${existing ? `\n\nการจัดเพจเดิมในช่วงนี้ ${existing} รายการจะถูกแทนที่` : ""}${noRoster ? "" : "\nแต่ละวันจะใส่เฉพาะคนที่เข้ากะวันนั้น"}`)) return;
    setBusy(true);
    let total = 0;
    for (const d of dates) {
      const { data, error } = await app.supabase.rpc("copy_assignments", { p_from: src, p_to: d, p_only_working: !noRoster });
      if (error) { app.fail("คัดลอกไม่สำเร็จ", error); break; }
      total += Number(data) || 0;
    }
    app.flash(`คัดลอกแล้ว ${total} รายการ (${N} วัน)`); await refresh();
  };
  const exportXlsx = () => {
    const rows = asg.map((a) => [a.work_date, pageBy[a.page_id]?.name || "", empBy[a.employee_id]?.emp_code || "", empBy[a.employee_id]?.nickname || "", a.shift_code || "", a.note || ""])
      .sort((x, y) => x[0].localeCompare(y[0]) || x[2].localeCompare(y[2]) || x[1].localeCompare(y[1]));
    const byEmp = working.map((e) => [e.emp_code, e.nickname, e.shift || "", e.wd, empStats[e.id]?.pages.size || 0, Math.round((empStats[e.id]?.leads || 0) / Math.max(1, N))]);
    downloadXlsx(`จัดเพจ_${from}_${last}.xlsx`, [
      { name: "จัดเพจ", aoa: [ASSIGN_HEADERS, ...rows], widths: [12, 44, 12, 10, 8, 20] },
      { name: "สรุปรายคน", aoa: [["รหัสพนักงาน", "ชื่อเล่น", "กะหลัก", "วันเข้ากะ", "จำนวนเพจ", "ลีดคาดการณ์/วัน"], ...byEmp], widths: [12, 10, 8, 10, 10, 14] },
    ]);
  };
  const pageIndex = (list) => { const m = new Map(); list.forEach((p) => { m.set(normName(p.name), p); if (p.jst_name) m.set(normName(p.jst_name), p); }); return m; };
  const importXlsx = async (file) => {
    try {
      const aoa = sheetAoa(await readWorkbook(file));
      const pagesByNorm = pageIndex(pages), shiftCodes = shifts.map((s) => s.code);
      const items = scanAssign(aoa, { pagesByNorm, shiftCodes });
      if (!items.length) { showPreview(file, aoa, pagesByNorm, shiftCodes, pageBy); return; }
      setAsk({
        items,
        lists: {
          page: { label: "เพจ", hasCode: false, create: app.perms.managePages ? [["page", "เพิ่มในทะเบียนเพจ"]] : [], options: pages.map((p) => ({ value: p.name })) },
          shift: { label: "กะ", hasCode: true, create: [["shift", "เพิ่มเป็นกะใหม่"]], options: shifts.map((x) => ({ value: x.code, label: x.name })) },
        },
        onConfirm: async (dec) => {
          const r = await applyDecisions(app.supabase, dec);
          if (r.error) return errText(r.error);
          if (r.created.length) await app.reload("pages", "shifts");
          const [pg, sh] = await Promise.all([fetchAll(() => app.supabase.from("pages").select("*").order("id")), app.supabase.from("shift_types").select("code")]);
          if (pg.error) return errText(pg.error);
          setAsk(null);
          showPreview(file, remapAssign(aoa, r.maps), pageIndex(pg.data), (sh.data || []).map((x) => x.code), byKey(pg.data));
          return null;
        },
      });
    } catch (e) { app.fail("อ่านไฟล์ไม่สำเร็จ", e); }
  };
  const showPreview = async (file, aoa, pagesByNorm, shiftCodes, pageBy) => {
    try {
      const { rows, errors } = parseAssignRows(aoa, { pagesByNorm, employeesByCode: new Map(employees.map((e) => [e.emp_code, e])), shiftCodes });
      const fileDates = [...new Set(rows.map((r) => r.work_date))].sort();
      const uniq = new Map(rows.map((r) => [`${r.work_date}|${r.page_id}|${r.employee_id}`, r]));
      const noPage = errors.filter((e) => e.includes("ไม่พบเพจ")).length, noEmp = errors.filter((e) => e.includes("ไม่พบรหัสพนักงาน")).length;
      // replace only the teams that are in the file: a Sale Chat file must not wipe the admins' plan for the same days
      const fileTeams = new Set(rows.map((r) => empBy[r.employee_id]?.team || ""));
      const teamEmpIds = employees.filter((e) => fileTeams.has(e.team || "")).map((e) => e.id);
      let existing = 0;
      for (const part of chunk(teamEmpIds, 200)) {
        if (!fileDates.length) break;
        const { count } = await app.supabase.from("page_assignments").select("id", { count: "exact" }).in("work_date", fileDates).in("employee_id", part).limit(1);
        existing += count || 0;
      }
      setPreview({
        title: "ตรวจสอบก่อนนำเข้าการจัดเพจ", file: file.name,
        stats: [
          { label: "รายการที่จะบันทึก", value: thb(uniq.size), tone: "good" },
          { label: "ช่วงวันที่ในไฟล์", value: fileDates.length ? (fileDates.length === 1 ? fmtDateDow(fileDates[0]) : `${fmtShort(fileDates[0])} – ${fmtDate(fileDates.at(-1))} (${fileDates.length} วัน)`) : "-" },
          { label: "แอดมิน / เพจ", value: `${new Set(rows.map((r) => r.employee_id)).size} คน / ${new Set(rows.map((r) => r.page_id)).size} เพจ` },
          { label: `ของเดิมที่จะถูกแทนที่ (เฉพาะ${[...fileTeams].map((t) => (t ? `ทีม ${t}` : "ไม่มีทีม")).join(", ")})`, value: thb(existing || 0), tone: existing ? "warn" : "" },
          ...(errors.length ? [{ label: "แถวที่ข้าม", value: thb(errors.length), tone: "bad" }] : []),
        ],
        hint: noPage ? `มี ${noPage} แถวที่ชื่อเพจไม่อยู่ในทะเบียนเพจ (ตอนนี้มี ${pages.length} เพจ) — นำเข้าทะเบียนเพจ หรือนำเข้าไฟล์ BC + รายงานเพจแล้วกด "สร้างเพจที่ยังไม่มี" ก่อน` + (noEmp ? ` · และมี ${noEmp} แถวที่รหัสพนักงานไม่มีในระบบ` : "")
          : noEmp ? `มี ${noEmp} แถวที่รหัสพนักงานไม่มีในระบบ — เพิ่มพนักงานหรือนำเข้าไฟล์พนักงานก่อน` : "",
        columns: [{ key: "d", label: "วันที่" }, { key: "p", label: "เพจ" }, { key: "e", label: "แอดมิน" }, { key: "s", label: "กะ" }],
        rows: [...uniq.values()].map((r) => ({ d: fmtDateDow(r.work_date), p: pageBy[r.page_id]?.name, e: `${empBy[r.employee_id]?.nickname || ""} (${empBy[r.employee_id]?.emp_code})`, s: r.shift_code || "" })),
        errors,
        okLabel: `ยืนยันนำเข้า ${thb(uniq.size)} รายการ`,
        onConfirm: async () => {
          for (const part of chunk(teamEmpIds, 200)) {
            const { error: de } = await app.supabase.from("page_assignments").delete().in("work_date", fileDates).in("employee_id", part);
            if (de) return errText(de);
          }
          for (const part of chunk([...uniq.values()], 500)) {
            const { error } = await app.supabase.from("page_assignments").insert(part);
            if (error) { await refresh(); return errText(error); }
          }
          app.flash(`นำเข้าการจัดเพจ ${uniq.size} รายการแล้ว`);
          if (fileDates.length && (fileDates[0] !== from || fileDates.at(-1) !== last)) setRange(fileDates[0], fileDates.at(-1)); else await refresh();
          return null;
        },
      });
    } catch (e) { app.fail("อ่านไฟล์ไม่สำเร็จ", e); }
  };

  const toggleSel = (id) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const allSel = list.length > 0 && list.every((p) => sel.has(p.id));
  const today = todayIso();
  const quick = [
    { label: "วันนี้", f: today, t: today },
    { label: "พรุ่งนี้", f: addDays(today, 1), t: addDays(today, 1) },
    { label: "สัปดาห์นี้", f: weekStart(today), t: addDays(weekStart(today), 6) },
    { label: "สัปดาห์หน้า", f: addDays(weekStart(today), 7), t: addDays(weekStart(today), 13) },
    { label: "เดือนนี้", f: monthStart(today), t: monthEnd(today) },
  ];
  const rangeLabel = single ? fmtDateDow(from) : `${fmtShort(from)} – ${fmtDate(last)} · ${N} วัน`;

  return (
    <section>
      <PageHead title="จัดเพจ" sub="เลือกช่วงวันที่ แล้วแบ่งเพจให้แอดมิน — มอบหมายครั้งเดียวมีผลทุกวันในช่วง (เฉพาะวันที่คนนั้นเข้ากะ)">
        <button className="btn-secondary" onClick={() => setSetOpen(true)}><SlidersHorizontal size={15} /> ตั้งค่าการจัด</button>
        {can && <button className="btn-primary" onClick={() => setAutoOpen(true)} disabled={!N}><Wand2 size={15} /> จัดอัตโนมัติ</button>}
        <button className="btn-secondary" onClick={exportXlsx}><Download size={15} /> ส่งออก Excel</button>
        {can && <><FileButton label="นำเข้า Excel" icon={Upload} accept=".xlsx,.xls" onFile={importXlsx} />
          <button className="btn-primary" onClick={copyPrev} disabled={!N}><Copy size={15} /> คัดลอกจาก {fmtShort(addDays(from, -1))}</button></>}
      </PageHead>

      <div className="card range-card">
        <div className="range-row">
          <div className="daterange">
            <button className="icon-btn" aria-label="ช่วงก่อนหน้า" onClick={() => shiftRange(-1)}><ChevronLeft size={16} /></button>
            <CalendarRange size={15} color="#667085" />
            <input type="date" aria-label="ตั้งแต่วันที่" value={from} onChange={(e) => e.target.value && setRange(e.target.value, to < e.target.value ? e.target.value : to)} />
            <span className="sep">→</span>
            <input type="date" aria-label="ถึงวันที่" value={to} min={from} onChange={(e) => e.target.value && setRange(from, e.target.value)} />
            <button className="icon-btn" aria-label="ช่วงถัดไป" onClick={() => shiftRange(1)}><ChevronRight size={16} /></button>
          </div>
          <div className="quick-range">{quick.map((x) => <button key={x.label} type="button" onClick={() => setRange(x.f, x.t)}>{x.label}</button>)}</div>
        </div>
        <div className="range-summary">
          <strong>{rangeLabel}</strong>
          <span>จัดแล้ว {thb(asg.length)} รายการ</span>
          <span>ไม่มีคนดูแลเลย <b style={{ color: emptyCount ? "var(--coral)" : "var(--jade)" }}>{emptyCount}</b> เพจ</span>
          {N > 1 && <span>มีคนดูแลบางวัน <b style={{ color: partialCount ? "var(--amber)" : "var(--jade)" }}>{partialCount}</b> เพจ</span>}
          <span>ลีดคาดการณ์ที่มีคนดูแล ~{thb(assignedLeadsPerDay)} / {thb(totalLeads)} ต่อวัน</span>
          {loadWin ? <span className="muted" title="ลีดเฉลี่ยคิดจาก 7 วันล่าสุดที่มีข้อมูลรายงานเพจก่อนวันเริ่มของช่วงที่เลือก (ถ้ายังไม่มีข้อมูลก่อนหน้า ใช้ 7 วันล่าสุดที่มีในระบบ)">ลีดเฉลี่ยจากข้อมูล {fmtShort(loadWin.f)}–{fmtShort(loadWin.t)} ({loadWin.n} วัน)</span>
            : <span className="muted">ยังไม่มีข้อมูลรายงานเพจ — นำเข้าไฟล์รายงานเพจเพื่อดูลีดเฉลี่ย</span>}
        </div>
        {to > last && <div className="banner-warn" style={{ marginTop: 10 }}>จัดได้ครั้งละไม่เกิน {MAX_DAYS} วัน — แสดงถึง {fmtDate(last)}</div>}
      </div>
      {N > 0 && ctx && !ctx.empty && (
        <div className="card aa-summary">
          <button type="button" className="aa-summary-head" onClick={() => setSumOpen(!sumOpen)} aria-label="summary toggle">
            <b>สรุปและคาดการณ์ของแผนปัจจุบัน</b>
            {curForecast ? <span className="muted small">ยอดคาดการณ์ ฿{thb(curForecast.salesPerDay)}/วัน (ช่วง ฿{thb(curForecast.lo / curForecast.days)}–{thb(curForecast.hi / curForecast.days)}) · ออเดอร์ ~{thb(curForecast.ordersPerDay)}/วัน · เกินเพดาน {curForecast.overDays} คน-วัน · ภาระ CV {(curForecast.fairness.cv * 100).toFixed(0)}% · ความเชื่อมั่น{curForecast.confidence}</span>
              : <span className="muted small">{sumOpen ? "กำลังคำนวณ…" : "กดเพื่อดูภาระรายคนและยอดคาดการณ์ (คำนวณใหม่ทุกครั้งที่ย้ายเพจ)"}</span>}
            {sumOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>
          {sumOpen && curForecast && <div style={{ marginTop: 10 }}><PeopleTable f={curForecast} ctx={ctx} app={app} capacity={ctx.capacity} /></div>}
        </div>
      )}
      {noRoster && N > 0 && <div className="banner-warn"><AlertTriangle size={14} style={{ verticalAlign: -2 }} /> ยังไม่มีตารางกะในช่วงนี้ — แสดงพนักงานปัจจุบันทุกคน และมอบหมายให้ทุกวันในช่วง (จัดกะที่เมนู "ตารางกะ / วันหยุด")</div>}

      <div className="assign-layout" style={{ opacity: busy ? 0.65 : 1 }}>
        <div className="card assign-side">
          <h4>แอดมินที่เข้างาน ({working.length})</h4>
          <div className="emp-load-list">
            {working.map((e) => {
              const st = empStats[e.id];
              const leads = (st?.leads || 0) / Math.max(1, N);
              const avg = working.length ? assignedLeadsPerDay / working.length : 0;
              const ratio = avg ? leads / avg : 0;
              return (
                <button key={e.id} type="button" className={"emp-load" + (view === "emp" && focusEmp === e.id ? " active" : "")}
                  onClick={() => { const off = view === "emp" && focusEmp === e.id; setView(off ? "all" : "emp"); setFocusEmp(off ? null : e.id); }}>
                  <div className="emp-load-top">
                    <span><strong>{e.nickname || e.first_name}</strong> <span className="muted small mono">{e.emp_code}</span></span>
                    {e.shift && <CodeChip code={e.shift} color={shiftBy[e.shift]?.color} small />}
                  </div>
                  <div className="emp-load-bar"><span style={{ width: `${Math.min(100, ratio * 50)}%`, background: ratio > 1.3 ? "var(--coral)" : ratio < 0.7 && st ? "var(--amber)" : "var(--jade)" }} /></div>
                  <div className="muted small">{st?.pages.size || 0} เพจ · ลีด ~{thb(leads)}/วัน{N > 1 ? ` · เข้ากะ ${e.wd}/${N} วัน` : ""}</div>
                </button>
              );
            })}
            {!working.length && <p className="muted small">ไม่มีใครเข้ากะในช่วงนี้</p>}
          </div>
          {offList.length > 0 && (
            <>
              <h4 style={{ marginTop: 14 }}>หยุด / ลาในช่วงนี้</h4>
              <div className="chip-row">{offList.map(({ e, n }) => <span key={e.id} className="chip">{e.nickname || e.emp_code}{single ? <CodeChip code={rosterKey.get(`${from}|${e.id}`)?.leave_code} color={leaveBy[rosterKey.get(`${from}|${e.id}`)?.leave_code]?.color} small /> : <span className="muted small">{n} วัน</span>}</span>)}</div>
            </>
          )}
          <p className="muted small" style={{ marginTop: 12 }}>แถบสี: ลีดคาดการณ์ต่อวันเทียบค่าเฉลี่ยของทีม (แดง = หนักกว่ามาก, ส้ม = เบากว่ามาก) · เพจที่มีหลายคนดูแล ลีดถูกแบ่งเท่า ๆ กัน</p>
        </div>

        <div className="card no-pad assign-main">
          <div className="assign-tools">
            <div className="search-box"><Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาเพจ" /></div>
            <Seg value={view} onChange={(v) => { setView(v); if (v !== "emp") setFocusEmp(null); }} options={[
              { value: "all", label: "ทุกเพจ" }, { value: "empty", label: `ยังไม่มีคนดูแล (${emptyCount})` },
              ...(N > 1 ? [{ value: "partial", label: `บางวัน (${partialCount})` }] : []),
              ...(focusEmp ? [{ value: "emp", label: `ของ ${empBy[focusEmp]?.nickname || ""}` }] : []),
            ]} />
            <label className="inline-check small"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> แสดงเพจที่ปิดใช้งาน</label>
            {can && N > 1 && !noRoster && <label className="inline-check small" title="ถ้าไม่ติ๊ก จะมอบหมายทุกวันในช่วง แม้วันที่คนนั้นหยุด"><input type="checkbox" checked={onlyWorkDays} onChange={(e) => setOnlyWorkDays(e.target.checked)} /> มอบหมายเฉพาะวันที่เข้ากะ</label>}
          </div>
          {can && sel.size > 0 && (
            <div className="bulk-bar">
              <span className="bulk-count">เลือก {sel.size} เพจ</span>
              <select value={bulkEmp} onChange={(e) => setBulkEmp(e.target.value)} aria-label="แอดมินที่จะมอบหมาย">
                <option value="">— เลือกแอดมิน —</option>
                {working.map((e) => <option key={e.id} value={e.id}>{e.nickname || e.emp_code}{e.shift ? ` (${e.shift})` : ""}</option>)}
              </select>
              <button className="btn-primary" disabled={!bulkEmp} onClick={() => add([...sel], bulkEmp)}><UserPlus size={15} /> มอบหมาย{N > 1 ? ` ${N} วัน` : ""}</button>
              <button className="btn-secondary" onClick={() => {
                const ids = [];
                sel.forEach((pid) => byPage.get(pid)?.forEach((x, eid) => { if (!bulkEmp || eid === bulkEmp) ids.push(...x.ids); }));
                if (ids.length && window.confirm(`นำผู้ดูแล${bulkEmp ? ` ${empBy[bulkEmp]?.nickname}` : "ทั้งหมด"}ออกจาก ${sel.size} เพจที่เลือก ทุกวันในช่วงนี้?`)) removeIds(ids);
              }}>นำผู้ดูแลออก</button>
              <button className="btn-ghost" onClick={() => setSel(new Set())}>ยกเลิกการเลือก</button>
            </div>
          )}
          <div className="preview-scroll assign-scroll">
            <SortTable className="tbl">
              <thead>
                <tr>
                  {can && <th className="check-col"><input type="checkbox" aria-label="เลือกทั้งหมด" checked={allSel} onChange={() => setSel(allSel ? new Set() : new Set(list.map((p) => p.id)))} /></th>}
                  <th>เพจ</th><th title="เกรดเพจ (ตั้งเกณฑ์ที่ ตั้งค่าการจัด)">เกรด</th><th className="num" title="ค่าเฉลี่ยต่อวันจาก 7 วันล่าสุดที่มีข้อมูลรายงานเพจ (ดูช่วงข้อมูลด้านบน)">ลีดเฉลี่ย/วัน</th><th className="num">ยอดเฉลี่ย/วัน</th>{N > 1 && <th className="num">วันที่มีคนดูแล</th>}<th>ผู้ดูแล</th>
                </tr>
              </thead>
              <tbody>
                {list.map((p) => {
                  const pm = byPage.get(p.id);
                  const cov = coverage.get(p.id)?.size || 0;
                  const l = load[p.id];
                  return (
                    <tr key={p.id} className={(cov === 0 ? "row-empty" : cov < N ? "row-partial" : "") + (sel.has(p.id) ? " selected" : "")}>
                      {can && <td className="check-col"><input type="checkbox" aria-label={`เลือก ${p.name}`} checked={sel.has(p.id)} onChange={() => toggleSel(p.id)} /></td>}
                      <td><div>{p.name}</div>{(p.teams || (p.team ? [p.team] : [])).map((t) => <CodeChip key={t} code={t} color={teamBy[t]?.color} small />)}{!p.active && <span className="pill">ปิดใช้งาน</span>}</td>
                      <td>{ctx?.grades ? <GradeChip g={ctx.grades.get(p.id)?.grade} title={gradeReason(ctx.grades.get(p.id), ctx.settings.grading)} /> : ""}</td>
                      <td className="num"><strong>{l ? thb(l.avg_leads, 1) : "–"}</strong></td>
                      <td className="num">{l ? thb(l.avg_sales) : "–"}</td>
                      {N > 1 && <td className="num">{cov}/{N}</td>}
                      <td>
                        <div className="assignee-row">
                          {pm && [...pm.entries()].map(([eid, x]) => {
                            const e = empBy[eid];
                            const offShift = !noRoster && [...x.days].some((d) => !rosterKey.get(`${d}|${eid}`)?.shift_code);
                            return (
                              <span key={eid} className={"assignee" + (offShift ? " warn" : "")} title={offShift ? "มีบางวันที่คนนี้ไม่ได้เข้ากะ" : ""}>
                                {e?.nickname || e?.emp_code || "?"}
                                {N > 1 && x.days.size < N && <span className="days">{x.days.size}/{N}</span>}
                                {single && x.ids.length === 1 && asg.find((a) => a.id === x.ids[0])?.shift_code && <CodeChip code={asg.find((a) => a.id === x.ids[0]).shift_code} color={shiftBy[asg.find((a) => a.id === x.ids[0]).shift_code]?.color} small />}
                                {can && <button type="button" aria-label={`นำ ${e?.nickname || ""} ออก`} onClick={() => removeIds(x.ids)}><X size={11} /></button>}
                              </span>
                            );
                          })}
                          {can && (
                            <select className="assignee-add" aria-label={`เพิ่มผู้ดูแล ${p.name}`} value="" onChange={(ev) => ev.target.value && add([p.id], ev.target.value)}>
                              <option value="">+ เพิ่ม</option>
                              {working.filter((e) => !pm?.get(e.id) || pm.get(e.id).days.size < (onlyWorkDays ? e.wd : N)).map((e) => <option key={e.id} value={e.id}>{e.nickname || e.emp_code}{e.shift ? ` (${e.shift})` : ""}</option>)}
                            </select>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </SortTable>
            {!list.length && <p className="muted small" style={{ padding: 16 }}>{pages.length ? "ไม่พบเพจตามตัวกรอง" : "ยังไม่มีเพจในทะเบียน — นำเข้าทะเบียนเพจ หรือนำเข้ารายงานเพจ / ไฟล์ BC แล้วกด \"สร้างเพจที่ยังไม่มี\""}</p>}
          </div>
        </div>
      </div>
      {preview && <ImportPreviewModal p={preview} onClose={() => setPreview(null)} />}
      {autoOpen && <AutoAssign app={app} dates={dates} current={asg} onClose={() => setAutoOpen(false)} onSaved={async () => { setAutoOpen(false); await refresh(); }} />}
      {setOpen && <AssignSettings app={app} from={from} onClose={() => { setSetOpen(false); loadCtx(); }} />}
      {ask && <NewItemsModal {...ask} suggestFn={suggest} onClose={() => setAsk(null)} />}
    </section>
  );
}
