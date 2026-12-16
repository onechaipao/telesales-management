// TSM: วิเคราะห์ว่าพนักงานแต่ละคนควรพัฒนาเรื่องอะไร (ใช้บริหารทีม ไม่ใช่ใบประเมิน)
// แตกยอดขายเป็นขั้น: ลีดที่ได้รับ → โทร → ลูกค้ารับสาย → ออเดอร์ → มูลค่าต่อออเดอร์
// เทียบแต่ละขั้นกับค่ากลางของกลุ่มที่เลือก แล้วประมาณ "ยอดที่เพิ่มได้" ถ้าขั้นนั้นทำได้เท่าค่ากลาง
// เรื่องที่ควรพัฒนาก่อน = ขั้นที่เพิ่มยอดได้มากที่สุด (ไม่ใช่ขั้นที่ % ต่ำสุดเฉย ๆ)

const sum = (a) => a.reduce((s, v) => s + (+v || 0), 0);
const div = (a, b) => (b > 0 ? a / b : null);
const pos = (v) => (v > 0 ? v : 0);
export const median = (vals) => {
  const s = vals.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export const ISSUES = {
  coverage: { label: "โทรลีดไม่ครบ", why: "โทรลีดที่ได้รับไม่ครบ ลีดที่ไม่ได้โทรคือยอดที่หายไปก่อนเริ่มคุย",
    actions: ["ดูช่วงเวลาที่ไม่ได้ต่อสาย และเวลาที่ใช้ต่อสาย", "ตั้งเป้าจำนวนสายต่อชั่วโมง แล้วติดตามรายวัน", "เช็กว่าลีดที่ได้รับมากเกินกำลังหรือไม่"] },
  contact: { label: "ติดต่อลูกค้าได้น้อย", why: "โทรแล้วลูกค้ารับสายน้อยกว่าคนอื่น",
    actions: ["ปรับช่วงเวลาโทรให้ตรงช่วงที่ลูกค้ารับสาย", "โทรซ้ำลีดที่ยังไม่รับตามรอบที่กำหนด", "เทียบคุณภาพลีดที่ได้รับกับเพื่อนในทีม"] },
  close: { label: "ปิดการขายได้น้อย", why: "คุยกับลูกค้าได้ แต่ปิดเป็นออเดอร์ได้น้อยกว่าคนอื่น",
    actions: ["ฟังเสียงสายร่วมกัน (QA) หาจุดที่ลูกค้าปฏิเสธ", "ฝึกถามความต้องการก่อนเสนอสินค้า (Discovery)", "ฝึกรับมือข้อโต้แย้งและการปิดการขาย"] },
  basket: { label: "มูลค่าต่อออเดอร์ต่ำ", why: "ปิดการขายได้ แต่ยอดต่อออเดอร์ต่ำกว่าคนอื่น",
    actions: ["ฝึกเสนอชุดใหญ่หรือโปรที่คุ้มกว่า (Upsell)", "เสนอสินค้าที่ใช้คู่กัน (Cross-sell)", "แชร์สคริปต์จากคนที่มูลค่าต่อออเดอร์สูง"] },
  attend: { label: "ลา / ขาดงานบ่อย", why: "วันลา (ไม่นับวันหยุดประจำ) มากกว่าคนอื่น ยอดรวมจึงหายไป",
    actions: ["คุยหาสาเหตุของการลา", "วางแผนวันลาล่วงหน้า ไม่ให้ชนวันที่ขายดี"] },
  steady: { label: "ยอดไม่สม่ำเสมอ", why: "ยอดรายวันแกว่งมากกว่าคนอื่นชัดเจน",
    actions: ["ตั้งเป้ารายวัน และเช็กยอดช่วงกลางวัน", "ดูว่าวันที่ยอดต่ำเกิดจากอะไร (ลีด เวลา หรืออย่างอื่น)", "จับคู่กับคนที่ยอดสม่ำเสมอ"] },
  none: { label: "ทำได้ดีทุกขั้น", why: "ทุกขั้นเท่ากับหรือดีกว่าค่ากลาง", actions: ["ให้เป็นพี่เลี้ยง/แชร์วิธีขายกับทีม", "ตั้งเป้าที่ท้าทายขึ้น"] },
};

export const STAGES = [
  { key: "coverage", label: "โทรลีดครบ", hint: "ลีดที่โทร ÷ ลีดที่ได้รับ", pct: true },
  { key: "contact", label: "ลูกค้ารับสาย", hint: "สายที่ลูกค้ารับ ÷ ลีดที่โทร", pct: true },
  { key: "close", label: "ปิดการขาย", hint: "ออเดอร์ ÷ สายที่ลูกค้ารับ", pct: true },
  { key: "basket", label: "มูลค่าต่อออเดอร์", hint: "ยอดขาย ÷ ออเดอร์", pct: false },
];

// isLeave(code) → true เมื่อรหัสนั้นเป็นการลา (ไม่ใช่วันหยุดประจำ)
export function stageStats(rows, isLeave = (c) => c && c !== "OFF") {
  const by = new Map();
  rows.forEach((r) => { if (!r.employee_id) return; by.set(r.employee_id, [...(by.get(r.employee_id) || []), r]); });
  return new Map([...by].map(([id, a]) => {
    const work = a.filter((r) => r.sales != null);
    const assigned = sum(work.map((r) => r.leads_assigned)), called = sum(work.map((r) => r.leads_called));
    const calledRows = work.filter((r) => +r.leads_called > 0);
    const answered = sum(work.map((r) => r.answered)), answeredCalled = sum(calledRows.map((r) => r.answered));
    const orders = sum(work.map((r) => r.orders)), sales = sum(work.map((r) => r.sales));
    const leave = a.filter((r) => r.sales == null && isLeave(r.status_code)).length;
    return [id, { assigned, called, answered, orders, sales, workDays: work.length, leave,
      coverage: assigned > 0 ? Math.min(1.5, called / assigned) : null, contact: div(answeredCalled, sum(calledRows.map((r) => r.leads_called))),
      close: div(orders, answered), basket: div(sales, orders), perDay: div(sales, work.length) }];
  }));
}

// people: ผลจาก monthScores (ต้องมี employee_id, cv) · stats: จาก stageStats · baseOf(p) → รายชื่อคนที่ใช้เป็นค่ากลางของ p
export function developPlan(people, stats, baseOf = () => people) {
  const cache = new Map();
  const baseline = (group) => {
    const k = group.map((p) => p.employee_id).sort().join(",");
    if (!cache.has(k)) {
      const S = group.map((p) => stats.get(p.employee_id)).filter(Boolean);
      cache.set(k, { coverage: median(S.map((s) => s.coverage)), contact: median(S.map((s) => s.contact)), close: median(S.map((s) => s.close)),
        basket: median(S.map((s) => s.basket)), leave: median(S.map((s) => s.leave)), cv: median(group.map((p) => p.cv)) });
    }
    return cache.get(k);
  };
  return people.map((p) => {
    const s = stats.get(p.employee_id) || {}, b = baseline(baseOf(p));
    const contact = s.contact ?? b.contact ?? 0, close = s.close ?? b.close ?? 0, basket = s.basket ?? b.basket ?? 0;
    // ยอดที่เพิ่มได้ ถ้าขั้นนั้นทำได้เท่าค่ากลาง (ขั้นอื่นคงเดิม)
    const opp = {
      coverage: s.coverage != null && b.coverage != null ? pos(s.assigned * Math.min(b.coverage, 1) - s.called) * contact * close * basket : 0,
      contact: s.contact != null && b.contact != null ? s.called * pos(b.contact - s.contact) * close * basket : 0,
      close: s.close != null && b.close != null ? s.answered * pos(b.close - s.close) * basket : 0,
      basket: s.basket != null && b.basket != null ? s.orders * pos(b.basket - s.basket) : 0,
      // ลาเกินค่ากลางตั้งแต่ 2 วันขึ้นไปจึงนับ (ลา 1 วันเป็นเรื่องปกติ ไม่ควรเป็นเรื่องหลักที่ต้องพัฒนา)
      attend: b.leave != null && s.perDay && s.leave - b.leave >= 2 ? (s.leave - b.leave) * s.perDay : 0,
    };
    // ส่วนต่างเล็กมาก (ไม่ถึง 1% ของยอดตัวเอง หรือไม่ถึง ฿100) ไม่นับเป็นเรื่องที่ต้องพัฒนา
    const minOpp = Math.max(100, (s.sales || 0) * 0.01);
    Object.keys(opp).forEach((k) => { if (opp[k] < minOpp) opp[k] = 0; });
    const ranked = Object.entries(opp).filter(([, v]) => v > 0).sort((x, y) => y[1] - x[1]);
    const steadyFlag = Number.isFinite(p.cv) && Number.isFinite(b.cv) && b.cv > 0 && p.cv > b.cv * 1.5;
    const main = ranked[0]?.[0] || (steadyFlag ? "steady" : "none");
    const stages = STAGES.map((st) => ({ ...st, value: s[st.key], base: b[st.key], ratio: s[st.key] != null && b[st.key] ? s[st.key] / b[st.key] : null, opp: opp[st.key] }));
    return {
      ...p, stats: s, base: b, opp, oppTotal: sum(Object.values(opp)), main, second: ranked[1]?.[0] || (main !== "steady" && steadyFlag ? "steady" : null),
      issue: ISSUES[main], stages, steadyFlag,
      strengths: stages.filter((x) => x.ratio != null && x.ratio >= 1.1).map((x) => x.label),
    };
  });
}

// สรุปรายเรื่อง: กี่คน · ยอดที่เพิ่มได้รวม
export function issueSummary(plans) {
  const m = new Map();
  plans.forEach((p) => { const x = m.get(p.main) || { key: p.main, ...ISSUES[p.main], n: 0, opp: 0, people: [] }; x.n++; x.opp += p.opp[p.main] || 0; x.people.push(p); m.set(p.main, x); });
  return [...m.values()].sort((a, b) => (a.key === "none") - (b.key === "none") || b.opp - a.opp || b.n - a.n);
}
