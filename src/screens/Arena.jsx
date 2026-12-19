// Telesale Arena: แข่งและมีปฏิสัมพันธ์ข้ามทีม A/B/C · ศึกทีม (สด + ลีก) · อันดับทั้งบริษัท · ความเคลื่อนไหวรวม · ท้าดวล
// พนักงานไม่เห็นยอดขายเป็นบาทของคนอื่น (ออเดอร์ / % เป้า / Conversion / QA / ตีกลับ / เลเวล) · ข้อยกเว้นเดียว: ท้าดวลที่วัด "ยอดขาย" แสดงยอดเงินจริงของทั้งสองฝั่ง (ผู้ใช้เลือก 19 ธ.ค.)
import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { Swords, Trophy, Heart, HandHeart, Crown, Flame, Check, X, Plus, Save } from "lucide-react";
import { Modal } from "../ui";
import { errText } from "../lib/helpers";
import { metricName, fmtMetric } from "../lib/missions";
import { useSetting, saveSetting, num } from "../lib/settings";
import { feedText, feedIcon, KudosModal } from "./StaffTeam";

export const TEAM_COLOR = { A: "#2563EB", B: "#16A34A", C: "#EA580C", SCM: "#9333EA" };
const tc = (t) => TEAM_COLOR[t] || "#64748B";
const TeamDot = ({ t }) => <i className="ar-dot" style={{ background: tc(t) }} aria-hidden="true" />;
const p1 = (v) => (v == null ? "–" : `${Number(v).toFixed(1)}%`);
const BOARD_METRICS = [["orders", "ออเดอร์", (v) => v ?? "–", false], ["pct_target", "% เป้า", p1, false], ["conversion", "Conversion", p1, false], ["qa_score", "QA", p1, false], ["return_rate", "ตีกลับ % ออเดอร์", p1, true], ["return_rate_amt", "ตีกลับ % ยอดเงิน", p1, true], ["level", "เลเวลอาชีพ", (v) => (v ? `Lv.${v}` : "–"), false]];
const bkk = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const plus = (d, n) => new Date(new Date(d + "T00:00:00Z").getTime() + n * 864e5).toISOString().slice(0, 10);
const dShort = (d) => `${+d.slice(8)}/${+d.slice(5, 7)}`;
// ช่วงวันที่แบบเต็ม เช่น "19–21 ธ.ค. 2569" · ข้ามเดือน "30 ธ.ค. 2569 – 2 ม.ค. 2570"
const TH_M = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
const thD = (d, y = true) => `${+d.slice(8)} ${TH_M[+d.slice(5, 7) - 1]}${y ? ` ${+d.slice(0, 4) + 543}` : ""}`;
const nDays = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5) + 1;
const fmtRange = (a, b) => (a === b ? thD(a) : a.slice(0, 7) === b.slice(0, 7) ? `${+a.slice(8)}–${thD(b)}` : `${thD(a, a.slice(0, 4) !== b.slice(0, 4))} – ${thD(b)}`);
// แหล่งข้อมูลของตัววัด: ตัววัดที่ทั้งลีดและ BC มีข้อมูล เลือกได้ (ค่าเริ่มต้นลีด) · ชั่วโมงคุยสายมีเฉพาะ BC · ตัววัดรายลีด (โทรลีด โปร นัดโทรกลับ) มีเฉพาะลีด
const SRC_CHOICE = ["orders", "sales", "pct_target", "conversion", "answered", "called", "days_hit", "basket"], SRC_BC = ["talk_hours", "per_hour"];
const srcOf = (m, s) => (SRC_BC.includes(m) ? "bc" : SRC_CHOICE.includes(m) ? (s === "bc" ? "bc" : "lead") : "lead");
const LEAD_HINT = { answered: "จากลีด = ลีดที่ติดต่อลูกค้าได้ (ผลโทรที่ไม่ใช่ ไม่รับสาย / ไม่มีสัญญาณ)", called: "จากลีด = ลีดที่บันทึกผลโทรในวันนั้น", conversion: "จากลีด = ออเดอร์ ÷ ลีดที่ติดต่อได้", days_hit: "จากลีด = วันที่ยอดขายจากลีดถึงเป้าของวันนั้น" };
const SRC = { lead: ["วัดจากลีด", "เรียลไทม์ · ตัดสินหลังจบวันสุดท้าย"], bc: ["วัดจาก BC", "ยอดที่นำเข้า · รอผลตัดสิน 1–2 วันหลังจบ"] };
function SourcePick({ metric, value, onChange }) {
  const s = srcOf(metric, value);
  if (!SRC_CHOICE.includes(metric)) return <p className="muted small ar-src-fixed">{SRC[s][0]} · {SRC[s][1]} <span>({s === "bc" ? "ต้องใช้ชั่วโมงคุยสายซึ่งมีเฉพาะใน BC" : "BC ไม่มีข้อมูลรายลีดแบบนี้"})</span></p>;
  const hint = s === "lead" && LEAD_HINT[metric];
  return <div className="field"><span>วัดผลจาก</span><div className="ar-src">{["lead", "bc"].map((k) =>
    <button key={k} type="button" aria-pressed={s === k} className={"ar-src-opt" + (s === k ? " on" : "")} onClick={() => onChange(k)}><b>{SRC[k][0]}{k === "lead" ? " (ค่าเริ่มต้น)" : ""}</b><span>{SRC[k][1]}</span></button>)}</div>{hint && <small className="muted">{hint}</small>}</div>;
}

