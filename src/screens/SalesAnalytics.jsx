// วิเคราะห์ยอดขายจากชีต (tls_daily) แบบนักวิเคราะห์ข้อมูล — ใช้ทั้งฝั่งผู้ดูแล (ทีม/รายคน) และฝั่งพนักงาน (ของตัวเองเท่านั้น)
// ข้อมูลจาก RPC sales_analytics: รายวัน · รายคนรายวัน · วันลา/วันหยุด (roster) · ตีกลับ (bc_returns) · ค่าคอม (_commission_rows)
// สถิติทั้งหมดคำนวณในหน้าเว็บจากข้อมูลจริงช่วงที่เลือก · พนักงานไม่เห็นยอดบาทของคนอื่น (RPC ส่งมาเฉพาะของตัวเอง + ค่ากลางทีมที่ไม่ใช่บาท)
import { useState, useEffect, useMemo } from "react";
import { ResponsiveContainer, ComposedChart, BarChart, ScatterChart, Scatter, Line, Bar, Area, XAxis, YAxis, ZAxis, Tooltip, CartesianGrid, ReferenceLine, Cell, Legend } from "recharts";
import { TrendingUp, TrendingDown, AlertTriangle, Lightbulb, ThumbsUp, ThumbsDown } from "lucide-react";
import { Modal } from "../ui";
import SortTable from "../components/SortTable";
import { thb, fmtDMY, fmtDM, tipDate } from "../lib/helpers";
import { sum, mean, median, sd, cv, linreg, corr, histogram, rolling, quantile, corrWord, cvWord } from "../lib/salesStats";

const C = { blue: "#3E7CB1", amber: "#B8791F", green: "#0E8A6A", red: "#C1443B", gray: "#667085", purple: "#6A4CE2", light: "#C9D7E8" };
const GRID = <CartesianGrid stroke="#EEF0F3" vertical={false} />;
const money = (v) => (v == null || !Number.isFinite(v) ? "—" : `฿${thb(Math.round(v))}`);
const pct = (v, d = 1) => (v == null || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(d)}%`);
const sgn = (v, d = 1) => (v == null || !Number.isFinite(v) ? "—" : `${v > 0 ? "+" : ""}${(v * 100).toFixed(d)}%`);
const kfmt = (v) => (Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}k` : `${Math.round(v)}`);
const dl = fmtDM;
const DOW = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];
const DOWF = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์"];
const MON = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
const mlabel = (m) => `${MON[+m.slice(5, 7) - 1]} ${String(+m.slice(0, 4) + 543).slice(2)}`;
const weekKey = (s) => { const d = new Date(s + "T00:00:00Z"); const w = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - w); return d.toISOString().slice(0, 10); };
const ratio = (a, b) => (b ? a / b : null);

function Card({ title, note, children, wide }) {
  return <div className="card" style={wide ? { gridColumn: "1 / -1" } : undefined}><h4>{title}</h4>{children}{note && <p className="muted small" style={{ marginTop: 6 }}>{note}</p>}</div>;
}
function Tiles({ items }) {
  return <div className="dash-tiles">{items.map((t) => <div key={t.k} className="dash-tile" title={t.t}><div className="dash-tile-k">{t.k}</div><div className="dash-tile-v" style={t.c ? { color: t.c } : undefined}>{t.v}</div>{t.s && <div className="dash-tile-s">{t.s}</div>}</div>)}</div>;
}
const ICON = { good: [ThumbsUp, C.green, "ข้อดี"], bad: [ThumbsDown, C.amber, "ข้อเสีย"], risk: [AlertTriangle, C.red, "ความเสี่ยง"], tip: [Lightbulb, C.blue, "คำแนะนำ"] };
function Insights({ list }) {
  const groups = ["good", "bad", "risk", "tip"].map((k) => [k, list.filter((x) => x.k === k)]);
  return (
    <div className="sa-ins">
      {groups.map(([k, xs]) => { const [Ic, col, label] = ICON[k]; return (
        <div key={k} className="card sa-ins-col"><h4 style={{ color: col }}><Ic size={16} /> {label} <span className="muted small">({xs.length})</span></h4>
          {xs.length ? <ul>{xs.map((x, i) => <li key={i}>{x.t}</li>)}</ul> : <p className="muted small">ไม่พบในช่วงนี้</p>}
        </div>); })}
    </div>
  );
}

// สถิติชุดหนึ่ง (ทีมรวม หรือรายคน) จากแถวรายวัน
function seriesStats(daysAll) {
  const work = daysAll.filter((d) => d.people > 0 || d.sales > 0);
  const ys = work.map((d) => d.sales);
  const reg = linreg(ys), m = mean(ys);
  return { work, ys, total: sum(ys), m, med: median(ys), sd: sd(ys), cv: cv(ys), reg, weekly: m ? (reg.b * 5) / m : null };
}

