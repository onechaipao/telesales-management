// ตรวจฟอร์มท้าดวล + การ์ด ด้วยข้อมูลตัวอย่าง (jsdom)
import React from "react";
import ReactDOM from "react-dom/client";
import Arena from "../../src/screens/Arena";
const t = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10), plus = (n) => new Date(Date.parse(t + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const duels = [
  { id: "d1", kind: "person", mode: "challenge", metric: "orders", source: "lead", d_from: t, d_to: plus(2), status: "active", exp: 30, a_name: "ดา", b_name: "แอน", a_value: 3, b_value: 2 },
  { id: "d2", kind: "person", mode: "challenge", metric: "orders", source: "bc", d_from: plus(-3), d_to: plus(-1), status: "active", judging: true, bc_last: plus(-2), exp: 30, a_name: "บี", b_name: "ซี" },
  { id: "d3", kind: "person", mode: "challenge", metric: "conversion", source: "bc", d_from: plus(1), d_to: plus(1), status: "pending", exp: 30, a_name: "อี", b_name: "เอฟ" },
];
const q = () => { const o = { select: () => o, eq: () => o, order: () => o, limit: () => o, then: (f) => Promise.resolve({ data: [{ value: { duels: { metrics: ["orders", "conversion"], max_days: 7, exp: 30 } } }] }).then(f) }; return o; };
const supabase = { from: q, rpc: async (fn) => fn === "arena_duels" ? { data: duels } : fn === "arena_people" ? { data: [{ employee_id: "e2", nickname: "แอน", emp_code: "C2", team: "C" }] } : fn === "game_get_setting" ? { data: { duels: { metrics: ["orders", "conversion"], max_days: 7, exp: 30 } } } : { data: null } };
ReactDOM.createRoot(document.getElementById("root")).render(<Arena supabase={supabase} />);
