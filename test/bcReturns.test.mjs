import assert from "node:assert/strict";
import { findHeader, statusSummary, aggregate, toIso, empCode } from "../src/lib/bcReturns.js";
const aoa = [["รายงาน"], ["Document Type", "Document No.", "Order Date", "Order Management Status", "Dim Salesperson", "Amount Including VAT"],
  ["Order", "SO1", "01/07/2026", "Shipped", "CTLS_0001 - เอ", 500], ["Order", "SO1", "01/07/2026", "Shipped", "CTLS_0001 - เอ", 500],
  ["Order", "SO2", "01/07/2026", "Return", "CTLS_0001", 800], ["Order", "SO3", "02/07/2026", "Cancelled", "CTLS_0002", 100],
  ["Return Order", "SR1", "02/07/2026", "Return", "CTLS_0002", 100], ["Order", "SO4", 46205, "Shipped", "ctls_0002", 300]];
const H = findHeader(aoa); assert.equal(H.row, 1); assert.ok(H.idx.amount === 5 && H.idx.emp === 4);
const st = statusSummary(aoa, H); assert.equal(st.find((s) => s.status === "Return").isReturn, true); assert.equal(st.find((s) => s.status === "Cancelled").isCancel, true);
const A = aggregate(aoa, H, { returnSet: new Set(["Return"]), cancelSet: new Set(["Cancelled"]) });
const r1 = A.rows.find((r) => r.d === "2026-07-01" && r.emp_code === "CTLS_0001");
assert.deepEqual([r1.sold_orders, r1.sold_amount, r1.returned_orders, r1.returned_amount], [2, 1800, 1, 800]);
assert.equal(A.bad.notOrder, 1); assert.ok(!A.rows.some((r) => r.sold_orders && r.emp_code === "CTLS_0002" && r.d === "2026-07-02" && r.sold_amount === 100));
assert.equal(toIso("31/07/2569"), "2026-07-31"); assert.equal(toIso(46205), "2026-07-02"); assert.equal(empCode("CTLS_0001 - เอ"), "CTLS_0001");
console.log("OK bc returns parser");
