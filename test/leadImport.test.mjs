// node test/leadImport.test.mjs [ไฟล์ Sup Assign จริง]  — ทดสอบตัวนำเข้าลีด (ไฟล์จริงไม่เก็บใน repo)
import fs from "fs";
import * as XLSX from "xlsx";
import { normalizeOrderNo, toIsoDate, mapHeaders, buildRows, applyUnknown, resolveDups, matchOption, colLetter } from "../src/lib/leadImport.js";
let fails = 0; const ok = (c, m) => { console.log(c ? "ok  " : "FAIL", m); if (!c) fails++; };

const FIELDS = [
  { key: "o", label: "เลขออเดอร์", kind: "order", aliases: ["หมายเลขคำสั่งซื้อภายใน", "หมายเลขออเดอร์"] },
  { key: "emp", label: "ผู้ถือ", kind: "text", aliases: ["รหัสพนักงาน"] },
  { key: "code", label: "รหัสสินค้า", kind: "text", aliases: ["รหัสสินค้า"] },
  { key: "p", label: "ชื่อสินค้า", kind: "text", aliases: ["ชื่อสินค้า"] },
  { key: "pr", label: "ราคา", kind: "money", aliases: ["ราคา"] },
  { key: "last", label: "เหตุผลการโทร", kind: "list", aliases: ["เหตุผลการโทร"] },
  { key: "abprod", label: "สินค้าที่ทีม AB ขายได้", kind: "text", aliases: [] },
  { key: "note", label: "หมายเหตุ", kind: "text", aliases: ["หมายเหตุจากผู้ขาย"] },
  { key: "amt", label: "ยอดขาย", kind: "money", aliases: ["ยอดขาย"] },
  { key: "newo", label: "New Order", kind: "order", aliases: ["เลขที่ออร์เดอร์ใหม่", "New Order"] },
  { key: "fb", label: "Feedback", kind: "text", aliases: ["Feedback"] },
  { key: "hist", label: "ประวัติลีด", kind: "list", aliases: ["ผลการโทร", "ประวัติลีด"] },
  { key: "od", label: "วันที่ออเดอร์เดิม", kind: "date", aliases: ["วันที่ขาย"] },
  { key: "gnote", label: "หมายเหตุทั่วไป", kind: "text", aliases: ["หมายเหต", "หมายเหตุ"] },
  { key: "chk", label: "เช็คออร์เดอร์", kind: "list", aliases: ["เช็คออร์เดอร์", "เช็คออร์เดอร์ /สรุปการจัดส่ง"] },
];
const OPTS = {
  last: [{ label: "ขายได้-COD", synonyms: ["ขายได้/COD"] }, { label: "ขายได้-นัดจัดส่ง" }, { label: "ไม่รับสาย" }, { label: "เก่า", synonyms: [], archived_at: "2026-01-01" }],
  hist: [{ label: "AB ขายได้" }, { label: "ไม่เคยโทร", synonyms: ["Lead Team A&B ไม่ได้โทร"] }],
  chk: [{ label: "นัดจัดส่ง OK" }],
};

ok(normalizeOrderNo("4584120.0") === "4584120" && normalizeOrderNo(4306727) === "4306727" && normalizeOrderNo(" 43 067 ") === "43067" && normalizeOrderNo("") === "", "เลขออเดอร์ตัด .0 และช่องว่าง");
ok(toIsoDate(46328.41243) === "2026-11-02" && toIsoDate("12/11/2569") === "2026-11-12" && toIsoDate("2026-11-10 00:00:00") === "2026-11-10" && toIsoDate("พรุ่งนี้") === null && toIsoDate(790) === null, "วันที่: ซีเรียล Excel มีเวลา, พ.ศ., ข้อความมีเวลา, ตัวเลขทั่วไปไม่ใช่วันที่");
ok(colLetter(0) === "A" && colLetter(12) === "M" && colLetter(26) === "AA", "ชื่อคอลัมน์ A..AA");
ok(matchOption(" ขายได้/cod ", OPTS.last) === "ขายได้-COD" && matchOption("เก่า", OPTS.last) === null, "จับคู่คำพ้อง ไม่จับตัวเลือกที่เก็บเข้าคลัง");

