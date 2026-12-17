// node test/leadExport.test.mjs — ส่งออก 13 คอลัมน์ แล้วนำกลับเข้าได้ค่าเดิม
import { toSupAssignAoa, SUP_ASSIGN_HEADERS } from "../src/lib/leadExport.js";
import { mapHeaders, buildRows } from "../src/lib/leadImport.js";
let fails = 0; const ok = (c, m) => { console.log(c ? "ok  " : "FAIL", m); if (!c) fails++; };
const FIELDS = [["o", "order", ["หมายเลขออเดอร์"]], ["emp", "text", ["รหัสพนักงาน"]], ["code", "text", ["รหัสสินค้า"]], ["p", "text", ["ชื่อสินค้า"]], ["last", "list", ["เหตุผลการโทร"]],
  ["abprod", "text", []], ["note", "text", ["หมายเหตุจากผู้ขาย"]], ["amt", "money", ["ยอดขาย"]], ["newo", "order", ["New Order"]], ["fb", "text", ["Feedback"]], ["hist", "list", ["ผลการโทร"]],
  ["od", "date", ["วันที่ขาย"]], ["gnote", "text", ["หมายเหต"]], ["chk", "list", ["เช็คออร์เดอร์ /สรุปการจัดส่ง"]]].map(([key, kind, aliases]) => ({ key, label: key, kind, aliases }));
const OPTS = { last: [{ label: "ขายได้-COD" }], hist: [{ label: "AB ขายได้" }], chk: [{ label: "นัดจัดส่ง OK" }] };
const rows = [
  { order_no: "9100001", emp_code: "CTLS_0002", nickname: "ดา", vals: { code: "MR-1", p: "ยาหม่อง", last: "ขายได้-COD", note: "ขายกรรไกรเพิ่ม", abprod: "กรรไกร", amt: 790, newo: "4599001", fb: "พอใจ", hist: "AB ขายได้", od: "2026-11-02", gnote: "รับ 25/12", chk: "นัดจัดส่ง OK" } },
  { order_no: "9100002", vals: { code: "MR-2", p: "เตาแก๊ส", abprod: "กระทะ", hist: "AB ขายได้", od: "2026-10-01" } }];
const aoa = toSupAssignAoa(rows);
ok(aoa[0].length === 13 && aoa[0].join() === SUP_ASSIGN_HEADERS.join() && aoa.every((r) => r.length === 13), "13 คอลัมน์ A–M ตามไฟล์ Sup Assign");
ok(aoa[1][1] === "CTLS_0002 ดา" && aoa[1][5] === "ขายกรรไกรเพิ่ม" && aoa[2][5] === "กระทะ" && aoa[2][1] === "", "ผู้ถือ = รหัส + ชื่อเล่น · F = ข้อความปิดการขาย หรือสินค้าที่ AB ขายได้ถ้ายังไม่โทร");
const m = mapHeaders(aoa[0], aoa.slice(1), FIELDS, { "รหัสพนักงาน": "emp" });
const back = buildRows(aoa.slice(1), m, FIELDS, OPTS).items;
const a = back[0].values, src = rows[0].vals;
ok(back.length === 2 && back[0].holder === "CTLS_0002" && a.last === src.last && a.amt === 790 && a.newo === src.newo && a.hist === src.hist && a.od === src.od && a.gnote === src.gnote && a.chk === src.chk,
  "นำไฟล์ที่ส่งออกกลับเข้าได้ค่าเดิม " + JSON.stringify(a));
if (fails) { console.log(fails + " FAILED"); process.exit(1); }