// ---------- ศึกทีม ----------
export function ArenaToday({ supabase, compact = false, go }) {
  const [rows, setRows] = useState(null);
  const [yd, setYd] = useState([]);
  const [shown, setShown] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    supabase.rpc("arena_today").then(({ data }) => setRows(data || []));
    supabase.rpc("arena_yesterday").then(({ data, error }) => !error && setYd(data || []), () => {});
    const id = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(id);
  }, []);
  useEffect(() => { if (rows?.length && !shown) { const id = setTimeout(() => setShown(true), 60); return () => clearTimeout(id); } return undefined; }, [rows]);
  if (!rows?.length) return null;
  const lead = rows[0], mine = rows.find((r) => r.mine);
  const quiet = !rows.some((r) => +r.orders > 0);
  const gap = mine && mine !== lead && lead.pct != null && mine.pct != null ? lead.pct - mine.pct : null;
  const end = new Date(plus(bkk(), 1) + "T00:00:00+07:00").getTime(), left = Math.max(0, end - now);
  const clock = `${Math.floor(left / 3600e3)} ชม. ${String(Math.floor((left % 3600e3) / 60e3)).padStart(2, "0")} นาที`;
  const yWin = yd[0] && (+yd[0].pct > 0 || (yd[0].pct == null && +yd[0].orders > 0)) ? yd[0] : null, yNone = !yWin && yd.length > 0, yBy = Object.fromEntries(yd.map((r, i) => [r.team, { ...r, place: i + 1 }]));
  const myY = mine ? yBy[mine.team] : null;
  const yday = quiet && (yWin || yNone) && (<div className={"ar-yday" + (compact ? " mini" : "")}>
        {yNone ? <><Crown size={15} color="#98A2B3" /> เมื่อวานไม่มีผู้ชนะ · ไม่มีทีมไหนทำยอดได้</> : <>
        <Crown size={15} color="#D4A017" /> เมื่อวาน <b style={{ color: tc(yWin.team) }}>ทีม {yWin.team}</b> ชนะ {yWin.pct != null ? p1(yWin.pct) : `${yWin.orders} ออเดอร์`}
        {myY && myY.team !== yWin.team && <span> · ทีมคุณอันดับ {myY.place} วันนี้ถึงเวลาเอาคืน!</span>}
        {myY && myY.team === yWin.team && <span> · ทีมคุณแชมป์เมื่อวาน ป้องกันแชมป์ไว้!</span>}</>}
    </div>);
  return (
    <div className={"card ar-today" + (compact ? " compact" : "")} onClick={go} role={go ? "button" : undefined} tabIndex={go ? 0 : undefined} onKeyDown={(e) => go && e.key === "Enter" && go()}>
      <div className="ar-today-h"><b><Swords size={16} /> ศึกวันนี้ (สด)</b>
        <span className="ar-clock">ปิดศึกใน <b>{clock}</b></span>
        {compact && yday}
        <span className="muted small">{quiet ? "ยังไม่มีออเดอร์วันนี้ ออเดอร์แรกของทีมคุณพาขึ้นนำได้ทันที" : mine ? (mine === lead ? "ทีมคุณนำอยู่! รักษาไว้" : gap != null ? `ทีมคุณตามทีม ${lead.team} อยู่ ${gap.toFixed(1)}%` : "ยังไม่มีเป้าวันนี้") : "% เป้าจากยอดในลีด"}</span></div>
      {!compact && yday}
      <div className="ar-today-row">{rows.map((r, i) => {
        const y = yBy[r.team], leading = i === 0 && !quiet;
        return (
          <div key={r.team} className={"ar-tcard" + (r.mine ? " mine" : "") + (leading ? " lead" : "")} style={{ "--tc": tc(r.team) }}>
            <span className="ar-place">{leading ? <Crown size={16} /> : quiet ? "" : `#${i + 1}`}</span><b>ทีม {r.team}</b>
            <strong>{quiet && r.pct == null ? "พร้อมลุย" : p1(r.pct)}</strong>
            <div className="ar-bar"><i style={{ width: `${shown ? Math.min(100, r.pct || 0) : 0}%` }} /></div>
            <span className="muted small">{r.orders} ออเดอร์ · {r.people} คน{y && (y.pct != null || +y.orders > 0) ? ` · เมื่อวาน ${y.pct != null ? p1(y.pct) : `${y.orders} ออเดอร์`}` : ""}</span>
          </div>);
      })}</div>
    </div>
  );
}

function League({ supabase }) {
  const [period, setPeriod] = useState("week");
  const [d, setD] = useState(null);
  useEffect(() => { setD(null); supabase.rpc("arena_league", { p_period: period }).then(({ data }) => setD(data)); }, [period]);
  return (
    <div className="card">
      <div className="ar-sec"><h4><Trophy size={16} /> ลีกทีม</h4>
        <div className="seg">{[["week", "สัปดาห์นี้"], ["month", "เดือนนี้"]].map(([k, l]) => <button key={k} className={"seg-btn" + (period === k ? " on" : "")} onClick={() => setPeriod(k)}>{l}</button>)}</div></div>
      {!d ? <p className="muted">กำลังโหลด…</p> : <>
        <p className="muted small" style={{ marginTop: 0 }}>{dShort(d.from)} – {dShort(d.to)} · วันไหน % เป้าสูงสุดได้ {d.win_points} แต้ม อันดับ 2 ได้ {d.second_points} แต้ม · นับวันที่นำเข้าผลงานแล้ว</p>
        {d.teams.length ? <table className="rp-tbl ar-league"><thead><tr><th>#</th><th>ทีม</th><th className="num">แต้ม</th><th className="num">ชนะ (วัน)</th><th className="num">% เป้าเฉลี่ย</th><th className="num">ออเดอร์</th></tr></thead>
          <tbody>{d.teams.map((t, i) => <tr key={t.team} className={t.team === d.my_team ? "me" : ""}><td>{i === 0 ? <Crown size={15} color="#D4A017" /> : i + 1}</td><td><TeamDot t={t.team} /> <b>ทีม {t.team}</b></td>
            <td className="num"><b>{t.points}</b></td><td className="num">{t.wins}</td><td className="num">{p1(t.pct)}</td><td className="num">{t.orders}</td></tr>)}</tbody></table>
          : <p className="muted small">ยังไม่มีผลงานที่นำเข้าในช่วงนี้</p>}
        {d.days.length > 0 && <div className="ar-days" aria-label="ผู้ชนะรายวัน">{d.days.map((x) => { const wn = x.ranking[0]?.place === 1 ? x.ranking[0].team : null; return <span key={x.day} title={(wn ? "" : "ไม่มีผู้ชนะ · ") + x.ranking.map((r) => `ทีม ${r.team} ${p1(r.pct)}`).join(" · ")} style={{ background: wn ? tc(wn) : "#98A2B3" }}>{+x.day.slice(8)}<b>{wn || "–"}</b></span>; })}</div>}
        {d.champions.length > 0 && <div className="ar-champs"><b className="small">แชมป์ประจำสัปดาห์</b>{d.champions.map((c) => <span key={c.week} className="ar-champ" style={{ borderColor: tc(c.team) }}><Trophy size={12} color={tc(c.team)} /> {dShort(c.week)} ทีม {c.team}</span>)}</div>}
      </>}
    </div>
  );
}

