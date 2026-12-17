// ระบบหลัก (ผู้ดูแล): เลเวลอาชีพ · กติกา EXP / ยศการขาย และเลเวลของพนักงาน + คำนวณ EXP
import { useState, useEffect } from "react";
import { Save, Calculator } from "lucide-react";
import { PageHead, Seg } from "../ui";
import { RankBadge } from "./StaffGame";
import { errText, todayIso } from "../lib/helpers";
import { useSetting, saveSetting, num } from "../lib/settings";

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

export default function LevelAdmin({ app }) {
  const { supabase, flash, fail } = app;
  const [tab, setTab] = useState("people");
  return (
    <div>
      <PageHead title="เลเวลอาชีพ" sub="เลเวลอาชีพ / ยศการขาย ของพนักงาน และกติกา EXP" />
      <div style={{ marginBottom: 14 }}><Seg value={tab} onChange={setTab} options={[{ value: "people", label: "เลเวลพนักงาน" }, { value: "rules", label: "กติกา EXP" }]} /></div>
      {tab === "rules" && <Rules supabase={supabase} flash={flash} fail={fail} />}
      {tab === "people" && <People supabase={supabase} flash={flash} fail={fail} />}
    </div>
  );
}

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
      <div><button className="btn-primary" onClick={() => saveSetting(supabase, "game_rules", r, flash, fail)}><Save size={15} /> บันทึกกติกา</button></div>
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
