// TSM: ฟังก์ชันคำนวณของหน้าวิเคราะห์เชิงลึก (ไม่มี React · ทดสอบด้วย node ได้)

export function teamMedian(vals) {
  const s = vals.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!s.length) return 0;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const DOW = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];
const ORDER = [1, 2, 3, 4, 5, 6, 0];
// ยอดเฉลี่ยต่อคนต่อวัน แยกตามวันในสัปดาห์ · idx 100 = ค่าเฉลี่ยของทุกวัน · heads = คนมาทำงานเฉลี่ยต่อวัน
export function weekdayFactor(rows) {
  const by = new Map(), dates = new Map();
  rows.forEach((r) => {
    if (r.sales == null) return;
    const w = new Date(r.work_date + "T00:00:00Z").getUTCDay();
    const x = by.get(w) || { sales: 0, pd: 0 }; x.sales += +r.sales || 0; x.pd++; by.set(w, x);
    const d = dates.get(w) || new Set(); d.add(r.work_date); dates.set(w, d);
  });
  const all = [...by.values()].reduce((a, x) => ({ sales: a.sales + x.sales, pd: a.pd + x.pd }), { sales: 0, pd: 0 });
  const base = all.pd ? all.sales / all.pd : 0;
  const weeks = Math.max(0, ...[...dates.values()].map((s) => s.size));
  return {
    weeks,
    rows: ORDER.map((w) => { const x = by.get(w) || { sales: 0, pd: 0 }, n = dates.get(w)?.size || 0, avg = x.pd ? x.sales / x.pd : 0;
      return { d: DOW[w], avg, idx: base ? (avg / base) * 100 : 0, heads: n ? x.pd / n : 0 }; }),
  };
}

export const LEAVE_COLOR = { work: "#E6F2EF", OFF: "#C7CDD4", SL: "#C1443B", BL: "#B2730D", VAC: "#8B5E83", ABS: "#1B2A4C", none: "#F8FAFB" };
// วันหยุดประจำ (ไม่ใช่การลา): ตาม leave_types.is_day_off · ไม่รู้จักรหัส = ถือเป็น OFF เฉพาะรหัส OFF
const isOff = (code, leaveCodes) => (leaveCodes.has(code) ? !!leaveCodes.get(code).is_day_off : code === "OFF");
// ตารางมาทำงาน: คน × วัน จากรหัสในแถว tls_daily (sales = null คือไม่ได้ทำงาน)
export function attendanceGrid(rows, from, to, leaveCodes = new Map()) {
  const days = [];
  for (let d = new Date(from + "T00:00:00Z"); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) days.push(d.toISOString().slice(0, 10));
  const last = rows.reduce((m, r) => (r.work_date > m ? r.work_date : m), "");
  const shown = days.filter((d) => d <= last);
  const by = new Map();
  rows.forEach((r) => { const m = by.get(r.employee_id) || new Map(); m.set(r.work_date, r); by.set(r.employee_id, m); });
  const count = new Map(), leavePer = new Map();
  const people = [...by].map(([id, m]) => ({
    id,
    cells: shown.map((d) => {
      const r = m.get(d);
      if (!r) return { code: "", label: "ไม่มีข้อมูล", color: LEAVE_COLOR.none };
      if (r.sales != null) return { code: "", label: "ทำงาน", color: LEAVE_COLOR.work };
      const code = r.status_code || "OFF", l = leaveCodes.get(code);
      const c = count.get(code) || { code, label: l?.name ? `${l.name} (${code})` : code, days: 0, people: new Set() };
      c.days++; c.people.add(id); count.set(code, c);
      if (!isOff(code, leaveCodes)) leavePer.set(id, (leavePer.get(id) || 0) + 1);
      return { code: code === "OFF" ? "" : code.slice(0, 3), label: c.label, color: l?.color || LEAVE_COLOR[code] || "#98A2B3" };
    }),
  }));
  const byCode = [...count.values()].sort((a, b) => b.days - a.days).map((c) => ({ ...c, people: c.people.size }));
  return {
    days: shown, people,
    byCode,
    topLeave: [...leavePer].map(([id, n]) => ({ id, n })).sort((a, b) => b.n - a.n).slice(0, 10),
    legend: [{ code: "work", label: "ทำงาน", color: LEAVE_COLOR.work }, ...byCode.map((c) => ({ code: c.code, label: c.label, color: leaveCodes.get(c.code)?.color || LEAVE_COLOR[c.code] || "#98A2B3" })), { code: "none", label: "ไม่มีข้อมูล", color: LEAVE_COLOR.none }],
  };
}

// ช่องทางรั่ว: ลีดที่ได้รับ → โทรแล้ว → ติดต่อได้ → ลูกค้ารับสาย → ออเดอร์
export function funnelOf(rows) {
  const s = (k) => rows.reduce((a, r) => a + (+r[k] || 0), 0);
  const steps = [["ลีดที่ได้รับ", s("leads_assigned")], ["โทรแล้ว", s("leads_called")], ["ติดต่อได้", s("contactable")], ["ลูกค้ารับสาย", s("answered")], ["ออเดอร์", s("orders")]].filter(([, n], i) => n > 0 || i === 4);
  const top = steps[0]?.[1] || 1;
  return steps.map(([label, n], i) => ({ label, n, w: (n / top) * 100, rate: i ? `${steps[i - 1][1] ? ((n / steps[i - 1][1]) * 100).toFixed(1) : "0"}% ของขั้นก่อน` : "" }));
}
