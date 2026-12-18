// ตัวคำนวณโปรโมชั่น (ใช้ทั้งหน้าบันทึกออเดอร์และหน้าจัดการโปร)
// โปร: { id, name, code, kind: set|percent|baht|bxgy|gift|tier|promo, items:[{sku,name,qty}], price, cond:{min_qty,min_amount,categories[]},
//        benefit:{pct,max_baht,amount,per,buy,get,get_pct,gifts:[{sku,name,qty}],per,tiers:[{qty,total}]}, stackable, priority, max_per_order }
// บรรทัดสินค้า: { sku, name, qty, price, category?, gift?, promo_id? }

export const KINDS = {
  set: { label: "เซ็ตราคาพิเศษ", hint: "ซื้อสินค้าครบชุดในราคาเซ็ต" },
  percent: { label: "ลดเป็น %", hint: "ลด % จากยอดสินค้าที่ร่วมโปร" },
  baht: { label: "ลดเป็นบาท", hint: "ลดเป็นจำนวนเงิน ต่อออเดอร์หรือต่อชุด" },
  bxgy: { label: "ซื้อ X แถม Y", hint: "ซื้อครบจำนวน ชิ้นที่ถูกที่สุดฟรีหรือลด %" },
  gift: { label: "ของแถม", hint: "ซื้อครบเงื่อนไขได้ของแถม" },
  tier: { label: "ราคาขั้นบันได", hint: "ซื้อ N ชิ้นในราคารวมที่กำหนด" },
  promo: { label: "โปรทั่วไป", hint: "ป้ายโปร ไม่คำนวณส่วนลดเอง" },
};

const r2 = (n) => Math.round((+n || 0) * 100) / 100;
const like = (v, list) => (list || []).some((p) => { const a = String(v || "").toLowerCase(), b = String(p || "").trim().toLowerCase(); return b && (b.endsWith("*") ? a.startsWith(b.slice(0, -1)) : a === b); });

// สินค้าที่ร่วมโปร: ถ้าโปรระบุสินค้า (items) ใช้เฉพาะสินค้านั้น · ถ้าระบุหมวด (cond.categories) ใช้เฉพาะหมวดนั้น · ไม่ระบุ = ทุกชิ้น
export function qualifies(promo, line) {
  if (line.gift) return false;
  const skus = (promo.items || []).map((i) => i.sku).filter(Boolean);
  const cats = promo.cond?.categories || [];
  if (skus.length && !like(line.sku, skus)) return false;
  if (cats.length && !like(line.category, cats)) return false;
  return true;
}

// เงื่อนไขขั้นต่ำ: คืนข้อความที่ยังขาด (ว่าง = ผ่าน)
export function condGap(promo, lines) {
  const q = lines.filter((l) => qualifies(promo, l));
  const qty = q.reduce((s, l) => s + (+l.qty || 0), 0), amt = q.reduce((s, l) => s + (+l.qty || 0) * (+l.price || 0), 0);
  const c = promo.cond || {}, out = [];
  if (promo.kind === "set") {
    const miss = (promo.items || []).filter((it) => sumSku(lines, it.sku) < (+it.qty || 1));
    if (miss.length) out.push("ยังไม่ครบเซ็ต: " + miss.map((m) => `${m.name || m.sku} ×${m.qty || 1}`).join(", "));
  } else if (!q.length) out.push("ยังไม่มีสินค้าที่ร่วมโปร");
  if (+c.min_qty > 0 && qty < +c.min_qty) out.push(`ซื้ออีก ${+c.min_qty - qty} ชิ้น (ขั้นต่ำ ${c.min_qty})`);
  if (+c.min_amount > 0 && amt < +c.min_amount) out.push(`ซื้ออีก ฿${(+c.min_amount - amt).toLocaleString("th-TH")} (ขั้นต่ำ ฿${(+c.min_amount).toLocaleString("th-TH")})`);
  if (promo.kind === "bxgy") { const need = (+promo.benefit?.buy || 0) + (+promo.benefit?.get || 0); if (need && qty < need) out.push(`ซื้อให้ครบ ${need} ชิ้น`); }
  if (promo.kind === "tier") { const min = Math.min(...(promo.benefit?.tiers || []).map((t) => +t.qty || Infinity)); if (Number.isFinite(min) && qty < min) out.push(`ซื้อให้ครบ ${min} ชิ้น`); }
  return out;
}
const sumSku = (lines, sku) => lines.filter((l) => !l.gift && like(l.sku, [sku])).reduce((s, l) => s + (+l.qty || 0), 0);
const unitPrice = (lines, sku) => { const l = lines.find((x) => !x.gift && like(x.sku, [sku]) && x.price !== "" && x.price != null); return l ? +l.price : 0; };
const cap = (promo, n) => (+promo.max_per_order > 0 ? Math.min(n, +promo.max_per_order) : n);
const units = (q) => q.flatMap((l) => Array.from({ length: Math.max(0, Math.floor(+l.qty || 0)) }, () => +l.price || 0));

