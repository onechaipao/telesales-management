// TSM: ดึงข้อมูลจากชีต Runrat ตรวจก่อนนำเข้า และรายการรอตรวจ
import { useState, useEffect, useCallback, useMemo } from "react";
import * as XLSX from "xlsx";
import { RefreshCw, Upload, AlertTriangle, CheckCircle2, ExternalLink, Info, XCircle, Save, Download, Trash2, Undo2, ChevronDown, ChevronRight } from "lucide-react";
import { FileButton, Seg } from "../ui";
import { thb, money, fmtDate, todayIso } from "../lib/helpers";
import { fetchAll } from "../lib/db";
import { chunk } from "../lib/parsers";
import { useSetting, saveSetting } from "../lib/settings";
import { parseRunrat, validateRunrat, parseSheetLink, csvUrl, cellUrl, issueSheetRows } from "../lib/runrat";

const CHUNK = 500;
const keyOf = (d, c) => `${d}|${c}`;
const sigOf = (r) => [r.sales, r.orders, r.answered, r.talk_raw, r.avg_raw, r.leads_called, r.contactable, r.status_code].join("/");
const monthStart = (iso) => iso.slice(0, 8) + "01";
const monthEnd = (iso) => { const [y, m] = iso.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const prevMonth = (iso) => { const [y, m] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10); };
const aoaOfCsv = (text) => { const wb = XLSX.read(text, { type: "string", raw: true }); return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: "" }); };
const CHOICES = [["flag", "ติดธงไว้ ตรวจทีหลัง"], ["ok", "นำเข้า (ถูกต้องแล้ว)"], ["skip", "ยังไม่นำเข้า"]];

async function fetchCsv(link) {
  const p = parseSheetLink(link);
  if (!p) throw new Error("ลิงก์ไม่ใช่ลิงก์ Google Sheet");
  let res;
  try { res = await fetch(csvUrl(p)); } catch { throw new Error("ดึงชีตไม่ได้ — ตรวจว่าชีตแชร์แบบ \"ทุกคนที่มีลิงก์\" หรือดาวน์โหลดเป็น CSV แล้วแนบไฟล์แทน"); }
  if (!res.ok) throw new Error(`ดึงชีตไม่ได้ (รหัส ${res.status}) — ตรวจการแชร์ของชีต`);
  const text = await res.text();
  if (/^\s*<!DOCTYPE html/i.test(text)) throw new Error("ชีตยังไม่ได้แชร์แบบ \"ทุกคนที่มีลิงก์\" (ได้หน้าล็อกอินแทนข้อมูล)");
  return aoaOfCsv(text);
}

