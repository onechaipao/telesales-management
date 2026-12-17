// ระบบหลัก (ผู้ดูแล): เกมและแชท · กติกา EXP/เลเวล/ยศ · คุณภาพการขายที่พนักงานเห็น + คำแนะนำ · ตั้งค่าแชท · ข้อความที่ถูกรายงาน · นำเข้าตีกลับ · คำนวณ EXP
import { useState, useEffect } from "react";
import * as XLSX from "xlsx";
import { Save, Calculator, Upload, Download } from "lucide-react";
import { PageHead, Seg } from "../ui";
import { RankBadge } from "./StaffGame";
import { errText, todayIso } from "../lib/helpers";

const LABELS = {
  daily: { perf_per_pct: "ยอดเทียบเป้า: EXP ต่อ 1%", perf_cap: "ยอดเทียบเป้า: สูงสุดต่อวัน", conv_above_team: "Conversion สูงกว่าค่าเฉลี่ยทีม", leads_done: "บันทึกผลลีดในมือครบ",
    callbacks_done: "โทรกลับตามนัดครบ", streak_days: "Streak: ถึงเป้าติดกันกี่วัน", streak_bonus: "Streak: EXP ที่ได้" },
  monthly: { month_target: "ถึงเป้าทั้งเดือน", qa_excellent: "QA ทั้งเดือนระดับดีเยี่ยม", qa_good: "QA ทั้งเดือนระดับดี", excellent_case: "ต่อเคส Excellent",
    improved_topic: "ต่อหัวข้อ QA ที่ดีขึ้น", improved_max: "หัวข้อที่ดีขึ้น: นับสูงสุด", return_min_orders: "ตีกลับ: ออเดอร์ขั้นต่ำ", return_lt5: "ตีกลับต่ำกว่า 5%",
    return_lt10: "ตีกลับ 5–<10%", return_high_pct: "ตีกลับสูง: มากกว่า (%)", return_high: "ตีกลับสูง: EXP", sales_low_pct: "ยอดต่ำ: ต่ำกว่า (% ของเป้า)", sales_low: "ยอดต่ำ: EXP",
    qa_low_pct: "QA ต่ำ: ต่ำกว่า (%)", qa_low: "QA ต่ำ: EXP" },
  instant: { qa_risk: "ต่อเคส QA Risk", qa_critical: "ต่อเคส QA Critical", callback_late: "ต่อใบนัดโทรกลับเลยกำหนด" },
};
const GROUP = { daily: "ได้ทุกวันที่ทำงาน", monthly: "ทุกสิ้นเดือน", instant: "หักเมื่อเกิดเหตุ" };
const KINDS = [["team", "ห้องทีม"], ["consult", "ปรึกษาซุป"], ["dm", "แชทส่วนตัว 1:1"], ["all", "ห้องรวมทุกทีม"]];

export default function GameAdmin({ app }) {
  const { supabase, flash, fail } = app;
  const [tab, setTab] = useState("rules");
  return (
    <div>
      <PageHead title="เลเวลอาชีพและแชท" sub="กติกาเลเวลอาชีพ / ยศการขาย / EXP · สิ่งที่พนักงานเห็นในคุณภาพการขาย · แชท · ข้อมูลตีกลับ" />
      <div style={{ marginBottom: 14 }}><Seg value={tab} onChange={setTab} options={[{ value: "rules", label: "กติกา EXP" }, { value: "people", label: "เลเวลพนักงาน" }, { value: "qa", label: "คุณภาพการขาย" },
        { value: "chat", label: "แชท" }, { value: "reported", label: "ข้อความที่ถูกรายงาน" }, { value: "returns", label: "นำเข้าตีกลับ" }]} /></div>
      {tab === "rules" && <Rules supabase={supabase} flash={flash} fail={fail} />}
      {tab === "people" && <People supabase={supabase} flash={flash} fail={fail} />}
      {tab === "qa" && <QaSettings supabase={supabase} flash={flash} fail={fail} />}
      {tab === "chat" && <ChatSettings supabase={supabase} flash={flash} fail={fail} />}
      {tab === "reported" && <Reported supabase={supabase} fail={fail} />}
      {tab === "returns" && <Returns supabase={supabase} flash={flash} fail={fail} />}
    </div>
  );
}

