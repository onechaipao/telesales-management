// Personal coaching tips for the staff home page.
// Pure function: takes one person's numbers (and their team's medians) and returns
// a short, ranked list of strengths and things to work on, each with concrete actions.

const n = (v) => Number(v) || 0;
const pct = (v) => (v == null ? "–" : `${(v * 100).toFixed(1)}%`);
const baht = (v) => `฿${Math.round(n(v)).toLocaleString("th-TH")}`;
const TH_DOW = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์"];
const dow = (d) => new Date(d + "T00:00:00").getDay();

/**
 * @param {object} x
 * @param {Array}  x.daily   my_daily rows for the period being judged
 * @param {object} x.rank    my_rank row for the same period (team medians)
 * @param {Array}  x.pages   my_pages rows for the same period
 * @param {object} [x.target] { target_sales, target_conv (%), target_aov }
 * @param {object} [x.month] { sales, remainingShifts, workedShifts, projected } for the target check
 * @returns {Array<{id, kind: "good"|"improve"|"warn", title, detail, actions: string[], score}>}
 */
export function coachTips({ daily = [], rank = null, pages = [], target = null, month = null, diag = null }) {
  const tips = [];
  const sold = daily.filter((r) => n(r.bc_sales) > 0);
  const S = sold.reduce((a, r) => a + n(r.bc_sales), 0);
  const perDay = sold.length ? S / sold.length : null;
  const L = daily.reduce((a, r) => a + n(r.est_leads), 0), EO = daily.reduce((a, r) => a + n(r.est_orders), 0);
  const conv = rank?.conv != null ? n(rank.conv) : L > 0 ? EO / L : null;
  const known = daily.filter((r) => r.bc_orders != null && n(r.bc_orders) > 0);
  const aov = rank?.aov != null ? n(rank.aov) : known.length ? known.reduce((a, r) => a + n(r.bc_sales), 0) / known.reduce((a, r) => a + n(r.bc_orders), 0) : null;
  const medConv = rank?.team_median_conv != null ? n(rank.team_median_conv) : null;
  const medAov = rank?.team_median_aov != null ? n(rank.team_median_aov) : null;
  const medSales = rank?.team_median_sales != null ? n(rank.team_median_sales) : null;

  // 1. target
  if (target?.target_sales && month) {
    const T = n(target.target_sales), got = n(month.sales), left = n(month.remainingShifts);
    const need = Math.max(0, T - got);
    if (got >= T) {
      tips.push({ id: "target-done", kind: "good", score: 100, title: "ถึงเป้ายอดขายเดือนนี้แล้ว", detail: `ทำได้ ${baht(got)} จากเป้า ${baht(T)} (${Math.round((got / T) * 100)}%)`, actions: ["รักษามาตรฐานนี้ไว้ ยอดที่เกินเป้าช่วยเพิ่มค่าคอมขั้นถัดไป"] });
    } else if (left > 0) {
      const perShift = need / left;
      const gap = perDay ? perShift / perDay - 1 : null;
      const onTrack = n(month.projected) >= T;
      tips.push({
        id: "target", kind: onTrack ? "good" : "warn", score: onTrack ? 60 : 95,
        title: onTrack ? "แนวโน้มถึงเป้าเดือนนี้" : "ต้องเร่งเพื่อให้ถึงเป้าเดือนนี้",
        detail: `เหลืออีก ${baht(need)} ใน ${left} กะ = ต้องได้เฉลี่ย ${baht(perShift)} ต่อกะ${perDay ? ` (ตอนนี้เฉลี่ย ${baht(perDay)}/วัน${gap != null && gap > 0 && gap <= 1 ? ` ต้องเพิ่มอีก ${Math.round(gap * 100)}%` : ""})` : ""}`,
        actions: onTrack ? ["ถ้ารักษายอดเฉลี่ยต่อวันแบบนี้ไว้ จะถึงเป้าก่อนสิ้นเดือน"]
          : gap != null && gap > 1 ? [
            `ตั้งเป้าเป็นขั้น: เพิ่มยอดเฉลี่ยต่อกะจาก ${baht(perDay)} ขึ้นอีก 10–15% ก่อน แล้วค่อยขยับต่อ`,
            "เลือกพัฒนาจุดที่อ่อนที่สุดของคุณก่อน 1 เรื่อง (ดูคำแนะนำด้านล่าง) ยอดต่อกะจะขึ้นเร็วที่สุด",
            "จดคำถามที่ลูกค้าถามแล้วตอบไม่ได้หรือปิดการขายไม่ได้ แล้วหาคำตอบในคลังความรู้",
          ]
          : ["ตั้งเป้ารายวันให้ตัวเอง: " + baht(perShift) + " ต่อกะ แล้วเช็กทุกเย็นว่าขาดอีกเท่าไหร่", "พัฒนาเพจที่คุณยังทำได้ต่ำกว่าค่าเฉลี่ย (ดูคำแนะนำด้านล่าง) เพราะเป็นส่วนที่เพิ่มยอดได้มากที่สุด", "ใช้คำแนะนำเรื่อง Conversion / AOV ด้านล่างทุกกะ"],
      });
    }
  }

  // 2. conversion (closing)
  const convGoal = target?.target_conv != null ? n(target.target_conv) / 100 : medConv;
  if (conv != null && convGoal) {
    const gap = conv / convGoal - 1;
    if (gap <= -0.1) {
      tips.push({
        id: "conv", kind: "improve", score: 80 + Math.min(15, -gap * 30),
        title: "เพิ่มการปิดการขาย (Conversion)",
        detail: `ของคุณ ${pct(conv)} · ${target?.target_conv != null ? `เป้า ${n(target.target_conv)}%` : `ค่ากลางทีม ${pct(medConv)}`}`,
        actions: [
          "ตอบแชทแรกให้เร็วที่สุด ลูกค้าที่รอนานมักไม่กลับมา",
          "ถามความต้องการ 1–2 ข้อก่อนเสนอสินค้า แล้วแนะนำรุ่นที่ตรงที่สุด",
          "ปิดการขายด้วยข้อเสนอที่ชัด เช่น โปรวันนี้ / ส่งฟรี / ของแถม และขอที่อยู่จัดส่งทันที",
          "ทักกลับลูกค้าที่ถามแล้วเงียบภายในวันเดียวกัน",
        ],
      });
    } else if (gap >= 0.1) {
      tips.push({ id: "conv-good", kind: "good", score: 40, title: "จุดแข็ง: ปิดการขายได้ดี", detail: `Conversion ${pct(conv)} สูงกว่า${target?.target_conv != null ? "เป้า" : "ค่ากลางทีม"} ${Math.round(gap * 100)}%`, actions: ["ลองแชร์วิธีพูดคุยของคุณให้เพื่อนในทีม"] });
    }
  }

  // 2b. pages where I close well below what the page usually gets — the most direct thing to improve
  const weakPages = pages.filter((p) => n(p.est_leads) >= 15 && p.close_rate != null && p.page_close_rate != null && n(p.close_rate) < n(p.page_close_rate) - 5)
    .sort((a, b) => (n(a.close_rate) - n(a.page_close_rate)) - (n(b.close_rate) - n(b.page_close_rate))).slice(0, 3);
  if (weakPages.length) {
    tips.push({
      id: "pages", kind: "improve", score: 85,
      title: `พัฒนาการขายในเพจที่ยังทำได้ต่ำกว่ามาตรฐาน (${weakPages.length} เพจ)`,
      detail: weakPages.map((p) => `${p.page_name}: ${p.close_rate}% (เพจนี้เฉลี่ย ${p.page_close_rate}%)`).join(" · "),
      actions: [
        "ศึกษาสินค้าของเพจเหล่านี้ให้แม่น: ราคา โปรโมชัน จุดเด่น และความต่างของแต่ละรุ่น",
        "ดูคำถามที่ลูกค้าของเพจนี้ถามบ่อย แล้วเตรียมคำตอบที่ปิดการขายได้ (ดูสคริปต์ในคลังความรู้)",
        "ฝึกรับมือข้อโต้แย้งที่เจอบ่อย เช่น แพงไป / ขอคิดก่อน / เทียบกับร้านอื่น",
        "ลองถามเพื่อนในทีมที่ปิดเพจนี้ได้ดีว่าใช้วิธีพูดอย่างไร",
      ],
    });
  }

  // 3. order value
  const aovGoal = target?.target_aov ? n(target.target_aov) : medAov;
  if (aov != null && aovGoal) {
    const gap = aov / aovGoal - 1;
    if (gap <= -0.08) {
      tips.push({
        id: "aov", kind: "improve", score: 70 + Math.min(15, -gap * 40),
        title: "เพิ่มยอดต่อออเดอร์ (AOV)",
        detail: `ของคุณ ${baht(aov)} · ${target?.target_aov ? "เป้า" : "ค่ากลางทีม"} ${baht(aovGoal)}`,
        actions: ["เสนอสินค้าที่ใช้คู่กันทุกครั้งก่อนสรุปออเดอร์", "แนะนำชุดโปร / ซื้อ 2 ชิ้นคุ้มกว่า", "ถ้ายอดใกล้เกณฑ์ส่งฟรี ให้บอกลูกค้าว่าขาดอีกเท่าไหร่", "แนะนำรุ่นที่สูงขึ้นหนึ่งขั้นพร้อมเหตุผลว่าคุ้มกว่าอย่างไร"],
      });
    } else if (gap >= 0.08) {
      tips.push({ id: "aov-good", kind: "good", score: 35, title: "จุดแข็ง: ยอดต่อออเดอร์สูง", detail: `AOV ${baht(aov)} สูงกว่า${target?.target_aov ? "เป้า" : "ค่ากลางทีม"} ${Math.round(gap * 100)}%`, actions: ["ใช้การเสนอสินค้าคู่กันแบบเดิมต่อไป"] });
    }
  }

  // 4. sales volume vs team
  if (rank?.sales_rank && rank.people > 2 && medSales != null && n(rank.sales) < medSales * 0.85 && !tips.some((t) => t.id === "conv" || t.id === "aov")) {
    tips.push({ id: "volume", kind: "improve", score: 65, title: "เพิ่มจำนวนการขาย", detail: `ยอดของคุณ ${baht(rank.sales)} · ค่ากลางทีม ${baht(medSales)} (อันดับ ${rank.sales_rank}/${rank.people})`,
      actions: ["ตอบให้ครบทุกแชทและคอมเมนต์ในเพจที่ดูแล ไม่ปล่อยให้ลูกค้ารอ", "เตรียมข้อความตอบเร็ว (สคริปต์) สำหรับคำถามที่เจอบ่อย เพื่อรับลูกค้าได้มากขึ้นในเวลาเท่าเดิม", "ทักกลับลูกค้าที่เคยถามแต่ยังไม่ซื้อ พร้อมข้อเสนอที่ชัดเจน"] });
  }

  // 5. recent trend: last 7 selling days vs the 7 before
  if (sold.length >= 10) {
    const last = sold.slice(-7), prev = sold.slice(-14, -7);
    const a = last.reduce((s, r) => s + n(r.bc_sales), 0) / last.length, b = prev.reduce((s, r) => s + n(r.bc_sales), 0) / prev.length;
    const ch = b ? a / b - 1 : 0;
    if (ch <= -0.15) tips.push({ id: "trend-down", kind: "warn", score: 75, title: "ยอดช่วงหลังลดลง", detail: `7 วันที่ขายล่าสุดเฉลี่ย ${baht(a)}/วัน ลดลง ${Math.round(-ch * 100)}% จากช่วงก่อนหน้า`, actions: ["เปิดผลงานรายวัน (กะของฉัน → คลิกวันที่) เทียบวันที่ยอดดีกับวันที่ยอดตก ว่าเพจไหนและช่วงไหนที่ทำได้น้อยลง", "นำวิธีที่ใช้ในวันที่ยอดดีกลับมาใช้ทุกกะ", "ถ้าเป็นเพจหรือสินค้าที่ยังไม่คุ้น ให้ศึกษาข้อมูลสินค้าและโปรของเพจนั้นเพิ่ม"] });
    else if (ch >= 0.15) tips.push({ id: "trend-up", kind: "good", score: 45, title: "ยอดกำลังดีขึ้น", detail: `7 วันที่ขายล่าสุดเฉลี่ย ${baht(a)}/วัน เพิ่มขึ้น ${Math.round(ch * 100)}%`, actions: ["ทำแบบเดิมต่อไป"] });
  }

  // 6. weakest weekday
  const wd = Array.from({ length: 7 }, () => ({ s: 0, c: 0 }));
  sold.forEach((r) => { const w = wd[dow(r.work_date)]; w.s += n(r.bc_sales); w.c++; });
  const wavg = wd.map((w, i) => ({ i, avg: w.c >= 2 ? w.s / w.c : null })).filter((w) => w.avg != null);
  if (wavg.length >= 4 && perDay) {
    const worst = wavg.reduce((m, w) => (w.avg < m.avg ? w : m));
    if (worst.avg < perDay * 0.7) tips.push({ id: "weekday", kind: "improve", score: 40, title: `วัน${TH_DOW[worst.i]}ยอดต่ำกว่าปกติ`, detail: `เฉลี่ย ${baht(worst.avg)} เทียบกับ ${baht(perDay)} ในวันอื่น`, actions: [`วัน${TH_DOW[worst.i]}ลองเริ่มกะด้วยการทักลูกค้าที่ค้างจากวันก่อน`, `ดูผลงานวัน${TH_DOW[worst.i]}ย้อนหลังว่าเพจไหนทำได้ต่ำ แล้วเตรียมข้อมูลสินค้าของเพจนั้นก่อนเริ่มกะ`] });
  }

  // 7. WFH vs Onsite
  const mode = { WFH: { s: 0, c: 0 }, Onsite: { s: 0, c: 0 } };
  sold.forEach((r) => { const m = r.work_mode === "WFH" ? mode.WFH : mode.Onsite; m.s += n(r.bc_sales); m.c++; });
  if (mode.WFH.c >= 3 && mode.Onsite.c >= 3) {
    const w = mode.WFH.s / mode.WFH.c, o = mode.Onsite.s / mode.Onsite.c;
    if (w < o * 0.8) tips.push({ id: "wfh", kind: "improve", score: 38, title: "วัน WFH ยอดต่ำกว่าวัน Onsite", detail: `WFH ${baht(w)}/วัน · Onsite ${baht(o)}/วัน`, actions: ["จัดที่ทำงานให้พร้อมและปิดสิ่งรบกวนในวัน WFH", "ตั้งเวลาเช็กแชทค้างทุก 30 นาที"] });
  }

  // 8. consistency
  if (sold.length >= 8 && perDay) {
    const sd = Math.sqrt(sold.reduce((a, r) => a + (n(r.bc_sales) - perDay) ** 2, 0) / sold.length);
    if (sd / perDay > 0.65) tips.push({ id: "steady", kind: "improve", score: 30, title: "ยอดแต่ละวันแกว่งมาก", detail: "บางวันยอดสูงมาก บางวันต่ำมาก", actions: ["ดูวันที่ยอดดีที่สุดว่าทำอะไรต่างจากวันอื่น แล้วทำแบบนั้นทุกวัน"] });
  }

  // tie the tips to what the diagnosis found: the main causes come first
  if (diag) {
    const down = new Set(diag.causes.filter((c) => c.tone === "down").map((c) => c.key));
    const bc = diag.base, cc = diag.cur;
    if (down.has("conv") && !tips.some((t) => t.id === "conv")) tips.push({ id: "conv", kind: "improve", score: 0, title: "การปิดการขายลดลงจากระดับปกติของคุณ", detail: `Conversion ${pct(cc.conv)} จากปกติ ${pct(bc.conv)}`,
      actions: ["ทบทวนบทสนทนาที่ลูกค้าเงียบไป: ติดที่ราคา ค่าส่ง หรือข้อมูลสินค้า", "ตอบแชทแรกให้เร็วขึ้น และถามความต้องการก่อนเสนอสินค้า", "ปิดท้ายทุกแชทด้วยข้อเสนอที่ชัดและขอข้อมูลจัดส่งทันที", "ทักกลับลูกค้าที่ถามแล้วเงียบภายในวันเดียวกัน"] });
    if (down.has("aov") && !tips.some((t) => t.id === "aov")) tips.push({ id: "aov", kind: "improve", score: 0, title: "ยอดต่อออเดอร์ลดลงจากระดับปกติของคุณ", detail: `AOV ${baht(cc.aov)} จากปกติ ${baht(bc.aov)}`,
      actions: ["กลับมาเสนอสินค้าที่ใช้คู่กันทุกออเดอร์", "แนะนำชุดโปร / ซื้อ 2 ชิ้นคุ้มกว่า ก่อนสรุปยอด", "บอกลูกค้าเมื่อยอดใกล้เกณฑ์ส่งฟรี"] });
    if (down.has("leadsDay") && !tips.some((t) => t.id === "volume")) tips.push({ id: "volume", kind: "improve", score: 0, title: "รับลีดได้น้อยลงต่อวัน", detail: `${cc.leadsDay?.toFixed(0)} จากปกติ ${bc.leadsDay?.toFixed(0)} ลีด/วัน`,
      actions: ["ตอบให้ครบทุกแชทและคอมเมนต์ในเพจที่ดูแล รวมถึงคอมเมนต์ใต้โพสต์", "เตรียมข้อความตอบเร็วสำหรับคำถามที่เจอบ่อย เพื่อรับลูกค้าได้มากขึ้น", "เช็กแชทค้างทุกชั่วโมง ไม่ให้ลูกค้ารอจนหลุด"] });
    if (down.has("leave")) tips.push({ id: "leave", kind: "warn", score: 0, title: "วันลามากกว่าปกติ", detail: diag.causes.find((c) => c.key === "leave").text,
      actions: ["วางแผนลาล่วงหน้า และเลือกวันที่ยอดของคุณมักต่ำ", "ถ้าติดธุระบางวัน ลองใช้การสลับวันหยุดกับเพื่อนแทนการลา", "ดูแลสุขภาพให้พร้อม วันทำงานที่ครบช่วยให้ถึงเป้าง่ายขึ้นมาก"] });
    const order = diag.causes.filter((c) => c.tone === "down").map((c) => ({ conv: "conv", aov: "aov", leadsDay: "volume", leave: "leave", "conv-team": "conv", "aov-team": "aov" }[c.key])).filter(Boolean);
    tips.forEach((t) => { const i = order.indexOf(t.id); if (i >= 0) t.score = 120 - i * 5; if (t.id === "pages" && order.includes("conv")) t.score = 112; });
  }

  if (!tips.length && sold.length) tips.push({ id: "ok", kind: "good", score: 10, title: "ผลงานอยู่ในระดับเดียวกับทีม", detail: "ยังไม่พบจุดที่ต่างจากทีมชัดเจน", actions: ["ลองตั้งเป้าเพิ่ม Conversion หรือ AOV อีกเล็กน้อยในเดือนนี้"] });
  return tips.sort((a, b) => b.score - a.score);
}