export function analyze(data, { staff, people: peopleIn, rd } = {}) {
  const days = (data.days || []).map((d) => ({ ...d, label: dl(d.d), dow: new Date(d.d + "T00:00:00").getDay(), perHead: d.people ? d.sales / d.people : null }));
  const S = seriesStats(days);
  const work = S.work;
  // เส้นแนวโน้ม + ค่าเฉลี่ยเคลื่อนที่ 7 วันทำงาน + กรอบ ±1σ
  const ma = rolling(S.ys, 7, mean), rsd = rolling(S.ys, 7, sd), rcv = rolling(S.ys, 7, cv);
  const trend = work.map((d, i) => ({ label: d.label, sales: d.sales, ma: ma[i] == null ? null : Math.round(ma[i]), fit: Math.round(S.reg.a + S.reg.b * i), band: ma[i] == null ? null : [Math.max(0, Math.round(ma[i] - rsd[i])), Math.round(ma[i] + rsd[i])], cv: rcv[i] == null ? null : +(rcv[i] * 100).toFixed(1), leave: d.leave, people: d.people, perHead: d.perHead == null ? null : Math.round(d.perHead), ph: d.ph }));
  // คาดการณ์ 5 วันทำงานถัดไปจากเส้นแนวโน้ม
  const fc = [1, 2, 3, 4, 5].map((k) => ({ label: `+${k}`, fit: Math.max(0, Math.round(S.reg.a + S.reg.b * (work.length - 1 + k))), fc: true }));
  // วันในสัปดาห์
  const dw = DOW.map((l, i) => { const xs = work.filter((d) => d.dow === i); return { l, f: DOWF[i], n: xs.length, avg: xs.length ? Math.round(mean(xs.map((d) => d.sales))) : 0, orders: xs.length ? +mean(xs.map((d) => d.orders)).toFixed(1) : 0, cv: xs.length > 1 ? +(cv(xs.map((d) => d.sales)) * 100 || 0).toFixed(0) : null, head: xs.length ? Math.round(mean(xs.filter((d) => d.perHead != null).map((d) => d.perHead))) || 0 : 0 }; });
  const dowOrd = [1, 2, 3, 4, 5, 6, 0].map((i) => dw[i]).filter((x) => x.n);
  // การกระจายยอดรายคนรายวัน
  const cellS = (data.cells || []).map((c) => +c.s || 0);
  const hist = histogram(cellS, 10).map((b) => ({ l: `${kfmt(b.lo)}–${kfmt(b.hi)}`, n: b.n }));
  const q = { p10: quantile(cellS, 0.1), p25: quantile(cellS, 0.25), p50: quantile(cellS, 0.5), p75: quantile(cellS, 0.75), p90: quantile(cellS, 0.9) };
  // วันลา / วันหยุดนักขัตฤกษ์
  const bucket = (n) => (n <= 0 ? "ไม่มีคนลา" : n === 1 ? "ลา 1 คน" : "ลา 2+ คน");
  const leaveRows = ["ไม่มีคนลา", "ลา 1 คน", "ลา 2+ คน"].map((b) => { const xs = work.filter((d) => bucket(d.leave) === b && !d.ph); return { b, n: xs.length, avg: xs.length ? Math.round(mean(xs.map((d) => d.sales))) : null, head: xs.length ? Math.round(mean(xs.filter((d) => d.perHead != null).map((d) => d.perHead))) : null }; });
  const phDays = days.filter((d) => d.ph), phWork = work.filter((d) => d.ph), normal = work.filter((d) => !d.ph);
  const phCmp = { n: phDays.length, worked: phWork.length, avg: phWork.length ? mean(phWork.map((d) => d.sales)) : null, normal: normal.length ? mean(normal.map((d) => d.sales)) : null };
  const rLeave = corr(work.map((d) => d.leave), S.ys);
  // กรวยการขายรายสัปดาห์
  const wk = {};
  for (const d of work) { const k = weekKey(d.d); const w = (wk[k] ||= { k, sales: 0, orders: 0, calls: 0, contact: 0, answered: 0, talk: 0, days: 0 }); w.sales += +d.sales || 0; w.orders += +d.orders || 0; w.calls += +d.calls || 0; w.contact += +d.contact || 0; w.answered += +d.answered || 0; w.talk += +d.talk || 0; w.days += 1; }
  const weeks = Object.values(wk).sort((a, b) => (a.k < b.k ? -1 : 1)).map((w, i, arr) => ({ ...w, label: dl(w.k), contactR: ratio(w.contact, w.calls), conv: ratio(w.orders, w.answered), perCall: ratio(w.orders, w.calls), aov: ratio(w.sales, w.orders), wow: i ? ratio(w.sales - arr[i - 1].sales, arr[i - 1].sales) : null }));
  const tot = { orders: sum(work.map((d) => d.orders)), calls: sum(work.map((d) => d.calls)), contact: sum(work.map((d) => d.contact)), answered: sum(work.map((d) => d.answered)), talk: sum(work.map((d) => d.talk)) };
  // สหสัมพันธ์ระดับรายคนรายวัน
  const cells = data.cells || [];
  const rTalk = corr(cells.map((c) => +c.h || 0), cellS), rCalls = corr(cells.map((c) => +c.c || 0), cellS);
  const scatterCells = cells.slice(-600).map((c) => ({ x: +c.c || 0, y: +c.o || 0, h: +(+c.h || 0).toFixed(1) }));
  // ตีกลับรายเดือน
  // % ตามออเดอร์ และ % ตามยอดเงิน (เดือนเก่าที่มีแต่ข้อมูลรายเดือนไม่มียอดเงิน = null แสดง "—")
  const ret = (data.returns || []).map((r) => ({ m: mlabel(r.m), orders: +r.orders || 0, returned: +r.returned || 0, rate: r.orders ? +((r.returned / r.orders) * 100).toFixed(2) : null,
    sa: r.sold_amount == null ? null : +r.sold_amount, ra: r.returned_amount == null ? null : +r.returned_amount, rateAmt: +r.sold_amount ? +((r.returned_amount / r.sold_amount) * 100).toFixed(2) : null }));
  const retR = ret.filter((r) => r.rate != null);
  const retTrend = retR.length >= 3 ? linreg(retR.map((r) => r.rate)).b : null;
  // ค่าคอม
  const com = (data.commission || []).map((c) => ({ ...c, label: mlabel(c.m) }));
  // รายคน (ผู้ดูแล)
  let people = [];
  if (!staff && peopleIn?.length) {
    const byE = {};
    for (const c of cells) (byE[c.e] ||= []).push(c);
    const retP = Object.fromEntries((data.returns_people || []).map((r) => [r.employee_id, { orders: +r.orders || 0, returned: +r.returned || 0, sa: r.sold_amount == null ? null : +r.sold_amount, ra: r.returned_amount == null ? null : +r.returned_amount }]));
    for (const r of rd?.people || []) retP[r.employee_id] = { orders: +r.sold || 0, returned: +r.ret || 0, sa: +r.sold_amt || 0, ra: +r.ret_amt || 0 }; // ตีกลับรายวันแม่นกว่ารายเดือน
    const comP = Object.fromEntries((data.commission_people || []).map((r) => [r.employee_id, r]));
    people = peopleIn.map((p) => {
      const xs = (byE[p.employee_id] || []).sort((a, b) => (a.d < b.d ? -1 : 1)); const ys = xs.map((c) => +c.s || 0);
      const st = seriesStats(xs.map((c) => ({ sales: +c.s || 0, people: 1 })));
      const ord = sum(xs.map((c) => +c.o || 0)), ans = sum(xs.map((c) => +c.a || 0)), calls = sum(xs.map((c) => +c.c || 0));
      const rp = retP[p.employee_id]; const rr = rp?.orders ? rp.returned / rp.orders : null; const rra = rp?.sa ? rp.ra / rp.sa : null;
      return { id: p.employee_id, name: p.nickname, team: p.team, days: xs.length, sales: sum(ys), avg: st.m, med: st.med, sd: st.sd, cv: st.cv, weekly: st.weekly, orders: ord, conv: ratio(ord, ans), calls: xs.length ? calls / xs.length : null, leave: +p.leave_days || 0, rr, rra, ret: rp?.returned ?? null, retAmt: rp?.ra ?? null, com: comP[p.employee_id]?.projected_commission ?? null, plan: comP[p.employee_id]?.plan || null };
    }).filter((p) => p.days);
    const rrAvg = mean(people.filter((p) => p.rr != null).map((p) => p.rr));
    for (const p of people) {
      p.flags = [];
      if (p.cv != null && p.cv > 0.6 && p.days >= 5) p.flags.push("ผันผวนสูง");
      if (p.weekly != null && p.weekly < -0.05 && p.days >= 6) p.flags.push("ขาลง");
      if (p.rr != null && rrAvg && p.rr > rrAvg * 1.5 && p.rr > 0.03) p.flags.push("ตีกลับสูง");
      if (p.leave >= 3) p.flags.push("ลาบ่อย");
    }
  }
  // การกระจุกตัวของยอด (Pareto)
  const sortedP = [...people].sort((a, b) => b.sales - a.sales); const tp = sum(sortedP.map((p) => p.sales));
  let acc = 0; const pareto = sortedP.map((p, i) => { acc += p.sales; return { name: p.name, sales: p.sales, cum: tp ? +((acc / tp) * 100).toFixed(1) : 0, i }; });
  const top20 = sortedP.length >= 5 ? sum(sortedP.slice(0, Math.ceil(sortedP.length * 0.2)).map((p) => p.sales)) / (tp || 1) : null;

  // ---- ข้อดี ข้อเสีย ความเสี่ยง คำแนะนำ (สร้างจากตัวเลขข้างบนเท่านั้น) ----
  const ins = []; const add = (k, t) => ins.push({ k, t });
  const who = staff ? "ของคุณ" : data.scope === "person" ? "ของคนนี้" : "ของทีม";
  if (S.weekly != null && work.length >= 6) {
    if (S.weekly > 0.03) add("good", `ยอดขาย${who}มีแนวโน้มขึ้นราว ${sgn(S.weekly)} ต่อ 5 วันทำงาน (R² ${S.reg.r2.toFixed(2)})`);
    else if (S.weekly < -0.03) add("risk", `ยอดขาย${who}มีแนวโน้มลงราว ${sgn(S.weekly)} ต่อ 5 วันทำงาน ถ้าเป็นแบบนี้ต่อ ยอดเดือนนี้จะต่ำกว่าช่วงต้น`);
    else add("good", `ยอดขาย${who}ทรงตัว (เปลี่ยน ${sgn(S.weekly)} ต่อ 5 วันทำงาน)`);
  }
  if (S.cv != null && work.length >= 5) {
    if (S.cv < 0.25) add("good", `ยอดรายวันสม่ำเสมอ (CV ${pct(S.cv, 0)}) คาดการณ์ยอดได้แม่น`);
    else if (S.cv > 0.5) add("risk", `ยอดรายวันผันผวนสูง (CV ${pct(S.cv, 0)}) วันดีกับวันแย่ต่างกันมาก ทำให้คาดการณ์ยาก`);
    else add("bad", `ยอดรายวันผันผวนปานกลาง (CV ${pct(S.cv, 0)})`);
  }
  if (dowOrd.length >= 3) {
    const best = [...dowOrd].sort((a, b) => b.avg - a.avg)[0], worst = [...dowOrd].sort((a, b) => a.avg - b.avg)[0];
    if (best.avg && worst.avg < best.avg) add("tip", `วัน${best.f}ยอดเฉลี่ยสูงสุด (${money(best.avg)}) ส่วนวัน${worst.f}ต่ำสุด (${money(worst.avg)}) ${staff ? "ใช้วันขายดีโทรลีดคุณภาพสูง และใช้วันเบาตามงานค้าง" : "ควรวางคนให้ครบในวันขายดี และเลี่ยงอนุมัติลาวันนั้น"}`);
  }
  const l0 = leaveRows[0], l1 = leaveRows.slice(1).filter((x) => x.n);
  if (!staff && l0.n && l1.length) {
    const lv = mean(l1.map((x) => x.avg)), drop = ratio(lv - l0.avg, l0.avg);
    if (drop != null && drop < -0.08) {
      add("bad", `วันที่มีคนลา ยอดทีมลดลงเฉลี่ย ${sgn(drop)} เทียบวันที่ไม่มีคนลา`);
      const hd = ratio(mean(l1.map((x) => x.head)) - l0.head, l0.head);
      add("tip", hd != null && hd > -0.03 ? "ยอดต่อคนในวันที่มีคนลายังใกล้เคียงเดิม แปลว่ายอดหายเพราะคนน้อยลง ควรกระจายวันลาไม่ให้ชนกัน" : "ยอดต่อคนก็ลดลงด้วยในวันที่มีคนลา ควรโอนลีดของคนที่ลาให้คนที่อยู่ทันที");
    } else if (drop != null) add("good", `วันที่มีคนลา ยอดทีมแทบไม่ลด (${sgn(drop)}) แสดงว่าทีมรับงานแทนกันได้`);
  }
  if (phCmp.worked && phCmp.normal) { const d = ratio(phCmp.avg - phCmp.normal, phCmp.normal); add(d < -0.1 ? "bad" : "good", `วันหยุดนักขัตฤกษ์ที่ยังมีการขาย ${phCmp.worked} วัน ยอดเฉลี่ย ${sgn(d)} เทียบวันปกติ`); }
  if (rTalk != null && cells.length >= 10 && rTalk > 0.4) add("tip", `ชั่วโมงคุยกับยอดขาย${corrWord(rTalk)} (r ${rTalk.toFixed(2)}) วันที่คุยนานขึ้นมักขายได้มากขึ้น ควรกันเวลาโทรให้ต่อเนื่อง`);
  if (rCalls != null && cells.length >= 10 && rCalls < 0.2) add("tip", `จำนวนสายที่โทรแทบไม่สัมพันธ์กับยอด (r ${rCalls.toFixed(2)}) เน้นคุณภาพบทสนทนามากกว่าจำนวนสาย`);
  if (weeks.length >= 3) {
    const a = weeks.slice(0, Math.floor(weeks.length / 2)), b = weeks.slice(Math.floor(weeks.length / 2));
    const cA = ratio(sum(a.map((w) => w.orders)), sum(a.map((w) => w.answered))), cB = ratio(sum(b.map((w) => w.orders)), sum(b.map((w) => w.answered)));
    if (cA && cB) { const d = ratio(cB - cA, cA); if (d < -0.1) add("risk", `อัตราปิดการขาย (ออเดอร์ ÷ รับสาย) ครึ่งหลังของช่วงลดลง ${sgn(d)}`); else if (d > 0.1) add("good", `อัตราปิดการขายครึ่งหลังของช่วงดีขึ้น ${sgn(d)}`); }
    const kA = ratio(sum(a.map((w) => w.contact)), sum(a.map((w) => w.calls))), kB = ratio(sum(b.map((w) => w.contact)), sum(b.map((w) => w.calls)));
    if (kA && kB && ratio(kB - kA, kA) < -0.1) add("risk", `อัตราติดต่อได้ลดลง ${sgn(ratio(kB - kA, kA))} อาจเป็นคุณภาพลีดหรือช่วงเวลาโทร ลองย้ายเวลาโทรไปช่วงที่รับสายมากกว่า`);
  }
  if (retR.length) {
    const last = retR[retR.length - 1], avg = mean(retR.map((r) => r.rate));
    if (retTrend != null && retTrend > 0.15) add("risk", `อัตราตีกลับมีแนวโน้มขึ้นราว ${retTrend.toFixed(2)} จุดต่อเดือน (ล่าสุด ${last.rate}%) ควรตรวจคำยืนยันที่อยู่และการแจ้งรายละเอียดสินค้าก่อนปิดการขาย`);
    else if (last.rate > avg * 1.3 && last.rate > 2) add("bad", `อัตราตีกลับเดือนล่าสุด ${last.rate}% ของออเดอร์${last.rateAmt != null ? ` (${last.rateAmt}% ของยอดเงิน)` : ""} สูงกว่าค่าเฉลี่ย 12 เดือน (${avg.toFixed(1)}%)`);
    else add("good", `อัตราตีกลับเดือนล่าสุด ${last.rate}% ของออเดอร์${last.rateAmt != null ? ` (${last.rateAmt}% ของยอดเงิน)` : ""} ไม่สูงกว่าค่าเฉลี่ย 12 เดือน (${avg.toFixed(1)}%)`);
  }
  const lastCom = com[com.length - 1];
  if (lastCom?.next_tier != null && lastCom.remaining_shifts > 0) {
    const gap = lastCom.next_tier - (lastCom.projected_sales || 0);
    if (gap > 0) add("tip", `ถ้ารักษาจังหวะนี้ จะขาดอีก ${money(gap)} ถึงขั้นค่าคอมถัดไป (${money(lastCom.next_tier)}) ต้องเพิ่มราว ${money(gap / lastCom.remaining_shifts)} ต่อกะที่เหลือ ${lastCom.remaining_shifts} กะ`);
    else add("good", `ยอดคาดการณ์สิ้นเดือนถึงขั้นค่าคอมถัดไปแล้ว`);
  }
  if (top20 != null && top20 > 0.45) add("risk", `ยอดกระจุกตัว: คน 20% แรกทำยอด ${pct(top20, 0)} ของทีม ถ้าคนกลุ่มนี้ลาหรือลาออก ยอดทีมจะหายมาก`);
  const flagged = people.filter((p) => p.flags.length);
  if (flagged.length) add("risk", `${flagged.length} คนมีสัญญาณเสี่ยง (${[...new Set(flagged.flatMap((p) => p.flags))].join(", ")}) ดูได้ในตารางรายคน`);
  const tc = data.team_cmp;
  if (staff && tc?.n) {
    const myO = ratio(tot.orders, work.length), myC = ratio(tot.calls, work.length), myConv = ratio(tot.orders, tot.answered);
    const cmp = (mine, team, label, unit) => { if (mine == null || !team) return; const d = ratio(mine - team, team); if (d > 0.1) add("good", `${label}ของคุณสูงกว่าค่ากลางทีม ${sgn(d, 0)} (${unit(mine)} เทียบ ${unit(team)})`); else if (d < -0.1) add("bad", `${label}ของคุณต่ำกว่าค่ากลางทีม ${sgn(d, 0)} (${unit(mine)} เทียบ ${unit(team)})`); };
    cmp(myO, tc.orders_day, "ออเดอร์ต่อวัน", (v) => v.toFixed(1)); cmp(myC, tc.calls_day, "สายที่โทรต่อวัน", (v) => v.toFixed(0)); cmp(myConv, tc.conv, "อัตราปิดการขาย", (v) => pct(v));
    if (S.cv != null && tc.cv != null) add(S.cv <= tc.cv ? "good" : "bad", `ความสม่ำเสมอ: CV ของคุณ ${pct(S.cv, 0)} ค่ากลางทีม ${pct(tc.cv, 0)} (ยิ่งต่ำยิ่งสม่ำเสมอ)`);
    if (myConv != null && tc.conv && myConv < tc.conv) add("tip", "ลองทบทวนบทปิดการขายกับหัวหน้า เพราะรับสายได้แล้วแต่ปิดได้น้อยกว่าทีม");
  }
  return { days, S, trend, fc, dowOrd, hist, q, leaveRows, phCmp, rLeave, weeks, tot, rTalk, rCalls, scatterCells, ret, retTrend, com, people, pareto, top20, ins };
}