function useSetting(supabase, key) {
  const [v, setV] = useState(null);
  useEffect(() => { supabase.rpc("game_get_setting", { p_key: key }).then(({ data }) => setV(data || {})); }, [key]);
  return [v, setV];
}
const save = async (supabase, key, value, flash, fail) => {
  const { error } = await supabase.rpc("game_set_setting", { p_key: key, p_value: value });
  if (error) fail("บันทึกไม่สำเร็จ: " + errText(error)); else flash("บันทึกแล้ว · มีผลตั้งแต่การคำนวณครั้งถัดไป");
};
const num = (x) => (x === "" || x == null ? 0 : Number(x));

function Rules({ supabase, flash, fail }) {
  const [r, setR] = useSetting(supabase, "game_rules");
  if (!r) return <p className="muted">กำลังโหลด…</p>;
  const setK = (g, k, val) => setR({ ...r, [g]: { ...r[g], [k]: num(val) } });
  const setRank = (i, k, val) => setR({ ...r, ranks: r.ranks.map((x, j) => (j === i ? { ...x, [k]: k === "name" ? val : num(val) } : x)) });
  let acc = 0;
  return (
    <div className="sx-stack">
      <div className="game-rules">{Object.keys(LABELS).map((g) => (
        <div key={g} className="card"><h4>{GROUP[g]}</h4>
          {Object.entries(LABELS[g]).map(([k, l]) => <label key={k} className="rule-row"><span>{l}</span><input type="number" value={r[g]?.[k] ?? ""} onChange={(e) => setK(g, k, e.target.value)} /></label>)}
          {g === "instant" && <label className="rule-row"><span>ส่งกำลังใจได้วันละ (ครั้ง)</span><input type="number" value={r.kudos_per_day ?? 5} onChange={(e) => setR({ ...r, kudos_per_day: num(e.target.value) })} /></label>}
        </div>))}
      </div>
      <div className="card"><h4>ยศการขายและเลเวลอาชีพ</h4>
        <table className="rp-tbl"><thead><tr><th>ยศ</th><th>ชื่อ</th><th className="num">จำนวนเลเวล</th><th className="num">EXP ต่อเลเวล</th><th>ช่วงเลเวล</th></tr></thead>
          <tbody>{r.ranks.map((x, i) => { const from = acc + 1; acc += x.levels || 0; return (
            <tr key={i}><td><RankBadge rank={x.name} level={from} size={30} /></td><td><input value={x.name} onChange={(e) => setRank(i, "name", e.target.value)} /></td>
              <td className="num"><input type="number" value={x.levels} onChange={(e) => setRank(i, "levels", e.target.value)} style={{ width: 70 }} /></td>
              <td className="num"><input type="number" value={x.exp} onChange={(e) => setRank(i, "exp", e.target.value)} style={{ width: 90 }} /></td>
              <td>{x.levels ? `Lv.${from}–${acc}` : `Lv.${from} ขึ้นไป`}</td></tr>); })}</tbody></table>
        <p className="muted small">จำนวนเลเวล 0 = ไม่จำกัด (ใช้กับยศสุดท้าย) · เลเวลเปลี่ยนตาม EXP สะสมทันทีทั้งขึ้นและลง</p>
      </div>
      <div><button className="btn-primary" onClick={() => save(supabase, "game_rules", r, flash, fail)}><Save size={15} /> บันทึกกติกา</button></div>
    </div>
  );
}

