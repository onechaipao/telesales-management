// ออเดอร์ที่ขายได้ในลีด (ในหน้าบันทึกผลลีด): เพิ่มได้หลายออเดอร์ · แต่ละออเดอร์มีหลายสินค้า · เลขออเดอร์ JST บังคับ
// สร้างข้อความหมายเหตุจากผู้ขายให้อัตโนมัติ บรรทัดละออเดอร์ + ปุ่มคัดลอก · บันทึกเวลาและประวัติทุกครั้ง
import { useState, useEffect, useRef } from "react";
import { Plus, Trash2, Copy, Check, Pencil, Gift, Search, X } from "lucide-react";
import { thb } from "../lib/helpers";
import { StockThumb, StockBadge } from "./Stock";
import { copyText } from "./StaffParts";
import { KINDS, priceOrder, condGap, notePreview, benefitText, ruleText } from "../lib/promo";

const empty = (pay) => ({ jst_order: "", pay_type: pay || "", promo_ids: [], items: [{ sku: "", name: "", qty: 1, price: "" }] });
const money2 = (v) => `฿${Number(v || 0).toLocaleString("th-TH", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

// คัดลอกข้อความหมายเหตุไปวางใน JST: ใช้ clipboard ของเบราว์เซอร์ ถ้าไม่ได้ใช้วิธีสำรอง (แอปพนักงานบล็อกการคัดลอกทั่วไป แต่ปุ่มนี้อนุญาต)
// ถ้ายังไม่สำเร็จ แสดงช่องข้อความที่เลือกไว้แล้ว ให้กด Ctrl+C / ค้างเพื่อคัดลอกเอง
export function CopyBtn({ text, label = "คัดลอกไปใส่ใน JST", primary = true, disabled }) {
  const [st, setSt] = useState("");
  const taRef = useRef(null);
  const run = async () => {
    const ok = await copyText(text);
    setSt(ok ? "ok" : "fail");
    if (ok) setTimeout(() => setSt(""), 2000);
  };
  useEffect(() => { if (st === "fail" && taRef.current) { taRef.current.focus(); taRef.current.select(); } }, [st]);
  return (
    <span className="ls-copy">
      <button type="button" className={(primary ? "btn-primary" : "btn-secondary") + " small"} disabled={disabled || !text} onClick={run} title="คัดลอกข้อความหมายเหตุจากผู้ขาย แล้วนำไปวางในช่องหมายเหตุของออเดอร์ใน JST">
        {st === "ok" ? <Check size={13} /> : <Copy size={13} />} {st === "ok" ? "คัดลอกแล้ว ไปวางใน JST ได้เลย" : label}</button>
      {st === "fail" && <span className="ls-copy-fail" data-allow-copy="">
        <span className="small" style={{ color: "#B42318" }}>คัดลอกอัตโนมัติไม่สำเร็จ ข้อความถูกเลือกไว้แล้ว กด Ctrl+C (มือถือกดค้างแล้วเลือกคัดลอก)</span>
        <textarea ref={taRef} readOnly rows={Math.min(4, String(text).split("\n").length)} value={text} onFocus={(e) => e.target.select()} />
        <button type="button" className="btn-ghost small" onClick={() => setSt("")}>ปิด</button></span>}
    </span>
  );
}

// ช่องค้นหาสินค้า: พิมพ์รหัสหรือชื่อ แล้วเลือกจากรายการ (รูป สต็อก)
function ProductPicker({ supabase, value, onPick }) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState([]);
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const t = useRef();
  useEffect(() => {
    clearTimeout(t.current);
    if (!q.trim()) { setRes([]); return undefined; }
    t.current = setTimeout(() => supabase.rpc("product_search", { p_q: q }).then(({ data }) => { setRes(data || []); setHi(0); }), 220);
    return () => clearTimeout(t.current);
  }, [q]);
  if (value?.sku) return (
    <div className="ls-picked"><StockThumb src={value.image} size={34} alt={value.name} /><div><b>{value.name}</b><span className="muted small mono">{value.sku}</span></div>
      {value.status && <StockBadge s={value} compact />}<button type="button" className="icon-btn" aria-label="เปลี่ยนสินค้า" onClick={() => onPick(null)}><X size={14} /></button></div>
  );
  const pick = (s) => { onPick(s); setQ(""); setOpen(false); };
  return (
    <div className="ls-search">
      <Search size={14} />
      <input value={q} placeholder="พิมพ์รหัสหรือชื่อสินค้า" aria-label="ค้นหาสินค้า" onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(h + 1, res.length - 1)); } else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); } else if (e.key === "Enter" && res[hi]) { e.preventDefault(); pick(res[hi]); } }} />
      {open && res.length > 0 && <ul className="ls-results" role="listbox">{res.map((s, i) => (
        <li key={s.sku} role="option" aria-selected={i === hi} className={i === hi ? "on" : ""} onMouseDown={(e) => { e.preventDefault(); pick(s); }}>
          <StockThumb src={s.image} size={32} alt={s.name} /><div><b>{s.name}</b><span className="muted small mono">{s.sku}</span></div><StockBadge s={s} compact /></li>))}</ul>}
      {open && q.trim() && !res.length && <div className="ls-results empty muted small">ไม่พบสินค้า (ต้องนำเข้าไฟล์สต็อกก่อน)</div>}
    </div>
  );
}

// ราคาต่อรายการ: ถ้าเลือกสินค้าจากเซ็ตแล้วยังไม่มีราคา ใช้ราคาเซ็ตหารเฉลี่ยเป็นค่าเริ่ม (แก้ได้)
const payOk = (p, pay) => !pay || !(p.rules?.pay_types || []).length || p.rules.pay_types.includes(pay);

// รายการโปรที่แนะนำ: ใช้ได้ก่อน · ตรงสินค้าเดิมก่อน · บอกเหตุผลที่ใช้ไม่ได้ · สต็อกของสินค้าในโปร
export function PromoList({ promos, picked = [], onToggle, onAddItems, pay, gaps = {}, compact = false }) {
  if (!promos.length) return <p className="muted small" style={{ margin: 0 }}>ยังไม่มีโปรโมชั่นที่เปิดอยู่</p>;
  return (
    <div className="pm-list">{promos.map((p) => {
      const fits = p.fits && payOk(p, pay), on = picked.includes(p.id), why = [...(p.why_not || []), ...(p.fits && !payOk(p, pay) ? [`เฉพาะ ${p.rules.pay_types.join(", ")}`] : [])];
      const low = (p.stock || []).filter((s) => s.status !== "ok");
      return (
        <div key={p.id} className={"pm-item" + (on ? " on" : "") + (fits ? "" : " off")}>
          <label className="pm-main">
            {onToggle && <input type="checkbox" checked={on} disabled={!fits && !on} onChange={() => onToggle(p)} />}
            <div>
              <div className="pm-title"><b>{p.name}</b>{p.code && <span className="mono small muted">{p.code}</span>}<span className="pm-kind">{KINDS[p.kind]?.label || p.kind}</span>
                {p.match === 2 && <span className="pm-tag good">ตรงสินค้าเดิม</span>}{p.match === 1 && <span className="pm-tag">หมวดเดียวกัน</span>}{!p.stackable && <span className="pm-tag">ใช้เดี่ยว</span>}</div>
              <div className="small">{benefitText(p)}</div>
              {!compact && <div className="muted small">{ruleText(p)}{p.ends ? ` · ถึง ${new Date(p.ends).toLocaleDateString("th-TH", { day: "numeric", month: "short" })}` : ""}</div>}
              {!fits && why.length > 0 && <div className="pm-why small">ใช้ไม่ได้: {why.join(" · ")}</div>}
              {on && gaps[p.id]?.length > 0 && <div className="pm-why small">ยังไม่ได้ส่วนลด: {gaps[p.id].join(" · ")}</div>}
            </div>
          </label>
          <div className="pm-side">
            {(p.stock || []).slice(0, 3).map((s) => <StockBadge key={s.sku} s={s} compact />)}
            {low.length > 0 && <span className="pm-why small">{low.length} รายการใกล้หมด/หมด</span>}
            {onAddItems && fits && (p.items || []).length > 0 && <button type="button" className="btn-ghost small" onClick={() => onAddItems(p)}><Plus size={12} /> ใส่สินค้าของโปร</button>}
          </div>
        </div>);
    })}</div>
  );
}

function SaleForm({ supabase, roundId, init, payOptions, promos, me, origOrder, onDone, onCancel }) {
  const [v, setV] = useState(init);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k, x) => setV((o) => ({ ...o, [k]: x }));
  const setItem = (i, patch) => setV((o) => ({ ...o, items: o.items.map((it, j) => (j === i ? { ...it, ...patch } : it)) }));
  const sel = v.promo_ids.map((id) => promos.find((p) => p.id === id)).filter(Boolean);
  const lines = v.items.filter((it) => it.sku).map((it) => ({ ...it, qty: +it.qty || 0, price: it.price === "" ? "" : +it.price }));
  const calc = priceOrder(lines, sel);
  // โปรที่เคยใช้ในออเดอร์เดิมแต่ปิดไปแล้ว: เก็บส่วนลดเดิมไว้
  const kept = (init.promo_detail || []).filter((d) => v.promo_ids.includes(d.promo_id) && !promos.some((p) => p.id === d.promo_id));
  const detail = [...calc.lines, ...kept];
  const discount = Math.min(calc.subtotal, calc.discount + kept.reduce((x, d) => x + (+d.discount || 0), 0));
  const total = Math.round((calc.subtotal - discount) * 100) / 100;
  const gaps = Object.fromEntries(sel.map((p) => [p.id, condGap(p, lines)]));
  const toggle = (p) => setV((o) => ({ ...o, promo_ids: o.promo_ids.includes(p.id) ? o.promo_ids.filter((x) => x !== p.id) : [...o.promo_ids, p.id] }));
  const addItems = (p) => setV((o) => {
    const each = p.kind === "set" && +p.price > 0 ? Math.round((p.price / (p.items || []).reduce((x, it) => x + (+it.qty || 1), 0)) * 100) / 100 : "";
    const st = (sku) => (p.stock || []).find((s) => s.sku === sku) || {};
    const keep = o.items.filter((it) => it.sku);
    const add = (p.items || []).filter((it) => it.sku && !it.sku.endsWith("*") && !keep.some((k) => k.sku === it.sku))
      .map((it) => ({ sku: it.sku, name: it.name || st(it.sku).name || "", qty: it.qty || 1, price: each, image: st(it.sku).image, status: st(it.sku).status, available: st(it.sku).available, category: st(it.sku).category }));
    return { ...o, items: [...keep, ...add].length ? [...keep, ...add] : o.items, promo_ids: o.promo_ids.includes(p.id) ? o.promo_ids : [...o.promo_ids, p.id] };
  });
  const preview = notePreview({ pay: v.pay_type, me, promos, detail, items: [...lines, ...calc.gifts], from: origOrder, total });
  const save = async () => {
    setErr("");
    if (!v.jst_order.trim()) return setErr("ใส่เลขออเดอร์จากระบบ JST");
    if (!v.pay_type) return setErr("เลือกประเภทการขาย");
    if (!lines.length) return setErr("เลือกสินค้าอย่างน้อย 1 รายการ");
    if (lines.some((it) => it.price === "" || it.price == null)) return setErr("ใส่ราคาที่ขายของทุกรายการ");
    if (calc.errors.length) return setErr(calc.errors[0]);
    const bad = sel.find((p) => !(init.promo_ids || []).includes(p.id) && (!p.fits || !payOk(p, v.pay_type)));
    if (bad) return setErr(`โปร "${bad.name}" ใช้กับลีดนี้ไม่ได้`);
    setBusy(true);
    const items = [...lines, ...calc.gifts].map((it) => ({ sku: it.sku, name: it.name, qty: +it.qty, price: +it.price || 0, ...(it.gift ? { gift: true, promo_id: it.promo_id } : {}) }));
    const { error } = await supabase.rpc("lead_sale_save", { p_round: roundId, p: { id: v.id, jst_order: v.jst_order, pay_type: v.pay_type, items,
      promo_detail: detail.map((d) => ({ promo_id: d.promo_id, discount: d.discount, times: d.times || 1 })) } });
    setBusy(false);
    if (error) return setErr(error.message);
    onDone();
  };
  return (
    <div className="ls-form">
      <div className="ls-row">
        <label className="field"><span>เลขออเดอร์ JST *</span><input value={v.jst_order} onChange={(e) => set("jst_order", e.target.value.trim())} placeholder="เช่น 4487411" inputMode="numeric" autoFocus /></label>
        <label className="field"><span>ประเภท</span><select value={v.pay_type} onChange={(e) => set("pay_type", e.target.value)}><option value="">เลือก…</option>{payOptions.map((o) => <option key={o} value={o}>{o}</option>)}</select></label>
      </div>
      {promos.length > 0 && <details className="pm-box" open={!v.id || v.promo_ids.length > 0}>
        <summary><Gift size={13} /> โปรโมชั่นสำหรับลีดนี้ · ใช้ได้ {promos.filter((p) => p.fits && payOk(p, v.pay_type)).length} โปร{v.promo_ids.length ? ` · เลือก ${v.promo_ids.length}` : ""}</summary>
        <PromoList promos={promos} picked={v.promo_ids} onToggle={toggle} onAddItems={addItems} pay={v.pay_type} gaps={gaps} />
      </details>}
      <table className="ls-items"><thead><tr><th>สินค้า</th><th className="num">จำนวน</th><th className="num">ราคาขาย/ชิ้น</th><th className="num">รวม</th><th /></tr></thead>
        <tbody>{v.items.map((it, i) => (
          <tr key={i}>
            <td><ProductPicker supabase={supabase} value={it.sku ? it : null} onPick={(s) => setItem(i, s ? { sku: s.sku, name: s.name, image: s.image, status: s.status, available: s.available, category: s.category } : { sku: "", name: "", image: "", status: null })} /></td>
            <td className="num"><input type="number" min="1" step="1" value={it.qty} onChange={(e) => setItem(i, { qty: e.target.value })} aria-label="จำนวน" /></td>
            <td className="num"><input type="number" min="0" step="0.01" value={it.price} onChange={(e) => setItem(i, { price: e.target.value })} placeholder="ราคา" aria-label="ราคาขาย" /></td>
            <td className="num">{money2((+it.qty || 0) * (+it.price || 0))}</td>
            <td>{v.items.length > 1 && <button type="button" className="icon-btn" aria-label="ลบรายการ" onClick={() => setV((o) => ({ ...o, items: o.items.filter((_, j) => j !== i) }))}><Trash2 size={14} /></button>}</td>
          </tr>))}
          {calc.gifts.map((g, i) => <tr key={"g" + i} className="ls-gift"><td><Gift size={13} /> แถม <b>{g.name || g.sku}</b> <span className="mono small muted">{g.sku}</span></td><td className="num">{g.qty}</td><td className="num">฿0</td><td className="num">฿0</td><td /></tr>)}
        </tbody>
        <tfoot>
          <tr><td colSpan={3}><button type="button" className="btn-ghost small" onClick={() => setV((o) => ({ ...o, items: [...o.items, { sku: "", name: "", qty: 1, price: "" }] }))}><Plus size={13} /> เพิ่มสินค้าในออเดอร์นี้</button></td>
            <td className="num">{money2(calc.subtotal)}</td><td /></tr>
          {detail.filter((d) => d.discount > 0).map((d) => <tr key={d.promo_id} className="ls-disc"><td colSpan={3}>โปร {d.code || d.name}{d.times > 1 ? ` ×${d.times}` : ""}</td><td className="num">-{money2(d.discount)}</td><td /></tr>)}
          <tr><td colSpan={3} className="num"><b>ยอดสุทธิ</b></td><td className="num"><b>{money2(total)}</b></td><td /></tr>
        </tfoot></table>
      <div className="ls-preview"><span className="muted small">ข้อความหมายเหตุจากผู้ขาย (บัญชีใช้ตรวจราคา) · คัดลอกไปวางในช่องหมายเหตุของออเดอร์ใน JST</span><div className="ls-note"><code>{preview}</code><CopyBtn text={preview} disabled={!v.jst_order || calc.errors.length > 0} /></div></div>
      {calc.errors.map((e) => <div key={e} className="banner-error">{e}</div>)}
      {err && <div className="banner-error">{err}</div>}
      <div className="ls-actions"><button type="button" className="btn-ghost" onClick={onCancel}>ยกเลิก</button><button type="button" className="btn-primary" disabled={busy} onClick={save}>{busy ? "กำลังบันทึก…" : init.id ? "บันทึกการแก้ไข" : "บันทึกออเดอร์"}</button></div>
    </div>
  );
}

// แผงแนะนำโปรตอนเปิดลีด (คอลัมน์ขวา): โปรที่ใช้ได้กับลีดนี้ก่อน พร้อมสต็อก
export function PromoSuggest({ supabase, roundId }) {
  const [d, setD] = useState(null);
  const [all, setAll] = useState(false);
  useEffect(() => { setD(null); supabase.rpc("promo_for_round", { p_round: roundId }).then(({ data }) => setD(data?.promos || [])); }, [roundId]);
  if (!d || !d.length) return null;
  const fit = d.filter((p) => p.fits);
  const show = all ? d : fit.slice(0, 4);
  return (
    <div className="pm-suggest">
      <div className="small" style={{ fontWeight: 600, marginBottom: 6 }}><Gift size={13} /> โปรที่แนะนำสำหรับลีดนี้ ({fit.length} โปรใช้ได้)</div>
      {show.length ? <PromoList promos={show} compact /> : <p className="muted small" style={{ margin: 0 }}>ไม่มีโปรที่ใช้กับลีดนี้ได้</p>}
      {d.length > show.length || all ? <button type="button" className="btn-ghost small" onClick={() => setAll(!all)}>{all ? "ดูเฉพาะที่ใช้ได้" : `ดูทั้งหมด ${d.length} โปร (รวมที่ใช้ไม่ได้ พร้อมเหตุผล)`}</button> : null}
    </div>
  );
}

export default function LeadSales({ supabase, roundId, outcome, payOptions, me, origOrder, readOnly, onChanged }) {
  const [list, setList] = useState(null);
  const [promos, setPromos] = useState([]);
  const [edit, setEdit] = useState(null);
  const load = () => supabase.rpc("lead_sales_of", { p_round: roundId }).then(({ data }) => setList(data || []));
  useEffect(() => { setEdit(null); load(); }, [roundId]);
  useEffect(() => { supabase.rpc("promo_for_round", { p_round: roundId }).then(({ data }) => setPromos(data?.promos || [])); }, [roundId]);
  const del = async (s) => {
    if (!window.confirm(`ลบออเดอร์ JST ${s.jst_order}?`)) return;
    const { error } = await supabase.rpc("lead_sale_delete", { p_id: s.id });
    if (error) alert(error.message); else { load(); onChanged?.(); }
  };
  if (!list) return null;
  const all = list.map((s) => s.note_text).join("\n");
  const sum = list.reduce((x, s) => x + +s.total, 0);
  return (
    <div className="ls">
      <div className="ls-head"><b>ออเดอร์ที่ขายได้ {list.length ? `(${list.length} · ${money2(sum)})` : ""}</b>
        {list.length > 1 && <CopyBtn text={all} label="คัดลอกทั้งหมดไปใส่ใน JST" primary={false} />}
        {!readOnly && !edit && <button type="button" className="btn-secondary small" onClick={() => setEdit(empty(payOptions.includes(outcome) ? outcome : ""))}><Plus size={13} /> เพิ่มออเดอร์</button>}</div>
      {list.map((s) => edit?.id === s.id ? null : (
        <div key={s.id} className="ls-order">
          <div className="ls-order-h"><b>JST {s.jst_order}</b><span className="muted small">{s.pay_type}{s.promo_name ? ` · ${s.promo_name}` : ""} · {new Date(s.created_at).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" })}{s.by ? ` · ${s.by}` : ""}</span><b className="ls-sum">{money2(s.total)}</b></div>
          <ul className="ls-lines">{s.items.map((it, i) => <li key={i}>{it.gift && <Gift size={12} />} <span className="mono small">{it.sku}</span> {it.name} × {it.qty} {it.gift ? "(แถม)" : `@ ${money2(it.price)}`}</li>)}
            {+s.discount > 0 && <li className="muted">ส่วนลดโปร -{money2(s.discount)} จาก {money2(s.subtotal)}</li>}</ul>
          <div className="ls-note"><code>{s.note_text}</code><CopyBtn text={s.note_text} />
            {!readOnly && <><button type="button" className="icon-btn" aria-label="แก้ออเดอร์" onClick={() => setEdit({ id: s.id, jst_order: s.jst_order, pay_type: s.pay_type, promo_ids: s.promo_ids || (s.promo_id ? [s.promo_id] : []), promo_detail: s.promo_detail || [], items: s.items.filter((it) => !it.gift).map((it) => ({ ...it })) })}><Pencil size={14} /></button>
              <button type="button" className="icon-btn" aria-label="ลบออเดอร์" onClick={() => del(s)}><Trash2 size={14} /></button></>}</div>
        </div>))}
      {!list.length && !edit && <p className="muted small" style={{ margin: 0 }}>ยังไม่มีออเดอร์ · ขายได้กี่ออเดอร์ก็เพิ่มได้ (1 ออเดอร์ JST = 1 รายการ)</p>}
      {edit && <SaleForm supabase={supabase} roundId={roundId} init={edit} payOptions={payOptions} promos={promos} me={me} origOrder={origOrder}
        onCancel={() => setEdit(null)} onDone={() => { setEdit(null); load(); onChanged?.(); }} />}
    </div>
  );
}
