// node test/allocate.test.mjs — ทดสอบการแบ่งจำนวนลีด
import { allocate } from "../src/lib/allocate.js";
let fails = 0; const ok = (c, m) => { console.log(c ? "ok  " : "FAIL", m); if (!c) fails++; };
let seed = 3; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const people = Array.from({ length: 17 }, (_, i) => ({ id: "p" + i, hold: i % 4 === 0 ? Math.round(rnd() * 120) : 0, score: Math.round(rnd() * 100), cap: 60 + Math.round(rnd() * 80) }));
for (const mode of ["equal", "cap", "mix"]) {
  const r = allocate({ total: 9602, people, mode, min: 300, max: 620 });
  ok(r.sum === 9602 && r.left === 0 && r.rows.every((x) => x.total >= 300 && x.total <= 620), `${mode}: ผลรวมตรง 9,602 และอยู่ในขั้นต่ำ–เพดาน`);
}
const eq = allocate({ total: 735, people: people.slice(0, 5).map((p) => ({ ...p, hold: 0 })), mode: "equal" });
ok(eq.rows.every((x) => x.total === 147), "เท่ากัน 735 ÷ 5 = 147 (แบบไฟล์ Sup Assign)");
const odd = allocate({ total: 10, people: people.slice(0, 3).map((p) => ({ ...p, hold: 0 })), mode: "equal" });
ok(odd.sum === 10 && Math.max(...odd.rows.map((x) => x.total)) - Math.min(...odd.rows.map((x) => x.total)) <= 1, "ปัดเศษ: 10 ÷ 3 ต่างกันไม่เกิน 1");
const lk = allocate({ total: 9602, people, mode: "mix", min: 300, max: 620, locks: { p1: 500, p2: 300 } });
ok(lk.sum === 9602 && lk.rows[1].total === 500 && lk.rows[1].locked && lk.rows[2].total === 300, "ล็อกรายคน: ค่าคงเดิม คนที่เหลือคำนวณใหม่ ผลรวมยังตรง");
const full = allocate({ total: 20000, people, mode: "mix", min: 300, max: 620 });
ok(full.left === 20000 - 17 * 620 && full.rows.every((x) => x.total === 620 && x.why.includes("เพดาน")), "ทุกคนชนเพดาน: แจ้งเหลือ " + full.left + " ลีด ไม่วนไม่สิ้นสุด");
const few = allocate({ total: 100, people, mode: "mix", min: 300, max: 620 });
ok(few.sum === 100 && few.rows.every((x) => x.total >= 5 && x.total <= 10), "ลีดน้อยกว่าขั้นต่ำรวม: ลดขั้นต่ำลง แบ่งครบ 100");
const over = allocate({ total: 500, people: people.slice(0, 3), mode: "equal", locks: { p0: 400, p1: 300 } });
ok(over.left === -200 && over.rows[2].total === 0, "ล็อกเกินจำนวนลีด: แจ้งเกิน 200");
const nohold = allocate({ total: 300, people: [{ id: "a", hold: 100 }, { id: "b", hold: 0 }], mode: "equal", deductHold: false });
const withhold = allocate({ total: 300, people: [{ id: "a", hold: 100 }, { id: "b", hold: 0 }], mode: "equal" });
ok(nohold.rows[0].total === 150 && withhold.rows[0].total === 100 && withhold.rows[1].total === 200, "หักลีดค้าง: (300+100)/2 − 100 = 100 · ไม่หัก = 150");
ok(allocate({ total: 0, people, mode: "mix" }).sum === 0 && allocate({ total: 50, people: [], mode: "mix" }).left === 50, "ไม่มีลีด / ไม่มีคน");
const half = allocate({ total: 500, people: [{ id: "a" }, { id: "b" }, { id: "h", share: 0.5 }], mode: "equal", min: 0 });
ok(half.rows[2].total === 100 && half.rows[0].total === 200 && half.sum === 500 && /ลาครึ่งวัน/.test(half.rows[2].why), "ลาครึ่งวัน 50%: 200 / 200 / 100");
const halfMin = allocate({ total: 700, people: [{ id: "a" }, { id: "b" }, { id: "h", share: 0.5 }], mode: "mix", min: 300, max: 620 });
ok(halfMin.rows[2].total < halfMin.rows[0].total && halfMin.sum === 700, "ขั้นต่ำของคนลาครึ่งวันลดตามสัดส่วน ไม่ถูกดันขึ้นเท่าคนเต็มวัน");
if (fails) { console.log(fails + " FAILED"); process.exit(1); }
