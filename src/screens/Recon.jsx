import { useState, useEffect, useCallback, Fragment } from "react";
import { Download, CheckCircle2, ChevronDown, ChevronRight } from "lucide-react";
import { Field, PageHead, Kpi, Seg, CodeChip, SortTable } from "../ui";
import { byKey, thb, todayIso, monthStart, fmtDate, fmtDateDow } from "../lib/helpers";
import { downloadXlsx } from "../lib/io";
import { fetchAll } from "../lib/db";

export const PAGE_STATUS = {
  OK: { label: "ตรง", color: "#2F6F5E" },
  BC_MORE: { label: "BC มากกว่า", color: "#B2730D" },
  FB_MORE: { label: "เพจมากกว่า", color: "#8B5E83" },
  FB_ONLY: { label: "มีแต่ยอดเพจ", color: "#C1443B" },
  BC_ONLY: { label: "มีแต่ยอด BC", color: "#3E5C9A" },
};
const PERSON_KIND = {
  SOLD_ON_LEAVE: { label: "มียอดขายในวันหยุด/ลา", color: "#C1443B" },
  SOLD_NO_ROSTER: { label: "มียอดขาย แต่ไม่มีในตารางกะ", color: "#B2730D" },
  ASSIGNED_ON_LEAVE: { label: "ถูกจัดเพจในวันหยุด/ลา", color: "#8B5E83" },
};

function ReviewCells({ app, can, item, reasons, onSaved }) {
  const [note, setNote] = useState(item.note || "");
  const [reason, setReason] = useState(item.reason_code || "");
  useEffect(() => setNote(item.note || ""), [item.note]);
  useEffect(() => setReason(item.reason_code || ""), [item.reason_code]);
  const save = async (patch) => {
    const row = { key: item.key, kind: item.kindKey, work_date: item.work_date, page_id: item.page_id || null, employee_id: item.employee_id || null,
      reason_code: item.reason_code || null, note: item.note || null, reviewed_at: new Date().toISOString(), ...patch };
    const { error } = await app.supabase.from("recon_reviews").upsert(row, { onConflict: "key" });
    if (error) { app.fail("บันทึกไม่สำเร็จ", error); return; }
    onSaved(item.key, row);
  };
  if (!can) return <><td>{reasons[item.reason_code]?.name || ""}</td><td>{item.note || ""}</td></>;
  return (
    <>
      <td><select aria-label={`reason ${item.key}`} value={reason} onChange={(e) => { const v = e.target.value; if (v === reason) return; setReason(v); save({ reason_code: v || null }); }} style={{ minWidth: 150 }}>
        <option value="">— ยังไม่ตรวจ —</option>
        {Object.values(reasons).filter((r) => r.active || r.code === item.reason_code).map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}
      </select></td>
      <td><input aria-label={`note ${item.key}`} value={note} placeholder="หมายเหตุ" onChange={(e) => setNote(e.target.value)} onBlur={() => note !== (item.note || "") && save({ note: note || null })} style={{ minWidth: 140 }} /></td>
    </>
  );
}

function PageDetail({ app, row }) {
  const [d, setD] = useState(null);
  useEffect(() => { (async () => {
    const [s, a] = await Promise.all([
      app.supabase.from("sales_bc").select("employee_id, emp_code, raw_salesperson, sales").eq("work_date", row.work_date).eq("page_id", row.page_id),
      app.supabase.from("page_assignments").select("employee_id, created_at").eq("work_date", row.work_date).eq("page_id", row.page_id),
    ]);
    setD({ sales: s.data || [], plan: a.data || [] });
  })(); }, [row.work_date, row.page_id]);
  if (!d) return <span className="muted small">กำลังโหลด…</span>;
  const empBy = byKey(app.m.employees);
  const planned = new Set(d.plan.map((x) => x.employee_id));
  const ids = [...new Set([...d.sales.map((x) => x.employee_id), ...planned])];
  return (
    <div className="small" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      {ids.map((id) => {
        const amt = d.sales.filter((x) => x.employee_id === id).reduce((s, x) => s + Number(x.sales), 0);
        const e = empBy[id];
        return <span key={id || "x"} className="chip" style={{ cursor: "default" }}>{e ? `${e.nickname || e.emp_code}` : d.sales.find((x) => x.employee_id === id)?.raw_salesperson || "?"} · ฿{thb(amt)} {planned.has(id) ? "· จัดไว้" : planned.size ? "· ไม่ได้ถูกจัด" : ""}</span>;
      })}
      {!ids.length && <span className="muted">ไม่มียอด BC และไม่มีการจัดเพจ</span>}
    </div>
  );
}