// ส่วนลดของโปรเดียว: { discount, times, gifts:[] }
export function applyOne(promo, lines) {
  const b = promo.benefit || {};
  if (condGap(promo, lines).length) return { discount: 0, times: 0, gifts: [] };
  const q = lines.filter((l) => qualifies(promo, l));
  const qty = q.reduce((s, l) => s + (+l.qty || 0), 0), amt = q.reduce((s, l) => s + (+l.qty || 0) * (+l.price || 0), 0);
  const perSet = (per) => (per === "set" && +promo.cond?.min_qty > 0 ? cap(promo, Math.floor(qty / +promo.cond.min_qty)) : 1);
  switch (promo.kind) {
    case "set": {
      const items = promo.items || [];
      const times = cap(promo, Math.min(...items.map((it) => Math.floor(sumSku(lines, it.sku) / (+it.qty || 1)))));
      if (!(times > 0) || !(+promo.price > 0)) return { discount: 0, times: Math.max(0, times || 0), gifts: [] };
      const list = items.reduce((s, it) => s + (+it.qty || 1) * unitPrice(lines, it.sku), 0);
      return { discount: r2(Math.max(0, (list - +promo.price) * times)), times, gifts: [] };
    }
    case "percent": {
      let d = (amt * (+b.pct || 0)) / 100;
      if (+b.max_baht > 0) d = Math.min(d, +b.max_baht);
      return { discount: r2(d), times: 1, gifts: [] };
    }
    case "baht": {
      const times = perSet(b.per);
      return { discount: r2(Math.min(amt, (+b.amount || 0) * times)), times, gifts: [] };
    }
    case "bxgy": {
      const buy = +b.buy || 0, get = +b.get || 0, pct = b.get_pct === "" || b.get_pct == null ? 100 : +b.get_pct;
      const u = units(q).sort((a, c) => c - a);
      const times = cap(promo, Math.floor(u.length / (buy + get || 1)));
      const free = u.slice(u.length - times * get); // ชิ้นที่ถูกที่สุด
      return { discount: r2((free.reduce((s, x) => s + x, 0) * pct) / 100), times, gifts: [] };
    }
    case "gift": {
      const times = perSet(b.per);
      return { discount: 0, times, gifts: (b.gifts || []).filter((g) => g.sku).map((g) => ({ sku: g.sku, name: g.name || "", qty: (+g.qty || 1) * times, price: 0, gift: true, promo_id: promo.id })) };
    }
    case "tier": {
      const tiers = (b.tiers || []).filter((t) => +t.qty > 0 && t.total !== "" && t.total != null).sort((a, c) => +c.qty - +a.qty);
      let u = units(q).sort((a, c) => c - a), d = 0, times = 0;
      for (const t of tiers) {
        while (u.length >= +t.qty && (!(+promo.max_per_order > 0) || times < +promo.max_per_order)) {
          const take = u.slice(0, +t.qty); u = u.slice(+t.qty);
          d += Math.max(0, take.reduce((s, x) => s + x, 0) - +t.total); times += 1;
        }
      }
      return { discount: r2(d), times, gifts: [] };
    }
    default: return { discount: 0, times: 1, gifts: [] };
  }
}

// คำนวณทั้งออเดอร์จากโปรที่เลือก (เรียงตาม priority) · ส่วนลดรวมไม่เกินยอดสินค้า
export function priceOrder(lines, promos) {
  const base = lines.filter((l) => !l.gift && l.sku);
  const subtotal = r2(base.reduce((s, l) => s + (+l.qty || 0) * (+l.price || 0), 0));
  const sel = [...promos].sort((a, c) => (+a.priority || 100) - (+c.priority || 100));
  const errors = [];
  if (sel.length > 1 && sel.some((p) => !p.stackable)) errors.push(`"${sel.find((p) => !p.stackable).name}" ใช้ร่วมกับโปรอื่นไม่ได้ เลือกได้โปรเดียว`);
  let left = subtotal;
  const out = [], gifts = [];
  for (const p of sel) {
    const gap = condGap(p, base);
    const r = applyOne(p, base);
    const d = r2(Math.min(left, r.discount));
    left = r2(left - d);
    gifts.push(...r.gifts);
    out.push({ promo_id: p.id, name: p.name, code: p.code || "", kind: p.kind, discount: d, times: r.times, gap });
  }
  return { lines: out, gifts, subtotal, discount: r2(subtotal - left), total: left, errors };
}

