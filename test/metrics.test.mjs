// สรุปเทียบเป้า: เทียบเฉพาะคนที่ตั้งเป้า · เป้าถึงวันล่าสุดมาจากฐานข้อมูล (เป้าเดือน ÷ วันในเดือน × วันที่ผ่านไป)
import assert from "assert";
import { summarizeTargets } from "../src/lib/metrics.js";
const row = (o) => ({ target_month: null, target_to_date: 0, sales_to_date: 0, projected_sales: 0, data_to: "2026-12-14", ...o });
const S = summarizeTargets([
  row({ target_month: 243750, target_to_date: 110080.65, sales_to_date: 122473, projected_sales: 250000 }),
  row({ target_month: 243750, target_to_date: 110080.65, sales_to_date: 60000, projected_sales: 150000 }),
  row({ sales_to_date: 999999 }), // ยังไม่ตั้งเป้า: ห้ามดัน % ขึ้น (เคยเห็น 308% ในมุมมองทุกทีม)
]);
assert.equal(S.withTarget, 2); assert.equal(S.people, 3);
assert.equal(S.sales, 182473); assert.equal(S.salesAll, 1182472);
assert.equal(Math.round(S.pctToDate * 1000), 829);
assert.equal(Math.round(S.pctMonth * 1000), 374);
assert.equal(S.dataTo, "2026-12-14");
assert.equal(summarizeTargets([]).pctToDate, null);
console.log("ok metrics");
