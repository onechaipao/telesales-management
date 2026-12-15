// ทดสอบ Apps Script (TSM-Runrat-Reasons.gs) ด้วย SpreadsheetApp จำลอง บนไฟล์ Runrat จริง
import fs from "fs"; import vm from "vm"; import * as XLSX from "xlsx";
import { parseRunrat, validateRunrat, issueSheetRows } from "../src/lib/runrat.js";
const file = process.argv[2] || "/tmp/shots-out/runrat.csv";
if (!fs.existsSync(file)) { console.log("skip gas test: no Runrat file", file); process.exit(0); }
const wb = XLSX.read(fs.readFileSync(file, "utf8"), { type: "string", raw: true });
const aoa = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: "" });
let assert = (c, m) => { if (!c) { console.error("FAIL", m); process.exit(1); } };

function run(grid, extraShift) {
  const p = parseRunrat(aoa); validateRunrat(p.rows, { today: "2026-12-09" });
  const items = p.rows.map((r) => [r, r.issues.filter((x) => x.level !== "info")]).filter(([, i]) => i.length);
  const tab = issueSheetRows(items, p.col);
  // จำลอง: แท็บนำเข้าจาก Excel (ตัวเลข = number, ข้อความ = string)
  const sheet = (name, g) => { const s = { name, g, cf: [], hidden: [], getName: () => name,
    getMaxRows: () => g.length + 50, getMaxColumns: () => Math.max(...g.map((r) => r.length)), getLastRow: () => g.length, getLastColumn: () => Math.max(...g.map((r) => r.length)),
    insertColumnsAfter() {}, setColumnWidth() {}, hideColumns(c) { s.hidden.push(c); },
    getConditionalFormatRules: () => s.cf, setConditionalFormatRules(r) { s.cf = r; },
    getDataRange: () => s.getRange(1, 1, g.length, s.getLastColumn()),
    getRange(r, c, nr = 1, nc = 1) { const cell = (i, j) => g[r - 1 + i]?.[c - 1 + j];
      const vals = () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => cell(i, j) ?? ""));
      const rg = { getValues: vals, getDisplayValues: () => vals().map((x) => x.map(String)),
        setValues(v) { v.forEach((row, i) => row.forEach((x, j) => { while (g.length < r + i) g.push([]); g[r - 1 + i][c - 1 + j] = x; })); return rg; },
        clearContent() { rg.setValues(vals().map((x) => x.map(() => ""))); return rg; }, setWrap: () => rg, setFontWeight: () => rg };
      return rg; } }; return s; };
  const runrat = sheet("Runrat", grid), issues = sheet("TSM ปัญหา", tab.map((r) => r.slice()));
  let alertMsg = "";
  const rule = () => { const b = { f: null, bg: null, whenFormulaSatisfied(f) { b.f = f; return b; }, setBackground(x) { b.bg = x; return b; }, setRanges() { return b; },
    build: () => ({ getBooleanCondition: () => ({ getCriteriaValues: () => [b.f] }), bg: b.bg, f: b.f }) }; return b; };
  const ctx = { SpreadsheetApp: { getActive: () => ({ getSheetByName: (n) => [runrat, issues].find((s) => s.name === n) || null, getSheets: () => [runrat, issues] }),
    getUi: () => ({ alert: (m) => { alertMsg = m; }, createMenu: () => ({ addItem() { return this; }, addToUi() {} }) }), newConditionalFormatRule: rule },
    Session: { getScriptTimeZone: () => "Asia/Bangkok" }, Utilities: { formatDate: (d) => d.toISOString().slice(0, 10) } };
  vm.createContext(ctx); vm.runInContext(fs.readFileSync("apps-script/TSM-Runrat-Reasons.gs", "utf8"), ctx);
  ctx.tsmApplyReasons();
  return { p, tab, runrat, issues, alertMsg, ctx };
}

// 1) ปกติ: เหตุผลลงตรงแถวทุกแถว รวมแถวซ้ำ
const grid = aoa.map((r) => r.map((x) => x));
const A = run(grid);
const rc = A.runrat.g[0].indexOf("เหตุผลจาก TSM"), tc = A.runrat.g[0].indexOf("ประเภทปัญหา (TSM)");
assert(tc === 14 && rc === 15, "ประเภทควรอยู่ O และเหตุผลอยู่ P ได้ " + tc + "," + rc);
let hit = 0;
A.tab.slice(1).forEach(([line, , , , , why, code]) => { assert(String(A.runrat.g[line - 1][rc]) === why, "แถว " + line + " เหตุผลไม่ตรง"); assert(A.runrat.g[line - 1][tc] === A.tab.find((x) => x[0] === line)[3] && /^ผิด(พลาด|ปกติ)$/.test(A.runrat.g[line - 1][tc]), "ประเภทแถว " + line); assert(A.runrat.g[line - 1][rc + 1] === code, "รหัสสีแถว " + line); hit++; });
const filled = A.runrat.g.slice(1).filter((r) => r[rc]).length;
assert(filled === A.tab.length - 1, `จำนวนแถวที่มีเหตุผล ${filled} ≠ ${A.tab.length - 1}`);
const dups = A.tab.filter((r) => String(r[5]).includes("ซ้ำกับแถว")).length;
assert(A.runrat.cf.length === 2 && A.runrat.hidden.includes(17), "กฎสี 2 ข้อ + ซ่อนคอลัมน์ P");
console.log(`ok ใส่ครบ ${hit} แถว (ซ้ำ ${dups}) · ${A.alertMsg.split("\n")[0]}`);
// รันซ้ำ: ไม่เพิ่มคอลัมน์/กฎสีซ้ำ
A.ctx.tsmApplyReasons();
assert(A.runrat.g[0].filter((x) => x === "ประเภทปัญหา (TSM)").length === 1 && A.runrat.cf.length === 2, "รันซ้ำแล้วซ้อน");
console.log("ok รันซ้ำไม่ซ้อน");
// 2) มีคนแทรกแถวหลังส่งออก: ต้องไม่ใส่ผิดแถว
const g2 = aoa.map((r) => r.slice()); g2.splice(3000, 0, aoa[3000].slice());
const p0 = parseRunrat(aoa); validateRunrat(p0.rows, { today: "2026-12-09" });
const B = (() => { const save = aoa.slice(); return run(g2); })();
let wrong = 0; B.tab.slice(1).forEach(([line, d, nm, , , why]) => { const row = B.runrat.g[line - 1]; if (String(row[rc] || "").includes(why) && String(row[1]).trim() !== String(nm).trim()) wrong++; });
const res = B.issues.g.slice(1).map((r) => r[7]);
assert(wrong === 0, "ใส่ผิดคน " + wrong);
console.log(`ok แทรกแถว: ใส่ ${res.filter((x) => x === "ใส่แล้ว").length} · ข้าม ${res.filter((x) => String(x).startsWith("ไม่ได้ใส่")).length} (ไม่มีใส่ผิดคน)`);
// 3) ล้าง
A.ctx.tsmClearReasons();
assert(A.runrat.g.slice(1).every((r) => !r[tc] && !r[rc] && !r[rc + 1]), "ล้างไม่หมด");
console.log("ok ล้างเหตุผล");
