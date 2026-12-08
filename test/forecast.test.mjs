// node test/forecast.test.mjs
import { makeForecaster } from "../src/lib/forecast.js";
let fails = 0;
const ok = (c, m) => { console.log(c ? "ok  " : "FAIL", m); if (!c) fails++; };
const iso = (d) => new Date(Date.UTC(2026, 9, 1) + d * 86400000).toISOString().slice(0, 10);

// ทีม A: เอ ขายวันละ ~10,000 (วันเสาร์ 12,000), บี ~5,000, ซี เพิ่งเริ่มมา 2 วัน ~8,000
const hist = [];
for (let d = 0; d < 70; d++) {
  const date = iso(d), sat = new Date(date).getUTCDay() === 6;
  hist.push({ work_date: date, employee_id: "a", team: "A", sales: sat ? 12000 : 10000 });
  hist.push({ work_date: date, employee_id: "b", team: "A", sales: sat ? 6000 : 5000 });
}
hist.push({ work_date: iso(68), employee_id: "c", team: "A", sales: 8000 }, { work_date: iso(69), employee_id: "c", team: "A", sales: 8000 });
hist.push({ work_date: iso(60), employee_id: "a", team: "A", sales: 900000 }); // พิมพ์ผิด ต้องถูกตัดทิ้ง

const f = makeForecaster(hist);
const day = iso(70), dowDay = new Date(day).getUTCDay();
const ea = f.expect("a", "A", day);
ok(Math.abs(ea.value / (dowDay === 6 ? 12000 : 10000) - 1) < 0.12, `a ≈ ปกติของตัวเอง (${Math.round(ea.value)})`);
ok(ea.basis === "ประวัติของตัวเอง", "a ใช้ประวัติตัวเอง");
const ec = f.expect("c", "A", day);
ok(ec.n === 2 && ec.weight < 0.3, `c ข้อมูลน้อย ใช้ค่าทีมช่วย (w=${ec.weight.toFixed(2)})`);
const en = f.expect("new", "A", day);
ok(en.value > 0 && en.n === 0, "คนใหม่ไม่มีประวัติ ใช้ค่าเฉลี่ยทีม");
ok(f.expect("x", "Z", day).value === null, "ทีมที่ไม่มีข้อมูลเลย = ไม่ประมาณ");
// ไม่แอบดูอนาคต: วันที่ 10 ต้องไม่ใช้ข้อมูลวันที่ 60 ขึ้นไป
const early = f.expect("a", "A", iso(10));
ok(early.n === 10, `ใช้เฉพาะข้อมูลก่อนวันนั้น (n=${early.n})`);
// วันเสาร์สูงกว่าวันธรรมดา
const sat = [...Array(7).keys()].map((i) => iso(70 + i)).find((x) => new Date(x).getUTCDay() === 6);
const mon = [...Array(7).keys()].map((i) => iso(70 + i)).find((x) => new Date(x).getUTCDay() === 1);
ok(f.expect("a", "A", sat).value > f.expect("a", "A", mon).value, "ปัจจัยวันในสัปดาห์ทำงาน (เสาร์ > จันทร์)");
const d = f.expectDay([{ id: "a", team: "A" }, { id: "b", team: "A" }], mon);
ok(d.total > 14000 && d.total < 16500 && d.low <= d.total && d.high >= d.total, `ยอดรวมรายวัน ${Math.round(d.total)} (${Math.round(d.low)}–${Math.round(d.high)})`);
console.log(fails ? `${fails} FAILED` : "all passed"); process.exit(fails ? 1 : 0);
