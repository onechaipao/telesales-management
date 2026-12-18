// อ่านไฟล์ Sales Lines ที่ Export จาก Business Central แล้วรวมเป็น ออเดอร์ขาย / ตีกลับ ต่อวันที่สั่งซื้อต่อพนักงาน
// หาคอลัมน์จากชื่อหัวคอลัมน์ (อังกฤษ/ไทย) · ผู้ดูแลเลือกเองได้ว่าสถานะไหน = ตีกลับ / ยกเลิก ก่อนนำเข้า
const norm = (h) => String(h ?? "").toLowerCase().replace(/[\s._\-]+/g, "");
export const COLS = {
  docType: [/^documenttype$/, /^ประเภทเอกสาร/],
  docNo: [/^documentno$/, /^no$/, /^เลขที่เอกสาร/],
  orderDate: [/^orderdate$/, /^วันที่สั่ง/],
  postDate: [/^postingdate$/, /^วันที่ผ่านรายการ/],
  status: [/ordermanagementstatus/, /^สถานะ/],
  amount: [/amountincludingvat/, /amountincl/, /^lineamount$/, /^amount$/, /^ยอดรวม/],
  emp: [/salespersoncode/, /^dimsalesperson(code)?$/, /^salesperson$/, /shortcutdimension\d*code.*sales/, /รหัสพนักงาน/, /^พนักงานขาย/],
  team: [/shortcutdimension5code/],
};
export function findHeader(aoa) {
  for (let i = 0; i < Math.min(aoa.length, 30); i++) {
    const hs = aoa[i].map(norm);
    const idx = Object.fromEntries(Object.entries(COLS).map(([k, res]) => [k, hs.findIndex((h) => res.some((re) => re.test(h)))]));
    if (idx.docNo >= 0 && idx.orderDate >= 0 && idx.status >= 0) return { row: i, idx, headers: aoa[i].map(String) };
  }
  return null;
}
// วันที่จาก Excel: เลขซีเรียล / Date / "31/07/2026" / "2026-07-31" / "7/31/2026"
export function toIso(v, dmy = true) {
  if (v == null || v === "") return null;
  if (v instanceof Date) return isNaN(v) ? null : new Date(Date.UTC(v.getFullYear(), v.getMonth(), v.getDate())).toISOString().slice(0, 10);
  if (typeof v === "number") return new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10);
  const s = String(v).trim(); let m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  if ((m = s.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})/))) {
    let [a, b, y] = [+m[1], +m[2], +m[3]]; if (y < 100) y += 2000; if (y > 2400) y -= 543;
    const [d, mo] = dmy ? [a, b] : [b, a]; if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  return null;
}
const num = (v) => (typeof v === "number" ? v : Number(String(v ?? "").replace(/[,\s฿]/g, "")) || 0);
// รหัสพนักงานจากค่าในคอลัมน์ เช่น "CTLS_0001 - สมชาย" → CTLS_0001
export const empCode = (v) => String(v ?? "").trim().split(/[\s\-–:]+/)[0].toUpperCase();
// สถานะทั้งหมดในไฟล์ + จำนวนเอกสาร (ให้ผู้ดูแลเลือก)
export function statusSummary(aoa, H) {
  const m = new Map();
  for (const r of aoa.slice(H.row + 1)) { const no = String(r[H.idx.docNo] ?? "").trim(); if (!no) continue; const st = String(r[H.idx.status] ?? "").trim() || "(ว่าง)"; (m.get(st) || m.set(st, new Set()).get(st)).add(no); }
  return [...m].map(([s, set]) => ({ status: s, docs: set.size, isReturn: /return|ตีกลับ/i.test(s), isCancel: /cancel|ยกเลิก|void/i.test(s) })).sort((a, b) => b.docs - a.docs);
}
// รวมเป็นรายวันรายคน: ขาย = เอกสาร Order ที่ไม่ยกเลิก (นับเลขเอกสารไม่ซ้ำ) · ตีกลับ = เอกสารที่สถานะอยู่ในกลุ่มตีกลับ
export function aggregate(aoa, H, { returnSet, cancelSet, dmy = true }) {
  const docs = new Map(); const bad = { noDate: 0, noEmp: 0, notOrder: 0 };
  for (const r of aoa.slice(H.row + 1)) {
    const no = String(r[H.idx.docNo] ?? "").trim(); if (!no) continue;
    const type = H.idx.docType >= 0 ? String(r[H.idx.docType] ?? "").trim() : "Order";
    if (type && !/^(order|ใบสั่งขาย)$/i.test(type)) { bad.notOrder++; continue; }
    const st = String(r[H.idx.status] ?? "").trim() || "(ว่าง)";
    const d = docs.get(no) || { no, d: null, emp: "", amt: 0, sts: new Set() };
    d.d ||= toIso(r[H.idx.orderDate], dmy); d.emp ||= H.idx.emp >= 0 ? empCode(r[H.idx.emp]) : "";
    d.amt += H.idx.amount >= 0 ? num(r[H.idx.amount]) : 0; d.sts.add(st); docs.set(no, d);
  }
  const out = new Map(); let from = null, to = null;
  for (const d of docs.values()) {
    if (!d.d) { bad.noDate++; continue; } if (!d.emp) { bad.noEmp++; continue; }
    const sts = [...d.sts]; if (sts.every((s) => cancelSet.has(s))) continue;
    const isRet = sts.some((s) => returnSet.has(s));
    const k = d.d + "|" + d.emp; const o = out.get(k) || { emp_code: d.emp, d: d.d, sold_orders: 0, sold_amount: 0, returned_orders: 0, returned_amount: 0 };
    o.sold_orders++; o.sold_amount += d.amt; if (isRet) { o.returned_orders++; o.returned_amount += d.amt; }
    out.set(k, o); if (!from || d.d < from) from = d.d; if (!to || d.d > to) to = d.d;
  }
  const rows = [...out.values()].map((o) => ({ ...o, sold_amount: Math.round(o.sold_amount * 100) / 100, returned_amount: Math.round(o.returned_amount * 100) / 100 })).sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.emp_code < b.emp_code ? -1 : 1));
  return { rows, from, to, docs: docs.size, bad };
}
