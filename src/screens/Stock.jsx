// สต็อกสินค้า: หน้าสถานะ (สินค้าในลีด + สต็อกทั้งหมด) · การ์ดนำเข้าไฟล์ · ป้าย/รูปที่ใช้ในหน้าลีด
import { useState, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import * as XLSX from "xlsx";
import { Upload, Package, Search, ImageOff, X } from "lucide-react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Cell } from "recharts";
import { errText, thb } from "../lib/helpers";
import { STOCK_STATUS, parseStockAoa } from "../lib/stock";

const fmtN = (v) => (v == null ? "–" : thb(v));
const when = (t) => (t ? new Date(t).toLocaleString("th-TH", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "ยังไม่เคยนำเข้า");

// รูปสินค้า: กดเพื่อดูรูปใหญ่ (Esc หรือกดพื้นหลังเพื่อปิด)
export function StockThumb({ src, size = 40, alt = "" }) {
  const [bad, setBad] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    const k = (e) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    window.addEventListener("keydown", k, true); return () => window.removeEventListener("keydown", k, true);
  }, [open]);
  if (!src || bad) return <span className="stk-thumb empty" style={{ width: size, height: size }} aria-hidden="true"><ImageOff size={size * 0.4} /></span>;
  return (
    <>
      <button type="button" className="stk-thumb-btn" aria-label={`ดูรูป ${alt}`} onClick={(e) => { e.stopPropagation(); setOpen(true); }}>
        <img className="stk-thumb" src={src} alt={alt} width={size} height={size} loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} />
      </button>
      {open && createPortal(
        <div className="stk-lightbox" role="dialog" aria-modal="true" aria-label={alt || "รูปสินค้า"} onClick={(e) => { e.stopPropagation(); setOpen(false); }}>
          <figure onClick={(e) => e.stopPropagation()}>
            <img src={src} alt={alt} referrerPolicy="no-referrer" />
            <figcaption><span>{alt}</span><button type="button" className="btn-ghost" onClick={() => setOpen(false)}><X size={15} /> ปิด</button></figcaption>
          </figure>
        </div>, document.body)}
    </>
  );
}
export function StockBadge({ s, compact = false }) {
  const st = STOCK_STATUS[s?.status || "unknown"];
  return (
    <span className="stk-badge" style={{ color: st[1], background: st[2] }} title={s ? `${s.sku} · ใช้ได้ ${fmtN(s.available)} · ขายได้อีก ${s.days_left ?? "–"} วัน` : "ไม่พบสินค้านี้ในไฟล์สต็อก"}>
      {s ? (compact ? `${st[0]} ${fmtN(s.available)}` : `${st[0]} · ใช้ได้ ${fmtN(s.available)}`) : st[0]}
    </span>
  );
}
// การ์ดสต็อกในหน้าบันทึกผลลีด
export function StockCard({ s, label }) {
  if (!s) return <div className="stk-card muted small"><Package size={15} /> {label}: ไม่พบในไฟล์สต็อก</div>;
  return (
    <div className="stk-card">
      <StockThumb src={s.image} size={64} alt={s.name} />
      <div><span className="muted small">{label}</span><b>{s.name}</b><span className="muted small">{s.sku}</span></div>
      <div className="stk-card-n"><StockBadge s={s} /><span className="small">ขายได้อีก {s.days_left ?? "–"} วัน · ขาย 7 วัน {fmtN(s.sales_7)}</span></div>
    </div>
  );
}