// ---------- อันดับทั้งบริษัท ----------
function Board({ supabase }) {
  const [period, setPeriod] = useState("month");
  const [metric, setMetric] = useState("orders");
  const [team, setTeam] = useState("");
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => { setRows(null); supabase.rpc("arena_board", { p_period: period }).then(({ data, error }) => (error ? setErr(errText(error)) : setRows(data || []))); }, [period]);
  const def = BOARD_METRICS.find((m) => m[0] === metric);
  const list = useMemo(() => (rows || []).filter((r) => r[metric] != null && (!team || r.team === team)).sort((a, b) => (def[3] ? a[metric] - b[metric] : b[metric] - a[metric])), [rows, metric, team]);
  const meAll = useMemo(() => (rows || []).filter((r) => r[metric] != null).sort((a, b) => (def[3] ? a[metric] - b[metric] : b[metric] - a[metric])).findIndex((r) => r.is_me), [rows, metric]);
  const teams = [...new Set((rows || []).map((r) => r.team))].sort();
  if (err) return <div className="banner-warn">{err}</div>;
  return (
    <div className="card">
      <div className="ar-sec"><h4>อันดับทั้งบริษัท</h4>
        <div className="seg">{[["day", "วันนี้"], ["week", "สัปดาห์"], ["month", "เดือน"]].map(([k, l]) => <button key={k} className={"seg-btn" + (period === k ? " on" : "")} onClick={() => setPeriod(k)}>{l}</button>)}</div>
        {meAll >= 0 && <span className="ar-mine">คุณอันดับ <b>#{meAll + 1}</b> จาก {(rows || []).filter((r) => r[metric] != null).length} คน</span>}</div>
      <div className="ar-filters">
        <div className="seg">{BOARD_METRICS.filter((m) => period === "month" || !["qa_score", "return_rate", "return_rate_amt"].includes(m[0])).map(([k, l]) => <button key={k} className={"seg-btn" + (metric === k ? " on" : "")} onClick={() => setMetric(k)}>{l}</button>)}</div>
        <div className="chip-row">{["", ...teams].map((t) => <button key={t || "all"} className={"chip" + (team === t ? " chip-on" : "")} onClick={() => setTeam(t)}>{t ? <><TeamDot t={t} /> ทีม {t}</> : "ทุกทีม"}</button>)}</div>
      </div>
      {!rows ? <p className="muted">กำลังโหลด…</p> : !list.length ? <p className="muted small">ยังไม่มีข้อมูลในช่วงนี้</p> : <>
        <div className="podium">{[1, 0, 2].filter((i) => list[i]).map((i) => (
          <div key={list[i].emp_code} className={"pod p" + (i + 1) + (list[i].is_me ? " me" : "")}>
            <b><TeamDot t={list[i].team} />{list[i].nickname}</b><span>{def[2](list[i][metric])}</span><div className="pod-bar">{i + 1}</div></div>))}</div>
        <ol className="board-list ar-board" start={4}>{list.slice(3).map((r, j) => (
          <li key={r.emp_code} className={r.is_me ? "me" : ""}><span className="board-rank">{j + 4}</span>
            <span className="board-name"><TeamDot t={r.team} />{r.nickname} <small className="muted">ทีม {r.team}{r.rank ? ` · ${r.rank}` : ""}</small></span>
            <span className="board-val">{def[2](r[metric])}</span></li>))}</ol>
        <p className="muted small">ไม่แสดงยอดขายเป็นบาทของแต่ละคน · QA และตีกลับดูได้รายเดือน{def[3] ? " · ตีกลับยิ่งน้อยยิ่งดี" : ""}</p>
      </>}
    </div>
  );
}

