import * as XLSX from "xlsx";
import fs from "fs";
import { parseBcWorkbook, parseFbWorkbook, parseSalesperson, parseThaiDateText, parseDate, buildRosterAoa, parseRosterAoa, parseHour } from "../src/lib/parsers.js";
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log("FAIL", m); } else console.log("ok  ", m); };

// BC csv read as UTF-8 text with raw:true (exactly what the app does for .csv)
const csv = fs.readFileSync("/home/claude/work/bc_in/bc.csv", "utf8");
const bcWb = XLSX.read(csv, { type: "string", raw: true });
const bc = parseBcWorkbook(bcWb);
const bcTotal = bc.rows.reduce((s, r) => s + r.sales, 0);
ok(bc.rows.length === 10516, `BC rows ${bc.rows.length} == 10516 (python melt)`);
ok(Math.abs(bcTotal - 16693148.87) < 0.01, `BC total ${bcTotal.toFixed(2)} == 16693148.87`);
ok(bc.dates.length === 15 && bc.dates[0] === "2026-11-01" && bc.dates[14] === "2026-11-15", `BC dates ${bc.dates[0]}..${bc.dates.at(-1)} day-first`);
const sp = parseSalesperson("SCM_0001/ภิญญาพัชญ์ สุภาพแท้ (หนูนา)");
ok(sp.code === "SCM_0001" && sp.first === "ภิญญาพัชญ์" && sp.last === "สุภาพแท้" && sp.nickname === "หนูนา" && sp.team === "SCM", "salesperson parsed " + JSON.stringify(sp));
ok(parseSalesperson("A_0017/พรรณราย  ทรัพย์สิน (ส้มส้ม)").team === "A", "team A from code");

// BC as xlsx too (roundtrip through a workbook)
const x = XLSX.write(bcWb, { type: "buffer", bookType: "xlsx" });
const bc2 = parseBcWorkbook(XLSX.read(x, { type: "buffer" }));
ok(bc2.rows.length === 10516, "BC from .xlsx gives same rows");

// Facebook report: the real 23-sheet workbook
const fbWb = XLSX.read(fs.readFileSync("/home/claude/work/fb_in/fb.xlsx"), { type: "buffer" });
const fb = parseFbWorkbook(fbWb);
ok(fb.days.length === 17, `FB days ${fb.days.length} == 17; skipped: ${fb.skipped.join(", ")}; warnings: ${fb.warnings.join(" | ")}`);
const exp = JSON.parse(fs.readFileSync("test/fb_expected.json", "utf8"));
for (const d of fb.days) {
  const e = exp[d.date];
  const good = e && d.totals.leads === e.leads && d.totals.orders === e.orders && Math.abs(d.totals.sales - e.sales) < 0.01
    && d.headerTotals.leads === e.leads && d.pages.length === e.pages;
  ok(good, `${d.date} sheet ${d.sheet}: pages ${d.pages.length}/${e?.pages} leads ${d.totals.leads}/${e?.leads} orders ${d.totals.orders}/${e?.orders} sales ${d.totals.sales}/${e?.sales} campaigns ${d.campaigns.length}/${e?.camps} mismatch ${d.leadMismatch}`);
}
const allCamps = fb.days.reduce((s, d) => s + d.campaigns.length, 0);
ok(allCamps === 14511, `campaign rows ${allCamps} == 14511`);
ok(fb.days.some((d) => d.pages.some((p) => p.note === "แอดมินคีย์ออเดอร์ย้อนหลัง")), "column-A note kept");
// combined file made earlier (PAGE_DAILY long sheet)
const comb = parseFbWorkbook(XLSX.read(fs.readFileSync("/home/claude/work/Facebook_Page_Sales_Nov1-17.xlsx"), { type: "buffer" }), { onlySheets: ["PAGE_DAILY"] });
ok(comb.days.length === 17 && comb.days.reduce((s, d) => s + d.totals.leads, 0) === 240540, `combined PAGE_DAILY: ${comb.days.length} days, leads ${comb.days.reduce((s, d) => s + d.totals.leads, 0)}`);

ok(parseThaiDateText("Sale Report\nวันที่ 17 พ.ย. 2569") === "2026-11-17", "thai title date");
ok(parseDate("01/11/2026") === "2026-11-01", "dd/mm/yyyy");
ok(parseDate("31/02/2026") === "", "invalid date rejected");

// roster roundtrip
const emps = [{ id: "e1", emp_code: "SCM_0001", nickname: "หนูนา", first_name: "a", last_name: "b", team: "SCM" }];
const rk = new Map([["2026-11-01|e1", { shift_code: "M08" }], ["2026-11-02|e1", { leave_code: "OFF" }]]);
const aoa = buildRosterAoa({ year: 2026, month: 11, employees: emps, rosterByKey: rk });
ok(aoa[0].length === 4 + 30, "roster grid has 30 day columns for Nov");
aoa[1][4 + 2] = "a15"; aoa[1][4 + 3] = "XX";
const pr = parseRosterAoa(aoa, { year: 2026, month: 11, employeesByCode: new Map([["SCM_0001", emps[0]]]), shiftCodes: ["M06", "M08", "A15"], leaveCodes: ["OFF", "SICK"] });
ok(pr.changes.length === 3 && pr.changes[2].shift_code === "A15" && pr.errors.length === 1 && pr.clears.length === 26, `roster parse changes ${pr.changes.length} clears ${pr.clears.length} errors ${pr.errors.length}`);
// hourly leads in the campaign sheet
ok([parseHour(14), parseHour(0.5), parseHour("08:00-08:59"), parseHour("14.00"), parseHour("25"), parseHour("")].join() === "14,12,8,14,,", "parseHour: number, Excel fraction, ranges, junk");
{
  const ws = XLSX.utils.aoa_to_sheet([["วันที่", "ชื่อเพจ", "ชื่อแคมเปญ", "เวลา", "Inbox", "Comment", "Total"],
    ["2026-11-10", "เพจ A", "c1", "02:00", 3, 1, 10], ["2026-11-10", "เพจ A", "c2", "10:00", 4, 2, 0], ["2026-11-10", "เพจ A", "c3", "10:30", 0, 0, 0]]);
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "S");
  const r = parseFbWorkbook(wb);
  const h = r.days[0].hourly;
  ok(h.length === 2 && h.find((x) => x.hour === 2).leads === 4 && h.find((x) => x.hour === 10).leads === 6, "campaign sheet with a time column → leads per hour");
}
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
