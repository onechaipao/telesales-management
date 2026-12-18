// คำแนะนำการจัดการลีดรายคน (รูปแบบเดียวกับ coach.js ที่ยกมาจาก Salechat)
// รับสถิติของคน (me) ค่ากลางทีม (team.median / team.top / team.rank) และรายละเอียด (detail) → จุดแข็ง จุดที่ต้องพัฒนา และสิ่งที่ทำได้ทันที
// คืน [{ id, kind: "good"|"improve"|"warn", title, detail, actions[], score, metric? }] เรียงสำคัญก่อน

export const LEAD_METRICS = {
  calls_per_day: { label: "โทรต่อวัน", hi: true, fmt: (v) => fx(v, 1), hint: "จำนวนครั้งที่บันทึกผลการโทรต่อวันทำงาน" },
  contact_rate: { label: "ติดต่อได้", hi: true, fmt: (v) => pc(v), hint: "สายที่คุยกับลูกค้าได้ ÷ สายที่โทร" },
  conv: { label: "ปิดการขายจากที่คุยได้", hi: true, fmt: (v) => pc(v), hint: "ลีดที่ขายได้ ÷ ลีดที่ได้คุย" },
  close_rate: { label: "ลีดที่ได้รับแล้วขายได้", hi: true, fmt: (v) => pc(v), hint: "ลีดที่ได้รับในช่วงนี้ แล้วขายได้" },
  call_cover: { label: "ลีดที่ได้รับแล้วโทรแล้ว", hi: true, fmt: (v) => pc(v), hint: "ลีดที่ได้รับในช่วงนี้ ที่โทรแล้วอย่างน้อย 1 ครั้ง" },
  orders_per_day: { label: "ออเดอร์ต่อวัน", hi: true, fmt: (v) => fx(v, 1), hint: "ออเดอร์ที่บันทึกในลีดต่อวันทำงาน" },
  fc_med_min: { label: "เวลาถึงสายแรก", hi: false, fmt: (v) => dur(v), hint: "ค่ากลางเวลาจากได้รับลีดถึงโทรครั้งแรก" },
  fc_1h_pct: { label: "โทรภายใน 1 ชม.", hi: true, fmt: (v) => pc(v), hint: "ลีดที่โทรครั้งแรกภายใน 1 ชั่วโมงหลังได้รับ" },
  attempts: { label: "โทรต่อลีด", hi: true, fmt: (v) => fx(v, 1), hint: "จำนวนครั้งที่โทรเฉลี่ยต่อลีด" },
  recall_gap_h: { label: "โทรซ้ำห่างกัน", hi: false, fmt: (v) => (v == null ? "–" : `${fx(v, 1)} ชม.`), hint: "ค่ากลางเวลาระหว่างการโทรซ้ำลีดเดิม" },
  cb_kept_pct: { label: "โทรกลับตามนัด", hi: true, fmt: (v) => pc(v), hint: "นัดโทรกลับที่โทรภายในวันนัด" },
  upt: { label: "ชิ้นต่อออเดอร์", hi: true, fmt: (v) => fx(v, 2), hint: "จำนวนชิ้นเฉลี่ยต่อออเดอร์" },
  promo_share: { label: "ออเดอร์ที่ใช้โปร", hi: true, fmt: (v) => pc(v), hint: "ออเดอร์ที่ใช้โปรโมชั่น ÷ ออเดอร์ทั้งหมด" },
  return_rate: { label: "ตีกลับ % ออเดอร์", hi: false, fmt: (v) => pc(v, 2), hint: "ออเดอร์ตีกลับ ÷ ออเดอร์ที่ขาย เดือนล่าสุด (จาก BC)" },
  return_rate_amt: { label: "ตีกลับ % ยอดเงิน", hi: false, fmt: (v) => pc(v, 2), hint: "ยอดเงินที่ตีกลับ ÷ ยอดขาย เดือนล่าสุด (จาก BC) · เดือนที่นำเข้าแบบรายเดือนเก่าไม่มียอดเงิน" },
};
const fx = (v, d) => (v == null || v === "" ? "–" : (+v).toFixed(d));
const pc = (v, d = 1) => (v == null || v === "" ? "–" : `${(+v).toFixed(d)}%`);
export const dur = (m) => (m == null ? "–" : +m < 60 ? `${Math.round(+m)} นาที` : +m < 1440 ? `${(+m / 60).toFixed(1)} ชม.` : `${(+m / 1440).toFixed(1)} วัน`);
const n = (v) => (v == null || v === "" ? null : +v);

