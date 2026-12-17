// ส่งออกลีดเป็นไฟล์ 13 คอลัมน์แบบ Sup Assign เดิม (A–M) · นำกลับเข้าระบบได้ด้วยรูปแบบ "ไฟล์ซุปเตรียมจาก JST"
// rows: ผลจาก lead_list (vals = ค่าของลีด + รอบ + od)
export const SUP_ASSIGN_HEADERS = ["หมายเลขออเดอร์", "รหัสพนักงาน", "รหัสสินค้า", "ชื่อสินค้า", "เหตุผลการโทร", "หมายเหตุจากผู้ขาย", "ยอดขาย", "New Order", "Feedback", "ผลการโทร", "วันที่ขาย", "หมายเหต", "เช็คออร์เดอร์ /สรุปการจัดส่ง"];

export function toSupAssignAoa(rows) {
  const out = [SUP_ASSIGN_HEADERS];
  for (const r of rows) {
    const v = r.vals || {};
    out.push([r.order_no, r.emp_code ? `${r.emp_code} ${r.nickname || ""}`.trim() : "", v.code ?? "", v.p ?? "", v.last ?? "",
      v.note || v.abprod || "", v.amt ?? "", v.newo ?? "", v.fb ?? "", v.hist ?? "", v.od ?? "", v.gnote ?? "", v.chk ?? ""]);
  }
  return out;
}
