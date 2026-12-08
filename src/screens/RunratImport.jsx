// TSM: ดึงข้อมูลจากชีต Runrat (+ เป้าจากแท็บ Daily) ตรวจก่อนนำเข้า และรายการรอตรวจ
import { useState, useEffect, useCallback, useMemo } from "react";
import * as XLSX from "xlsx";
import { RefreshCw, Upload, AlertTriangle, CheckCircle2, ExternalLink, Info, XCircle, Save } from "lucide-react";
import { FileButton, Seg } from "../ui";
import { thb, fmtDate, todayIso } from "../lib/helpers";
import { fetchAll } from "../lib/db";
import { chunk } from "../lib/parsers";
import { parseRunrat, validateRunrat, parseDaily, parseSheetLink, csvUrl, csvByNameUrl, cellUrl } from "../lib/runrat";

const CHUNK = 500;
const keyOf = (d, c) => `${d}|${c}`;
const sigOf = (r) => [r.sales, r.orders, r.answered, r.talk_raw, r.avg_raw, r.leads_called, r.contactable, r.status_code].join("/");
const monthStart = (iso) => iso.slice(0, 8) + "01";
const monthEnd = (iso) => { const [y, m] = iso.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const prevMonth = (iso) => { const [y, m] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10); };
const aoaOfCsv = (text) => { const wb = XLSX.read(text, { type: "string", raw: true }); return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: "" }); };
const CHOICES = [["flag", "ติดธงไว้ ตรวจทีหลัง"], ["ok", "นำเข้า (ถูกต้องแล้ว)"], ["skip", "ยังไม่นำเข้า"]];