// ข้อความโน้ตตัวอย่าง (เหมือนที่เซิร์ฟเวอร์สร้าง)
export function notePreview({ pay, me, promos = [], detail = [], items = [], from, total }) {
  const m2 = (n) => (+n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const kind = (id) => promos.find((p) => p.id === id)?.kind;
  return [pay || "ขายได้-…", me,
    detail.filter((d) => kind(d.promo_id) === "set").map((d) => `Set ${d.name}`).join("/") || null,
    items.filter((i) => i.sku && !i.gift).map((i) => `${i.sku}/${i.name}/${i.qty}`).join("/") || null,
    items.filter((i) => i.sku && i.gift).map((i) => `แถม/${i.sku}/${i.name}/${i.qty}`).join("/") || null,
    detail.filter((d) => !(kind(d.promo_id) === "set" && !(d.discount > 0))).map((d) => `โปร ${d.code || d.name}${d.discount > 0 ? ` -฿${m2(d.discount)}` : ""}`).join("/") || null,
    `จาก${from || ""}`, `฿${m2(total)}`].filter(Boolean).join("/");
}

// ข้อความอธิบายโปร (การ์ด/ตาราง)
export function benefitText(p) {
  const b = p.benefit || {}, n = (x) => (+x || 0).toLocaleString("th-TH");
  switch (p.kind) {
    case "set": return `เซ็ต ${(p.items || []).map((i) => `${i.name || i.sku}×${i.qty || 1}`).join(" + ")}${p.price ? ` ราคา ฿${n(p.price)}` : ""}`;
    case "percent": return `ลด ${n(b.pct)}%${+b.max_baht > 0 ? ` (สูงสุด ฿${n(b.max_baht)})` : ""}`;
    case "baht": return `ลด ฿${n(b.amount)}${b.per === "set" ? ` ทุก ${n(p.cond?.min_qty)} ชิ้น` : " ต่อออเดอร์"}`;
    case "bxgy": return `ซื้อ ${n(b.buy)} ${+b.get_pct > 0 && +b.get_pct < 100 ? `ชิ้นที่ ${n(+b.buy + 1)} ลด ${n(b.get_pct)}%` : `แถม ${n(b.get)}`}`;
    case "gift": return `แถม ${(b.gifts || []).map((g) => `${g.name || g.sku}×${g.qty || 1}`).join(", ")}${b.per === "set" ? ` ทุก ${n(p.cond?.min_qty)} ชิ้น` : ""}`;
    case "tier": return (b.tiers || []).map((t) => `${n(t.qty)} ชิ้น ฿${n(t.total)}`).join(" · ");
    default: return p.description || "โปรทั่วไป";
  }
}
export function ruleText(p) {
  const r = p.rules || {}, c = p.cond || {}, out = [];
  if (r.teams?.length) out.push("ทีม " + r.teams.join(", "));
  if (r.lead_kind === "new") out.push("ลีดใหม่"); if (r.lead_kind === "old") out.push("ลีดเก่า");
  if (r.round_min || r.round_max) out.push(`รอบ ${r.round_min || 1}–${r.round_max || "∞"}`);
  if (r.age_min || r.age_max) out.push(`อายุลีด ${r.age_min || 0}–${r.age_max || "∞"} วัน`);
  if (r.lead_skus?.length) out.push("สินค้าเดิม " + r.lead_skus.join(", "));
  if (r.lead_categories?.length) out.push("หมวดเดิม " + r.lead_categories.join(", "));
  if (r.employees?.length) out.push("พนักงาน " + r.employees.join(", "));
  if (r.dows?.length) out.push("วัน " + r.dows.map((d) => "อา จ อ พ พฤ ศ ส".split(" ")[d]).join(" "));
  if (r.pay_types?.length) out.push(r.pay_types.join(", "));
  (r.fields || []).forEach((f) => out.push(`${f.label || f.key} ${f.op} ${f.value || ""}`.trim()));
  if (+c.min_qty > 0) out.push(`ขั้นต่ำ ${c.min_qty} ชิ้น`);
  if (+c.min_amount > 0) out.push(`ขั้นต่ำ ฿${(+c.min_amount).toLocaleString("th-TH")}`);
  return out.length ? out.join(" · ") : "ทุกลีด";
}