export function RunratImport({ app, onImported }) {
  const can = app.perms.manageSales;
  const [links, setLinks] = useState({ runrat: "" });
  const [range, setRange] = useState("this");
  const [custom, setCustom] = useState({ from: monthStart(todayIso()), to: todayIso() });
  const [syncRoster, setSyncRoster] = useState(true);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [pv, setPv] = useState(null);          // preview
  const [choice, setChoice] = useState({});    // key -> flag | ok | skip
  const [dupPick, setDupPick] = useState({});  // กลุ่มแถวซ้ำ -> เลขแถวที่เลือกนำเข้า (ไม่เลือก = ระงับทั้งกลุ่ม)
  const [done, setDone] = useState("");
  const [dropMissing, setDropMissing] = useState(false);
  const [histKey, setHistKey] = useState(0);
  const [rc, setRc] = useSetting(app.supabase, "roster_check");   // เทียบกับตารางวันทำงานที่จัดไว้ (ผู้ดูแลเปิด/ปิดได้)

  useEffect(() => {
    app.supabase.from("tsm_sources").select("*").then(({ data }) => {
      const m = Object.fromEntries((data || []).map((x) => [x.key, x.url]));
      setLinks({ runrat: m.runrat || "" });
    });
  }, []);

  const span = () => {
    const t = todayIso();
    if (range === "this") return { from: monthStart(t), to: monthEnd(t) };
    if (range === "prev") { const p = prevMonth(t); return { from: p, to: monthEnd(p) }; }
    if (range === "all") return { from: "2000-01-01", to: "2999-12-31" };
    return custom;
  };

  const analyse = async (aoa) => {
    const { from, to } = span(), today = todayIso();
    const parsed = parseRunrat(aoa);
    if (parsed.fatal) throw new Error(parsed.fatal);
    validateRunrat(parsed.rows, { today });
    const rows = parsed.rows.filter((r) => !r.work_date || (r.work_date >= from && r.work_date <= to));
    const dates = rows.map((r) => r.work_date).filter(Boolean).sort();
    const lo = dates[0], hi = dates.at(-1);
    const [{ data: old }, { data: flags }, { data: plan }] = await Promise.all([
      fetchAll(() => app.supabase.from("tls_daily").select("work_date,emp_code,raw_name,sales,orders,answered,talk_hours,status_code").gte("work_date", from).lte("work_date", to).order("id")),
      lo ? fetchAll(() => app.supabase.from("tls_flags").select("*").gte("work_date", lo).lte("work_date", hi).order("id")) : Promise.resolve({ data: [] }),
      lo ? fetchAll(() => app.supabase.from("roster").select("id,work_date,employee_id,shift_code,leave_code,half_leave_code").gte("work_date", lo).lte("work_date", hi).order("id")) : Promise.resolve({ data: [] }),
    ]);
    const oldBy = new Map((old || []).map((x) => [keyOf(x.work_date, x.emp_code), x]));
    const okFlag = new Map((flags || []).filter((f) => f.status === "ok").map((f) => [keyOf(f.work_date, f.emp_code) + "|" + f.kind, f.row_sig]));
    const empBy = new Map(app.m.employees.map((e) => [e.emp_code, e]));
    const leaveCodes = new Set(app.m.leaves.map((l) => l.code));
    // เทียบกับตารางวันทำงานที่จัดไว้ล่วงหน้า (วันที่ผ่านมาแล้ว) · ไม่ตรง = รายการรอตรวจ (ระบบยังปรับตารางตามข้อมูลจริงเหมือนเดิม)
    const chk = { off_worked: true, work_absent: true, leave_worked: true, leave_diff: true, ...(rc || {}) };
    const planBy = new Map((plan || []).map((x) => [x.work_date + "|" + x.employee_id, x]));
    const lvBy = new Map(app.m.leaves.map((l) => [l.code, l]));
    const lvName = (c) => lvBy.get(c)?.name || c;
    for (const r of rows) {
      const emp = empBy.get(r.emp_code), p = emp && r.work_date && r.work_date < today ? planBy.get(r.work_date + "|" + emp.id) : null;
      if (!p) continue;
      const worked = r.sales != null || !!r.answered, rlv = r.status_code && leaveCodes.has(r.status_code) ? r.status_code : null;
      const off = p.leave_code && lvBy.get(p.leave_code)?.is_day_off, plannedLeave = p.leave_code && !off;
      const add = (kind, msg) => r.issues.push({ level: "warn", kind, msg });
      if (chk.off_worked && off && worked && !rlv) add("roster_off_worked", `ตารางเป็น${lvName(p.leave_code)} แต่มีการทำงาน — ระบบเปลี่ยนเป็นทำงานในวันหยุด (WO) ให้แล้ว ตรวจว่าถูกต้อง`);
      if (chk.work_absent && p.shift_code && !worked && !rlv) add("roster_absent", `ตารางเป็นวันทำงาน (${p.shift_code}) แต่ Runrat ไม่มีการทำงานและไม่มีรหัสลา`);
      if (chk.leave_worked && plannedLeave && worked && !rlv) add("roster_leave_worked", `ตารางเป็น${lvName(p.leave_code)} แต่มีการทำงาน`);
      if (chk.leave_diff && rlv && rlv !== p.leave_code) add("roster_leave_diff", `ตารางเป็น${p.leave_code ? lvName(p.leave_code) : `วันทำงาน (${p.shift_code})`} แต่ Runrat เป็น${lvName(rlv)}`);
    }
    const errors = [], warns = [], infos = [], changes = [], newEmp = new Map(), unknownCodes = new Map(), dupMap = new Map();
    let accepted = 0;
    // แถวซ้ำ: นับเฉพาะแถวที่ไม่ผิดพลาด · กลุ่มที่เหลือแถวเดียว (อีกแถวผิดพลาด) ไม่ถือว่าซ้ำ นำเข้าตามปกติ
    rows.filter((r) => r.dupKey && !r.issues.some((x) => x.level === "error")).forEach((r) => dupMap.set(r.dupKey, [...(dupMap.get(r.dupKey) || []), r]));
    dupMap.forEach((g, k) => { if (g.length < 2) { g.forEach((r) => { delete r.dupKey; r.issues = r.issues.filter((x) => x.level !== "dup"); }); dupMap.delete(k); } });
    rows.filter((r) => r.dupKey && r.issues.some((x) => x.level === "error")).forEach((r) => { delete r.dupKey; });
    for (const r of rows) {
      r.key = r.emp_code && r.work_date ? keyOf(r.work_date, r.emp_code) : "line" + r.line;
      r.sig = sigOf(r);
      const e = r.issues.filter((x) => x.level === "error");
      if (e.length) { errors.push(r); continue; }
      if (r.dupKey) continue;
      r.open = r.issues.filter((x) => x.level === "warn" && okFlag.get(r.key + "|" + x.kind) !== r.sig);
      if (r.issues.some((x) => x.level === "warn") && !r.open.length) accepted++;
      if (r.open.length) warns.push(r);
      r.issues.filter((x) => x.level === "info").forEach((x) => infos.push({ r, msg: x.msg }));
      if (!empBy.has(r.emp_code) && !newEmp.has(r.emp_code)) newEmp.set(r.emp_code, { emp_code: r.emp_code, nickname: r.nickname, team: r.team });
      if (r.status_code && !leaveCodes.has(r.status_code)) unknownCodes.set(r.status_code, (unknownCodes.get(r.status_code) || 0) + 1);
      const o = oldBy.get(r.key);
      if (o) {
        const diff = [["ยอดขาย", o.sales, r.sales], ["ออเดอร์", o.orders, r.orders], ["สายรับ", o.answered, r.answered], ["รหัส", o.status_code, r.status_code]]
          .filter(([, a, b]) => (a == null ? null : +a || a) !== (b == null ? null : +b || b));
        if (diff.length) changes.push({ r, diff });
      }
    }
    // พนักงานที่ไม่มีแถวเลยในวันที่คนอื่นมีข้อมูล (แยก "ข้อมูลหาย" ออกจากวันหยุด)
    const has = new Set(rows.map((r) => r.key)), byDate = [...new Set(dates)];
    const missing = [];
    app.m.employees.filter((e) => app.m.statuses.find((s) => s.name === e.status)?.is_active && rows.some((r) => r.emp_code === e.emp_code))
      .forEach((e) => { const miss = byDate.filter((d) => !has.has(keyOf(d, e.emp_code))); if (miss.length) missing.push({ e, miss }); });
    // แถวที่ TSM มีแต่ชีตไม่มีแล้ว (ในช่วงที่ดึง) · วันที่หายไปทั้งวัน = เตือนแดง
    const sheetKeys = new Set(rows.filter((r) => r.work_date && r.emp_code).map((r) => keyOf(r.work_date, r.emp_code)));
    const sheetDates = new Set(dates);
    const gone = (old || []).filter((o) => !sheetKeys.has(keyOf(o.work_date, o.emp_code)));
    const goneDays = [...new Set(gone.map((o) => o.work_date))].sort().map((d) => ({ d, whole: !sheetDates.has(d), rows: gone.filter((o) => o.work_date === d) }));
    // ค่าเริ่มต้น = ทำให้ TSM ตรงกับชีต (แก้แถวเดิม + ลบแถวที่ชีตไม่มีแล้ว · เก็บค่าเดิมไว้ ย้อนกลับได้)
    // ยกเว้นมีวันที่หายไปทั้งวัน (มักเป็นการลบในชีตโดยไม่ตั้งใจ) ให้ผู้นำเข้าเลือกเอง
    setDropMissing(!goneDays.some((g) => g.whole));
    setChoice(Object.fromEntries(warns.map((r) => [r.key, "flag"])));
    setDupPick({});
    const dups = [...dupMap].map(([k, g]) => ({ k, rows: g }));
    setPv({ span: { from, to }, gone, goneDays, col: parsed.col, rows, errors, warns, infos, changes, newEmp: [...newEmp.values()], unknownCodes: [...unknownCodes], missing, accepted, lo, hi, dups, total: rows.length - errors.length - dups.reduce((n, d) => n + d.rows.length, 0) });
  };

  const pull = async () => {
    setErr(""); setDone(""); setPv(null); setBusy("กำลังดึงชีต Runrat…");
    try {
      // แท็บ Runrat = แท็บในลิงก์ (หรือแท็บแรกของไฟล์)
      let aoa = await fetchCsv(links.runrat);
      // ถ้าลิงก์เปิดค้างไว้ที่แท็บอื่น (เช่น Daily) ให้ใช้แท็บแรกของไฟล์ (Runrat)
      if (parseRunrat(aoa).fatal && parseSheetLink(links.runrat)?.gid) aoa = await fetchCsv(links.runrat.replace(/[#&?]gid=\d+/, ""));
      setBusy("กำลังตรวจข้อมูล…");
      await analyse(aoa);
    } catch (e) { setErr(e.message); }
    setBusy("");
  };
  const pickFile = async (file) => {
    setErr(""); setDone(""); setPv(null); setBusy("กำลังอ่านไฟล์…");
    try {
      const buf = await file.arrayBuffer();
      const wb = /\.csv$/i.test(file.name) ? XLSX.read(new TextDecoder().decode(buf), { type: "string", raw: true }) : XLSX.read(buf, { type: "array", cellDates: true });
      const name = wb.SheetNames.find((n) => /runrat/i.test(n)) || wb.SheetNames[0];
      const toAoa = (n) => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: "" });
      await analyse(toAoa(name));
    } catch (e) { setErr(`อ่านไฟล์ไม่สำเร็จ: ${e.message}`); }
    setBusy("");
  };

  const confirm = async () => {
    const sb = app.supabase, who = app.profile?.email || "";
    setBusy("กำลังบันทึก…"); setErr("");
    let pending = null;
    try {
      // 1) พนักงานใหม่
      if (pv.newEmp.length && app.perms.manageEmployees) {
        const { error } = await sb.from("employees").upsert(pv.newEmp.map((x) => ({ emp_code: x.emp_code, nickname: x.nickname, first_name: x.nickname, team: app.m.teams.some((t) => t.code === x.team) ? x.team : null, default_shift: "D" })), { onConflict: "emp_code", ignoreDuplicates: true });
        if (error) throw error;
        await app.reload("employees");
      }
      const { data: emps } = await fetchAll(() => sb.from("employees").select("id,emp_code").order("emp_code"));
      const idOf = new Map((emps || []).map((e) => [e.emp_code, e.id]));
      const picked = new Set(pv.dups.map((d) => d.rows.find((r) => r.line === dupPick[d.k])).filter(Boolean));
      const keep = pv.rows.filter((r) => !pv.errors.includes(r) && (!r.dupKey || picked.has(r)) && choice[r.key] !== "skip");
      const { data: batch, error: be } = await sb.from("import_batches").insert({ kind: "runrat", file_name: "Runrat", date_from: pv.lo, date_to: pv.hi, row_count: keep.length, created_by_email: who }).select().single();
      if (be) throw be;
      pending = batch.id;
      // 2) ส่งขึ้นพักไว้ แล้วยืนยันครั้งเดียว (ทั้งหมดสำเร็จหรือไม่มีอะไรเปลี่ยนเลย · ย้อนกลับได้)
      const staged = new Set(), out = [];
      const put = (r, action) => { const k = keyOf(r.work_date, r.emp_code); if (staged.has(k)) return; staged.add(k);
        out.push({ batch_id: batch.id, action, work_date: r.work_date, emp_code: r.emp_code, raw_name: r.raw_name, employee_id: idOf.get(r.emp_code) || null, team: r.team,
          sales: r.sales, orders: r.orders, answered: r.answered, leads_assigned: r.leads_assigned, leads_called: r.leads_called, contactable: r.contactable,
          talk_hours: r.talk_hours, avg_talk_sec: r.avg_talk_sec, status_code: r.status_code || null }); };
      keep.forEach((r) => put(r, "upsert"));
      // แถวที่ไม่นำเข้า (ผิดพลาด / เลือกข้าม) ยังอยู่ในชีต จึงต้องไม่ถูกนับว่าหายไป
      pv.rows.filter((r) => r.work_date && r.emp_code && !staged.has(keyOf(r.work_date, r.emp_code))).forEach((r) => put(r, "keep"));
      for (const [i, part] of chunk(out, CHUNK).entries()) {
        setBusy(`กำลังส่งข้อมูล ${Math.min((i + 1) * CHUNK, out.length)}/${out.length}…`);
        const { error } = await sb.from("tls_staging").insert(part);
        if (error) throw error;
      }
      setBusy("กำลังยืนยันการนำเข้า…");
      const { data: st, error: ce } = await sb.rpc("runrat_commit", { p_batch: batch.id, p_from: pv.span.from, p_to: pv.span.to, p_delete_missing: dropMissing && pv.gone.length > 0 });
      if (ce) throw ce;
      pending = null;
      // 3) ธงผิดปกติ: ล้างธงที่รอตรวจในช่วงนี้ แล้วใส่ใหม่ตามที่เลือก
      setBusy("กำลังบันทึกรายการรอตรวจ…");
      await sb.from("tls_flags").delete().eq("status", "open").gte("work_date", pv.lo).lte("work_date", pv.hi);
      const now = new Date().toISOString();
      const flags = pv.warns.filter((r) => choice[r.key] !== "skip").flatMap((r) => r.open.map((x) => ({ work_date: r.work_date, emp_code: r.emp_code, kind: x.kind, message: x.msg, sheet_line: r.line, row_sig: r.sig,
        status: choice[r.key] === "ok" ? "ok" : "open", decided_by: choice[r.key] === "ok" ? who : null, decided_at: choice[r.key] === "ok" ? now : null, note: choice[r.key] === "ok" ? "ยืนยันตอนนำเข้า" : null })));
      for (const part of chunk(flags, CHUNK)) { const { error } = await sb.from("tls_flags").upsert(part, { onConflict: "work_date,emp_code,kind" }); if (error) throw error; }
      // 4) ตารางวันหยุดของวันที่ผ่านมาแล้ว ให้ตรงกับข้อมูลจริง
      if (syncRoster) {
        const leaveCodes = new Set(app.m.leaves.map((l) => l.code)), today = todayIso();
        // ตารางที่หัวหน้าจัดไว้: ถ้าวันนั้นเป็นวันหยุด (OFF / EXOFF) แต่มียอดขาย = ทำงานในวันหยุด (WO)
        const offCodes = new Set(app.m.leaves.filter((l) => l.is_day_off).map((l) => l.code));
        const { data: plan, error: pe } = await fetchAll(() => sb.from("roster").select("id,work_date,employee_id,leave_code").gte("work_date", pv.lo).lte("work_date", pv.hi).order("id"));
        if (pe) throw pe;
        const planned = new Map((plan || []).map((x) => [`${x.work_date}|${x.employee_id}`, x.leave_code]));
        const hasWO = app.m.shifts.some((x) => x.code === "WO");
        const ros = keep.filter((r) => r.work_date < today && idOf.get(r.emp_code)).map((r) => {
          const base = { work_date: r.work_date, employee_id: idOf.get(r.emp_code), note: "ตามข้อมูล Runrat" };
          if (r.status_code) return leaveCodes.has(r.status_code) ? { ...base, shift_code: null, leave_code: r.status_code, work_mode: null, half_leave_code: null } : null;
          const worked = r.sales != null || r.answered;
          if (worked && hasWO && offCodes.has(planned.get(`${r.work_date}|${base.employee_id}`))) return { ...base, shift_code: "WO", leave_code: null, work_mode: "OFFICE", note: "ทำงานในวันหยุด (ตามข้อมูล Runrat)" };
          return worked ? { ...base, shift_code: "D", leave_code: null, work_mode: "OFFICE" } : null;
        }).filter(Boolean);
        for (const [i, part] of chunk(ros, CHUNK).entries()) {
          setBusy(`กำลังอัปเดตตารางวันหยุด ${Math.min((i + 1) * CHUNK, ros.length)}/${ros.length}…`);
          const { error } = await sb.from("roster").upsert(part, { onConflict: "work_date,employee_id" }); if (error) throw error;
        }
      }
      // 5) จำลิงก์ + ปิดงาน
      await sb.from("tsm_sources").upsert(Object.entries(links).filter(([, v]) => v).map(([key, url]) => ({ key, url, updated_by: who, updated_at: now })));
      setHistKey((k) => k + 1);
      setDone(`นำเข้าแล้ว (${fmtDate(pv.lo)} – ${fmtDate(pv.hi)}): ใหม่ ${thb(st.inserted)} · แก้ ${thb(st.updated)} · ลบ ${thb(st.deleted)} · ไม่เปลี่ยน ${thb(st.unchanged)} แถว${flags.filter((f) => f.status === "open").length ? ` · รอตรวจ ${flags.filter((f) => f.status === "open").length} รายการ` : ""}`);
      setPv(null); onImported?.();
    } catch (e) {
      // ยังไม่ได้ยืนยัน = ข้อมูลจริงไม่เปลี่ยน · ลบรอบที่ค้างทิ้ง
      // เก็บประวัติไว้ทุกรอบ: รอบที่ไม่สำเร็จติดสถานะ failed แทนการลบ
      if (pending) await sb.rpc("runrat_mark_failed", { p_batch: pending, p_note: String(e.message || e).slice(0, 300) });
      setErr(`บันทึกไม่สำเร็จ: ${e.message || e}${pending ? " — ข้อมูลเดิมไม่ถูกแก้ไข" : ""}`);
    }
    setBusy("");
  };

  const src = parseSheetLink(links.runrat);
  const toCell = (line) => (src ? <a href={cellUrl(src, line)} target="_blank" rel="noreferrer" className="btn-link small">แถว {line} <ExternalLink size={11} /></a> : `แถว ${line}`);
  // ส่งออกแถวที่มีปัญหาเป็น Excel → นำเข้าเป็นแท็บใหม่ในไฟล์ Runrat แล้วกดเมนู TSM › ใส่เหตุผลลงแถว
  const exportIssues = () => {
    const list = [...pv.errors.map((r) => [r, r.issues.filter((x) => x.level === "error")]),
      ...pv.dups.filter((d) => !dupPick[d.k]).flatMap((d) => d.rows.map((r) => [r, r.issues.filter((x) => x.level === "dup")])),
      ...pv.warns.filter((r) => choice[r.key] !== "ok").map((r) => [r, r.open])];
    const aoa = issueSheetRows(list, pv.col);
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = [{ wch: 7 }, { wch: 12 }, { wch: 22 }, { wch: 9 }, { wch: 12 }, { wch: 80 }, { wch: 12 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "TSM ปัญหา");
    XLSX.writeFile(wb, `TSM-ปัญหา-Runrat-${pv.lo || "all"}-${pv.hi || ""}.xlsx`);
  };
  const setAll = (v) => setChoice(Object.fromEntries(pv.warns.map((r) => [r.key, v])));
  const nSkip = pv ? pv.warns.filter((r) => choice[r.key] === "skip").length - pv.dups.filter((d) => dupPick[d.k]).length : 0;

  return (
    <>
    <div className="card">
      <h4>ผลงาน Telesale จากชีต Runrat</h4>
      <label className="field"><span>ลิงก์ชีต Runrat (Google Sheet)</span><input value={links.runrat} disabled={!can} onChange={(e) => setLinks({ runrat: e.target.value })} placeholder="วางลิงก์ Google Sheet" /></label>
      <div className="inline-row" style={{ flexWrap: "wrap", gap: 12, marginTop: 10 }}>
        <Seg value={range} onChange={setRange} options={[{ value: "this", label: "เดือนนี้" }, { value: "prev", label: "เดือนก่อน" }, { value: "all", label: "ทั้งหมด" }, { value: "custom", label: "เลือกช่วง" }]} />
        {range === "custom" && <span className="inline-row"><input type="date" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} /> ถึง <input type="date" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} /></span>}
        <label className="inline-check"><input type="checkbox" checked={syncRoster} onChange={(e) => setSyncRoster(e.target.checked)} /> อัปเดตตารางวันหยุดของวันที่ผ่านมาแล้วให้ตรงกับชีต</label>
      </div>
      {rc && <div className="inline-row small" style={{ flexWrap: "wrap", gap: 12, marginTop: 8 }}>
        <span className="muted">เทียบกับตารางวันทำงาน แล้วขึ้นรายการรอตรวจเมื่อ:</span>
        {[["off_worked", "วันหยุดแต่มาทำงาน"], ["work_absent", "วันทำงานแต่ไม่มีการทำงาน"], ["leave_worked", "วันลาแต่มาทำงาน"], ["leave_diff", "รหัสลาไม่ตรงตาราง"]].map(([k, l]) => (
          <label key={k} className="inline-check"><input type="checkbox" disabled={!app.perms.manageUsers} checked={rc[k] !== false}
            onChange={(e) => { const v = { ...rc, [k]: e.target.checked }; setRc(v); saveSetting(app.supabase, "roster_check", v, app.flash, app.fail); }} /> {l}</label>))}
        {!app.perms.manageUsers && <span className="muted">(ผู้ดูแลระบบเปลี่ยนได้)</span>}
      </div>}
      {can && <div className="inline-row" style={{ marginTop: 12, gap: 8 }}>
        <button className="btn-primary" disabled={!!busy || !src} onClick={pull}><RefreshCw size={15} /> ดึงข้อมูล</button>
        <FileButton label="หรือแนบไฟล์ CSV / Excel" icon={Upload} accept=".csv,.xlsx,.xls" disabled={!!busy} onFile={pickFile} />
        {busy && <span className="muted small">{busy}</span>}
      </div>}
      {err && <div className="banner-error" style={{ marginTop: 10 }}>{err}</div>}
      {done && <div className="banner-ok" style={{ marginTop: 10 }}>{done}</div>}

      {pv && (
        <div className="rr-preview">
          <div className="preview-stats">
            <div className="preview-stat good"><div className="preview-stat-v">{thb(pv.total - nSkip)}</div><div className="preview-stat-l">แถวที่จะนำเข้า ({fmtDate(pv.lo)} – {fmtDate(pv.hi)})</div></div>
            <div className={"preview-stat " + (pv.errors.length ? "bad" : "")}><div className="preview-stat-v">{pv.errors.length}</div><div className="preview-stat-l">ผิดพลาด (ไม่นำเข้า)</div></div>
            {pv.dups.length > 0 && <div className="preview-stat bad"><div className="preview-stat-v">{pv.dups.length - pv.dups.filter((d) => dupPick[d.k]).length}</div><div className="preview-stat-l">กลุ่มแถวซ้ำ รอเลือก</div></div>}
            <div className={"preview-stat " + (pv.warns.length ? "warn" : "")}><div className="preview-stat-v">{pv.warns.length}</div><div className="preview-stat-l">ผิดปกติ (เลือกได้)</div></div>
            <div className="preview-stat"><div className="preview-stat-v">{pv.changes.length}</div><div className="preview-stat-l">ถูกแก้ย้อนหลัง</div></div>
            <div className={"preview-stat " + (pv.gone.length ? "bad" : "")}><div className="preview-stat-v">{pv.gone.length}</div><div className="preview-stat-l">หายไปจากชีต</div></div>
          </div>

          {pv.errors.length > 0 && <details className="rr-sec bad" open><summary><XCircle size={15} /> ผิดพลาด {pv.errors.length} แถว — ต้องแก้ในชีตก่อน แถวเหล่านี้จะไม่ถูกนำเข้า</summary>
            <table className="rp-tbl"><tbody>{pv.errors.slice(0, 200).map((r) => <tr key={r.line}><td>{toCell(r.line)}</td><td>{r.raw_date}</td><td>{r.raw_name}</td><td>{r.issues.filter((x) => x.level === "error").map((x) => x.msg).join(" · ")}</td></tr>)}</tbody></table>
          </details>}

          {pv.dups.length > 0 && <details className="rr-sec bad" open><summary><XCircle size={15} /> แถวซ้ำ {pv.dups.length} กลุ่ม — ระงับไว้ทั้งกลุ่ม เลือกแถวที่ถูกต้อง (ไม่เลือก = ไม่นำเข้า ข้อมูลเดิมใน TSM ไม่ถูกลบ)</summary>
            <table className="rp-tbl"><thead><tr><th>วันที่</th><th>พนักงาน</th><th>ใช้แถวไหน</th></tr></thead>
              <tbody>{pv.dups.slice(0, 200).map((d) => <tr key={d.k}><td>{fmtDate(d.rows[0].work_date)}</td><td>{d.rows[0].raw_name}</td><td>
                <div className="inline-row" style={{ gap: 12, flexWrap: "wrap" }}>
                  <label className="inline-check"><input type="radio" name={"dup" + d.k} checked={!dupPick[d.k]} onChange={() => setDupPick({ ...dupPick, [d.k]: undefined })} /> ยังไม่นำเข้า</label>
                  {d.rows.map((r) => <label key={r.line} className="inline-check"><input type="radio" name={"dup" + d.k} checked={dupPick[d.k] === r.line} onChange={() => setDupPick({ ...dupPick, [d.k]: r.line })} />
                    แถว {toCell(r.line)} · {r.status_code || money(r.sales)} · {thb(r.orders || 0)} ออเดอร์ · รับสาย {thb(r.answered || 0)}</label>)}
                </div></td></tr>)}</tbody></table>
          </details>}

          {pv.warns.length > 0 && <details className="rr-sec warn" open><summary><AlertTriangle size={15} /> ผิดปกติ {pv.warns.length} แถว — เลือกว่าจะทำอย่างไรกับแต่ละแถว</summary>
            <div className="inline-row" style={{ gap: 6, margin: "8px 0" }}>{CHOICES.map(([v, l]) => <button key={v} className="btn-secondary" onClick={() => setAll(v)}>{l} ทั้งหมด</button>)}</div>
            <table className="rp-tbl"><thead><tr><th>แถว</th><th>วันที่</th><th>พนักงาน</th><th>เหตุผล</th><th>ทำอย่างไร</th></tr></thead>
              <tbody>{pv.warns.slice(0, 300).map((r) => <tr key={r.key}><td>{toCell(r.line)}</td><td>{fmtDate(r.work_date)}</td><td>{r.raw_name}</td><td>{r.open.map((x) => x.msg).join(" · ")}</td>
                <td><select value={choice[r.key]} onChange={(e) => setChoice({ ...choice, [r.key]: e.target.value })}>{CHOICES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></td></tr>)}</tbody></table>
            {pv.warns.length > 300 && <p className="muted small">แสดง 300 แถวแรก — ใช้ปุ่มด้านบนเพื่อเลือกทั้งหมด</p>}
          </details>}

          {pv.gone.length > 0 && <details className={"rr-sec " + (pv.goneDays.some((g) => g.whole) ? "bad" : "warn")} open>
            <summary><Trash2 size={15} /> หายไปจากชีต {thb(pv.gone.length)} แถว — TSM มีข้อมูล แต่ในชีต Runrat ไม่มีแล้ว</summary>
            {pv.goneDays.some((g) => g.whole) && <p className="small"><b>มีวันที่หายไปทั้งวัน: {pv.goneDays.filter((g) => g.whole).map((g) => fmtDate(g.d)).join(", ")}</b> — อาจมีคนลบแถวในชีตโดยไม่ตั้งใจ ตรวจที่ ไฟล์ › ประวัติเวอร์ชัน ในชีตก่อน</p>}
            <table className="rp-tbl"><tbody>{pv.goneDays.slice(0, 60).map((g) => <tr key={g.d}><td>{fmtDate(g.d)}</td><td>{g.whole ? "ทั้งวัน · " : ""}{g.rows.length} คน</td>
              <td>{g.rows.slice(0, 12).map((o) => `${o.raw_name || o.emp_code} ${o.status_code || money(o.sales)}`).join(" · ")}{g.rows.length > 12 ? " …" : ""}</td></tr>)}</tbody></table>
            <div className="inline-row" style={{ gap: 14, marginTop: 8, flexWrap: "wrap" }}>
              <label className="inline-check"><input type="radio" checked={!dropMissing} onChange={() => setDropMissing(false)} /> เก็บไว้ใน TSM (ยังไม่ลบ)</label>
              <label className="inline-check"><input type="radio" checked={dropMissing} onChange={() => setDropMissing(true)} /> ลบออกจาก TSM ให้ตรงกับชีต (เก็บค่าเดิมไว้ ย้อนกลับได้)</label>
            </div>
          </details>}

          {(pv.newEmp.length > 0 || pv.unknownCodes.length > 0 || pv.changes.length > 0 || pv.missing.length > 0 || pv.infos.length > 0 || pv.accepted > 0) && <details className="rr-sec info"><summary><Info size={15} /> แจ้งให้ทราบ</summary>
            {pv.newEmp.length > 0 && <p className="small"><b>พนักงานใหม่ {pv.newEmp.length} คน</b> {app.perms.manageEmployees ? "(จะสร้างให้อัตโนมัติ)" : "(ต้องให้ผู้มีสิทธิ์จัดการพนักงานสร้าง)"}: {pv.newEmp.map((x) => `${x.emp_code} ${x.nickname}`).join(", ")}</p>}
            {pv.unknownCodes.length > 0 && <p className="small"><b>รหัสที่ระบบยังไม่รู้จัก</b>: {pv.unknownCodes.map(([c, n]) => `${c} (${n})`).join(", ")} — เพิ่มที่ ตั้งค่า › ประเภทวันหยุด / การลา แล้วดึงใหม่ (ระหว่างนี้จะไม่ลงตารางวันหยุดให้)</p>}
            {pv.accepted > 0 && <p className="small">แถวที่เคยยืนยันว่าถูกต้องแล้ว {pv.accepted} แถว ไม่ถูกเตือนซ้ำ</p>}
            {pv.changes.length > 0 && <><p className="small"><b>ถูกแก้ย้อนหลัง {pv.changes.length} แถว</b> (เทียบกับที่นำเข้าครั้งก่อน)</p>
              <table className="rp-tbl"><tbody>{pv.changes.slice(0, 100).map(({ r, diff }) => <tr key={r.key}><td>{toCell(r.line)}</td><td>{fmtDate(r.work_date)}</td><td>{r.raw_name}</td><td>{diff.map(([l, a, b]) => `${l} ${a ?? "–"} → ${b ?? "–"}`).join(" · ")}</td></tr>)}</tbody></table></>}
            {pv.missing.length > 0 && <p className="small"><b>ไม่มีแถวข้อมูล</b>: {pv.missing.slice(0, 20).map(({ e, miss }) => `${e.nickname || e.emp_code} ${miss.length} วัน`).join(", ")}</p>}
            {pv.infos.slice(0, 30).map((x, i) => <p key={i} className="small">{x.r.raw_name} {fmtDate(x.r.work_date)}: {x.msg}</p>)}
          </details>}


          <div className="modal-foot" style={{ justifyContent: "flex-start" }}>
            <button className="btn-primary" disabled={!!busy} onClick={confirm}><Save size={15} /> นำเข้า {thb(pv.total - nSkip)} แถว</button>
            {(pv.errors.length > 0 || pv.warns.length > 0 || pv.dups.length > 0) && <button className="btn-secondary" disabled={!!busy} onClick={exportIssues}><Download size={15} /> ส่งออกปัญหา (Excel)</button>}
            <button className="btn-ghost" disabled={!!busy} onClick={() => setPv(null)}>ยกเลิก ไปแก้ชีตก่อน</button>
          </div>
        </div>
      )}
    </div>
    <ImportHistory app={app} refreshKey={histKey} onChanged={onImported} />
    </>
  );
}

// ประวัติการนำเข้า: ดูผลแต่ละรอบ และย้อนกลับรอบล่าสุดได้
function ImportHistory({ app, refreshKey, onChanged }) {
  const [list, setList] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    app.supabase.from("import_batches").select("id,date_from,date_to,status,stats,created_by_email,created_at,committed_at").eq("kind", "runrat").neq("status", "loading")
      .order("created_at", { ascending: false }).limit(8).then(({ data }) => setList(data || []));
    // รอบที่ค้างเกิน 30 นาที (ปิดหน้าระหว่างส่งข้อมูล ฯลฯ) ไม่ได้เปลี่ยนข้อมูล · ติดสถานะ "ไม่สำเร็จ" ให้เอง
    if (app.perms.manageSales) app.supabase.rpc("runrat_mark_failed", { p_batch: null, p_note: null }).then(({ data }) => { if (data > 0) load(); });
  }, [app.supabase]);
  useEffect(load, [load, refreshKey]);
  if (!list?.length) return null;
  const latest = list.find((b) => b.status === "done");
  const undo = async (b) => {
    if (!window.confirm(`ย้อนกลับการนำเข้ารอบ ${fmtDate(b.date_from)} – ${fmtDate(b.date_to)}?\nข้อมูลจะกลับไปเป็นเหมือนก่อนนำเข้ารอบนี้`)) return;
    setBusy(true);
    const { error } = await app.supabase.rpc("runrat_rollback", { p_batch: b.id });
    setBusy(false);
    if (error) app.fail("ย้อนกลับไม่สำเร็จ", error); else { load(); onChanged?.(); }
  };
  const when = (t) => new Date(t).toLocaleString("th-TH", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return (
    <div className="card" style={{ marginTop: 14 }}>
      <h4>ประวัติการนำเข้า</h4>
      <table className="rp-tbl"><thead><tr><th>เวลา</th><th>ช่วงข้อมูล</th><th>ผล</th><th>โดย</th><th></th></tr></thead>
        <tbody>{list.map((b) => <tr key={b.id} className={b.status !== "done" ? "muted" : ""}>
          <td>{when(b.committed_at || b.created_at)}</td><td>{fmtDate(b.date_from)} – {fmtDate(b.date_to)}</td>
          <td>{b.status === "failed" ? `ไม่สำเร็จ · ไม่มีการเปลี่ยนข้อมูล${b.stats?.note ? ` (${b.stats.note})` : ""}` : b.status === "rolled_back" ? "ย้อนกลับแล้ว" : b.stats ? `ใหม่ ${thb(b.stats.inserted)} · แก้ ${thb(b.stats.updated)} · ลบ ${thb(b.stats.deleted)}` : "ระบบเดิม (ย้อนกลับไม่ได้)"}</td>
          <td className="small">{b.created_by_email || ""}</td>
          <td>{b === latest && b.status === "done" && b.stats && app.perms.manageSales && <button className="btn-ghost" disabled={busy} onClick={() => undo(b)}><Undo2 size={14} /> ย้อนกลับ</button>}</td>
        </tr>)}</tbody></table>
    </div>
  );
}