async function fetchCsv(link, tabName) {
  const p = parseSheetLink(link);
  if (!p) throw new Error("ลิงก์ไม่ใช่ลิงก์ Google Sheet");
  let res;
  try { res = await fetch(tabName ? csvByNameUrl(p, tabName) : csvUrl(p)); } catch { throw new Error("ดึงชีตไม่ได้ — ตรวจว่าชีตแชร์แบบ \"ทุกคนที่มีลิงก์\" หรือดาวน์โหลดเป็น CSV แล้วแนบไฟล์แทน"); }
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
  const [withTargets, setWithTargets] = useState(false);
  const [syncRoster, setSyncRoster] = useState(true);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [pv, setPv] = useState(null);          // preview
  const [choice, setChoice] = useState({});    // key -> flag | ok | skip
  const [tPick, setTPick] = useState({});      // target key -> bool
  const [done, setDone] = useState("");

  useEffect(() => {
    app.supabase.from("tsm_sources").select("*").then(({ data }) => {
      const m = Object.fromEntries((data || []).map((x) => [x.key, x.url]));
      setLinks({ runrat: m.runrat || "" });
    });
    // ยังไม่มีเป้าในระบบ = ดึงครั้งแรก -> ติ๊กดึงเป้าให้อัตโนมัติ
    app.supabase.from("daily_targets").select("work_date").limit(1).then(({ data }) => setWithTargets(!(data || []).length));
  }, []);

  const span = () => {
    const t = todayIso();
    if (range === "this") return { from: monthStart(t), to: monthEnd(t) };
    if (range === "prev") { const p = prevMonth(t); return { from: p, to: monthEnd(p) }; }
    if (range === "all") return { from: "2000-01-01", to: "2999-12-31" };
    return custom;
  };

  const analyse = async (aoa, dailyAoa) => {
    const { from, to } = span(), today = todayIso();
    const parsed = parseRunrat(aoa);
    if (parsed.fatal) throw new Error(parsed.fatal);
    validateRunrat(parsed.rows, { today });
    const rows = parsed.rows.filter((r) => !r.work_date || (r.work_date >= from && r.work_date <= to));
    const dates = rows.map((r) => r.work_date).filter(Boolean).sort();
    const lo = dates[0], hi = dates.at(-1);
    const [{ data: old }, { data: flags }] = lo ? await Promise.all([
      fetchAll(() => app.supabase.from("tls_daily").select("work_date,emp_code,sales,orders,answered,talk_hours,status_code").gte("work_date", lo).lte("work_date", hi).order("id")),
      fetchAll(() => app.supabase.from("tls_flags").select("*").gte("work_date", lo).lte("work_date", hi).order("id")),
    ]) : [{ data: [] }, { data: [] }];
    const oldBy = new Map((old || []).map((x) => [keyOf(x.work_date, x.emp_code), x]));
    const okFlag = new Map((flags || []).filter((f) => f.status === "ok").map((f) => [keyOf(f.work_date, f.emp_code) + "|" + f.kind, f.row_sig]));
    const empBy = new Map(app.m.employees.map((e) => [e.emp_code, e]));
    const leaveCodes = new Set(app.m.leaves.map((l) => l.code));
    const errors = [], warns = [], infos = [], changes = [], newEmp = new Map(), unknownCodes = new Map();
    let accepted = 0;
    for (const r of rows) {
      r.key = r.emp_code && r.work_date ? keyOf(r.work_date, r.emp_code) : "line" + r.line;
      r.sig = sigOf(r);
      const e = r.issues.filter((x) => x.level === "error");
      if (e.length) { errors.push(r); continue; }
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
    // เป้าจากแท็บ Daily
    let targets = [];
    if (dailyAoa) {
      const d = parseDaily(dailyAoa);
      if (d.fatal) throw new Error(d.fatal);
      const list = d.targets.filter((t) => t.work_date >= from && t.work_date <= to);
      const tl = list.map((t) => t.work_date).sort();
      const { data: cur } = tl.length ? await fetchAll(() => app.supabase.from("daily_targets").select("*").gte("work_date", tl[0]).lte("work_date", tl.at(-1)).order("work_date")) : { data: [] };
      const curBy = new Map((cur || []).map((x) => [x.work_date + "|" + x.employee_id, x]));
      targets = list.map((t) => { const e = empBy.get(t.emp_code); const c = e && curBy.get(t.work_date + "|" + e.id); return { ...t, key: t.work_date + "|" + t.emp_code, cur: c?.target != null ? +c.target : null, manual: c?.source === "manual" }; })
        .filter((t) => t.cur !== t.target);
      setTPick(Object.fromEntries(targets.map((t) => [t.key, !t.manual])));
    }
    setChoice(Object.fromEntries(warns.map((r) => [r.key, "flag"])));
    setPv({ rows, errors, warns, infos, changes, newEmp: [...newEmp.values()], unknownCodes: [...unknownCodes], missing, targets, accepted, lo, hi, total: rows.length - errors.length });
  };

  const pull = async () => {
    setErr(""); setDone(""); setPv(null); setBusy("กำลังดึงชีต Runrat…");
    try {
      // แท็บ Runrat = แท็บในลิงก์ (หรือแท็บแรกของไฟล์) · แท็บ Daily = ดึงตามชื่อจากไฟล์เดียวกัน
      let aoa = await fetchCsv(links.runrat);
      // ถ้าลิงก์เปิดค้างไว้ที่แท็บอื่น (เช่น Daily) ให้ใช้แท็บแรกของไฟล์ (Runrat)
      if (parseRunrat(aoa).fatal && parseSheetLink(links.runrat)?.gid) aoa = await fetchCsv(links.runrat.replace(/[#&?]gid=\d+/, ""));
      let daily = null;
      if (withTargets) {
        setBusy("กำลังดึงแท็บ Daily…");
        for (const name of ["Daily ", "Daily"]) { try { daily = await fetchCsv(links.runrat, name); if (parseDaily(daily).targets.length) break; daily = null; } catch { daily = null; } }
        if (!daily) throw new Error("ไม่พบแท็บ Daily ในไฟล์นี้ — ยกเลิกการติ๊ก \"ดึงเป้า\" หรือตรวจชื่อแท็บ");
      }
      setBusy("กำลังตรวจข้อมูล…");
      await analyse(aoa, daily);
    } catch (e) { setErr(e.message); }
    setBusy("");
  };
  const pickFile = async (file) => {
    setErr(""); setDone(""); setPv(null); setBusy("กำลังอ่านไฟล์…");
    try {
      const buf = await file.arrayBuffer();
      const wb = /\.csv$/i.test(file.name) ? XLSX.read(new TextDecoder().decode(buf), { type: "string", raw: true }) : XLSX.read(buf, { type: "array", cellDates: true });
      const name = wb.SheetNames.find((n) => /runrat/i.test(n)) || wb.SheetNames[0];
      const dn = wb.SheetNames.find((n) => /^daily/i.test(n.trim()));
      const toAoa = (n) => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: "" });
      await analyse(toAoa(name), withTargets && dn ? toAoa(dn) : null);
    } catch (e) { setErr(`อ่านไฟล์ไม่สำเร็จ: ${e.message}`); }
    setBusy("");
  };

  const confirm = async () => {
    const sb = app.supabase, who = app.profile?.email || "";
    setBusy("กำลังบันทึก…"); setErr("");
    try {
      // 1) พนักงานใหม่
      if (pv.newEmp.length && app.perms.manageEmployees) {
        const { error } = await sb.from("employees").upsert(pv.newEmp.map((x) => ({ emp_code: x.emp_code, nickname: x.nickname, first_name: x.nickname, team: app.m.teams.some((t) => t.code === x.team) ? x.team : null, default_shift: "D" })), { onConflict: "emp_code", ignoreDuplicates: true });
        if (error) throw error;
        await app.reload("employees");
      }
      const { data: emps } = await fetchAll(() => sb.from("employees").select("id,emp_code").order("emp_code"));
      const idOf = new Map((emps || []).map((e) => [e.emp_code, e.id]));
      const keep = pv.rows.filter((r) => !pv.errors.includes(r) && choice[r.key] !== "skip");
      // 2) ผลงานรายวัน
      const { data: batch, error: be } = await sb.from("import_batches").insert({ kind: "runrat", file_name: "Runrat", date_from: pv.lo, date_to: pv.hi, row_count: keep.length, created_by_email: who }).select().single();
      if (be) throw be;
      const out = keep.map((r) => ({ batch_id: batch.id, work_date: r.work_date, emp_code: r.emp_code, raw_name: r.raw_name, employee_id: idOf.get(r.emp_code) || null, team: r.team,
        sales: r.sales, orders: r.orders, answered: r.answered, leads_assigned: r.leads_assigned, leads_called: r.leads_called, contactable: r.contactable,
        talk_hours: r.talk_hours, avg_talk_sec: r.avg_talk_sec, status_code: r.status_code || null, updated_at: new Date().toISOString() }));
      for (const [i, part] of chunk(out, CHUNK).entries()) {
        setBusy(`กำลังบันทึกผลงาน ${Math.min((i + 1) * CHUNK, out.length)}/${out.length}…`);
        const { error } = await sb.from("tls_daily").upsert(part, { onConflict: "work_date,emp_code" });
        if (error) throw error;
      }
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
        const ros = keep.filter((r) => r.work_date < today && idOf.get(r.emp_code)).map((r) => {
          const base = { work_date: r.work_date, employee_id: idOf.get(r.emp_code), note: "ตามข้อมูล Runrat" };
          if (r.status_code) return leaveCodes.has(r.status_code) ? { ...base, shift_code: null, leave_code: r.status_code, work_mode: null } : null;
          return r.sales != null || r.answered ? { ...base, shift_code: "D", leave_code: null, work_mode: "OFFICE" } : null;
        }).filter(Boolean);
        for (const [i, part] of chunk(ros, CHUNK).entries()) {
          setBusy(`กำลังอัปเดตตารางวันหยุด ${Math.min((i + 1) * CHUNK, ros.length)}/${ros.length}…`);
          const { error } = await sb.from("roster").upsert(part, { onConflict: "work_date,employee_id" }); if (error) throw error;
        }
      }
      // 5) เป้า
      const tg = pv.targets.filter((t) => tPick[t.key] && idOf.get(t.emp_code)).map((t) => ({ work_date: t.work_date, employee_id: idOf.get(t.emp_code), target: t.target, source: "sheet", updated_by: who, updated_at: now }));
      for (const part of chunk(tg, CHUNK)) { const { error } = await sb.from("daily_targets").upsert(part, { onConflict: "work_date,employee_id" }); if (error) throw error; }
      // 6) จำลิงก์ + ปิดงาน
      await sb.from("tsm_sources").upsert(Object.entries(links).filter(([, v]) => v).map(([key, url]) => ({ key, url, updated_by: who, updated_at: now })));
      await sb.from("import_batches").update({ status: "done" }).eq("id", batch.id);
      setDone(`นำเข้าแล้ว ${thb(out.length)} แถว (${fmtDate(pv.lo)} – ${fmtDate(pv.hi)})${flags.filter((f) => f.status === "open").length ? ` · รอตรวจ ${flags.filter((f) => f.status === "open").length} รายการ` : ""}${tg.length ? ` · เป้า ${tg.length} รายการ` : ""}`);
      setPv(null); onImported?.();
    } catch (e) { setErr(`บันทึกไม่สำเร็จ: ${e.message || e}`); }
    setBusy("");
  };

  const src = parseSheetLink(links.runrat);
  const toCell = (line) => (src ? <a href={cellUrl(src, line)} target="_blank" rel="noreferrer" className="btn-link small">แถว {line} <ExternalLink size={11} /></a> : `แถว ${line}`);
  const setAll = (v) => setChoice(Object.fromEntries(pv.warns.map((r) => [r.key, v])));
  const nSkip = pv ? pv.warns.filter((r) => choice[r.key] === "skip").length : 0;

  return (
    <div className="card">
      <h4>ผลงาน Telesale จากชีต Runrat</h4>
      <label className="field"><span>ลิงก์ไฟล์ Call performance (ระบบอ่านแท็บ Runrat และแท็บ Daily ให้เอง)</span><input value={links.runrat} disabled={!can} onChange={(e) => setLinks({ runrat: e.target.value })} placeholder="วางลิงก์ Google Sheet" /></label>
      <div className="inline-row" style={{ flexWrap: "wrap", gap: 12, marginTop: 10 }}>
        <Seg value={range} onChange={setRange} options={[{ value: "this", label: "เดือนนี้" }, { value: "prev", label: "เดือนก่อน" }, { value: "all", label: "ทั้งหมด" }, { value: "custom", label: "เลือกช่วง" }]} />
        {range === "custom" && <span className="inline-row"><input type="date" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} /> ถึง <input type="date" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} /></span>}
        <label className="inline-check"><input type="checkbox" checked={withTargets} onChange={(e) => setWithTargets(e.target.checked)} /> ดึงเป้าจากแท็บ Daily ด้วย</label>
        <label className="inline-check"><input type="checkbox" checked={syncRoster} onChange={(e) => setSyncRoster(e.target.checked)} /> อัปเดตตารางวันหยุดของวันที่ผ่านมาแล้วให้ตรงกับชีต</label>
      </div>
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
            <div className={"preview-stat " + (pv.warns.length ? "warn" : "")}><div className="preview-stat-v">{pv.warns.length}</div><div className="preview-stat-l">ผิดปกติ (เลือกได้)</div></div>
            <div className="preview-stat"><div className="preview-stat-v">{pv.changes.length}</div><div className="preview-stat-l">ถูกแก้ย้อนหลัง</div></div>
          </div>

          {pv.errors.length > 0 && <details className="rr-sec bad" open><summary><XCircle size={15} /> ผิดพลาด {pv.errors.length} แถว — ต้องแก้ในชีตก่อน แถวเหล่านี้จะไม่ถูกนำเข้า</summary>
            <table className="rp-tbl"><tbody>{pv.errors.slice(0, 200).map((r) => <tr key={r.line}><td>{toCell(r.line)}</td><td>{r.raw_date}</td><td>{r.raw_name}</td><td>{r.issues.filter((x) => x.level === "error").map((x) => x.msg).join(" · ")}</td></tr>)}</tbody></table>
          </details>}

          {pv.warns.length > 0 && <details className="rr-sec warn" open><summary><AlertTriangle size={15} /> ผิดปกติ {pv.warns.length} แถว — เลือกว่าจะทำอย่างไรกับแต่ละแถว</summary>
            <div className="inline-row" style={{ gap: 6, margin: "8px 0" }}>{CHOICES.map(([v, l]) => <button key={v} className="btn-secondary" onClick={() => setAll(v)}>{l} ทั้งหมด</button>)}</div>
            <table className="rp-tbl"><thead><tr><th>แถว</th><th>วันที่</th><th>พนักงาน</th><th>เหตุผล</th><th>ทำอย่างไร</th></tr></thead>
              <tbody>{pv.warns.slice(0, 300).map((r) => <tr key={r.key}><td>{toCell(r.line)}</td><td>{fmtDate(r.work_date)}</td><td>{r.raw_name}</td><td>{r.open.map((x) => x.msg).join(" · ")}</td>
                <td><select value={choice[r.key]} onChange={(e) => setChoice({ ...choice, [r.key]: e.target.value })}>{CHOICES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></td></tr>)}</tbody></table>
            {pv.warns.length > 300 && <p className="muted small">แสดง 300 แถวแรก — ใช้ปุ่มด้านบนเพื่อเลือกทั้งหมด</p>}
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

          {pv.targets.length > 0 && <details className="rr-sec"><summary>เป้าที่ต่างจากในระบบ {pv.targets.length} รายการ</summary>
            <table className="rp-tbl"><thead><tr><th></th><th>วันที่</th><th>พนักงาน</th><th className="num">ในระบบ</th><th className="num">ในชีต</th></tr></thead>
              <tbody>{pv.targets.slice(0, 400).map((t) => <tr key={t.key}><td><input type="checkbox" checked={!!tPick[t.key]} onChange={(e) => setTPick({ ...tPick, [t.key]: e.target.checked })} /></td><td>{fmtDate(t.work_date)}</td><td>{t.emp_code}</td><td className="num">{t.cur == null ? "–" : thb(t.cur)}{t.manual && <span className="muted small"> (ตั้งใน TSM)</span>}</td><td className="num">{thb(t.target)}</td></tr>)}</tbody></table>
          </details>}

          <div className="modal-foot" style={{ justifyContent: "flex-start" }}>
            <button className="btn-primary" disabled={!!busy} onClick={confirm}><Save size={15} /> นำเข้า {thb(pv.total - nSkip)} แถว</button>
            <button className="btn-ghost" disabled={!!busy} onClick={() => setPv(null)}>ยกเลิก ไปแก้ชีตก่อน</button>
          </div>
        </div>
      )}
    </div>
  );
}

