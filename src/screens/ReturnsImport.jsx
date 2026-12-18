// นำเข้าข้อมูลตีกลับรายเดือนจาก BC (การ์ดในหน้า นำเข้าข้อมูล)
import { useState, useMemo } from "react";
import { findHeader, statusSummary, aggregate, ROLE_LABEL } from "../lib/bcReturns";
import * as XLSX from "xlsx";
import { Upload, Download } from "lucide-react";
import { errText, todayIso } from "../lib/helpers";

const pick = (hs, re) => hs.findIndex((h) => re.test(String(h || "").replace(/\s+/g, "")));
export function ReturnsImport({ supabase, flash, fail }) {
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(false);
  const read = async (f) => {
    const wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
    const aoa = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: "" });
    const hi = aoa.findIndex((r) => pick(r, /รหัส|salesperson|emp/i) >= 0);
    if (hi < 0) { fail("ไม่พบคอลัมน์รหัสพนักงาน (หัวคอลัมน์ต้องมีคำว่า รหัส หรือ Salesperson)"); return; }
    const h = aoa[hi], ci = pick(h, /รหัส|salesperson|emp/i), oi = pick(h, /ออเดอร์ทั้งหมด|ออเดอร์|orders?|total/i), ri = pick(h, /ตีกลับ|return/i);
    if (oi < 0 || ri < 0) { fail("ไม่พบคอลัมน์ ออเดอร์ / ตีกลับ"); return; }
    const out = aoa.slice(hi + 1).map((r) => ({ emp_code: String(r[ci] || "").trim().split(/\s/)[0], orders: Number(r[oi]) || 0, returned: Number(r[ri]) || 0 })).filter((r) => r.emp_code);
    setRows(out);
  };
  const template = () => {
    const ws = XLSX.utils.aoa_to_sheet([["รหัสพนักงาน", "ออเดอร์ทั้งหมด", "ตีกลับ"], ["CTLS_0001", 120, 9]]);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "ตีกลับ"); XLSX.writeFile(wb, "TSM-template-ตีกลับ.xlsx");
  };
  const commit = async () => {
    setBusy(true); const { data, error } = await supabase.rpc("returns_import", { p_month: month + "-01", p_rows: rows }); setBusy(false);
    if (error) { fail("นำเข้าไม่สำเร็จ: " + errText(error)); return; }
    flash(`นำเข้าแล้ว ${data.saved} คน${data.unknown?.length ? ` · ไม่พบรหัส: ${data.unknown.join(", ")}` : ""}`); setRows(null);
  };
  return (
    <div className="card"><h4>นำเข้าข้อมูลตีกลับจาก BC</h4>
      <p className="muted small">นับตามจำนวนออเดอร์ (Document Type = Order ไม่นับเอกสาร SR… ตัดออเดอร์ยกเลิกออกจากตัวหาร) ตามเดือนของ Order Date · นำเข้าซ้ำ = แทนที่ข้อมูลเดือนนั้น</p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
        <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label="เดือน" />
        <label className="btn-secondary" style={{ cursor: "pointer" }}><Upload size={15} /> เลือกไฟล์<input type="file" accept=".xlsx,.xls,.csv" hidden onChange={(e) => e.target.files[0] && read(e.target.files[0])} /></label>
        <button className="btn-ghost" onClick={template}><Download size={14} /> ไฟล์ตัวอย่าง</button>
      </div>
      {rows && <>
        <table className="rp-tbl"><thead><tr><th>รหัสพนักงาน</th><th className="num">ออเดอร์</th><th className="num">ตีกลับ</th><th className="num">อัตรา</th></tr></thead>
          <tbody>{rows.slice(0, 200).map((r, i) => <tr key={i}><td>{r.emp_code}</td><td className="num">{r.orders}</td><td className="num">{r.returned}</td><td className="num">{r.orders ? ((r.returned / r.orders) * 100).toFixed(1) + "%" : "–"}</td></tr>)}</tbody></table>
        <button className="btn-primary" style={{ marginTop: 10 }} disabled={busy} onClick={commit}>นำเข้า {rows.length} คน ของเดือน {month}</button>
      </>}
    </div>
  );
}