// ---------- ความเคลื่อนไหวรวม ----------
function Feed({ supabase, viewing }) {
  const [feed, setFeed] = useState(null);
  const [people, setPeople] = useState([]);
  const [pick, setPick] = useState(false);
  const [to, setTo] = useState(null);
  const [err, setErr] = useState("");
  const load = useCallback(() => supabase.rpc("arena_feed").then(({ data, error }) => (error ? setErr(errText(error)) : setFeed(data || []))), []);
  useEffect(() => { load(); supabase.rpc("arena_people").then(({ data }) => setPeople(data || [])); }, []);
  const clap = async (id) => { if (viewing) return; const { error } = await supabase.rpc("feed_clap", { p_id: id }); if (error) setErr(error.message); else load(); };
  if (err) return <div className="banner-warn">{err}</div>;
  return (
    <div className="card">
      <div className="ar-sec"><h4>ความเคลื่อนไหวรวมทุกทีม</h4>{!viewing && <button className="btn-primary" onClick={() => setPick(true)}><HandHeart size={15} /> ส่งกำลังใจข้ามทีม</button>}</div>
      {!feed ? <p className="muted">กำลังโหลด…</p> : !feed.length ? <p className="muted small">ยังไม่มีความเคลื่อนไหว</p> : <div className="ar-feed">{feed.map((f) => (
        <div key={f.id} className={"pulse-row k-" + f.kind}><span className="feed-ico" style={{ color: tc(f.team) }}>{feedIcon(f.kind)}</span>
          <span className="pulse-t">{f.team && f.team !== "*" && <span className="ar-tag" style={{ background: tc(f.team) }}>{f.team}</span>}{feedText(f)}
            <small className="muted"> · {new Date(f.at).toLocaleString("th-TH", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</small></span>
          {f.kind !== "kudos" && <button className={"clap" + (f.clapped ? " on" : "")} disabled={viewing} onClick={() => clap(f.id)} aria-label="ปรบมือ" aria-pressed={f.clapped}><Heart size={13} fill={f.clapped ? "currentColor" : "none"} /> {f.claps || ""}</button>}
        </div>))}</div>}
      {pick && <Modal title="ส่งกำลังใจให้ใคร" onClose={() => setPick(false)}>
        <div className="ar-people">{[...new Set(people.map((p) => p.team))].map((t) => <div key={t}><b className="small"><TeamDot t={t} /> ทีม {t}</b>
          <div className="chip-row">{people.filter((p) => p.team === t).map((p) => <button key={p.employee_id} className="chip" onClick={() => { setPick(false); setTo(p); }}>{p.nickname}</button>)}</div></div>)}</div>
      </Modal>}
      {to && <KudosModal supabase={supabase} to={to} onClose={() => setTo(null)} onDone={() => { setTo(null); load(); }} />}
    </div>
  );
}

// ---------- ท้าดวล ----------
// พนักงานท้ากันเอง (ตัวต่อตัว) · ผู้ดูแล/หัวหน้าไม่ลงดวลเอง แต่ "เสนอท้าดวล" จัดคู่ให้พนักงาน
const KINDS = [["person", "คนกับคน"], ["team", "ทีมกับทีม"], ["p_team", "คนกับค่าเฉลี่ยทีม"], ["team_co", "ทีมกับค่าเฉลี่ยบริษัท"], ["group", "ดวลกลุ่ม"]];
const PROPOSE_METRICS = ["orders", "sales", "pct_target", "conversion", "lead_calls", "promo_orders", "lead_called", "lead_sold", "lead_close", "answered", "called", "days_hit", "callbacks"];
const STAFF_METRICS = ["orders", "sales", "pct_target", "conversion", "answered", "called", "lead_sold", "days_hit"];
// ตัววัดทั้งหมดที่ระบบตัดสินดวลได้ · ต้องตรงกับ _duel_metric_ok · ยอดขายแสดงยอดเงินจริงเฉพาะในท้าดวล (หน้าอื่นยังซ่อนยอดเงินของคนอื่น)
export const DUEL_METRICS = ["orders", "sales", "pct_target", "conversion", "answered", "called", "days_hit", "talk_hours", "callbacks", "lead_called", "lead_sold", "lead_close", "lead_calls", "promo_orders"];
const okList = (l, dflt) => (Array.isArray(l) ? l : dflt).filter((m) => DUEL_METRICS.includes(m));

// ตรวจก่อนส่ง: ใครไม่ได้ทำงาน (หยุด/ลา) วันไหนในช่วงดวล · ใครไม่มีเป้า (ตัววัดที่ใช้เป้า)
function DuelCheck({ supabase, p }) {
  const [rows, setRows] = useState([]);
  const key = JSON.stringify(p);
  useEffect(() => {
    if (!p.d_from || !p.d_to || p.d_to < p.d_from) { setRows([]); return; }
    let on = true;
    const t = setTimeout(() => supabase.rpc("duel_check", { p }).then(({ data }) => on && setRows(data || [])), 250);
    return () => { on = false; clearTimeout(t); };
  }, [key]);
  if (!rows.length) return null;
  const d = (x) => thD(x, false).replace(/ \d{4}$/, "");
  return <div className="ar-warn" role="status"><b>ตรวจก่อนส่ง</b>{rows.map((r) => <span key={r.name}>{r.name}: {[r.off?.length ? `ไม่ได้ทำงาน ${r.off.map(d).join(", ")}` : "", r.no_target ? "ยังไม่มีเป้าในช่วงนี้" : ""].filter(Boolean).join(" · ")}</span>)}
    <i>นับตามที่ทำได้จริง วันที่ไม่ได้ทำงานไม่ถูกหักหรือชดเชย</i></div>;
}
const ST = { review: "รออนุมัติ", pending: "รอตอบรับ", active: "กำลังดวล", done: "จบแล้ว" };
const ANS = (x) => (x === true ? "รับแล้ว" : x === false ? "ปฏิเสธ" : "รอตอบ");


// ---------- หน้าต่างท้าดวลแบบ "ประกาศศึก": แถบ VS ด้านบน (สองฝั่ง ช่วงวันที่ เดิมพัน EXP) · ฟอร์มด้านล่าง · ปุ่มติดล่าง ----------
// ปิดได้ด้วย ✕ / Esc / กดนอกกรอบ · ภาพเคลื่อนไหวครั้งเดียวตอนเปิด (ปิดเองถ้าเครื่องตั้งลดการเคลื่อนไหว)
const initial = (n) => (n || "?").trim().slice(0, 1);
function DuelShell({ title, onClose, a, b, range, exp, children }) {
  const panel = useRef(null), closeRef = useRef(onClose); closeRef.current = onClose;
  useEffect(() => {
    const back = document.activeElement; panel.current?.focus();
    const k = (e) => { if (e.key === "Escape") closeRef.current(); };
    window.addEventListener("keydown", k);
    return () => { window.removeEventListener("keydown", k); if (back?.focus && document.contains(back)) back.focus(); };
  }, []);
  const side = (x, cls) => <div className={"dv-side " + cls} style={{ "--side": x.color || "#64748B" }}>
    <span className="dv-av" aria-hidden="true">{x.empty ? "?" : initial(x.name)}</span>
    <b className={x.empty ? "dv-empty" : ""}>{x.name}</b>{x.sub && <small>{x.sub}</small>}</div>;
  return (
    <div className="modal-overlay dv-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dv-panel" role="dialog" aria-modal="true" aria-labelledby="dv-title" tabIndex={-1} ref={panel}>
        <header className="dv-stage">
          <div className="dv-top"><h3 id="dv-title"><Swords size={18} /> {title}</h3>
            <button type="button" className="dv-x" aria-label="ปิดหน้าต่าง" title="ปิดหน้าต่าง (Esc)" onClick={onClose}><X size={20} /></button></div>
          <div className="dv-vs">{side(a, "a")}<span className="dv-vs-mark" aria-label="ปะทะ">VS</span>{side(b, "b")}</div>
          <div className="dv-meta">{range && <span className="dv-range">{range}</span>}<span className="dv-stake"><Trophy size={15} /> ผู้ชนะได้ +{exp} EXP</span></div>
        </header>
        <div className="dv-body">{children}</div>
      </div>
    </div>
  );
}

function DuelModal({ supabase, cfg, onClose, onDone }) {
  const [people, setPeople] = useState([]);
  const t0 = bkk(), maxD = cfg?.max_days ?? 7;
  const [v, setV] = useState({ b_emp: "", metric: "orders", start: t0, len: 1, source: "lead", note: "" });
  const lens = [1, 3, 7].filter((n) => n <= maxD), dTo = plus(v.start, v.len - 1);
  const opp = people.find((p) => p.employee_id === v.b_emp);
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { supabase.rpc("arena_people").then(({ data }) => setPeople(data || [])); }, []);
  const set = (k, x) => setV((o) => ({ ...o, [k]: x }));
  const teams = [...new Set(people.map((p) => p.team))].sort();
  const submit = async () => {
    setBusy(true); setErr("");
    const { error } = await supabase.rpc("duel_create", { p: { kind: "person", b_emp: v.b_emp || null, metric: v.metric, d_from: v.start, d_to: dTo, source: srcOf(v.metric, v.source), note: v.note } });
    setBusy(false); if (error) setErr(errText(error)); else onDone();
  };
  return (
    <DuelShell title="ท้าดวล" onClose={onClose} exp={cfg?.exp ?? 30} range={`${fmtRange(v.start, dTo)} · ${v.len} วัน`}
      a={{ name: "คุณ", color: "#E5383B" }} b={opp ? { name: opp.nickname, sub: `ทีม ${opp.team}`, color: tc(opp.team) } : { name: "เลือกคู่ดวล", empty: true }}>
      <div className="ms-form">
        <label className="field"><span>คู่ดวล (ทุกทีม)</span><select value={v.b_emp} onChange={(e) => set("b_emp", e.target.value)}><option value="">เลือก…</option>
          {teams.map((t) => <optgroup key={t} label={`ทีม ${t}`}>{people.filter((p) => p.team === t).map((p) => <option key={p.employee_id} value={p.employee_id}>{p.nickname} ({p.emp_code}){p.level ? ` · Lv.${p.level}` : ""}</option>)}</optgroup>)}</select></label>
        <label className="field"><span>วัดกันที่</span><select value={v.metric} onChange={(e) => set("metric", e.target.value)}>{okList(cfg?.metrics, STAFF_METRICS).map((m) => <option key={m} value={m}>{metricName(m)}</option>)}</select></label>
        <div className="ms-row">
          <div className="field"><span>เริ่มวันที่</span><div className="ar-start">
            <div className="seg">{[[t0, "วันนี้"], [plus(t0, 1), "พรุ่งนี้"]].map(([d, l]) => <button key={l} type="button" aria-pressed={v.start === d} className={"seg-btn" + (v.start === d ? " on" : "")} onClick={() => set("start", d)}>{l}</button>)}</div>
            <input type="date" aria-label="เลือกวันเริ่ม" value={v.start} min={t0} onChange={(e) => e.target.value && set("start", e.target.value)} /></div></div>
          <div className="field"><span>ระยะเวลา</span><div className="seg">{lens.map((n) => <button key={n} type="button" aria-pressed={v.len === n} className={"seg-btn" + (v.len === n ? " on" : "")} onClick={() => set("len", n)}>{n} วัน</button>)}</div></div>
        </div>
        <p className="ar-range">แข่ง <b>{fmtRange(v.start, dTo)}</b> ({v.len} วัน) · จบ {thD(dTo, false)} เวลา 23:59</p>
        <DuelCheck supabase={supabase} p={{ kind: "person", b_emp: v.b_emp || null, metric: v.metric, d_from: v.start, d_to: dTo }} />
        <SourcePick metric={v.metric} value={v.source} onChange={(k) => set("source", k)} />
        <label className="field"><span>คำท้า (ไม่บังคับ)</span><input value={v.note} maxLength={120} onChange={(e) => set("note", e.target.value)} placeholder="เช่น วันนี้ใครปิดได้มากกว่า เลี้ยงชานม!" /></label>
        <p className="muted small" style={{ margin: 0 }}>ผู้ชนะได้ +{cfg?.exp ?? 30} EXP · เสมอไม่มีใครได้ · อีกฝ่ายต้องกดรับคำท้าก่อน{cfg?.approve_staff ? " · หัวหน้าต้องอนุมัติก่อนส่งถึงคู่ดวล" : ""}</p>
        {err && <div className="banner-error">{err}</div>}
        <div className="modal-actions"><button className="btn-ghost" onClick={onClose}>ยกเลิก</button><button className="btn-primary" disabled={busy || !v.b_emp} onClick={submit}><Swords size={15} /> ส่งคำท้า</button></div>
      </div>
    </DuelShell>
  );
}

function ProposeModal({ supabase, cfg, onClose, onDone }) {
  const [people, setPeople] = useState([]);
  const t0 = bkk();
  const [v, setV] = useState({ kind: "person", a_emp: "", b_emp: "", a_team: "", b_team: "", members: [], metric: "orders", source: "lead", d_from: t0, d_to: plus(t0, 6), exp: cfg?.exp ?? 30, mode: "optional", note: "" });
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { supabase.rpc("arena_people").then(({ data }) => setPeople(data || [])); }, []);
  const set = (k, x) => setV((o) => ({ ...o, [k]: x }));
  const teams = [...new Set(people.map((p) => p.team))].sort();
  const teamOn = v.kind === "team" || v.kind === "team_co";
  const Person = ({ k, label }) => <label className="field"><span>{label}</span><select value={v[k]} onChange={(e) => set(k, e.target.value)}><option value="">เลือก…</option>
    {teams.map((t) => <optgroup key={t} label={`ทีม ${t}`}>{people.filter((p) => p.team === t).map((p) => <option key={p.employee_id} value={p.employee_id}>{p.nickname} ({p.emp_code})</option>)}</optgroup>)}</select></label>;
  const Team = ({ k, label }) => <label className="field"><span>{label}</span><select value={v[k]} onChange={(e) => set(k, e.target.value)}><option value="">เลือก…</option>{teams.map((t) => <option key={t} value={t}>ทีม {t}</option>)}</select></label>;
  const toggle = (id) => set("members", v.members.includes(id) ? v.members.filter((x) => x !== id) : [...v.members, id]);
  const pn = (id) => people.find((p) => p.employee_id === id);
  const P = (id, ph) => { const p = pn(id); return p ? { name: p.nickname, sub: `ทีม ${p.team}`, color: tc(p.team) } : { name: ph, empty: true }; };
  const T = (t, ph, sub) => (t ? { name: `ทีม ${t}`, sub, color: tc(t) } : { name: ph, empty: true });
  const stage = v.kind === "person" ? { a: P(v.a_emp, "ฝั่ง A"), b: P(v.b_emp, "ฝั่ง B") }
    : v.kind === "team" ? { a: T(v.a_team, "เลือกทีม", "ค่าเฉลี่ยต่อคน"), b: T(v.b_team, "เลือกทีม", "ค่าเฉลี่ยต่อคน") }
    : v.kind === "p_team" ? { a: P(v.a_emp, "เลือกพนักงาน"), b: T(v.b_team, "เลือกทีม", "ค่าเฉลี่ยทีม") }
    : v.kind === "team_co" ? { a: T(v.a_team, "เลือกทีม", "ค่าเฉลี่ยต่อคน"), b: { name: "ทั้งบริษัท", sub: "ค่าเฉลี่ยต่อคน", color: "#475467" } }
    : { a: { name: "ดวลกลุ่ม", sub: `${v.members.length} คน`, color: "#E5383B" }, b: { name: "ใครจะชนะ", sub: "อันดับ 1 ได้ EXP", color: "#3A86FF" } };
  const ready = { person: v.a_emp && v.b_emp && v.a_emp !== v.b_emp, team: v.a_team && v.b_team && v.a_team !== v.b_team, p_team: v.a_emp && v.b_team, team_co: v.a_team, group: v.members.length >= 3 }[v.kind];
  const submit = async () => {
    setBusy(true); setErr("");
    const { error } = await supabase.rpc("duel_propose", { p: { ...v, source: srcOf(v.metric, v.source), exp: num(v.exp), mode: teamOn ? "mandatory" : v.mode } });
    setBusy(false); if (error) setErr(errText(error)); else onDone();
  };
  const expWho = { person: "ผู้ชนะ", team: "คนในทีมที่ชนะที่ได้ทำงานในช่วงดวล", p_team: "พนักงาน ถ้าชนะค่าเฉลี่ยทีม", team_co: "คนในทีมที่ได้ทำงานในช่วงดวล ถ้าชนะค่าเฉลี่ยบริษัท", group: "อันดับ 1 ของกลุ่ม (เสมอกันไม่มีใครได้)" }[v.kind];
  return (
    <DuelShell title="เสนอท้าดวล" onClose={onClose} exp={num(v.exp)} range={v.d_from && v.d_to >= v.d_from ? `${fmtRange(v.d_from, v.d_to)} · ${nDays(v.d_from, v.d_to)} วัน` : ""} {...stage}>
      <div className="ms-form">
        <div className="seg ar-kinds">{KINDS.map(([k, l]) => <button key={k} className={"seg-btn" + (v.kind === k ? " on" : "")} onClick={() => set("kind", k)}>{l}</button>)}</div>
        {v.kind === "person" && <div className="ms-row"><Person k="a_emp" label="ฝั่ง A" /><Person k="b_emp" label="ฝั่ง B" /></div>}
        {v.kind === "team" && <div className="ms-row"><Team k="a_team" label="ทีม" /><Team k="b_team" label="ปะทะทีม" /></div>}
        {v.kind === "p_team" && <div className="ms-row"><Person k="a_emp" label="พนักงาน" /><Team k="b_team" label="เทียบกับค่าเฉลี่ยของทีม" /></div>}
        {v.kind === "team_co" && <div className="ms-row"><Team k="a_team" label="ทีม (ค่าเฉลี่ยต่อคน)" /><label className="field"><span>เทียบกับ</span><input value="ค่าเฉลี่ยทั้งบริษัท" disabled /></label></div>}
        {v.kind === "group" && <div className="field"><span>สมาชิกกลุ่ม (อย่างน้อย 3 คน · เลือกแล้ว {v.members.length})</span>
          <div className="ar-pick">{teams.map((t) => <div key={t}><b className="small"><TeamDot t={t} /> ทีม {t}</b>{people.filter((p) => p.team === t).map((p) =>
            <label key={p.employee_id} className="ar-tog"><input type="checkbox" checked={v.members.includes(p.employee_id)} onChange={() => toggle(p.employee_id)} /> {p.nickname}</label>)}</div>)}</div></div>}
        <div className="ms-row">
          <label className="field"><span>วัดกันที่</span><select value={v.metric} onChange={(e) => set("metric", e.target.value)}>{okList(cfg?.propose_metrics, PROPOSE_METRICS).map((m) => <option key={m} value={m}>{metricName(m)}</option>)}</select></label>
          <label className="field"><span>ตั้งแต่</span><input type="date" value={v.d_from} min={!teamOn && v.mode === "optional" ? t0 : undefined} onChange={(e) => set("d_from", e.target.value)} /></label>
          <label className="field"><span>ถึง</span><input type="date" value={v.d_to} min={v.d_from} onChange={(e) => set("d_to", e.target.value)} /></label>
          <label className="field"><span>EXP ผู้ชนะ</span><input type="number" min={0} max={1000} value={v.exp} onChange={(e) => set("exp", e.target.value)} /></label>
        </div>
        {v.d_from && v.d_to >= v.d_from && <p className="ar-range">แข่ง <b>{fmtRange(v.d_from, v.d_to)}</b> ({nDays(v.d_from, v.d_to)} วัน) · จบ {thD(v.d_to, false)} เวลา 23:59</p>}
        <DuelCheck supabase={supabase} p={{ kind: v.kind, a_emp: v.a_emp || null, b_emp: v.b_emp || null, members: v.members, metric: v.metric, d_from: v.d_from, d_to: v.d_to }} />
        <SourcePick metric={v.metric} value={v.source} onChange={(k) => set("source", k)} />
        {!teamOn ? <div className="seg">{[["optional", "พนักงานรับ/ปฏิเสธได้"], ["mandatory", "ดวลบังคับ (เริ่มทันที)"]].map(([k, l]) => <button key={k} className={"seg-btn" + (v.mode === k ? " on" : "")} onClick={() => set("mode", k)}>{l}</button>)}</div>
          : <p className="muted small" style={{ margin: 0 }}>ดวลระดับทีมเริ่มทันที ไม่ต้องรอตอบรับ</p>}
        <label className="field"><span>ข้อความถึงผู้เข้าดวล (ไม่บังคับ)</span><input value={v.note} maxLength={160} onChange={(e) => set("note", e.target.value)} placeholder="เช่น สัปดาห์นี้ใครโทรได้มากกว่า" /></label>
        <p className="muted small" style={{ margin: 0 }}>+{num(v.exp)} EXP ให้{expWho} · {!teamOn && v.mode === "optional" ? (v.kind === "group" ? "ตอบได้ถึงสิ้นวันเริ่ม แข่งกับคนที่รับ (ต้องรับอย่างน้อย 2 คน)" : "ต้องรับภายในสิ้นวันเริ่ม ถ้ามีคนปฏิเสธหรือไม่ตอบ ดวลจะยกเลิก") : "เริ่มตามวันที่ตั้งไว้ ไม่ต้องรอตอบรับ"}{teamOn || v.kind === "p_team" ? " · ค่าเฉลี่ยนับเฉพาะคน ที่ได้ทำงานในช่วงดวล สมาชิกทีมล็อกตอนเริ่ม" : ""}</p>
        {err && <div className="banner-error">{err}</div>}
        <div className="modal-actions"><button className="btn-ghost" onClick={onClose}>ยกเลิก</button><button className="btn-primary" disabled={busy || !ready} onClick={submit}><Swords size={15} /> เสนอท้าดวล</button></div>
      </div>
    </DuelShell>
  );
}

