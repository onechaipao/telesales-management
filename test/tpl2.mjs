import * as XLSX from "xlsx"; import fs from "fs";
import { parseEmployeeRows, parseAssignRows, parsePageRows, sheetAoa, normName } from "../src/lib/parsers.js";
const rd = (f) => XLSX.read(fs.readFileSync(f), { type: "buffer" });
const e = parseEmployeeRows(sheetAoa(rd("/home/claude/work/templates/1_พนักงาน_นำเข้า.xlsx")), { teamCodes: ["A","B","SCM"], statusNames: ["ทำงานอยู่"], shiftCodes: ["M06","M08","A15"] });
const p = parsePageRows(sheetAoa(rd("/home/claude/work/templates/4_ทะเบียนเพจ_นำเข้า.xlsx")), { teamCodes: ["A","B","SCM"] });
const pbn = new Map(); p.rows.forEach((x, i) => { const o = { id: "p" + i, ...x }; pbn.set(normName(x.name), o); if (x.jst_name) pbn.set(normName(x.jst_name), o); });
const emps = new Map(e.rows.map((r, i) => [r.emp_code, { id: "e" + i, ...r }]));
const a = parseAssignRows(sheetAoa(rd("/home/claude/work/bc22/5_จัดเพจ_1-22พ.ย._จากยอดจริงBC_นำเข้า.xlsx")), { pagesByNorm: pbn, employeesByCode: emps, shiftCodes: ["M06","M08","A15"] });
console.log("employees", e.rows.length, e.errors.length, "pages", p.rows.length, p.errors.length, "assign", a.rows.length, "errors", a.errors.length, a.errors.slice(0, 3));
