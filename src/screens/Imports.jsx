import { useState, useEffect, useCallback } from "react";
import { Upload, FileSpreadsheet, Trash2, CheckCircle2, AlertTriangle, UserPlus, Store } from "lucide-react";
import { PageHead, FileButton, EmptyState, SortTable } from "../ui";
import { thb, fmtDate } from "../lib/helpers";
import { readWorkbook } from "../lib/io";
import { parseBcWorkbook, parseFbWorkbook, parseSalesperson, chunk, normName } from "../lib/parsers";
import { fetchAll } from "../lib/db";

const CHUNK = 1500;

function Progress({ value, label }) {
  return (
    <div style={{ margin: "10px 0" }}>
      <div className="progress"><span style={{ width: `${Math.round(value * 100)}%` }} /></div>
      <div className="muted small">{label}</div>
    </div>
  );
}

export default function Imports({ app }) {
  const can = app.perms.manageSales;
  const [batches, setBatches] = useState([]);
  const [aliases, setAliases] = useState(new Set());
  const [preview, setPreview] = useState(null);   // { kind, fileName, ... }
  const [progress, setProgress] = useState(null);
  const [result, setResult] = useState(null);
  const [unmatched, setUnmatched] = useState([]);
  const [working, setWorking] = useState(false);

  const refresh = useCallback(async () => {
    const [b, a, u] = await Promise.all([
      app.supabase.from("import_batches").select("*").order("created_at", { ascending: false }).limit(200),
      fetchAll(() => app.supabase.from("page_aliases").select("alias_norm").order("alias_norm")),
      fetchAll(() => app.supabase.rpc("unmatched_names")),
    ]);
    setBatches(b.data || []); setAliases(new Set((a.data || []).map((x) => x.alias_norm))); setUnmatched(u.data || []);
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  const empCodes = new Set(app.m.employees.map((e) => e.emp_code));

  const pickBc = async (file) => {
    setResult(null);
    try {
      const wb = await readWorkbook(file);
      const p = parseBcWorkbook(wb);
      if (!p.rows.length) { setPreview({ kind: "error", text: p.warnings.join(" | ") || "ไม่พบข้อมูลในไฟล์" }); return; }
      const people = new Map(); p.rows.forEach((r) => people.set(r.raw_salesperson, (people.get(r.raw_salesperson) || 0) + r.sales));
      const shops = new Map(); p.rows.forEach((r) => shops.set(r.raw_shop, (shops.get(r.raw_shop) || 0) + r.sales));
      const byDate = new Map(); p.rows.forEach((r) => { const x = byDate.get(r.work_date) || [0, 0]; x[0] += r.sales; x[1] += r.orders || 0; byDate.set(r.work_date, x); });
      setPreview({
        kind: "bc_sales", fileName: file.name, rows: p.rows, dates: p.dates, warnings: p.warnings,
        total: p.rows.reduce((s, r) => s + r.sales, 0), orders: p.hasOrders ? p.rows.reduce((s, r) => s + (r.orders || 0), 0) : null, people: people.size, shops: shops.size, byDate: [...byDate.entries()].sort(),
        newPeople: [...people.keys()].filter((sp) => !empCodes.has(parseSalesperson(sp).code)),
        newShops: [...shops.keys()].filter((s) => !aliases.has(normName(s))),
      });
    } catch (e) { setPreview({ kind: "error", text: `อ่านไฟล์ไม่สำเร็จ: ${e.message}` }); }
  };
  const pickFb = async (file) => {
    setResult(null);
    try {
      const wb = await readWorkbook(file);
      const p = parseFbWorkbook(wb);
      if (!p.days.length) { setPreview({ kind: "error", text: [...p.warnings, "ไม่พบชีตรายงานรายวัน (ต้องมีหัวตาราง \"ชื่อเพจ\" และวันที่ในหัวรายงาน)"].join(" | ") }); return; }
      const names = new Set(); p.days.forEach((d) => d.pages.forEach((x) => names.add(x.raw_page_name)));
      setPreview({
        kind: "page_report", fileName: file.name, days: p.days, warnings: p.warnings, skipped: p.skipped,
        dates: p.days.map((d) => d.date),
        newPages: [...names].filter((n) => !aliases.has(normName(n))),
      });
    } catch (e) { setPreview({ kind: "error", text: `อ่านไฟล์ไม่สำเร็จ: ${e.message}` }); }
  };

  const runImport = async () => {
    const p = preview; if (!p) return;
    setWorking(true); setProgress({ v: 0, label: "เริ่มนำเข้า…" });
    try {
      const { data: batch, error: e1 } = await app.supabase.rpc("import_begin", { p_kind: p.kind, p_file: p.fileName, p_dates: p.dates });
      if (e1) throw e1;
      const jobs = p.kind === "bc_sales"
        ? chunk(p.rows, CHUNK).map((rows) => ["sales_bc", rows])
        : [...chunk(p.days.flatMap((d) => d.pages), CHUNK).map((rows) => ["page_daily", rows]),
           ...chunk(p.days.flatMap((d) => d.campaigns), CHUNK).map((rows) => ["page_campaign_daily", rows]),
           ...chunk(p.days.flatMap((d) => d.hourly || []), CHUNK).map((rows) => ["page_hourly", rows])];
      for (let i = 0; i < jobs.length; i++) {
        const [table, rows] = jobs[i];
        const { error } = await app.supabase.rpc("import_rows", { p_batch: batch, p_table: table, p_rows: rows });
        if (error) throw error;
        setProgress({ v: (i + 1) / jobs.length, label: `ส่งข้อมูล ${i + 1}/${jobs.length} ชุด` });
      }
      const { data: res, error: e3 } = await app.supabase.rpc("import_finish", { p_batch: batch });
      if (e3) throw e3;
      setResult({ ...res, kind: p.kind, fileName: p.fileName });
      setPreview(null);
      await refresh();
    } catch (e) {
      app.fail("นำเข้าไม่สำเร็จ (ข้อมูลของวันที่เดียวกันอาจถูกนำเข้าไม่ครบ — นำเข้าไฟล์เดิมซ้ำได้ ระบบจะแทนที่ให้)", e);
    }
    setWorking(false); setProgress(null);
  };

  const createEmployees = async () => {
    const people = unmatched.filter((u) => u.kind === "bc_salesperson");
    if (!people.length) return;
    const teamCodes = new Set(app.m.teams.map((t) => t.code));
    const rows = people.map((u) => { const s = parseSalesperson(u.raw_name); return { emp_code: s.code, first_name: s.first, last_name: s.last, nickname: s.nickname, team: teamCodes.has(s.team) ? s.team : null }; })
      .filter((r) => r.emp_code);
    if (!window.confirm(`สร้างพนักงานใหม่ ${rows.length} คน จากชื่อในไฟล์ BC?\n${rows.slice(0, 12).map((r) => `${r.emp_code} ${r.nickname}`).join(", ")}${rows.length > 12 ? " …" : ""}`)) return;
    setWorking(true);
    const { error } = await app.supabase.from("employees").upsert(rows, { onConflict: "emp_code", ignoreDuplicates: true });
    setWorking(false);
    if (error) { app.fail("สร้างพนักงานไม่สำเร็จ", error); return; }
    await app.reload("employees"); await refresh(); app.flash(`สร้างพนักงาน ${rows.length} คนแล้ว ยอดขายถูกผูกกับพนักงานให้อัตโนมัติ`);
  };
  const createPages = async () => {
    const names = unmatched.filter((u) => u.kind === "fb_page" || u.kind === "bc_shop");
    if (!names.length) return;
    // JST shop names for Facebook pages
    const { data: jst } = await fetchAll(() => app.supabase.from("page_daily").select("raw_page_name,jst_shop").is("page_id", null).not("jst_shop", "is", null).order("id"));
    const jstBy = new Map((jst || []).map((r) => [normName(r.raw_page_name), r.jst_shop]));
    const seen = new Set(aliases); const rows = [];
    for (const u of names.sort((a, b) => (a.kind === "fb_page" ? 0 : 1) - (b.kind === "fb_page" ? 0 : 1))) {
      const k = normName(u.raw_name); if (!k || seen.has(k)) continue; seen.add(k);
      const j = jstBy.get(k);
      if (j && seen.has(normName(j))) { rows.push({ name: u.raw_name.trim() }); continue; }
      if (j) seen.add(normName(j));
      rows.push({ name: u.raw_name.replace(/\s+/g, " ").trim(), jst_name: j || null });
    }
    if (!window.confirm(`สร้างเพจใหม่ ${rows.length} เพจ จากชื่อที่ยังไม่อยู่ในทะเบียน?\n\nถ้าบางชื่อเป็นเพจเดียวกับที่มีอยู่แล้วแต่สะกดต่างกัน ให้ไปจับคู่เองที่ "ทะเบียนเพจ → ชื่อที่ยังไม่จับคู่" แทน`)) return;
    setWorking(true);
    for (const part of chunk(rows, 300)) {
      const { error } = await app.supabase.from("pages").upsert(part, { onConflict: "name", ignoreDuplicates: true });
      if (error) { app.fail("สร้างเพจไม่สำเร็จ", error); setWorking(false); return; }
    }
    setWorking(false);
    await app.reload("pages"); await refresh(); app.flash(`สร้างเพจ ${rows.length} เพจแล้ว`);
  };
  const delBatch = async (b) => {
    if (!window.confirm(`ลบข้อมูลที่นำเข้าจากไฟล์ "${b.file_name}" (${b.row_count} แถว, ${fmtDate(b.date_from)} – ${fmtDate(b.date_to)})?`)) return;
    const { error } = await app.supabase.rpc("import_delete", { p_batch: b.id });
    if (error) { app.fail("ลบไม่สำเร็จ", error); return; }
    await refresh(); app.flash("ลบข้อมูลที่นำเข้าแล้ว");
  };

  const nPeople = unmatched.filter((u) => u.kind === "bc_salesperson").length;
  const nPages = new Set(unmatched.filter((u) => u.kind !== "bc_salesperson").map((u) => normName(u.raw_name))).size;

  return (
    <section>
      <PageHead title="นำเข้ายอดขาย / ลีด" sub="นำเข้าไฟล์เดิมหรือวันที่ซ้ำได้ ระบบจะแทนที่ข้อมูลของวันที่นั้นให้ (ไม่นับซ้ำ)" />
      {!can && <div className="banner-warn">คุณดูได้อย่างเดียว — การนำเข้าต้องมีสิทธิ์ "นำเข้ายอดขายและลีด"</div>}
      <div className="grid-2">
        <div className="card">
          <h4><FileSpreadsheet size={16} style={{ verticalAlign: -3 }} /> ไฟล์ BC export (ยอดขายรายคน × รายเพจ)</h4>
          <p className="muted small">ไฟล์ .csv หรือ .xlsx ที่มีคอลัมน์ <code>Dim Salesperson Name</code>, <code>Shop Name</code> และคอลัมน์วันที่ (เช่น 01/11/2026 หรือคู่ "01/11/2026 ยอดขาย" + "01/11/2026 ออเดอร์") — รหัสหน้าชื่อ (SCM_0001/…) ใช้ผูกกับพนักงาน</p>
          {can && <FileButton label="เลือกไฟล์ BC" icon={Upload} accept=".csv,.xlsx,.xls" disabled={working} onFile={pickBc} />}
        </div>
        <div className="card">
          <h4><FileSpreadsheet size={16} style={{ verticalAlign: -3 }} /> รายงานเพจ Facebook (ลีด / ออเดอร์ / ยอดขายรายเพจ)</h4>
          <p className="muted small">ไฟล์ Sale Report ที่มี 1 ชีตต่อ 1 วัน (หัวรายงาน "วันที่ 1 พ.ย. 2569") — แถวที่ชื่อเพจว่างจะถูกนับเป็นแคมเปญของเพจด้านบนให้อัตโนมัติ ชีตอื่นที่ไม่ใช่รายงานรายวันจะถูกข้าม</p>
          {can && <FileButton label="เลือกไฟล์รายงานเพจ" icon={Upload} accept=".xlsx,.xls" disabled={working} onFile={pickFb} />}
        </div>
      </div>

      {preview?.kind === "error" && <div className="banner-error">{preview.text}</div>}
      {preview && preview.kind !== "error" && (
        <div className="card">
          <h4>ตรวจสอบก่อนนำเข้า — {preview.fileName}</h4>
          {preview.kind === "bc_sales" ? (
            <>
              <p>วันที่ {fmtDate(preview.dates[0])} – {fmtDate(preview.dates.at(-1))} ({preview.dates.length} วัน) · {thb(preview.rows.length)} แถว · พนักงาน {preview.people} คน · เพจ {preview.shops} เพจ · ยอดรวม <strong>฿{thb(preview.total, 2)}</strong>{preview.orders != null ? <> · ออเดอร์ <strong>{thb(preview.orders)}</strong> ใบ</> : <span className="muted"> · ไฟล์นี้ไม่มีคอลัมน์ออเดอร์ (% ปิดการขายรายคนของวันเหล่านี้จะเป็นค่าประมาณ)</span>}</p>
              <div className="preview-scroll" style={{ maxHeight: 220 }}>
                <SortTable className="tbl"><thead><tr><th>วันที่</th><th className="num">ยอดขาย</th>{preview.orders != null && <th className="num">ออเดอร์</th>}</tr></thead>
                  <tbody>{preview.byDate.map(([d, [s, o]]) => <tr key={d}><td>{fmtDate(d)}</td><td className="num">฿{thb(s, 2)}</td>{preview.orders != null && <td className="num">{thb(o)}</td>}</tr>)}</tbody></SortTable>
              </div>
              {preview.newPeople.length > 0 && <p className="small"><AlertTriangle size={13} style={{ verticalAlign: -2, color: "var(--amber)" }} /> พนักงานที่ยังไม่มีในระบบ {preview.newPeople.length} คน (นำเข้าได้ แล้วกด "สร้างพนักงานที่ยังไม่มี" ทีหลัง)</p>}
              {preview.newShops.length > 0 && <p className="small"><AlertTriangle size={13} style={{ verticalAlign: -2, color: "var(--amber)" }} /> ชื่อเพจที่ยังไม่อยู่ในทะเบียน {preview.newShops.length} ชื่อ</p>}
            </>
          ) : (
            <>
              <p>{preview.days.length} วัน ({fmtDate(preview.dates[0])} – {fmtDate(preview.dates.at(-1))}){preview.skipped.length ? ` · ข้ามชีต: ${preview.skipped.join(", ")}` : ""}
                {preview.days.some((d) => d.hourly?.length) ? <span> · <strong>มีลีดรายชั่วโมง</strong> ({preview.days.filter((d) => d.hourly?.length).length} วัน) — ระบบจะแบ่งลีดให้แต่ละคนตามเวลากะ</span> : <span className="muted"> · ไม่มีคอลัมน์เวลา (แบ่งลีดเท่ากัน)</span>}</p>
              <div className="preview-scroll" style={{ maxHeight: 300 }}>
                <SortTable className="tbl">
                  <thead><tr><th>วันที่</th><th>ชีต</th><th className="num">เพจ</th><th className="num">แคมเปญ</th><th className="num">ลีด</th><th className="num">ออเดอร์</th><th className="num">ยอดขาย</th><th>ตรงกับหัวรายงาน</th></tr></thead>
                  <tbody>{preview.days.map((d) => {
                    const h = d.headerTotals; const has = h.leads !== undefined || h.sales !== undefined;
                    const okH = !has || ((h.leads === undefined || h.leads === d.totals.leads) && (h.orders === undefined || h.orders === d.totals.orders) && (h.sales === undefined || Math.abs(h.sales - d.totals.sales) < 0.5));
                    return (
                      <tr key={d.date}>
                        <td>{fmtDate(d.date)}</td><td>{d.sheet}</td><td className="num">{d.pages.length}</td><td className="num">{d.campaigns.length}</td>
                        <td className="num">{thb(d.totals.leads)}</td><td className="num">{thb(d.totals.orders)}</td><td className="num">฿{thb(d.totals.sales, 2)}</td>
                        <td>{!has ? <span className="muted small">–</span> : okH ? <CheckCircle2 size={14} color="var(--jade)" /> : <span className="small" style={{ color: "var(--coral)" }}>ไม่ตรง (หัวรายงาน ลีด {thb(h.leads)} · ออเดอร์ {thb(h.orders)} · ฿{thb(h.sales, 2)})</span>}</td>
                      </tr>
                    );
                  })}</tbody>
                </SortTable>
              </div>
              {preview.warnings.map((w, i) => <p key={i} className="small" style={{ color: "var(--amber)" }}>{w}</p>)}
              {preview.newPages.length > 0 && <p className="small"><AlertTriangle size={13} style={{ verticalAlign: -2, color: "var(--amber)" }} /> ชื่อเพจที่ยังไม่อยู่ในทะเบียน {preview.newPages.length} ชื่อ</p>}
            </>
          )}
          <p className="muted small">ข้อมูลเดิมของวันที่ {preview.dates.length} วันนี้ (ถ้ามี) จะถูกแทนที่ด้วยไฟล์นี้</p>
          {progress && <Progress value={progress.v} label={progress.label} />}
          <div className="modal-foot" style={{ justifyContent: "flex-start" }}>
            <button className="btn-primary" disabled={working} onClick={runImport}><Upload size={15} /> ยืนยันนำเข้า</button>
            <button className="btn-ghost" disabled={working} onClick={() => setPreview(null)}>ยกเลิก</button>
          </div>
        </div>
      )}
      {result && (
        <div className="banner-ok">นำเข้า {result.fileName} แล้ว {thb(result.rows)} แถว
          {result.unmatched_employees > 0 && ` · พนักงานที่ยังไม่มีในระบบ ${result.unmatched_employees} คน`}{result.unmatched_pages > 0 && ` · ชื่อเพจที่ยังไม่จับคู่ ${result.unmatched_pages} ชื่อ`}</div>
      )}

      {(nPeople > 0 || nPages > 0) && (
        <div className="card">
          <h4>ข้อมูลที่ยังไม่ผูกกับพนักงาน / เพจ</h4>
          <p className="muted small">ยอดขายและลีดถูกเก็บไว้แล้ว แต่จะนับเข้ารายงานรายคน/รายเพจเมื่อผูกแล้วเท่านั้น สร้างใหม่ทั้งหมดจากที่นี่ หรือจับคู่ทีละชื่อที่ "ทะเบียนเพจ → ชื่อที่ยังไม่จับคู่"</p>
          <div className="chip-row">
            {nPeople > 0 && can && app.perms.manageEmployees && <button className="btn-secondary" disabled={working} onClick={createEmployees}><UserPlus size={15} /> สร้างพนักงานที่ยังไม่มี ({nPeople})</button>}
            {nPages > 0 && app.perms.managePages && <button className="btn-secondary" disabled={working} onClick={createPages}><Store size={15} /> สร้างเพจที่ยังไม่มี ({nPages})</button>}
            {nPages > 0 && <button className="btn-link" onClick={() => app.setTab("pages")}>ไปจับคู่ชื่อเพจเอง</button>}
          </div>
        </div>
      )}

      <div className="card no-pad">
        <div className="card-head-row" style={{ padding: "16px 20px 0" }}><h4>ไฟล์ที่นำเข้าแล้ว</h4></div>
        {batches.length ? (
          <div className="preview-scroll">
            <SortTable className="tbl">
              <thead><tr><th>นำเข้าเมื่อ</th><th>ประเภท</th><th>ไฟล์</th><th>ช่วงวันที่</th><th className="num">แถว</th><th>โดย</th><th></th></tr></thead>
              <tbody>{batches.map((b) => (
                <tr key={b.id}>
                  <td className="mono">{new Date(b.created_at).toLocaleString("th-TH")}</td>
                  <td>{b.kind === "bc_sales" ? "BC export" : "รายงานเพจ"}{b.status !== "done" && <span className="pill" style={{ marginLeft: 6, color: "var(--coral)" }}>ไม่สมบูรณ์</span>}</td>
                  <td>{b.file_name}</td><td>{fmtDate(b.date_from)} – {fmtDate(b.date_to)}</td><td className="num">{thb(b.row_count)}</td><td className="small">{b.created_by_email}</td>
                  <td className="row-actions">{can && <button className="icon-btn danger" aria-label="ลบ" onClick={() => delBatch(b)}><Trash2 size={14} /></button>}</td>
                </tr>
              ))}</tbody>
            </SortTable>
          </div>
        ) : <EmptyState icon={FileSpreadsheet} text="ยังไม่มีไฟล์ที่นำเข้า" />}
      </div>
    </section>
  );
}
