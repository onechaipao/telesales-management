// TSM: คะแนน QA — รับจากระบบ QAM (ยังไม่เชื่อมต่อ: รอลิงก์ API และตัวอย่างข้อมูลจาก QAM)
// คีย์ API ของ QAM ต้องเก็บในการตั้งค่าฝั่งเซิร์ฟเวอร์ (Supabase) เท่านั้น ห้ามใส่ในโค้ดหน้าบ้านหรือ GitHub
import { ShieldCheck } from "lucide-react";
import { PageHead } from "../ui";

export default function QaScores() {
  return (
    <section>
      <PageHead title="คะแนน QA" sub="คะแนนคุณภาพการขายจากระบบ QAM · ใช้คู่กับยอดขายในหน้าวิเคราะห์เชิงลึก" />
      <div className="card" style={{ display: "flex", gap: 14, alignItems: "flex-start" }}>
        <ShieldCheck size={28} color="#2D4A85" aria-hidden="true" />
        <div>
          <h4 style={{ marginTop: 0 }}>ยังไม่ได้เชื่อมต่อกับ QAM</h4>
          <p className="small" style={{ lineHeight: 1.7, margin: "4px 0 10px" }}>
            เมื่อเชื่อมแล้ว หน้านี้จะแสดง: คะแนน QA รายคนและรายทีม · ระดับ Risk · หัวข้อ C1–C16 ที่พลาดบ่อย ·
            QA × ยอดขาย (ขายดีแต่ QA ต่ำ = เสี่ยงร้องเรียน, QA ดีแต่ยอดต่ำ = ฝึกปิดการขาย) และคะแนน QA ในหน้าผลงานของพนักงาน
          </p>
          <p className="muted small" style={{ margin: 0 }}>ที่ต้องใช้: ลิงก์ API ของ QAM, คีย์ API (ผู้ดูแลใส่เองในการตั้งค่า ไม่เก็บใน GitHub) และตัวอย่างข้อมูลที่ QAM ส่งกลับ 1 ชุด</p>
        </div>
      </div>
    </section>
  );
}