// รายการรอตรวจ: แถวที่ติดธงไว้
export function FlagReview({ app, refreshKey }) {
  const [list, setList] = useState([]);
  const [notes, setNotes] = useState({});
  const [src, setSrc] = useState(null);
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
      <h4>รอตรวจ {groups.length ? `(${groups.length} แถว)` : ""}</h4>
      {!groups.length ? <p className="muted"><CheckCircle2 size={14} style={{ verticalAlign: -2, color: "var(--jade)" }} /> ไม่มีแถวที่รอตรวจ</p> : (
        <table className="rp-tbl"><thead><tr><th>วันที่</th><th>พนักงาน</th><th>เหตุผล</th><th>หมายเหตุ</th><th></th></tr></thead>
          <tbody>{groups.map((fs) => { const f = fs[0], k = f.work_date + f.emp_code; return (
            <tr key={k}><td>{fmtDate(f.work_date)}{src && f.sheet_line ? <> · <a className="btn-link small" href={cellUrl(src, f.sheet_line)} target="_blank" rel="noreferrer">แถว {f.sheet_line} <ExternalLink size={11} /></a></> : null}</td>
              <td>{f.emp_code} {empBy.get(f.emp_code)?.nickname}</td><td>{fs.map((x) => x.message).join(" · ")}</td>
              <td><input value={notes[k] || ""} onChange={(e) => setNotes({ ...notes, [k]: e.target.value })} placeholder="เช่น OT, ลูกค้ารายใหญ่" style={{ width: 160 }} /></td>
              <td>{app.perms.manageSales && <button className="btn-secondary" onClick={() => confirm(fs)}><CheckCircle2 size={14} /> ยืนยันว่าถูกต้อง</button>}</td></tr>); })}</tbody></table>
      )}
    </div>
  );
}