function People({ supabase, flash, fail }) {
  const [rows, setRows] = useState(null);
  const [from, setFrom] = useState(todayIso().slice(0, 8) + "01");
  const [busy, setBusy] = useState(false);
  const load = () => supabase.from("game_state").select("exp, level, rank, updated_at, employees(nickname, emp_code, team)").order("exp", { ascending: false })
    .then(({ data, error }) => (error ? fail(errText(error)) : setRows(data || [])));
  useEffect(() => { load(); }, []);
  const run = async (fn, args) => {
    setBusy(true); const { error } = await supabase.rpc(fn, args); setBusy(false);
    if (error) fail("คำนวณไม่สำเร็จ: " + errText(error)); else { flash("คำนวณ EXP แล้ว"); load(); }
  };
  return (
    <div className="sx-stack">
      <div className="card"><h4>คำนวณ EXP</h4>
        <p className="muted small">ระบบคำนวณเองทุกคืน 23:50 น. (ผลงาน 7 วันล่าสุด เดือนนี้ และเดือนก่อน) · กดเองได้หลังนำเข้าข้อมูลใหม่ · คำนวณซ้ำได้ ไม่นับซ้ำ</p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button className="btn-primary" disabled={busy} onClick={() => run("game_nightly")}><Calculator size={15} /> คำนวณ EXP ตอนนี้</button>
          <span className="muted small">ย้อนหลังตั้งแต่</span><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          <button className="btn-secondary" disabled={busy} onClick={() => window.confirm(`คำนวณ EXP ย้อนหลังตั้งแต่ ${from}? (บันทึกลีดครบ/โทรกลับตามนัดคิดย้อนไม่ได้)`) && run("game_backfill", { p_from: from })}>คำนวณย้อนหลัง</button>
        </div>
      </div>
      <div className="card"><h4>เลเวลของพนักงาน</h4>
        {!rows ? <p className="muted">กำลังโหลด…</p> : !rows.length ? <p className="muted small">ยังไม่มีข้อมูล · กดคำนวณ EXP</p> : (
          <table className="rp-tbl"><thead><tr><th>พนักงาน</th><th>ทีม</th><th>ยศ</th><th className="num">เลเวล</th><th className="num">EXP สะสม</th></tr></thead>
            <tbody>{rows.map((r, i) => <tr key={i}><td><b>{r.employees?.nickname}</b> <span className="muted small">{r.employees?.emp_code}</span></td><td>{r.employees?.team}</td>
              <td><RankBadge rank={r.rank} level={r.level} size={26} /> {r.rank}</td><td className="num">{r.level}</td><td className="num">{r.exp.toLocaleString()}</td></tr>)}</tbody></table>)}
      </div>
    </div>
  );
}

function QaSettings({ supabase, flash, fail }) {
  const [s, setS] = useSetting(supabase, "qa_staff");
  const [adv, setAdv] = useSetting(supabase, "qa_advice");
  const [codes, setCodes] = useState([]);
  useEffect(() => {
    supabase.from("qam_people").select("staff_view").order("month", { ascending: false }).limit(60).then(({ data }) => {
      const m = new Map(); for (const r of data || []) for (const c of r.staff_view?.criteria || []) if (!m.has(c.code)) m.set(c.code, c.title);
      setCodes([...m].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })));
    });
  }, []);
  if (!s || !adv) return <p className="muted">กำลังโหลด…</p>;
  return (
    <div className="sx-stack">
      <div className="card"><h4>สิ่งที่พนักงานเห็นในหน้าคุณภาพการขาย</h4>
        <label className="inline-check"><input type="checkbox" checked={!!s.show_criteria} onChange={(e) => setS({ ...s, show_criteria: e.target.checked })} /> เห็นคะแนนรายหัวข้อ C1–C16</label>
        <label className="rule-row"><span>แสดงเป็น</span><select value={s.mode} onChange={(e) => setS({ ...s, mode: e.target.value })}>
          <option value="number">ตัวเลข</option><option value="level">ระดับ (ดีเยี่ยม / ผ่าน / ต้องปรับปรุง)</option><option value="top3">เฉพาะ 3 ดีสุด + 3 ต้องปรับปรุงสุด</option></select></label>
        <label className="rule-row"><span>จำนวนเคสขั้นต่ำก่อนโชว์รายหัวข้อ</span><input type="number" value={s.min_cases} onChange={(e) => setS({ ...s, min_cases: num(e.target.value) })} /></label>
        <label className="inline-check"><input type="checkbox" checked={s.show_team_avg !== false} onChange={(e) => setS({ ...s, show_team_avg: e.target.checked })} /> แสดงค่าเฉลี่ยทีมไว้เทียบ</label>
        <label className="inline-check"><input type="checkbox" checked={s.show_prev !== false} onChange={(e) => setS({ ...s, show_prev: e.target.checked })} /> แสดงเทียบเดือนก่อน</label>
        <p className="muted small">คะแนนความเสี่ยงและเคสที่ยังเปิด ไม่แสดงให้พนักงานเสมอ</p>
        <button className="btn-primary" onClick={() => save(supabase, "qa_staff", s, flash, fail)}><Save size={15} /> บันทึก</button>
      </div>
      <div className="card"><h4>คำแนะนำของแต่ละหัวข้อ</h4>
        <p className="muted small">ขึ้นให้พนักงานเห็นเมื่อหัวข้อนั้นต่ำกว่าเกณฑ์ · เว้นว่าง = ใช้คำแนะนำมาตรฐาน</p>
        {!codes.length && <p className="muted small">ยังไม่มีข้อมูลหัวข้อจาก QAM</p>}
        {codes.map(([c, t]) => <label key={c} className="advice-row"><span><b>{c}</b> {t}</span>
          <textarea rows={2} value={adv[c] || ""} onChange={(e) => setAdv({ ...adv, [c]: e.target.value })} placeholder="เช่น ถามคำถามปลายเปิดอย่างน้อย 2 ข้อก่อนเสนอสินค้า" /></label>)}
        {codes.length > 0 && <button className="btn-primary" onClick={() => save(supabase, "qa_advice", adv, flash, fail)}><Save size={15} /> บันทึกคำแนะนำ</button>}
      </div>
    </div>
  );
}