function DuelWhen({ d }) {
  const t = bkk(), s = srcOf(d.metric, d.source), n = nDays(d.d_from, d.d_to);
  const when = d.status === "done" ? "จบแล้ว" : d.judging ? (s === "bc" ? `รอข้อมูล BC ถึง ${thD(d.d_to, false)}${d.bc_last ? ` (ตอนนี้ถึง ${thD(d.bc_last, false)})` : ""}` : "ตัดสินผลรอบกลางคืน")
    : (d.status === "pending" || d.status === "review") ? `ต้องตอบรับภายใน ${d.d_from === t ? "วันนี้" : thD(d.d_from, false)} 23:59 ไม่งั้นยกเลิก`
    : d.d_from > t ? `เริ่ม ${thD(d.d_from, false)}` : d.d_to === t ? "วันสุดท้าย · จบ 23:59" : `เหลือ ${nDays(t, d.d_to)} วัน · จบ ${thD(d.d_to, false)} 23:59`;
  return <p className="ar-when small"><b>{fmtRange(d.d_from, d.d_to)}</b> ({n} วัน) · <span className={"ar-src-tag " + s}>{SRC[s][0]}</span>{["team", "team_co", "p_team"].includes(d.kind) ? " · เฉลี่ยต่อคนที่ได้ทำงาน" : ""} · {when}</p>;
}