// ไฟล์จำลองรูปแบบ Sup Assign (หัว K เป็นตัวเลข, F คือสินค้าที่ AB ขายได้ ตามรูปแบบไฟล์ที่จำไว้)
const H = ["หมายเลขออเดอร์", "รหัสพนักงาน", "รหัสสินค้า", "ชื่อสินค้า", "เหตุผลการโทร", "หมายเหตุจากผู้ขาย", "ยอดขาย", "New Order", "Feedback", "ผลการโทร", 0, "หมายเหต", "เช็คออร์เดอร์ /สรุปการจัดส่ง", ""];
const R = [
  ["4306727.0", "CTLS_0002 ดา", "MR-1", "ยาหม่อง", "", "กรรไกร", "", "", "", "AB ขายได้", 46328.41, "", "", ""],
  [4307148, "CTLS_0005 แอน", "MR-2", "เตาแก๊ส", "ขายได้/COD", "x", "1,290", "4583808.0", "พอใจ", "Lead Team A&B ไม่ได้โทร", 46329, "รับของ 25/12", "นัดจัดส่ง OK", ""],
  ["", "", "", "", "", "", "", "", "", "", "", "", "", ""],
  ["", "CTLS_0002 ดา", "MR-3", "ไม่มีเลข", "", "", "", "", "", "", 46329, "", "", ""],
  ["4306727", "CTLS_0007 โบว์", "MR-1", "ยาหม่อง", "ขายได้ไหม", "", "", "", "", "ลูกค้าประจำ", 46330, "", "", ""],
];
const map = mapHeaders(H, R, FIELDS, { "หมายเหตุจากผู้ขาย": "abprod" });
const k = Object.fromEntries(map.map((m) => [m.letter, m.key + ":" + m.by]));
ok(k.A === "o:alias" && k.B === "null:null" && k.F === "abprod:template" && k.J === "hist:alias" && k.K === "od:value" && k.L === "gnote:alias" && k.M === "chk:alias" && k.N === "null:null",
  "จับคู่หัวคอลัมน์: ชื่อที่รู้จัก, รูปแบบที่จำไว้ (F→สินค้าที่ AB ขายได้), K หัวเป็นตัวเลขจับจากค่าวันที่ " + JSON.stringify(k));
ok(mapHeaders(H, R, FIELDS).find((m) => m.letter === "F").key === "note", "ไม่มีรูปแบบที่จำไว้: F ใช้ชื่อหัวที่รู้จัก (หมายเหตุ)");
ok(mapHeaders(H, R, FIELDS, { "ยอดขาย": "" }).find((m) => m.letter === "G").key === null, "รูปแบบที่จำไว้ตั้งว่าไม่ใช้ → ไม่จับคู่");

ok(mapHeaders(H, R, FIELDS, { "รหัสพนักงาน": "emp" }).find((m) => m.letter === "B").key === "emp", "ผู้ถือใช้ได้เมื่อเลือกเอง/รูปแบบที่จำไว้ระบุ");
const b = buildRows(R, mapHeaders(H, R, FIELDS, { "หมายเหตุจากผู้ขาย": "abprod", "รหัสพนักงาน": "emp" }), FIELDS, OPTS);
const two = b.items.find((x) => x.order_no === "4307148");
ok(b.items.length === 3 && b.bad.length === 1 && b.bad[0].row === 5, "ข้ามแถวว่าง · แถวไม่มีเลขออเดอร์แจ้งเลขแถว Excel (5)");
ok(two.holder === "CTLS_0005" && two.values.last === "ขายได้-COD" && two.values.amt === 1290 && two.values.newo === "4583808" && two.values.hist === "ไม่เคยโทร" && two.values.od === "2026-11-03",
  "แปลงค่าตามชนิด: ผู้ถือ, คำพ้อง, เงินมีจุลภาค, เลขออเดอร์ใหม่, วันที่ " + JSON.stringify(two.values));