export function StockImport({ supabase, flash, fail, onDone }) {
  const [busy, setBusy] = useState(false);
  const read = async (f) => {
    try {
      const wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
      const res = parseStockAoa(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: "" }));
      if (res.error) { fail(res.error); return; }
      setBusy(true);
      const { data, error } = await supabase.rpc("stock_import", { p_rows: res.rows, p_file: f.name });
      setBusy(false);
      if (error) { fail("นำเข้าไม่สำเร็จ: " + errText(error)); return; }
      flash(`นำเข้าสต็อก ${thb(data.rows)} รายการ (ใหม่ ${data.new})${data.not_in_file ? ` · ไม่อยู่ในไฟล์ล่าสุด ${data.not_in_file}` : ""}`);
      onDone?.();
    } catch (e) { setBusy(false); fail("อ่านไฟล์ไม่สำเร็จ: " + (e.message || e)); }
  };
  return (
    <label className="btn-primary" style={{ cursor: "pointer" }}><Upload size={15} /> {busy ? "กำลังนำเข้า…" : "นำเข้าไฟล์สต็อก"}
      <input type="file" accept=".xlsx,.xls" hidden disabled={busy} onChange={(e) => { const f = e.target.files[0]; e.target.value = ""; f && read(f); }} /></label>
  );
}

