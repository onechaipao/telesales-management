// นำเข้าข้อมูลตีกลับรายเดือนจาก BC (การ์ดในหน้า นำเข้าข้อมูล)
import { useState } from "react";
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