function DuelCard({ d, viewing, admin, act }) {
  const a = +d.a_value || 0, b = +d.b_value || 0, tot = a + b || 1, mine = d.me;
  const tag = d.proposed ? (d.mode === "mandatory" ? "ดวลบังคับ" : "หัวหน้าเสนอ") : "ท้ากันเอง";
  const res = d.results || [];
  const gWin = d.kind === "group" && d.status === "done" && d.winner !== "tie" ? res.find((r) => r.id === d.winner) : null;
  return (
    <div className={"ar-duel s-" + d.status + (mine ? " mine" : "") + (d.need_reply ? " need" : "")}>
      <div className="ar-duel-h"><span className="muted small"><b className="ar-tag">{tag}</b> {metricName(d.metric)} · +{d.exp} EXP</span>
        <span className="ar-st">{d.judging ? "รอผลตัดสิน" : ST[d.status]}</span></div>
      <DuelWhen d={d} />
      {d.kind === "group" ? <div className="ar-grp">{res.map((r, i) => <div key={r.id} className={gWin?.id === r.id ? "win" : ""}><span className="muted small">{d.status === "done" || d.status === "active" ? `#${i + 1}` : ""}</span><TeamDot t={r.team} /><b>{r.name}</b>
          {d.status === "pending" && <em className="small muted">{ANS(r.answer)}</em>}<strong>{r.value != null ? fmtMetric(d.metric, r.value) : "–"}</strong></div>)}</div>
        : <>
          <div className="ar-vs">
            <div className={d.winner === "a" ? "win" : ""}><TeamDot t={d.a_team} /><b>{d.a_name}</b><strong>{d.a_value != null ? fmtMetric(d.metric, d.a_value) : "–"}</strong></div>
            <span className="ar-x">VS</span>
            <div className={"r" + (d.winner === "b" ? " win" : "")}><strong>{d.b_value != null ? fmtMetric(d.metric, d.b_value) : "–"}</strong><b>{d.b_name}</b>{d.b_team && <TeamDot t={d.b_team} />}</div>
          </div>
          {d.status !== "pending" && d.status !== "review" && <div className="ar-tug"><i style={{ width: `${(a / tot) * 100}%`, background: tc(d.a_team) }} /><i style={{ width: `${(b / tot) * 100}%`, background: d.kind === "team_co" ? "#64748B" : tc(d.b_team) }} /></div>}
        </>}
      {d.note && <p className="small muted" style={{ margin: "4px 0 0" }}>“{d.note}”</p>}
      {d.status === "pending" && d.proposed && d.kind !== "group" && d.invited?.length > 0 && <p className="small muted" style={{ margin: 0 }}>{d.invited.map((x) => `${x.name}: ${ANS(x.answer)}`).join(" · ")}</p>}
      {d.status === "done" && <p className="small" style={{ margin: "4px 0 0" }}>{d.winner === "tie" ? "เสมอ ไม่มีใครได้ EXP" : <><Flame size={13} color="#EA580C" /> {gWin ? gWin.name : d.winner === "a" ? d.a_name : d.b_name} ชนะ{!gWin && mine === d.winner ? " · คุณได้ EXP!" : ""}</>}</p>}
      {!viewing && d.need_reply && <div className="ar-duel-act"><span className="muted small">{d.proposed ? "หัวหน้าเสนอดวลนี้ให้คุณ" : `${d.a_name} ท้าคุณ`}</span><button className="btn-primary small" onClick={() => act("respond", d.id, true)}><Check size={13} /> รับคำท้า</button><button className="btn-ghost small" onClick={() => act("respond", d.id, false)}><X size={13} /> ปฏิเสธ</button></div>}
      {!viewing && !admin && !d.proposed && (d.status === "pending" || d.status === "review") && mine === "a" && <div className="ar-duel-act"><span className="muted small">{d.status === "review" ? "รอหัวหน้าอนุมัติ" : `รอ ${d.b_name} รับคำท้า`}</span><button className="btn-ghost small" onClick={() => act("respond", d.id, false)}>ยกเลิก</button></div>}
      {admin && d.status === "review" && <div className="ar-duel-act"><span className="muted small">{d.a_name} ขอท้า {d.b_name}</span><button className="btn-primary small" onClick={() => act("review", d.id, true)}><Check size={13} /> อนุมัติ</button><button className="btn-ghost small" onClick={() => act("review", d.id, false)}><X size={13} /> ไม่อนุมัติ</button></div>}
      {admin && (d.status === "pending" || d.status === "review" || (d.status === "active" && !d.judging)) && <div className="ar-duel-act"><button className="btn-ghost small" onClick={() => act("cancel", d.id)}>ยกเลิกดวล</button></div>}
    </div>);
}