export default function SalesAnalytics({ supabase, from, to, team = null, emp = null, staff = false, nested = false }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const [pick, setPick] = useState(null);
  const [rd, setRd] = useState(null);
  useEffect(() => {
    if (!from || !to) return;
    setData(null); setErr(""); setRd(null);
    supabase.rpc("returns_daily_stats", { p_from: from, p_to: to, p_team: team || null, p_emp: emp || null }).then(({ data }) => setRd(data || { days: [] }));
    supabase.rpc("sales_analytics", { p_from: from, p_to: to, p_team: team || null, p_emp: emp || null }).then(({ data, error }) => (error ? setErr(error.message) : setData(data)));
  }, [from, to, team, emp]);
  const A = useMemo(() => (data ? analyze(data, { staff, people: data.people, rd }) : null), [data, staff, rd]);
  if (err) return <p className="error">{err}</p>;
  if (!A) return <p className="muted">กำลังคำนวณสถิติ…</p>;
  if (!A.S.work.length) return <p className="muted">ไม่มีข้อมูลยอดขายจากชีตในช่วงนี้</p>;
  const { S, tot } = A;
  const isTeam = data.scope === "team";
  const lastRet = A.ret.filter((r) => r.rate != null).slice(-1)[0];
  const lastCom = A.com[A.com.length - 1];
  const best = [...S.work].sort((a, b) => b.sales - a.sales)[0], worst = [...S.work].sort((a, b) => a.sales - b.sales)[0];
  const tiles = [
    { k: "ยอดขายรวม", v: money(S.total), s: `${S.work.length} วันทำงาน · ${data.people_n} คน` },
    { k: "เฉลี่ยต่อวัน", v: money(S.m), s: `ค่ากลาง ${money(S.med)}` },
    { k: "ค่ากลางต่อคนต่อวัน", v: money(A.q.p50), s: `ช่วงกลาง 50%: ${money(A.q.p25)}–${money(A.q.p75)}` },
    { k: "ส่วนเบี่ยงเบนรายวัน", v: money(S.sd), s: `CV ${pct(S.cv, 0)} · ${cvWord(S.cv)}`, t: "CV = ส่วนเบี่ยงเบนมาตรฐาน ÷ ค่าเฉลี่ย ยิ่งสูงยิ่งผันผวน" },
    { k: "แนวโน้ม", v: sgn(S.weekly), s: "ต่อ 5 วันทำงาน (ถดถอยเชิงเส้น)", c: S.weekly > 0.03 ? C.green : S.weekly < -0.03 ? C.red : undefined },
    { k: "วันดีที่สุด / แย่ที่สุด", v: `${best.label} · ${worst.label}`, s: `${money(best.sales)} / ${money(worst.sales)}` },
    { k: "ออเดอร์ · ปิดการขาย", v: `${thb(tot.orders)} · ${pct(ratio(tot.orders, tot.answered))}`, s: `ออเดอร์ ÷ รับสาย · ต่อสาย ${pct(ratio(tot.orders, tot.calls))}` },
    { k: "ยอดต่อออเดอร์", v: money(ratio(S.total, tot.orders)), s: `ชั่วโมงคุยรวม ${thb(Math.round(tot.talk))}` },
    { k: "อัตราตีกลับล่าสุด", v: lastRet ? `${lastRet.rate}% ออเดอร์ · ${lastRet.rateAmt == null ? "—" : `${lastRet.rateAmt}%`} บาท` : "—", s: lastRet ? `${lastRet.m} · ${thb(lastRet.returned)}/${thb(lastRet.orders)} ออเดอร์${lastRet.sa != null ? ` · ${money(lastRet.ra)}/${money(lastRet.sa)}` : ""}` : "ยังไม่มีไฟล์ตีกลับ" },
    { k: "ค่าคอมคาดการณ์", v: lastCom && data.has_plans ? money(lastCom.projected_commission) : "—", s: !data.has_plans ? "ยังไม่ได้ตั้งแผนค่าคอม" : lastCom ? `${lastCom.label} · ได้แล้ว ${money(lastCom.commission)}` : "" },
  ];
  const trendData = [...A.trend, ...A.fc];
  return (
    <div className="sa">
      <Tiles items={tiles} />
      <Insights list={A.ins} />
      <div className="grid-2">
        <Card wide title="แนวโน้มยอดขายรายวัน" note={`แท่ง = ยอดขายจริง · เส้นทึบ = ค่าเฉลี่ยเคลื่อนที่ 7 วันทำงาน · แถบ = ±1 ส่วนเบี่ยงเบน · เส้นประ = แนวโน้มเชิงเส้น (R² ${S.reg.r2.toFixed(2)}) ต่อไปอีก 5 วันทำงานเป็นค่าคาดการณ์`}>
          <ResponsiveContainer width="100%" height={300}><ComposedChart data={trendData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>{GRID}
            <XAxis dataKey="label" tick={{ fontSize: 11 }} minTickGap={12} /><YAxis tickFormatter={kfmt} tick={{ fontSize: 11 }} width={44} />
            <Tooltip labelFormatter={tipDate} formatter={(v, n) => (Array.isArray(v) ? `${money(v[0])} – ${money(v[1])}` : money(v))} />
            <Area dataKey="band" name="±1σ" fill={C.light} stroke="none" fillOpacity={0.6} />
            <Bar dataKey="sales" name="ยอดขาย" fill={C.blue} radius={[3, 3, 0, 0]}>{trendData.map((d, i) => <Cell key={i} fill={d.ph ? C.amber : C.blue} />)}</Bar>
            <Line dataKey="ma" name="เฉลี่ย 7 วัน" stroke={C.green} strokeWidth={2} dot={false} />
            <Line dataKey="fit" name="แนวโน้ม/คาดการณ์" stroke={C.red} strokeDasharray="5 4" dot={false} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
          </ComposedChart></ResponsiveContainer>
        </Card>
        <Card title="ความถี่ตามวันในสัปดาห์" note="ยอดเฉลี่ยต่อวันทำงาน และออเดอร์เฉลี่ย · ตัวเลขใต้ชื่อวัน = จำนวนวันที่มีข้อมูล">
          <ResponsiveContainer width="100%" height={260}><ComposedChart data={A.dowOrd.map((d) => ({ ...d, l2: `${d.l} (${d.n})` }))}>{GRID}
            <XAxis dataKey="l2" tick={{ fontSize: 11 }} /><YAxis yAxisId="s" tickFormatter={kfmt} tick={{ fontSize: 11 }} width={44} /><YAxis yAxisId="o" orientation="right" tick={{ fontSize: 11 }} width={32} />
            <Tooltip formatter={(v, n) => (n === "ออเดอร์เฉลี่ย" ? v : money(v))} />
            <Bar yAxisId="s" dataKey="avg" name="ยอดเฉลี่ย" fill={C.blue} radius={[3, 3, 0, 0]} /><Line yAxisId="o" dataKey="orders" name="ออเดอร์เฉลี่ย" stroke={C.amber} strokeWidth={2} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
          </ComposedChart></ResponsiveContainer>
        </Card>
        <Card title="การกระจายยอดขายต่อคนต่อวัน" note={`ฮิสโทแกรม ${thb(data.cells.length)} วันทำงานรายคน · P10 ${money(A.q.p10)} · ค่ากลาง ${money(A.q.p50)} · P90 ${money(A.q.p90)}`}>
          <ResponsiveContainer width="100%" height={260}><BarChart data={A.hist}>{GRID}
            <XAxis dataKey="l" tick={{ fontSize: 10 }} interval={0} angle={-25} textAnchor="end" height={46} /><YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={32} />
            <Tooltip formatter={(v) => `${v} วัน`} /><Bar dataKey="n" name="จำนวนวัน" fill={C.purple} radius={[3, 3, 0, 0]} />
          </BarChart></ResponsiveContainer>
        </Card>
        <Card title="ความผันผวน (CV เคลื่อนที่ 7 วันทำงาน)" note="เส้นสูง = ช่วงที่ยอดแกว่งมาก · เส้นประ = 25% (สม่ำเสมอ) และ 50% (ผันผวนสูง)">
          <ResponsiveContainer width="100%" height={240}><ComposedChart data={A.trend}>{GRID}
            <XAxis dataKey="label" tick={{ fontSize: 11 }} minTickGap={12} /><YAxis tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11 }} width={40} />
            <Tooltip labelFormatter={tipDate} formatter={(v) => `${v}%`} /><ReferenceLine y={25} stroke={C.green} strokeDasharray="4 4" /><ReferenceLine y={50} stroke={C.red} strokeDasharray="4 4" />
            <Line dataKey="cv" name="CV" stroke={C.amber} strokeWidth={2} dot={false} connectNulls />
          </ComposedChart></ResponsiveContainer>
        </Card>
        <Card title="วันลา วันหยุด กับยอดขาย" note={`แท่ง = ยอดขาย (สีส้ม = วันหยุดนักขัตฤกษ์) · เส้นแดง = จำนวนคนลา · สหสัมพันธ์คนลากับยอด: ${corrWord(A.rLeave)}${A.rLeave != null ? ` (r ${A.rLeave.toFixed(2)})` : ""}`}>
          <ResponsiveContainer width="100%" height={240}><ComposedChart data={A.trend}>{GRID}
            <XAxis dataKey="label" tick={{ fontSize: 11 }} minTickGap={12} /><YAxis yAxisId="s" tickFormatter={kfmt} tick={{ fontSize: 11 }} width={44} /><YAxis yAxisId="l" orientation="right" allowDecimals={false} tick={{ fontSize: 11 }} width={28} />
            <Tooltip labelFormatter={tipDate} formatter={(v, n) => (n === "คนลา" || n === "คนทำงาน" ? v : money(v))} />
            <Bar yAxisId="s" dataKey="sales" name="ยอดขาย" radius={[3, 3, 0, 0]}>{A.trend.map((d, i) => <Cell key={i} fill={d.ph ? C.amber : C.light} />)}</Bar>
            <Line yAxisId="l" dataKey="leave" name="คนลา" stroke={C.red} strokeWidth={2} dot={false} />
            {isTeam && <Line yAxisId="l" dataKey="people" name="คนทำงาน" stroke={C.gray} strokeDasharray="3 3" dot={false} />}
          </ComposedChart></ResponsiveContainer>
        </Card>
        <Card title="ผลกระทบจากวันลา" note={`ยอดเฉลี่ยต่อวันตามจำนวนคนลา (ไม่รวมวันหยุดนักขัตฤกษ์) · วันหยุดนักขัตฤกษ์ในช่วง ${A.phCmp.n} วัน มีการขาย ${A.phCmp.worked} วัน${A.phCmp.worked ? ` เฉลี่ย ${money(A.phCmp.avg)} เทียบวันปกติ ${money(A.phCmp.normal)}` : ""}`}>
          <ResponsiveContainer width="100%" height={240}><BarChart data={A.leaveRows.filter((x) => x.n).map((x) => ({ ...x, l: `${x.b} (${x.n} วัน)` }))}>{GRID}
            <XAxis dataKey="l" tick={{ fontSize: 11 }} /><YAxis tickFormatter={kfmt} tick={{ fontSize: 11 }} width={44} /><Tooltip formatter={(v) => money(v)} /><Legend wrapperStyle={{ fontSize: 12 }} />
            <Bar dataKey="avg" name="ยอดรวมต่อวัน" fill={C.blue} radius={[3, 3, 0, 0]} />{isTeam && <Bar dataKey="head" name="ยอดต่อคนที่ทำงาน" fill={C.green} radius={[3, 3, 0, 0]} />}
          </BarChart></ResponsiveContainer>
        </Card>
        <Card title="กรวยการขายรายสัปดาห์" note="ติดต่อได้ ÷ โทร · ปิดการขาย = ออเดอร์ ÷ รับสาย · ออเดอร์ต่อสาย (แกนขวา = ยอดขายรายสัปดาห์)">
          <ResponsiveContainer width="100%" height={260}><ComposedChart data={A.weeks.map((w) => ({ ...w, c1: w.contactR == null ? null : +(w.contactR * 100).toFixed(1), c2: w.conv == null ? null : +(w.conv * 100).toFixed(1), c3: w.perCall == null ? null : +(w.perCall * 100).toFixed(1) }))}>{GRID}
            <XAxis dataKey="label" tick={{ fontSize: 11 }} /><YAxis yAxisId="r" tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11 }} width={40} /><YAxis yAxisId="s" orientation="right" tickFormatter={kfmt} tick={{ fontSize: 11 }} width={44} />
            <Tooltip labelFormatter={tipDate} formatter={(v, n) => (n === "ยอดขาย" ? money(v) : `${v}%`)} /><Legend wrapperStyle={{ fontSize: 12 }} />
            <Bar yAxisId="s" dataKey="sales" name="ยอดขาย" fill="#E4EAF2" radius={[3, 3, 0, 0]} />
            <Line yAxisId="r" dataKey="c1" name="ติดต่อได้" stroke={C.blue} strokeWidth={2} /><Line yAxisId="r" dataKey="c2" name="ปิดการขาย" stroke={C.green} strokeWidth={2} /><Line yAxisId="r" dataKey="c3" name="ออเดอร์ต่อสาย" stroke={C.amber} strokeWidth={2} />
          </ComposedChart></ResponsiveContainer>
        </Card>
        <Card title="การเปลี่ยนแปลงรายสัปดาห์" note="ยอดขายเทียบสัปดาห์ก่อน (สัปดาห์แรกและสัปดาห์ที่วันทำงานไม่ครบอาจคลาดเคลื่อน)">
          <ResponsiveContainer width="100%" height={260}><BarChart data={A.weeks.map((w) => ({ label: w.label, wow: w.wow == null ? null : +(w.wow * 100).toFixed(1), days: w.days }))}>{GRID}
            <XAxis dataKey="label" tick={{ fontSize: 11 }} /><YAxis tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11 }} width={44} /><ReferenceLine y={0} stroke="#9AA3AE" />
            <Tooltip labelFormatter={tipDate} formatter={(v) => `${v}%`} /><Bar dataKey="wow" name="เทียบสัปดาห์ก่อน" radius={[3, 3, 0, 0]}>{A.weeks.map((w, i) => <Cell key={i} fill={(w.wow || 0) >= 0 ? C.green : C.red} />)}</Bar>
          </BarChart></ResponsiveContainer>
        </Card>
        <Card title="สายที่โทร × ออเดอร์ (รายคนรายวัน)" note={`จุดใหญ่ = ชั่วโมงคุยมาก · สายกับยอด: ${corrWord(A.rCalls)}${A.rCalls != null ? ` (r ${A.rCalls.toFixed(2)})` : ""} · ชั่วโมงคุยกับยอด: ${corrWord(A.rTalk)}${A.rTalk != null ? ` (r ${A.rTalk.toFixed(2)})` : ""}`}>
          <ResponsiveContainer width="100%" height={260}><ScatterChart margin={{ top: 8, right: 12, bottom: 12, left: 0 }}><CartesianGrid stroke="#EEF0F3" />
            <XAxis type="number" dataKey="x" name="สายที่โทร" tick={{ fontSize: 11 }} /><YAxis type="number" dataKey="y" name="ออเดอร์" tick={{ fontSize: 11 }} width={32} /><ZAxis type="number" dataKey="h" range={[20, 160]} name="ชั่วโมงคุย" />
            <Tooltip cursor={{ strokeDasharray: "3 3" }} /><Scatter data={A.scatterCells} fill={C.blue} fillOpacity={0.45} />
          </ScatterChart></ResponsiveContainer>
        </Card>
        <Card title="แนวโน้มอัตราตีกลับ (12 เดือน)" note={A.ret.length ? `จากไฟล์ตีกลับที่นำเข้า · เส้นม่วง = % ตามยอดเงิน (เดือนเก่าที่นำเข้าแบบรายเดือนไม่มียอดเงิน) · ${A.retTrend == null ? "ข้อมูลไม่ถึง 3 เดือน ยังบอกแนวโน้มไม่ได้" : `แนวโน้ม ${A.retTrend > 0 ? "+" : ""}${A.retTrend.toFixed(2)} จุดต่อเดือน`}` : "ยังไม่มีข้อมูลตีกลับ ต้องนำเข้าไฟล์ตีกลับจาก BC ก่อน (หน้านำเข้า)"}>
          {A.ret.length ? <ResponsiveContainer width="100%" height={240}><ComposedChart data={A.ret}>{GRID}
            <XAxis dataKey="m" tick={{ fontSize: 11 }} /><YAxis yAxisId="o" tick={{ fontSize: 11 }} width={40} /><YAxis yAxisId="r" orientation="right" tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11 }} width={40} />
            <Tooltip formatter={(v, n) => (String(n).startsWith("อัตราตีกลับ") ? `${v}%` : thb(v))} /><Legend wrapperStyle={{ fontSize: 12 }} />
            <Bar yAxisId="o" dataKey="orders" name="ออเดอร์" fill="#E4EAF2" /><Bar yAxisId="o" dataKey="returned" name="ตีกลับ" fill={C.amber} />
            <Line yAxisId="r" dataKey="rate" name="อัตราตีกลับ (ออเดอร์)" stroke={C.red} strokeWidth={2} />
            <Line yAxisId="r" dataKey="rateAmt" name="อัตราตีกลับ (บาท)" stroke={C.purple} strokeWidth={2} />
          </ComposedChart></ResponsiveContainer> : <p className="muted">—</p>}
        </Card>
        <Card title="ค่าคอมมิชชันประมาณการ" note={!data.has_plans ? "ยังไม่มีแผนค่าคอมที่เปิดใช้ ผู้ดูแลต้องตั้งแผนในหน้าค่าคอมก่อน ระบบจึงจะคำนวณได้" : `คำนวณจากแผนค่าคอมที่ตั้งไว้ · คาดการณ์ = ยอดเฉลี่ยต่อวัน × กะที่เหลือในเดือน${lastCom?.next_tier != null ? ` · ขั้นถัดไป ${money(lastCom.next_tier)} ได้ค่าคอม ${money(lastCom.next_tier_commission)}` : ""}`}>
          {data.has_plans && A.com.length ? <ResponsiveContainer width="100%" height={240}><BarChart data={A.com}>{GRID}
            <XAxis dataKey="label" tick={{ fontSize: 11 }} /><YAxis tickFormatter={kfmt} tick={{ fontSize: 11 }} width={44} /><Tooltip labelFormatter={tipDate} formatter={(v) => money(v)} /><Legend wrapperStyle={{ fontSize: 12 }} />
            <Bar dataKey="commission" name="ได้แล้ว" fill={C.green} radius={[3, 3, 0, 0]} /><Bar dataKey="projected_commission" name="คาดการณ์สิ้นเดือน" fill={C.light} radius={[3, 3, 0, 0]} />
          </BarChart></ResponsiveContainer> : <p className="muted">—</p>}
        </Card>
        {isTeam && A.pareto.length > 1 && <Card title="การกระจุกตัวของยอดขาย (Pareto)" note={A.top20 != null ? `คน 20% แรกทำยอด ${pct(A.top20, 0)} ของทั้งหมด · เส้น = สัดส่วนสะสม` : "เส้น = สัดส่วนสะสม"}>
          <ResponsiveContainer width="100%" height={260}><ComposedChart data={A.pareto}>{GRID}
            <XAxis dataKey="name" tick={{ fontSize: 10 }} interval={0} angle={-30} textAnchor="end" height={50} /><YAxis yAxisId="s" tickFormatter={kfmt} tick={{ fontSize: 11 }} width={44} /><YAxis yAxisId="c" orientation="right" domain={[0, 100]} tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11 }} width={40} />
            <Tooltip formatter={(v, n) => (n === "สะสม" ? `${v}%` : money(v))} /><Bar yAxisId="s" dataKey="sales" name="ยอดขาย" fill={C.blue} /><Line yAxisId="c" dataKey="cum" name="สะสม" stroke={C.red} strokeWidth={2} dot={false} /><ReferenceLine yAxisId="c" y={80} stroke="#9AA3AE" strokeDasharray="4 4" />
          </ComposedChart></ResponsiveContainer>
        </Card>}
        {isTeam && A.people.length > 1 && <Card title="ปริมาณ × ความสม่ำเสมอ (รายคน)" note="ขวาล่าง = ยอดสูงและสม่ำเสมอ · ขวาบน = ยอดสูงแต่แกว่ง · ซ้ายบน = ยอดต่ำและแกว่ง (ควรดูแลก่อน) · กดจุดเพื่อดูรายคน">
          <ResponsiveContainer width="100%" height={260}><ScatterChart margin={{ top: 8, right: 12, bottom: 12, left: 0 }}><CartesianGrid stroke="#EEF0F3" />
            <XAxis type="number" dataKey="x" name="ยอดเฉลี่ยต่อวัน" tickFormatter={kfmt} tick={{ fontSize: 11 }} /><YAxis type="number" dataKey="y" name="CV %" tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11 }} width={40} />
            <Tooltip cursor={{ strokeDasharray: "3 3" }} formatter={(v, n) => (n === "CV %" ? `${v}%` : money(v))} labelFormatter={() => ""} />
            <Scatter data={A.people.filter((p) => p.cv != null).map((p) => ({ x: Math.round(p.avg), y: +(p.cv * 100).toFixed(0), name: p.name, id: p.id }))} onClick={(d) => setPick(d.id)} style={{ cursor: "pointer" }}>
              {A.people.filter((p) => p.cv != null).map((p) => <Cell key={p.id} fill={p.flags.length ? C.red : C.green} />)}
            </Scatter>
          </ScatterChart></ResponsiveContainer>
        </Card>}
        {staff && data.team_cmp?.n > 0 && <Card title="คุณเทียบค่ากลางทีม (ไม่แสดงยอดบาทของคนอื่น)" note={`เทียบกับ ${data.team_cmp.n} คนในทีม · ยอดขายของคุณอยู่ที่เปอร์เซ็นไทล์ ${data.team_cmp.my_pct != null ? Math.round(data.team_cmp.my_pct * 100) : "—"} ของทีม`}>
          {(() => { const tc = data.team_cmp, mine = { o: ratio(tot.orders, S.work.length), c: ratio(tot.calls, S.work.length), v: ratio(tot.orders, tot.answered) };
            const rows = [["ออเดอร์ต่อวัน", mine.o, tc.orders_day], ["สายต่อวัน", mine.c, tc.calls_day], ["ปิดการขาย %", mine.v * 100, tc.conv * 100], ["CV % (ต่ำ = ดี)", S.cv * 100, tc.cv * 100]].map(([l, a, b]) => ({ l, mine: a == null || !Number.isFinite(a) ? null : +a.toFixed(1), team: b == null || !Number.isFinite(b) ? null : +b.toFixed(1) }));
            return <ResponsiveContainer width="100%" height={240}><BarChart data={rows} layout="vertical" margin={{ left: 10, right: 16 }}><CartesianGrid stroke="#EEF0F3" horizontal={false} />
              <XAxis type="number" tick={{ fontSize: 11 }} /><YAxis type="category" dataKey="l" width={110} tick={{ fontSize: 12 }} /><Tooltip /><Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="mine" name="ของคุณ" fill={C.blue} /><Bar dataKey="team" name="ค่ากลางทีม" fill={C.light} />
            </BarChart></ResponsiveContainer>; })()}
        </Card>}
      </div>
      <ReturnsDaily rd={rd} from={from} to={to} staff={staff} />
      {!staff && isTeam && <ReturnsHeatmap rd={rd} from={from} to={to} onPick={nested ? null : setPick} />}
      <OrderStatus rd={rd} from={from} to={to} staff={staff} isTeam={isTeam} onPick={nested ? null : setPick} />
      {isTeam && A.people.length > 0 && <div className="card" style={{ marginTop: 12 }}><h4>สถิติรายคน <span className="muted small">กดหัวคอลัมน์เพื่อเรียง · กดแถวเพื่อดูการวิเคราะห์ของคนนั้น</span></h4>
        <SortTable rows={A.people} rowKey={(p) => p.id} onRowClick={(p) => setPick(p.id)} initialSort={{ key: "sales", dir: -1 }} minWidth={1320} columns={[
          { key: "name", label: "พนักงาน", render: (p) => <span><b>{p.name}</b> <span className="muted small">{p.team}</span></span> },
          { key: "sales", label: "ยอดขาย", num: true, render: (p) => money(p.sales) },
          { key: "days", label: "วันทำงาน", num: true },
          { key: "avg", label: "เฉลี่ย/วัน", num: true, render: (p) => money(p.avg) },
          { key: "sd", label: "ส่วนเบี่ยงเบน", num: true, render: (p) => money(p.sd) },
          { key: "cv", label: "CV", num: true, title: "ส่วนเบี่ยงเบน ÷ ค่าเฉลี่ย ยิ่งสูงยิ่งผันผวน", render: (p) => pct(p.cv, 0) },
          { key: "weekly", label: "แนวโน้ม", num: true, title: "เปลี่ยนต่อ 5 วันทำงาน", render: (p) => <span style={{ color: p.weekly > 0.03 ? C.green : p.weekly < -0.03 ? C.red : undefined }}>{p.weekly > 0.03 ? <TrendingUp size={13} /> : p.weekly < -0.03 ? <TrendingDown size={13} /> : null} {sgn(p.weekly, 0)}</span> },
          { key: "orders", label: "ออเดอร์", num: true },
          { key: "conv", label: "ปิดการขาย", num: true, render: (p) => pct(p.conv) },
          { key: "calls", label: "สาย/วัน", num: true, render: (p) => (p.calls == null ? "—" : p.calls.toFixed(0)) },
          { key: "leave", label: "วันลา", num: true },
          { key: "ret", label: "ตีกลับ (ออเดอร์)", num: true, render: (p) => (p.ret == null ? "—" : thb(p.ret)) },
          { key: "retAmt", label: "ตีกลับ (บาท)", num: true, render: (p) => (p.retAmt == null ? "—" : money(p.retAmt)) },
          { key: "rr", label: "% ตีกลับ ออเดอร์", num: true, render: (p) => pct(p.rr) },
          { key: "rra", label: "% ตีกลับ บาท", num: true, render: (p) => pct(p.rra) },
          { key: "com", label: "ค่าคอมคาดการณ์", num: true, render: (p) => money(p.com) },
          { key: "flags", label: "สัญญาณเสี่ยง", value: (p) => p.flags.length, num: true, render: (p) => p.flags.map((f) => <span key={f} className="pill sa-flag">{f}</span>) },
        ]} />
      </div>}
      {pick && !nested && (() => { const p = A.people.find((x) => x.id === pick); return (
        <Modal wide="xl" title={`วิเคราะห์ยอดขาย: ${p?.name || ""}`} onClose={() => setPick(null)}>
          <SalesAnalytics supabase={supabase} from={from} to={to} emp={pick} nested />
        </Modal>); })()}
    </div>
  );
}