export default function Recon({ app }) {
  const can = app.perms.manageSales;
  const [view, setView] = useState("page");
  const [from, setFrom] = useState(monthStart(todayIso()));
  const [to, setTo] = useState(todayIso());
  const [status, setStatus] = useState("open");
  const [q, setQ] = useState("");
  const [rows, setRows] = useState([]);
  const [people, setPeople] = useState([]);
  const [reasons, setReasons] = useState({});
  const [settings, setSettings] = useState({});
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(null);

  const load = useCallback(async () => {
    if (!from || !to || from > to) return;
    setLoading(true);
    const [p, e, r, s] = await Promise.all([
      fetchAll(() => app.supabase.rpc("recon_pages", { p_from: from, p_to: to })),
      fetchAll(() => app.supabase.rpc("recon_people", { p_from: from, p_to: to })),
      app.supabase.from("recon_reasons").select("*").order("sort_order"),
      app.supabase.from("analysis_settings").select("*"),
    ]);
    setLoading(false);
    if (p.error || e.error) { app.fail("โหลดข้อมูลกระทบยอดไม่สำเร็จ", p.error || e.error); return; }
    setRows((p.data || []).map((x) => ({ ...x, key: `P|${x.work_date}|${x.page_id}`, kindKey: "PAGE" })));
    setPeople((e.data || []).map((x) => ({ ...x, key: `E|${x.work_date}|${x.employee_id}|${x.kind}`, kindKey: x.kind })));
    setReasons(byKey(r.data || [], "code")); setSettings(Object.fromEntries((s.data || []).map((x) => [x.key, x])));
  }, [from, to]);
  useEffect(() => { load(); }, [load]);

  const onSaved = (key, row) => {
    const upd = (list) => list.map((x) => (x.key === key ? { ...x, reason_code: row.reason_code, note: row.note, reviewed_at: row.reviewed_at, reviewer: app.profile?.display_name } : x));
    setRows(upd); setPeople(upd);
  };
  const saveSetting = async (key, value) => {
    const { error } = await app.supabase.from("analysis_settings").update({ value: Number(value), updated_at: new Date().toISOString() }).eq("key", key);
    if (error) app.fail("บันทึกเกณฑ์ไม่สำเร็จ", error); else { app.flash("บันทึกเกณฑ์แล้ว"); load(); }
  };

  const fbTot = rows.reduce((s, r) => s + Number(r.fb_sales), 0), bcTot = rows.reduce((s, r) => s + Number(r.bc_sales), 0);
  const bad = rows.filter((r) => r.status !== "OK");
  const match = (r) => !q || (r.page_name || "").toLowerCase().includes(q.toLowerCase()) || (r.nickname || "").includes(q) || (r.emp_code || "").toLowerCase().includes(q.toLowerCase());
  const filt = (r, isPage) => (status === "ORD" ? isPage && r.status === "OK" && !!r.orders_diff : status === "all" ? true : status === "open" ? (isPage ? r.status !== "OK" : true) && !r.reason_code : status === "done" ? !!r.reason_code : isPage ? r.status === status : true);
  const shownPages = rows.filter((r) => filt(r, true) && match(r));
  const shownPeople = people.filter((r) => filt(r, false) && match(r));

  const exportXlsx = () => downloadXlsx(`กระทบยอด_${from}_${to}.xlsx`, [
    { name: "เพจ × วัน", widths: [12, 40, 8, 14, 14, 12, 8, 8, 8, 8, 14, 22, 30], aoa: [
      ["วันที่", "เพจ", "ทีม", "ยอดเพจ (JST)", "ยอด BC", "ผลต่าง (BC−เพจ)", "ลีด", "ออเดอร์เพจ", "ออเดอร์ BC", "ผลต่างออเดอร์", "คนขาย", "คนขายนอกแผน", "สถานะ", "สาเหตุ", "หมายเหตุ"],
      ...rows.map((r) => [r.work_date, r.page_name, r.team || "", Number(r.fb_sales), Number(r.bc_sales), Number(r.diff), Number(r.leads), Number(r.orders), r.bc_orders ?? "", r.orders_diff ?? "", r.sellers, r.sellers_off_plan, PAGE_STATUS[r.status]?.label, reasons[r.reason_code]?.name || "", r.note || ""]),
    ] },
    { name: "คน × วัน", widths: [12, 12, 10, 30, 10, 14, 22, 30], aoa: [
      ["วันที่", "รหัส", "ชื่อเล่น", "เรื่อง", "วันลา", "ยอด / จำนวนเพจ", "สาเหตุ", "หมายเหตุ"],
      ...people.map((r) => [r.work_date, r.emp_code, r.nickname, PERSON_KIND[r.kind]?.label, r.detail, Number(r.amount), reasons[r.reason_code]?.name || "", r.note || ""]),
    ] },
  ]);

  const tolPct = settings.recon_tol_pct?.value ?? 1, tolBaht = settings.recon_tol_baht?.value ?? 100;
  return (
    <section>
      <PageHead title="กระทบยอด" sub="เทียบยอดเพจ (ไฟล์รายงานเพจ/JST) กับยอด BC รายคน วันต่อวัน และตรวจความสอดคล้องกับตารางกะ / การจัดเพจ">
        <button className="btn-secondary" onClick={exportXlsx}><Download size={15} /> ส่งออก Excel</button>
      </PageHead>
      <div className="filter-bar card">
        <div className="field date-range-group"><span>ช่วงวันที่</span>
          <div className="date-range"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /><span className="date-range-sep">ถึง</span><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        </div>
        <Field label="แสดง"><select aria-label="status filter" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="open">ยังไม่ได้ตรวจ</option><option value="done">ตรวจแล้ว</option><option value="all">ทั้งหมด</option>
          {view === "page" && Object.entries(PAGE_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          {view === "page" && <option value="ORD">ยอดตรง แต่ออเดอร์ไม่ตรง</option>}
        </select></Field>
        <Field label="ค้นหา"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={view === "page" ? "ชื่อเพจ" : "ชื่อ / รหัส"} /></Field>
        <div className="small muted" style={{ alignSelf: "flex-end" }}>
          ถือว่า &quot;ตรง&quot; เมื่อต่างกันไม่เกิน{" "}
          {can ? <><input aria-label="tol pct" type="number" step="0.1" defaultValue={tolPct} key={"p" + tolPct} onBlur={(e) => +e.target.value !== +tolPct && saveSetting("recon_tol_pct", e.target.value)} style={{ width: 64 }} /> % หรือ <input aria-label="tol baht" type="number" defaultValue={tolBaht} key={"b" + tolBaht} onBlur={(e) => +e.target.value !== +tolBaht && saveSetting("recon_tol_baht", e.target.value)} style={{ width: 80 }} /> บาท</> : `${tolPct}% หรือ ${thb(tolBaht)} บาท`}
        </div>
      </div>
      <div className="kpi-row" style={{ opacity: loading ? 0.6 : 1 }}>
        <Kpi label="ยอดเพจ (JST) รวม" value={`฿${thb(fbTot)}`} sub="เฉพาะเพจที่จับคู่กับทะเบียนแล้ว" tone="jade" />
        <Kpi label="ยอด BC รวม" value={`฿${thb(bcTot)}`} sub={fbTot ? `ต่างจากยอดเพจ ${((bcTot - fbTot) / fbTot * 100).toFixed(2)}%` : ""} />
        <Kpi label="เพจ-วันที่ไม่ตรง" value={`${thb(bad.length)} / ${thb(rows.length)}`} sub={`ตรวจแล้ว ${thb(bad.filter((r) => r.reason_code).length)}`} tone="amber" />
        <Kpi label="เรื่องรายคนที่ต้องตรวจ" value={thb(people.length)} sub={`ตรวจแล้ว ${thb(people.filter((r) => r.reason_code).length)}`} />
      </div>
      <div className="card no-pad">
        <div style={{ padding: "14px 20px 6px" }}><Seg value={view} onChange={(v) => { setView(v); setStatus("open"); }} options={[{ value: "page", label: `เพจ × วัน (${shownPages.length})` }, { value: "person", label: `คน × วัน (${shownPeople.length})` }]} /></div>
        <div className="preview-scroll" style={{ maxHeight: 620 }}>
          {view === "page" ? (
            <SortTable className="tbl">
              <thead><tr><th></th><th>วันที่</th><th>เพจ</th><th className="num">ยอดเพจ</th><th className="num">ยอด BC</th><th className="num">ผลต่าง</th><th className="num">ออเดอร์เพจ</th><th className="num">ออเดอร์ BC</th><th className="num">ลีด</th><th className="num">คนขาย</th><th>สถานะ</th><th>สาเหตุ</th><th>หมายเหตุ</th></tr></thead>
              <tbody>{shownPages.slice(0, 500).map((r) => (
                <Fragment key={r.key}>
                <tr>
                  <td><button className="icon-btn" aria-label={`detail ${r.key}`} onClick={() => setOpen(open === r.key ? null : r.key)}>{open === r.key ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button></td>
                  <td className="nowrap">{fmtDateDow(r.work_date)}</td>
                  <td>{r.page_name}</td>
                  <td className="num">{thb(r.fb_sales)}</td><td className="num">{thb(r.bc_sales)}</td>
                  <td className="num" style={{ color: Number(r.diff) > 0 ? "#B2730D" : Number(r.diff) < 0 ? "#8B5E83" : undefined }}>{Number(r.diff) > 0 ? "+" : ""}{thb(r.diff)}</td>
                  <td className="num">{thb(r.orders)}</td>
                  <td className="num" style={{ color: r.orders_diff ? "#B2730D" : undefined }} title={r.orders_diff ? `ต่างจากเพจ ${r.orders_diff > 0 ? "+" : ""}${r.orders_diff}` : undefined}>{r.bc_orders == null ? "–" : thb(r.bc_orders)}{r.orders_diff ? <span className="small"> ({r.orders_diff > 0 ? "+" : ""}{r.orders_diff})</span> : ""}</td>
                  <td className="num">{thb(r.leads)}</td>
                  <td className="num">{r.sellers}{r.sellers_off_plan ? <span title="คนที่ขายแต่ไม่ได้ถูกจัดให้ดูแลเพจนี้" style={{ color: "#C1443B" }}> ({r.sellers_off_plan} นอกแผน)</span> : ""}</td>
                  <td><CodeChip code={PAGE_STATUS[r.status]?.label} color={PAGE_STATUS[r.status]?.color} small /></td>
                  <ReviewCells app={app} can={can} item={r} reasons={reasons} onSaved={onSaved} />
                </tr>,
                {open === r.key && <tr><td /><td colSpan={12}><PageDetail app={app} row={r} /></td></tr>}
                </Fragment>
              ))}</tbody>
            </SortTable>
          ) : (
            <SortTable className="tbl">
              <thead><tr><th>วันที่</th><th>พนักงาน</th><th>เรื่อง</th><th>ในตารางกะ</th><th className="num">ยอด / เพจ</th><th>สาเหตุ</th><th>หมายเหตุ</th></tr></thead>
              <tbody>{shownPeople.slice(0, 500).map((r) => (
                <tr key={r.key}>
                  <td className="nowrap">{fmtDateDow(r.work_date)}</td>
                  <td><strong>{r.nickname}</strong> <span className="muted small mono">{r.emp_code}</span></td>
                  <td><CodeChip code={PERSON_KIND[r.kind]?.label} color={PERSON_KIND[r.kind]?.color} small /></td>
                  <td>{r.detail || "–"}</td>
                  <td className="num">{r.kind === "ASSIGNED_ON_LEAVE" ? `${thb(r.amount)} เพจ` : `฿${thb(r.amount)}`}</td>
                  <ReviewCells app={app} can={can} item={r} reasons={reasons} onSaved={onSaved} />
                </tr>
              ))}</tbody>
            </SortTable>
          )}
          {(view === "page" ? shownPages : shownPeople).length > 500 && <p className="muted small" style={{ padding: 12 }}>แสดง 500 รายการแรก — กรองให้แคบลง หรือส่งออก Excel เพื่อดูทั้งหมด</p>}
          {!(view === "page" ? shownPages : shownPeople).length && <p className="muted small" style={{ padding: 16 }}><CheckCircle2 size={14} /> ไม่มีรายการตามเงื่อนไขนี้</p>}
        </div>
      </div>
      <p className="muted small">ชื่อเพจในไฟล์ที่ยังไม่ได้จับคู่กับทะเบียนเพจจะยังไม่อยู่ในหน้านี้ — จับคู่ได้ที่ &quot;ทะเบียนเพจ → ชื่อที่ยังไม่จับคู่&quot; · ช่วง {fmtDate(from)} – {fmtDate(to)}</p>
    </section>
  );
}

