// TSM: จัดลีด — นำเข้ารายชื่อลีด แจกให้คนที่ทำงานวันนั้น ส่งออกเป็นไฟล์ และดูผลการโทร
import { useState, useEffect, useMemo } from "react";
import * as XLSX from "xlsx";
import { Upload, Shuffle, Save, Download, Lock, Unlock, Trash2 } from "lucide-react";
import { PageHead, FileButton, Kpi, Seg } from "../ui";
import { thb, fmtDateDow, todayIso } from "../lib/helpers";
import { fetchAll } from "../lib/db";
import { chunk } from "../lib/parsers";
import { downloadXlsx } from "../lib/io";
import { assignLeads, parseLeadSheet, funnel, OUTCOME_LABEL } from "../lib/leadAssign";

const money = (v) => `฿${thb(v || 0)}`;
const pctOf = (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : "–");

export default function LeadAssign({ app }) {
  const can = app.perms.managePages;
  const [date, setDate] = useState(todayIso());
  const [leads, setLeads] = useState([]);
  const [batches, setBatches] = useState([]);
  const [roster, setRoster] = useState([]);
  const [perf, setPerf] = useState(new Map());
  const [draft, setDraft] = useState(null);      // Map lead.id -> { employee_id, locked } (ยังไม่บันทึก)
  const [mode, setMode] = useState("equal");
  const [cap, setCap] = useState("");
  const [pending, setPending] = useState(null);  // ไฟล์ที่อ่านแล้ว รอยืนยัน
  const [busy, setBusy] = useState("");
  const [filter, setFilter] = useState("");

  const load = async () => {
    const from8 = new Date(Date.parse(date + "T00:00:00Z") - 56 * 86400000).toISOString().slice(0, 10);
    const [a, b, c, d] = await Promise.all([
      fetchAll(() => app.supabase.from("leads").select("*").eq("work_date", date).order("id")),
      app.supabase.from("lead_batches").select("*").eq("work_date", date).order("created_at"),
      fetchAll(() => app.supabase.from("roster").select("employee_id,shift_code,leave_code").eq("work_date", date).order("id")),
      fetchAll(() => app.supabase.from("tls_daily").select("employee_id,orders,answered").gte("work_date", from8).lt("work_date", date).order("id")),
    ]);
    setLeads(a.data || []); setBatches(b.data || []); setRoster(c.data || []); setDraft(null);
    const m = new Map(); (d.data || []).forEach((r) => { if (!r.employee_id) return; const x = m.get(r.employee_id) || { o: 0, a: 0 }; x.o += +r.orders || 0; x.a += +r.answered || 0; m.set(r.employee_id, x); });
    setPerf(new Map([...m].map(([k, x]) => [k, x.a ? x.o / x.a : 0])));
  };
  useEffect(() => { load(); }, [date]);

  const active = new Set(app.m.statuses.filter((s) => s.is_active).map((s) => s.name));
  const empBy = useMemo(() => new Map(app.m.employees.map((e) => [e.id, e])), [app.m.employees]);
  // คนที่ทำงานวันนั้นตามตารางวันหยุด (ถ้ายังไม่ลงตาราง = พนักงานทุกคนที่ทำงานอยู่)
  const working = useMemo(() => {
    const off = new Set(roster.filter((r) => r.leave_code).map((r) => r.employee_id)), on = new Set(roster.filter((r) => r.shift_code).map((r) => r.employee_id));
    return app.m.employees.filter((e) => active.has(e.status) && !off.has(e.id) && (on.size ? on.has(e.id) : true)).sort((a, b) => (a.team || "").localeCompare(b.team || "") || a.emp_code.localeCompare(b.emp_code));
  }, [roster, app.m.employees]);
  const cur = (l) => (draft?.get(l.id) ? { ...l, ...draft.get(l.id) } : l);
  const view = leads.map(cur);

  const pickFile = async (file) => {
    setBusy("กำลังอ่านไฟล์…");
    try {
      const buf = await file.arrayBuffer();
      const wb = /\.csv$/i.test(file.name) ? XLSX.read(new TextDecoder().decode(buf), { type: "string", raw: true }) : XLSX.read(buf, { type: "array" });
      // ใช้ชีตที่อ่านลีดได้มากที่สุด
      const best = wb.SheetNames.map((n) => ({ n, p: parseLeadSheet(XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: "" })) })).sort((a, b) => b.p.rows.length - a.p.rows.length)[0];
      if (!best?.p.rows.length) throw new Error(best?.p.fatal || "ไม่พบรายชื่อลีดในไฟล์");
      setPending({ file: file.name, sheet: best.n, ...best.p });
    } catch (e) { app.fail(`อ่านไฟล์ไม่สำเร็จ: ${e.message}`); }
    setBusy("");
  };
  const importLeads = async () => {
    setBusy("กำลังบันทึกลีด…");
    try {
      const { data: b, error } = await app.supabase.from("lead_batches").insert({ work_date: date, file_name: `${pending.file} (${pending.sheet})`, row_count: pending.rows.length, created_by_email: app.profile?.email }).select().single();
      if (error) throw error;
      for (const part of chunk(pending.rows.map((r) => ({ ...r, batch_id: b.id, work_date: date })), 500)) { const { error: e2 } = await app.supabase.from("leads").insert(part); if (e2) throw e2; }
      app.flash(`นำเข้าลีด ${thb(pending.rows.length)} รายการแล้ว`); setPending(null); await load();
    } catch (e) { app.fail("นำเข้าลีดไม่สำเร็จ", e); }
    setBusy("");
  };
  const delBatch = async (b) => {
    if (!window.confirm(`ลบลีดชุด "${b.file_name}" (${b.row_count} รายการ) รวมผลการโทรที่บันทึกแล้ว?`)) return;
    const { error } = await app.supabase.from("lead_batches").delete().eq("id", b.id);
    if (error) app.fail("ลบไม่สำเร็จ", error); else load();
  };

  const runAssign = () => {
    const people = working.map((e) => ({ id: e.id, weight: perf.get(e.id) || 0 }));
    const res = assignLeads(view.map((l) => ({ key: l.id, price: l.price, employee_id: l.employee_id, locked: l.locked || !!l.outcome })), people, { mode, cap: +cap || null });
    const d = new Map(draft || []);
    view.forEach((l) => { if (l.outcome) return; d.set(l.id, { employee_id: res.assign.get(l.id) || null, locked: l.locked }); });
    setDraft(d);
    if (res.unassigned) app.flash(`แจกแล้ว · เหลือ ${res.unassigned} ลีดที่เกินจำนวนสูงสุดต่อคน`);
  };
  const setOne = (l, patch) => { const d = new Map(draft || []); d.set(l.id, { employee_id: cur(l).employee_id, locked: cur(l).locked, ...patch }); setDraft(d); };
  const save = async () => {
    setBusy("กำลังบันทึก…");
    try {
      const groups = new Map();
      [...draft].forEach(([id, v]) => { const k = (v.employee_id || "") + "|" + v.locked; groups.set(k, [...(groups.get(k) || []), id]); });
      for (const [k, ids] of groups) {
        const [emp, lk] = k.split("|");
        for (const part of chunk(ids, 300)) { const { error } = await app.supabase.from("leads").update({ employee_id: emp || null, locked: lk === "true" }).in("id", part); if (error) throw error; }
      }
      app.flash("บันทึกการแจกลีดแล้ว"); await load();
    } catch (e) { app.fail("บันทึกไม่สำเร็จ", e); }
    setBusy("");
  };
  const exportXlsx = () => {
    const sheets = working.filter((e) => view.some((l) => l.employee_id === e.id)).map((e) => ({
      name: `${e.emp_code} ${e.nickname || ""}`.slice(0, 31), widths: [18, 20, 16, 32, 10, 22, 40, 12],
      aoa: [["หมายเลขคำสั่งซื้อภายใน", "รหัสพนักงาน", "รหัสสินค้า", "ชื่อสินค้า", "ราคา", "เหตุผลการโทร", "หมายเหตุจากผู้ขาย", "ยอดขาย"],
        ...view.filter((l) => l.employee_id === e.id).map((l) => [l.order_no || "", `${e.emp_code} ${e.nickname || ""}`, l.product_code || "", l.product_name || "", l.price ?? "", OUTCOME_LABEL[l.outcome] || "", l.outcome_note || "", l.sale_amount ?? ""])],
    }));
    if (!sheets.length) { app.flash("ยังไม่มีลีดที่แจกแล้ว"); return; }
    downloadXlsx(`ลีด_${date}.xlsx`, sheets);
  };

  const perPerson = working.map((e) => ({ e, ...funnel(view.filter((l) => l.employee_id === e.id)), conv: perf.get(e.id) }));
  const unassigned = view.filter((l) => !l.employee_id).length;
  const total = funnel(view);
  const shown = view.filter((l) => !filter || (filter === "none" ? !l.employee_id : l.employee_id === filter)).slice(0, 400);

  return (
    <section>
      <PageHead title="จัดลีด" sub="นำเข้ารายชื่อลีดของวัน แจกให้คนที่ทำงานวันนั้น แล้วส่งออกเป็นไฟล์หรือให้พนักงานบันทึกผลในแอป">
        <button className="btn-secondary" onClick={exportXlsx}><Download size={15} /> ส่งออก Excel (แยกชีตรายคน)</button>
        {can && <FileButton label="นำเข้าลีด" icon={Upload} accept=".xlsx,.xls,.csv" disabled={!!busy} onFile={pickFile} />}
      </PageHead>
      <div className="filter-bar card">
        <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /><strong>{fmtDateDow(date)}</strong>
        <span className="muted small">ทำงานวันนี้ {working.length} คน{roster.length ? " (ตามตารางวันหยุด)" : " (ยังไม่ลงตาราง ใช้พนักงานทุกคน)"}</span>
        {busy && <span className="muted small">{busy}</span>}
      </div>

      {pending && <div className="card">
        <h4>ตรวจก่อนนำเข้า — {pending.file}</h4>
        <p>ชีต "{pending.sheet}" · <b>{thb(pending.rows.length)}</b> ลีด · คอลัมน์ที่อ่านได้: {pending.columns.join(", ")}{pending.dups ? ` · เลขออเดอร์ซ้ำ ${pending.dups} รายการ (นำเข้าทั้งหมด)` : ""}</p>
        <div className="modal-foot" style={{ justifyContent: "flex-start" }}><button className="btn-primary" disabled={!!busy} onClick={importLeads}><Upload size={15} /> นำเข้าเป็นลีดของวันที่ {fmtDateDow(date)}</button><button className="btn-ghost" onClick={() => setPending(null)}>ยกเลิก</button></div>
      </div>}

      <div className="kpi-row">
        <Kpi label="ลีดทั้งหมด" value={thb(total.leads)} sub={`ยังไม่ได้แจก ${thb(unassigned)} · มูลค่าออเดอร์เดิม ${money(total.value)}`} />
        <Kpi label="โทรแล้ว" value={pctOf(total.called, total.leads)} sub={`${thb(total.called)} ลีด`} />
        <Kpi label="ติดต่อได้" value={pctOf(total.contact, total.called)} sub={`${thb(total.contact)} จากที่โทร`} />
        <Kpi label="ขายได้" value={`${thb(total.sold)} ลีด · ${money(total.sales)}`} sub={`ปิดได้ ${pctOf(total.sold, total.contact)} ของที่ติดต่อได้`} tone="jade" />
      </div>

      {can && leads.length > 0 && <div className="card">
        <h4>แจกลีด</h4>
        <div className="inline-row" style={{ gap: 12, flexWrap: "wrap" }}>
          <Seg value={mode} onChange={setMode} options={[{ value: "equal", label: "เท่ากันทุกคน" }, { value: "perf", label: "ตามผลงาน 8 สัปดาห์" }]} />
          <label className="inline-row" style={{ gap: 6 }}>สูงสุดต่อคน <input type="number" min={0} value={cap} onChange={(e) => setCap(e.target.value)} placeholder="ไม่จำกัด" style={{ width: 100 }} /></label>
          <button className="btn-secondary" onClick={runAssign}><Shuffle size={15} /> แจกลีด</button>
          <button className="btn-primary" disabled={!draft?.size || !!busy} onClick={save}><Save size={15} /> บันทึก{draft?.size ? ` (${draft.size})` : ""}</button>
        </div>
        <p className="muted small">ลีดราคาสูงถูกกระจายให้ทุกคนเท่า ๆ กัน · "ตามผลงาน" ให้ลีดมากขึ้นกับคนที่ Conversion สูง (ไม่ต่ำกว่าครึ่งและไม่เกิน 1.5 เท่าของค่าเฉลี่ย) · ลีดที่ล็อก หรือบันทึกผลแล้ว จะไม่ถูกย้าย</p>
      </div>}

      <div className="card no-pad"><table className="tbl">
        <thead><tr><th>พนักงาน</th><th className="num">Conversion 8 สัปดาห์</th><th className="num">ลีด</th><th className="num">มูลค่าออเดอร์เดิม</th><th className="num">โทรแล้ว</th><th className="num">ติดต่อได้</th><th className="num">ขายได้</th><th className="num">ยอดขาย</th></tr></thead>
        <tbody>{perPerson.map((p) => <tr key={p.e.id} className="rg-click" onClick={() => setFilter(filter === p.e.id ? "" : p.e.id)} style={filter === p.e.id ? { background: "#EEF7F4" } : undefined}>
          <td><b>{p.e.nickname}</b> <span className="muted small">{p.e.emp_code}</span></td><td className="num">{p.conv ? `${(p.conv * 100).toFixed(1)}%` : "–"}</td>
          <td className="num"><b>{thb(p.leads)}</b></td><td className="num">{money(p.value)}</td><td className="num">{p.leads ? pctOf(p.called, p.leads) : "–"}</td><td className="num">{thb(p.contact)}</td><td className="num">{thb(p.sold)}</td><td className="num">{money(p.sales)}</td></tr>)}</tbody>
      </table></div>

      {leads.length > 0 && <div className="card no-pad">
        <div className="inline-row" style={{ padding: "14px 20px 0", gap: 10 }}><h4 style={{ margin: 0 }}>รายการลีด</h4>
          <select value={filter} onChange={(e) => setFilter(e.target.value)}><option value="">ทุกคน</option><option value="none">ยังไม่ได้แจก</option>{working.map((e) => <option key={e.id} value={e.id}>{e.nickname} {e.emp_code}</option>)}</select>
          <span className="muted small">แสดง {shown.length} รายการแรก</span></div>
        <div className="preview-scroll" style={{ maxHeight: 520 }}><table className="tbl">
          <thead><tr><th>#</th><th>ออเดอร์เดิม</th><th>สินค้า</th><th className="num">ราคา</th><th>พนักงาน</th><th></th><th>ผลการโทร</th><th className="num">ยอดขาย</th></tr></thead>
          <tbody>{shown.map((l) => <tr key={l.id} className={draft?.has(l.id) ? "row-dirty" : ""}><td className="muted">{l.seq}</td><td className="mono">{l.order_no}</td><td>{l.product_name} <span className="muted small">{l.product_code}</span></td><td className="num">{l.price != null ? money(l.price) : ""}</td>
            <td>{can && !l.outcome ? <select value={l.employee_id || ""} onChange={(e) => setOne(l, { employee_id: e.target.value || null, locked: true })}><option value="">— ยังไม่แจก —</option>{working.map((e) => <option key={e.id} value={e.id}>{e.nickname}</option>)}</select> : empBy.get(l.employee_id)?.nickname || "–"}</td>
            <td>{can && !l.outcome && <button className="icon-btn" title={l.locked ? "ปลดล็อก (แจกใหม่ได้)" : "ล็อกไว้กับคนนี้"} onClick={() => setOne(l, { locked: !l.locked })}>{l.locked ? <Lock size={13} /> : <Unlock size={13} color="#98A2B3" />}</button>}</td>
            <td>{OUTCOME_LABEL[l.outcome] || <span className="muted">–</span>}</td><td className="num">{l.sale_amount ? money(l.sale_amount) : ""}</td></tr>)}</tbody>
        </table></div>
      </div>}
      {!leads.length && !pending && <div className="card muted">ยังไม่มีลีดของวันนี้ — กด "นำเข้าลีด" แล้วเลือกไฟล์ Excel/CSV ที่มีคอลัมน์ เช่น หมายเลขคำสั่งซื้อ, รหัสสินค้า, ชื่อสินค้า, ราคา, เบอร์โทร</div>}
      {batches.length > 0 && <p className="muted small">ไฟล์ลีดของวันนี้: {batches.map((b) => <span key={b.id} style={{ marginRight: 10 }}>{b.file_name} ({thb(b.row_count)}){can && <button className="icon-btn danger" aria-label="ลบชุดลีด" onClick={() => delBatch(b)}><Trash2 size={12} /></button>}</span>)}</p>}
    </section>
  );
}