function Duels({ supabase, viewing, admin, canDuel = true, wide = false }) {
  const [list, setList] = useState(null);
  const [cfg] = useSetting(supabase, "arena");
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState("");
  const [f, setF] = useState("all");
  const load = () => supabase.rpc("arena_duels").then(({ data, error }) => (error ? setErr(errText(error)) : setList(data || [])));
  useEffect(() => { load(); }, []);
  const act = async (what, id, yes) => {
    if (what === "cancel" && !window.confirm("ยกเลิกดวลนี้?")) return;
    const { error } = what === "respond" ? await supabase.rpc("duel_respond", { p_id: id, p_accept: yes })
      : what === "review" ? await supabase.rpc("duel_review", { p_id: id, p_ok: yes }) : await supabase.rpc("duel_cancel", { p_id: id });
    if (error) setErr(errText(error)); else { setErr(""); load(); }
  };
  const dc = cfg?.duels;
  if (dc && dc.enabled === false) return <div className="card muted">ปิดการท้าดวลอยู่</div>;
  const cnt = (s) => (list || []).filter((d) => d.status === s).length;
  const shown = (list || []).filter((d) => f === "all" || d.status === f || (f === "mine" && d.need_reply));
  const filters = [["all", "ทั้งหมด"], ...(admin ? [["review", `รออนุมัติ (${cnt("review")})`]] : [["mine", `รอคุณตอบ (${(list || []).filter((d) => d.need_reply).length})`]]), ["pending", "รอตอบรับ"], ["active", "กำลังดวล"], ["done", "จบแล้ว"]];
  const listEl = !list ? <p className="muted">กำลังโหลด…</p> : !shown.length ? <p className="muted small">{admin ? "ยังไม่มีดวล · กด เสนอท้าดวล เพื่อจัดคู่ให้พนักงาน" : "ยังไม่มีการดวล · ท้าเพื่อนต่างทีมดูสิ"}</p>
    : <div className={"ar-duels" + (wide ? " wide" : "")}>{shown.map((d) => <DuelCard key={d.id} d={d} viewing={viewing} admin={admin} act={act} />)}</div>;
  const kinds = KINDS.map(([k, l]) => [l, (list || []).filter((d) => d.kind === k).length]);
  const maxK = Math.max(1, ...kinds.map((x) => x[1]));
  return (
    <div className={wide ? "ar-dl" : ""}>
      <div className="card">
        <div className="ar-sec"><h4><Swords size={16} /> {admin ? "เสนอท้าดวล" : "ท้าดวล"}</h4>{!viewing && (admin || canDuel) && <button className="btn-primary" onClick={() => setOpen(true)}><Plus size={15} /> {admin ? "เสนอท้าดวล" : "ท้าดวล"}</button>}</div>
        {wide && <div className="seg" style={{ marginBottom: 10 }}>{filters.map(([k, l]) => <button key={k} className={"seg-btn" + (f === k ? " on" : "")} onClick={() => setF(k)}>{l}</button>)}</div>}
        {err && <div className="banner-error">{err}</div>}
        {listEl}
      </div>
      {wide && <div className="sx-stack">
        <div className="card"><h4>ภาพรวมดวล (14 วันล่าสุด)</h4><div className="ar-stat">{["review", "pending", "active", "done"].map((s) => <div key={s}><strong>{cnt(s)}</strong><span>{ST[s]}</span></div>)}</div></div>
        <div className="card"><h4>รูปแบบคู่ดวล</h4>{kinds.map(([l, n]) => <div key={l} className="ar-kind"><span className="small">{l}</span><i><b style={{ width: `${(n / maxK) * 100}%` }} /></i><strong className="small">{n}</strong></div>)}</div>
        <div className="card small muted">{admin ? "ผู้ดูแลและหัวหน้าไม่ลงดวลเอง แต่จัดคู่ให้พนักงาน เลือกได้ว่าให้รับ/ปฏิเสธได้ หรือเป็นดวลบังคับ · พนักงานยังท้ากันเองได้" + (dc?.approve_staff ? " และต้องผ่านการอนุมัติจากหัวหน้าก่อน" : "") : "ชนะดวลได้ EXP · เสมอไม่มีใครได้ · ไม่มีการแสดงยอดขายเป็นบาท"}</div>
      </div>}
      {open && (admin ? <ProposeModal supabase={supabase} cfg={dc} onClose={() => setOpen(false)} onDone={() => { setOpen(false); load(); }} />
        : <DuelModal supabase={supabase} cfg={dc} onClose={() => setOpen(false)} onDone={() => { setOpen(false); load(); }} />)}
    </div>
  );
}

