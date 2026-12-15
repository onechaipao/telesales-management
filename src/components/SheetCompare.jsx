// TSM: เทียบคะแนนใน TSM กับแท็บ Trainer Analysis ของชีต Telesale performance ทีละคน ทีละคะแนน
import { useState, useEffect } from "react";
import * as XLSX from "xlsx";
import { CheckCircle2, RefreshCw } from "lucide-react";
import { Modal } from "../ui";
import { thb } from "../lib/helpers";
import { fetchAll } from "../lib/db";
import { monthScores } from "../lib/scores";
import { parseSheetLink, csvUrl } from "../lib/runrat";

const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
// [หัวคอลัมน์ในชีต, ค่าใน TSM, ตัวคูณ, ทศนิยม]
const COLS = [["Gross Sales", "sales", 1, 0], ["Orders", "orders", 1, 0], ["Conversion", "conversion", 100, 1], ["Contact Rate", "contact", 100, 1], ["Sales/Hour", "perHour", 1, 1],
  ["Sales/Lead", "perLead", 1, 1], ["Basket", "basket", 1, 1], ["Daily CV", "cv", 100, 1], ["Result Score", "result", 1, 1], ["Conversion Score", "convScore", 1, 1],
  ["Efficiency Score", "efficiency", 1, 1], ["Consistency Score", "consistency", 1, 1], ["Overall Score", "overall", 1, 1], ["Potential Score", "potential", 1, 1]];
const num = (s) => +String(s ?? "").replace(/[,%฿\s]/g, "");

