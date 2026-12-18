import assert from "node:assert/strict";
import { priceOrder, applyOne, condGap, notePreview, benefitText, ruleText } from "../src/lib/promo.js";
const L = (sku, qty, price, extra = {}) => ({ sku, name: sku, qty, price, ...extra });

// เซ็ต: 2 ชุดเต็ม (A×1 + B×2) ราคา 500 จากราคาปกติ 300+2*150=600 → ลด 200
const set = { id: "s", name: "เซ็ตคู่", kind: "set", price: 500, items: [{ sku: "A", qty: 1 }, { sku: "B", qty: 2 }] };
let r = priceOrder([L("A", 2, 300), L("B", 5, 150)], [set]);
assert.equal(r.lines[0].times, 2); assert.equal(r.lines[0].discount, 200); assert.equal(r.total, 1350 - 200);
assert.deepEqual(condGap(set, [L("A", 1, 300)]).length, 1);

// % พร้อมเพดาน และเฉพาะสินค้าที่ระบุ (prefix *)
const pct = { id: "p", name: "ลด10", code: "HB10", kind: "percent", items: [{ sku: "MR-*" }], benefit: { pct: 10, max_baht: 50 }, stackable: true, priority: 1 };
assert.equal(applyOne(pct, [L("MR-1", 4, 250), L("X", 1, 1000)]).discount, 50);
assert.equal(applyOne({ ...pct, benefit: { pct: 10 } }, [L("MR-1", 4, 250), L("X", 1, 1000)]).discount, 100);

// บาท ต่อชุด: ทุก 3 ชิ้นลด 40, จำกัด 2 ครั้ง/ออเดอร์
const baht = { id: "b", name: "ลด40", kind: "baht", cond: { min_qty: 3 }, benefit: { amount: 40, per: "set" }, max_per_order: 2, stackable: true, priority: 2 };
assert.deepEqual([applyOne(baht, [L("A", 10, 100)]).discount, applyOne(baht, [L("A", 10, 100)]).times], [80, 2]);
assert.equal(applyOne(baht, [L("A", 2, 100)]).discount, 0);

// ซื้อ 2 แถม 1: ชิ้นถูกสุดฟรี · ชิ้นที่ 3 ลด 50%
const bx = { id: "x", name: "2แถม1", kind: "bxgy", benefit: { buy: 2, get: 1 } };
assert.equal(applyOne(bx, [L("A", 2, 300), L("B", 1, 100)]).discount, 100);
assert.equal(applyOne(bx, [L("A", 6, 100)]).times, 2);
assert.equal(applyOne({ ...bx, benefit: { buy: 2, get: 1, get_pct: 50 } }, [L("A", 3, 100)]).discount, 50);

// ของแถม: ทุก 2 ชิ้นแถม 1 ถุง
const gift = { id: "g", name: "แถมถุง", kind: "gift", cond: { min_qty: 2 }, benefit: { per: "set", gifts: [{ sku: "G-9", name: "ถุงผ้า", qty: 1 }] }, stackable: true };
r = priceOrder([L("A", 5, 100)], [gift]);
assert.equal(r.gifts[0].qty, 2); assert.equal(r.gifts[0].gift, true); assert.equal(r.discount, 0);

// ขั้นบันได: 3 ชิ้น 250, 2 ชิ้น 180 → 5 ชิ้นราคา 100 = 500 → 250+180 = 430 (ลด 70)
const tier = { id: "t", name: "ขั้นบันได", kind: "tier", benefit: { tiers: [{ qty: 2, total: 180 }, { qty: 3, total: 250 }] } };
assert.equal(applyOne(tier, [L("A", 5, 100)]).discount, 70);

// ซ้อนโปร: % ก่อน แล้วบาท · โปรที่ห้ามซ้อนเตือน
r = priceOrder([L("MR-1", 4, 250)], [baht, pct]);
assert.equal(r.lines[0].promo_id, "p"); assert.equal(r.discount, 50 + 40); assert.equal(r.errors.length, 0);
assert.equal(priceOrder([L("A", 2, 300), L("B", 2, 150)], [set, pct]).errors.length, 1);
// ส่วนลดไม่เกินยอดสินค้า
assert.equal(priceOrder([L("A", 1, 30)], [{ id: "z", name: "z", kind: "baht", benefit: { amount: 100 } }]).total, 0);

// โน้ตเหมือนฝั่งเซิร์ฟเวอร์
assert.equal(notePreview({ pay: "ขายได้-COD", me: "T01 แอน", promos: [pct, gift], detail: [{ promo_id: "p", name: "ลด10", code: "HB10", discount: 100 }, { promo_id: "g", name: "แถมถุง", discount: 0 }],
  items: [L("MR-1", 4, 250), { sku: "G-9", name: "ถุงผ้า", qty: 1, gift: true }], from: "P-1", total: 900 }),
  "ขายได้-COD/T01 แอน/MR-1/MR-1/4/แถม/G-9/ถุงผ้า/1/โปร HB10 -฿100.00/โปร แถมถุง/จากP-1/฿900.00");
assert.match(benefitText(tier), /3 ชิ้น/); assert.match(ruleText({ rules: { teams: ["C"], lead_kind: "old" } }), /ทีม C · ลีดเก่า/);
console.log("OK promo engine");