// เทียบกับค่ากลางทีม: บวก = ดีกว่า (ตามทิศของตัวชี้วัด) · คืนสัดส่วนความต่าง
export function vsTeam(key, me, team) {
  const m = n(me?.[key]), med = n(team?.median?.[key]);
  if (m == null || med == null) return null;
  const hi = LEAD_METRICS[key]?.hi !== false;
  const base = Math.abs(med) || 1;
  return ((hi ? m - med : med - m) / base);
}

export function leadTips({ me = {}, team = {}, detail = {} } = {}) {
  const tips = [];
  const med = team.median || {}, top = team.top || {};
  const push = (t) => tips.push(t);
  const N = team.n || 0;

  // 1) งานค้างตอนนี้ (สำคัญที่สุด เพราะทำได้ทันที)
  if (n(me.untouched_2d) > 0) push({ id: "stale", kind: "warn", score: 100, title: `มีลีดที่ยังไม่โทรเกิน 2 วัน ${me.untouched_2d} ลีด`,
    detail: `ลีดในมือ ${me.held} ลีด ยังไม่เคยโทร ${me.untouched} ลีด · ลีดยิ่งเก่า ยิ่งติดต่อยาก`,
    actions: ["โทรลีดที่ค้างนานที่สุดก่อน (รายการ \"ลีดที่ยังไม่โทร\" ด้านล่าง)", "ตั้งเป้าให้ลีดใหม่ทุกลีดได้รับสายแรกภายในวันที่ได้รับ"] });
  else if (n(me.untouched) > 0) push({ id: "untouched", kind: "improve", score: 70, title: `ลีดที่ยังไม่โทร ${me.untouched} ลีด`,
    detail: n(me.oldest_untouched_h) != null ? `ลีดที่รอนานที่สุดรอมา ${dur(n(me.oldest_untouched_h) * 60)}` : "",
    actions: ["ไล่โทรลีดใหม่ให้ครบก่อนโทรซ้ำลีดเก่า"] });
  if (n(me.cb_overdue) > 0) push({ id: "cb", kind: "warn", score: 98, title: `นัดโทรกลับที่เลยวันนัด ${me.cb_overdue} ลีด`,
    detail: `วันนี้มีนัดโทรกลับ ${me.cb_today || 0} ลีด · ลูกค้าที่ขอให้โทรกลับคือลูกค้าที่สนใจ`,
    actions: ["โทรนัดที่เลยกำหนดก่อนเริ่มลีดใหม่", "ก่อนวางสาย ระบุวันและช่วงเวลาที่ลูกค้าสะดวกให้ชัด แล้วลงวันนัดในระบบ"] });

  // 2) ความเร็วสายแรก
  if (n(me.fc_med_min) != null && n(med.fc_med_min) != null && n(me.fc_med_min) > n(med.fc_med_min) * 1.3 && n(me.fc_med_min) > 30)
    push({ id: "speed", kind: "improve", score: 85, metric: "fc_med_min", title: "โทรลีดใหม่ช้ากว่าทีม",
      detail: `ค่ากลางถึงสายแรก ${dur(me.fc_med_min)} (ทีม ${dur(med.fc_med_min)}, คนที่ทำได้ดี ${dur(top.fc_med_min)}) · โทรภายใน 1 ชม. ${pc(me.fc_1h_pct)}`,
      actions: ["เมื่อมีลีดใหม่เข้ามา ให้โทรก่อนงานอื่น เพราะลูกค้ายังจำได้ว่าเคยสั่ง", "เปิดหน้า \"ลีดของฉัน\" เรียงตามวันที่ได้รับ ใหม่สุดก่อน ทุกต้นชั่วโมง"] });
  else if (n(me.fc_1h_pct) != null && n(me.fc_1h_pct) >= Math.max(60, n(top.fc_1h_pct) || 0))
    push({ id: "speed-good", kind: "good", score: 55, metric: "fc_1h_pct", title: "โทรลีดใหม่ได้เร็ว", detail: `โทรภายใน 1 ชม. ${pc(me.fc_1h_pct)} ของลีดที่ได้รับ`, actions: ["รักษาไว้ ลีดใหม่ที่โทรเร็วมีโอกาสติดต่อได้สูงกว่า"] });

  // 3) โทรครบลีดที่ได้รับ
  if (n(me.call_cover) != null && n(med.call_cover) != null && n(me.call_cover) < n(med.call_cover) - 5)
    push({ id: "cover", kind: "improve", score: 80, metric: "call_cover", title: "ยังโทรไม่ครบลีดที่ได้รับ",
      detail: `โทรแล้ว ${pc(me.call_cover)} ของลีดที่ได้รับในช่วงนี้ (ทีม ${pc(med.call_cover)})`,
      actions: ["แบ่งเวลา: ชั่วโมงแรกของกะโทรลีดใหม่ทั้งหมด แล้วค่อยโทรซ้ำ", "ลีดที่โทรไม่ติด ให้บันทึกผลทุกครั้ง ระบบจะนับเป็นการโทรและช่วยจัดลำดับ"] });

  // 4) ติดต่อได้ + ชั่วโมงที่ดีที่สุด
  const hrs = (detail.hours || []).filter((h) => +h.calls >= 5).map((h) => ({ ...h, rate: (100 * +h.contacts) / +h.calls }));
  const best = [...hrs].sort((a, b) => b.rate - a.rate).slice(0, 2);
  const worst = [...hrs].sort((a, b) => a.rate - b.rate)[0];
  const cr = vsTeam("contact_rate", me, team);
  if (cr != null && cr < -0.1)
    push({ id: "contact", kind: "improve", score: 75, metric: "contact_rate", title: "ติดต่อลูกค้าได้น้อยกว่าทีม",
      detail: `ติดต่อได้ ${pc(me.contact_rate)} ของสาย (ทีม ${pc(med.contact_rate)})${best.length ? ` · ช่วงที่คุณติดต่อได้ดีที่สุดคือ ${best.map((h) => `${h.h}:00 (${Math.round(h.rate)}%)`).join(", ")}` : ""}`,
      actions: [best.length ? `ย้ายการโทรลีดสำคัญไปช่วง ${best.map((h) => `${h.h}:00`).join(" และ ")}` : "ลองโทรในช่วงเวลาที่ต่างกันสำหรับลีดที่ไม่รับสาย",
        worst && best[0] && worst.h !== best[0].h ? `ช่วง ${worst.h}:00 ติดต่อได้แค่ ${Math.round(worst.rate)}% ใช้เวลานั้นทำงานอื่นแทน` : "โทรซ้ำลีดที่ไม่รับสายในวันถัดไปคนละช่วงเวลา"] });
  else if (cr != null && cr > 0.1) push({ id: "contact-good", kind: "good", score: 50, metric: "contact_rate", title: "ติดต่อลูกค้าได้ดีกว่าทีม", detail: `ติดต่อได้ ${pc(me.contact_rate)} (ทีม ${pc(med.contact_rate)})`, actions: [] });

  // 5) ความพยายามโทรซ้ำ
  const att = detail.attempts || [];
  const late = att.filter((a) => +a.n >= 3).reduce((s, a) => s + +a.contact, 0);
  if (n(me.attempts) != null && n(med.attempts) != null && n(me.attempts) < n(med.attempts) * 0.8)
    push({ id: "attempts", kind: "improve", score: 65, metric: "attempts", title: "โทรซ้ำน้อยเกินไป",
      detail: `เฉลี่ย ${fx(me.attempts, 1)} ครั้งต่อลีด (ทีม ${fx(med.attempts, 1)})${late ? ` · มี ${late} ลีดที่คุยได้ตอนโทรครั้งที่ 3 ขึ้นไป` : ""}`,
      actions: ["อย่าปิดลีดหลังโทรไม่ติดครั้งเดียว ให้โทรอย่างน้อย 3 ครั้ง คนละช่วงเวลา", "ใช้ปุ่มผลการโทรทุกครั้ง แม้ได้ผลเดิม ระบบนับเป็นความพยายามของคุณ"] });
  if (n(me.recall_gap_h) != null && n(med.recall_gap_h) != null && n(me.recall_gap_h) > n(med.recall_gap_h) * 1.5 && n(me.recall_gap_h) > 24)
    push({ id: "gap", kind: "improve", score: 55, metric: "recall_gap_h", title: "เว้นช่วงโทรซ้ำนานเกินไป", detail: `โทรซ้ำห่างกัน ${fx(me.recall_gap_h, 1)} ชม. (ทีม ${fx(med.recall_gap_h, 1)} ชม.)`, actions: ["ลีดที่ไม่รับสาย ให้โทรซ้ำภายในวันถัดไป"] });

  // 6) ปิดการขาย
  const cv = vsTeam("conv", me, team);
  if (cv != null && cv < -0.15)
    push({ id: "conv", kind: "improve", score: 78, metric: "conv", title: "คุยได้แล้วแต่ปิดการขายได้น้อยกว่าทีม",
      detail: `ปิดการขาย ${pc(me.conv)} ของลีดที่ได้คุย (ทีม ${pc(med.conv)}, คนที่ทำได้ดี ${pc(top.conv)})`,
      actions: ["เปิดด้วยการทวนสินค้าที่ลูกค้าเคยซื้อ แล้วถามผลการใช้ก่อนเสนอ", "เตรียมคำตอบสำหรับข้อโต้แย้ง 3 อันดับแรกที่เจอบ่อย", "เสนอโปรที่ระบบแนะนำในหน้าลีด (ตรงกับสินค้าเดิม) เป็นเหตุผลให้ตัดสินใจวันนี้"] });
  else if (cv != null && cv > 0.15) push({ id: "conv-good", kind: "good", score: 60, metric: "conv", title: "ปิดการขายเก่ง", detail: `ปิดได้ ${pc(me.conv)} ของลีดที่ได้คุย (ทีม ${pc(med.conv)})`, actions: ["แบ่งปันวิธีพูดที่ใช้ได้ผลกับทีม"] });

  // 7) ขนาดออเดอร์และโปร
  if (n(me.orders) > 0) {
    if (n(me.upt) != null && n(med.upt) != null && n(me.upt) < n(med.upt) * 0.9)
      push({ id: "upt", kind: "improve", score: 50, metric: "upt", title: "ขายต่อออเดอร์ได้น้อยชิ้นกว่าทีม", detail: `${fx(me.upt, 2)} ชิ้นต่อออเดอร์ (ทีม ${fx(med.upt, 2)})`,
        actions: ["เมื่อลูกค้าตกลงซื้อ ให้เสนอเซ็ตหรือโปรซื้อหลายชิ้นต่อทันที", "ดูโปรขั้นบันได/ซื้อ X แถม Y ที่ใช้ได้กับลีดนั้นก่อนโทร"] });
    if (n(me.promo_share) != null && n(med.promo_share) != null && n(me.promo_share) < n(med.promo_share) - 10)
      push({ id: "promo", kind: "improve", score: 45, metric: "promo_share", title: "ใช้โปรโมชั่นน้อยกว่าทีม", detail: `ออเดอร์ที่ใช้โปร ${pc(me.promo_share)} (ทีม ${pc(med.promo_share)})`,
        actions: ["เปิดลีดแล้วดูกล่อง \"โปรที่แนะนำสำหรับลีดนี้\" ก่อนโทรทุกครั้ง"] });
  }

  // 8) นัดโทรกลับ
  if (n(me.cb_kept_pct) != null && n(me.cb_due) >= 3 && n(me.cb_kept_pct) < 70)
    push({ id: "cbkeep", kind: "improve", score: 60, metric: "cb_kept_pct", title: "โทรกลับตามนัดได้ไม่ครบ", detail: `โทรตามนัด ${pc(me.cb_kept_pct)} จาก ${me.cb_due} นัด`, actions: ["เริ่มกะทุกวันด้วยการดูรายการนัดโทรกลับของวันนั้น"] });

  // 9) ตีกลับ
  const rr = vsTeam("return_rate", me, team);
  if (rr != null && rr < -0.3 && n(me.return_rate) > 0)
    push({ id: "return", kind: "warn", score: 70, metric: "return_rate", title: "อัตราตีกลับสูงกว่าทีม", detail: `ตีกลับ ${pc(me.return_rate, 2)} (ทีม ${pc(med.return_rate, 2)})`,
      actions: ["ยืนยันชื่อ ที่อยู่ เบอร์ และยอดเงินกับลูกค้าก่อนวางสายทุกครั้ง", "บอกวันที่ของจะไปถึง และให้ลูกค้ารับปากว่าจะรับ"] });

  // 10) ความขยัน
  const cd = vsTeam("calls_per_day", me, team);
  if (cd != null && cd < -0.2) push({ id: "volume", kind: "improve", score: 58, metric: "calls_per_day", title: "จำนวนสายต่อวันน้อยกว่าทีม", detail: `${fx(me.calls_per_day, 1)} สาย/วัน (ทีม ${fx(med.calls_per_day, 1)})`,
    actions: ["ตั้งเป้าเป็นรายชั่วโมง แล้วเช็กตัวเลข \"โทรวันนี้\" ด้านบนทุกชั่วโมง", "บันทึกผลทันทีหลังวางสาย แล้วกด \"บันทึกแล้วไปลีดถัดไป\""] });

  // จุดแข็งจากอันดับ (อยู่ในกลุ่ม 25% แรกของทีม)
  if (N >= 3) for (const k of ["calls_per_day", "orders_per_day", "call_cover", "fc_1h_pct", "close_rate", "cb_kept_pct"]) {
    const r = n(team.rank?.[k]), of = n(team.ranked?.[k]);
    if (r != null && of >= 3 && r <= Math.max(1, Math.ceil(of / 4)) && !tips.some((t) => t.metric === k))
      push({ id: "top-" + k, kind: "good", score: 40 - r, metric: k, title: `${LEAD_METRICS[k].label} อยู่อันดับ ${r} จาก ${of} คนในทีม`, detail: `${LEAD_METRICS[k].fmt(me[k])} (ทีม ${LEAD_METRICS[k].fmt(med[k])})`, actions: [] });
  }
  if (!tips.length && n(me.calls) > 0) push({ id: "steady", kind: "good", score: 10, title: "ตัวเลขใกล้เคียงค่ากลางของทีม", detail: "ลองเลือกตัวชี้วัด 1 ตัวที่อยากพัฒนา แล้วตั้งเป้าให้สูงกว่าทีม 10%", actions: [] });
  if (!n(me.calls) && !n(me.held)) push({ id: "empty", kind: "improve", score: 5, title: "ยังไม่มีข้อมูลการโทรในช่วงนี้", detail: "เมื่อบันทึกผลการโทรในลีด ระบบจะวิเคราะห์ให้ทันที", actions: [] });
  return tips.sort((a, b) => b.score - a.score);
}
