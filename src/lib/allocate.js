// แบ่งจำนวนลีดให้พนักงาน (ยกจากต้นแบบ L1)
// people: [{id, hold (ลีดค้างในมือ), score (0–100), cap (โทรได้/วัน), share (สัดส่วนวันทำงาน 1 = เต็มวัน · ลาครึ่งวัน = เช่น 0.5)}] · locks: {id: จำนวนที่ซุปกำหนดเอง}
// mode: equal = เท่ากัน · cap = ตามกำลังโทร · mix = 70% เท่ากัน + 30% ตามคะแนนผลงาน
// ส่วนแบ่งคิดจาก (ลีดที่เหลือ + ลีดค้างของทุกคน) แล้วหักลีดค้างของแต่ละคน (deductHold) · ใส่ขั้นต่ำ/เพดาน แล้วเกลี่ยส่วนต่างตามน้ำหนักจนลงตัว
// คืน {rows: [{id, base, perf, total, locked, why}], sum, left} · left > 0 = แบ่งไม่หมดเพราะทุกคนชนเพดาน · left < 0 = ล็อกไว้เกินจำนวนลีด
export function allocate({ total, people, mode = "mix", min = 0, max = Infinity, locks = {}, deductHold = true, perfShare = 0.3 }) {
  const lockedSum = people.reduce((s, p) => s + (p.id in locks ? locks[p.id] : 0), 0);
  const free = people.filter((p) => !(p.id in locks));
  const left = total - lockedSum;
  const hold = (p) => (deductHold ? p.hold || 0 : 0);
  const want = new Map();
  if (free.length && left > 0) {
    const pool = left + free.reduce((s, p) => s + hold(p), 0);
    const sh = (p) => (p.share == null ? 1 : Math.max(0, +p.share));
    const sumShare = free.reduce((s, p) => s + sh(p), 0) || 1;
    const sumScore = free.reduce((s, p) => s + ((p.score || 0) + 10) * sh(p), 0) || 1, sumCap = free.reduce((s, p) => s + Math.max(p.cap || 0, 1) * sh(p), 0) || 1;
    for (const p of free) {
      const c = mode === "equal" ? { base: pool * sh(p) / sumShare, perf: 0 } : mode === "cap" ? { base: pool * Math.max(p.cap || 0, 1) * sh(p) / sumCap, perf: 0 }
        : { base: pool * (1 - perfShare) * sh(p) / sumShare, perf: pool * perfShare * ((p.score || 0) + 10) * sh(p) / sumScore };
      want.set(p.id, { ...c, share: sh(p), w: c.base + c.perf, v: c.base + c.perf - hold(p), raw: c.base + c.perf - hold(p) });
    }
    // ขั้นต่ำทำไม่ได้ (ลีดน้อยกว่าขั้นต่ำ × คน) → ลดขั้นต่ำลงให้แบ่งได้ครบ
    const lo = Math.min(min, Math.floor(left / free.length)), hi = Math.max(max, Math.ceil(left / free.length) > max ? max : lo);
    const xs = [...want.values()];
    // ขั้นต่ำ/เพดานของคนลาครึ่งวันลดตามสัดส่วน (เช่น 50% ของขั้นต่ำ)
    xs.forEach((x) => { x.lo = Math.floor(lo * Math.min(1, x.share)); x.hi = hi === Infinity ? Infinity : Math.ceil(hi * Math.min(1, x.share)); });
    for (let k = 0; k < 12; k++) {
      xs.forEach((x) => { x.v = Math.max(x.lo, Math.min(x.hi, x.v)); });
      const gap = left - xs.reduce((s, x) => s + x.v, 0); if (Math.abs(gap) < 0.5) break;
      const open = xs.filter((x) => (gap > 0 ? x.v < x.hi : x.v > x.lo)), sw = open.reduce((s, x) => s + x.w, 0); if (!sw) break;
      open.forEach((x) => { x.v += gap * x.w / sw; });
    }
    xs.forEach((x) => { x.v = Math.max(0, Math.round(x.v)); });
    // ปัดเศษ: เติม/หักส่วนต่างทีละ 1 ให้คนที่ยังไม่ชนขอบ เริ่มจากคนที่ได้มากสุด
    let rem = left - xs.reduce((s, x) => s + x.v, 0);
    const order = [...xs].sort((a, b) => b.v - a.v);
    for (let guard = 0; rem !== 0 && guard < 10000; guard++) {
      const t = order.find((x) => (rem > 0 ? x.v < x.hi : x.v > x.lo)); if (!t) break;
      t.v += rem > 0 ? 1 : -1; rem += rem > 0 ? -1 : 1;
      order.push(order.splice(order.indexOf(t), 1)[0]);
    }
  }
  const f0 = (n) => Math.round(n).toLocaleString("en-US");
  const rows = people.map((p) => {
    if (p.id in locks) return { id: p.id, base: null, perf: null, total: locks[p.id], locked: true, why: "ซุปกำหนดเอง" };
    const x = want.get(p.id);
    if (!x) return { id: p.id, base: 0, perf: 0, total: 0, locked: false, why: "ไม่มีลีดเหลือให้แบ่ง" };
    const lead = mode === "equal" ? `ส่วนแบ่งเท่ากัน ${f0(x.base)}` : mode === "cap" ? `ตามกำลังโทร ${p.cap || 0}/วัน → ${f0(x.base)}` : `พื้นฐาน ${f0(x.base)} + ผลงาน ${f0(x.perf)}`;
    const adj = x.v - Math.round(x.raw);
    const tail = x.v === x.hi && x.raw > x.hi ? " · ตัดที่เพดาน" : x.v === x.lo && x.raw < x.lo ? " · ปัดขึ้นเป็นขั้นต่ำ" : adj ? ` · ${adj > 0 ? "+" : ""}${adj} จากส่วนที่เกลี่ยให้ผลรวมครบ${x.v === x.hi ? " (ถึงเพดาน)" : ""}` : "";
    const part = x.share < 1 ? ` · ลาครึ่งวัน ได้ ${Math.round(x.share * 100)}%` : "";
    return { id: p.id, base: Math.round(x.base), perf: Math.round(x.perf), total: x.v, locked: false, why: lead + part + (hold(p) ? ` − ค้าง ${hold(p)}` : "") + tail };
  });
  const sum = rows.reduce((s, r) => s + r.total, 0);
  return { rows, sum, left: total - sum };
}