// ---- ตีกลับรายวันจาก BC (นับตามวันที่สั่งซื้อ) ----
export function returnsDailyStats(rd, from, to) {
  if (!rd) return null;
  const all = (rd?.days || []).map((x) => ({ d: x.d, sold: +x.sold || 0, ret: +x.ret || 0, sa: +x.sold_amt || 0, ra: +x.ret_amt || 0, pe: +x.pend || 0, pa: +x.pend_amt || 0, cn: +x.canc || 0, ca: +x.canc_amt || 0 }));
  const lastD = rd.last_date;
  if (!all.length) return null;
  // สะสมในเดือน (เริ่มใหม่ทุกต้นเดือน) และสะสม 30 วันย้อนหลัง
  let m = "", cs = 0, cr = 0, csa = 0, cra = 0;
  const rows = all.map((x, i) => {
    if (x.d.slice(0, 7) !== m) { m = x.d.slice(0, 7); cs = 0; cr = 0; csa = 0; cra = 0; }
    cs += x.sold; cr += x.ret; csa += x.sa; cra += x.ra;
    const w = all.slice(0, i + 1).filter((y) => (new Date(x.d) - new Date(y.d)) / 864e5 < 30);
    const ws = sum(w.map((y) => y.sold)), wr = sum(w.map((y) => y.ret));
    return { ...x, label: dl(x.d), dow: new Date(x.d + "T00:00:00").getDay(), rate: x.sold ? +((x.ret / x.sold) * 100).toFixed(2) : null, rateAmt: x.sa ? +((x.ra / x.sa) * 100).toFixed(2) : null, mtd: cs ? +((cr / cs) * 100).toFixed(2) : null, mtdAmt: csa ? +((cra / csa) * 100).toFixed(2) : null, r30: ws ? +((wr / ws) * 100).toFixed(2) : null, net: x.sold - x.ret, netAmt: x.sa - x.ra, fresh: !!lastD && (new Date(lastD) - new Date(x.d)) / 864e5 < 14 };
  }).filter((x) => x.d >= from && x.d <= to);
  if (!rows.length) return null;
  const sold = sum(rows.map((x) => x.sold)), ret = sum(rows.map((x) => x.ret)), sa = sum(rows.map((x) => x.sa)), ra = sum(rows.map((x) => x.ra));
  const pe = sum(rows.map((x) => x.pe)), pa = sum(rows.map((x) => x.pa)), cn = sum(rows.map((x) => x.cn)), ca = sum(rows.map((x) => x.ca));
  const rates = rows.filter((x) => x.sold >= 3).map((x) => x.rate);
  const reg = rates.length >= 5 ? linreg(rates) : null;
  const dow = [1, 2, 3, 4, 5, 6, 0].map((i) => { const xs = rows.filter((x) => x.dow === i); const s = sum(xs.map((x) => x.sold)), r = sum(xs.map((x) => x.ret)), sA = sum(xs.map((x) => x.sa)), rA = sum(xs.map((x) => x.ra)); return { l: DOW[i], f: DOWF[i], n: xs.length, sold: s, rate: s ? +((r / s) * 100).toFixed(2) : null, rateAmt: sA ? +((rA / sA) * 100).toFixed(2) : null }; }).filter((x) => x.n);
  const worst = [...rows].filter((x) => x.sold >= 3).sort((a, b) => b.rate - a.rate)[0];
  // ออเดอร์ล่าสุดอาจยังไม่ถูกตีกลับ (ของยังไม่ถึงลูกค้า) · ใช้ 14 วันจากวันล่าสุดที่นำเข้าเป็นช่วงที่ยังไม่นิ่ง
  const fresh = rows.filter((x) => x.fresh), settled = rows.filter((x) => !x.fresh);
  const ss = sum(settled.map((x) => x.sold)), sr = sum(settled.map((x) => x.ret)), ssa = sum(settled.map((x) => x.sa)), sra = sum(settled.map((x) => x.ra));
  return { rows, sold, ret, sa, ra, pe, pa, cn, ca, rate: ratio(ret, sold), amtRate: ratio(ra, sa), net: sold - ret, netAmt: sa - ra, settledAmtRate: ratio(sra, ssa), sd: sd(rates), reg, dow, worst, lastD, freshN: fresh.length, settledRate: ratio(sr, ss) };
}

