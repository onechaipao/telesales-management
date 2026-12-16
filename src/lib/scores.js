// TSM: คะแนนผลงานรายเดือน — คำนวณแบบเดียวกับแท็บ Trainer Analysis ในชีต Telesale performance
// rows: แถวจาก tls_daily ของเดือนนั้น { work_date, employee_id, sales, orders, answered, leads_called, talk_hours }
// (sales = null คือวันหยุด/ลา ไม่นับเป็นยอด)

// PERCENTRANK.INC ของ Google Sheets: (จำนวนค่าที่น้อยกว่า x) ÷ (n − 1) ปัดเหลือ 3 ตำแหน่ง (ตรวจกับชีตจริงแล้ว: Sheets ปัด ไม่ได้ตัด)
export function percentRank(values, x) {
  const n = values.length;
  if (n < 2) return 0;
  const less = values.filter((v) => v < x).length;
  if (!values.includes(x)) {
    // x ไม่อยู่ในชุด: ประมาณค่าระหว่างสองค่าที่ใกล้ที่สุด (ไม่เกิดในการใช้งานนี้ แต่ใส่ไว้ให้ครบ)
    const s = [...values].sort((a, b) => a - b);
    if (x < s[0] || x > s[n - 1]) return 0;
    const i = s.findIndex((v) => v > x) - 1;
    return Math.round(((i + (x - s[i]) / (s[i + 1] - s[i])) / (n - 1)) * 1000) / 1000;
  }
  return Math.round((less / (n - 1)) * 1000) / 1000;
}

const sum = (a) => a.reduce((s, x) => s + (x || 0), 0);
const div = (a, b) => (b ? a / b : 0);
function cv(vals) {
  if (vals.length < 2) return 0;
  const m = vals.reduce((s, x) => s + x, 0) / vals.length;
  if (!m) return 0;
  const sd = Math.sqrt(vals.reduce((s, x) => s + (x - m) ** 2, 0) / (vals.length - 1));
  return sd / m;
}
export const BAND = (v) => (v >= 67 ? "สูง" : v >= 34 ? "กลาง" : "ต่ำ");
export const GROUP = {
  "สูง|สูง": "Star", "สูง|กลาง": "High Performer", "สูง|ต่ำ": "Trusted Professional",
  "กลาง|สูง": "High Potential", "กลาง|กลาง": "Core Performer", "กลาง|ต่ำ": "Inconsistent Player",
  "ต่ำ|สูง": "Enigma", "ต่ำ|กลาง": "Developing Talent", "ต่ำ|ต่ำ": "Underperformer",
};
export const GAP_TIP = {
  ผลลัพธ์: "เพิ่มคุณภาพ Pipeline และวางเป้ายอด/กิจกรรมรายวัน",
  Conversion: "ฝึก Discovery, Objection Handling และ Closing",
  ประสิทธิภาพ: "ปรับ Call Planning, Lead Prioritization และ Talk Flow",
  ความสม่ำเสมอ: "ทำ Weekly Review ลดความผันผวนและรักษาพฤติกรรมที่ได้ผล",
};

// คะแนนรายเดือนของทุกคนที่มีแถวในเดือนนั้น (รวมคนที่มีแต่วันหยุด เหมือนในชีต)
// fromIso: ช่วงวันที่ที่ไม่ได้เริ่มวันที่ 1 → สัปดาห์นับจากวันเริ่มช่วง (W1 = 7 วันแรกของช่วง)
export function monthScores(rows, monthIso, fromIso = null) {
  const by = new Map();
  rows.forEach((r) => { if (!r.employee_id) return; const a = by.get(r.employee_id) || []; a.push(r); by.set(r.employee_id, a); });
  const [y, m] = monthIso.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const f0 = fromIso ? Date.parse(fromIso + "T00:00:00Z") : null;
  const week = (d) => Math.min(4, Math.max(0, f0 != null ? Math.floor((Date.parse(d + "T00:00:00Z") - f0) / 6048e5) : Math.floor((+d.slice(8) - 1) / 7))); // W1 = 1–7 ... W5 = 29–สิ้นเดือน
  const people = [...by].map(([id, a]) => {
    const sales = sum(a.map((r) => r.sales)), orders = sum(a.map((r) => r.orders)), answered = sum(a.map((r) => r.answered));
    const called = sum(a.map((r) => r.leads_called));
    const salesTalk = sum(a.filter((r) => r.talk_hours > 0).map((r) => r.sales)), hours = sum(a.map((r) => r.talk_hours));
    const salesCalled = sum(a.filter((r) => r.leads_called > 0).map((r) => r.sales));
    const answeredCalled = sum(a.filter((r) => r.leads_called > 0).map((r) => r.answered));
    const W = [0, 0, 0, 0, 0]; a.forEach((r) => { W[week(r.work_date)] += r.sales || 0; });
    const k = W.map((v, i) => (v > 0 ? i : -1)).filter((i) => i >= 0).pop();
    return {
      employee_id: id, sales, orders, answered, called, hours, days: a.filter((r) => r.sales != null).length,
      conversion: div(orders, answered), contact: div(answeredCalled, called), perHour: div(salesTalk, hours),
      perLead: div(salesCalled, called), basket: div(sales, orders), cv: cv(a.filter((r) => r.sales != null).map((r) => +r.sales)),
      weeks: W, latestVsPrior: k > 0 && W[k - 1] ? W[k] / W[k - 1] - 1 : 0, lastDay: last,
    };
  });
  const col = (k) => people.map((p) => p[k]);
  const S = { sales: col("sales"), orders: col("orders"), conversion: col("conversion"), perHour: col("perHour"), perLead: col("perLead"), cv: col("cv"), contact: col("contact") };
  people.forEach((p) => {
    const pr = (k) => percentRank(S[k], p[k]);
    p.result = 100 * (0.7 * pr("sales") + 0.3 * pr("orders"));
    p.convScore = 100 * pr("conversion");
    p.efficiency = 100 * (0.5 * pr("perHour") + 0.5 * pr("perLead"));
    p.consistency = 100 * (1 - pr("cv"));
    p.overall = 0.3 * p.result + 0.25 * p.convScore + 0.25 * p.efficiency + 0.2 * p.consistency;
    p.potential = 0.35 * p.convScore + 0.3 * p.efficiency + 0.2 * p.consistency + 0.15 * (100 * pr("contact"));
    p.perfBand = BAND(p.overall); p.potBand = BAND(p.potential);
    p.group = GROUP[p.perfBand + "|" + p.potBand];
    p.priority = 100 - (0.7 * p.overall + 0.3 * p.potential);
    const four = [["ผลลัพธ์", p.result], ["Conversion", p.convScore], ["ประสิทธิภาพ", p.efficiency], ["ความสม่ำเสมอ", p.consistency]];
    p.gap = four.reduce((a, b) => (b[1] < a[1] ? b : a))[0];
    p.tip = GAP_TIP[p.gap];
  });
  return people.sort((a, b) => b.sales - a.sales);
}
