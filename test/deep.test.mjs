// ทดสอบฟังก์ชันของหน้าวิเคราะห์เชิงลึก
import { teamMedian, weekdayFactor, attendanceGrid, funnelOf } from "../src/lib/deep.js";
let bad = 0; const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) bad++; };
ok(teamMedian([3, 1, 2]) === 2 && teamMedian([1, 2, 3, 4]) === 2.5 && teamMedian([]) === 0 && teamMedian([NaN, 5]) === 5, "ค่ากลาง (ไม่นับค่าว่าง)");
// 1 ธ.ค. 2569 = วันอังคาร
const rows = [
  { work_date: "2026-12-01", employee_id: "a", sales: 1000 }, { work_date: "2026-12-01", employee_id: "b", sales: 3000 },
  { work_date: "2026-12-08", employee_id: "a", sales: 2000 }, { work_date: "2026-12-05", employee_id: "a", sales: 4000 },
  { work_date: "2026-12-05", employee_id: "b", sales: null, status_code: "SL" }, { work_date: "2026-12-06", employee_id: "b", sales: null, status_code: "OFF" },
];
const w = weekdayFactor(rows), tue = w.rows.find((r) => r.d === "อ"), sat = w.rows.find((r) => r.d === "ส");
ok(w.rows[0].d === "จ" && w.rows.length === 7, "เรียง จ–อา");
ok(tue.avg === 2000 && Math.round(tue.idx) === 80 && tue.heads === 1.5, `อังคาร: เฉลี่ย 2000 ต่อคน ดัชนี 80 คนมา 1.5 (ได้ ${tue.avg} ${tue.idx} ${tue.heads})`);
ok(sat.avg === 4000 && w.weeks === 2, "เสาร์ 4000 · 2 สัปดาห์");
const leaves = new Map([["SL", { code: "SL", name: "ลาป่วย", color: "#C1443B", is_day_off: false }], ["OFF", { code: "OFF", name: "วันหยุด", color: "#C7CDD4", is_day_off: true }]]);
const g = attendanceGrid(rows, "2026-12-01", "2026-12-31", leaves);
ok(g.days.length === 8 && g.days.at(-1) === "2026-12-08", "แสดงถึงวันล่าสุดที่มีข้อมูล");
ok(g.byCode.find((x) => x.code === "SL").days === 1 && g.topLeave.length === 1 && g.topLeave[0].id === "b" && g.topLeave[0].n === 1, "นับวันลา ไม่นับวันหยุดประจำ");
const pb = g.people.find((p) => p.id === "b");
ok(pb.cells[0].label === "ทำงาน" && pb.cells[1].label === "ไม่มีข้อมูล" && pb.cells[4].code === "SL", "ช่องปฏิทิน ทำงาน / ไม่มีข้อมูล / ลา");
const f = funnelOf([{ leads_assigned: 100, leads_called: 50, contactable: 30, answered: 20, orders: 5 }]);
ok(f.length === 5 && f[4].n === 5 && f[1].rate.startsWith("50.0%") && f[4].rate.startsWith("25.0%"), "ช่องทางรั่ว 5 ขั้น และอัตราเทียบขั้นก่อน");
ok(funnelOf([{ answered: 10, orders: 2 }]).length === 2, "ไม่มีข้อมูลลีด: แสดงเฉพาะขั้นที่มี");
if (bad) { console.log(bad + " failed"); process.exit(1); } else console.log("all passed");
