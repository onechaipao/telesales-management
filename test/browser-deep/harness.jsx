// ดูหน้าวิเคราะห์เชิงลึกในเบราว์เซอร์จริงด้วยข้อมูลจำลอง (30 คน 3 ทีม 1–14 ธ.ค.)
import React from "react";
import ReactDOM from "react-dom/client";
import "../../src/styles.css";
import TsmDeep from "../../src/screens/TsmDeep";
import TsmDashboard from "../../src/screens/TsmDashboard";
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const teams = [{ code: "A", name: "ทีม A" }, { code: "B", name: "ทีม B" }, { code: "C", name: "ทีม C" }];
const names = "ส้ม เชน ซีน เมย์ พู่กัน น้อยหน่า กบ แอ๊ด นุช ฝ้าย รุทธ์ ออย เฟย แนท โอ๋ ปุ๊กลุ๊ก เอ๋ ดา วุ้นเส้น เอม อู๊ด อั๋น โบว์วี่ แอน ปิคนิค ดาซี ปิงปอง แป้งร่ำ บูม เอื้อง".split(" ");
const employees = names.map((n, i) => ({ id: "e" + i, emp_code: "X_" + i, nickname: n, team: teams[i % 3].code, status: "ทำงานอยู่" }));
const rows = [];
["2026-10", "2026-11", "2026-12"].forEach((m) => { const last = m === "2026-12" ? 14 : 30;
  employees.forEach((e, i) => { const skill = 0.5 + rnd();
    for (let d = 1; d <= last; d++) { const day = `${m}-${String(d).padStart(2, "0")}`;
      const off = (d + i) % 7 === 0, leave = !off && rnd() < 0.03;
      if (off || leave) { rows.push({ work_date: day, employee_id: e.id, emp_code: e.emp_code, team: e.team, sales: null, status_code: off ? "OFF" : ["SL", "BL", "VAC"][i % 3] }); continue; }
      const called = Math.round(80 + rnd() * 40), contact = Math.round(called * (0.6 + rnd() * 0.3)), ans = Math.round(contact * 0.9), orders = Math.round(ans * (0.1 + 0.15 * skill * rnd()));
      rows.push({ work_date: day, employee_id: e.id, emp_code: e.emp_code, team: e.team, sales: orders * Math.round(300 + rnd() * 400), orders, answered: ans, leads_assigned: Math.round(called * 2.5), leads_called: called, contactable: contact, talk_hours: 1 + rnd() * 2.5, status_code: null });
    } }); });
const targets = []; employees.forEach((e) => { for (let d = 1; d <= 31; d++) targets.push({ work_date: `2026-12-${String(d).padStart(2, "0")}`, employee_id: e.id, target: 7862.9 }); });
// range(a, b) ตัดข้อมูลจริง เพื่อให้ fetchAll หยุดวนเมื่อหน้าสุดท้ายสั้นกว่าหน้าเต็ม
const q = (data, extra = {}) => { let d = data; const o = { select: () => o, order: () => o, eq: () => o, in: () => o, lte: () => o, gte: () => o, neq: () => o, limit: () => o,
  range: (a, b) => { d = Array.isArray(data) ? data.slice(a, b + 1) : data; return o; }, then: (a, b) => Promise.resolve({ data: d, error: null, count: 0, ...extra }).then(a, b) }; return o; };
const supabase = {
  from: (t) => q(t === "tls_daily" ? rows : []),
  rpc: (fn) => q(fn === "tsm_daily_targets" ? targets : fn === "tsm_targets" ? employees.map((e) => ({ employee_id: e.id, team: e.team, target_month: 243750, per_day: 7862.9, target_to_date: 110081, sales_to_date: 100000, days_elapsed: 14, data_to: "2026-12-14" })) : []),
};
const leaves = [{ code: "OFF", name: "วันหยุด", color: "#C7CDD4", is_day_off: true }, { code: "SL", name: "ลาป่วย", color: "#C1443B", is_day_off: false }, { code: "BL", name: "ลากิจ", color: "#B2730D", is_day_off: false }, { code: "VAC", name: "ลาพักร้อน", color: "#8B5E83", is_day_off: false }];
const app = { supabase, perms: {}, profile: { email: "a@b.c" }, m: { teams, employees, leaves, statuses: [{ name: "ทำงานอยู่", is_active: true }] }, setTab: () => {}, flash: () => {}, fail: (...x) => console.error("fail", ...x) };
window.__errors = []; window.addEventListener("error", (e) => window.__errors.push(String(e.message)));
const mode = new URLSearchParams(location.search).get("m") || "deep";
ReactDOM.createRoot(document.getElementById("root")).render(<div className="ts-root"><main className="content" style={{ padding: 24 }}>{mode === "dash" ? <TsmDashboard app={app} /> : <TsmDeep app={app} />}</main></div>);
