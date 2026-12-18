// Telesale Arena: แข่งและมีปฏิสัมพันธ์ข้ามทีม A/B/C · ศึกทีม (สด + ลีก) · อันดับทั้งบริษัท · ความเคลื่อนไหวรวม · ท้าดวล
// พนักงานไม่เห็นยอดขายเป็นบาทของคนอื่น (ออเดอร์ / % เป้า / Conversion / QA / ตีกลับ / เลเวล)
import { useState, useEffect, useMemo, useCallback } from "react";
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
const BOARD_METRICS = [["orders", "ออเดอร์", (v) => v ?? "–", false], ["pct_target", "% เป้า", p1, false], ["conversion", "Conversion", p1, false], ["qa_score", "QA", p1, false], ["return_rate", "ตีกลับ", p1, true], ["level", "เลเวลอาชีพ", (v) => (v ? `Lv.${v}` : "–"), false]];
const DUEL_PERIODS = [["วันนี้", 0, 0], ["พรุ่งนี้", 1, 1], ["3 วัน", 0, 2], ["7 วัน", 0, 6]];
const bkk = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const plus = (d, n) => new Date(new Date(d + "T00:00:00Z").getTime() + n * 864e5).toISOString().slice(0, 10);
const dShort = (d) => `${+d.slice(8)}/${+d.slice(5, 7)}`;

