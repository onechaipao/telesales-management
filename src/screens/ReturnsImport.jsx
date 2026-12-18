// นำเข้าข้อมูลตีกลับรายวันจาก BC (การ์ดในหน้า นำเข้าข้อมูล) · v1.33.1 เอาการ์ดรายเดือนแบบเดิมออก (ข้อมูลรายเดือนเดิมยังอยู่)
import { useState, useMemo, useEffect } from "react";
import { findHeader, statusSummary, aggregate, ROLE_LABEL } from "../lib/bcReturns";
import * as XLSX from "xlsx";
import { Upload } from "lucide-react";
import { errText } from "../lib/helpers";

// ---- v1.33.0 นำเข้าตีกลับรายวัน: ไฟล์ Sales Lines จาก BC (Open in Excel) ----
const COL_LABEL = { docType: "Document Type", docNo: "Document No.", orderDate: "Order Date (วันที่นับ)", status: "Order Management Status", emp: "รหัสพนักงานขาย", amount: "ยอดเงิน (รวม VAT)", reason: "สาเหตุ / หมายเหตุ (ถ้ามี)", shipDate: "วันที่จัดส่ง (ถ้ามี)", extDoc: "External Document No. (ถ้ามี)" };
export function ReturnsDailyImport({ supabase, flash, fail }) {
  const [aoa, setAoa] = useState(null);
  const [H, setH] = useState(null);
  const [sts, setSts] = useState([]);
  const [dmy, setDmy] = useState(true);
  const [busy, setBusy] = useState(false);
  const [known, setKnown] = useState(null);
  const [rng, setRng] = useState({ from: "", to: "" });
  useEffect(() => { supabase.from("employees").select("emp_code").then(({ data }) => setKnown(new Set((data || []).map((x) => String(x.emp_code || "").toUpperCase())))); }, [supabase]);
  const read = async (f) => {
    const wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
    const a = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: "", raw: true });
    const h = findHeader(a);
    if (!h) { fail("ไม่พบหัวคอลัมน์ Document No. / Order Date / Order Management Status ในไฟล์นี้"); return; }
    setAoa(a); setH(h); setSts(statusSummary(a, h));
  };
  const setCol = (k, v) => { const h = { ...H, idx: { ...H.idx, [k]: +v } }; setH(h); if (k === "status" || k === "docNo") setSts(statusSummary(aoa, h)); };
  const agg = useMemo(() => (aoa && H ? aggregate(aoa, H, { roles: new Map(sts.map((s) => [s.status, s.role])), dmy, known }) : null), [aoa, H, sts, dmy, known]);
  useEffect(() => { setRng({ from: agg?.from || "", to: agg?.to || "" }); }, [agg?.from, agg?.to]);
  const unk = useMemo(() => new Set((agg?.unknown || []).map((u) => u.emp)), [agg]);
  const byEmp = useMemo(() => { const m = new Map(); for (const r of agg?.rows || []) { const o = m.get(r.emp_code) || { emp: r.emp_code, sold: 0, ret: 0, sa: 0, ra: 0, pe: 0, pa: 0, ca: 0, cn: 0 }; o.sold += r.sold_orders; o.ret += r.returned_orders; o.sa += r.sold_amount; o.ra += r.returned_amount; o.pe += r.pending_orders; o.pa += r.pending_amount; o.cn += r.cancelled_orders; o.ca += r.cancelled_amount; m.set(r.emp_code, o); } return [...m.values()].sort((a, b) => b.sold - a.sold); }, [agg]);
  const setRole = (s, role) => setSts((xs) => xs.map((x) => (x.status === s ? { ...x, role } : x)));
  const tot = useMemo(() => byEmp.filter((r) => !unk.has(r.emp)).reduce((t, r) => ({ sold: t.sold + r.sold, ret: t.ret + r.ret, sa: t.sa + r.sa, ra: t.ra + r.ra, pe: t.pe + r.pe, pa: t.pa + r.pa, cn: t.cn + r.cn, ca: t.ca + r.ca }), { sold: 0, ret: 0, sa: 0, ra: 0, pe: 0, pa: 0, cn: 0, ca: 0 }), [byEmp, unk]);
  const rngOk = rng.from && rng.to && rng.from <= (agg?.from || rng.from) && rng.to >= (agg?.to || rng.to);
  const pc = (a, b) => (b ? ((a / b) * 100).toFixed(1) + "%" : "–"); const bt = (v) => Math.round(v).toLocaleString();
  const commit = async () => {
    // รายออเดอร์ (เลขออเดอร์ · สถานะ) ส่งพร้อมกัน · ไฟล์ใหญ่แบ่งส่งทีละ 4,000 ใบ
    const ords = agg.orders.filter((r) => !unk.has(r.emp_code) && r.d >= rng.from && r.d <= rng.to); const N = 4000;
    setBusy(true); const { data, error } = await supabase.rpc("returns_daily_import", { p_from: rng.from, p_to: rng.to, p_rows: agg.rows.filter((r) => !unk.has(r.emp_code)), p_dates: agg.ret_dates.filter((r) => !unk.has(r.emp_code)), p_orders: ords.slice(0, N) });
    if (error) { setBusy(false); fail("นำเข้าไม่สำเร็จ: " + errText(error)); return; }
    for (let i = N; i < ords.length; i += N) {
      const { error: e2 } = await supabase.rpc("bc_orders_append", { p_from: rng.from, p_to: rng.to, p_rows: ords.slice(i, i + N) });
      if (e2) { setBusy(false); fail(`ตัวเลขรวมนำเข้าแล้ว แต่รายออเดอร์ส่งไม่ครบ (${i} จาก ${ords.length} ใบ) กรุณานำเข้าไฟล์นี้ใหม่: ` + errText(e2)); return; }
    }
    setBusy(false);
    const ms = (data.months_synced || []).map((m) => String(m).slice(0, 7));
    flash(`นำเข้าแล้ว ${data.saved} แถว · ${ords.length} ออเดอร์ (${rng.from} ถึง ${rng.to}) · เลขออเดอร์จากคอลัมน์ ${agg.orderNoCol ? `${agg.orderNoCol.header}${agg.orderNoCol.sample[0] ? ` เช่น ${agg.orderNoCol.sample[0]}` : ""}` : "Document No. (ไฟล์ไม่มี External Document No.)"} · แทนที่เฉพาะทีม ${(data.teams || []).join(", ")}${ms.length ? ` · ข้อมูลครบทั้งเดือน ${ms.join(", ")} จึงอัปเดตตีกลับรายเดือนด้วย` : " · ยังไม่ครบทั้งเดือน ตีกลับรายเดือนเดิมยังไม่ถูกเปลี่ยน"}`); setAoa(null); setH(null);
  };
  return (
    <div className="card"><h4>นำเข้าตีกลับรายวันจาก BC (ไฟล์ Sales Lines)</h4>
      <p className="muted small">ไฟล์ต้องมีทั้งเอกสาร Order และใบ SR (Return Order): เปิดวิว "TSM ตีกลับรายวัน" ในหน้า Sales Lines ของ BC → แท็บ Analysis (ปิด Pivot) → ตั้งช่วง Order Date → Share → Open in Excel แล้วอัปโหลดที่นี่ · นับออเดอร์เฉพาะ Document Type = Order · ใบ SR (Return Order) ไม่นับเป็นออเดอร์ ใช้แค่ Posting Date เป็นวันที่ตีกลับ จับคู่ด้วย Platform Order No. · เลขเอกสารไม่ซ้ำ + Amount Including VAT ต่อวันที่สั่งซื้อต่อพนักงาน (รหัสจาก Dim Salesperson Name) · Delivered = ส่งสำเร็จ · Return = ตีกลับ · Cancelled = ยกเลิก · Question = อยู่ระหว่างขนส่ง (สองสถานะนี้แยกแสดง ไม่อยู่ในตัวหารตีกลับ) · อัตราตีกลับ = ตีกลับ ÷ (ส่งสำเร็จ + ตีกลับ) · ออเดอร์ที่มีคนขาย 2 คน นับให้ทั้งสองคน ตามบรรทัดของแต่ละคน · บรรทัดที่ยกเลิกไม่นับเป็นยอดขาย · นำเข้าซ้ำ = แทนที่ทุกวันในช่วงที่เลือก เฉพาะทีมที่อยู่ในไฟล์ · รวมเป็นตีกลับรายเดือนเฉพาะเดือนที่นำเข้ารายวันครบทุกวัน · EXP ตีกลับของยอดขายเดือนใด นับเฉพาะตีกลับที่ใบ SR ลงวันที่ไม่เกินสิ้นเดือนถัดไป และให้ในวันที่ 1 ของเดือนถัดจากนั้น</p>
      <label className="btn-secondary" style={{ cursor: "pointer", display: "inline-flex", gap: 6, alignItems: "center" }}><Upload size={15} /> เลือกไฟล์ Sales Lines<input type="file" accept=".xlsx,.xls,.csv" hidden onChange={(e) => e.target.files[0] && read(e.target.files[0])} /></label>
      {H && agg && <>
        <div className="grid-2" style={{ marginTop: 10 }}>
          <div><b className="small">คอลัมน์ที่ใช้ (เปลี่ยนได้)</b>
            {Object.entries(COL_LABEL).map(([k, l]) => <div key={k} className="small" style={{ display: "flex", gap: 8, alignItems: "center", margin: "4px 0" }}><span style={{ width: 170 }}>{l}</span>
              <select value={H.idx[k]} onChange={(e) => setCol(k, e.target.value)}><option value={-1}>— ไม่มี —</option>{H.headers.map((h, i) => <option key={i} value={i}>{h || `(คอลัมน์ ${i + 1})`}</option>)}</select></div>)}
            <label className="small"><input type="checkbox" checked={dmy} onChange={(e) => setDmy(e.target.checked)} /> วันที่ในไฟล์เป็น วัน/เดือน/ปี</label>
          </div>
          <div><b className="small">สถานะที่พบในไฟล์ (นับเป็นเอกสาร)</b>
            <table className="rp-tbl"><thead><tr><th>สถานะใน BC</th><th className="num">เอกสาร</th><th>นับเป็น</th></tr></thead>
              <tbody>{sts.map((s) => <tr key={s.status}><td>{s.status}</td><td className="num">{s.docs}</td><td><select value={s.role} onChange={(e) => setRole(s.status, e.target.value)}>{Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td></tr>)}</tbody></table>
          </div>
        </div>
        <div className="small" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 10 }}>
          <b>ช่วง Order Date ที่จะแทนที่</b><input type="date" value={rng.from} onChange={(e) => setRng((r) => ({ ...r, from: e.target.value }))} /> ถึง <input type="date" value={rng.to} onChange={(e) => setRng((r) => ({ ...r, to: e.target.value }))} />
          <span className="muted">ตั้งให้ตรงกับช่วงที่กรองใน BC (ไฟล์มีวันที่ {agg.from || "—"} ถึง {agg.to || "—"})</span>
          {!rngOk && <span style={{ color: "#C1443B" }}>ช่วงต้องครอบคลุมวันที่ในไฟล์ทั้งหมด</span>}
        </div>
        {H.idx.extDoc >= 0 ? <p className="small" style={{ margin: "6px 0" }}>เลขออเดอร์ที่แสดงให้พนักงานเห็น: คอลัมน์ <b>{agg.orderNoCol?.header}</b> มีค่า {Math.round((agg.orderNoCol?.share || 0) * 100)}% ของออเดอร์{agg.orderNoCol?.sample.length ? ` เช่น ${agg.orderNoCol.sample.join(", ")}` : ""}</p>
          : <div className="card" style={{ margin: "8px 0", borderColor: "#C1443B" }}><b className="small" style={{ color: "#C1443B" }}>ไฟล์นี้ไม่มีคอลัมน์ External Document No. (เลขออเดอร์ 7 หลัก เช่น 4595609)</b>
            <div className="small">กรุณาเพิ่มคอลัมน์ External Document No. ในมุมมอง Sales Lines ของ BC แล้ว Export ใหม่ ไม่อย่างนั้นหน้าสถานะออเดอร์จะแสดง {agg.orderNoCol ? <>เลขจากคอลัมน์ <b>{agg.orderNoCol.header}</b> (เช่น {agg.orderNoCol.sample.join(", ")})</> : "Document No. (SOA…)"} แทน</div></div>}
        {agg.unknown.length > 0 && <div className="card" style={{ margin: "8px 0", borderColor: "#B8791F" }}><b className="small">รหัสที่ไม่มีใน TSM {agg.unknown.length} รหัส จะไม่ถูกนำเข้า</b> <span className="muted small">(เช่น แอดมินแชทหรือคนนอกแผนก Telesale)</span>
          <div className="small">{agg.unknown.slice(0, 30).map((u) => `${u.emp} (${u.orders} ออเดอร์ ${bt(u.amount)} บาท)`).join(" · ")}{agg.unknown.length > 30 ? " …" : ""}</div></div>}
        {agg.ret_dates.length > 0 && <p className="small" style={{ margin: "6px 0" }}>ใบ SR ในไฟล์ {agg.sr.docs} ใบ · ออเดอร์ตีกลับที่หาวันที่ตีกลับได้ {tot.ret - agg.noSr.filter((x) => !unk.has(x.emp)).length} จาก {tot.ret}
          {agg.sr.orphan > 0 && <span className="muted"> · ใบ SR ที่ไม่พบออเดอร์ในไฟล์ {agg.sr.orphan} ใบ</span>}</p>}
        {agg.noSr.some((x) => !unk.has(x.emp)) && <div className="card" style={{ margin: "8px 0", borderColor: "#B8791F" }}><b className="small">ออเดอร์ตีกลับที่ยังไม่มีใบ SR {agg.noSr.filter((x) => !unk.has(x.emp)).length} ออเดอร์</b> <span className="muted small">(นับเป็นตีกลับในตารางวิเคราะห์ แต่ยังไม่นับใน EXP จนกว่าใบ SR จะมาในไฟล์รอบหน้า)</span>
          <div className="small">{agg.noSr.filter((x) => !unk.has(x.emp)).slice(0, 30).map((x) => `${x.no} (${x.emp} สั่ง ${x.d})`).join(" · ")}{agg.noSr.filter((x) => !unk.has(x.emp)).length > 30 ? " …" : ""}</div></div>}
        {agg.shared.length > 0 && <p className="small muted" style={{ margin: "6px 0" }}>ออเดอร์ที่มีคนขาย 2 คนขึ้นไป {agg.shared.length} ออเดอร์ นับให้ทุกคนตามบรรทัดของตัวเอง เช่น {agg.shared.slice(0, 5).map((x) => `${x.no} (${x.emps.join(" + ")})`).join(" · ")}</p>}
        <p className="small" style={{ margin: "8px 0" }}>เฉพาะพนักงานที่มีใน TSM · ขาย {tot.sold} ออเดอร์ {bt(tot.sa)} บาท · ตีกลับ {tot.ret} ออเดอร์ {bt(tot.ra)} บาท ({pc(tot.ret, tot.sold)} ของออเดอร์ · {pc(tot.ra, tot.sa)} ของยอดเงิน) · อยู่ระหว่างขนส่ง {tot.pe} ออเดอร์ {bt(tot.pa)} บาท
          {(agg.bad.noDate || agg.bad.noEmp || agg.bad.notOrder) ? <span className="muted"> · ข้าม: ไม่มีวันที่ {agg.bad.noDate} · ไม่มีรหัสพนักงาน {agg.bad.noEmp} · ไม่ใช่ Order {agg.bad.notOrder} บรรทัด</span> : null}</p>
        <table className="rp-tbl"><thead><tr><th>รหัสพนักงาน</th><th className="num">ขาย (ออเดอร์)</th><th className="num">ขาย (บาท)</th><th className="num">ตีกลับ (ออเดอร์)</th><th className="num">ตีกลับ (บาท)</th><th className="num">% ตีกลับ ออเดอร์</th><th className="num">% ตีกลับ บาท</th><th className="num">สุทธิ (ออเดอร์)</th><th className="num">สุทธิ (บาท)</th><th className="num">อยู่ระหว่างขนส่ง</th><th className="num">อยู่ระหว่างขนส่ง (บาท)</th><th className="num">ยกเลิก</th></tr></thead>
          <tbody>{[{ ...tot, emp: "รวม" }, ...byEmp.slice(0, 200)].map((r) => <tr key={r.emp} style={r.emp === "รวม" ? { fontWeight: 600 } : unk.has(r.emp) ? { opacity: 0.5 } : undefined}><td>{r.emp}{unk.has(r.emp) ? " (ไม่มีใน TSM)" : ""}</td><td className="num">{r.sold}</td><td className="num">{bt(r.sa)}</td><td className="num">{r.ret}</td><td className="num">{bt(r.ra)}</td><td className="num">{pc(r.ret, r.sold)}</td><td className="num">{pc(r.ra, r.sa)}</td><td className="num">{r.sold - r.ret}</td><td className="num">{bt(r.sa - r.ra)}</td><td className="num">{r.pe}</td><td className="num">{bt(r.pa)}</td><td className="num">{r.cn}</td></tr>)}</tbody></table>
        <button className="btn-primary" style={{ marginTop: 10 }} disabled={busy || !rngOk || !agg.rows.some((r) => !unk.has(r.emp_code))} onClick={commit}>นำเข้า {agg.rows.filter((r) => !unk.has(r.emp_code)).length} แถว (รายวันรายคน)</button>
      </>}
    </div>
  );
}