// ---------------------------------------------------------------------------
// Why did my results change? Compares a recent period with the person's own usual level
// (everything before it) and with the team, and splits sales per day into its drivers:
//   sales per day = leads per day × conversion × order value (AOV)
// plus attendance (days worked / leave per 30 days).
// ---------------------------------------------------------------------------
export function summarise(rows, dayOff = new Set()) {
  const o = { days: rows.length, work: 0, leave: 0, off: 0, saleDays: 0, sales: 0, leads: 0, eo: 0, orders: 0, sk: 0, wfh: 0 };
  rows.forEach((r) => {
    const s = n(r.bc_sales);
    if (r.leave_code && !s) { if (dayOff.has(r.leave_code)) o.off++; else o.leave++; }
    else if (r.shift_code || s) { o.work++; if (r.work_mode === "WFH") o.wfh++; }
    if (s > 0) o.saleDays++;
    o.sales += s; o.leads += n(r.est_leads); o.eo += n(r.est_orders);
    if (r.bc_orders != null) { o.orders += n(r.bc_orders); o.sk += s; }
  });
  o.perDay = o.saleDays ? o.sales / o.saleDays : null;
  o.leadsDay = o.saleDays ? o.leads / o.saleDays : null;
  o.conv = o.leads > 0 ? o.eo / o.leads : null;
  o.aov = o.orders > 0 ? o.sk / o.orders : null;
  o.ordersDay = o.saleDays && o.orders ? o.orders / o.saleDays : null;
  o.leave30 = o.days ? (o.leave / o.days) * 30 : null;
  o.work30 = o.days ? (o.work / o.days) * 30 : null;
  return o;
}

