import assert from "node:assert/strict";
import { findHeader, statusSummary, aggregate, toIso, empCode } from "../src/lib/bcReturns.js";
// หัวคอลัมน์ตาม view "TSM ตีกลับรายวัน" · Salesperson code Code (ตัวเลข) มาก่อน Dim Salesperson Name ต้องไม่ถูกเลือก
const aoa = [["Document Type", "Document No.", "Order Date", "Platform Order No.", "Salesperson code Code", "Dim Salesperson Name", "Order Management Status", "Amount Including VAT"],
  ["Order", "SO1", "01/12/2026", "P1", "1001", "ATLS_0004/สมชาย (ชาย)", "Delivered", 500], ["Order", "SO1", "01/12/2026", "P1", "1001", "ATLS_0004/สมชาย (ชาย)", "Delivered", 500],
  ["Order", "SO2", "01/12/2026", "P2", "1001", "ATLS_0004/สมชาย (ชาย)", "Return", 800],
  ["Return Order", "SR1", "01/12/2026", "P2", "1001", "ATLS_0004/สมชาย (ชาย)", "Return", 800],
  ["Order", "SO3", "01/12/2026", "P3", "1002", "CTLS_0002/เอ", "Cancelled", 100],
  ["Order", "SO4", "01/12/2026", "P4", "1002", "CTLS_0002/เอ", "Question", 250],
  ["Order", "SO5", "01/12/2026", "P5", "1002", "CTLS_0002/เอ", "Delivered", 300],
  ["Order", "SO6", "02/12/2026", "P6", "1003", "BTLS_0031/ ชาคริส", "Delivered", 400], ["Order", "SO6", "02/12/2026", "P6", "1003", "BTLS_0031/ ชาคริส", "Cancelled", 90],
  ["Order", "SO7", "02/12/2026", "P7", "9", "ADM_0001/แอดมิน", "Delivered", 200], ["Order", "SO7", "02/12/2026", "P7", "1003", "BTLS_0031/ ชาคริส", "Return", 150]];
const H = findHeader(aoa); assert.equal(H.idx.emp, 5); assert.equal(H.idx.amount, 7); assert.equal(H.idx.platform, 3);
const st = statusSummary(aoa, H); assert.deepEqual(Object.fromEntries(st.map((s) => [s.status, s.role])), { Delivered: "sold", Return: "ret", Cancelled: "cancel", Question: "pend" });
const A = aggregate(aoa, H, { roles: new Map(st.map((s) => [s.status, s.role])), known: new Set(["ATLS_0004", "CTLS_0002", "BTLS_0031"]) });
const b = A.rows.find((r) => r.emp_code === "BTLS_0031");
assert.deepEqual([b.sold_orders, b.sold_amount, b.returned_orders, b.returned_amount, b.cancelled_orders, b.cancelled_amount], [2, 550, 1, 150, 0, 90]); // บรรทัดยกเลิกไม่เข้ายอดขาย · ออเดอร์ร่วมนับส่วนของตัวเอง
assert.deepEqual(A.shared, [{ no: "SO7", emps: ["ADM_0001", "BTLS_0031"] }]);
assert.deepEqual(A.unknown, [{ emp: "ADM_0001", orders: 1, amount: 200 }]); assert.deepEqual(A.days, ["2026-12-01", "2026-12-02"]);
const a = A.rows.find((r) => r.emp_code === "ATLS_0004"), c = A.rows.find((r) => r.emp_code === "CTLS_0002");
assert.deepEqual([a.sold_orders, a.sold_amount, a.returned_orders, a.returned_amount], [2, 1800, 1, 800]); // SR ไม่ถูกนับซ้ำ
assert.deepEqual([c.sold_orders, c.sold_amount, c.pending_orders, c.pending_amount, c.cancelled_orders, c.cancelled_amount], [1, 300, 1, 250, 1, 100]);
assert.equal(A.bad.notOrder, 0); assert.equal(A.sr.docs, 1); assert.equal(A.from, "2026-12-01");
assert.equal(toIso("31/07/2569"), "2026-07-31"); assert.equal(toIso(46205), "2026-07-02"); assert.equal(empCode("ATLS_0004/สมชาย (ชาย)"), "ATLS_0004");
// วันที่ตีกลับ = Posting Date ของใบ SR (ไม่ใช่ของ Order) จับคู่ด้วย Platform Order No. เอาวันแรก · ไม่มีใบ SR = ไม่ทราบวันที่
const hd = ["Document Type", "Document No.", "Order Date", "Posting Date", "Platform Order No.", "Dim Salesperson Name", "Order Management Status", "Amount Including VAT"];
const b2 = [hd, ["Order", "SO1", "01/12/2026", "02/12/2026", "P1", "ATLS_0004/ก", "Return", 300], ["Order", "SO2", "01/12/2026", "03/12/2026", "P2", "ATLS_0004/ก", "Return", 200],
  ["Order", "SO3", "01/12/2026", "02/12/2026", "P3", "ATLS_0004/ก", "Delivered", 100],
  ["Return Order", "SR1", "", "12/12/2026", "P1", "ATLS_0004/ก", "", 300], ["Return Order", "SR2", "", "09/12/2026", "P1", "ATLS_0004/ก", "", 1],
  ["Return Order", "SR9", "", "10/12/2026", "P9", "ATLS_0004/ก", "", 50]];