// ตารางสี พนักงาน × วันที่สั่งซื้อ (ผู้ดูแลเห็นทุกคน · พนักงานเห็นแถวตัวเอง) · ช่อง = % ตามออเดอร์ หรือตามยอดเงิน (สลับได้) · ชี้ช่องเห็นทั้งสองแบบ
// kind: ret = % ตีกลับ (ตีกลับ ÷ ขาย) · canc = % ยกเลิก (ยกเลิก ÷ ออเดอร์ทั้งหมดรวมยกเลิก)
const HK = ["so", "ro", "sa", "ra", "po", "pa", "co", "ca"];
const allO = (c) => +c.so + (+c.po || 0) + (+c.co || 0), allA = (c) => +c.sa + (+c.pa || 0) + (+c.ca || 0);
const HMK = {
  ret: { solo: "ตารางสี % ตีกลับของคุณ ตามวันที่สั่งซื้อ", team: "ตารางสี % ตีกลับ พนักงาน × วันที่สั่งซื้อ", hint: "ยิ่งแดงยิ่งตีกลับมาก",
    keep: (c) => +c.so > 0 || +c.ro > 0, rate: (c, a) => (a ? (+c.sa ? (c.ra / c.sa) * 100 : null) : (+c.so ? (c.ro / c.so) * 100 : null)),
    cols: [["so", "ขาย", (r) => thb(r.so)], ["ro", "ตีกลับ", (r) => thb(r.ro)], ["ra", "ตีกลับ (บาท)", (r) => money(r.ra)]],
    tip: (c) => `ขาย ${thb(+c.so)} ออเดอร์ · ${money(+c.sa)}\nตีกลับ ${thb(+c.ro)} ออเดอร์ · ${money(+c.ra)}\n% ตีกลับ ${c.so ? ((c.ro / c.so) * 100).toFixed(1) : "—"}% ของออเดอร์ · ${c.sa ? ((c.ra / c.sa) * 100).toFixed(1) : "—"}% ของยอดเงิน` },
  canc: { solo: "ตารางสี % ยกเลิกของคุณ ตามวันที่สั่งซื้อ", team: "ตารางสี % ยกเลิก พนักงาน × วันที่สั่งซื้อ", hint: "ยิ่งแดงยิ่งยกเลิกมาก",
    keep: (c) => allO(c) > 0, rate: (c, a) => (a ? (allA(c) ? (c.ca / allA(c)) * 100 : null) : (allO(c) ? (c.co / allO(c)) * 100 : null)),
    cols: [["all", "ออเดอร์ทั้งหมด", (r) => thb(allO(r))], ["co", "ยกเลิก", (r) => thb(r.co)], ["ca", "ยกเลิก (บาท)", (r) => money(r.ca)]],
    tip: (c) => `ออเดอร์ทั้งหมด ${thb(allO(c))} · ${money(allA(c))}\nยกเลิก ${thb(+c.co || 0)} ออเดอร์ · ${money(+c.ca || 0)}\n% ยกเลิก ${allO(c) ? ((c.co / allO(c)) * 100).toFixed(1) : "—"}% ของออเดอร์ · ${allA(c) ? ((c.ca / allA(c)) * 100).toFixed(1) : "—"}% ของยอดเงิน` },
};
const heatBg = (r) => (r == null ? "transparent" : `rgba(193, 68, 59, ${Math.min(0.08 + (r / 30) * 0.85, 0.93).toFixed(2)})`);
function ReturnsHeatmap({ rd, from, to, onPick, solo = false, kind = "ret" }) {
  const K = HMK[kind];
  const [sort, setSort] = useState({ k: "rate", dir: -1 });
  const [by, setBy] = useState("o"); // o = % ตามออเดอร์ · a = % ตามยอดเงิน
  const rt = (c) => (!c ? null : K.rate(c, by === "a"));
  const H = useMemo(() => {
    const cells = (rd?.matrix || []).filter((c) => c.d >= from && c.d <= to && K.keep(c));
    if (!cells.length) return null;
    const days = [...new Set(cells.map((c) => c.d))].sort();
    const lastD = rd.last_date;
    const ppl = new Map((rd.people || []).map((p) => [p.employee_id, p]));
    const add = (t, c) => { for (const k of HK) t[k] += +c[k] || 0; return t; };
    const zero = () => Object.fromEntries(HK.map((k) => [k, 0]));
    const rows = new Map(); const col = new Map();
    for (const c of cells) {
      const r = rows.get(c.e) || { id: c.e, p: ppl.get(c.e), by: {}, ...zero() };
      r.by[c.d] = c; add(r, c); rows.set(c.e, r);
      col.set(c.d, add(col.get(c.d) || zero(), c));
    }
    const list = [...rows.values()].map((r) => ({ ...r, name: r.p ? `${r.p.emp_code || ""} ${r.p.nickname || ""}`.trim() : "—" }));
    const tot = [...col.values()].reduce((a, t) => add(a, t), zero());
    return { days, list, col, tot, fresh: (d) => lastD && (new Date(lastD) - new Date(d)) / 864e5 < 14 };
  }, [rd, from, to, kind]);
  if (!H) return null;
  const val = (r) => (sort.k === "name" ? r.name : sort.k === "all" ? allO(r) : HK.includes(sort.k) ? r[sort.k] : sort.k.startsWith("d:") ? rt(r.by[sort.k.slice(2)]) : rt(r));
  const rows = [...H.list].sort((a, b) => { const x = val(a), y = val(b); if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1; return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });
  const th = (k, label, extra) => <th key={k} className={k === "name" ? undefined : "num"} style={{ whiteSpace: "nowrap", position: k === "name" ? "sticky" : undefined, left: 0, background: "var(--surface, #fff)", ...extra }}>
    <button type="button" title={k.startsWith("d:") ? fmtDMY(k.slice(2)) : undefined} className={"th-sort" + (sort.k === k ? " on" : "")} onClick={() => setSort((s) => (s.k === k ? { k, dir: -s.dir } : { k, dir: k === "name" ? 1 : -1 }))}>{label}</button></th>;
  const cell = (c, who, d, bold) => { const r = rt(c);
    return <td key={d} className="num" title={c ? `${who} · ${d}\n${K.tip(c)}` : undefined} style={{ background: heatBg(r), color: r != null && r > 20 ? "#fff" : undefined, fontWeight: bold ? 600 : undefined, padding: "3px 6px" }}>{r == null ? "" : `${Math.round(r)}%`}</td>; };
  const tail = (r) => K.cols.map(([k, , f]) => <td key={k} className="num">{f(r)}</td>);
  return (
    <div className="card" style={{ marginTop: 12 }}>
      <h4 style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>{solo ? K.solo : K.team}
        <span className="seg" style={{ margin: 0 }}>{[["o", "% ออเดอร์"], ["a", "% ยอดเงิน"]].map(([k, l]) => <button key={k} type="button" className={"seg-btn" + (by === k ? " on" : "")} onClick={() => setBy(k)}>{l}</button>)}</span> <span className="muted small">{K.hint} · ชี้ช่องเพื่อดูทั้งจำนวนและยอดเงิน · วันที่มี * = ภายใน 14 วันล่าสุด ตัวเลขยังไม่นิ่ง{!solo && onPick ? " · กดแถวเพื่อดูรายคน" : ""}</span></h4>
      <div className="preview-scroll">
        <table className="tbl sort-tbl" style={{ fontSize: 12, minWidth: 260 + H.days.length * 52 }}>
          <thead><tr>{th("name", "พนักงาน")}{H.days.map((d) => th("d:" + d, `${dl(d)}${H.fresh(d) ? "*" : ""}`))}{th("rate", "รวมช่วง")}{K.cols.map(([k, l]) => th(k, l))}</tr></thead>
          <tbody>
            {rows.map((r) => <tr key={r.id} className={onPick ? "row-click" : undefined} onClick={onPick ? () => onPick(r.id) : undefined}>
              <td style={{ whiteSpace: "nowrap", position: "sticky", left: 0, background: "var(--surface, #fff)" }}>{r.name}</td>
              {H.days.map((d) => cell(r.by[d], r.name, fmtDMY(d)))}
              {cell(r, r.name, "ทั้งช่วง", true)}{tail(r)}
            </tr>)}
            {!solo && <tr style={{ fontWeight: 600 }}><td style={{ position: "sticky", left: 0, background: "var(--surface, #fff)" }}>ทีมรวม</td>
              {H.days.map((d) => cell(H.col.get(d), "ทีมรวม", fmtDMY(d), true))}{cell(H.tot, "ทีมรวม", "ทั้งช่วง", true)}{tail(H.tot)}</tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ReturnsDaily({ rd, from, to, staff }) {
  const R = useMemo(() => returnsDailyStats(rd, from, to), [rd, from, to]);
  const [showTbl, setShowTbl] = useState(!staff); // หน้าพนักงาน: แสดงตารางสีของตัวเอง ตารางตัวเลขซ่อนไว้ใต้ปุ่ม
  // พนักงาน: ตารางสีแถวเดียว (ของตัวเอง) จากข้อมูลรายวันที่ได้อยู่แล้ว
  const mine = useMemo(() => (staff && rd ? { last_date: rd.last_date, people: [{ employee_id: "me", nickname: "คุณ" }],
    matrix: (rd.days || []).map((x) => ({ e: "me", d: x.d, so: +x.sold || 0, sa: +x.sold_amt || 0, ro: +x.ret || 0, ra: +x.ret_amt || 0, po: +x.pend || 0, pa: +x.pend_amt || 0, co: +x.canc || 0, ca: +x.canc_amt || 0 })) } : null), [rd, staff]);
  const [by, setBy] = useState("o");
  const bars = useMemo(() => (staff && R ? R.rows.map((x) => ({ d: x.d, label: x.label, fresh: x.fresh,
    ok: by === "o" ? x.sold - x.ret : (x.sa || 0) - (x.ra || 0), rt: by === "o" ? x.ret : x.ra || 0, cum: by === "o" ? x.mtd : x.mtdAmt })) : []), [R, by, staff]);
  if (!rd) return null;
  if (!R) return <div className="card" style={{ marginTop: 12 }}><h4>ตีกลับรายวันจาก BC</h4><p className="muted">ยังไม่มีข้อมูลตีกลับรายวันในช่วงนี้ ผู้ดูแลนำเข้าไฟล์ Sales Lines จาก BC ได้ที่หน้านำเข้าข้อมูล</p></div>;
  const tc = rd.team_cmp;
  const ins = [];
  if (R.reg && Math.abs(R.reg.b) * 7 > 0.5) ins.push(R.reg.b > 0 ? `อัตราตีกลับรายวันมีแนวโน้มขึ้นราว ${(R.reg.b * 7).toFixed(1)} จุดต่อ 7 วัน ควรตรวจการยืนยันที่อยู่และรายละเอียดสินค้าก่อนปิดการขาย` : `อัตราตีกลับรายวันมีแนวโน้มลดลงราว ${Math.abs(R.reg.b * 7).toFixed(1)} จุดต่อ 7 วัน`);
  const hi = [...R.dow].filter((x) => x.sold >= 10).sort((a, b) => b.rate - a.rate);
  if (hi.length >= 3 && hi[0].rate > (R.rate || 0) * 100 * 1.3) ins.push(`ออเดอร์ที่สั่งวัน${hi[0].f}ตีกลับสูงสุด (${hi[0].rate}%) เทียบเฉลี่ย ${pct(R.rate)} ควรดูว่าวันนั้นขายสินค้าหรือโปรอะไรเป็นพิเศษ`);
  if (R.amtRate != null && R.rate != null && R.amtRate > R.rate * 1.2) ins.push(`ยอดเงินที่ตีกลับ (${pct(R.amtRate)}) สูงกว่าสัดส่วนออเดอร์ (${pct(R.rate)}) แปลว่าออเดอร์ราคาสูงตีกลับบ่อยกว่า`);
  if (R.freshN) ins.push(`ออเดอร์ ${R.freshN} วันล่าสุด (นับจากข้อมูลวันที่ ${R.lastD ? fmtDMY(R.lastD) : "—"}) ยังตีกลับไม่ครบ ตัวเลขช่วงนี้อาจต่ำกว่าจริง อัตราของช่วงที่ปิดแล้วคือ ${pct(R.settledRate)} ของออเดอร์ และ ${pct(R.settledAmtRate)} ของยอดเงิน`);
  if (R.pe) ins.push(`ยังมีออเดอร์สถานะอยู่ระหว่างขนส่ง ${thb(R.pe)} ออเดอร์ ${money(R.pa)} ที่ยังไม่อยู่ในตัวหาร เมื่อของถึงลูกค้าหรือตีกลับแล้ว นำเข้าช่วงวันเดิมซ้ำ ตัวเลขจะอัปเดตเอง`);
  if (staff && tc?.n && tc.rate != null && R.rate != null) ins.push(R.rate <= tc.rate ? `อัตราตีกลับของคุณ ${pct(R.rate)} ต่ำกว่าหรือเท่ากับค่ากลางทีม (${pct(tc.rate)})` : `อัตราตีกลับของคุณ ${pct(R.rate)} สูงกว่าค่ากลางทีม (${pct(tc.rate)}) ลองยืนยันชื่อ ที่อยู่ และเวลารับของกับลูกค้าทุกครั้ง`);
  const last = R.rows[R.rows.length - 1];
  return (
    <div style={{ marginTop: 12 }}>
      <h4 style={{ margin: "4px 0 8px" }}>ตีกลับรายวันจาก BC <span className="muted small">นับตามวันที่สั่งซื้อ · ข้อมูลถึง {R.lastD ? fmtDMY(R.lastD) : "—"}</span></h4>
      <Tiles items={[
        { k: "ขาย (ส่งสำเร็จ + ตีกลับ)", v: `${thb(R.sold)} ออเดอร์`, s: money(R.sa) },
        { k: "ตีกลับ", v: `${thb(R.ret)} ออเดอร์ · ${money(R.ra)}`, s: `${pct(R.rate)} ของออเดอร์ · ${pct(R.amtRate)} ของยอดเงิน`, c: C.red },
        { k: "สุทธิ (ส่งสำเร็จ)", v: `${thb(R.net)} ออเดอร์ · ${money(R.netAmt)}`, s: `สำเร็จ ${pct(R.rate == null ? null : 1 - R.rate)} ของออเดอร์ · ${pct(R.amtRate == null ? null : 1 - R.amtRate)} ของยอดเงิน`, c: C.green },
        { k: "อยู่ระหว่างขนส่ง", v: `${thb(R.pe)} ออเดอร์ · ${money(R.pa)}`, s: "แยกแสดง ไม่อยู่ในตัวหาร" },
        { k: "ยกเลิก", v: `${thb(R.cn)} ออเดอร์ · ${money(R.ca)}`, s: "ไม่อยู่ในตัวหารตีกลับ · ดูส่วนยกเลิกด้านล่าง" },
        { k: "ตีกลับสะสมเดือนนี้", v: `${last?.mtd ?? "—"}% ออเดอร์ · ${last?.mtdAmt ?? "—"}% บาท`, s: `30 วันล่าสุด ${last?.r30 ?? "—"}% ของออเดอร์` },
        { k: "ความผันผวนอัตรารายวัน", v: R.sd ? `±${R.sd.toFixed(1)} จุด` : "—", s: R.worst ? `วันสูงสุด ${R.worst.label} (${R.worst.rate}%)` : "" },
        ...(staff && tc?.n ? [{ k: "ค่ากลางทีม", v: `${pct(tc.rate)} ออเดอร์ · ${pct(tc.rate_amt)} บาท`, s: tc.better_than != null ? `คุณตีกลับน้อยกว่าหรือเท่ากับ ${Math.round(tc.better_than * 100)}% ของทีม` : `${tc.n} คน` }] : []),
      ]} />
      {ins.length > 0 && <div className="card" style={{ marginBottom: 12 }}><h4 style={{ color: C.blue }}><Lightbulb size={16} /> สิ่งที่เห็นจากตีกลับรายวัน</h4><ul className="sa-list">{ins.map((t, i) => <li key={i}>{t}</li>)}</ul></div>}
      <div className="grid-2">
        {staff ? <Card wide title={<span style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>ขายสำเร็จ / ตีกลับ รายวัน
          <span className="seg" style={{ margin: 0 }}><button type="button" className={`seg-btn${by === "o" ? " on" : ""}`} onClick={() => setBy("o")}>ออเดอร์</button><button type="button" className={`seg-btn${by === "a" ? " on" : ""}`} onClick={() => setBy("a")}>บาท</button></span></span>}
          note="แท่งเขียว = ขายสำเร็จ · แท่งส้ม = ตีกลับ · เส้นแดง = % ตีกลับสะสมตั้งแต่ต้นเดือน · แท่งจาง = วันที่ยังไม่นิ่ง (ภายใน 14 วันจากข้อมูลล่าสุด) อาจถูกตีกลับเพิ่ม">
          <ResponsiveContainer width="100%" height={300}><ComposedChart data={bars} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>{GRID}
            <XAxis dataKey="label" tick={{ fontSize: 11 }} minTickGap={12} /><YAxis yAxisId="o" tick={{ fontSize: 11 }} width={by === "a" ? 64 : 40} tickFormatter={(v) => thb(v)} /><YAxis yAxisId="r" orientation="right" tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11 }} width={40} />
            <Tooltip formatter={(v, n) => (n.includes("%") ? `${v}%` : by === "a" ? money(v) : `${thb(v)} ออเดอร์`)} labelFormatter={tipDate} /><Legend wrapperStyle={{ fontSize: 12 }} />
            <Bar yAxisId="o" dataKey="ok" name="ขายสำเร็จ" stackId="s" fill={C.green}>{bars.map((x) => <Cell key={x.d} fillOpacity={x.fresh ? 0.35 : 1} />)}</Bar>
            <Bar yAxisId="o" dataKey="rt" name="ตีกลับ" stackId="s" fill={C.amber}>{bars.map((x) => <Cell key={x.d} fillOpacity={x.fresh ? 0.35 : 1} />)}</Bar>
            <Line yAxisId="r" dataKey="cum" name="% ตีกลับสะสมเดือน" stroke={C.red} strokeWidth={2} dot={false} connectNulls />
          </ComposedChart></ResponsiveContainer>
        </Card> : <Card wide title="อัตราตีกลับรายวัน และสะสม" note="แท่ง = ออเดอร์ที่ขาย / ตีกลับ · เส้นแดง = % ตีกลับของวันนั้น (ออเดอร์) · เส้นม่วง = % ตีกลับของวันนั้น (บาท) · เส้นเขียว = % สะสมในเดือน · เส้นประ = % สะสม 30 วันย้อนหลัง">
          <ResponsiveContainer width="100%" height={300}><ComposedChart data={R.rows} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>{GRID}
            <XAxis dataKey="label" tick={{ fontSize: 11 }} minTickGap={12} /><YAxis yAxisId="o" tick={{ fontSize: 11 }} width={40} /><YAxis yAxisId="r" orientation="right" tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11 }} width={40} />
            <Tooltip labelFormatter={tipDate} formatter={(v, n) => (n.includes("%") ? `${v}%` : thb(v))} /><Legend wrapperStyle={{ fontSize: 12 }} />
            <Bar yAxisId="o" dataKey="sold" name="ขาย" fill="#E4EAF2" /><Bar yAxisId="o" dataKey="ret" name="ตีกลับ" fill={C.amber} />
            <Line yAxisId="r" dataKey="rate" name="% ตีกลับรายวัน (ออเดอร์)" stroke={C.red} dot={false} connectNulls />
            <Line yAxisId="r" dataKey="rateAmt" name="% ตีกลับรายวัน (บาท)" stroke={C.purple} dot={false} connectNulls />
            <Line yAxisId="r" dataKey="mtd" name="% สะสมเดือน" stroke={C.green} strokeWidth={2} dot={false} />
            <Line yAxisId="r" dataKey="r30" name="% สะสม 30 วัน" stroke={C.gray} strokeDasharray="5 4" dot={false} />
          </ComposedChart></ResponsiveContainer>
        </Card>}
        <Card title="ตีกลับตามวันที่สั่งซื้อในสัปดาห์" note="% ตีกลับของออเดอร์ที่สั่งในแต่ละวัน · ตัวเลขในวงเล็บ = จำนวนวัน">
          <ResponsiveContainer width="100%" height={240}><BarChart data={R.dow.map((x) => ({ ...x, l2: `${x.l} (${x.n})` }))}>{GRID}
            <XAxis dataKey="l2" tick={{ fontSize: 11 }} /><YAxis tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11 }} width={40} /><Tooltip formatter={(v) => `${v}%`} />
            {R.rate != null && <ReferenceLine y={+(R.rate * 100).toFixed(2)} stroke="#9AA3AE" strokeDasharray="4 4" />}
            <Legend wrapperStyle={{ fontSize: 12 }} /><Bar dataKey="rate" name="% ตีกลับ (ออเดอร์)" fill={C.amber} radius={[3, 3, 0, 0]} /><Bar dataKey="rateAmt" name="% ตีกลับ (บาท)" fill={C.purple} radius={[3, 3, 0, 0]} />
          </BarChart></ResponsiveContainer>
        </Card>
        <Card title="ยอดเงินขายสุทธิ หลังหักตีกลับ" note="แท่งเขียว = ยอดที่ไม่ถูกตีกลับ · แท่งส้ม = ยอดที่ตีกลับ (ราคารวม VAT ตามไฟล์ BC)">
          <ResponsiveContainer width="100%" height={240}><BarChart data={R.rows.map((x) => ({ label: x.label, net: Math.round(x.sa - x.ra), ra: Math.round(x.ra) }))}>{GRID}
            <XAxis dataKey="label" tick={{ fontSize: 11 }} minTickGap={12} /><YAxis tickFormatter={kfmt} tick={{ fontSize: 11 }} width={44} /><Tooltip labelFormatter={tipDate} formatter={(v) => money(v)} />
            <Bar dataKey="net" name="สุทธิ" stackId="a" fill={C.green} /><Bar dataKey="ra" name="ตีกลับ" stackId="a" fill={C.amber} />
          </BarChart></ResponsiveContainer>
        </Card>
      </div>
      {staff && <ReturnsHeatmap rd={mine} from={from} to={to} solo />}
      {staff && <p style={{ margin: "8px 0 0" }}><button type="button" className="seg-btn" onClick={() => setShowTbl((v) => !v)}>{showTbl ? "ซ่อนตาราง" : "ดูตาราง"}</button></p>}
      {showTbl && <div className="card" style={{ marginTop: 12 }}><h4>ตีกลับรายวัน แยกตามวันที่สั่งซื้อ <span className="muted small">กดหัวคอลัมน์เพื่อเรียง · วันที่มีเครื่องหมาย * ยังไม่นิ่ง (ภายใน 14 วันจากข้อมูลล่าสุด)</span></h4>
        <SortTable rows={[...R.rows].reverse()} rowKey={(x) => x.d} rowStyle={(x) => (x.fresh ? { color: "var(--muted, #8A94A3)" } : undefined)} initialSort={{ key: "d", dir: -1 }} minWidth={1100} columns={[
          { key: "d", label: "วันที่สั่งซื้อ", render: (x) => `${x.label}${x.fresh ? " *" : ""}` },
          { key: "sold", label: "ขาย (ออเดอร์)", num: true, render: (x) => thb(x.sold) },
          { key: "sa", label: "ขาย (บาท)", num: true, render: (x) => money(x.sa) },
          { key: "ret", label: "ตีกลับ (ออเดอร์)", num: true, render: (x) => thb(x.ret) },
          { key: "ra", label: "ตีกลับ (บาท)", num: true, render: (x) => money(x.ra) },
          { key: "rate", label: "% ออเดอร์", num: true, render: (x) => (x.rate == null ? "—" : `${x.rate}%`) },
          { key: "rateAmt", label: "% บาท", num: true, render: (x) => (x.rateAmt == null ? "—" : `${x.rateAmt}%`) },
          { key: "net", label: "สุทธิ (ออเดอร์)", num: true, render: (x) => thb(x.net) },
          { key: "netAmt", label: "สุทธิ (บาท)", num: true, render: (x) => money(x.netAmt) },
          { key: "mtd", label: "สะสมเดือน % ออเดอร์", num: true, render: (x) => (x.mtd == null ? "—" : `${x.mtd}%`) },
          { key: "mtdAmt", label: "สะสมเดือน % บาท", num: true, render: (x) => (x.mtdAmt == null ? "—" : `${x.mtdAmt}%`) },
          { key: "pe", label: "อยู่ระหว่างขนส่ง", num: true, render: (x) => (x.pe ? `${thb(x.pe)} · ${money(x.pa)}` : "—"), value: (x) => x.pe },
          { key: "cn", label: "ยกเลิก", num: true, render: (x) => (x.cn ? `${thb(x.cn)} · ${money(x.ca)}` : "—"), value: (x) => x.cn },
        ]} />
      </div>}
    </div>
  );
}