const ch = (a, b) => (a == null || b == null || !b ? null : a / b - 1);
const lr = (a, b) => (a > 0 && b > 0 ? Math.log(a / b) : null);

/**
 * @param {Array} cur  my_daily rows of the recent period
 * @param {Array} base my_daily rows before it (the person's usual level)
 * @param {object} rank my_rank for the recent period (team medians)
 * @param {Set} dayOff leave codes that are regular days off (not leave)
 */
export function diagnose({ cur = [], base = [], rank = null, dayOff = new Set() }) {
  const c = summarise(cur, dayOff), b = summarise(base, dayOff);
  const hasBase = b.saleDays >= 5;
  const team = { conv: rank?.team_median_conv != null ? n(rank.team_median_conv) : null, aov: rank?.team_median_aov != null ? n(rank.team_median_aov) : null };
  const factors = [
    { key: "perDay", label: "ยอดขายเฉลี่ยต่อวัน", now: c.perDay, base: b.perDay, team: null, fmt: "baht", result: true },
    { key: "leadsDay", label: "ลีดที่ได้รับต่อวัน", now: c.leadsDay, base: b.leadsDay, team: null, fmt: "num" },
    { key: "conv", label: "Conversion (ปิดการขาย)", now: c.conv, base: b.conv, team: team.conv, fmt: "pct" },
    { key: "aov", label: "AOV (ยอดต่อออเดอร์)", now: c.aov, base: b.aov, team: team.aov, fmt: "baht" },
    { key: "work30", label: "วันทำงาน (ต่อ 30 วัน)", now: c.work30, base: b.work30, team: null, fmt: "days" },
    { key: "leave30", label: "วันลา (ต่อ 30 วัน)", now: c.leave30, base: b.leave30, team: null, fmt: "days", lowerBetter: true },
  ].map((f) => ({ ...f, vsBase: hasBase ? ch(f.now, f.base) : null, vsTeam: ch(f.now, f.team) }));

  // split the change in sales per day into leads / conversion / AOV (log shares, scaled to the real change)
  const parts = [["leadsDay", lr(c.leadsDay, b.leadsDay)], ["conv", lr(c.conv, b.conv)], ["aov", lr(c.aov, b.aov)]].filter(([, v]) => v != null);
  const total = lr(c.perDay, b.perDay);
  const sumParts = parts.reduce((s, [, v]) => s + v, 0);
  const impact = {};
  if (hasBase && total != null && parts.length && Math.abs(sumParts) > 1e-9) parts.forEach(([k, v]) => { impact[k] = (v / sumParts) * (Math.exp(total) - 1); });
  factors.forEach((f) => { f.impact = impact[f.key] ?? null; });

  const causes = [];
  const fmtP = (v) => `${(v * 100).toFixed(1)}%`, fmtB = (v) => baht(v), pctCh = (v) => `${v >= 0 ? "+" : "−"}${Math.abs(Math.round(v * 100))}%`;
  let headline = null, status = "flat";
  if (hasBase && c.perDay != null && b.perDay != null) {
    const d = c.perDay / b.perDay - 1;
    status = d <= -0.05 ? "down" : d >= 0.05 ? "up" : "flat";
    headline = status === "flat" ? `ยอดขายเฉลี่ยต่อวัน ${fmtB(c.perDay)} ใกล้เคียงระดับปกติของคุณ (${fmtB(b.perDay)})`
      : `ยอดขายเฉลี่ยต่อวัน ${fmtB(c.perDay)} ${status === "down" ? "ต่ำกว่า" : "สูงกว่า"}ระดับปกติของคุณ ${Math.abs(Math.round(d * 100))}% (ปกติ ${fmtB(b.perDay)})`;
    const name = { leadsDay: "จำนวนลีดต่อวัน", conv: "การปิดการขาย (Conversion)", aov: "ยอดต่อออเดอร์ (AOV)" };
    const detail = (k) => (k === "conv" ? `${fmtP(c.conv)} จากปกติ ${fmtP(b.conv)}` : k === "aov" ? `${fmtB(c.aov)} จากปกติ ${fmtB(b.aov)}` : `${c.leadsDay.toFixed(0)} จากปกติ ${b.leadsDay.toFixed(0)} ลีด/วัน`);
    const ranked = Object.entries(impact).filter(([, v]) => (status === "up" ? v > 0.02 : v < -0.02)).sort((x, y) => (status === "up" ? y[1] - x[1] : x[1] - y[1]));
    ranked.forEach(([k, v]) => causes.push({ key: k, tone: v < 0 ? "down" : "up", text: `${name[k]} ${v < 0 ? "ลดลง" : "เพิ่มขึ้น"} (${detail(k)}, ${pctCh(ch(k === "conv" ? c.conv : k === "aov" ? c.aov : c.leadsDay, k === "conv" ? b.conv : k === "aov" ? b.aov : b.leadsDay))}) ทำให้ยอดต่อวัน${v < 0 ? "หายไป" : "เพิ่มขึ้น"}ประมาณ ${Math.abs(Math.round(v * 100))}%` }));
  } else if (c.perDay != null) {
    headline = `ยอดขายเฉลี่ยต่อวัน ${fmtB(c.perDay)} — ยังมีข้อมูลย้อนหลังไม่พอเทียบกับระดับปกติของคุณ จึงเทียบกับทีมแทน`;
  }
  // attendance: more leave than usual costs whole days of sales
  if (hasBase && c.leave30 != null && b.leave30 != null && c.leave30 - b.leave30 >= 1) {
    const lost = (c.leave30 - b.leave30) * n(c.perDay || b.perDay);
    causes.push({ key: "leave", tone: "down", text: `ลามากกว่าปกติ: ${c.leave} วันในช่วงนี้ (≈ ${c.leave30.toFixed(1)} วัน/30 วัน จากปกติ ${b.leave30.toFixed(1)}) ยอดรวมหายไปประมาณ ${fmtB(lost)} ต่อ 30 วัน` });
  } else if (!hasBase && c.leave >= 3) {
    causes.push({ key: "leave", tone: "down", text: `ลา ${c.leave} วันในช่วงนี้ — แต่ละวันที่ลาคือยอดประมาณ ${fmtB(c.perDay)} ที่หายไป` });
  }
  // against the team
  if (team.conv != null && c.conv != null && c.conv < team.conv * 0.95) causes.push({ key: "conv-team", tone: "down", text: `Conversion ${fmtP(c.conv)} ต่ำกว่าค่ากลางทีม (${fmtP(team.conv)})` });
  if (team.aov != null && c.aov != null && c.aov < team.aov * 0.95) causes.push({ key: "aov-team", tone: "down", text: `AOV ${fmtB(c.aov)} ต่ำกว่าค่ากลางทีม (${fmtB(team.aov)})` });
  if (team.conv != null && c.conv != null && c.conv > team.conv * 1.05) causes.push({ key: "conv-team-up", tone: "up", text: `Conversion ${fmtP(c.conv)} สูงกว่าค่ากลางทีม (${fmtP(team.conv)}) — จุดแข็งของคุณ` });
  if (team.aov != null && c.aov != null && c.aov > team.aov * 1.05) causes.push({ key: "aov-team-up", tone: "up", text: `AOV ${fmtB(c.aov)} สูงกว่าค่ากลางทีม (${fmtB(team.aov)}) — จุดแข็งของคุณ` });

  // momentum inside the recent period (first half vs second half), like the back-office scorecard
  const sold = cur.filter((r) => n(r.bc_sales) > 0);
  let momentum = null;
  if (sold.length >= 6) {
    const h = Math.floor(sold.length / 2), a = sold.slice(0, h), z = sold.slice(h);
    const m1 = a.reduce((s, r) => s + n(r.bc_sales), 0) / a.length, m2 = z.reduce((s, r) => s + n(r.bc_sales), 0) / z.length;
    momentum = m1 ? m2 / m1 - 1 : null;
  }
  const level = rank?.sales_rank && rank.people ? 1 - (rank.sales_rank - 1) / Math.max(1, rank.people - 1) : null;
  const segment = level == null || momentum == null ? null
    : level >= 0.5 ? (momentum >= 0 ? ["ดาวเด่น", "ผลงานระดับบนของทีมและยังดีขึ้น"] : ["ผลงานดีแต่เริ่มชะลอ", "ระดับบนของทีม แต่ยอดช่วงหลังลดลง"])
      : (momentum >= 0 ? ["กำลังมาแรง", "ยังอยู่ครึ่งล่างของทีม แต่ยอดกำลังดีขึ้น"] : ["ต้องเร่งพัฒนา", "อยู่ครึ่งล่างของทีมและยอดช่วงหลังลดลง"]);
  return { cur: c, base: b, hasBase, factors, headline, status, causes, momentum, segment };
}
