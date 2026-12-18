// เมนูทั้งหมดของระบบ (ใช้ทั้งเมนูด้านซ้ายและหน้าตั้งค่าบทบาท) · ซ่อนเมนูรายบทบาทได้ด้วย permissions.hideMenus
// need = สิทธิ์ที่ต้องมีก่อนเมนูนั้นจะแสดง (ไม่มีสิทธิ์ = ไม่แสดง แม้ไม่ได้ซ่อน)
import { useState, useEffect } from "react";

export const ADMIN_MENUS = [
  ["งานประจำวัน", [["daily", "รายงานประจำวัน"], ["requests", "คำขอพนักงาน"], ["tickets", "Ticket ออเดอร์", "ticketView"], ["roster", "ตารางวันหยุด"], ["imports", "นำเข้าข้อมูล"]]],
  ["ผลงานและวิเคราะห์", [["dashboard", "ภาพรวมผลงาน"], ["deep", "วิเคราะห์เชิงลึก"], ["qa", "คะแนน QA"]]],
  ["ลีด", [["leadtrack", "ติดตามลีดวันนี้", "manageLeads"], ["leadlist", "รายการลีด", "manageLeads"], ["leadimport", "นำเข้าลีด", "manageLeads"], ["leadalloc", "แบ่งลีด", "manageLeads"],
    ["leadrules", "ตั้งค่าการแบ่งลีด", "manageLeads"], ["leadfields", "จัดการคอลัมน์ลีด", "manageUsers"]]],
  ["สินค้าและออเดอร์", [["stock", "สต็อกสินค้า"], ["promos", "โปรโมชั่น"], ["orders", "สถานะออเดอร์"]]],
  ["เป้าหมายและแรงจูงใจ", [["arena", "Telesale Arena"], ["missions", "ภารกิจ", "assignMissions|manageUsers"], ["targets", "เป้าหมาย", "manageCommission"], ["commission", "ค่าคอม", "manageCommission"]]],
  ["สื่อสารกับทีม", [["news", "ประกาศข่าวสาร"], ["chat", "แชทพนักงาน", "chatSup|manageUsers"], ["kb", "คลังความรู้"]]],
  ["พนักงานและตั้งค่า", [["employees", "พนักงาน"], ["level", "เลเวลอาชีพ", "manageUsers"], ["master", "ตั้งค่า ลา / ทีม"], ["admin", "ผู้ดูแลระบบ", "manageUsers"]]],
];
// แอปพนักงาน: หน้าแรกและโปรไฟล์ซ่อนไม่ได้
export const STAFF_MENUS = [
  ["งานของฉัน", [["home", "หน้าแรก", "fixed"], ["leads", "ลีดของฉัน"], ["tickets", "Ticket ของฉัน"], ["stock", "สต็อกสินค้า"], ["promos", "โปรโมชั่น"], ["roster", "ปฏิทินของฉัน"], ["req", "ขอลา / สลับวันหยุด"]]],
  ["ผลงาน", [["arena", "Telesale Arena"], ["perf", "ผลงานของฉัน"], ["orders", "สถานะออเดอร์"], ["deep", "วิเคราะห์เชิงลึก"], ["qa", "คุณภาพการขาย"]]],
  ["ทีมและข่าวสาร", [["team", "ทีมของฉัน"], ["chat", "แชท"], ["news", "ข่าวสาร"], ["kb", "คลังความรู้"]]],
];
export const canSee = (perms, key, need) => need === "fixed" || (!(perms?.hideMenus || []).includes(key) || (key === "admin" && perms?.manageUsers)) && (!need || need === "fixed" || need.split("|").some((p) => perms?.[p]));

// เมนูพับได้: กลุ่มของหน้าที่เปิดอยู่เปิดเอง (กดหัวข้อเพื่อพับได้) · เปิดกลุ่มอื่นได้ทีละกลุ่มเพื่อให้พอดีจอโดยไม่ต้องเลื่อน
// จำกลุ่มที่เปิดดูล่าสุดไว้ในเครื่อง แยกตามผู้ใช้
export function useNavFold(storeKey, groups, tab) {
  const read = () => { try { return localStorage.getItem(storeKey) || null; } catch { return null; } };
  const [peek, setPeekRaw] = useState(read);
  const [foldHere, setFoldHere] = useState(false);
  useEffect(() => { setPeekRaw(read()); }, [storeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setFoldHere(false); }, [tab]);
  const here = groups.find(([, items]) => items.some((k) => k === tab))?.[0];
  const setPeek = (g) => { setPeekRaw(g); try { if (g) localStorage.setItem(storeKey, g); else localStorage.removeItem(storeKey); } catch { /* ใช้งานต่อได้แม้เก็บไม่ได้ */ } };
  const isOpen = (g) => (g === here ? !foldHere : peek === g);
  const toggle = (g) => { if (g === here) setFoldHere(!foldHere); else setPeek(peek === g ? null : g); };
  return { isOpen, toggle, here };
}