export default function SheetCompare({ app, onClose }) {
  const [link, setLink] = useState("");
  const [res, setRes] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { app.supabase.from("tsm_sources").select("url").eq("key", "trainer").maybeSingle().then(({ data }) => data?.url && setLink(data.url)); }, []);

  const run = async () => {
    setErr(""); setRes(null); setBusy(true);
    try {
      const p = parseSheetLink(link);
      if (!p?.gid) throw new Error("วางลิงก์ของแท็บ Trainer Analysis (เปิดแท็บนั้นแล้วคัดลอกลิงก์ ลิงก์ต้องมี gid=)");
      const load = async (url) => {
        const r = await fetch(url).catch(() => null);
        if (!r?.ok) return null;
        const text = await r.text();
        if (text.trimStart().startsWith("<")) return null; // หน้าเข้าสู่ระบบของ Google = ชีตไม่ได้แชร์
        const wb = XLSX.read(text, { type: "string", raw: true });
        return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: "" });
      };
      const isTrainer = (a) => { const h = (a?.[0] || []).map((x) => String(x).trim()); return h[0] === "TLS Name" && h.some((x) => x.startsWith("เดือนที่เลือก")); };
      let aoa = await load(csvUrl(p));
      // วางลิงก์แท็บอื่นของไฟล์เดียวกัน (เช่น BI Talent Base): ดึงแท็บ Trainer Analysis ตามชื่อให้เอง
      if (!isTrainer(aoa)) aoa = await load(`https://docs.google.com/spreadsheets/d/${p.id}/gviz/tq?tqx=out:csv&headers=1&sheet=${encodeURIComponent("Trainer Analysis")}`) || aoa;
      if (!aoa) throw new Error("ดึงชีตไม่ได้ — ตรวจว่าชีตแชร์แบบ \"ทุกคนที่มีลิงก์ดูได้\"");
      const head = aoa[0].map((h) => String(h).trim());
      const iName = head.indexOf("TLS Name"), iMonth = head.findIndex((h) => h.startsWith("เดือนที่เลือก"));
      if (!isTrainer(aoa)) throw new Error("หาแท็บ Trainer Analysis ในไฟล์นี้ไม่เจอ — วางลิงก์ของแท็บ Trainer Analysis (เปิดแท็บนั้นแล้วคัดลอกลิงก์)");
      // ช่อง "เดือนที่เลือก" อาจย้ายแถวได้ (เคยอยู่แถว 2 ตอนนี้อยู่แถว 5) จึงหาค่าแรกในคอลัมน์นั้นที่เป็น "Dec 2026"
      const MONTH_RE = /^([A-Za-z]{3})[a-z]*\s+(\d{4})$/;
      const mm = iMonth < 0 ? null : aoa.slice(1).map((row) => String(row[iMonth] ?? "").trim().match(MONTH_RE)).find(Boolean);
      if (!mm) throw new Error(iMonth < 0 ? "ไม่พบคอลัมน์ \"เดือนที่เลือก (จาก Dashboard)\" ในแท็บนี้" : "อ่านเดือนที่เลือกในชีตไม่ได้ — ช่อง \"เดือนที่เลือก\" ว่างหรือไม่ใช่รูปแบบ เช่น Dec 2026");
      const month = `${mm[2]}-${String(MON[mm[1].toLowerCase()]).padStart(2, "0")}`;
      const to = new Date(Date.UTC(+mm[2], MON[mm[1].toLowerCase()], 0)).toISOString().slice(0, 10);
      const { data } = await fetchAll(() => app.supabase.from("tls_daily").select("work_date,employee_id,sales,orders,answered,leads_called,talk_hours").gte("work_date", month + "-01").lte("work_date", to).order("id"));
      const mine = new Map(monthScores((data || []).filter((x) => x.employee_id), month + "-01").map((x) => [x.employee_id, x]));
      const idOf = new Map(app.m.employees.map((e) => [e.emp_code, e.id]));
      const iGroup = head.indexOf("Coaching Group");
      const people = aoa.slice(1).filter((row) => String(row[iName]).trim()).map((row) => {
        const code = String(row[iName]).trim().split(/\s+/)[0], s = mine.get(idOf.get(code));
        const cells = COLS.map(([h, k, mul, d]) => { const i = head.indexOf(h); const sheet = num(row[i]); const ours = s ? +(s[k] * mul).toFixed(d) : null;
          return { h, sheet, ours, ok: ours != null && Math.abs(ours - sheet) <= (d ? 0.11 : 0.5) }; });
        cells.push({ h: "Coaching Group", sheet: row[iGroup], ours: s?.group, ok: s?.group === row[iGroup] });
        return { name: String(row[iName]).trim(), cells, missing: !s };
      });
      await app.supabase.from("tsm_sources").upsert({ key: "trainer", url: link, updated_by: app.profile?.email, updated_at: new Date().toISOString() });
      setRes({ month, people, okCount: people.reduce((a, x) => a + x.cells.filter((c) => c.ok).length, 0), all: people.reduce((a, x) => a + x.cells.length, 0) });
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  return (
    <Modal title="เทียบคะแนนกับแท็บ Trainer Analysis" onClose={onClose} wide>
      <p className="muted small">ระบบอ่านเดือนที่เลือกไว้ในชีต (Trainer Dashboard ช่อง K3) แล้วคำนวณเดือนเดียวกันใน TSM เทียบทีละคน ทีละคะแนน ต่างไม่เกิน 0.1 ถือว่าตรงกัน</p>
      <div className="inline-row" style={{ gap: 8 }}>
        <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="ลิงก์แท็บ Trainer Analysis" style={{ flex: 1 }} />
        <button className="btn-primary" disabled={busy || !link} onClick={run}><RefreshCw size={15} /> {busy ? "กำลังเทียบ…" : "เทียบ"}</button>
      </div>
      {err && <div className="banner-error" style={{ marginTop: 10 }}>{err}</div>}
      {res && <>
        <div className={res.okCount === res.all ? "banner-ok" : "banner-warn"} style={{ marginTop: 10 }}>
          {res.okCount === res.all ? <><CheckCircle2 size={14} /> ตรงกันทุกค่า</> : "มีค่าที่ไม่ตรงกัน"} — เดือน {res.month} · {res.people.length} คน · ตรงกัน {thb(res.okCount)} จาก {thb(res.all)} ค่า
        </div>
        <div className="preview-scroll" style={{ maxHeight: 420 }}><table className="rp-tbl">
          <thead><tr><th>พนักงาน</th><th>ผล</th><th>ค่าที่ไม่ตรง (TSM / ชีต)</th></tr></thead>
          <tbody>{res.people.map((p) => { const bad = p.cells.filter((c) => !c.ok); return (
            <tr key={p.name}><td>{p.name}</td><td>{p.missing ? <span className="coral">ไม่มีข้อมูลใน TSM</span> : bad.length ? <span className="coral">ไม่ตรง {bad.length}</span> : <CheckCircle2 size={14} color="var(--jade)" />}</td>
              <td className="small">{p.missing ? "นำเข้าข้อมูลเดือนนี้จาก Runrat ก่อน" : bad.map((c) => `${c.h}: ${c.ours} / ${c.sheet}`).join(" · ")}</td></tr>); })}</tbody>
        </table></div>
      </>}
    </Modal>
  );
}