// รายการรอตรวจ: แถวที่ติดธงไว้
export function FlagReview({ app, refreshKey }) {
  const [list, setList] = useState([]);
  const [notes, setNotes] = useState({});
  const [src, setSrc] = useState(null);
  const [open, setOpen] = useState(false); // พับไว้เป็นค่าเริ่ม · เปิดแล้วเลื่อนในกรอบ หัวตารางติดอยู่ด้านบน
  const load = useCallback(async () => {
    const { data } = await fetchAll(() => app.supabase.from("tls_flags").select("*").eq("status", "open").order("work_date", { ascending: false }).order("id"));
    setList(data || []);
    const { data: s } = await app.supabase.from("tsm_sources").select("url").eq("key", "runrat").maybeSingle();
    setSrc(s?.url ? parseSheetLink(s.url) : null);
  }, [refreshKey]);
  useEffect(() => { load(); }, [load]);
  const groups = useMemo(() => { const m = new Map(); list.forEach((f) => { const k = f.work_date + "|" + f.emp_code; m.set(k, [...(m.get(k) || []), f]); }); return [...m.values()]; }, [list]);
  const confirm = async (fs) => {
    const note = notes[fs[0].work_date + fs[0].emp_code] || null;
    const { error } = await app.supabase.from("tls_flags").update({ status: "ok", note, decided_by: app.profile?.email, decided_at: new Date().toISOString() }).in("id", fs.map((f) => f.id));
    if (error) app.fail("บันทึกไม่สำเร็จ", error); else load();
  };
  const empBy = new Map(app.m.employees.map((e) => [e.emp_code, e]));
  return (
    <div className="card">
      {!groups.length ? <><h4>รอตรวจ</h4><p className="muted"><CheckCircle2 size={14} style={{ verticalAlign: -2, color: "var(--jade)" }} /> ไม่มีแถวที่รอตรวจ</p></> : <>
        <h4 style={{ margin: 0 }}><button type="button" className="flag-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />} รอตรวจ ({groups.length} แถว)
          <span className="muted small" style={{ fontWeight: 400 }}>{open ? "กดเพื่อพับเก็บ" : "กดเพื่อเปิดดูและยืนยัน"}</span></button></h4>
        {open && <div className="flag-scroll"><table className="rp-tbl"><thead><tr><th>วันที่</th><th>พนักงาน</th><th>เหตุผล</th><th>หมายเหตุ</th><th></th></tr></thead>
          <tbody>{groups.map((fs) => { const f = fs[0], k = f.work_date + f.emp_code; return (
            <tr key={k}><td>{fmtDate(f.work_date)}{src && f.sheet_line ? <> · <a className="btn-link small" href={cellUrl(src, f.sheet_line)} target="_blank" rel="noreferrer">แถว {f.sheet_line} <ExternalLink size={11} /></a></> : null}</td>
              <td>{f.emp_code} {empBy.get(f.emp_code)?.nickname}</td><td>{fs.map((x) => x.message).join(" · ")}</td>
              <td><input value={notes[k] || ""} onChange={(e) => setNotes({ ...notes, [k]: e.target.value })} placeholder="เช่น OT, ลูกค้ารายใหญ่" style={{ width: 160 }} /></td>
              <td>{app.perms.manageSales && <button className="btn-secondary" onClick={() => confirm(fs)}><CheckCircle2 size={14} /> ยืนยันว่าถูกต้อง</button>}</td></tr>); })}</tbody></table></div>}
      </>}
    </div>
  );
}
