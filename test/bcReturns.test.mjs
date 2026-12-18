import assert from "node:assert/strict";
import { findHeader, statusSummary, aggregate, toIso, empCode } from "../src/lib/bcReturns.js";
// หัวคอลัมน์ตาม view "TSM ตีกลับรายวัน" · Salesperson code Code (ตัวเลข) มาก่อน Dim Salesperson Name ต้องไม่ถูกเลือก
const aoa = [["Document Type", "Document No.", "Order Date", "Platform Order No.", "Salesperson code Code", "Dim Salesperson Name", "Order Management Status", "Amount Including VAT"],
  ["Order", "SO1", "01/12/2026", "P1", "1001", "ATLS_0004/สมชาย (ชาย)", "Delivered", 500], ["Order", "SO1", "01/12/2026", "P1", "1001", "ATLS_0004/สมชาย (ชาย)", "Delivered", 500],
  ["Order", "SO2", "01/12/2026", "P2", "1001", "ATLS_0004/สมชาย (ชาย)", "Return", 800],
  ["Return Order", "SR1", "01/12/2026", "P2", "1001", "ATLS_0004/สมชาย (ชาย)", "Return", 800],
  ["Order", "SO3", "01/12/2026", "P3", "1002", "CTLS_0002/เอ", "Cancelled", 100],
  ["Order", "SO4", "01/12/2026", "P4", "1002", "CTLS_0002/เอ", "Question", 250],
  ["Order", "SO5", "01/12/2026", "P5", "1002", "CTLS_0002/เอ", "Delivered", 300]];
const H = findHeader(aoa); assert.equal(H.idx.emp, 5); assert.equal(H.idx.amount, 7); assert.equal(H.idx.platform, 3);
const st = statusSummary(aoa, H); assert.deepEqual(Object.fromEntries(st.map((s) => [s.status, s.role])), { Delivered: "sold", Return: "ret", Cancelled: "cancel", Question: "pend" });
const A = aggregate(aoa, H, { roles: new Map(st.map((s) => [s.status, s.role])) });
const a = A.rows.find((r) => r.emp_code === "ATLS_0004"), c = A.rows.find((r) => r.emp_code === "CTLS_0002");
assert.deepEqual([a.sold_orders, a.sold_amount, a.returned_orders, a.returned_amount], [2, 1800, 1, 800]); // SR ไม่ถูกนับซ้ำ
assert.deepEqual([c.sold_orders, c.sold_amount, c.pending_orders, c.pending_amount, c.cancelled_orders, c.cancelled_amount], [1, 300, 1, 250, 1, 100]);
assert.equal(A.bad.notOrder, 1); assert.equal(A.from, "2026-12-01");
assert.equal(toIso("31/07/2569"), "2026-07-31"); assert.equal(toIso(46205), "2026-07-02"); assert.equal(empCode("ATLS_0004/สมชาย (ชาย)"), "ATLS_0004");
console.log("OK bc returns parser (Delivered/Return/Cancelled/Question, SR excluded, Dim Salesperson Name)");