const H2 = findHeader(b2), A2 = aggregate(b2, H2, { roles: new Map() });
assert.deepEqual(A2.rows.map((r) => [r.sold_orders, r.returned_orders, r.returned_amount]), [[3, 2, 500]]);
assert.deepEqual(A2.ret_dates.sort((x, y) => String(x.rd).localeCompare(String(y.rd))), [{ emp_code: "ATLS_0004", d: "2026-12-01", rd: "2026-12-09", orders: 1, amount: 300 },
  { emp_code: "ATLS_0004", d: "2026-12-01", rd: null, orders: 1, amount: 200 }]);
assert.deepEqual(A2.noSr, [{ no: "SO2", emp: "ATLS_0004", d: "2026-12-01" }]); assert.deepEqual(A2.sr, { docs: 3, dated: 2, orphan: 1 });
assert.equal(A2.from, "2026-12-01"); assert.equal(A2.to, "2026-12-01");
// รายออเดอร์ (v1.33.9): 1 แถวต่อเลขเอกสาร × พนักงาน · สถานะตามลำดับ · ยอดแยกตามบรรทัด รวมแล้วเท่ายอดรายวัน
assert.equal(A.orders.length, 8); assert.equal(A.orders.filter((o) => o.no === "SR1").length, 0);
const o6 = A.orders.find((o) => o.no === "SO6"); assert.deepEqual([o6.st, o6.bs, o6.dl, o6.cn, o6.pf], ["dl", "Delivered", 400, 90, "P6"]);
assert.deepEqual(A.orders.filter((o) => o.emp_code === "CTLS_0002").map((o) => o.st).sort(), ["cn", "dl", "tr"]);
for (const r of A.rows) { const os = A.orders.filter((o) => o.emp_code === r.emp_code && o.d === r.d);
  assert.equal(os.filter((o) => o.st === "dl" || o.st === "rt").length, r.sold_orders); assert.equal(os.filter((o) => o.st === "cn").length, r.cancelled_orders);
  assert.equal(Math.round(os.reduce((t, o) => t + o.dl + o.rt, 0) * 100), Math.round(r.sold_amount * 100)); assert.equal(Math.round(os.reduce((t, o) => t + o.cn, 0) * 100), Math.round(r.cancelled_amount * 100)); }
assert.deepEqual(A2.orders.filter((o) => o.st === "rt").map((o) => [o.no, o.rd]).sort(), [["SO1", "2026-12-09"], ["SO2", ""]]);
// สาเหตุ + วันที่จัดส่ง (ถ้ามีคอลัมน์) · ไม่มีคอลัมน์ = ว่าง
assert.equal(H.idx.reason, -1); assert.equal(A.orders[0].rs, ""); assert.equal(A.orders[0].sd, "");
const b3 = [["Document Type", "Document No.", "Order Date", "Shipment Date", "Return Reason Code", "Dim Salesperson Name", "Order Management Status", "Amount Including VAT"],
  ["Order", "SO1", "01/12/2026", "03/12/2026", "ลูกค้าไม่รับสาย", "ATLS_0004/ก", "Return", 100], ["Order", "SO1", "01/12/2026", "02/12/2026", "", "ATLS_0004/ก", "Return", 50]];
const H3 = findHeader(b3), A3 = aggregate(b3, H3, { roles: new Map() }); assert.deepEqual([A3.orders[0].rs, A3.orders[0].sd], ["ลูกค้าไม่รับสาย", "2026-12-02"]);
// เลขออเดอร์ 6-8 หลัก: เลือกคอลัมน์ตามรูปแบบค่า (ไม่ใช่ชื่อหัว) · ตัดรหัสลูกค้าที่ซ้ำระหว่างเอกสาร · Excel ตัวเลข 4588142.0
const b4 = [["Document Type", "Document No.", "Order Date", "Sell-to Customer No.", "Your Reference", "Dim Salesperson Name", "Order Management Status", "Amount Including VAT", "Ext Ref"],
  ["Order", "SO-001", "01/12/2026", "100200", 4588142, "ATLS_0004/ก", "Delivered", 100, "TT-9"], ["Order", "SO-001", "01/12/2026", "100200", 4588142, "ATLS_0004/ก", "Delivered", 50, "TT-9"],
  ["Order", "SO-002", "01/12/2026", "100200", "4588143.0", "ATLS_0004/ก", "Return", 70, "TT-8"], ["Order", "SO-003", "01/12/2026", "100200", "", "ATLS_0004/ก", "Question", 20, ""]];
const H4 = findHeader(b4), A4 = aggregate(b4, H4, { roles: new Map() });
assert.equal(A4.orderNoCol.header, "Your Reference"); assert.deepEqual(A4.orderNoCol.sample, ["4588142", "4588143"]);
assert.deepEqual(A4.orders.map((o) => [o.no, o.on]), [["SO-001", "4588142"], ["SO-002", "4588143"], ["SO-003", ""]]);
// มีคอลัมน์ External Document No. → ใช้คอลัมน์นี้ตรงๆ (ไม่ดูรูปแบบ) · ไม่มีค่าใช้ Document No.
const b5 = b4.map((r, i) => [...r.slice(0, 8), i ? ["4595609", "4595609", "4595639", ""][i - 1] : "External Document No."]);
const A5 = aggregate(b5, findHeader(b5), { roles: new Map() });
assert.equal(A5.orderNoCol.header, "External Document No."); assert.equal(A5.orderNoCol.explicit, true); assert.deepEqual(A5.orders.map((o) => o.on), ["4595609", "4595639", ""]);
assert.equal(A3.orderNoCol, null); assert.equal(A3.orders[0].on, "");
console.log("OK bc returns parser (Delivered/Return/Cancelled/Question, SR excluded, SR posting date = return date, Dim Salesperson Name)");
