// ตัววัดของภารกิจ: [ชื่อ, หน่วย, สะสมไหม (ถึงเป้าแล้วสำเร็จทันที)]
import { thb } from "./helpers";

export const METRICS = {
  sales: ["ยอดขาย", "฿", true],
  orders: ["จำนวนออเดอร์", "ออเดอร์", true],
  pct_target: ["% เทียบเป้า", "%", false],
  conversion: ["Conversion", "%", false],
  basket: ["ยอดต่อออเดอร์", "฿", false],
  answered: ["สายที่ลูกค้ารับ", "สาย", true],
  called: ["ลีดที่โทรออก", "ลีด", true],
  talk_hours: ["ชั่วโมงสนทนา", "ชม.", true],
  per_hour: ["ยอดต่อชั่วโมงสนทนา", "฿", false],
  days_hit: ["จำนวนวันที่ถึงเป้า", "วัน", true],
  callbacks: ["โทรกลับตามนัด", "%", false],
  lead_called: ["ลีดที่โทรแล้ว (บันทึกผล)", "ลีด", true],
  lead_sold: ["ลีดที่ขายได้", "ลีด", true],
  lead_amt: ["ยอดขายจากลีด", "฿", true],
  lead_close: ["% ปิดการขาย (ขายได้ ÷ โทรแล้ว)", "%", false],
  lead_sold_pct: ["% ขายได้จากลีดที่ถือ", "%", false],
  lead_calls: ["จำนวนครั้งที่โทร", "ครั้ง", true],
  promo_orders: ["ออเดอร์ที่ใช้โปร", "ออเดอร์", true],
};
export const METRIC_GROUPS = [
  ["ผลงาน Telesale", ["sales", "orders", "pct_target", "conversion", "basket", "answered", "called", "talk_hours", "per_hour", "days_hit", "callbacks"]],
  ["ลีด", ["lead_called", "lead_sold", "lead_amt", "lead_close", "lead_sold_pct"]],
];
export const isLead = (k) => k?.startsWith("lead_");
export const metricName = (k) => METRICS[k]?.[0] || k;
export function fmtMetric(k, v) {
  if (v == null) return "–";
  const u = METRICS[k]?.[1];
  if (u === "฿") return `฿${thb(v)}`;
  if (u === "%") return `${Number(v).toFixed(1).replace(/\.0$/, "")}%`;
  return `${Number(v).toLocaleString("th-TH", { maximumFractionDigits: 1 })} ${u || ""}`.trim();
}
export const pctOf = (v, target, compare = ">=") =>
  v == null || !target ? 0 : compare === "<=" ? Math.min(100, (target / Math.max(v, 0.0001)) * 100) : Math.min(100, (v / target) * 100);
export const dShort = (d) => `${+d.slice(8)}/${+d.slice(5, 7)}`;