// ---------- ตั้งค่า (ผู้ดูแล) ----------
function ArenaSettings({ supabase, flash, fail }) {
  const [c, setC] = useSetting(supabase, "arena");
  const [chat, setChat] = useSetting(supabase, "chat");
  if (!c || !chat) return <p className="muted">กำลังโหลด…</p>;
  const set = (path, x) => setC((o) => { const n = structuredClone(o); let t = n; path.slice(0, -1).forEach((k) => { t[k] = t[k] || {}; t = t[k]; }); t[path.at(-1)] = x; return n; });
  const Tog = ({ path, label, obj = c, onSet = set }) => <label className="ar-tog"><input type="checkbox" checked={!!path.reduce((o, k) => o?.[k], obj)} onChange={(e) => onSet(path, e.target.checked)} /> {label}</label>;
  const setChatK = (path, x) => setChat((o) => { const n = structuredClone(o); let t = n; path.slice(0, -1).forEach((k) => { t[k] = t[k] || {}; t = t[k]; }); t[path.at(-1)] = x; return n; });
  return (
    <div className="sx-stack">
      <div className="card"><h4>เปิด/ปิด</h4><div className="ar-togs">
        <Tog path={["enabled"]} label="เปิด Telesale Arena" /><Tog path={["cross_board"]} label="อันดับทั้งบริษัท" /><Tog path={["cross_feed"]} label="ความเคลื่อนไหวรวม + ส่งกำลังใจข้ามทีม" />
        <Tog path={["league", "enabled"]} label="ลีกทีม + แชมป์ประจำสัปดาห์" /><Tog path={["duels", "enabled"]} label="ท้าดวล" /><Tog path={["duels", "approve_staff"]} label="ดวลที่พนักงานท้ากันเอง ต้องให้หัวหน้าอนุมัติก่อน" />
        <Tog path={["rooms", "all"]} label="ห้องแชทรวมทุกทีม" obj={chat} onSet={setChatK} /><Tog path={["dm_cross"]} label="คุยส่วนตัวข้ามทีม" obj={chat} onSet={setChatK} />
      </div></div>
      <div className="card"><h4>แต้มและรางวัล</h4><div className="ms-row">
        <label className="field"><span>แต้มทีมชนะรายวัน</span><input type="number" value={c.league?.win_points ?? 3} onChange={(e) => set(["league", "win_points"], num(e.target.value))} /></label>
        <label className="field"><span>แต้มอันดับ 2</span><input type="number" value={c.league?.second_points ?? 1} onChange={(e) => set(["league", "second_points"], num(e.target.value))} /></label>
        <label className="field"><span>EXP ทีมแชมป์ประจำสัปดาห์ (ต่อคน)</span><input type="number" value={c.league?.weekly_bonus_exp ?? 50} onChange={(e) => set(["league", "weekly_bonus_exp"], num(e.target.value))} /></label>
        <label className="field"><span>EXP ผู้ชนะดวล</span><input type="number" value={c.duels?.exp ?? 30} onChange={(e) => set(["duels", "exp"], num(e.target.value))} /></label>
        <label className="field"><span>ดวลที่พนักงานท้ากันเอง นานสุด (วัน)</span><input type="number" value={c.duels?.max_days ?? 7} onChange={(e) => set(["duels", "max_days"], num(e.target.value))} /></label>
        <label className="field"><span>ดวลค้างได้ต่อคน</span><input type="number" value={c.duels?.max_open ?? 3} onChange={(e) => set(["duels", "max_open"], num(e.target.value))} /></label>
        <label className="field"><span>ดวลที่หัวหน้าเสนอ นานสุด (วัน)</span><input type="number" value={c.duels?.propose_max_days ?? 62} onChange={(e) => set(["duels", "propose_max_days"], num(e.target.value))} /></label>
      </div></div>
      <div className="card"><h4>ตัววัดที่ใช้ดวลได้</h4><p className="muted small" style={{ marginTop: 0 }}>ยอดขายแสดงยอดเงินจริงของทั้งสองฝั่งเฉพาะในท้าดวล หน้าอื่นยังไม่แสดงยอดเงินของคนอื่น</p>
        {[["metrics", "พนักงานท้ากันเอง", STAFF_METRICS], ["propose_metrics", "หัวหน้าเสนอท้าดวล", PROPOSE_METRICS]].map(([k, l, dflt]) => { const cur = okList(c.duels?.[k], dflt);
          return <div key={k} className="field"><span>{l} ({cur.length})</span><div className="ar-togs">{DUEL_METRICS.map((m) => <label key={m} className="ar-tog"><input type="checkbox" checked={cur.includes(m)}
            onChange={(e) => set(["duels", k], e.target.checked ? [...cur, m] : cur.filter((x) => x !== m))} /> {metricName(m)}</label>)}</div></div>; })}
      </div>
      <div><button className="btn-primary" onClick={async () => { await saveSetting(supabase, "arena", c, flash, fail); await saveSetting(supabase, "chat", chat, () => {}, fail); }}><Save size={15} /> บันทึกการตั้งค่า</button></div>
    </div>
  );
}

export default function Arena({ supabase, viewing = false, admin = false, canDuel = true, canSettings = false, flash = () => {}, fail = () => {} }) {
  const tabs = [["battle", "ศึกทีม"], ["board", "อันดับทั้งบริษัท"], ["feed", "ความเคลื่อนไหวรวม"], ["duels", admin ? "เสนอท้าดวล" : "ท้าดวล"], ...(canSettings ? [["settings", "ตั้งค่า"]] : [])];
  const [tab, setTab] = useState("battle");
  return (
    <div className="sx-stack ar">
      <div className="ar-hero"><div><b>Telesale Arena</b><span>3 ทีม 1 สนาม · แข่ง ท้าทาย และให้กำลังใจกันข้ามทีม</span></div>
        <div className="seg">{tabs.map(([k, l]) => <button key={k} className={"seg-btn" + (tab === k ? " on" : "")} onClick={() => setTab(k)}>{l}</button>)}</div></div>
      {tab === "battle" && <><ArenaToday supabase={supabase} /><div className="ar-two"><League supabase={supabase} /><Duels supabase={supabase} viewing={viewing} admin={admin} canDuel={canDuel} /></div><Feed supabase={supabase} viewing={viewing} /></>}
      {tab === "board" && <Board supabase={supabase} />}
      {tab === "feed" && <Feed supabase={supabase} viewing={viewing} />}
      {tab === "duels" && <Duels supabase={supabase} viewing={viewing} admin={admin} canDuel={canDuel} wide />}
      {tab === "settings" && <ArenaSettings supabase={supabase} flash={flash} fail={fail} />}
    </div>
  );
}