function ChatSettings({ supabase, flash, fail }) {
  const [c, setC] = useSetting(supabase, "chat");
  if (!c) return <p className="muted">กำลังโหลด…</p>;
  const set = (g, k, v) => setC({ ...c, [g]: { ...c[g], [k]: v } });
  const hours = c.hours || {};
  return (
    <div className="sx-stack">
      <div className="card"><h4>ห้องแชท</h4>
        <table className="rp-tbl"><thead><tr><th>ห้อง</th><th>เปิดใช้</th><th>ผู้ดูแลระบบอ่านได้</th><th className="num">เก็บข้อความ (วัน)</th></tr></thead>
          <tbody>{KINDS.map(([k, l]) => <tr key={k}><td>{l}</td>
            <td><input type="checkbox" checked={!!c.rooms?.[k]} onChange={(e) => set("rooms", k, e.target.checked)} aria-label={`เปิด ${l}`} /></td>
            <td><input type="checkbox" checked={!!c.admin_read?.[k]} onChange={(e) => set("admin_read", k, e.target.checked)} aria-label={`ผู้ดูแลอ่าน ${l}`} /></td>
            <td className="num"><input type="number" value={c.keep_days?.[k] ?? 180} onChange={(e) => set("keep_days", k, num(e.target.value))} style={{ width: 80 }} /></td></tr>)}</tbody></table>
        <p className="muted small">ห้องทีมและปรึกษาซุป: ซุปที่มีสิทธิ์ "ตอบแชทพนักงาน" ในบทบาท อ่านได้ตามทีมที่ตั้งไว้ · ถ้าติ๊กให้ผู้ดูแลอ่านห้องไหนได้ ห้องนั้นจะขึ้นข้อความแจ้งทุกคนเสมอ</p>
      </div>
      <div className="card"><h4>อื่นๆ</h4>
        <label className="inline-check"><input type="checkbox" checked={c.report !== false} onChange={(e) => setC({ ...c, report: e.target.checked })} /> ปุ่มรายงานข้อความ</label>
        <label className="inline-check"><input type="checkbox" checked={c.warn_phone !== false} onChange={(e) => setC({ ...c, warn_phone: e.target.checked })} /> เตือนเมื่อพิมพ์เบอร์โทร / ข้อมูลลูกค้า</label>
        <label className="inline-check"><input type="checkbox" checked={!!c.hours} onChange={(e) => setC({ ...c, hours: e.target.checked ? { from: "08:00", to: "22:00" } : null })} /> แชทได้เฉพาะช่วงเวลา</label>
        {c.hours && <div style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="time" value={hours.from || ""} onChange={(e) => setC({ ...c, hours: { ...hours, from: e.target.value } })} /> ถึง <input type="time" value={hours.to || ""} onChange={(e) => setC({ ...c, hours: { ...hours, to: e.target.value } })} /></div>}
        <p className="muted small">ส่งรูป/ไฟล์ในแชท: ยังไม่เปิดใช้</p>
      </div>
      <div><button className="btn-primary" onClick={() => save(supabase, "chat", c, flash, fail)}><Save size={15} /> บันทึกตั้งค่าแชท</button></div>
    </div>
  );
}

function Reported({ supabase, fail }) {
  const [rows, setRows] = useState(null);
  useEffect(() => { supabase.rpc("chat_reported").then(({ data, error }) => (error ? fail(errText(error)) : setRows(data || []))); }, []);
  if (!rows) return <p className="muted">กำลังโหลด…</p>;
  return (
    <div className="card"><h4>ข้อความที่ถูกรายงาน</h4>
      <p className="muted small">ผู้ดูแลเห็นเฉพาะข้อความที่มีคนกดรายงาน ไม่เห็นข้อความอื่นในห้องส่วนตัว</p>
      {!rows.length ? <p className="muted small">ยังไม่มีข้อความที่ถูกรายงาน</p> : (
        <table className="rp-tbl"><thead><tr><th>เวลา</th><th>ห้อง</th><th>ผู้ส่ง</th><th>ข้อความ</th><th>ผู้รายงาน</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id}><td>{new Date(r.created_at).toLocaleString("th-TH")}</td><td>{Object.fromEntries(KINDS)[r.room_kind]}</td><td>{r.sender_name}</td><td>{r.body}</td><td>{r.reporter}</td></tr>)}</tbody></table>)}
    </div>
  );
}