ok(b.unknown.length === 2 && b.unknown.some((u) => u.key === "hist" && u.value === "ลูกค้าประจำ") && b.unknown.some((u) => u.key === "last" && u.value === "ขายได้ไหม"), "ค่าที่ไม่รู้จักแยกออกมา");
const last = b.items.find((x) => x.holder === "CTLS_0007");
ok(last.raw.hist === "ลูกค้าประจำ" && !("hist" in last.values), "ค่าที่ไม่รู้จักเก็บเป็นค่าดิบ ไม่ทิ้ง");
ok(b.dups.length === 1 && b.dups[0].order_no === "4306727" && b.dups[0].rows.join() === "2,6", "ออเดอร์ซ้ำในไฟล์ (แถว 2, 6)");
ok(resolveDups(b.items).filter((x) => x.order_no === "4306727")[0].row === 6 && resolveDups(b.items, { 4306727: 2 }).filter((x) => x.order_no === "4306727")[0].holder === "CTLS_0002", "ซ้ำในไฟล์: ค่าเริ่มต้นแถวล่างสุด หรือเลือกแถวเอง");
const fixed = applyUnknown(b.items, { "hist\u0000ลูกค้าประจำ": { action: "map", to: "AB ขายได้" }, "last\u0000ขายได้ไหม": { action: "drop" } });
const f6 = fixed.find((x) => x.holder === "CTLS_0007");
ok(f6.values.hist === "AB ขายได้" && !f6.raw.hist && !f6.raw.last && !("last" in f6.values) && b.items.find((x) => x.holder === "CTLS_0007").raw.hist, "จัดการค่าที่ไม่รู้จัก: จับคู่ / ทิ้ง (ไม่แก้ข้อมูลเดิม)");

// ไฟล์จริง (ถ้าส่งมา)
const real = process.argv[2];
if (real && fs.existsSync(real)) {
  const wb = XLSX.read(fs.readFileSync(real), { type: "buffer" });
  const aoa = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: "" });
  const m = mapHeaders(aoa[0], aoa.slice(1), FIELDS, { "หมายเหตุจากผู้ขาย": "abprod", "รหัสพนักงาน": "emp" });
  ok(mapHeaders(aoa[0], aoa.slice(1), FIELDS, { "หมายเหตุจากผู้ขาย": "abprod" }).every((x) => x.key !== "emp"), "ไฟล์จริง: ค่าเริ่มต้นไม่ใช้คอลัมน์รหัสพนักงาน → เข้าคลังรอแบ่ง");
  const r = buildRows(aoa.slice(1), m, FIELDS, OPTS);
  const per = {}; r.items.forEach((x) => { per[x.holder] = (per[x.holder] || 0) + 1; });
  ok(r.items.length === 735 && r.dups.length === 0 && r.bad.length === 0 && Object.values(per).every((n) => n === 147) && Object.keys(per).length === 5, "ไฟล์จริง: 735 ลีด 5 คน คนละ 147 ไม่มีซ้ำ/เสีย");
  ok(r.items.filter((x) => x.values.hist === "ไม่เคยโทร").length === 510 && r.items.filter((x) => x.values.hist === "AB ขายได้").length === 225 && r.unknown.length === 0, "ไฟล์จริง: ไม่เคยโทร 510 · AB ขายได้ 225 · ไม่มีค่าที่ไม่รู้จัก");
  const ds = r.items.map((x) => x.values.od).sort();
  ok(ds[0] === "2026-09-12" && ds.at(-1) === "2026-11-10" && r.items.every((x) => x.values.od), "ไฟล์จริง: วันที่ออเดอร์ 12 ก.ย.–10 พ.ย. ครบทุกแถว (K หัวเป็นตัวเลข)");
}
if (fails) { console.log(fails + " FAILED"); process.exit(1); }