// ---- สถานะออเดอร์ 4 สถานะ + ยกเลิก (จาก bc_return_daily · ไม่เกี่ยวกับ EXP) ----
// จัดส่งสำเร็จ = ขาย − ตีกลับ (ยอดขายใน BC รวมตีกลับไว้แล้ว) · ตัวหารสัดส่วน = ออเดอร์ทั้งหมดของวันนั้น รวมอยู่ระหว่างขนส่งและยกเลิก
const ST = [["dl", "จัดส่งสำเร็จ", C.green], ["tr", "อยู่ระหว่างขนส่ง", C.blue], ["rt", "ตีกลับ", C.amber], ["cn", "ยกเลิก", C.gray]];
export function statusOf(x) { // x: { sold, ret, sa, ra, pe, pa, cn, ca }
  const o = { dl: x.sold - x.ret, tr: x.pe, rt: x.ret, cn: x.cn }, a = { dl: x.sa - x.ra, tr: x.pa, rt: x.ra, cn: x.ca };
  const to = o.dl + o.tr + o.rt + o.cn, ta = a.dl + a.tr + a.rt + a.cn;
  return { o, a, to, ta, po: Object.fromEntries(ST.map(([k]) => [k, ratio(o[k], to)])), pa: Object.fromEntries(ST.map(([k]) => [k, ratio(a[k], ta)])) };
}
const segs = (opts, v, set) => <span className="seg" style={{ margin: 0 }}>{opts.map(([k, l]) => <button key={k} type="button" className={"seg-btn" + (v === k ? " on" : "")} onClick={() => set(k)}>{l}</button>)}</span>;
const ttl = (t, ctl) => <span style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>{t}{ctl}</span>;
function ShareBar({ s, by }) {
  const p = by === "a" ? s.pa : s.po;
  return <span style={{ display: "flex", height: 10, minWidth: 120, borderRadius: 5, overflow: "hidden", background: "#EEF0F3" }}>
    {ST.map(([k, l, c]) => (p[k] ? <span key={k} title={`${l} ${(p[k] * 100).toFixed(1)}%`} style={{ width: `${p[k] * 100}%`, background: c }} /> : null))}</span>;
}
export function OrderStatus({ rd, from, to, staff, isTeam, onPick }) {
  const R = useMemo(() => (rd ? returnsDailyStats(rd, from, to) : null), [rd, from, to]);
  const [m, setM] = useState("o"); // o ออเดอร์ · a บาท · po % ออเดอร์ · pa % บาท
  const [pb, setPb] = useState("o");
  const [cb, setCb] = useState("o");
  const mine = useMemo(() => (staff && rd ? { last_date: rd.last_date, people: [{ employee_id: "me", nickname: "คุณ" }],
    matrix: (rd.days || []).map((x) => ({ e: "me", d: x.d, so: +x.sold || 0, sa: +x.sold_amt || 0, ro: +x.ret || 0, ra: +x.ret_amt || 0, po: +x.pend || 0, pa: +x.pend_amt || 0, co: +x.canc || 0, ca: +x.canc_amt || 0 })) } : null), [rd, staff]);
  const D = useMemo(() => {
    if (!R) return null;
    const days = R.rows.map((x) => ({ x, s: statusOf(x) }));
    const T = statusOf(R);
    const ppl = (rd.people || []).map((p) => { const s = statusOf({ sold: +p.sold || 0, ret: +p.ret || 0, sa: +p.sold_amt || 0, ra: +p.ret_amt || 0, pe: +p.pend || 0, pa: +p.pend_amt || 0, cn: +p.canc || 0, ca: +p.canc_amt || 0 });
      return { id: p.employee_id, name: `${p.emp_code || ""} ${p.nickname || ""}`.trim() || "—", team: p.team, s }; }).filter((p) => p.s.to > 0);
    const cd = days.filter((d) => d.s.to >= 3).sort((a, b) => b.s.po.cn - a.s.po.cn)[0];
    return { days, T, ppl, cd, n: days.length };
  }, [R, rd]);
  if (!R || !D || !D.T.to) return null;
  const { T } = D;
  const pctMode = m === "po" || m === "pa", amt = m === "a" || m === "pa";
  const bars = D.days.map(({ x, s }) => ({ d: x.d, label: x.label, fresh: x.fresh, ...Object.fromEntries(ST.map(([k]) => [k, pctMode ? +(((amt ? s.pa : s.po)[k] || 0) * 100).toFixed(1) : (amt ? s.a : s.o)[k]])) }));
  const fmt = (v) => (pctMode ? `${v}%` : amt ? money(v) : `${thb(v)} ออเดอร์`);
  const tot = { id: "_t", name: "ทีมรวม", s: T };
  const col = (k, l) => [
    { key: k, label: `${l}${pb === "a" ? " (บาท)" : ""}`, num: true, value: (p) => (pb === "a" ? p.s.a : p.s.o)[k], render: (p) => (pb === "a" ? money(p.s.a[k]) : thb(p.s.o[k])) },
    { key: k + "%", label: "%", num: true, value: (p) => (pb === "a" ? p.s.pa : p.s.po)[k], render: (p) => pct((pb === "a" ? p.s.pa : p.s.po)[k]) },
  ];
  const cbars = D.days.map(({ x, s }) => ({ label: x.label, fresh: x.fresh, n: cb === "a" ? s.a.cn : s.o.cn, r: (cb === "a" ? s.pa : s.po).cn == null ? null : +(((cb === "a" ? s.pa : s.po).cn) * 100).toFixed(2) }));
  return (
    <div style={{ marginTop: 16 }}>
      <h4 style={{ margin: "4px 0 8px" }}>สถานะออเดอร์จาก BC <span className="muted small">นับตามวันที่สั่งซื้อ · สัดส่วนเทียบออเดอร์ทั้งหมดรวมยกเลิก · ข้อมูลถึง {R.lastD ? fmtDMY(R.lastD) : "—"}</span></h4>
      <Tiles items={[
        { k: "ออเดอร์ทั้งหมด", v: `${thb(T.to)} ออเดอร์`, s: money(T.ta) },
        ...ST.map(([k, l, c]) => ({ k: l, v: `${thb(T.o[k])} ออเดอร์ · ${money(T.a[k])}`, s: `${pct(T.po[k])} ของออเดอร์ · ${pct(T.pa[k])} ของยอดเงิน`, c })),
      ]} />
      <div className="grid-2">
        <Card wide title={ttl("สถานะออเดอร์รายวัน", segs([["o", "ออเดอร์"], ["a", "บาท"], ["po", "% ออเดอร์"], ["pa", "% บาท"]], m, setM))}
          note="เขียว = จัดส่งสำเร็จ · ฟ้า = อยู่ระหว่างขนส่ง · ส้ม = ตีกลับ · เทา = ยกเลิก · แท่งจาง = ภายใน 14 วันล่าสุด ยังมีของอยู่ระหว่างขนส่ง ตัวเลขยังเปลี่ยนได้">
          <ResponsiveContainer width="100%" height={300}><BarChart data={bars} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>{GRID}
            <XAxis dataKey="label" tick={{ fontSize: 11 }} minTickGap={12} /><YAxis tick={{ fontSize: 11 }} width={amt && !pctMode ? 56 : 44} domain={pctMode ? [0, 100] : undefined} tickFormatter={(v) => (pctMode ? `${v}%` : amt ? kfmt(v) : thb(v))} />
            <Tooltip formatter={(v) => fmt(v)} labelFormatter={tipDate} /><Legend wrapperStyle={{ fontSize: 12 }} />
            {ST.map(([k, l, c]) => <Bar key={k} dataKey={k} name={l} stackId="s" fill={c}>{bars.map((x) => <Cell key={x.d} fillOpacity={x.fresh ? 0.45 : 1} />)}</Bar>)}
          </BarChart></ResponsiveContainer>
        </Card>
      </div>
      {!staff && isTeam && D.ppl.length > 0 && <div className="card" style={{ marginTop: 12 }}>
        <h4 style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>สถานะออเดอร์รายคน {segs([["o", "ออเดอร์"], ["a", "บาท"]], pb, setPb)} <span className="muted small">กดหัวคอลัมน์เพื่อเรียง · % = สัดส่วนของออเดอร์ทั้งหมดของคนนั้น{onPick ? " · กดแถวเพื่อดูรายวันของคนนั้น" : ""}</span></h4>
        <SortTable rows={D.ppl} foot={tot} rowKey={(p) => p.id} onRowClick={onPick ? (p) => onPick(p.id) : undefined} initialSort={{ key: "cn%", dir: -1 }} minWidth={1180} columns={[
          { key: "name", label: "พนักงาน", render: (p) => (p.id === "_t" ? <b>{p.name}</b> : <span><b>{p.name}</b> <span className="muted small">{p.team}</span></span>) },
          { key: "all", label: pb === "a" ? "ทั้งหมด (บาท)" : "ทั้งหมด", num: true, value: (p) => (pb === "a" ? p.s.ta : p.s.to), render: (p) => (pb === "a" ? money(p.s.ta) : thb(p.s.to)) },
          ...col("dl", "จัดส่งสำเร็จ"), ...col("tr", "อยู่ระหว่างขนส่ง"), ...col("rt", "ตีกลับ"), ...col("cn", "ยกเลิก"),
          { key: "bar", label: "สัดส่วน", sortable: false, render: (p) => <ShareBar s={p.s} by={pb} /> },
        ]} />
      </div>}
      <h4 style={{ margin: "16px 0 8px" }}>ยกเลิก <span className="muted small">แยกจากตีกลับ · % ยกเลิก = ยกเลิก ÷ ออเดอร์ทั้งหมดของวันนั้น (รวมยกเลิก) · ไม่มีผลกับ EXP</span></h4>
      <Tiles items={[
        { k: "ยกเลิก (ออเดอร์)", v: `${thb(T.o.cn)} ออเดอร์`, s: `${pct(T.po.cn)} ของออเดอร์ทั้งหมด ${thb(T.to)}`, c: C.gray },
        { k: "ยกเลิก (บาท)", v: money(T.a.cn), s: `${pct(T.pa.cn)} ของยอดเงินทั้งหมด ${money(T.ta)}`, c: C.gray },
        { k: "เฉลี่ยต่อวัน", v: `${(T.o.cn / D.n).toFixed(1)} ออเดอร์`, s: `${money(T.a.cn / D.n)} ต่อวัน · ${D.n} วันที่มีออเดอร์` },
        { k: "วันที่ยกเลิกสูงสุด", v: D.cd && D.cd.s.o.cn ? `${D.cd.x.label} · ${pct(D.cd.s.po.cn)}` : "—", s: D.cd && D.cd.s.o.cn ? `${thb(D.cd.s.o.cn)} จาก ${thb(D.cd.s.to)} ออเดอร์ · ${money(D.cd.s.a.cn)}` : "ไม่มีวันที่ยกเลิก (นับวันที่มีอย่างน้อย 3 ออเดอร์)" },
      ]} />
      <div className="grid-2">
        <Card wide title={ttl("ยกเลิกรายวัน", segs([["o", "ออเดอร์"], ["a", "บาท"]], cb, setCb))} note="แท่งเทา = ยกเลิก · เส้นแดง = % ยกเลิกของวันนั้น เทียบออเดอร์ทั้งหมด (รวมยกเลิก)">
          <ResponsiveContainer width="100%" height={260}><ComposedChart data={cbars} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>{GRID}
            <XAxis dataKey="label" tick={{ fontSize: 11 }} minTickGap={12} /><YAxis yAxisId="n" tick={{ fontSize: 11 }} width={cb === "a" ? 56 : 40} tickFormatter={(v) => (cb === "a" ? kfmt(v) : thb(v))} /><YAxis yAxisId="r" orientation="right" tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11 }} width={40} />
            <Tooltip labelFormatter={tipDate} formatter={(v, n) => (n.includes("%") ? `${v}%` : cb === "a" ? money(v) : `${thb(v)} ออเดอร์`)} /><Legend wrapperStyle={{ fontSize: 12 }} />
            <Bar yAxisId="n" dataKey="n" name={cb === "a" ? "ยกเลิก (บาท)" : "ยกเลิก (ออเดอร์)"} fill={C.gray}>{cbars.map((x, i) => <Cell key={i} fillOpacity={x.fresh ? 0.45 : 0.85} />)}</Bar>
            <Line yAxisId="r" dataKey="r" name={cb === "a" ? "% ยกเลิก (บาท)" : "% ยกเลิก (ออเดอร์)"} stroke={C.red} strokeWidth={2} dot={false} connectNulls />
          </ComposedChart></ResponsiveContainer>
        </Card>
      </div>
      {staff ? <ReturnsHeatmap rd={mine} from={from} to={to} solo kind="canc" /> : isTeam && <ReturnsHeatmap rd={rd} from={from} to={to} onPick={onPick} kind="canc" />}
    </div>
  );
}
