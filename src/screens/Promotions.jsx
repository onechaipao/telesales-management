// โปรโมชั่น: หัวหน้าสร้าง/แก้ (เซ็ต = จับคู่สินค้าขายด้วยกัน เป็นโปรโมชั่นแบบหนึ่ง) · พนักงานดูโปรที่ใช้ได้วันนี้
import { useState, useEffect } from "react";
import { Plus, Gift, Pencil, Trash2, Save, Search } from "lucide-react";
import { Modal } from "../ui";
import { thb, errText } from "../lib/helpers";
import { StockThumb } from "./Stock";

const KIND = { set: "เซ็ตสินค้า", promo: "โปรโมชั่นอื่น" };
const dTxt = (p) => (p.starts || p.ends ? `${p.starts ? new Date(p.starts).toLocaleDateString("th-TH", { day: "numeric", month: "short" }) : "…"} – ${p.ends ? new Date(p.ends).toLocaleDateString("th-TH", { day: "numeric", month: "short" }) : "ไม่กำหนด"}` : "ไม่กำหนดวัน");

function ItemPicker({ supabase, onPick }) {
  const [q, setQ] = useState(""); const [res, setRes] = useState([]);
  useEffect(() => { if (!q.trim()) { setRes([]); return undefined; } const t = setTimeout(() => supabase.rpc("product_search", { p_q: q }).then(({ data }) => setRes(data || [])), 220); return () => clearTimeout(t); }, [q]);
  return (
    <div className="ls-search" style={{ position: "relative" }}><Search size={14} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาสินค้าเพื่อเพิ่ม (รหัสหรือชื่อ)" aria-label="ค้นหาสินค้า" />
      {res.length > 0 && <ul className="ls-results">{res.map((s) => <li key={s.sku} onMouseDown={(e) => { e.preventDefault(); onPick(s); setQ(""); }}><StockThumb src={s.image} size={30} alt={s.name} /><div><b>{s.name}</b><span className="muted small mono">{s.sku}</span></div></li>)}</ul>}</div>
  );
}

function PromoModal({ supabase, init, onClose, onSaved }) {
  const [v, setV] = useState(init);
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const set = (k, x) => setV((o) => ({ ...o, [k]: x }));
  const save = async () => {
    setBusy(true); setErr("");
    const { error } = await supabase.rpc("promo_save", { p: { ...v, price: v.price === "" ? null : v.price } });
    setBusy(false); if (error) setErr(errText(error)); else onSaved();
  };
  return (
    <Modal title={v.id ? "แก้โปรโมชั่น" : "เพิ่มโปรโมชั่น"} onClose={onClose} wide>
      <div className="ms-form">
        <div className="ms-row">
          <label className="field"><span>ประเภท</span><select value={v.kind} onChange={(e) => set("kind", e.target.value)}><option value="set">เซ็ตสินค้า (จับคู่สินค้าขายด้วยกัน)</option><option value="promo">โปรโมชั่นอื่น</option></select></label>
          <label className="field"><span>ชื่อ{v.kind === "set" ? "เซ็ต" : "โปรโมชั่น"} *</span><input value={v.name} onChange={(e) => set("name", e.target.value)} placeholder={v.kind === "set" ? "เช่น 4 หรือ กระทะคู่" : "เช่น 2 ชุด 1,918"} /></label>
          <label className="field"><span>ราคา (ถ้ามี)</span><input type="number" min="0" value={v.price ?? ""} onChange={(e) => set("price", e.target.value)} /></label>
        </div>
        <label className="field"><span>รายละเอียด / เงื่อนไข</span><textarea rows={2} value={v.description || ""} onChange={(e) => set("description", e.target.value)} placeholder="เช่น ส่งฟรีปลายทาง ซื้อคู่ถูกกว่า" /></label>
        <div className="ms-row">
          <label className="field"><span>เริ่ม</span><input type="date" value={v.starts || ""} onChange={(e) => set("starts", e.target.value)} /></label>
          <label className="field"><span>สิ้นสุด</span><input type="date" value={v.ends || ""} min={v.starts || undefined} onChange={(e) => set("ends", e.target.value)} /></label>
          <label className="field" style={{ alignSelf: "end" }}><span><input type="checkbox" checked={v.active} onChange={(e) => set("active", e.target.checked)} /> เปิดใช้</span></label>
        </div>
        <div><b className="small">สินค้า{v.kind === "set" ? "ในเซ็ต (อย่างน้อย 2)" : "ที่ร่วมโปร (ไม่บังคับ)"}</b>
          <table className="ls-items"><tbody>{v.items.map((it, i) => <tr key={it.sku + i}><td><span className="mono small">{it.sku}</span> {it.name}</td>
            <td className="num"><input type="number" min="1" value={it.qty} aria-label="จำนวน" onChange={(e) => set("items", v.items.map((x, j) => (j === i ? { ...x, qty: +e.target.value || 1 } : x)))} /></td>
            <td><button type="button" className="icon-btn" aria-label="เอาออก" onClick={() => set("items", v.items.filter((_, j) => j !== i))}><Trash2 size={14} /></button></td></tr>)}</tbody></table>
          <ItemPicker supabase={supabase} onPick={(s) => set("items", [...v.items, { sku: s.sku, name: s.name, qty: 1 }])} /></div>
        {err && <div className="banner-error">{err}</div>}
        <div className="modal-actions"><button className="btn-ghost" onClick={onClose}>ยกเลิก</button><button className="btn-primary" disabled={busy} onClick={save}><Save size={15} /> บันทึก</button></div>
      </div>
    </Modal>
  );
}