// ---------- ศึกทีม ----------
export function ArenaToday({ supabase, compact = false, go }) {
  const [rows, setRows] = useState(null);
  useEffect(() => { supabase.rpc("arena_today").then(({ data }) => setRows(data || [])); }, []);
  if (!rows?.length) return null;
  const lead = rows[0], mine = rows.find((r) => r.mine);
  const gap = mine && mine !== lead && lead.pct != null && mine.pct != null ? lead.pct - mine.pct : null;
  return (
    <div className={"card ar-today" + (compact ? " compact" : "")} onClick={go} role={go ? "button" : undefined} tabIndex={go ? 0 : undefined} onKeyDown={(e) => go && e.key === "Enter" && go()}>
      <div className="ar-today-h"><b><Swords size={16} /> ศึกวันนี้ (สด)</b>
        <span className="muted small">{mine ? (mine === lead ? "ทีมคุณนำอยู่! รักษาไว้" : gap != null ? `ทีมคุณตามทีม ${lead.team} อยู่ ${gap.toFixed(1)}%` : "ยังไม่มีเป้าวันนี้") : "% เป้าจากยอดในลีด"}</span></div>
      <div className="ar-today-row">{rows.map((r, i) => (
        <div key={r.team} className={"ar-tcard" + (r.mine ? " mine" : "")} style={{ "--tc": tc(r.team) }}>
          <span className="ar-place">{i === 0 ? <Crown size={16} /> : `#${i + 1}`}</span><b>ทีม {r.team}</b>
          <strong>{p1(r.pct)}</strong>
          <div className="ar-bar"><i style={{ width: `${Math.min(100, r.pct || 0)}%` }} /></div>
          <span className="muted small">{r.orders} ออเดอร์ · {r.people} คน</span>
        </div>))}</div>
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
        {d.days.length > 0 && <div className="ar-days" aria-label="ผู้ชนะรายวัน">{d.days.map((x) => <span key={x.day} title={x.ranking.map((r) => `ทีม ${r.team} ${p1(r.pct)}`).join(" · ")} style={{ background: tc(x.ranking[0]?.team) }}>{+x.day.slice(8)}<b>{x.ranking[0]?.team}</b></span>)}</div>}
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
        <div className="seg">{BOARD_METRICS.filter((m) => period === "month" || !["qa_score", "return_rate"].includes(m[0])).map(([k, l]) => <button key={k} className={"seg-btn" + (metric === k ? " on" : "")} onClick={() => setMetric(k)}>{l}</button>)}</div>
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
function DuelModal({ supabase, cfg, canTeam, onClose, onDone }) {
  const [people, setPeople] = useState([]);
  const [v, setV] = useState({ kind: "person", b_emp: "", a_team: "A", b_team: "B", metric: "orders", period: 0, note: "" });
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { supabase.rpc("arena_people").then(({ data }) => setPeople(data || [])); }, []);
  const set = (k, x) => setV((o) => ({ ...o, [k]: x }));
  const teams = [...new Set(people.map((p) => p.team))].sort();
  const submit = async () => {
    const [, a, b] = DUEL_PERIODS[v.period], t = bkk();
    setBusy(true); setErr("");
    const { error } = await supabase.rpc("duel_create", { p: { kind: v.kind, b_emp: v.b_emp || null, a_team: v.a_team, b_team: v.b_team, metric: v.metric, d_from: plus(t, a), d_to: plus(t, b), note: v.note } });
    setBusy(false); if (error) setErr(errText(error)); else onDone();
  };
  return (
    <Modal title="ท้าดวล" onClose={onClose}>
      <div className="ms-form">
        {canTeam && <div className="seg">{[["person", "ตัวต่อตัว"], ["team", "ทีมชนทีม"]].map(([k, l]) => <button key={k} className={"seg-btn" + (v.kind === k ? " on" : "")} onClick={() => set("kind", k)}>{l}</button>)}</div>}
        {v.kind === "person" ? <label className="field"><span>คู่ดวล (ทุกทีม)</span><select value={v.b_emp} onChange={(e) => set("b_emp", e.target.value)}><option value="">เลือก…</option>
          {teams.map((t) => <optgroup key={t} label={`ทีม ${t}`}>{people.filter((p) => p.team === t).map((p) => <option key={p.employee_id} value={p.employee_id}>{p.nickname} ({p.emp_code}){p.level ? ` · Lv.${p.level}` : ""}</option>)}</optgroup>)}</select></label>
          : <div className="ms-row"><label className="field"><span>ทีม</span><select value={v.a_team} onChange={(e) => set("a_team", e.target.value)}>{teams.map((t) => <option key={t}>{t}</option>)}</select></label>
            <label className="field"><span>ปะทะทีม</span><select value={v.b_team} onChange={(e) => set("b_team", e.target.value)}>{teams.map((t) => <option key={t}>{t}</option>)}</select></label></div>}
        <label className="field"><span>วัดกันที่</span><select value={v.metric} onChange={(e) => set("metric", e.target.value)}>{(cfg?.metrics || ["orders"]).map((m) => <option key={m} value={m}>{metricName(m)}</option>)}</select></label>
        <div className="seg">{DUEL_PERIODS.map(([l], i) => <button key={l} className={"seg-btn" + (v.period === i ? " on" : "")} onClick={() => set("period", i)}>{l}</button>)}</div>
        <label className="field"><span>คำท้า (ไม่บังคับ)</span><input value={v.note} maxLength={120} onChange={(e) => set("note", e.target.value)} placeholder="เช่น วันนี้ใครปิดได้มากกว่า เลี้ยงชานม!" /></label>
        <p className="muted small" style={{ margin: 0 }}>ผู้ชนะได้ +{cfg?.exp ?? 30} EXP{v.kind === "team" ? " ทุกคนในทีม" : ""} · เสมอไม่มีใครได้ · {v.kind === "person" ? "อีกฝ่ายต้องกดรับคำท้าก่อน" : "เริ่มทันที"}</p>
        {err && <div className="banner-error">{err}</div>}
        <div className="modal-actions"><button className="btn-ghost" onClick={onClose}>ยกเลิก</button><button className="btn-primary" disabled={busy || (v.kind === "person" && !v.b_emp)} onClick={submit}><Swords size={15} /> ส่งคำท้า</button></div>
      </div>
    </Modal>
  );
}

function Duels({ supabase, viewing, canTeam }) {
  const [list, setList] = useState(null);
  const [cfg] = useSetting(supabase, "arena");
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState("");
  const load = () => supabase.rpc("arena_duels").then(({ data, error }) => (error ? setErr(errText(error)) : setList(data || [])));
  useEffect(() => { load(); }, []);
  const respond = async (id, yes) => { const { error } = await supabase.rpc("duel_respond", { p_id: id, p_accept: yes }); if (error) setErr(errText(error)); else load(); };
  const dc = cfg?.duels;
  if (dc && dc.enabled === false) return <div className="card muted">ปิดการท้าดวลอยู่</div>;
  return (
    <div className="card">
      <div className="ar-sec"><h4><Swords size={16} /> ท้าดวล</h4>{!viewing && <button className="btn-primary" onClick={() => setOpen(true)}><Plus size={15} /> ท้าดวล</button>}</div>
      {err && <div className="banner-error">{err}</div>}
      {!list ? <p className="muted">กำลังโหลด…</p> : !list.length ? <p className="muted small">ยังไม่มีการดวล · ท้าเพื่อนต่างทีมดูสิ</p> : <div className="ar-duels">{list.map((d) => {
        const a = +d.a_value || 0, b = +d.b_value || 0, tot = a + b || 1, mine = d.me;
        return (
          <div key={d.id} className={"ar-duel s-" + d.status + (mine ? " mine" : "")}>
            <div className="ar-duel-h"><span className="muted small">{metricName(d.metric)} · {dShort(d.d_from)}{d.d_to !== d.d_from ? `–${dShort(d.d_to)}` : ""} · +{d.exp} EXP</span>
              <span className={"ar-st"}>{{ pending: "รอรับคำท้า", active: "กำลังดวล", done: "จบแล้ว" }[d.status]}</span></div>
            <div className="ar-vs">
              <div className={d.winner === "a" ? "win" : ""}><TeamDot t={d.a_team} /><b>{d.a_name}</b><strong>{d.a_value != null ? fmtMetric(d.metric, d.a_value) : "–"}</strong></div>
              <span className="ar-x">VS</span>
              <div className={"r" + (d.winner === "b" ? " win" : "")}><strong>{d.b_value != null ? fmtMetric(d.metric, d.b_value) : "–"}</strong><b>{d.b_name}</b><TeamDot t={d.b_team} /></div>
            </div>
            {d.status !== "pending" && <div className="ar-tug"><i style={{ width: `${(a / tot) * 100}%`, background: tc(d.a_team) }} /><i style={{ width: `${(b / tot) * 100}%`, background: tc(d.b_team) }} /></div>}
            {d.note && <p className="small muted" style={{ margin: "4px 0 0" }}>“{d.note}”</p>}
            {d.status === "done" && <p className="small" style={{ margin: "4px 0 0" }}>{d.winner === "tie" ? "เสมอ" : <><Flame size={13} color="#EA580C" /> {d.winner === "a" ? d.a_name : d.b_name} ชนะ{mine === d.winner ? " · คุณได้ EXP!" : ""}</>}</p>}
            {d.status === "pending" && !viewing && mine === "b" && <div className="ar-duel-act"><button className="btn-primary small" onClick={() => respond(d.id, true)}><Check size={13} /> รับคำท้า</button><button className="btn-ghost small" onClick={() => respond(d.id, false)}><X size={13} /> ปฏิเสธ</button></div>}
            {d.status === "pending" && !viewing && mine === "a" && <div className="ar-duel-act"><span className="muted small">รอ {d.b_name} รับคำท้า</span><button className="btn-ghost small" onClick={() => respond(d.id, false)}>ยกเลิก</button></div>}
          </div>); })}</div>}
      {open && <DuelModal supabase={supabase} cfg={dc} canTeam={canTeam} onClose={() => setOpen(false)} onDone={() => { setOpen(false); load(); }} />}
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
        <Tog path={["league", "enabled"]} label="ลีกทีม + แชมป์ประจำสัปดาห์" /><Tog path={["duels", "enabled"]} label="ท้าดวล" />
        <Tog path={["rooms", "all"]} label="ห้องแชทรวมทุกทีม" obj={chat} onSet={setChatK} /><Tog path={["dm_cross"]} label="คุยส่วนตัวข้ามทีม" obj={chat} onSet={setChatK} />
      </div></div>
      <div className="card"><h4>แต้มและรางวัล</h4><div className="ms-row">
        <label className="field"><span>แต้มทีมชนะรายวัน</span><input type="number" value={c.league?.win_points ?? 3} onChange={(e) => set(["league", "win_points"], num(e.target.value))} /></label>
        <label className="field"><span>แต้มอันดับ 2</span><input type="number" value={c.league?.second_points ?? 1} onChange={(e) => set(["league", "second_points"], num(e.target.value))} /></label>
        <label className="field"><span>EXP ทีมแชมป์ประจำสัปดาห์ (ต่อคน)</span><input type="number" value={c.league?.weekly_bonus_exp ?? 50} onChange={(e) => set(["league", "weekly_bonus_exp"], num(e.target.value))} /></label>
        <label className="field"><span>EXP ผู้ชนะดวล</span><input type="number" value={c.duels?.exp ?? 30} onChange={(e) => set(["duels", "exp"], num(e.target.value))} /></label>
        <label className="field"><span>ดวลนานสุด (วัน)</span><input type="number" value={c.duels?.max_days ?? 7} onChange={(e) => set(["duels", "max_days"], num(e.target.value))} /></label>
        <label className="field"><span>ดวลค้างได้ต่อคน</span><input type="number" value={c.duels?.max_open ?? 3} onChange={(e) => set(["duels", "max_open"], num(e.target.value))} /></label>
      </div></div>
      <div><button className="btn-primary" onClick={async () => { await saveSetting(supabase, "arena", c, flash, fail); await saveSetting(supabase, "chat", chat, () => {}, fail); }}><Save size={15} /> บันทึกการตั้งค่า</button></div>
    </div>
  );
}

export default function Arena({ supabase, viewing = false, canTeam = false, canSettings = false, flash = () => {}, fail = () => {} }) {
  const tabs = [["battle", "ศึกทีม"], ["board", "อันดับทั้งบริษัท"], ["feed", "ความเคลื่อนไหวรวม"], ["duels", "ท้าดวล"], ...(canSettings ? [["settings", "ตั้งค่า"]] : [])];
  const [tab, setTab] = useState("battle");
  return (
    <div className="sx-stack ar">
      <div className="ar-hero"><div><b>Telesale Arena</b><span>3 ทีม 1 สนาม · แข่ง ท้าทาย และให้กำลังใจกันข้ามทีม</span></div>
        <div className="seg">{tabs.map(([k, l]) => <button key={k} className={"seg-btn" + (tab === k ? " on" : "")} onClick={() => setTab(k)}>{l}</button>)}</div></div>
      {tab === "battle" && <><ArenaToday supabase={supabase} /><div className="ar-two"><League supabase={supabase} /><Duels supabase={supabase} viewing={viewing} canTeam={canTeam} /></div><Feed supabase={supabase} viewing={viewing} /></>}
      {tab === "board" && <Board supabase={supabase} />}
      {tab === "feed" && <Feed supabase={supabase} viewing={viewing} />}
      {tab === "duels" && <Duels supabase={supabase} viewing={viewing} canTeam={canTeam} />}
      {tab === "settings" && <ArenaSettings supabase={supabase} flash={flash} fail={fail} />}
    </div>
  );
}
