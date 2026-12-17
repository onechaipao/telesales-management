// ตั้งค่าสิ่งที่พนักงานเห็นในหน้าคุณภาพการขาย + คำแนะนำรายหัวข้อ (เปิดจากหน้าคะแนน QA · ผู้ดูแล)
import { useState, useEffect } from "react";
import { Save } from "lucide-react";
import { Modal } from "../ui";
import { useSetting, saveSetting, num } from "../lib/settings";

export function QaStaffSettings({ supabase, flash, fail, onClose }) {
  return <Modal title="สิ่งที่พนักงานเห็นในหน้าคุณภาพการขาย" onClose={onClose} wide><QaSettings supabase={supabase} flash={flash} fail={fail} /></Modal>;
}

function QaSettings({ supabase, flash, fail }) {
  const [s, setS] = useSetting(supabase, "qa_staff");
  const [adv, setAdv] = useSetting(supabase, "qa_advice");
  const [codes, setCodes] = useState([]);
  useEffect(() => {
    supabase.from("qam_people").select("staff_view").order("month", { ascending: false }).limit(60).then(({ data }) => {
      const m = new Map(); for (const r of data || []) for (const c of r.staff_view?.criteria || []) if (!m.has(c.code)) m.set(c.code, c.title);
      setCodes([...m].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })));
    });
  }, []);
  if (!s || !adv) return <p className="muted">กำลังโหลด…</p>;
  return (
    <div className="sx-stack">
      <div className="card"><h4>สิ่งที่พนักงานเห็นในหน้าคุณภาพการขาย</h4>
        <label className="inline-check"><input type="checkbox" checked={!!s.show_criteria} onChange={(e) => setS({ ...s, show_criteria: e.target.checked })} /> เห็นคะแนนรายหัวข้อ C1–C16</label>
        <label className="rule-row"><span>แสดงเป็น</span><select value={s.mode} onChange={(e) => setS({ ...s, mode: e.target.value })}>
          <option value="number">ตัวเลข</option><option value="level">ระดับ (ดีเยี่ยม / ผ่าน / ต้องปรับปรุง)</option><option value="top3">เฉพาะ 3 ดีสุด + 3 ต้องปรับปรุงสุด</option></select></label>
        <label className="rule-row"><span>จำนวนเคสขั้นต่ำก่อนโชว์รายหัวข้อ</span><input type="number" value={s.min_cases} onChange={(e) => setS({ ...s, min_cases: num(e.target.value) })} /></label>
        <label className="inline-check"><input type="checkbox" checked={s.show_team_avg !== false} onChange={(e) => setS({ ...s, show_team_avg: e.target.checked })} /> แสดงค่าเฉลี่ยทีมไว้เทียบ</label>
        <label className="inline-check"><input type="checkbox" checked={s.show_prev !== false} onChange={(e) => setS({ ...s, show_prev: e.target.checked })} /> แสดงเทียบเดือนก่อน</label>
        <p className="muted small">คะแนนความเสี่ยงและเคสที่ยังเปิด ไม่แสดงให้พนักงานเสมอ</p>
        <button className="btn-primary" onClick={() => saveSetting(supabase, "qa_staff", s, flash, fail)}><Save size={15} /> บันทึก</button>
      </div>
      <div className="card"><h4>คำแนะนำของแต่ละหัวข้อ</h4>
        <p className="muted small">ขึ้นให้พนักงานเห็นเมื่อหัวข้อนั้นต่ำกว่าเกณฑ์ · เว้นว่าง = ใช้คำแนะนำมาตรฐาน</p>
        {!codes.length && <p className="muted small">ยังไม่มีข้อมูลหัวข้อจาก QAM</p>}
        {codes.map(([c, t]) => <label key={c} className="advice-row"><span><b>{c}</b> {t}</span>
          <textarea rows={2} value={adv[c] || ""} onChange={(e) => setAdv({ ...adv, [c]: e.target.value })} placeholder="เช่น ถามคำถามปลายเปิดอย่างน้อย 2 ข้อก่อนเสนอสินค้า" /></label>)}
        {codes.length > 0 && <button className="btn-primary" onClick={() => saveSetting(supabase, "qa_advice", adv, flash, fail)}><Save size={15} /> บันทึกคำแนะนำ</button>}
      </div>
    </div>
  );
}