export default function Promotions({ supabase, canEdit = false }) {
  const [list, setList] = useState(null);
  const [edit, setEdit] = useState(null);
  const load = () => supabase.rpc("promo_list", { p_all: canEdit }).then(({ data }) => setList(data || []));
  useEffect(() => { load(); }, []);
  const toggle = async (p) => { await supabase.rpc("promo_save", { p: { ...p, active: !p.active } }); load(); };
  if (!list) return <p className="muted">กำลังโหลด…</p>;
  const live = list.filter((p) => p.live);
  return (
    <div className="sx-stack">
      <div className="stk-head"><span className="muted small">{canEdit ? "เซ็ตคือการจับคู่สินค้ามาขายด้วยกัน · พนักงานเลือกเซ็ตได้ตอนเพิ่มออเดอร์ในลีด" : "โปรโมชั่นและเซ็ตที่ใช้ได้วันนี้ · เลือกได้ตอนเพิ่มออเดอร์ในลีด"}</span>
        {canEdit && <button className="btn-primary" onClick={() => setEdit({ name: "", kind: "set", description: "", price: "", items: [], starts: "", ends: "", active: true })}><Plus size={15} /> เพิ่มโปรโมชั่น</button>}</div>
      <div className="sx-tiles">
        <div className="sx-tile"><span>ใช้ได้วันนี้</span><b>{live.length}</b><small>รายการ</small></div>
        <div className="sx-tile"><span>เซ็ตสินค้า</span><b>{live.filter((p) => p.kind === "set").length}</b><small>ที่ใช้ได้วันนี้</small></div>
        <div className="sx-tile"><span>โปรโมชั่นอื่น</span><b>{live.filter((p) => p.kind === "promo").length}</b><small>ที่ใช้ได้วันนี้</small></div>
        {canEdit && <div className="sx-tile"><span>ปิด / หมดอายุ</span><b>{list.length - live.length}</b><small>รายการ</small></div>}
      </div>
      {!list.length ? <div className="card empty-card"><Gift size={22} /><p>{canEdit ? "ยังไม่มีโปรโมชั่น · กด \"เพิ่มโปรโมชั่น\"" : "ยังไม่มีโปรโมชั่นที่ใช้ได้"}</p></div>
        : <div className="promo-grid">{list.map((p) => (
          <div key={p.id} className={"card promo-card" + (p.live ? "" : " off")}>
            <div className="promo-h"><span className={"promo-kind k-" + p.kind}>{KIND[p.kind]}</span><span className="muted small">{dTxt(p)}{!p.live ? " · ไม่ได้ใช้งาน" : ""}</span></div>
            <b className="promo-name">{p.kind === "set" ? "Set " : ""}{p.name}</b>{p.price != null && <b className="promo-price">฿{thb(p.price)}</b>}
            {p.description && <p className="small">{p.description}</p>}
            {p.items?.length > 0 && <ul className="promo-items">{p.items.map((it, i) => <li key={i}><span className="mono small">{it.sku}</span> {it.name} × {it.qty}</li>)}</ul>}
            {canEdit && <div className="promo-act"><button className="btn-ghost small" onClick={() => toggle(p)}>{p.active ? "ปิดใช้" : "เปิดใช้"}</button><button className="btn-ghost small" onClick={() => setEdit({ ...p, price: p.price ?? "", starts: p.starts || "", ends: p.ends || "" })}><Pencil size={13} /> แก้</button></div>}
          </div>))}</div>}
      {edit && <PromoModal supabase={supabase} init={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
    </div>
  );
}