// ---- v1.33.0 นำเข้าตีกลับรายวัน: ไฟล์ Sales Lines จาก BC (Open in Excel) ----
const COL_LABEL = { docType: "Document Type", docNo: "Document No.", orderDate: "Order Date (วันที่นับ)", status: "Order Management Status", emp: "รหัสพนักงานขาย", amount: "ยอดเงิน (รวม VAT)" };
export function ReturnsDailyImport({ supabase, flash, fail }) {
  const [aoa, setAoa] = useState(null);
  const [H, setH] = useState(null);
  const [sts, setSts] = useState([]);
  const [dmy, setDmy] = useState(true);
  const [busy, setBusy] = useState(false);
  const read = async (f) => {
    const wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
    const a = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: "", raw: true });
    const h = findHeader(a);
    if (!h) { fail("ไม่พบหัวคอลัมน์ Document No. / Order Date / Order Management Status ในไฟล์นี้"); return; }
    setAoa(a); setH(h); setSts(statusSummary(a, h));
  };
  const setCol = (k, v) => { const h = { ...H, idx: { ...H.idx, [k]: +v } }; setH(h); if (k === "status" || k === "docNo") setSts(statusSummary(aoa, h)); };
  const agg = useMemo(() => (aoa && H ? aggregate(aoa, H, { roles: new Map(sts.map((s) => [s.status, s.role])), dmy }) : null), [aoa, H, sts, dmy]);
  const byEmp = useMemo(() => { const m = new Map(); for (const r of agg?.rows || []) { const o = m.get(r.emp_code) || { emp: r.emp_code, sold: 0, ret: 0, sa: 0, ra: 0, pe: 0, pa: 0, ca: 0, cn: 0 }; o.sold += r.sold_orders; o.ret += r.returned_orders; o.sa += r.sold_amount; o.ra += r.returned_amount; o.pe += r.pending_orders; o.pa += r.pending_amount; o.cn += r.cancelled_orders; o.ca += r.cancelled_amount; m.set(r.emp_code, o); } return [...m.values()].sort((a, b) => b.sold - a.sold); }, [agg]);
  const setRole = (s, role) => setSts((xs) => xs.map((x) => (x.status === s ? { ...x, role } : x)));
  const tot = useMemo(() => byEmp.reduce((t, r) => ({ sold: t.sold + r.sold, ret: t.ret + r.ret, sa: t.sa + r.sa, ra: t.ra + r.ra, pe: t.pe + r.pe, pa: t.pa + r.pa, cn: t.cn + r.cn, ca: t.ca + r.ca }), { sold: 0, ret: 0, sa: 0, ra: 0, pe: 0, pa: 0, cn: 0, ca: 0 }), [byEmp]);
  const pc = (a, b) => (b ? ((a / b) * 100).toFixed(1) + "%" : "–"); const bt = (v) => Math.round(v).toLocaleString();
  const commit = async () => {
    setBusy(true); const { data, error } = await supabase.rpc("returns_daily_import", { p_from: agg.from, p_to: agg.to, p_rows: agg.rows }); setBusy(false);
    if (error) { fail("นำเข้าไม่สำเร็จ: " + errText(error)); return; }
    flash(`นำเข้าแล้ว ${data.saved} แถว (${agg.from} ถึง ${agg.to})${data.unknown?.length ? ` · ไม่พบรหัส: ${data.unknown.join(", ")}` : ""}`); setAoa(null); setH(null);
  };
  return (
    <div className="card"><h4>นำเข้าตีกลับรายวันจาก BC (ไฟล์ Sales Lines)</h4>
      <p className="muted small">เปิดวิว "TSM ตีกลับรายวัน" ในหน้า Sales Lines ของ BC → ตั้งช่วง Order Date → Open in Excel แล้วอัปโหลดที่นี่ · นับเฉพาะ Document Type = Order (ข้าม Return Order ที่เป็นเอกสารคืน) · เลขเอกสารไม่ซ้ำ + Amount Including VAT ต่อวันที่สั่งซื้อต่อพนักงาน (รหัสจาก Dim Salesperson Name) · Delivered = ส่งสำเร็จ · Return = ตีกลับ · Cancelled = ไม่นับ · Question = รอสรุป (แยกแสดง ไม่อยู่ในตัวหาร) · อัตราตีกลับ = ตีกลับ ÷ (ส่งสำเร็จ + ตีกลับ) · นำเข้าซ้ำช่วงวันเดิม = แทนที่ และรวมเป็นรายเดือนให้อัตโนมัติ</p>
      <label className="btn-secondary" style={{ cursor: "pointer", display: "inline-flex", gap: 6, alignItems: "center" }}><Upload size={15} /> เลือกไฟล์ Sales Lines<input type="file" accept=".xlsx,.xls,.csv" hidden onChange={(e) => e.target.files[0] && read(e.target.files[0])} /></label>
      {H && agg && <>
        <div className="grid-2" style={{ marginTop: 10 }}>
          <div><b className="small">คอลัมน์ที่ใช้ (เปลี่ยนได้)</b>
            {Object.entries(COL_LABEL).map(([k, l]) => <div key={k} className="small" style={{ display: "flex", gap: 8, alignItems: "center", margin: "4px 0" }}><span style={{ width: 170 }}>{l}</span>
              <select value={H.idx[k]} onChange={(e) => setCol(k, e.target.value)}><option value={-1}>— ไม่มี —</option>{H.headers.map((h, i) => <option key={i} value={i}>{h || `(คอลัมน์ ${i + 1})`}</option>)}</select></div>)}
            <label className="small"><input type="checkbox" checked={dmy} onChange={(e) => setDmy(e.target.checked)} /> วันที่ในไฟล์เป็น วัน/เดือน/ปี</label>
          </div>
          <div><b className="small">สถานะที่พบในไฟล์ (นับเป็นเอกสาร)</b>
            <table className="rp-tbl"><thead><tr><th>สถานะใน BC</th><th className="num">เอกสาร</th><th>นับเป็น</th></tr></thead>
              <tbody>{sts.map((s) => <tr key={s.status}><td>{s.status}</td><td className="num">{s.docs}</td><td><select value={s.role} onChange={(e) => setRole(s.status, e.target.value)}>{Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td></tr>)}</tbody></table>
          </div>
        </div>
        <p className="small" style={{ margin: "8px 0" }}>ช่วงวันที่สั่งซื้อ {agg.from || "—"} ถึง {agg.to || "—"} · ขาย {tot.sold} ออเดอร์ {bt(tot.sa)} บาท · ตีกลับ {tot.ret} ออเดอร์ {bt(tot.ra)} บาท ({pc(tot.ret, tot.sold)} ของออเดอร์ · {pc(tot.ra, tot.sa)} ของยอดเงิน) · รอสรุป {tot.pe} ออเดอร์ {bt(tot.pa)} บาท
          {(agg.bad.noDate || agg.bad.noEmp || agg.bad.notOrder) ? <span className="muted"> · ข้าม: ไม่มีวันที่ {agg.bad.noDate} · ไม่มีรหัสพนักงาน {agg.bad.noEmp} · ไม่ใช่ Order {agg.bad.notOrder} บรรทัด</span> : null}</p>
        <table className="rp-tbl"><thead><tr><th>รหัสพนักงาน</th><th className="num">ขาย (ออเดอร์)</th><th className="num">ขาย (บาท)</th><th className="num">ตีกลับ (ออเดอร์)</th><th className="num">ตีกลับ (บาท)</th><th className="num">% ตีกลับ ออเดอร์</th><th className="num">% ตีกลับ บาท</th><th className="num">สุทธิ (ออเดอร์)</th><th className="num">สุทธิ (บาท)</th><th className="num">รอสรุป</th><th className="num">รอสรุป (บาท)</th><th className="num">ยกเลิก</th></tr></thead>
          <tbody>{[{ ...tot, emp: "รวม" }, ...byEmp.slice(0, 200)].map((r) => <tr key={r.emp} style={r.emp === "รวม" ? { fontWeight: 600 } : undefined}><td>{r.emp}</td><td className="num">{r.sold}</td><td className="num">{bt(r.sa)}</td><td className="num">{r.ret}</td><td className="num">{bt(r.ra)}</td><td className="num">{pc(r.ret, r.sold)}</td><td className="num">{pc(r.ra, r.sa)}</td><td className="num">{r.sold - r.ret}</td><td className="num">{bt(r.sa - r.ra)}</td><td className="num">{r.pe}</td><td className="num">{bt(r.pa)}</td><td className="num">{r.cn}</td></tr>)}</tbody></table>
        <button className="btn-primary" style={{ marginTop: 10 }} disabled={busy || !agg.rows.length} onClick={commit}>นำเข้า {agg.rows.length} แถว (รายวันรายคน)</button>
      </>}
    </div>
  );
}
