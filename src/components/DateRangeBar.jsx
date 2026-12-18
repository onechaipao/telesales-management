// เลือกช่วงวันที่ (ข้ามเดือนได้) + ปุ่มลัด · จำกัดไม่เกิน 93 วันตามที่ฐานข้อมูลรับ
import { todayIso, addDays, monthEnd } from "../lib/helpers";

export const MAX_RANGE_DAYS = 93;
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
export const monthRange = (iso) => ({ from: iso.slice(0, 7) + "-01", to: monthEnd(iso.slice(0, 7) + "-01") });
export function presets(today = todayIso()) {
  const prev = addDays(today.slice(0, 7) + "-01", -1);
  return [
    { k: "m", label: "เดือนนี้", ...monthRange(today) },
    { k: "pm", label: "เดือนก่อน", ...monthRange(prev) },
    { k: "7", label: "7 วันล่าสุด", from: addDays(today, -6), to: today },
    { k: "30", label: "30 วันล่าสุด", from: addDays(today, -29), to: today },
  ];
}
// ปรับช่วงให้ถูกต้อง: สลับถ้ากลับด้าน · เกิน 93 วันให้ขยับวันเริ่ม
export function fixRange(from, to, changed) {
  if (!from || !to) return null;
  if (from > to) [from, to] = changed === "from" ? [from, from] : [to, to];
  if (daysBetween(from, to) > MAX_RANGE_DAYS - 1) { if (changed === "from") to = addDays(from, MAX_RANGE_DAYS - 1); else from = addDays(to, -(MAX_RANGE_DAYS - 1)); }
  return { from, to };
}
export default function DateRangeBar({ value, onChange, max }) {
  const ps = presets();
  const set = (k, v) => { const r = fixRange(k === "from" ? v : value.from, k === "to" ? v : value.to, k); if (r) onChange(r); };
  return (
    <div className="drb">
      <div className="seg drb-seg">{ps.map((p) => <button key={p.k} type="button" className={"seg-btn" + (p.from === value.from && p.to === value.to ? " on" : "")} onClick={() => onChange({ from: p.from, to: p.to })}>{p.label}</button>)}</div>
      <label className="small">ตั้งแต่ <input type="date" value={value.from} max={max} onChange={(e) => set("from", e.target.value)} /></label>
      <label className="small">ถึง <input type="date" value={value.to} max={max} onChange={(e) => set("to", e.target.value)} /></label>
    </div>
  );
}
