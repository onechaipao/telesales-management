// สต็อกสินค้า: อ่านไฟล์ SkuInventory (ระบบคลัง) + สถานะ + ดึงสต็อกของสินค้าในลีด
import { useState, useEffect } from "react";

export const STOCK_STATUS = {
  ok: ["พร้อมขาย", "#0F766E", "#E6F4F1"],
  low: ["ใกล้หมด", "#B45309", "#FEF3C7"],
  out: ["หมด", "#B42318", "#FEE4E2"],
  unknown: ["ไม่พบในคลัง", "#667085", "#F2F4F7"],
};
// หัวคอลัมน์ในไฟล์ -> ช่องในระบบ (เทียบแบบตัดช่องว่าง)
const COLS = {
  sku: ["รหัสสินค้า"], name: ["ชื่อสินค้า"], image: ["รูปภาพ"], on_hand: ["สินค้าคงคลัง"], pending: ["จำนวนออเดอร์ที่มีอยู่"],
  locked: ["จำนวนการล็อคสินค้า"], available: ["จํานวนที่ใช้ได้", "จำนวนที่ใช้ได้"], days_left: ["จำนวนวันที่สามารถขายได้"],
  sales_7: ["ยอดขาย7วัน"], sales_30: ["ยอดขาย30วัน"], sales_90: ["ยอดขาย90วัน"], incoming: ["อยู่ระหว่างการจัดซื้อ"],
  safety_min: ["สต็อกความปลอดภัยน้อยสุด"], alert_level: ["ระดับสต็อกแจ้งเตือน"], category: ["หมวดหมู่"], barcode: ["บาร์โค้ดสินค้า"],
};
const norm = (v) => String(v ?? "").replace(/\s+/g, "").normalize("NFC");
const NUM = new Set(["on_hand", "pending", "locked", "available", "days_left", "sales_7", "sales_30", "sales_90", "incoming", "safety_min", "alert_level"]);
export function parseStockAoa(aoa) {
  const hi = aoa.findIndex((r) => (r || []).some((c) => norm(c) === "รหัสสินค้า"));
  if (hi < 0) return { error: "ไม่พบคอลัมน์ \"รหัสสินค้า\" (ใช้ไฟล์ SkuInventory จากระบบคลัง)" };
  const h = aoa[hi].map(norm), idx = {};
  for (const [k, names] of Object.entries(COLS)) idx[k] = h.findIndex((x) => names.some((n) => norm(n) === x));
  if (idx.available < 0) return { error: "ไม่พบคอลัมน์ \"จำนวนที่ใช้ได้\"" };
  const rows = [];
  for (const r of aoa.slice(hi + 1)) {
    const sku = String(r?.[idx.sku] ?? "").trim();
    if (!sku) continue;
    const o = {};
    for (const [k, i] of Object.entries(idx)) {
      if (i < 0) continue;
      const v = r[i];
      o[k] = NUM.has(k) ? (v === "" || v == null || Number.isNaN(Number(v)) ? null : Math.round(Number(v) * 100) / 100) : v == null ? "" : String(v).trim();
    }
    o.sku = sku;
    rows.push(o);
  }
  return { rows };
}

// สต็อกของรายการสินค้า (รหัส + ชื่อสินค้าเสนอขาย) สำหรับตารางลีด
export function useStockLookup(supabase, codes, names) {
  const [m, setM] = useState({ codes: {}, names: {} });
  const key = [...codes].sort().join("|") + "#" + [...names].sort().join("|");
  useEffect(() => {
    if (!codes.length && !names.length) return;
    supabase.rpc("stock_lookup", { p_codes: codes, p_names: names }).then(({ data }) => data && setM(data));
  }, [key]);
  return m;
}
export const stockOf = (m, code, name) => (code && m.codes?.[code]) || (name && m.names?.[String(name).trim().toLowerCase()]) || null;
