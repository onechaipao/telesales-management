// node test/leads.test.mjs [lead-sheet-export]
import fs from "fs"; import * as XLSX from "xlsx";
import { assignLeads, funnel, parseLeadSheet } from "../src/lib/leadAssign.js";
let fails = 0; const ok = (c, m) => { console.log(c ? "ok  " : "FAIL", m); if (!c) fails++; };
const leads = Array.from({ length: 101 }, (_, i) => ({ key: i, price: [99, 149, 239, 398, 490, 849, 990][i % 7] }));
const people = [{ id: "a", weight: 0.3 }, { id: "b", weight: 0.2 }, { id: "c", weight: 0.1 }];
const stat = (r) => { const c = {}, v = {}; leads.forEach((l) => { const p = r.assign.get(l.key); c[p] = (c[p] || 0) + 1; v[p] = (v[p] || 0) + l.price; }); return { c, v }; };
let r = assignLeads(leads, people); let s = stat(r);
ok(Math.max(...Object.values(s.c)) - Math.min(...Object.values(s.c)) <= 1, `แบบเท่ากัน จำนวนต่างกันไม่เกิน 1 (${JSON.stringify(s.c)})`);
const per = Object.keys(s.v).map((k) => s.v[k] / s.c[k]); ok((Math.max(...per) - Math.min(...per)) / Math.max(...per) < 0.05, `มูลค่าเฉลี่ยต่อลีดใกล้เคียงกัน (${per.map(Math.round).join(", ")})`);
r = assignLeads(leads, people, { mode: "perf" }); s = stat(r);
ok(s.c.a > s.c.b && s.c.b > s.c.c && s.c.c >= Math.floor(101 / 3 / 2), `ตามผลงาน: เก่งได้มากกว่า แต่ไม่ต่ำกว่าครึ่ง (${JSON.stringify(s.c)})`);
ok(Object.values(s.c).reduce((a, b) => a + b, 0) === 101, "แจกครบทุกลีด");
const locked = leads.map((l) => (l.key < 5 ? { ...l, employee_id: "c", locked: true } : l));
r = assignLeads(locked, people); ok([0, 1, 2, 3, 4].every((k) => r.assign.get(k) === "c"), "ลีดที่ล็อกไม่ถูกย้าย");
r = assignLeads(leads, people, { cap: 20 }); ok(r.unassigned === 41, `จำกัดคนละ 20 เหลือ ${r.unassigned} ลีดไม่ได้แจก`);
const f = funnel([{ outcome: "no_answer" }, { outcome: "sold", sale_amount: 849 }, { outcome: "not_sold" }, {}]);
ok(f.called === 3 && f.contact === 2 && f.sold === 1 && f.sales === 849, "สรุปผลการโทร");
const file = process.argv[2];
if (file && fs.existsSync(file)) {
  const t = fs.readFileSync(file, "utf8"), q = t.split("## Sheet name: Q\n")[1].split("\n## Sheet name:")[0];
  const p = parseLeadSheet(XLSX.utils.sheet_to_json(XLSX.read(q, { type: "string", raw: true }).Sheets.Sheet1, { header: 1, raw: true, defval: "" }));
  console.log("ไฟล์ลีดจริง:", p.rows.length, "แถว · คอลัมน์", p.columns, "· ซ้ำ", p.dups, p.rows[0]);
  ok(p.rows.length > 8000 && p.columns.includes("order_no") && p.rows[0].price === 398, "อ่านไฟล์ลีดจริงของหัวหน้าได้");
}
console.log(fails ? `${fails} FAILED` : "all passed"); process.exit(fails ? 1 : 0);
