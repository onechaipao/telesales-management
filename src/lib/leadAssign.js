// TSM: แจกลีดให้คนที่ทำงานวันนั้นอย่างยุติธรรม
// - ลีดที่ล็อกไว้ (หรือแก้มือแล้วล็อก) ไม่ถูกย้าย
// - โควตา: "equal" ทุกคนเท่ากัน · "perf" ตามสัดส่วนผลงาน (weight) แต่ไม่ต่ำกว่าครึ่งและไม่เกิน 1.5 เท่าของค่าเฉลี่ย
// - แจกจากลีดราคาสูงไปต่ำ ให้คนที่ได้ "สัดส่วนของโควตา" น้อยที่สุดก่อน (เท่ากันให้คนที่ได้มูลค่ารวมน้อยกว่า)
//   ผลคือจำนวนลีดตรงตามโควตา และมูลค่าลีดของแต่ละคนใกล้เคียงกัน
// leads: [{ key, price, employee_id, locked }] · people: [{ id, weight }] · cap: จำนวนสูงสุดต่อคน (ไม่บังคับ)
export function assignLeads(leads, people, { mode = "equal", cap = null } = {}) {
  const out = new Map(leads.filter((l) => l.locked && l.employee_id).map((l) => [l.key, l.employee_id]));
  if (!people.length) return { assign: out, quota: new Map(), unassigned: leads.filter((l) => !out.has(l.key)).length };
  const free = leads.filter((l) => !out.has(l.key)).sort((a, b) => (+b.price || 0) - (+a.price || 0) || String(a.key).localeCompare(String(b.key)));
  const total = leads.length;
  const avgW = people.reduce((s, p) => s + (p.weight || 0), 0) / people.length || 1;
  const w = people.map((p) => (mode === "perf" ? Math.min(1.5, Math.max(0.5, (p.weight || avgW) / avgW)) : 1));
  const wSum = w.reduce((a, b) => a + b, 0);
  // โควตาเป็นจำนวนเต็ม รวมได้เท่าจำนวนลีด (ปัดเศษแบบเศษมากได้ก่อน)
  const raw = w.map((x) => (x / wSum) * total), q = raw.map(Math.floor);
  raw.map((x, i) => [x - Math.floor(x), i]).sort((a, b) => b[0] - a[0]).slice(0, total - q.reduce((a, b) => a + b, 0)).forEach(([, i]) => q[i]++);
  const quota = new Map(people.map((p, i) => [p.id, cap ? Math.min(cap, q[i]) : q[i]]));
  const cnt = new Map(people.map((p) => [p.id, 0])), val = new Map(people.map((p) => [p.id, 0]));
  out.forEach((id) => { if (cnt.has(id)) { cnt.set(id, cnt.get(id) + 1); } });
  leads.filter((l) => out.has(l.key)).forEach((l) => val.has(out.get(l.key)) && val.set(out.get(l.key), val.get(out.get(l.key)) + (+l.price || 0)));
  let unassigned = 0;
  for (const l of free) {
    const pick = people.filter((p) => cnt.get(p.id) < quota.get(p.id) || (!cap && quota.get(p.id) === 0 && false))
      .sort((a, b) => cnt.get(a.id) / (quota.get(a.id) || 1) - cnt.get(b.id) / (quota.get(b.id) || 1) || val.get(a.id) - val.get(b.id))[0];
    if (!pick) { unassigned++; continue; }
    out.set(l.key, pick.id); cnt.set(pick.id, cnt.get(pick.id) + 1); val.set(pick.id, val.get(pick.id) + (+l.price || 0));
  }
  return { assign: out, quota, unassigned };
}

export const OUTCOMES = [
  ["no_answer", "ไม่รับสาย"], ["no_signal", "ไม่มีสัญญาณ"], ["reject", "ปฏิเสธก่อนนำเสนอ-ตัดสาย"], ["not_sold", "อัฟไม่สำเร็จ"], ["sold", "ขายได้/COD"],
];
export const OUTCOME_LABEL = Object.fromEntries(OUTCOMES);
// สรุปผลการโทร: โทรแล้ว / ติดต่อได้ (ลูกค้ารับสาย) / ขายได้
export function funnel(list) {
  const called = list.filter((l) => l.outcome).length;
  const contact = list.filter((l) => ["reject", "not_sold", "sold"].includes(l.outcome)).length;
  const sold = list.filter((l) => l.outcome === "sold");
  return { leads: list.length, called, contact, sold: sold.length, sales: sold.reduce((s, l) => s + (+l.sale_amount || 0), 0), value: list.reduce((s, l) => s + (+l.price || 0), 0) };
}

// อ่านไฟล์รายชื่อลีด: หาแถวหัวตารางแล้วจับคู่คอลัมน์จากชื่อ
const PICK = [
  ["order_no", /หมายเลขคำสั่งซื้อ|เลขที่ออ[เร]?ดอร์|order/i],
  ["product_code", /รหัสสินค้า|sku|product\s*code/i],
  ["product_name", /ชื่อสินค้า|product\s*name|สินค้า/i],
  ["price", /ราคา|price|ยอด|amount/i],
  ["customer", /ชื่อลูกค้า|ลูกค้า|customer/i],
  ["phone", /เบอร์|โทรศัพท์|phone|tel|mobile/i],
];
export function parseLeadSheet(aoa) {
  let hi = -1, map = {};
  for (let i = 0; i < Math.min(aoa.length, 20) && hi < 0; i++) {
    const m = {};
    (aoa[i] || []).forEach((h, j) => { const t = String(h ?? "").trim(); if (!t) return; for (const [k, re] of PICK) if (m[k] == null && re.test(t) && !Object.values(m).includes(j)) { m[k] = j; break; } });
    if (m.order_no != null || (m.phone != null && m.product_name != null)) { hi = i; map = m; }
  }
  if (hi < 0) return { rows: [], fatal: "ไม่พบหัวคอลัมน์ เช่น \"หมายเลขคำสั่งซื้อ\" หรือ \"เบอร์โทร\"" };
  const rows = [];
  for (let i = hi + 1; i < aoa.length; i++) {
    const r = aoa[i] || [], g = (k) => (map[k] == null ? null : String(r[map[k]] ?? "").trim() || null);
    if (!g("order_no") && !g("phone")) continue;
    const price = g("price") ? +String(g("price")).replace(/[฿,\s]/g, "") : null;
    rows.push({ seq: rows.length + 1, order_no: g("order_no"), customer: g("customer"), phone: g("phone"), product_code: g("product_code"), product_name: g("product_name"), price: Number.isFinite(price) ? price : null });
  }
  const seen = new Set(), dups = rows.filter((x) => x.order_no && (seen.has(x.order_no) || !seen.add(x.order_no))).length;
  return { rows, columns: Object.keys(map), dups };
}
