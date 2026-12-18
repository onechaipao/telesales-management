import { useState, useEffect, useMemo, useCallback } from "react";
import { ChevronLeft, ChevronRight, Download, Upload, Wand2, AlertTriangle } from "lucide-react";
import { Modal, Field, PageHead, CodeChip, FileButton, ImportPreviewModal, NewItemsModal } from "../ui";
import { byKey, isoDate, daysInMonth, dowOf, TH_DOW, fmtMonth, todayIso, contrastText, errText, matchEmp } from "../lib/helpers";
import { scanRoster, remapRoster, applyDecisions, suggest } from "../lib/newItems";
import { readWorkbook, downloadXlsx } from "../lib/io";
import { buildRosterAoa, parseRosterAoa, convertMasterSchedule, sheetAoa, chunk } from "../lib/parsers";
import { fetchAll } from "../lib/db";
import { useRosterStats, RosterStatsTop, RosterStatsDeep } from "../components/RosterStats";
import { makeForecaster, DOW_DAYS } from "../lib/forecast";
import { DayPanel, PersonPanel } from "../components/RosterPanels";

const keyOf = (date, empId) => `${date}|${empId}`;
// cell value: "S:CODE|OFFICE" / "S:CODE|WFH" (shift + work location), "S:CODE" (shift default location), "S:CODE|MODE|LEAVE" (shift + half-day leave), "L:CODE" (leave), "" (empty)
const parseVal = (v) => {
  if (!v) return null;
  if (v.startsWith("L:")) return { shift_code: null, leave_code: v.slice(2), work_mode: null, half_leave_code: null };
  const [code, mode, half] = v.slice(2).split("|");
  return { shift_code: code, leave_code: null, work_mode: mode || null, half_leave_code: half || null };
};

function BulkFillModal({ employees, shifts, leaves, year, month, onApply, onClose }) {
  const dim = daysInMonth(year, month);
  const [empIds, setEmpIds] = useState(() => new Set(employees.map((e) => e.id)));
  const [from, setFrom] = useState(1); const [to, setTo] = useState(dim);
  const [dows, setDows] = useState(() => new Set([0, 1, 2, 3, 4, 5, 6]));
  const [code, setCode] = useState("__default");
  const mode = "";
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const toggle = (set, setter, v) => { const n = new Set(set); n.has(v) ? n.delete(v) : n.add(v); setter(n); };
  return (
    <Modal title="เติมตารางหลายช่องพร้อมกัน" onClose={onClose} wide>
      <div className="form-grid">
        <Field label="ใส่ค่า">
          <select value={code} onChange={(e) => setCode(e.target.value)}>
            <option value="__default">วันทำงาน (D)</option>
            <optgroup label="วันทำงาน">{shifts.map((s) => <option key={s.code} value={"S:" + s.code}>{s.code} · {s.name}</option>)}</optgroup>
            <optgroup label="วันหยุด / ลา">{leaves.map((l) => <option key={l.code} value={"L:" + l.code}>{l.code} · {l.name}</option>)}</optgroup>
            <option value="__clear">ล้างช่อง (ว่าง)</option>
          </select>
        </Field>
        <Field label="ช่วงวันที่ในเดือนนี้">
          <div className="inline-row">
            <input type="number" min={1} max={dim} value={from} onChange={(e) => setFrom(+e.target.value)} style={{ width: 70 }} /> ถึง
            <input type="number" min={1} max={dim} value={to} onChange={(e) => setTo(+e.target.value)} style={{ width: 70 }} />
          </div>
        </Field>
      </div>
      <div className="field" style={{ marginTop: 10 }}><span>เฉพาะวัน</span>
        <div className="chip-row">{TH_DOW.map((d, i) => (
          <label key={i} className={"chip" + (dows.has(i) ? " chip-on" : "")}><input type="checkbox" checked={dows.has(i)} onChange={() => toggle(dows, setDows, i)} /> {d}</label>
        ))}</div>
      </div>
      <div className="field" style={{ marginTop: 10 }}><span>พนักงาน ({empIds.size}/{employees.length}) <button type="button" className="btn-link" onClick={() => setEmpIds(new Set(employees.map((e) => e.id)))}>เลือกทั้งหมด</button> <button type="button" className="btn-link" onClick={() => setEmpIds(new Set())}>ไม่เลือก</button></span>
        <div className="chip-row">{employees.map((e) => (
          <label key={e.id} className={"chip" + (empIds.has(e.id) ? " chip-on" : "")}><input type="checkbox" checked={empIds.has(e.id)} onChange={() => toggle(empIds, setEmpIds, e.id)} /> {e.nickname || e.emp_code}</label>
        ))}</div>
      </div>
      <label className="inline-check" style={{ marginTop: 10 }}><input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} /> เขียนทับช่องที่มีค่าอยู่แล้ว (ถ้าไม่ติ๊ก จะเติมเฉพาะช่องว่าง)</label>
      <div className="modal-foot">
        <button className="btn-ghost" onClick={onClose}>ยกเลิก</button>
        <button className="btn-primary" disabled={busy || !empIds.size} onClick={async () => { setBusy(true); await onApply({ empIds, from, to, dows, code, mode, overwrite }); setBusy(false); onClose(); }}><Wand2 size={15} /> เติมข้อมูล</button>
      </div>
    </Modal>
  );
}