// นำเข้าตีกลับจาก BC: ไฟล์ที่มี รหัสพนักงาน · จำนวนออเดอร์ · จำนวนตีกลับ (ต่อคน ต่อเดือน)
const pick = (hs, re) => hs.findIndex((h) => re.test(String(h || "").replace(/\s+/g, "")));
function Returns({ supabase, flash, fail }) {
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(false);
  const read = async (f) => {
    const wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
    const aoa = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: "" });
    const hi = aoa.findIndex((r) => pick(r, /รหัส|salesperson|emp/i) >= 0);
    if (hi < 0) { fail("ไม่พบคอลัมน์รหัสพนักงาน (หัวคอลัมน์ต้องมีคำว่า รหัส หรือ Salesperson)"); return; }
    const h = aoa[hi], ci = pick(h, /รหัส|salesperson|emp/i), oi = pick(h, /ออเดอร์ทั้งหมด|ออเดอร์|orders?|total/i), ri = pick(h, /ตีกลับ|return/i);
    if (oi < 0 || ri < 0) { fail("ไม่พบคอลัมน์ ออเดอร์ / ตีกลับ"); return; }
    const out = aoa.slice(hi + 1).map((r) => ({ emp_code: String(r[ci] || "").trim().split(/\s/)[0], orders: Number(r[oi]) || 0, returned: Number(r[ri]) || 0 })).filter((r) => r.emp_code);
    setRows(out);
  };
  const template = () => {
    const ws = XLSX.utils.aoa_to_sheet([["รหัสพนักงาน", "ออเดอร์ทั้งหมด", "ตีกลับ"], ["CTLS_0001", 120, 9]]);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "ตีกลับ"); XLSX.writeFile(wb, "TSM-template-ตีกลับ.xlsx");
  };
  const commit = async () => {
    setBusy(true); const { data, error } = await supabase.rpc("returns_import", { p_month: month + "-01", p_rows: rows }); setBusy(false);
    if (error) { fail("นำเข้าไม่สำเร็จ: " + errText(error)); return; }
    flash(`นำเข้าแล้ว ${data.saved} คน${data.unknown?.length ? ` · ไม่พบรหัส: ${data.unknown.join(", ")}` : ""}`); setRows(null);
  };
  return (
    <div className="card"><h4>นำเข้าข้อมูลตีกลับจาก BC</h4>
      <p className="muted small">นับตามจำนวนออเดอร์ (Document Type = Order ไม่นับเอกสาร SR… ตัดออเดอร์ยกเลิกออกจากตัวหาร) ตามเดือนของ Order Date · นำเข้าซ้ำ = แทนที่ข้อมูลเดือนนั้น</p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
        <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label="เดือน" />
        <label className="btn-secondary" style={{ cursor: "pointer" }}><Upload size={15} /> เลือกไฟล์<input type="file" accept=".xlsx,.xls,.csv" hidden onChange={(e) => e.target.files[0] && read(e.target.files[0])} /></label>
        <button className="btn-ghost" onClick={template}><Download size={14} /> ไฟล์ตัวอย่าง</button>
      </div>
      {rows && <>
        <table className="rp-tbl"><thead><tr><th>รหัสพนักงาน</th><th className="num">ออเดอร์</th><th className="num">ตีกลับ</th><th className="num">อัตรา</th></tr></thead>
          <tbody>{rows.slice(0, 200).map((r, i) => <tr key={i}><td>{r.emp_code}</td><td className="num">{r.orders}</td><td className="num">{r.returned}</td><td className="num">{r.orders ? ((r.returned / r.orders) * 100).toFixed(1) + "%" : "–"}</td></tr>)}</tbody></table>
        <button className="btn-primary" style={{ marginTop: 10 }} disabled={busy} onClick={commit}>นำเข้า {rows.length} คน ของเดือน {month}</button>
      </>}
    </div>
  );
}
