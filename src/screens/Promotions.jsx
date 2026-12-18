// โปรโมชั่น: หัวหน้า = ตารางจัดการโปร (กรอง/เรียง/กดแถวแก้) + รายงานผลของโปร · พนักงาน = การ์ดโปรที่ใช้ได้วันนี้
// กติกาโปรยืดหยุ่น: ใช้กับลีดไหน (ทีม ลีดใหม่/เก่า รอบ อายุลีด สินค้าเดิม หมวด พนักงาน วัน ประเภทการขาย ช่องข้อมูลลีด)
// เงื่อนไข (ขั้นต่ำชิ้น/บาท สินค้าที่ร่วม) สิทธิ์ (เซ็ต % บาท ซื้อ X แถม Y ของแถม ขั้นบันได) และขีดจำกัด (ใช้ร่วม ลำดับ ต่อออเดอร์ โควตา)
import { useState, useEffect, useMemo } from "react";
import { Plus, Gift, Trash2, Save, Search, Download, X } from "lucide-react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import { Modal, Seg } from "../ui";
import { thb, errText } from "../lib/helpers";
import { downloadXlsx } from "../lib/io";
import { KINDS, benefitText, ruleText } from "../lib/promo";
import SortTable from "../components/SortTable";
import { StockThumb } from "./Stock";

const dShort = (d) => (d ? new Date(d).toLocaleDateString("th-TH", { day: "numeric", month: "short" }) : "");
const dTxt = (p) => (p.starts || p.ends ? `${dShort(p.starts) || "…"} – ${dShort(p.ends) || "ไม่กำหนด"}` : "ไม่กำหนดวัน");
const todayIso = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const stOf = (p) => (p.live ? "live" : !p.active ? "off" : p.ends && p.ends < todayIso() ? "expired" : "soon");
const ST = { live: ["ใช้ได้วันนี้", "#067647"], soon: ["ยังไม่เริ่ม", "#B54708"], expired: ["หมดอายุ", "#667085"], off: ["ปิดใช้", "#667085"] };
const DOW = "อา จ อ พ พฤ ศ ส".split(" ");
const OPS = { eq: "เท่ากับ", neq: "ไม่เท่ากับ", in: "เป็นหนึ่งใน (คั่นด้วย ,)", contains: "มีคำว่า", empty: "ว่าง", notempty: "ไม่ว่าง", gte: "มากกว่าหรือเท่ากับ", lte: "น้อยกว่าหรือเท่ากับ" };
const list = (s) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean);
const num = (v) => (v === "" || v == null ? "" : v);
const blank = () => ({ name: "", code: "", kind: "percent", description: "", price: "", items: [], starts: "", ends: "", active: true, rules: {}, cond: {}, benefit: {}, stackable: false, priority: 100, max_per_order: "", quota: "", quota_per_emp: "" });

function ItemPicker({ supabase, onPick, placeholder = "ค้นหาสินค้าเพื่อเพิ่ม (รหัสหรือชื่อ)" }) {
  const [q, setQ] = useState(""); const [res, setRes] = useState([]);
  useEffect(() => { if (!q.trim()) { setRes([]); return undefined; } const t = setTimeout(() => supabase.rpc("product_search", { p_q: q }).then(({ data }) => setRes(data || [])), 220); return () => clearTimeout(t); }, [q]);
  const typed = q.trim().endsWith("*");
  return (
    <div className="ls-search" style={{ position: "relative" }}><Search size={14} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} aria-label="ค้นหาสินค้า"
      onKeyDown={(e) => { if (e.key === "Enter" && typed) { e.preventDefault(); onPick({ sku: q.trim(), name: "รหัสขึ้นต้น " + q.trim().slice(0, -1) }); setQ(""); } }} />
      {typed && <span className="muted small">กด Enter เพื่อเพิ่มทุกสินค้าที่รหัสขึ้นต้นด้วย {q.trim().slice(0, -1)}</span>}
      {res.length > 0 && <ul className="ls-results">{res.map((s) => <li key={s.sku} onMouseDown={(e) => { e.preventDefault(); onPick(s); setQ(""); }}><StockThumb src={s.image} size={30} alt={s.name} /><div><b>{s.name}</b><span className="muted small mono">{s.sku}</span></div></li>)}</ul>}</div>
  );
}
function ItemRows({ items, onChange, qtyLabel = "จำนวน" }) {
  if (!items.length) return null;
  return <table className="ls-items"><thead><tr><th>สินค้า</th><th className="num">{qtyLabel}</th><th /></tr></thead><tbody>{items.map((it, i) => <tr key={it.sku + i}><td><span className="mono small">{it.sku}</span> {it.name}</td>
    <td className="num"><input type="number" min="1" value={it.qty || 1} aria-label={qtyLabel} onChange={(e) => onChange(items.map((x, j) => (j === i ? { ...x, qty: +e.target.value || 1 } : x)))} /></td>
    <td><button type="button" className="icon-btn" aria-label="เอาออก" onClick={() => onChange(items.filter((_, j) => j !== i))}><Trash2 size={14} /></button></td></tr>)}</tbody></table>;
}
const Chips = ({ options, value = [], onChange }) => <div className="pm-chips">{options.map(([k, l]) => { const on = value.includes(k);
  return <button key={k} type="button" className={"pm-chip" + (on ? " on" : "")} aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== k) : [...value, k])}>{l}</button>; })}</div>;