export default function Roster({ app }) {
  const { employees, teams, statuses, shifts, leaves } = app.m;
  const can = app.perms.manageRoster;
  const [ym, setYm] = useState(() => todayIso().slice(0, 7));
  const [team, setTeam] = useState("");
  const [eq, setEq] = useState("");
  const [rows, setRows] = useState(new Map());
  const [loading, setLoading] = useState(false);
  const [bulk, setBulk] = useState(false);
  const [msg, setMsg] = useState(null);
  const [preview, setPreview] = useState(null);
  const [ask, setAsk] = useState(null);
  const [rules, setRules] = useState(null);
  const [hist, setHist] = useState([]);
  const [dayOpen, setDayOpen] = useState(null);
  const [empOpen, setEmpOpen] = useState(null);
  useEffect(() => { app.supabase.from("dayoff_rules").select("*").eq("id", 1).maybeSingle().then(({ data }) => setRules(data || null)); }, []);
  const [year, month] = ym.split("-").map(Number);
  const dim = daysInMonth(year, month);
  const dates = useMemo(() => Array.from({ length: dim }, (_, i) => isoDate(year, month, i + 1)), [year, month, dim]);
  const shiftBy = byKey(shifts, "code"), leaveBy = byKey(leaves, "code"), teamBy = byKey(teams, "code");
  const activeStatus = new Set(statuses.filter((s) => s.is_active).map((s) => s.name));

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await fetchAll(() => app.supabase.from("roster").select("*").gte("work_date", dates[0]).lte("work_date", dates[dim - 1]).order("id"));
    setLoading(false);
    if (error) { app.fail("โหลดตารางวันหยุดไม่สำเร็จ", error); return; }
    setRows(new Map((data || []).map((r) => [keyOf(r.work_date, r.employee_id), r])));
  }, [dates, dim]);
  useEffect(() => { load(); }, [load]);
  // ยอดขายรายวันย้อนหลัง (สำหรับประมาณยอด) ตั้งแต่ 12 สัปดาห์ก่อนเดือนนี้ถึงสิ้นเดือน
  useEffect(() => {
    const from = new Date(Date.parse(dates[0] + "T00:00:00Z") - DOW_DAYS * 86400000).toISOString().slice(0, 10);
    fetchAll(() => app.supabase.from("tls_daily").select("work_date,employee_id,team,sales").gte("work_date", from).lte("work_date", dates[dim - 1]).not("sales", "is", null).order("id"))
      .then(({ data }) => setHist((data || []).filter((r) => r.employee_id)));
  }, [dates, dim]);
  const fc = useMemo(() => (hist.length ? makeForecaster(hist) : null), [hist]);
  const actualMap = useMemo(() => new Map(hist.map((r) => [keyOf(r.work_date, r.employee_id), +r.sales])), [hist]);
  const actualOf = (empId, d) => actualMap.get(keyOf(d, empId)) ?? null;

  // employees shown: current staff of the team + anyone who already has roster rows this month
  const hasRows = new Set([...rows.values()].map((r) => r.employee_id));
  const emps = employees.filter((e) => (!team || e.team === team) && (activeStatus.has(e.status) || hasRows.has(e.id)))
    .sort((a, b) => (a.team || "").localeCompare(b.team || "") || a.emp_code.localeCompare(b.emp_code));

  const writeCells = async (cells) => {   // cells: [{work_date, employee_id, value}] value: "S:CODE" | "L:CODE" | ""
    const ups = [], dels = [];
    for (const c of cells) {
      if (!c.value) dels.push(c);
      else ups.push({ work_date: c.work_date, employee_id: c.employee_id, ...parseVal(c.value), updated_at: new Date().toISOString() });
    }
    for (const part of chunk(ups, 500)) {
      const { error } = await app.supabase.from("roster").upsert(part, { onConflict: "work_date,employee_id" });
      if (error) { app.fail("บันทึกตารางวันหยุดไม่สำเร็จ", error); await load(); return false; }
    }
    const byEmp = new Map();
    dels.forEach((d) => { if (!byEmp.has(d.employee_id)) byEmp.set(d.employee_id, []); byEmp.get(d.employee_id).push(d.work_date); });
    for (const [eid, ds] of byEmp) {
      const { error } = await app.supabase.from("roster").delete().eq("employee_id", eid).in("work_date", ds);
      if (error) { app.fail("ล้างช่องไม่สำเร็จ", error); await load(); return false; }
    }
    return true;
  };

  const setCell = async (date, emp, value) => {
    const k = keyOf(date, emp.id);
    const prev = rows.get(k);
    const next = new Map(rows);
    if (value) { const pv = parseVal(value); next.set(k, { work_date: date, employee_id: emp.id, ...pv, work_mode: pv.shift_code ? pv.work_mode || shiftBy[pv.shift_code]?.default_work_mode || "OFFICE" : null }); }
    else next.delete(k);
    setRows(next);
    const ok = await writeCells([{ work_date: date, employee_id: emp.id, value }]);
    if (!ok && prev) setRows((m) => new Map(m).set(k, prev));
  };

  const applyBulk = async ({ empIds, from, to, dows, code, mode, overwrite }) => {
    const cells = [];
    for (const e of emps) {
      if (!empIds.has(e.id)) continue;
      for (let d = Math.max(1, from); d <= Math.min(dim, to); d++) {
        const date = isoDate(year, month, d);
        if (!dows.has(dowOf(date))) continue;
        const cur = rows.get(keyOf(date, e.id));
        if (cur && !overwrite) continue;
        let value = code === "__clear" ? "" : code === "__default" ? ((e.default_shift || shifts.find((x) => x.active)?.code) ? "S:" + (e.default_shift || shifts.find((x) => x.active)?.code) : null) : code;
        if (value && value.startsWith("S:") && mode) value += "|" + mode;
        if (value === null || (!cur && value === "")) continue;
        cells.push({ work_date: date, employee_id: e.id, value });
      }
    }
    if (!cells.length) { app.flash("ไม่มีช่องที่ต้องเปลี่ยน"); return; }
    if (await writeCells(cells)) app.flash(`อัปเดต ${cells.length} ช่องแล้ว`);
    await load();
  };

  const exportXlsx = () => {
    const aoa = buildRosterAoa({ year, month, employees: emps, rosterByKey: rows, teamName: (c) => teamBy[c]?.name || c || "", shiftDefaults: Object.fromEntries(shifts.map((s) => [s.code, s.default_work_mode || "OFFICE"])) });
    const legend = [["รหัส", "ความหมาย"], ...shifts.map((s) => [s.code, s.name]), ...leaves.map((l) => [l.code, l.name]), [], ["(ช่องว่าง)", "ล้างช่องนั้นในระบบ"]];
    downloadXlsx(`ตารางวันหยุด_${ym}.xlsx`, [
      { name: `ตารางวันหยุด ${ym}`, aoa, widths: [12, 10, 22, 8, ...dates.map(() => 5)] },
      { name: "รหัสที่ใช้ได้", aoa: legend, widths: [12, 44, 14, 18] },
    ]);
  };
  const importXlsx = async (file) => {
    try {
      let aoa = sheetAoa(await readWorkbook(file));
      const shiftCodes = shifts.map((s) => s.code), leaveCodes = leaves.map((l) => l.code);
      // ไฟล์ตารางวันหยุดของหัวหน้า (MASTER Schedule): แปลงเป็นรูปแบบของระบบ · W = วันทำงาน
      const master = convertMasterSchedule(aoa, shifts.find((x) => x.active !== false)?.code || "D");
      if (master) {
        const fileYm = `${master.year}-${String(master.month).padStart(2, "0")}`;
        if (fileYm !== ym) { setYm(fileYm); app.flash(`ไฟล์นี้เป็นตารางเดือน ${fmtMonth(master.year, master.month)} สลับไปเดือนนั้นแล้ว กด "นำเข้า" อีกครั้ง`); return; }
        aoa = master.aoa;
      }
      const items = scanRoster(aoa, { shiftCodes, leaveCodes });
      if (!items.length) { showPreview(file, aoa, shiftCodes, leaveCodes); return; }
      setAsk({
        items,
        lists: { code: { label: "วันทำงาน / วันหยุด / ลา", hasCode: true,
          create: [["leave_off", "เพิ่มเป็นวันหยุด (ไม่นับเป็นวันลา)"], ["leave", "เพิ่มเป็นการลา"], ["shift", "เพิ่มเป็นรหัสวันทำงาน"]],
          options: [...shifts.map((x) => ({ value: x.code, label: x.name })), ...leaves.map((x) => ({ value: x.code, label: x.name }))] } },
        onConfirm: async (dec) => {
          const r = await applyDecisions(app.supabase, dec);
          if (r.error) return errText(r.error);
          if (r.created.length) await app.reload("shifts", "leaves");
          const [a, b] = await Promise.all([app.supabase.from("shift_types").select("code"), app.supabase.from("leave_types").select("code")]);
          setAsk(null);
          showPreview(file, remapRoster(aoa, r.maps.code || new Map()), (a.data || []).map((x) => x.code), (b.data || []).map((x) => x.code));
          return null;
        },
      });
    } catch (e) { app.fail("อ่านไฟล์ไม่สำเร็จ", e); }
  };
  const showPreview = (file, aoa, shiftCodes, leaveCodes) => {
    const res = parseRosterAoa(aoa, { year, month, employeesByCode: new Map(employees.map((e) => [e.emp_code, e])), shiftCodes, leaveCodes });
    const clears = res.clears.filter((c) => rows.has(keyOf(c.work_date, c.employee_id)));
    const cells = [...res.changes.map((c) => ({ ...c, value: c.shift_code ? "S:" + c.shift_code + (c.work_mode ? "|" + c.work_mode : "") : "L:" + c.leave_code })), ...clears.map((c) => ({ ...c, value: "" }))];
    const empById = byKey(employees);
    const per = new Map();
    const modeOf = (c) => c.work_mode || shiftBy[c.shift_code]?.default_work_mode || "OFFICE";
    res.changes.forEach((c) => { const x = per.get(c.employee_id) || { w: 0, h: 0, o: 0 }; if (c.shift_code) { x.w++; if (modeOf(c) === "WFH") x.h++; } else x.o++; per.set(c.employee_id, x); });
    setPreview({
      title: `ตรวจสอบก่อนนำเข้าตารางวันหยุด — ${fmtMonth(year, month)}`, file: file.name,
      stats: [
        { label: "ช่องที่จะบันทึก", value: res.changes.length, tone: "good" },
        { label: "ช่องที่จะล้าง (ในไฟล์เว้นว่าง)", value: clears.length, tone: clears.length ? "warn" : "" },
        { label: "พนักงาน", value: per.size },
        ...(res.errors.length ? [{ label: "ช่องที่ข้าม", value: res.errors.length, tone: "bad" }] : []),
      ],
      hint: `ไฟล์จะถูกนำเข้าเป็นเดือน ${fmtMonth(year, month)} ตามเดือนที่เลือกอยู่บนหน้าจอ — ถ้าไฟล์เป็นเดือนอื่น ให้กดยกเลิก เปลี่ยนเดือนก่อนแล้วนำเข้าใหม่`,
      columns: [{ key: "c", label: "รหัส" }, { key: "n", label: "ชื่อเล่น" }, { key: "w", label: "วันทำงาน" }, { key: "o", label: "วันหยุด/ลา" }],
      rows: [...per.entries()].map(([id, x]) => ({ c: empById[id]?.emp_code, n: empById[id]?.nickname, w: x.w, s: x.w - x.h, h: x.h, o: x.o })),
      errors: res.errors,
      okLabel: `ยืนยันนำเข้า ${cells.length} ช่อง`,
      onConfirm: async () => { const ok = await writeCells(cells); await load(); if (ok) app.flash(`นำเข้าตารางวันหยุด ${cells.length} ช่องแล้ว`); return ok ? null : "บันทึกไม่สำเร็จ"; },
    });
  };

  const modeOfRow = (r) => (r?.shift_code ? r.work_mode || shiftBy[r.shift_code]?.default_work_mode || "OFFICE" : null);
  const valueOf = (r) => (r ? (r.shift_code ? "S:" + r.shift_code + "|" + modeOfRow(r) + (r.half_leave_code ? "|" + r.half_leave_code : "") : "L:" + r.leave_code) : "");
  const halfLeaves = leaves.filter((l) => l.allow_half && l.active && !l.is_day_off);
  const colorOf = (r) => (r ? (r.shift_code ? shiftBy[r.shift_code]?.color : leaveBy[r.leave_code]?.color) : null);
  const shiftMonth = (n) => { const d = new Date(Date.UTC(year, month - 1 + n, 1)); setYm(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`); };
  const today = todayIso();

  // กติกาวันหยุด: นับเฉพาะรหัสที่ไม่ได้ยกเว้น (ลาป่วย ลาคลอด ฯลฯ ไม่นับ)
  const counted = (r) => !!r?.leave_code && !leaveBy[r.leave_code]?.rule_exempt;
  const away = new Map(); // date|team -> count
  employees.forEach((e) => dates.forEach((d) => { if (counted(rows.get(keyOf(d, e.id)))) { const k = d + "|" + (e.team || ""); away.set(k, (away.get(k) || 0) + 1); } }));
  const offCount = (e) => dates.filter((d) => rows.get(keyOf(d, e.id))?.leave_code === "OFF").length;
  const cellIssues = (d, e, r) => {
    if (!rules || !counted(r)) return [];
    const out = [], iso = dowOf(d) || 7;
    if ((rules.blocked_weekdays || []).includes(iso)) out.push("วันในสัปดาห์ที่ห้ามหยุด");
    if ((rules.blocked_dates || []).includes(d)) out.push("วันห้ามหยุด");
    const n = away.get(d + "|" + (e.team || "")) || 0;
    if (rules.max_away_team_day != null && n > rules.max_away_team_day) out.push(`ทีม ${e.team || "-"} หยุด/ลาพร้อมกัน ${n} คน (กำหนด ${rules.max_away_team_day})`);
    return out;
  };
  const overOff = (e) => rules?.max_off_month != null && offCount(e) > rules.max_off_month;
  const issueCount = rules ? emps.reduce((a, e) => a + dates.filter((d) => cellIssues(d, e, rows.get(keyOf(d, e.id))).length).length + (overOff(e) ? 1 : 0), 0) : 0;
  const ruleText = rules ? [
    rules.max_off_month != null && `OFF ไม่เกิน ${rules.max_off_month} วัน/คน/เดือน`,
    rules.max_away_team_day != null && `หยุด/ลาพร้อมกันไม่เกิน ${rules.max_away_team_day} คน/ทีม/วัน`,
    (rules.blocked_weekdays || []).length && `ห้ามหยุดวัน${rules.blocked_weekdays.map((x) => TH_DOW[x % 7]).join(" ")}`,
    (rules.blocked_dates || []).length && `วันห้ามหยุด ${rules.blocked_dates.length} วัน`,
  ].filter(Boolean) : [];

  // กราฟสถิติ: เห็นตามสิทธิ์ในบทบาท (ตั้งค่าได้ที่ ผู้ดูแลระบบ > บทบาทและสิทธิ์)
  const showStats = !!app.perms.viewRosterStats;
  const shownEmps = emps.filter((e) => matchEmp(e, eq)); // แถวที่เห็นในตาราง (ตัวเลขท้ายตารางนับจากแถวเหล่านี้)
  const allEmps = employees.filter((e) => activeStatus.has(e.status) || hasRows.has(e.id));
  const st = useRosterStats({ enabled: showStats, supabase: app.supabase, year, month, dates, rows, emps, allEmps, leaves, leaveBy, teams, rules, cellIssues, overOff, team, keyOf, fail: app.fail });
  const teamLabel = team ? `ทีม ${teamBy[team]?.name || team}` : "ทุกทีม";

  return (
    <section>
      <PageHead title="ตารางวันหยุด" sub="ช่องว่างคือวันทำงาน กดที่ช่องเพื่อเลือกวันหยุดหรือการลา ระบบบันทึกทันที">
        <button className="btn-secondary" onClick={exportXlsx}><Download size={15} /> ส่งออก Excel</button>
        {can && <><FileButton label="นำเข้า Excel" icon={Upload} accept=".xlsx,.xls" onFile={importXlsx} />
          <button className="btn-primary" onClick={() => setBulk(true)}><Wand2 size={15} /> เติมหลายช่อง</button></>}
      </PageHead>
      {msg && <div className={msg.bad ? "banner-warn" : "banner-ok"} onClick={() => setMsg(null)} style={{ cursor: "pointer" }}>{msg.text} (คลิกเพื่อปิด)</div>}
      {preview && <ImportPreviewModal p={preview} onClose={() => setPreview(null)} />}
      {ask && <NewItemsModal {...ask} suggestFn={suggest} onClose={() => setAsk(null)} />}
      <div className="filter-bar card">
        <div className="inline-row">
          <button className="icon-btn" aria-label="เดือนก่อน" onClick={() => shiftMonth(-1)}><ChevronLeft size={16} /></button>
          <input type="month" value={ym} onChange={(e) => e.target.value && setYm(e.target.value)} />
          <button className="icon-btn" aria-label="เดือนถัดไป" onClick={() => shiftMonth(1)}><ChevronRight size={16} /></button>
          <strong style={{ marginLeft: 6 }}>{fmtMonth(year, month)}</strong>
        </div>
        <Field label="ค้นหาพนักงาน"><input aria-label="search roster" value={eq} onChange={(e) => setEq(e.target.value)} placeholder="ชื่อเล่น ชื่อ หรือรหัส" style={{ width: 170 }} /></Field>
        <Field label="ทีม"><select value={team} onChange={(e) => setTeam(e.target.value)}><option value="">ทุกทีม</option>{teams.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select></Field>
        <div className="legend">
                    {leaves.filter((l) => l.active).map((l) => <CodeChip key={l.code} code={l.code} color={l.color} title={l.name} small />)}
                    {shiftBy.WO && <CodeChip code="WO" color={shiftBy.WO.color || "#C9EFE4"} title={shiftBy.WO.name || "ทำงานในวันหยุด"} small />}
                    {halfLeaves.length > 0 && <CodeChip code={"½" + halfLeaves[0].code} color="#FFF1CC" title="ลาครึ่งวัน (ทำงานอีกครึ่งวัน)" small />}
        </div>
      </div>
      {ruleText.length > 0 && (
        <div className={issueCount ? "banner-warn" : "banner-ok"}>
          {issueCount ? <><AlertTriangle size={14} /> ผิดกติกาวันหยุด {issueCount} จุด (ช่องที่มีกรอบแดง) · </> : "ตารางเดือนนี้ไม่ผิดกติกา · "}
          กติกา: {ruleText.join(" · ")} <span className="muted small">(แก้ได้ที่เมนู ตั้งค่า ลา / ทีม)</span>
        </div>
      )}
      {showStats && <RosterStatsTop st={st} teamLabel={teamLabel} monthLabel={fmtMonth(year, month)} />}
      <div className="card no-pad" style={{ opacity: loading ? 0.6 : 1 }}>
        <div className="rgrid-wrap">
          <table className="rgrid">
            <thead>
              <tr>
                <th className="rg-name">พนักงาน</th>
                {dates.map((d) => <th key={d} className={"rg-day rg-click" + ([0, 6].includes(dowOf(d)) ? " wkend" : "") + (d === today ? " today" : "")} onClick={() => setDayOpen(d)} title="ดูว่าใครมาทำงาน และยอดคาดการณ์"><div>{+d.slice(8)}</div><div className="rg-dow">{TH_DOW[dowOf(d)]}</div></th>)}
                <th className="rg-sum">ทำงาน</th><th className="rg-sum">หยุด</th><th className="rg-sum">ลา</th>
              </tr>
            </thead>
            <tbody>
              {emps.filter((e) => matchEmp(e, eq)).map((e, i, arr) => {
                let w = 0, off = 0, lv = 0;
                const newTeam = i === 0 || arr[i - 1].team !== e.team;
                const teamSize = newTeam ? arr.filter((x) => x.team === e.team).length : 0;
                return [
                  newTeam && (
                    <tr key={"t" + (e.team || "")} className="rg-team"><td className="rg-name" style={{ "--c": teamBy[e.team]?.color || "#98A2B3" }}>{teamBy[e.team]?.name || "ไม่มีทีม"} <span className="muted small">({teamSize} คน)</span></td><td colSpan={dates.length + 3} /></tr>
                  ),
                  <tr key={e.id}>
                    <td className="rg-name rg-click" onClick={() => setEmpOpen(e)} title="ดูวันลาและผลกระทบต่อยอดขาย"><strong>{e.nickname || e.first_name}</strong> <span className="muted small mono">{e.emp_code}</span></td>
                    {dates.map((d) => {
                      const r = rows.get(keyOf(d, e.id));
                      if (r?.shift_code) w++; else if (r?.leave_code) (leaveBy[r.leave_code]?.is_day_off ? off++ : lv++);
                      const c = colorOf(r);
                      const v = valueOf(r);
                      const iss = cellIssues(d, e, r);
                      return (
                        <td key={d} className={"rg-cell" + ([0, 6].includes(dowOf(d)) ? " wkend" : "") + (d === today ? " today" : "") + (r?.leave_code ? (leaveBy[r.leave_code]?.is_day_off ? " rg-off" : " rg-leave") : r?.shift_code ? " rg-work" + (r.shift_code === "WO" ? " rg-wo" : "") + (r.half_leave_code ? " rg-half" : "") : "") + (iss.length ? " rule-bad" : "")} title={iss.length ? iss.join("\n") : leaveBy[r?.leave_code]?.name || shiftBy[r?.shift_code]?.name} style={r?.leave_code && c && !leaveBy[r.leave_code]?.is_day_off ? { background: c, color: contrastText(c) } : r?.shift_code === "WO" && c ? { background: c, color: contrastText(c) } : undefined}>
                          {can ? (
                            <>
                            {/* ช่องปฏิทินแสดงแค่ตัวย่อ แต่รายการตอนเลือกแสดงชื่อเต็ม (select โปร่งใสวางทับตัวย่อ) */}
                            <span className="rg-code" aria-hidden="true">{r ? (r.shift_code ? r.shift_code + (r.half_leave_code ? " ½" + r.half_leave_code : "") : r.leave_code) : ""}</span>
                            <select className="rg-pick" aria-label={`${e.emp_code} ${d}`} title={r ? (r.shift_code ? `${r.shift_code} · ${shiftBy[r.shift_code]?.name || ""}${r.half_leave_code ? ` + ${leaveBy[r.half_leave_code]?.name || r.half_leave_code}ครึ่งวัน` : ""}` : `${r.leave_code} · ${leaveBy[r.leave_code]?.name || ""}`) : "ว่าง = วันทำงานปกติ"} value={v} onChange={(ev) => setCell(d, e, ev.target.value)}>
                              <option value="">— ว่าง (วันทำงานปกติ)</option>
                              <optgroup label="วันทำงาน (กะ)">{shifts.filter((s) => s.active || v.startsWith("S:" + s.code + "|")).map((s) => <option key={s.code} value={"S:" + s.code + "|" + (s.default_work_mode || "OFFICE")}>{s.code} · {s.name}</option>)}</optgroup>
                              <optgroup label="วันหยุด / ลา">{leaves.filter((l) => l.active || v === "L:" + l.code).map((l) => <option key={l.code} value={"L:" + l.code}>{l.code} · {l.name}</option>)}</optgroup>
                              {(() => { const sc = r?.shift_code && r.shift_code !== "WO" ? r.shift_code : shifts.find((s) => s.active && s.code !== "WO")?.code; const base = sc ? "S:" + sc + "|" + (r?.shift_code === sc ? modeOfRow(r) : shiftBy[sc]?.default_work_mode || "OFFICE") : null;
                                const opts = halfLeaves.map((l) => base && <option key={"h" + l.code} value={base + "|" + l.code}>½{l.code} · {l.name}ครึ่งวัน (ทำงานกะ {sc} อีกครึ่งวัน)</option>);
                                if (r?.half_leave_code && !halfLeaves.some((l) => v === base + "|" + l.code)) opts.push(<option key="hcur" value={v}>½{r.half_leave_code} · {leaveBy[r.half_leave_code]?.name || r.half_leave_code}ครึ่งวัน</option>);
                                return opts.some(Boolean) ? <optgroup label="ลาครึ่งวัน">{opts}</optgroup> : null; })()}
                            </select>
                            </>
                          ) : <span>{r ? (r.shift_code ? r.shift_code + (r.half_leave_code ? " ½" + r.half_leave_code : "") : r.leave_code) : ""}</span>}
                        </td>
                      );
                    })}
                    <td className="rg-sum muted">{w}</td><td className={"rg-sum" + (overOff(e) ? " rule-bad" : "")} title={overOff(e) ? `OFF เกินกำหนด ${rules.max_off_month} วัน` : undefined}>{off}</td><td className="rg-sum">{lv}</td>
                  </tr>,
                ];
              })}
            </tbody>
            <tfoot>
              {/* แถวนับคนต่อกะ: กะหลักแสดงเสมอ · กะอื่น (เช่น WO ทำงานในวันหยุด) แสดงเฉพาะเดือนที่มี · ชื่อแถวบอกกะชัดเจน */}
              {shifts.filter((s) => s.active).filter((s, i, all) => i === 0 || all.length === 1 || shownEmps.some((e) => dates.some((d) => rows.get(keyOf(d, e.id))?.shift_code === s.code))).map((s, i, shown) => (
                <tr key={s.code}>
                  <td className="rg-name"><span className="muted small">{shown.length > 1 ? `${s.code === "WO" ? "ทำงานในวันหยุด" : "คนทำงาน"} (${s.code})` : "คนทำงาน"}</span></td>
                  {dates.map((d) => <td key={d} className="rg-count">{shownEmps.filter((e) => rows.get(keyOf(d, e.id))?.shift_code === s.code).length || ""}</td>)}
                  <td colSpan={3} />
                </tr>
              ))}
              <tr>
                <td className="rg-name"><span className="muted small">หยุด / ลา</span></td>
                {dates.map((d) => <td key={d} className="rg-count">{shownEmps.filter((e) => rows.get(keyOf(d, e.id))?.leave_code).length || ""}</td>)}
                <td colSpan={3} />
              </tr>
            </tfoot>
          </table>
        </div>
        {!emps.length && <p className="muted small" style={{ padding: 16 }}>ยังไม่มีพนักงานในทีมนี้ — เพิ่มที่เมนู "พนักงาน"</p>}
      </div>
      {showStats && <RosterStatsDeep st={st} leaveBy={leaveBy} />}
      {dayOpen && <DayPanel date={dayOpen} emps={emps} rows={rows} keyOf={keyOf} leaveBy={leaveBy} teamBy={teamBy} fc={fc} actualOf={actualOf} onClose={() => setDayOpen(null)} />}
      {empOpen && <PersonPanel emp={empOpen} dates={dates} rows={rows} keyOf={keyOf} leaveBy={leaveBy} teamBy={teamBy} fc={fc} actualOf={actualOf} onClose={() => setEmpOpen(null)} />}
      {bulk && <BulkFillModal employees={emps} shifts={shifts.filter((s) => s.active)} leaves={leaves.filter((l) => l.active)} year={year} month={month} onApply={applyBulk} onClose={() => setBulk(false)} />}
    </section>
  );
}
