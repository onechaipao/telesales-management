// node test/scores.test.mjs <runrat-export> <trainer-analysis.json> — เทียบคะแนน TSM กับแท็บ Trainer Analysis
import fs from "fs"; import * as XLSX from "xlsx";
import { parseRunrat } from "../src/lib/runrat.js";
import { monthScores, percentRank } from "../src/lib/scores.js";
let fails = 0; const ok = (c, m) => { console.log(c ? "ok  " : "FAIL", m); if (!c) fails++; };
ok(percentRank([1, 2, 3, 4, 5], 3) === 0.5 && percentRank([1, 2, 2, 3], 2) === 0.333 && percentRank([1, 2, 3, 4, 5, 6, 7], 6) === 0.833 && percentRank([5], 5) === 0, "PERCENTRANK.INC (ปัด 3 ตำแหน่ง, ค่าซ้ำได้อันดับต่ำสุด)");
const [file, taFile, month = "2026-12"] = process.argv.slice(2);
if (file && taFile) {
  const t = fs.readFileSync(file, "utf8").split("## Sheet name: Daily")[0].replace(/^## Sheet name: Runrat\n/, "");
  const aoa = XLSX.utils.sheet_to_json(XLSX.read(t, { type: "string", raw: true }).Sheets.Sheet1, { header: 1, raw: true, defval: "" });
  const rows = parseRunrat(aoa).rows.filter((r) => r.work_date?.startsWith(month)).map((r) => ({ ...r, employee_id: r.emp_code }));
  const mine = new Map(monthScores(rows, month + "-01").map((p) => [p.employee_id, p]));
  const ta = JSON.parse(fs.readFileSync(taFile, "utf8")).values;
  const n = (s) => +String(s).replace(/[,%]/g, "");
  const cols = [["sales", 3, 1], ["orders", 4, 1], ["conversion", 5, 100], ["contact", 6, 100], ["perHour", 7, 1], ["perLead", 8, 1], ["basket", 9, 1], ["cv", 10, 100],
    ["result", 11, 1], ["convScore", 12, 1], ["efficiency", 13, 1], ["consistency", 14, 1], ["overall", 15, 1], ["potential", 16, 1], ["priority", 21, 1]];
  let worst = 0, bad = [];
  for (const r of ta) {
    const p = mine.get(r[0].split(" ")[0]);
    if (!p) { bad.push(`${r[0]}: ไม่พบใน TSM`); continue; }
    for (const [k, i, mul] of cols) {
      const a = +(p[k] * mul).toFixed(k === "sales" || k === "orders" ? 0 : 1), b = n(r[i]);
      const tol = ["conversion", "contact", "cv"].includes(k) ? 0.11 : 0.11;
      const d = Math.abs(a - b); if (d > tol && !(k === "conversion" && Math.abs(a - b) < 0.011)) bad.push(`${r[0]} ${k}: TSM ${a} ชีต ${b}`); worst = Math.max(worst, ["sales", "orders"].includes(k) ? 0 : d);
    }
    if (p.group !== r[20]) bad.push(`${r[0]} group: ${p.group} vs ${r[20]}`);
    if (p.gap !== r[22]) bad.push(`${r[0]} gap: ${p.gap} vs ${r[22]}`);
  }
  console.log(bad.slice(0, 15).join("\n"));
  ok(!bad.length, `ทุกคน ทุกคะแนนตรงกับชีต (${ta.length} คน, ${cols.length} ค่า + กลุ่ม + จุดอ่อน)`);
}
console.log(fails ? `${fails} FAILED` : "all passed"); process.exit(fails ? 1 : 0);
