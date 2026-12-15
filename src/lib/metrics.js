// TSM: สรุปเทียบเป้าจากผลของ rpc tsm_targets (ตัวเลขรายคนคิดในฐานข้อมูลที่เดียว) — ทุกหน้าใช้ฟังก์ชันนี้
// เป้ารายวัน = เป้าเดือน ÷ จำนวนวันในเดือน (ทุกวันรวมวันหยุด เหมือนแท็บ Daily ในชีต)
// เทียบเป้าเฉพาะคนที่ตั้งเป้าแล้ว เพื่อไม่ให้ยอดของคนที่ไม่มีเป้าดัน % ขึ้น
export function summarizeTargets(rows = []) {
  const withT = rows.filter((r) => +r.target_month > 0);
  const sum = (a, k) => a.reduce((s, r) => s + (+r[k] || 0), 0);
  const target = sum(withT, "target_month"), toDate = sum(withT, "target_to_date");
  const sales = sum(withT, "sales_to_date"), projected = sum(withT, "projected_sales");
  return {
    people: rows.length, withTarget: withT.length,
    target, toDate, sales, projected,
    salesAll: sum(rows, "sales_to_date"),
    pctToDate: toDate ? sales / toDate : null,
    pctMonth: target ? sales / target : null,
    pctProjected: target ? projected / target : null,
    gap: sales - toDate,
    dataTo: rows.find((r) => r.data_to)?.data_to || null,
  };
}

export const pctOf = (a, b) => (b > 0 ? a / b : null);