const NumF = ({ label, value, onChange, hint, step = "1" }) => <label className="field"><span>{label}</span><input type="number" min="0" step={step} value={num(value)} onChange={(e) => onChange(e.target.value)} placeholder={hint} /></label>;

function PromoModal({ supabase, init, meta, onClose, onSaved }) {
  const [v, setV] = useState({ ...blank(), ...init, rules: init.rules || {}, cond: init.cond || {}, benefit: init.benefit || {} });
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const set = (k, x) => setV((o) => ({ ...o, [k]: x }));
  const sub = (g, k, x) => setV((o) => ({ ...o, [g]: { ...o[g], [k]: x } }));
  const R = v.rules, C = v.cond, B = v.benefit;
  const save = async () => {
    setBusy(true); setErr("");
    const { error } = await supabase.rpc("promo_save", { p: { ...v, price: v.price === "" ? null : v.price } });
    setBusy(false); if (error) setErr(errText(error)); else onSaved();
  };
  const del = async () => {
    if (!window.confirm(`ลบโปร "${v.name}"? ถ้ามีออเดอร์ใช้ไปแล้วระบบจะปิดใช้แทน เพื่อให้รายงานย้อนหลังยังครบ`)) return;
    const { data, error } = await supabase.rpc("promo_delete", { p_id: v.id });
    if (error) setErr(errText(error)); else { if (data === "closed") window.alert("มีออเดอร์ใช้โปรนี้แล้ว ระบบปิดใช้แทนการลบ"); onSaved(); }
  };
  const fields = v.rules.fields || [];
  return (
    <Modal title={v.id ? `แก้โปร: ${v.name}` : "เพิ่มโปรโมชั่น"} onClose={onClose} wide="xl">
      <div className="pm-form">
        <div className="banner-ok small"><b>{KINDS[v.kind]?.label}</b> · {benefitText(v)} · {ruleText(v)}</div>
        <section className="pm-sec"><h4>1. ข้อมูลโปร</h4>
          <div className="pm-grid">
            <label className="field"><span>ประเภทสิทธิ์</span><select value={v.kind} onChange={(e) => set("kind", e.target.value)}>{Object.entries(KINDS).map(([k, x]) => <option key={k} value={k}>{x.label}</option>)}</select></label>
            <label className="field"><span>ชื่อโปร *</span><input value={v.name} onChange={(e) => set("name", e.target.value)} placeholder="เช่น ลด 10% ลีดเก่าทีม C" /></label>
            <label className="field"><span>รหัสโปร (ลงในโน้ตให้บัญชี)</span><input value={v.code || ""} onChange={(e) => set("code", e.target.value.toUpperCase())} placeholder="เช่น HB10" /></label>
            <label className="field"><span>เริ่ม</span><input type="date" value={v.starts || ""} onChange={(e) => set("starts", e.target.value)} /></label>
            <label className="field"><span>สิ้นสุด</span><input type="date" value={v.ends || ""} min={v.starts || undefined} onChange={(e) => set("ends", e.target.value)} /></label>
            <label className="field" style={{ alignSelf: "end" }}><span><input type="checkbox" checked={!!v.active} onChange={(e) => set("active", e.target.checked)} /> เปิดใช้</span></label>
          </div>
          <label className="field"><span>รายละเอียดที่พนักงานเห็น</span><textarea rows={2} value={v.description || ""} onChange={(e) => set("description", e.target.value)} placeholder="เช่น ส่งฟรี เสนอกับลูกค้าที่เคยซื้อยาหม่อง" /></label>
        </section>

        <section className="pm-sec"><h4>2. ใช้กับลีดไหน (ไม่เลือก = ทุกลีด)</h4>
          <div><span className="small muted">ทีม</span><Chips options={meta.teams.map((t) => [t.code, t.name ? `${t.code} ${t.name}` : t.code])} value={R.teams || []} onChange={(x) => sub("rules", "teams", x)} /></div>
          <div className="pm-grid">
            <label className="field"><span>ประเภทลีด</span><Seg value={R.lead_kind || "any"} onChange={(x) => sub("rules", "lead_kind", x)} options={[["any", "ทุกลีด"], ["new", "ลีดใหม่ (รอบแรก)"], ["old", "ลีดเก่า (โทรซ้ำ)"]].map(([value, label]) => ({ value, label }))} /></label>
            <NumF label="ตั้งแต่รอบที่" value={R.round_min} onChange={(x) => sub("rules", "round_min", x)} />
            <NumF label="ถึงรอบที่" value={R.round_max} onChange={(x) => sub("rules", "round_max", x)} />
            <NumF label="อายุลีดอย่างน้อย (วัน)" value={R.age_min} onChange={(x) => sub("rules", "age_min", x)} hint="นับจากวันที่สั่งซื้อเดิม" />
            <NumF label="อายุลีดไม่เกิน (วัน)" value={R.age_max} onChange={(x) => sub("rules", "age_max", x)} />
          </div>
          <div className="pm-grid">
            <label className="field"><span>สินค้าเดิมของลูกค้า (รหัส คั่นด้วย , ใส่ * = ขึ้นต้น)</span><input value={(R.lead_skus || []).join(", ")} onChange={(e) => sub("rules", "lead_skus", list(e.target.value))} placeholder="เช่น MR-HB-*, MR-01" /></label>
            <label className="field"><span>หมวดสินค้าเดิม (คั่นด้วย ,)</span><input value={(R.lead_categories || []).join(", ")} onChange={(e) => sub("rules", "lead_categories", list(e.target.value))} list="pm-cats" /></label>
            <label className="field"><span>เฉพาะพนักงาน (รหัส คั่นด้วย ,)</span><input value={(R.employees || []).join(", ")} onChange={(e) => sub("rules", "employees", list(e.target.value))} placeholder="เว้นว่าง = ทุกคน" /></label>
          </div>
          <div><span className="small muted">วันที่ร่วมโปร</span><Chips options={DOW.map((d, i) => [i, d])} value={R.dows || []} onChange={(x) => sub("rules", "dows", x)} /></div>
          <div><span className="small muted">ประเภทการขาย</span><Chips options={meta.pays.map((p) => [p, p])} value={R.pay_types || []} onChange={(x) => sub("rules", "pay_types", x)} /></div>
          <div className="pm-rows"><span className="small muted">เงื่อนไขจากช่องข้อมูลลีด (เช่น จังหวัด ช่องทาง ยอดเดิม)</span>
            {fields.map((f, i) => <div key={i}>
              <select value={f.key} onChange={(e) => sub("rules", "fields", fields.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))} aria-label="ช่องข้อมูล">{meta.fields.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select>
              <select value={f.op} onChange={(e) => sub("rules", "fields", fields.map((x, j) => (j === i ? { ...x, op: e.target.value } : x)))} aria-label="เงื่อนไข">{Object.entries(OPS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              <input value={f.value || ""} disabled={["empty", "notempty"].includes(f.op)} onChange={(e) => sub("rules", "fields", fields.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} aria-label="ค่า" />
              <button type="button" className="icon-btn" aria-label="ลบเงื่อนไข" onClick={() => sub("rules", "fields", fields.filter((_, j) => j !== i))}><X size={14} /></button></div>)}
            <div><button type="button" className="btn-ghost small" onClick={() => sub("rules", "fields", [...fields, { key: meta.fields[0]?.key || "", op: "eq", value: "" }])}><Plus size={13} /> เพิ่มเงื่อนไขช่องข้อมูล</button></div>
          </div>
        </section>

        <section className="pm-sec"><h4>3. เงื่อนไขการซื้อและสิทธิ์ที่ได้</h4>
          <div><b className="small">{v.kind === "set" ? "สินค้าในเซ็ต (อย่างน้อย 2) และจำนวนต่อชุด" : "สินค้าที่ร่วมโปร (เว้นว่าง = ทุกสินค้า · พิมพ์รหัสตามด้วย * = ทุกรหัสที่ขึ้นต้นแบบนี้)"}</b>
            <ItemRows items={v.items || []} onChange={(x) => set("items", x)} qtyLabel={v.kind === "set" ? "จำนวนต่อชุด" : "จำนวน"} />
            <ItemPicker supabase={supabase} onPick={(s) => set("items", [...(v.items || []), { sku: s.sku, name: s.name, qty: 1 }])} /></div>
          <div className="pm-grid">
            {v.kind === "set" && <NumF label="ราคาเซ็ต (บาท/ชุด)" value={v.price} onChange={(x) => set("price", x)} step="0.01" hint="ส่วนลด = ราคาปกติ − ราคาเซ็ต" />}
            <NumF label="ซื้อขั้นต่ำ (ชิ้น)" value={C.min_qty} onChange={(x) => sub("cond", "min_qty", x)} />
            <NumF label="ซื้อขั้นต่ำ (บาท)" value={C.min_amount} onChange={(x) => sub("cond", "min_amount", x)} step="0.01" />
            <label className="field"><span>เฉพาะหมวดสินค้า (คั่นด้วย ,)</span><input value={(C.categories || []).join(", ")} onChange={(e) => sub("cond", "categories", list(e.target.value))} list="pm-cats" /></label>
            {v.kind === "percent" && <><NumF label="ลด (%)" value={B.pct} onChange={(x) => sub("benefit", "pct", x)} step="0.01" /><NumF label="ลดสูงสุด (บาท)" value={B.max_baht} onChange={(x) => sub("benefit", "max_baht", x)} hint="เว้นว่าง = ไม่จำกัด" /></>}
            {(v.kind === "baht" || v.kind === "gift") && <label className="field"><span>ให้สิทธิ์</span><select value={B.per || "order"} onChange={(e) => sub("benefit", "per", e.target.value)}><option value="order">ครั้งเดียวต่อออเดอร์</option><option value="set">ทุกครั้งที่ครบขั้นต่ำ (ชิ้น)</option></select></label>}
            {v.kind === "baht" && <NumF label="ลด (บาท)" value={B.amount} onChange={(x) => sub("benefit", "amount", x)} step="0.01" />}
            {v.kind === "bxgy" && <><NumF label="ซื้อ (ชิ้น)" value={B.buy} onChange={(x) => sub("benefit", "buy", x)} /><NumF label="แถม/ลด (ชิ้น)" value={B.get} onChange={(x) => sub("benefit", "get", x)} />
              <NumF label="ชิ้นที่แถมลด (%)" value={B.get_pct} onChange={(x) => sub("benefit", "get_pct", x)} hint="100 = ฟรี" /></>}
          </div>
          {v.kind === "gift" && <div><b className="small">ของแถม (ต่อสิทธิ์)</b><ItemRows items={B.gifts || []} onChange={(x) => sub("benefit", "gifts", x)} />
            <ItemPicker supabase={supabase} placeholder="ค้นหาของแถม" onPick={(s) => sub("benefit", "gifts", [...(B.gifts || []), { sku: s.sku, name: s.name, qty: 1 }])} /></div>}
          {v.kind === "tier" && <div className="pm-rows"><b className="small">ราคาขั้นบันได (ซื้อกี่ชิ้น ราคารวมเท่าไร)</b>
            {(B.tiers || []).map((t, i) => <div key={i} style={{ gridTemplateColumns: "1fr 1fr auto" }}>
              <input type="number" min="1" value={t.qty} placeholder="จำนวนชิ้น" aria-label="จำนวนชิ้น" onChange={(e) => sub("benefit", "tiers", B.tiers.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} />
              <input type="number" min="0" step="0.01" value={t.total} placeholder="ราคารวม" aria-label="ราคารวม" onChange={(e) => sub("benefit", "tiers", B.tiers.map((x, j) => (j === i ? { ...x, total: e.target.value } : x)))} />
              <button type="button" className="icon-btn" aria-label="ลบขั้น" onClick={() => sub("benefit", "tiers", B.tiers.filter((_, j) => j !== i))}><X size={14} /></button></div>)}
            <div><button type="button" className="btn-ghost small" onClick={() => sub("benefit", "tiers", [...(B.tiers || []), { qty: "", total: "" }])}><Plus size={13} /> เพิ่มขั้น</button></div></div>}
        </section>

        <section className="pm-sec"><h4>4. การใช้ร่วมและขีดจำกัด</h4>
          <div className="pm-grid">
            <label className="field" style={{ alignSelf: "end" }}><span><input type="checkbox" checked={!!v.stackable} onChange={(e) => set("stackable", e.target.checked)} /> ใช้ร่วมกับโปรอื่นได้</span></label>
            <NumF label="ลำดับคำนวณ (น้อย = ก่อน)" value={v.priority} onChange={(x) => set("priority", x)} />
            <NumF label="ใช้ได้สูงสุดต่อออเดอร์ (ครั้ง)" value={v.max_per_order} onChange={(x) => set("max_per_order", x)} hint="เว้นว่าง = ไม่จำกัด" />
            <NumF label="จำนวนสิทธิ์ทั้งหมด (ออเดอร์)" value={v.quota} onChange={(x) => set("quota", x)} hint="เว้นว่าง = ไม่จำกัด" />
            <NumF label="สิทธิ์ต่อพนักงาน (ออเดอร์)" value={v.quota_per_emp} onChange={(x) => set("quota_per_emp", x)} hint="เว้นว่าง = ไม่จำกัด" />
          </div>
        </section>
        <datalist id="pm-cats">{meta.cats.map((c) => <option key={c} value={c} />)}</datalist>
        {err && <div className="banner-error">{err}</div>}
        <div className="modal-actions">{v.id && <button className="btn-ghost" style={{ marginRight: "auto", color: "#B42318" }} onClick={del}><Trash2 size={14} /> ลบ</button>}
          <button className="btn-ghost" onClick={onClose}>ยกเลิก</button><button className="btn-primary" disabled={busy} onClick={save}><Save size={15} /> บันทึก</button></div>
      </div>
    </Modal>
  );
}

// ---------- รายงานผลของโปร ----------
const firstOfMonth = () => todayIso().slice(0, 8) + "01";
function PromoReport({ supabase, promos, teams }) {
  const [from, setFrom] = useState(firstOfMonth()); const [to, setTo] = useState(todayIso());
  const [rows, setRows] = useState(null); const [err, setErr] = useState("");
  const [by, setBy] = useState("promo"); const [team, setTeam] = useState(""); const [emp, setEmp] = useState(""); const [pid, setPid] = useState(""); const [onlyPromo, setOnlyPromo] = useState(false);
  useEffect(() => { setRows(null); supabase.rpc("promo_report", { p_from: from, p_to: to }).then(({ data, error }) => (error ? setErr(errText(error)) : (setErr(""), setRows(data || [])))); }, [from, to]);
  const emps = useMemo(() => [...new Map((rows || []).map((r) => [r.employee_id, `${r.emp_code} ${r.nickname || ""}`])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [rows]);
  const f = useMemo(() => (rows || []).filter((r) => (!team || r.team === team) && (!emp || r.employee_id === emp) && (!pid || (r.promo_ids || []).includes(pid)) && (!onlyPromo || (r.promo_ids || []).length)), [rows, team, emp, pid, onlyPromo]);
  const groups = useMemo(() => {
    const m = new Map(), add = (k, label, r, disc) => {
      const g = m.get(k) || { k, label, orders: 0, units: 0, gift_units: 0, subtotal: 0, discount: 0, total: 0, people: new Set() };
      g.orders += 1; g.units += +r.units || 0; g.gift_units += +r.gift_units || 0; g.subtotal += +r.subtotal || 0; g.discount += disc; g.total += +r.total || 0; g.people.add(r.employee_id); m.set(k, g);
    };
    for (const r of f) {
      if (by === "promo") { const d = r.promo_detail || []; if (!d.length) add("-", "ไม่ใช้โปร", r, 0); d.forEach((x) => (!pid || x.promo_id === pid) && add(x.promo_id, x.name + (x.code ? ` (${x.code})` : ""), r, +x.discount || 0)); }
      else if (by === "person") add(r.employee_id, `${r.emp_code} ${r.nickname || ""}`, r, +r.discount || 0);
      else if (by === "team") add(r.team || "-", "ทีม " + (r.team || "-"), r, +r.discount || 0);
      else add(r.day, r.day, r, +r.discount || 0);
    }
    return [...m.values()].map((g) => ({ ...g, people: g.people.size, aov: g.orders ? g.total / g.orders : 0, disc_pct: g.subtotal ? (g.discount / g.subtotal) * 100 : 0 }));
  }, [f, by, pid]);
  if (err) return <div className="banner-error">{err}</div>;
  const tot = f.reduce((a, r) => ({ o: a.o + 1, p: a.p + ((r.promo_ids || []).length ? 1 : 0), s: a.s + +r.total, d: a.d + +r.discount, u: a.u + +r.units, g: a.g + +r.gift_units }), { o: 0, p: 0, s: 0, d: 0, u: 0, g: 0 });
  const cols = [
    { key: "label", label: { promo: "โปร", person: "พนักงาน", team: "ทีม", day: "วันที่" }[by] },
    { key: "orders", label: "ออเดอร์", num: true, render: (g) => thb(g.orders) },
    ...(by !== "person" ? [{ key: "people", label: "คนขาย", num: true }] : []),
    { key: "units", label: "ชิ้นที่ขาย", num: true, render: (g) => thb(g.units) },
    { key: "gift_units", label: "ของแถม (ชิ้น)", num: true, render: (g) => thb(g.gift_units) },
    { key: "subtotal", label: "ยอดก่อนลด", num: true, render: (g) => "฿" + thb(g.subtotal) },
    { key: "discount", label: "ส่วนลด", num: true, render: (g) => "฿" + thb(g.discount) },
    { key: "disc_pct", label: "% ลด", num: true, render: (g) => g.disc_pct.toFixed(1) + "%" },
    { key: "total", label: "ยอดสุทธิ", num: true, render: (g) => <b>฿{thb(g.total)}</b> },
    { key: "aov", label: "เฉลี่ย/ออเดอร์", num: true, render: (g) => "฿" + thb(Math.round(g.aov)) },
  ];
  const chart = [...groups].sort((a, b) => (by === "day" ? a.k.localeCompare(b.k) : b.total - a.total)).slice(0, by === "day" ? 62 : 12);
  const exp = () => downloadXlsx(`promo-report-${from}-${to}.xlsx`, [
    { name: "สรุป", aoa: [cols.map((c) => c.label), ...groups.map((g) => cols.map((c) => (typeof g[c.key] === "number" ? Math.round(g[c.key] * 100) / 100 : g[c.key])))] },
    { name: "รายออเดอร์", aoa: [["วันที่", "JST", "ประเภท", "พนักงาน", "ทีม", "รอบ", "โปร", "ชิ้น", "แถม", "ก่อนลด", "ส่วนลด", "สุทธิ"],
      ...f.map((r) => [r.day, r.jst_order, r.pay_type, `${r.emp_code} ${r.nickname || ""}`, r.team, r.round_no, (r.promo_detail || []).map((d) => d.code || d.name).join(" + "), +r.units, +r.gift_units, +r.subtotal, +r.discount, +r.total])] }]);
  return (
    <div className="sx-stack">
      <div className="stk-sec" style={{ flexWrap: "wrap" }}>
        <label className="field"><span>ตั้งแต่</span><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="field"><span>ถึง</span><input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
        <label className="field"><span>ทีม</span><select value={team} onChange={(e) => setTeam(e.target.value)}><option value="">ทุกทีม</option>{teams.map((t) => <option key={t.code} value={t.code}>{t.code}</option>)}</select></label>
        <label className="field"><span>พนักงาน</span><select value={emp} onChange={(e) => setEmp(e.target.value)}><option value="">ทุกคน</option>{emps.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></label>
        <label className="field"><span>โปร</span><select value={pid} onChange={(e) => setPid(e.target.value)}><option value="">ทุกโปร</option>{promos.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className="small" style={{ alignSelf: "end" }}><input type="checkbox" checked={onlyPromo} onChange={(e) => setOnlyPromo(e.target.checked)} /> เฉพาะออเดอร์ที่ใช้โปร</label>
        <button className="btn-secondary" style={{ alignSelf: "end" }} disabled={!f.length} onClick={exp}><Download size={14} /> ส่งออก Excel</button>
      </div>
      {!rows ? <p className="muted">กำลังโหลด…</p> : <>
        <div className="sx-tiles">
          <div className="sx-tile"><span>ออเดอร์ทั้งหมด</span><b>{thb(tot.o)}</b><small>ในช่วงที่เลือก</small></div>
          <div className="sx-tile"><span>ออเดอร์ที่ใช้โปร</span><b>{thb(tot.p)}</b><small>{tot.o ? ((tot.p / tot.o) * 100).toFixed(0) : 0}% ของออเดอร์</small></div>
          <div className="sx-tile"><span>ยอดสุทธิ</span><b>฿{thb(tot.s)}</b><small>เฉลี่ย ฿{thb(tot.o ? Math.round(tot.s / tot.o) : 0)}/ออเดอร์</small></div>
          <div className="sx-tile"><span>ส่วนลดที่ให้</span><b>฿{thb(tot.d)}</b><small>{tot.s + tot.d ? ((tot.d / (tot.s + tot.d)) * 100).toFixed(1) : 0}% ของยอดก่อนลด</small></div>
          <div className="sx-tile"><span>ชิ้นที่ขาย / แถม</span><b>{thb(tot.u)} / {thb(tot.g)}</b><small>ชิ้น</small></div>
        </div>
        <div className="card"><div className="stk-sec" style={{ padding: 0 }}><h4>ยอดสุทธิแยกตาม</h4><Seg value={by} onChange={setBy} options={[["promo", "โปร"], ["person", "พนักงาน"], ["team", "ทีม"], ["day", "วัน"]].map(([value, label]) => ({ value, label }))} /></div>
          <ResponsiveContainer width="100%" height={240}><BarChart data={chart} margin={{ left: 10, right: 10, bottom: 30 }}>
            <CartesianGrid stroke="#EEF0F3" vertical={false} /><XAxis dataKey="label" tick={{ fontSize: 11 }} interval={0} angle={by === "day" ? -45 : -20} textAnchor="end" height={60} />
            <YAxis tick={{ fontSize: 11 }} tickFormatter={(x) => thb(x)} /><Tooltip formatter={(x, n) => ["฿" + thb(Math.round(x)), n === "total" ? "ยอดสุทธิ" : "ส่วนลด"]} />
            <Bar dataKey="total" stackId="a" fill="#2E90FA" isAnimationActive={false} /><Bar dataKey="discount" stackId="a" fill="#FDB022" isAnimationActive={false} radius={[4, 4, 0, 0]} />
          </BarChart></ResponsiveContainer></div>
        <div className="card no-pad"><SortTable columns={cols} rows={groups} rowKey={(g) => g.k} initialSort={{ key: by === "day" ? "label" : "total", dir: by === "day" ? 1 : -1 }} emptyText="ไม่มีออเดอร์ในช่วงนี้" minWidth={900} /></div>
      </>}
    </div>
  );
}

export default function Promotions({ supabase, canEdit = false }) {
  const [list, setList] = useState(null);
  const [edit, setEdit] = useState(null);
  const [tab, setTab] = useState("list");
  const [q, setQ] = useState(""); const [kind, setKind] = useState(""); const [st, setSt] = useState(""); const [team, setTeam] = useState("");
  const [meta, setMeta] = useState({ teams: [], pays: [], fields: [], cats: [] });
  const load = () => supabase.rpc("promo_list", { p_all: canEdit }).then(({ data }) => setList(data || []));
  useEffect(() => { load(); }, []);
  useEffect(() => {
    if (!canEdit) return;
    Promise.all([supabase.from("teams").select("code,name").order("sort_order").order("code"),
      supabase.from("lead_field_options").select("label,flags").eq("field_key", "last").is("archived_at", null).order("sort_order"),
      supabase.from("lead_fields").select("key,label").is("archived_at", null).order("sort_order"),
      supabase.from("product_stock").select("category").not("category", "is", null).limit(5000)])
      .then(([t, o, fl, c]) => setMeta({ teams: t.data || [], pays: (o.data || []).filter((x) => x.flags?.needs_order).map((x) => x.label), fields: fl.data || [], cats: [...new Set((c.data || []).map((x) => x.category))].sort() }));
  }, [canEdit]);
  const rows = useMemo(() => (list || []).filter((p) => (!kind || p.kind === kind) && (!st || stOf(p) === st) && (!team || !(p.rules?.teams || []).length || p.rules.teams.includes(team))
    && (!q || `${p.name} ${p.code || ""} ${p.description || ""} ${(p.items || []).map((i) => i.sku + " " + i.name).join(" ")}`.toLowerCase().includes(q.toLowerCase()))), [list, q, kind, st, team]);
  if (!list) return <p className="muted">กำลังโหลด…</p>;
  const live = list.filter((p) => p.live);
  if (!canEdit) return (
    <div className="sx-stack">
      <div className="sx-tiles">
        <div className="sx-tile"><span>โปรที่ใช้ได้วันนี้</span><b>{live.length}</b><small>ระบบแนะนำโปรที่ตรงกับลีดให้ตอนเปิดลีด</small></div>
        {Object.entries(KINDS).filter(([k]) => live.some((p) => p.kind === k)).slice(0, 4).map(([k, x]) => <div key={k} className="sx-tile"><span>{x.label}</span><b>{live.filter((p) => p.kind === k).length}</b><small>{x.hint}</small></div>)}
      </div>
      {!live.length ? <div className="card empty-card"><Gift size={22} /><p>ยังไม่มีโปรโมชั่นที่ใช้ได้</p></div>
        : <div className="promo-grid">{live.map((p) => (
          <div key={p.id} className="card promo-card">
            <div className="promo-h"><span className={"promo-kind k-" + p.kind}>{KINDS[p.kind]?.label}</span><span className="muted small">{dTxt(p)}</span></div>
            <b className="promo-name">{p.name}{p.code ? <span className="mono small muted"> · {p.code}</span> : null}</b>
            <b className="promo-price">{benefitText(p)}</b>
            <p className="small muted" style={{ margin: 0 }}>ใช้กับ: {ruleText(p)}{!p.stackable ? " · ใช้ร่วมกับโปรอื่นไม่ได้" : ""}</p>
            {p.description && <p className="small">{p.description}</p>}
          </div>))}</div>}
    </div>
  );
  const cols = [
    { key: "name", label: "โปร", render: (p) => <><b>{p.name}</b>{p.code && <div className="mono small muted">{p.code}</div>}</> },
    { key: "kind", label: "ประเภท", value: (p) => KINDS[p.kind]?.label || p.kind },
    { key: "benefit", label: "สิทธิ์ที่ได้", value: (p) => benefitText(p), render: (p) => <span className="small">{benefitText(p)}</span> },
    { key: "rules", label: "ใช้กับ", value: (p) => ruleText(p), render: (p) => <span className="small muted">{ruleText(p)}</span> },
    { key: "period", label: "ช่วงเวลา", value: (p) => p.starts || "", render: (p) => <span className="small">{dTxt(p)}</span> },
    { key: "priority", label: "ลำดับ", num: true },
    { key: "used", label: "ใช้แล้ว (ออเดอร์)", num: true, render: (p) => `${thb(p.used || 0)}${p.quota ? ` / ${thb(p.quota)}` : ""}` },
    { key: "status", label: "สถานะ", value: (p) => ["live", "soon", "expired", "off"].indexOf(stOf(p)), render: (p) => <span style={{ color: ST[stOf(p)][1], fontWeight: 600 }} className="small">{ST[stOf(p)][0]}</span> },
  ];
  const byKind = Object.keys(KINDS).map((k) => ({ name: KINDS[k].label, n: list.filter((p) => p.kind === k).length, used: list.filter((p) => p.kind === k).reduce((a, p) => a + (p.used || 0), 0) })).filter((x) => x.n);
  return (
    <div className="sx-stack">
      <div className="stk-head"><Seg value={tab} onChange={setTab} options={[{ value: "list", label: "จัดการโปร" }, { value: "report", label: "ผลของโปร" }]} />
        {tab === "list" && <button className="btn-primary" onClick={() => setEdit(blank())}><Plus size={15} /> เพิ่มโปรโมชั่น</button>}</div>
      {tab === "report" ? <PromoReport supabase={supabase} promos={list} teams={meta.teams} /> : <>
        <div className="stk-top">
          <div className="sx-tiles">
            {["live", "soon", "expired", "off"].map((k) => <button key={k} type="button" className={"sx-tile stk-tile" + (st === k ? " on" : "")} onClick={() => setSt(st === k ? "" : k)}>
              <span>{ST[k][0]}</span><b style={{ color: ST[k][1] }}>{list.filter((p) => stOf(p) === k).length}</b><small>กดเพื่อกรองตาราง</small></button>)}
            <div className="sx-tile"><span>ออเดอร์ที่ใช้โปร</span><b>{thb(list.reduce((a, p) => a + (p.used || 0), 0))}</b><small>รวมทุกโปร</small></div>
          </div>
          <div className="card"><h4>โปรแต่ละประเภท (จำนวนโปร / ออเดอร์ที่ใช้)</h4>
            <ResponsiveContainer width="100%" height={150}><BarChart data={byKind} layout="vertical" margin={{ left: 10, right: 20 }}>
              <CartesianGrid stroke="#EEF0F3" horizontal={false} /><XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} /><YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} width={100} />
              <Tooltip /><Bar dataKey="n" name="โปร" fill="#2E90FA" isAnimationActive={false} maxBarSize={14} /><Bar dataKey="used" name="ออเดอร์ที่ใช้" fill="#12B76A" isAnimationActive={false} maxBarSize={14} />
            </BarChart></ResponsiveContainer></div>
        </div>
        <div className="card no-pad"><div className="stk-sec">
          <label className="stk-search"><Search size={14} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาชื่อ รหัสโปร หรือสินค้า" aria-label="ค้นหาโปร" /></label>
          <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="กรองประเภท"><option value="">ทุกประเภท</option>{Object.entries(KINDS).map(([k, x]) => <option key={k} value={k}>{x.label}</option>)}</select>
          <select value={st} onChange={(e) => setSt(e.target.value)} aria-label="กรองสถานะ"><option value="">ทุกสถานะ</option>{Object.entries(ST).map(([k, x]) => <option key={k} value={k}>{x[0]}</option>)}</select>
          <select value={team} onChange={(e) => setTeam(e.target.value)} aria-label="กรองทีม"><option value="">ทุกทีม</option>{meta.teams.map((t) => <option key={t.code} value={t.code}>ทีม {t.code}</option>)}</select>
          <span className="muted small">{rows.length} โปร · กดแถวเพื่อแก้</span></div>
          <SortTable columns={cols} rows={rows} rowKey={(p) => p.id} initialSort={{ key: "status", dir: 1 }} onRowClick={(p) => setEdit({ ...p, price: p.price ?? "", starts: p.starts || "", ends: p.ends || "", max_per_order: p.max_per_order ?? "", quota: p.quota ?? "", quota_per_emp: p.quota_per_emp ?? "" })}
            emptyText="ยังไม่มีโปรโมชั่น · กด เพิ่มโปรโมชั่น" minWidth={1000} /></div>
      </>}
      {edit && <PromoModal supabase={supabase} init={edit} meta={meta} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
    </div>
  );
}
