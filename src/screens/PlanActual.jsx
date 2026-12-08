import { useState, useEffect, useMemo, Fragment } from "react";
import { Download, GitCompareArrows } from "lucide-react";
import { Field, PageHead, EmptyState, SearchSelect, SortTable } from "../ui";
import { byKey, thb, pct, todayIso, addDays, fmtDate, fmtDateDow, empLabel } from "../lib/helpers";
import { downloadXlsx } from "../lib/io";
import { fetchAll } from "../lib/db";

// Plan = page assignments made by the Supervisor; actual = BC sales by person x page.
// Shows where the two disagree, e.g. an admin selling on a page that was given to someone else.
export default function PlanActual({ app }) {
  const { employees, pages } = app.m;
  const [from, setFrom] = useState(addDays(todayIso(), -7));
  const [to, setTo] = useState(addDays(todayIso(), -1));
  const [emp, setEmp] = useState("");
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(null);
  const [retro, setRetro] = useState(null);
  const [runs, setRuns] = useState([]);
  const empBy = byKey(employees), pageBy = byKey(pages);

  useEffect(() => {
    if (!from || !to || from > to) return;
    (async () => {
      setLoading(true);
      const [{ data, error }, st, rr] = await Promise.all([
        fetchAll(() => app.supabase.rpc("plan_vs_actual", { p_from: from, p_to: to, p_employee: emp || null })),
        app.supabase.rpc("assignment_plan_stats", { p_from: from, p_to: to }),
        app.supabase.rpc("assign_run_results", { p_from: from, p_to: to }),
      ]);
      setRetro(st.data?.[0] || null);
      setRuns(rr.data || []);
      setLoading(false);
      if (error) { app.fail("โหลดข้อมูลไม่สำเร็จ", error); return; }
      setRows(data || []);
    })();
  }, [from, to, emp]);

  const summary = useMemo(() => {
    const m = new Map();
    for (const r of rows) {
      const s = m.get(r.employee_id) || { employee_id: r.employee_id, planned: 0, plannedSold: 0, plannedNoSale: 0, offPlan: 0, salesOn: 0, salesOff: 0 };
      const sales = Number(r.sales) || 0;
      if (r.assigned) { s.planned++; if (sales > 0) { s.plannedSold++; s.salesOn += sales; } else s.plannedNoSale++; }
      else { s.offPlan++; s.salesOff += sales; }
      m.set(r.employee_id, s);
    }
    return [...m.values()].sort((a, b) => (b.salesOn + b.salesOff) - (a.salesOn + a.salesOff));
  }, [rows]);
  const tot = summary.reduce((t, s) => ({ on: t.on + s.salesOn, off: t.off + s.salesOff, planned: t.planned + s.planned }), { on: 0, off: 0, planned: 0 });
  const detail = (eid) => rows.filter((r) => r.employee_id === eid).sort((a, b) => a.work_date.localeCompare(b.work_date) || Number(b.sales) - Number(a.sales));

  const exportXlsx = () => downloadXlsx(`แผนเทียบยอดจริง_${from}_${to}.xlsx`, [
    { name: "สรุปรายคน", widths: [12, 10, 12, 14, 14, 14, 14, 14], aoa: [["รหัสพนักงาน", "ชื่อเล่น", "เพจ-วันที่ได้รับ", "ได้รับและมียอด", "ได้รับแต่ไม่มียอด", "ขายนอกแผน (เพจ-วัน)", "ยอดตามแผน", "ยอดนอกแผน"],
      ...summary.map((s) => [empBy[s.employee_id]?.emp_code || "", empBy[s.employee_id]?.nickname || "", s.planned, s.plannedSold, s.plannedNoSale, s.offPlan, s.salesOn, s.salesOff])] },
    { name: "รายละเอียด", widths: [12, 12, 10, 44, 12, 12], aoa: [["วันที่", "รหัสพนักงาน", "ชื่อเล่น", "เพจ", "ตามแผน", "ยอดขาย"],
      ...rows.map((r) => [r.work_date, empBy[r.employee_id]?.emp_code || "", empBy[r.employee_id]?.nickname || "", pageBy[r.page_id]?.name || "", r.assigned ? "ใช่" : "ไม่ใช่", Number(r.sales)])] },
  ]);
  const empOptions = employees.map((e) => ({ value: e.id, label: empLabel(e), search: [e.emp_code, e.nickname, e.first_name, e.last_name].join(" ") }));

  return (
    <section>
      <PageHead title="แผน vs ยอดจริง" sub="เทียบการจัดเพจของ Supervisor กับยอดขายจริงในไฟล์ BC ว่าแต่ละคนขายบนเพจที่ได้รับมอบหมายหรือไม่">
        <button className="btn-secondary" onClick={exportXlsx}><Download size={15} /> ส่งออก Excel</button>
      </PageHead>
      {retro?.retro > 0 && <div className="banner-warn">การจัดเพจในช่วงนี้ {retro.retro.toLocaleString()} จาก {retro.total.toLocaleString()} รายการ ถูกบันทึกหลังวันทำงาน (เช่น สร้างย้อนหลังจากยอด BC) — ใช้ดูว่าใครทำเพจไหนได้ แต่ไม่ควรใช้วัดว่าแผนของ Supervisor แม่นแค่ไหน · หน้า &quot;วิเคราะห์ผลงาน&quot; นับ % ตามแผนเฉพาะการจัดที่ทำไว้ล่วงหน้า</div>}
      <div className="filter-bar card">
        <div className="field date-range-group"><span>ช่วงวันที่</span>
          <div className="date-range"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /><span className="date-range-sep">ถึง</span><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        </div>
        <Field label="พนักงาน" plain><SearchSelect value={emp} onChange={setEmp} options={empOptions} emptyLabel="ทุกคน" ariaLabel="พนักงาน" /></Field>
      </div>
      <div className="card" style={{ opacity: loading ? 0.6 : 1 }}>
        <p style={{ margin: 0 }}>ยอดขายบนเพจที่ได้รับมอบหมาย <strong>฿{thb(tot.on)}</strong> ({pct(tot.on, tot.on + tot.off)}) · ยอดขายบนเพจที่ไม่ได้รับมอบหมาย <strong>฿{thb(tot.off)}</strong></p>
        {tot.planned === 0 && rows.length > 0 && <p className="muted small">ช่วงนี้ยังไม่มีการจัดเพจ — ยอดทั้งหมดจึงเป็น "นอกแผน"</p>}
      </div>
      <div className="card no-pad">
        {summary.length ? (
          <div className="preview-scroll">
            <SortTable className="tbl clickable">
              <thead><tr><th>พนักงาน</th><th className="num">เพจ-วันที่ได้รับ</th><th className="num">ได้รับ + มียอด</th><th className="num">ได้รับ แต่ไม่มียอด</th><th className="num">ขายนอกแผน</th><th className="num">ยอดตามแผน</th><th className="num">ยอดนอกแผน</th><th className="num">% ตามแผน</th></tr></thead>
              <tbody>{summary.map((s) => (
                <Fragment key={s.employee_id}>
                  <tr onClick={() => setOpen(open === s.employee_id ? null : s.employee_id)}>
                    <td><strong>{empBy[s.employee_id]?.nickname || "?"}</strong> <span className="muted small mono">{empBy[s.employee_id]?.emp_code}</span></td>
                    <td className="num">{s.planned}</td><td className="num">{s.plannedSold}</td><td className="num">{s.plannedNoSale}</td><td className="num">{s.offPlan}</td>
                    <td className="num">฿{thb(s.salesOn)}</td><td className="num">฿{thb(s.salesOff)}</td><td className="num">{pct(s.salesOn, s.salesOn + s.salesOff, 0)}</td>
                  </tr>
                  {open === s.employee_id && (
                    <tr><td colSpan={8} style={{ background: "#FAF9F5" }}>
                      <SortTable className="tbl inner">
                        <thead><tr><th>วันที่</th><th>เพจ</th><th>สถานะ</th><th className="num">ยอดขาย</th></tr></thead>
                        <tbody>{detail(s.employee_id).map((r, i) => (
                          <tr key={i}>
                            <td>{fmtDateDow(r.work_date)}</td><td>{pageBy[r.page_id]?.name || "?"}</td>
                            <td>{r.assigned ? (Number(r.sales) > 0 ? <span className="pill" style={{ color: "var(--jade)" }}>ตามแผน</span> : <span className="pill" style={{ color: "var(--amber)" }}>ได้รับแต่ไม่มียอด</span>) : <span className="pill" style={{ color: "var(--coral)" }}>นอกแผน</span>}</td>
                            <td className="num">฿{thb(r.sales)}</td>
                          </tr>
                        ))}</tbody>
                      </SortTable>
                    </td></tr>
                  )}
                </Fragment>
              ))}</tbody>
            </SortTable>
          </div>
        ) : <EmptyState icon={GitCompareArrows} text={loading ? "กำลังโหลด…" : `ไม่มีการจัดเพจหรือยอดขายช่วง ${fmtDate(from)} – ${fmtDate(to)}`} />}
      </div>
      {runs.length > 0 && (
        <div className="card">
          <h4>แผนที่บันทึกจากการจัดอัตโนมัติ — คาดการณ์ vs ยอดจริง</h4>
          <p className="muted small" style={{ marginTop: 0 }}>ยอดจริง = ยอด BC บนเพจในขอบเขตของแผน ในวันที่มีข้อมูลแล้ว · คาดการณ์เทียบเฉพาะจำนวนวันเท่ากัน</p>
          <div className="tbl-wrap">
            <SortTable className="tbl">
              <thead><tr><th>บันทึกเมื่อ</th><th>วิธี</th><th>ช่วง</th><th>ทีม</th><th className="num">เพจ</th><th className="num">คาดการณ์</th><th className="num">ยอดจริง</th><th className="num">จริง ÷ คาดการณ์</th><th>หมายเหตุ</th></tr></thead>
              <tbody>{runs.map((r) => {
                const f = r.forecast || {}; const days = Number(f.days) || 1; const dd = Math.min(days, Number(r.data_days) || 0);
                const exp = (Number(f.sales) || 0) * dd / days, lo = (Number(f.lo) || 0) * dd / days, hi = (Number(f.hi) || 0) * dd / days;
                const act = Number(r.actual_sales) || 0;
                const inRange = dd > 0 && act >= lo && act <= hi;
                return (
                  <tr key={r.id}>
                    <td>{new Date(r.created_at).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" })}<div className="muted small">{r.created_by || ""}</div></td>
                    <td>{r.method}<div className="muted small">{r.mode === "logic" ? "ลอจิกพื้นฐาน" : r.mode === "formula" ? "สูตรผสม" : r.mode}</div></td>
                    <td>{fmtDate(r.date_from)} – {fmtDate(r.date_to)}</td><td>{r.team || "ทุกทีม"}</td><td className="num">{r.pages}</td>
                    <td className="num">{dd ? <>฿{thb(exp)}<div className="muted small">฿{thb(lo)}–{thb(hi)}</div></> : "–"}</td>
                    <td className="num">{dd ? `฿${thb(act)}` : "–"}<div className="muted small">{dd}/{days} วัน</div></td>
                    <td className="num" style={{ color: !dd ? undefined : inRange ? "var(--jade)" : "var(--amber)" }}>{dd && exp ? `${Math.round((act / exp) * 100)}%` : "–"}</td>
                    <td className="small">{!dd ? "ยังไม่มียอดจริง" : inRange ? "อยู่ในช่วงคาดการณ์" : act > hi ? "สูงกว่าคาด" : "ต่ำกว่าคาด"}{r.replaced ? " · มีแผนใหม่ทับบางส่วน" : ""}</td>
                  </tr>
                );
              })}</tbody>
            </SortTable>
          </div>
        </div>
      )}
    </section>
  );
}
