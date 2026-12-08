// Real-browser check of the knowledge screens (staff + admin) with a fake backend.
import React from "react";
import ReactDOM from "react-dom/client";
import "../../src/styles.css";
import { Knowledge } from "../../src/screens/StaffParts";
import StaffApp from "../../src/screens/StaffApp";
import KnowledgeAdmin from "../../src/screens/Knowledge";
import { PDFDocument } from "pdf-lib";

const body = '<h2>ขั้นตอนแรก</h2><p>' + 'เนื้อหายาว ๆ สำหรับทดสอบการเลื่อนอ่าน '.repeat(40) + '</p><h3>รายละเอียดย่อย</h3><div class="rt-callout" data-type="tip"><p>เคล็ดลับ: ถามความต้องการลูกค้าก่อน</p></div><table><tbody><tr><th>รุ่น</th><th>ราคา</th></tr><tr><td>A</td><td>990</td></tr></tbody></table><figure class="rt-fig" data-size="m"><img src="/cover.jpg"><figcaption>รูปประกอบ</figcaption></figure><h2>ขั้นตอนที่สอง</h2><p>' + 'อธิบายต่อ '.repeat(60) + '</p><h2>หัวข้อ</h2><p>ทดสอบ <strong>ตัวหนา</strong></p><div class="rt-embed"><iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"></iframe></div><p></p>';
const rows = [
  { id: "a1", title: "บทความ", category: "สคริปต์", category_id: "c1", category_color: "#3E5C9A", category_sort: 1, category_desc: "วิธีตอบแชท", lesson: 1, position: 1, completed: false, body, kind: "article", pinned: false, updated_at: new Date().toISOString(), my_views: 0, readers: 0, views: 0, audience: "all", teams: [], active: true },
  { id: "a2", title: "คู่มือ PDF", category: "สคริปต์", category_id: "c1", category_color: "#3E5C9A", category_sort: 1, lesson: 2, position: 2, completed: false, body: "", kind: "pdf", file_path: "x.pdf", file_name: "x.pdf", file_size: 1000, pinned: false, updated_at: new Date().toISOString(), my_views: 0, readers: 0, views: 0, audience: "all", teams: [], active: true },
];
let pdfBytes = null;
const q = (data) => { const p = Promise.resolve({ data, error: null }); const o = { select: () => o, order: () => o, eq: () => o, in: () => o, lte: () => o, then: (a, b) => p.then(a, b) }; return o; };
const supabase = {
  rpc: (fn) => q(fn === "my_kb" ? rows : fn === "my_info" ? [{ emp_code: "SCM_0001", nickname: "หนูนา", full_name: "x", team: "SCM", team_name: "ทีม SCM", must_change_password: false }]
    : fn === "my_first_date" ? null : fn === "log_screen_event" || fn === "kb_log" ? null : []),
  from: (t) => ({ ...q(t === "kb_categories" ? [{ id: "c1", name: "สคริปต์", color: "#3E5C9A", sort_order: 1, description: "วิธีตอบแชท" }] : rows), insert: () => ({ ...q(null), select: () => ({ single: () => q({ id: "c9" }) }) }), update: () => q(null), delete: () => q(null) }),
  storage: { from: () => ({ download: async () => ({ data: new Blob([pdfBytes]), error: null }), upload: async () => ({ data: {}, error: null }), remove: async () => ({}) }) },
};
const app = { supabase, perms: { postNews: true }, m: { teams: [{ code: "A", name: "A" }], employees: [] }, profile: { email: "a@b.c" }, flash: () => {}, fail: (...x) => console.error("fail", ...x) };
window.__errors = [];
window.addEventListener("error", (e) => window.__errors.push(String(e.message)));
window.addEventListener("unhandledrejection", (e) => window.__errors.push("rejection: " + String(e.reason?.message || e.reason)));
(async () => {
  pdfBytes = new Uint8Array(await (await fetch("/h.pdf")).arrayBuffer());
  const mode = new URLSearchParams(location.search).get("m") || "staff";
  function Full() {
    const [inApp, setIn] = React.useState(true);
    return inApp ? <div className="ts-root"><StaffApp supabase={supabase} onLogout={() => setIn(false)} /></div> : <div id="out">ออกจากระบบแล้ว</div>;
  }
  ReactDOM.createRoot(document.getElementById("root")).render(
    <React.StrictMode>{mode === "staff" ? <div className="staff-root"><Knowledge supabase={supabase} info={{ emp_code: "SCM_0001" }} /></div> : mode === "full" ? <Full /> : <KnowledgeAdmin app={app} />}</React.StrictMode>
  );
})();
