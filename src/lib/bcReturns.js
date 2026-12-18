// อ่านไฟล์ Sales Lines ที่ Export จาก Business Central แล้วรวมเป็น ออเดอร์ขาย / ตีกลับ ต่อวันที่สั่งซื้อต่อพนักงาน
// กติกา (ตกลงกับผู้ใช้ 18 ธ.ค. ตรวจกับข้อมูลจริง 1 ธ.ค.): นับเฉพาะ Document Type = Order · เลขเอกสารไม่ซ้ำ + Amount Including VAT
//   Order Management Status: Delivered = ส่งสำเร็จ · Return = ตีกลับ · Cancelled = ยกเลิก · Question = อยู่ระหว่างขนส่ง · ตัวหาร = Delivered + Return
//   รหัสพนักงาน = ส่วนหน้า "/" ของ Dim Salesperson Name (ไม่ใช้ Salesperson code Code ที่เป็นตัวเลข) · วันที่ = Order Date
const norm = (h) => String(h ?? "").toLowerCase().replace(/[\s._\-]+/g, "");
export const COLS = {
  docType: [/^documenttype$/, /^ประเภทเอกสาร/],
  docNo: [/^documentno$/, /^no$/, /^เลขที่เอกสาร/],
  orderDate: [/^orderdate$/, /^วันที่สั่ง/],
  postDate: [/^postingdate$/, /^วันที่ผ่านรายการ/],
  status: [/ordermanagementstatus/, /^สถานะ/],
  amount: [/amountincludingvat/, /amountincl/, /^lineamount$/, /^amount$/, /^ยอดรวม/],
  emp: [/^dimsalespersonname$/, /^dimsalesperson$/, /รหัสพนักงาน/, /^พนักงานขาย/],
  platform: [/^platformorderno$/],
  extDoc: [/^externaldocumentno$/, /^externaldocno$/, /externaldoc/],
  team: [/shortcutdimension5code/],
  // ไม่บังคับ: ใช้เมื่อไฟล์มีคอลัมน์นี้ (หน้าสถานะออเดอร์แสดงสาเหตุ / นับวันอยู่ระหว่างขนส่งจากวันที่จัดส่ง) · ไม่มี = ว่าง
  reason: [/returnreasoncode/, /reasoncode/, /cancelreason/, /^reason$/, /สาเหตุ/, /เหตุผล/, /^remark/, /หมายเหตุ/],
  shipDate: [/^shippeddate$/, /^actualshipmentdate$/, /^shipmentdate$/, /วันที่จัดส่ง/, /วันที่ส่งของ/],
};
export function findHeader(aoa) {
  for (let i = 0; i < Math.min(aoa.length, 30); i++) {
    const hs = aoa[i].map(norm);
    // ลองทีละรูปแบบตามลำดับความสำคัญ (ไม่ขึ้นกับลำดับคอลัมน์ในไฟล์)
    const idx = Object.fromEntries(Object.entries(COLS).map(([k, res]) => { for (const re of res) { const i = hs.findIndex((h) => re.test(h)); if (i >= 0) return [k, i]; } return [k, -1]; }));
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
// รหัสพนักงานจาก Dim Salesperson Name เช่น "ATLS_0004/สมชาย (ชาย)" → ATLS_0004
export const empCode = (v) => String(v ?? "").trim().split(/[\/\s–:]+/)[0].toUpperCase();
// บทบาทของสถานะ: sold (ส่งสำเร็จ) · ret (ตีกลับ) · cancel (ยกเลิก ไม่นับ) · pend (อยู่ระหว่างขนส่ง แสดงแยก ไม่อยู่ในตัวหาร)
export const ROLE_LABEL = { sold: "ส่งสำเร็จ", ret: "ตีกลับ", pend: "อยู่ระหว่างขนส่ง", cancel: "ยกเลิก" };
export const defaultRole = (s) => (/^delivered$/i.test(s) ? "sold" : /^return$/i.test(s) ? "ret" : /^cancel/i.test(s) ? "cancel" : "pend");
// สถานะทั้งหมดในไฟล์ + จำนวนเอกสาร (ให้ผู้ดูแลเลือก)
export function statusSummary(aoa, H) {
  const m = new Map();
  for (const r of aoa.slice(H.row + 1)) { const no = String(r[H.idx.docNo] ?? "").trim(); if (!no) continue; const st = String(r[H.idx.status] ?? "").trim() || "(ว่าง)"; (m.get(st) || m.set(st, new Set()).get(st)).add(no); }
  return [...m].map(([s, set]) => ({ status: s, docs: set.size, role: defaultRole(s) })).sort((a, b) => b.docs - a.docs);
}
// รวมเป็นรายวันรายคน · roles = Map(สถานะ → sold|ret|pend|cancel)
// ออเดอร์ที่มีคนขาย 2 คน (เช่น แอดมินแชท + TLS) นับให้ทั้งสองคน คนละส่วนตามบรรทัดของตัวเอง
// จำนวนออเดอร์ใช้ลำดับ ตีกลับ > ส่งสำเร็จ > อยู่ระหว่างขนส่ง > ยกเลิก · ยอดเงินคิดตามสถานะของแต่ละบรรทัด (บรรทัดที่ยกเลิกไม่นับเป็นยอดขาย)
const SR_TYPE = /^(return\s*order|ใบสั่งคืน|ใบรับคืน)$/i;
const RANK = { ret: 4, sold: 3, pend: 2, cancel: 1 };
// รหัสสถานะรายออเดอร์ (ตาราง bc_orders): dl จัดส่งสำเร็จ · tr อยู่ระหว่างขนส่ง · rt ตีกลับ · cn ยกเลิก
export const ST_CODE = { sold: "dl", pend: "tr", ret: "rt", cancel: "cn" };
// เลขออเดอร์ที่พนักงานใช้ เช่น 4588142: เลขล้วน 6-8 หลัก
export const ORDER_NO_RE = /^\d{6,8}$/;
const MIXED = "\u0000mixed";
// ค่าแบบตัวระบุ: ตัวเลขจาก Excel (4588142 หรือ 4588142.0) → "4588142" · ตัดช่องว่างและ ' นำหน้า
export const idVal = (v) => (v == null ? "" : typeof v === "number" ? String(v) : String(v).trim().replace(/^'/, "").replace(/\.0+$/, ""));
// เลือกคอลัมน์เลขออเดอร์: ค่าต่อเอกสารต้องคงที่ทุกบรรทัด เป็นเลข 6-8 หลัก และไม่ซ้ำกันระหว่างเอกสาร (ตัดรหัสลูกค้า/รหัสสินค้าออก)
// ต้องเข้ารูปแบบอย่างน้อยครึ่งหนึ่งของเอกสาร · เสมอกันให้คอลัมน์ที่มีชื่อชัดก่อน (External Document No. > Platform Order No. > Document No.)
export function pickOrderNoCol(colVals, H) {
  const pref = [H.idx.extDoc, H.idx.platform, H.idx.docNo];
  const skip = new Set([H.idx.amount, H.idx.orderDate, H.idx.postDate, H.idx.shipDate, H.idx.status, H.idx.emp, H.idx.docType].filter((i) => i >= 0));
  let best = null;
  colVals.forEach((m, c) => {
    if (skip.has(c) || !m.size) return;
    let ok = 0; const seen = new Set();
    for (const v of m.values()) if (v !== MIXED && ORDER_NO_RE.test(v)) { ok++; seen.add(v); }
    const share = ok / m.size; if (share < 0.5 || seen.size < ok * 0.9) return;
    const rank = pref.indexOf(c); const score = share + (rank >= 0 ? (3 - rank) * 0.001 : 0);
    if (!best || score > best.score) best = { idx: c, score, share, header: H.headers[c] || `คอลัมน์ ${c + 1}`, sample: [...seen].slice(0, 3) };
  });
  return best && { idx: best.idx, header: best.header, share: Math.round(best.share * 1000) / 1000, sample: best.sample };
}
function extDocCol(m, H) {
  const vals = [...m.values()].filter((v) => v && v !== MIXED);
  return { idx: H.idx.extDoc, header: H.headers[H.idx.extDoc], explicit: true, share: m.size ? Math.round((vals.length / m.size) * 1000) / 1000 : 0, sample: [...new Set(vals)].slice(0, 3) };
}
export function aggregate(aoa, H, { roles, dmy = true, known = null }) {
  const docs = new Map(); const bad = { noDate: 0, noEmp: 0, notOrder: 0 }; const empsOf = new Map();
  // ใบ SR (Return Order): ไม่นับเป็นออเดอร์ ใช้แค่ Posting Date เป็นวันที่ตีกลับ จับคู่ด้วย Platform Order No. (เอาวันที่เร็วที่สุด)
  const srDate = new Map(); const srDocs = new Set();
  const plat = (r) => (H.idx.platform >= 0 ? String(r[H.idx.platform] ?? "").trim() : "");
  const ncol = H.headers.length; const colVals = Array.from({ length: ncol }, () => new Map());
  for (const r of aoa.slice(H.row + 1)) {
    const no = String(r[H.idx.docNo] ?? "").trim(); if (!no) continue;
    const type = H.idx.docType >= 0 ? String(r[H.idx.docType] ?? "").trim() : "Order";
    if (SR_TYPE.test(type)) {
      srDocs.add(no); const p = plat(r); const pd = H.idx.postDate >= 0 ? toIso(r[H.idx.postDate], dmy) : null;
      if (p && pd && (!srDate.has(p) || pd < srDate.get(p))) srDate.set(p, pd);
      continue;
    }
    if (type && !/^(order|ใบสั่งขาย)$/i.test(type)) { bad.notOrder++; continue; }
    const st = String(r[H.idx.status] ?? "").trim() || "(ว่าง)";
    const role = roles.get(st) || defaultRole(st);
    const emp = H.idx.emp >= 0 ? empCode(r[H.idx.emp]) : "";
    // เก็บค่าของทุกคอลัมน์ต่อเลขเอกสาร (ใช้หาคอลัมน์เลขออเดอร์ 6-8 หลักตามรูปแบบค่า ไม่เดาจากชื่อหัว)
    for (let c = 0; c < ncol; c++) { const m = colVals[c]; const v = idVal(r[c]); const p = m.get(no); if (p === undefined || p === "") m.set(no, v); else if (v !== "" && p !== v) m.set(no, MIXED); }
    const k = no + "|" + emp;
    const d = docs.get(k) || { no, d: null, emp, amt: { sold: 0, ret: 0, pend: 0, cancel: 0 }, role: null };
    d.d ||= toIso(r[H.idx.orderDate], dmy); d.plat ||= plat(r);
    if (H.idx.reason >= 0) { const rs = String(r[H.idx.reason] ?? "").trim(); if (rs) (d.rs ||= new Set()).add(rs); }
    if (H.idx.shipDate >= 0) { const sd = toIso(r[H.idx.shipDate], dmy); if (sd && (!d.sd || sd < d.sd)) d.sd = sd; }
    d.amt[role] += H.idx.amount >= 0 ? num(r[H.idx.amount]) : 0;
    if (!d.role || RANK[role] > RANK[d.role]) { d.role = role; d.bs = st; }
    docs.set(k, d);
    if (emp) (empsOf.get(no) || empsOf.set(no, new Set()).get(no)).add(emp);
  }
  // เลขออเดอร์ = External Document No. ของ BC (เช่น 4595609) · ไฟล์ที่ไม่มีคอลัมน์นี้ จึงค่อยหาจากรูปแบบค่า 6-8 หลัก
  const orderNoCol = H.idx.extDoc >= 0 ? extDocCol(colVals[H.idx.extDoc], H) : pickOrderNoCol(colVals, H);
  const onOf = (no) => { if (!orderNoCol) return ""; const v = colVals[orderNoCol.idx].get(no); return v && v !== MIXED && (orderNoCol.explicit || ORDER_NO_RE.test(v)) ? v : ""; };
  const exOf = (no) => { if (H.idx.extDoc < 0) return ""; const v = colVals[H.idx.extDoc].get(no); return v && v !== MIXED ? v : ""; };
  const out = new Map(); let from = null, to = null; const unknown = new Map();
  const rdates = new Map(); const noSr = []; const usedPlat = new Set(); const orders = [];
  for (const d of docs.values()) {
    if (!d.d) { bad.noDate++; continue; } if (!d.emp) { bad.noEmp++; continue; }
    if (d.plat) usedPlat.add(d.plat);
    if (d.role === "ret") {
      const rd = (d.plat && srDate.get(d.plat)) || null; if (!rd) noSr.push({ no: d.no, emp: d.emp, d: d.d });
      const rk = d.d + "|" + d.emp + "|" + rd;
      const x = rdates.get(rk) || { emp_code: d.emp, d: d.d, rd, orders: 0, amount: 0 }; x.orders++; x.amount += d.amt.ret; rdates.set(rk, x);
    }
    const r2a = (v) => Math.round(v * 100) / 100;
    orders.push({ no: d.no, emp_code: d.emp, d: d.d, st: ST_CODE[d.role], bs: d.bs, pf: d.plat || "", rd: d.role === "ret" ? (d.plat && srDate.get(d.plat)) || "" : "",
      dl: r2a(d.amt.sold), tr: r2a(d.amt.pend), rt: r2a(d.amt.ret), cn: r2a(d.amt.cancel), rs: d.rs ? [...d.rs].join(" · ") : "", sd: d.sd || "", on: onOf(d.no), ex: exOf(d.no) });
    const k = d.d + "|" + d.emp;
    const o = out.get(k) || { emp_code: d.emp, d: d.d, sold_orders: 0, sold_amount: 0, returned_orders: 0, returned_amount: 0, pending_orders: 0, pending_amount: 0, cancelled_orders: 0, cancelled_amount: 0 };
    if (d.role === "sold" || d.role === "ret") o.sold_orders++;
    if (d.role === "ret") o.returned_orders++;
    if (d.role === "pend") o.pending_orders++;
    if (d.role === "cancel") o.cancelled_orders++;
    o.sold_amount += d.amt.sold + d.amt.ret; o.returned_amount += d.amt.ret; o.pending_amount += d.amt.pend; o.cancelled_amount += d.amt.cancel;
    out.set(k, o); if (!from || d.d < from) from = d.d; if (!to || d.d > to) to = d.d;
    if (known && !known.has(d.emp)) { const u = unknown.get(d.emp) || { emp: d.emp, orders: 0, amount: 0 }; if (d.role === "sold" || d.role === "ret") { u.orders++; u.amount += d.amt.sold + d.amt.ret; } unknown.set(d.emp, u); }
  }
  const r2 = (v) => Math.round(v * 100) / 100;
  const rows = [...out.values()].map((o) => ({ ...o, sold_amount: r2(o.sold_amount), returned_amount: r2(o.returned_amount), pending_amount: r2(o.pending_amount), cancelled_amount: r2(o.cancelled_amount) }))
    .sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.emp_code < b.emp_code ? -1 : 1));
  const shared = [...empsOf].filter(([, s]) => s.size > 1).map(([no, s]) => ({ no, emps: [...s] }));
  const days = [...new Set(rows.map((r) => r.d))].sort();
  const ret_dates = [...rdates.values()].map((x) => ({ ...x, amount: r2(x.amount) }));
  const sr = { docs: srDocs.size, dated: srDate.size, orphan: [...srDate.keys()].filter((p) => !usedPlat.has(p)).length };
  return { rows, orders, ret_dates, sr, noSr, from, to, days, docs: new Set([...docs.values()].map((d) => d.no)).size, bad, shared, orderNoCol, unknown: [...unknown.values()].sort((a, b) => b.orders - a.orders) };
}
