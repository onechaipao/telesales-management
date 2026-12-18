// ออเดอร์ที่ขายได้ในลีด (ในหน้าบันทึกผลลีด): เพิ่มได้หลายออเดอร์ · แต่ละออเดอร์มีหลายสินค้า · เลขออเดอร์ JST บังคับ
// สร้างข้อความหมายเหตุจากผู้ขายให้อัตโนมัติ บรรทัดละออเดอร์ + ปุ่มคัดลอก · บันทึกเวลาและประวัติทุกครั้ง
import { useState, useEffect, useRef } from "react";
import { Plus, Trash2, Copy, Check, Pencil, Gift, Search, X } from "lucide-react";
import { thb } from "../lib/helpers";
import { StockThumb, StockBadge } from "./Stock";

const empty = (pay) => ({ jst_order: "", pay_type: pay || "", promo_id: "", items: [{ sku: "", name: "", qty: 1, price: "" }] });
const money2 = (v) => `฿${Number(v || 0).toLocaleString("th-TH", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

function CopyBtn({ text, label = "คัดลอก" }) {
  const [ok, setOk] = useState(false);
  return <button type="button" className="btn-ghost small" onClick={async () => { try { await navigator.clipboard.writeText(text); } catch { /* ignore */ } setOk(true); setTimeout(() => setOk(false), 1500); }}>
    {ok ? <Check size={13} /> : <Copy size={13} />} {ok ? "คัดลอกแล้ว" : label}</button>;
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

function SaleForm({ supabase, roundId, init, payOptions, promos, me, origOrder, onDone, onCancel }) {
  const [v, setV] = useState(init);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k, x) => setV((o) => ({ ...o, [k]: x }));
  const setItem = (i, patch) => setV((o) => ({ ...o, items: o.items.map((it, j) => (j === i ? { ...it, ...patch } : it)) }));
  const total = v.items.reduce((s, it) => s + (+it.qty || 0) * (+it.price || 0), 0);
  const promo = promos.find((p) => p.id === v.promo_id);
  const usePromo = (id) => {
    const p = promos.find((x) => x.id === id);
    setV((o) => ({ ...o, promo_id: id, items: p?.kind === "set" && p.items?.length ? p.items.map((it) => ({ sku: it.sku, name: it.name, qty: it.qty || 1, price: p.price && p.items.length ? Math.round((p.price / p.items.length) * 100) / 100 : "" })) : o.items }));
  };
  // ตัวอย่างข้อความ (ระบบสร้างจริงตอนบันทึก รูปแบบเดียวกัน)
  const preview = [v.pay_type || "ขายได้-…", me, promo?.kind === "set" ? `Set ${promo.name}` : null,
    ...v.items.filter((it) => it.sku).map((it) => `${it.sku}/${it.name}/${it.qty || 0}`), `จาก${origOrder}`, `฿${total.toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`].filter(Boolean).join("/");
  const save = async () => {
    setErr("");
    if (!v.jst_order.trim()) return setErr("ใส่เลขออเดอร์จากระบบ JST");
    if (!v.pay_type) return setErr("เลือกประเภทการขาย");
    if (!v.items.some((it) => it.sku)) return setErr("เลือกสินค้าอย่างน้อย 1 รายการ");
    if (v.items.some((it) => it.sku && (it.price === "" || it.price == null))) return setErr("ใส่ราคาที่ขายของทุกรายการ");
    setBusy(true);
    const { error } = await supabase.rpc("lead_sale_save", { p_round: roundId, p: { ...v, promo_id: v.promo_id || null, items: v.items.filter((it) => it.sku).map((it) => ({ ...it, qty: +it.qty, price: +it.price })) } });
    setBusy(false);
    if (error) return setErr(error.message);
    onDone();
  };
  return (
    <div className="ls-form">
      <div className="ls-row">
        <label className="field"><span>เลขออเดอร์ JST *</span><input value={v.jst_order} onChange={(e) => set("jst_order", e.target.value.trim())} placeholder="เช่น 4487411" inputMode="numeric" autoFocus /></label>
        <label className="field"><span>ประเภท</span><select value={v.pay_type} onChange={(e) => set("pay_type", e.target.value)}><option value="">เลือก…</option>{payOptions.map((o) => <option key={o} value={o}>{o}</option>)}</select></label>
        {promos.length > 0 && <label className="field"><span><Gift size={12} /> โปรโมชั่น / เซ็ต</span><select value={v.promo_id} onChange={(e) => usePromo(e.target.value)}><option value="">ไม่ใช้</option>{promos.map((p) => <option key={p.id} value={p.id}>{p.kind === "set" ? "เซ็ต " : ""}{p.name}{p.price ? ` (฿${thb(p.price)})` : ""}</option>)}</select></label>}
      </div>
      {promo?.description && <p className="small muted" style={{ margin: 0 }}>{promo.description}</p>}
      <table className="ls-items"><thead><tr><th>สินค้า</th><th className="num">จำนวน</th><th className="num">ราคาขาย/ชิ้น</th><th className="num">รวม</th><th /></tr></thead>
        <tbody>{v.items.map((it, i) => (
          <tr key={i}>
            <td><ProductPicker supabase={supabase} value={it.sku ? it : null} onPick={(s) => setItem(i, s ? { sku: s.sku, name: s.name, image: s.image, status: s.status, available: s.available } : { sku: "", name: "", image: "", status: null })} /></td>
            <td className="num"><input type="number" min="1" step="1" value={it.qty} onChange={(e) => setItem(i, { qty: e.target.value })} aria-label="จำนวน" /></td>
            <td className="num"><input type="number" min="0" step="0.01" value={it.price} onChange={(e) => setItem(i, { price: e.target.value })} placeholder="ราคา" aria-label="ราคาขาย" /></td>
            <td className="num">{money2((+it.qty || 0) * (+it.price || 0))}</td>
            <td>{v.items.length > 1 && <button type="button" className="icon-btn" aria-label="ลบรายการ" onClick={() => setV((o) => ({ ...o, items: o.items.filter((_, j) => j !== i) }))}><Trash2 size={14} /></button>}</td>
          </tr>))}</tbody>
        <tfoot><tr><td colSpan={3}><button type="button" className="btn-ghost small" onClick={() => setV((o) => ({ ...o, items: [...o.items, { sku: "", name: "", qty: 1, price: "" }] }))}><Plus size={13} /> เพิ่มสินค้าในออเดอร์นี้</button></td>
          <td className="num"><b>{money2(total)}</b></td><td /></tr></tfoot></table>
      <div className="ls-preview"><span className="muted small">ข้อความหมายเหตุจากผู้ขาย</span><code>{preview}</code></div>
      {err && <div className="banner-error">{err}</div>}
      <div className="ls-actions"><button type="button" className="btn-ghost" onClick={onCancel}>ยกเลิก</button><button type="button" className="btn-primary" disabled={busy} onClick={save}>{busy ? "กำลังบันทึก…" : init.id ? "บันทึกการแก้ไข" : "บันทึกออเดอร์"}</button></div>
    </div>
  );
}

export default function LeadSales({ supabase, roundId, outcome, payOptions, me, origOrder, readOnly, onChanged }) {
  const [list, setList] = useState(null);
  const [promos, setPromos] = useState([]);
  const [edit, setEdit] = useState(null);
  const load = () => supabase.rpc("lead_sales_of", { p_round: roundId }).then(({ data }) => setList(data || []));
  useEffect(() => { setEdit(null); load(); }, [roundId]);
  useEffect(() => { supabase.rpc("promo_list", { p_all: false }).then(({ data }) => setPromos(data || [])); }, []);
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
        {list.length > 1 && <CopyBtn text={all} label="คัดลอกทั้งหมด" />}
        {!readOnly && !edit && <button type="button" className="btn-secondary small" onClick={() => setEdit(empty(payOptions.includes(outcome) ? outcome : ""))}><Plus size={13} /> เพิ่มออเดอร์</button>}</div>
      {list.map((s) => edit?.id === s.id ? null : (
        <div key={s.id} className="ls-order">
          <div className="ls-order-h"><b>JST {s.jst_order}</b><span className="muted small">{s.pay_type}{s.promo_name ? ` · ${s.promo_name}` : ""} · {new Date(s.created_at).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" })}{s.by ? ` · ${s.by}` : ""}</span><b className="ls-sum">{money2(s.total)}</b></div>
          <ul className="ls-lines">{s.items.map((it, i) => <li key={i}><span className="mono small">{it.sku}</span> {it.name} × {it.qty} @ {money2(it.price)}</li>)}</ul>
          <div className="ls-note"><code>{s.note_text}</code><CopyBtn text={s.note_text} />
            {!readOnly && <><button type="button" className="icon-btn" aria-label="แก้ออเดอร์" onClick={() => setEdit({ id: s.id, jst_order: s.jst_order, pay_type: s.pay_type, promo_id: s.promo_id || "", items: s.items.map((it) => ({ ...it })) })}><Pencil size={14} /></button>
              <button type="button" className="icon-btn" aria-label="ลบออเดอร์" onClick={() => del(s)}><Trash2 size={14} /></button></>}</div>
        </div>))}
      {!list.length && !edit && <p className="muted small" style={{ margin: 0 }}>ยังไม่มีออเดอร์ · ขายได้กี่ออเดอร์ก็เพิ่มได้ (1 ออเดอร์ JST = 1 รายการ)</p>}
      {edit && <SaleForm supabase={supabase} roundId={roundId} init={edit} payOptions={payOptions} promos={promos} me={me} origOrder={origOrder}
        onCancel={() => setEdit(null)} onDone={() => { setEdit(null); load(); onChanged?.(); }} />}
    </div>
  );
}