export default function StockPage({ supabase, canImport = false, flash = () => {}, fail = () => {}, staff = false }) {
  const [d, setD] = useState(null);
  const [q, setQ] = useState("");
  const [st, setSt] = useState("");
  const [err, setErr] = useState("");
  const load = () => supabase.rpc("stock_overview").then(({ data, error }) => (error ? setErr(errText(error)) : setD(data)));
  useEffect(() => { load(); }, []);
  const all = useMemo(() => (d?.all || []).filter((s) => s.in_latest !== false), [d]);
  const list = useMemo(() => all.filter((s) => (!st || s.status === st) && (!q || `${s.sku} ${s.name}`.toLowerCase().includes(q.toLowerCase()))), [all, q, st]);
  if (err) return <div className="banner-error">{err}</div>;
  if (!d) return <p className="muted">กำลังโหลด…</p>;
  const cnt = (k) => all.filter((s) => s.status === k).length;
  const lead = d.in_leads || [];
  const risk = lead.filter((x) => x.stock && x.stock.status !== "ok" && x.open_leads > 0);
  const chart = ["ok", "low", "out"].map((k) => ({ k, name: STOCK_STATUS[k][0], n: cnt(k) }));
  return (
    <div className="sx-stack">
      <div className="stk-head">
        <span className="muted small">ข้อมูลสต็อก ณ {when(d.updated_at)}{d.file ? ` · ไฟล์ ${d.file}` : ""}</span>
        {canImport && <StockImport supabase={supabase} flash={flash} fail={fail} onDone={load} />}
      </div>
      {!all.length ? <div className="card empty-card"><Package size={22} /><p>ยังไม่มีข้อมูลสต็อก{canImport ? " · กด \"นำเข้าไฟล์สต็อก\" แล้วเลือกไฟล์ SkuInventory จากระบบคลัง" : " · รอหัวหน้านำเข้าไฟล์สต็อก"}</p></div> : <>
        <div className="stk-top">
          <div className="sx-tiles">
            <div className="sx-tile"><span>สินค้าทั้งหมด</span><b>{thb(all.length)}</b><small>รายการในไฟล์ล่าสุด</small></div>
            {["ok", "low", "out"].map((k) => <button key={k} type="button" className={"sx-tile stk-tile" + (st === k ? " on" : "")} onClick={() => setSt(st === k ? "" : k)}>
              <span>{STOCK_STATUS[k][0]}</span><b style={{ color: STOCK_STATUS[k][1] }}>{thb(cnt(k))}</b><small>กดเพื่อกรองตารางด้านล่าง</small></button>)}
          </div>
          <div className="card"><h4>สถานะสต็อก</h4>
            <ResponsiveContainer width="100%" height={150}><BarChart data={chart} layout="vertical" margin={{ left: 10, right: 20 }}>
              <CartesianGrid stroke="#EEF0F3" horizontal={false} /><XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} /><YAxis type="category" dataKey="name" tick={{ fontSize: 12 }} width={70} />
              <Tooltip formatter={(v) => [`${thb(v)} รายการ`, "จำนวน"]} cursor={{ fill: "#F2F4F7" }} />
              <Bar dataKey="n" isAnimationActive={false} radius={[0, 4, 4, 0]} maxBarSize={26}>{chart.map((c) => <Cell key={c.k} fill={STOCK_STATUS[c.k][1]} />)}</Bar>
            </BarChart></ResponsiveContainer></div>
        </div>
        {risk.length > 0 && <div className="banner-warn">สินค้าในลีดที่ใกล้หมดหรือหมด {risk.length} รายการ ({risk.reduce((x, r) => x + r.open_leads, 0)} ลีดที่ยังเปิดอยู่) · ควรเลือกเสนอสินค้าอื่นแทน</div>}
      </>}
      <div className="card no-pad"><div className="stk-sec"><h4>สินค้าในลีด{staff ? "ของฉัน" : ""}</h4><span className="muted small">สินค้าในลีดที่ยังเปิดอยู่ หรือขายได้ใน 30 วัน · เรียงตามจำนวนลีด</span></div>
        <div className="preview-scroll"><table className="rp-tbl stk-tbl"><thead><tr><th></th><th>สินค้า</th><th className="num">ลีดที่เปิดอยู่</th>{!staff && <th className="num">ขายได้ 30 วัน</th>}<th className="num">ใช้ได้</th><th className="num">ขายได้อีก (วัน)</th><th>สถานะ</th></tr></thead>
          <tbody>{lead.length ? lead.map((x) => (
            <tr key={x.code}><td><StockThumb src={x.stock?.image} alt={x.product} /></td><td><b>{x.product}</b><div className="muted small mono">{x.code}</div></td>
              <td className="num">{thb(staff ? x.mine : x.open_leads)}</td>{!staff && <td className="num">{thb(x.sold_30)}</td>}
              <td className="num">{fmtN(x.stock?.available)}</td><td className="num">{x.stock?.days_left ?? "–"}</td><td><StockBadge s={x.stock} /></td></tr>))
            : <tr><td colSpan={7} className="muted">ยังไม่มีลีดที่ระบุรหัสสินค้า</td></tr>}</tbody></table></div></div>
      {all.length > 0 && <div className="card no-pad"><div className="stk-sec"><h4>สต็อกทั้งหมด</h4>
        <label className="stk-search"><Search size={14} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหารหัสหรือชื่อสินค้า" aria-label="ค้นหาสินค้า" /></label>
        <select value={st} onChange={(e) => setSt(e.target.value)} aria-label="กรองสถานะ"><option value="">ทุกสถานะ</option>{["ok", "low", "out"].map((k) => <option key={k} value={k}>{STOCK_STATUS[k][0]}</option>)}</select>
        <span className="muted small">{thb(list.length)} รายการ</span></div>
        <div className="preview-scroll"><table className="rp-tbl stk-tbl"><thead><tr><th></th><th>สินค้า</th><th className="num">คงคลัง</th><th className="num">ล็อค/รอส่ง</th><th className="num">ใช้ได้</th><th className="num">ขาย 7 วัน</th><th className="num">ขาย 30 วัน</th><th className="num">ขายได้อีก (วัน)</th><th className="num">กำลังสั่งซื้อ</th><th>สถานะ</th></tr></thead>
          <tbody>{list.slice(0, 500).map((s) => (
            <tr key={s.sku}><td><StockThumb src={s.image} alt={s.name} /></td><td><b>{s.name}</b><div className="muted small mono">{s.sku}</div></td>
              <td className="num">{fmtN(s.on_hand)}</td><td className="num">{fmtN((s.locked || 0) + (s.pending || 0))}</td><td className="num"><b>{fmtN(s.available)}</b></td>
              <td className="num">{fmtN(s.sales_7)}</td><td className="num">{fmtN(s.sales_30)}</td><td className="num">{s.days_left ?? "–"}</td><td className="num">{fmtN(s.incoming)}</td><td><StockBadge s={s} /></td></tr>))}</tbody></table>
          {list.length > 500 && <p className="muted small" style={{ padding: 10 }}>แสดง 500 รายการแรก · พิมพ์ค้นหาเพื่อหาสินค้าที่ต้องการ</p>}</div></div>}
    </div>
  );
}
