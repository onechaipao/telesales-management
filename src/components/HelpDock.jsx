import { MessageSquareText } from "lucide-react";

// กล่องข้อความมุมขวาบน: เรื่องที่พนักงานขอความช่วยเหลือ (Ticket เปิดอยู่หรือมีข้อความใหม่จากพนักงาน)
export default function HelpDock({ count = 0, onOpen }) {
  const hot = count > 0;
  return (
    <div className="help-dock no-print">
      <button type="button" className={"help-btn" + (hot ? " hot" : "")} onClick={onOpen}
        aria-label={hot ? `มีพนักงานขอความช่วยเหลือ ${count} เรื่อง เปิดหน้า Ticket ออเดอร์` : "Ticket ออเดอร์ ไม่มีเรื่องรอ"}
        title={hot ? "เปิดอ่าน Ticket ออเดอร์" : "Ticket ออเดอร์: ไม่มีเรื่องรอ"}>
        <span className="help-ico"><MessageSquareText size={19} />{hot && <b>{count > 99 ? "99+" : count}</b>}</span>
        {hot && <span className="help-txt">มีพนักงานขอความช่วยเหลือ</span>}
      </button>
    </div>
  );
}
