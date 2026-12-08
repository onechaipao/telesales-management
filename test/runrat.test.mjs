// node test/runrat.test.mjs [path-to-runrat-export]  — ทดสอบตัวอ่าน/ตัวตรวจ Runrat
import fs from "fs";
import * as XLSX from "xlsx";
import { parseRunrat, validateRunrat, parseDaily, parseDate, hmToHours, msToSec, splitName, parseSheetLink } from "../src/lib/runrat.js";
let fails = 0; const ok = (c, m) => { console.log(c ? "ok  " : "FAIL", m); if (!c) fails++; };
const aoaOf = (csv) => XLSX.utils.sheet_to_json(XLSX.read(csv, { type: "string", raw: true }).Sheets.Sheet1, { header: 1, raw: true, defval: "" });

ok(parseDate("1/9/2025") === "2025-09-01" && parseDate("01/10/26") === "2026-10-01" && parseDate("1-Sep-2025") === "2025-09-01" && parseDate("6/12/2569") === "2026-12-06" && parseDate("31/2/2026") === null, "อ่านวันที่หลายรูปแบบ");
ok(Math.abs(hmToHours(2.05) - (2 + 5 / 60)) < 1e-9 && hmToHours(0.39) === 0.65 && hmToHours(1.8) === null, "ชม.นาที -> ชั่วโมง (0.39 = 39 นาที, 1.80 ผิด)");
ok(msToSec(1.29) === 89 && msToSec(2.05) === 125, "นาที.วินาที -> วินาที");
ok(splitName("ATLS_0001 พี่เอื้อง")?.emp_code === "ATLS_0001" && splitName("พี่เอื้อง") === null, "แยกรหัสพนักงาน");
ok(parseSheetLink("https://docs.google.com/spreadsheets/d/1SRIz8bTG7HIFbXsKxzVUrzeX8kIy64jtcbGyPEzbjdg/edit#gid=1914299422")?.gid === "1914299422", "อ่านลิงก์ชีต");

const synth = `Date,TLS Name,TEAM,Gross Sales,Order,Basket,Total Call1CALL,Answer Call  ,Talk Time/Day (Hr.),% Success Rate,Total Lead Assign,Total called,Contactable,Avg:Talk Time /Min
6/12/2026,ATLS_0003 ซีน,A,"8,170",25,327,,77,2.05,32.47%,282,94,73,1.37
6/12/2026,ATLS_0003 ซีน,A,"8,170",25,327,,77,2.05,32.47%,282,94,73,1.37
6/12/2026,ATLS_0012 ส้ม,A,VAC,0,,,,,,0,0,0
7/12/2026,CTLS_0011 นุ้ย,C,"4,000",5,800,,62,0.03,8.06%,150,70,50,1.37
7/12/2026,BTLS_0001 รุทธ์,B,"13,220",21,630,,61,1.80,34.43%,280,71,90,2.16
7/12/2026,BTLS_0013 เฟย,B,"5,000",10,500,,60,2:05,16.67%,280,71,50,2.05
32/12/2026,BTLS_0004 โอ๋,B,100,1,100,,10,0.20,10%,10,10,5,1.00
7/12/2026,ผิดรูปแบบ,B,100,1,100,,10,0.20,10%,10,10,5,1.00
9/12/2099,ATLS_0001 พี่เอื้อง,A,100,1,100,,10,0.20,10%,10,10,5,1.20`;
const p = parseRunrat(aoaOf(synth)); validateRunrat(p.rows, { today: "2026-12-08" });
const lv = (line, level) => p.rows.find((r) => r.line === line).issues.filter((x) => x.level === level).map((x) => x.kind);
ok(lv(3, "error").includes("dup"), "จับแถวซ้ำ");
ok(p.rows.find((r) => r.line === 4).status_code === "VAC", "รหัสลาในช่องยอดขาย");
ok(lv(5, "warn").includes("talk_vs_avg"), "เวลาคุยไม่ตรงกับเวลาเฉลี่ย (แบบแถวของนุ้ย)");
ok(lv(6, "warn").includes("field") && lv(6, "warn").includes("contact_gt_called"), "นาทีเกิน 59 และ ลีดติดต่อได้ > ลีดที่โทร (เตือน แต่ยังนำเข้ายอดได้)");
ok(lv(8, "error").length && lv(9, "error").length, "วันที่ผิด / ชื่อผิดรูปแบบ");
ok(lv(10, "error").includes("future"), "วันในอนาคต");
ok(!lv(2, "warn").length && !lv(2, "error").length && !lv(7, "error").length && !lv(7, "warn").length, "แถวปกติไม่ถูกเตือน (รวมเวลาแบบ 2:05)");

const file = process.argv[2];
if (file && fs.existsSync(file)) {
  const t = fs.readFileSync(file, "utf8"); const [runrat, daily] = t.split("## Sheet name: Daily");
  const real = parseRunrat(aoaOf(runrat.replace(/^## Sheet name: Runrat\n/, ""))); validateRunrat(real.rows, { today: "2026-12-08" });
  const count = (lvl) => real.rows.filter((r) => r.issues.some((x) => x.level === lvl)).length;
  const kinds = {}; real.rows.forEach((r) => r.issues.forEach((x) => { kinds[x.level + ":" + x.kind] = (kinds[x.level + ":" + x.kind] || 0) + 1; }));
  console.log(`ไฟล์จริง: ${real.rows.length} แถว · ผิดพลาด ${count("error")} · ผิดปกติ ${count("warn")}`, kinds);
  ok(real.rows.length > 12000 && count("error") < 50, "ไฟล์จริงอ่านได้เกือบทั้งหมด");
  ok(real.rows.filter((r) => r.talk_hours != null).length > 7000, "อ่านเวลาแบบ 2:05 ได้");
  const d = parseDaily(aoaOf(daily.replace(/^ \n/, "")));
  console.log("เป้ารายวัน:", d.targets.length, d.targets[0]);
  ok(d.targets.length > 100, "อ่านเป้าจากแท็บ Daily");
}
console.log(fails ? `${fails} FAILED` : "all passed"); process.exit(fails ? 1 : 0);
