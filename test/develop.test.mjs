// ทดสอบการวิเคราะห์ว่าควรพัฒนาเรื่องอะไร
import { stageStats, developPlan, issueSummary, median } from "../src/lib/develop.js";
let bad = 0; const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) bad++; };
ok(median([3, 1, 2]) === 2 && median([]) === null, "ค่ากลาง");
// 3 คน ลีด 100 ทุกคน · a = มาตรฐาน · b = ปิดการขายต่ำ · c = มูลค่าต่อออเดอร์ต่ำ + ลา 2 วัน
const day = (id, o) => ({ work_date: "2026-12-01", employee_id: id, leads_assigned: 100, leads_called: 100, answered: 50, orders: 10, sales: 5000, ...o });
const rows = [day("a"), day("b", { orders: 5, sales: 2500 }), day("c", { sales: 3000 }),
  { work_date: "2026-12-02", employee_id: "c", sales: null, status_code: "SL" }, { work_date: "2026-12-03", employee_id: "c", sales: null, status_code: "OFF" }];
const st = stageStats(rows, (c) => c && c !== "OFF");
ok(st.get("b").close === 0.1 && st.get("c").basket === 300 && st.get("c").leave === 1, "แตกขั้น: ปิดการขาย 10% · มูลค่าต่อออเดอร์ 300 · ลา 1 วัน (ไม่นับ OFF)");
const people = ["a", "b", "c"].map((id) => ({ employee_id: id, cv: 0 }));
const P = new Map(developPlan(people, st).map((p) => [p.employee_id, p]));
// ค่ากลาง: close 0.2 · basket 500 → b เพิ่มได้ 50 × (0.2 − 0.1) × 500 = 2500 · c เพิ่มได้ 10 × (500 − 300) = 2000
ok(P.get("b").main === "close" && Math.round(P.get("b").opp.close) === 2500, `b ควรพัฒนาการปิดการขาย เพิ่มได้ ฿2,500 (ได้ ${P.get("b").main} ${P.get("b").opp.close})`);
ok(P.get("c").main === "basket" && Math.round(P.get("c").opp.basket) === 2000, "c ควรพัฒนามูลค่าต่อออเดอร์ เพิ่มได้ ฿2,000");
ok(P.get("c").opp.attend === 0, "ลา 1 วัน ไม่ถือเป็นเรื่องที่ต้องพัฒนา");
const st2 = stageStats([...rows, ...["04", "05"].map((d) => ({ work_date: "2026-12-" + d, employee_id: "c", sales: null, status_code: "BL" }))], (c) => c && c !== "OFF");
ok(developPlan(people, st2).find((p) => p.employee_id === "c").opp.attend === 9000, "ลาเกินค่ากลาง 3 วัน = ยอดหาย 3 × ฿3,000");
ok(P.get("a").main === "none" && P.get("a").oppTotal === 0, "a ทำได้ดีทุกขั้น");
const S = issueSummary([...P.values()]);
ok(S[0].key === "close" && S.at(-1).key === "none", "สรุปเรียงตามยอดที่เพิ่มได้ · 'ทำได้ดีทุกขั้น' อยู่ท้าย");
// เทียบในทีม: ใช้ค่ากลางของคนในกลุ่มเดียวกัน
const T = developPlan(people, st, (p) => (p.employee_id === "b" ? [people[1]] : people));
ok(T.find((p) => p.employee_id === "b").main === "none", "เทียบกับทีมตัวเอง (คนเดียว) = ไม่มีส่วนต่าง");
if (bad) { console.log(bad + " failed"); process.exit(1); } else console.log("all passed");
