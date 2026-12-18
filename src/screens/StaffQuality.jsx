// แอปพนักงาน: คุณภาพการขาย (ดีไซน์เดียวกับหน้าคะแนน QA ของ Sale Chat)
// สรุปตัวเลข → สรุปจากข้อมูล + แผน 7 วัน → กราฟ 6 แบบ (เทียบทีม) → หัวข้อที่ควรพัฒนา / พฤติกรรม / ความเห็น QA
// คะแนนรายหัวข้อของ QAM เต็ม 3 (ตั้งค่า scale_max ได้) · ซ่อนส่วนที่ผู้ดูแลปิดไว้ในตั้งค่า
import { useState, useEffect, useMemo } from "react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend, ReferenceLine, LineChart, Line, PieChart, Pie, Cell, RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Radar, LabelList } from "recharts";
import { TrendingUp, Target, AlertTriangle, PieChart as PieIcon, Radar as RadarIcon, Lightbulb, Award, MessageSquareText, ListChecks } from "lucide-react";
import { QualityBadge } from "./QaScores";

const bkkToday = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const monthOf = (k) => { const [y, m] = bkkToday().split("-").map(Number); return new Date(Date.UTC(y, m - 1 - k, 1)).toISOString().slice(0, 10); };
const TH_M = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
const mLabel = (iso) => `${TH_M[+iso.slice(5, 7) - 1]} ${String(+iso.slice(0, 4) + 543).slice(2)}`;
const pct = (v) => (v == null ? "–" : `${(Number(v) * 100).toFixed(1)}%`);
const r1 = (x) => Math.round(x * 10) / 10;
const p0 = (x) => `${Math.round(x)}%`;
const short = (t, n = 16) => (t && t.length > n ? t.slice(0, n - 1) + "…" : t);
const tip = (v) => (v == null ? "–" : `${v}%`);

const ME = "#D9822B", TEAM = "#475467", TGT = "#12805C", BAD = "#B42318";
const MIX = [["excellent", "ดีเยี่ยม", "#7C3AED"], ["normal", "ปกติ", "#2F6F5E"], ["risk_case", "เสี่ยง", "#B7791F"], ["critical_error", "ร้ายแรง", "#C1443B"]];
const LEVEL_TH = { "Critical Error": "ร้ายแรง", "Risk Case": "เสี่ยง", Excellent: "ดีเยี่ยม", Normal: "ปกติ" };
const LEVEL_C = { "Critical Error": "#C1443B", "Risk Case": "#B7791F", Excellent: "#7C3AED", Normal: "#2F6F5E" };

// ตัวเลขที่ทุกส่วนใช้ร่วมกัน · aim = ระดับที่ "ทำได้ดี" ของแต่ละหัวข้อ (80% ของคะแนนเต็ม)
function facts(d, max, showTeam) {
  const v = d.view, crit = d.criteria || [], tAvg = showTeam ? d.team_avg || {} : {};
  const aim = Math.round(max * 0.8 * 10) / 10, k = crit.length || 16, n = v.evaluations || 0;
  const tPct = (code) => (tAvg[code] != null ? (+tAvg[code] / max) * 100 : null);
  const cOf = (code) => crit.find((c) => c.code === code) || {};
  const weak = d.criteria_hidden != null ? [] : (v.to_improve?.length ? v.to_improve : [...crit].sort((a, b) => a.avg - b.avg).filter((c) => c.avg < aim).slice(0, 3)).map((w) => {
    const c = { ...cOf(w.code), ...w }, avg = +c.avg;
    return { ...c, avg, pct: (avg / max) * 100, team: tPct(c.code), prev: c.avg_prev_month != null ? +c.avg_prev_month : null, gain: Math.max(0, aim - avg) / (max * k) * 100 };
  });
  const tr = showTeam ? d.team_risk || {} : {};
  const risks = (v.risky_behaviours || []).map((r) => ({ ...r, pct: n ? (r.count / n) * 100 : 0, team: tr[r.code] != null ? tr[r.code] * 100 : null }));
  const tm = Object.fromEntries(((showTeam && v.team?.trend) || []).map((x) => [x.month, x.qa_score]));
  const trend = (v.trend || []).map((x) => ({ m: mLabel(x.month + "-01"), me: r1(x.qa_score * 100), team: tm[x.month] != null ? r1(tm[x.month] * 100) : null }));
  const radar = d.criteria_hidden == null && crit.length >= 3 ? crit.map((c) => ({ full: c.title || c.code, me: r1((c.avg / max) * 100), team: tPct(c.code) != null ? r1(tPct(c.code)) : null })) : [];
  const teamScore = showTeam && d.team_score != null ? +d.team_score * 100 : null;
  return { weak, risks, trend, radar, teamScore, aim, target: (v.target || 0) * 100, score: (v.qa_score || 0) * 100 };
}

// สรุปแบบที่นักวิเคราะห์จะบอกพนักงาน
function insightLines(v, f) {
  const out = [];
  if (v.target != null) { const g = f.score - f.target; out.push(g >= 0 ? `คะแนนเดือนนี้ ${r1(f.score)}% ผ่านเป้า ${p0(f.target)} แล้ว (+${r1(g)} จุด)` : `คะแนนเดือนนี้ ${r1(f.score)}% ยังขาดอีก ${r1(-g)} จุดถึงเป้า ${p0(f.target)}`); }
  const t = f.trend;
  if (t.length >= 3) {
    const last = t.slice(-3).map((x) => x.me);
    if (last[0] > last[1] && last[1] > last[2]) out.push(`คะแนนลดลงต่อเนื่อง 3 เดือน (${last[0]}% → ${last[2]}%) ควรรีบแก้หัวข้อด้านล่าง`);
    else if (last[0] < last[1] && last[1] < last[2]) out.push(`คะแนนดีขึ้นต่อเนื่อง 3 เดือน (${last[0]}% → ${last[2]}%) 👍`);
  }
  if (f.teamScore != null) { const d = f.score - f.teamScore; out.push(`${Math.abs(d) < 1 ? "ใกล้เคียงค่าเฉลี่ยทีม" : d > 0 ? `สูงกว่าค่าเฉลี่ยทีม ${r1(d)}%` : `ต่ำกว่าค่าเฉลี่ยทีม ${r1(-d)}%`} (ทีม ${r1(f.teamScore)}%)`); }
  const gap = f.weak.filter((w) => w.team != null).sort((a, b) => (a.pct - a.team) - (b.pct - b.team))[0];
  if (gap && gap.team - gap.pct >= 5) out.push(`หัวข้อที่ห่างจากทีมมากที่สุดคือ “${gap.title}” (คุณ ${p0(gap.pct)} · ทีม ${p0(gap.team)})`);
  const r = [...f.risks].sort((a, b) => b.pct - a.pct)[0];
  if (r && r.pct >= 10) out.push(`“${r.name_th}” พบใน ${p0(r.pct)} ของสายที่ถูกตรวจ${r.team != null ? ` (ทีม ${p0(r.team)})` : ""} ควรแก้เรื่องนี้ก่อน`);
  const g = f.weak.reduce((s, w) => s + w.gain, 0);
  if (g >= 0.5) out.push(`ถ้าทำ ${f.weak.length} หัวข้อที่ควรพัฒนาให้ได้ ${f.aim} คะแนนทุกสาย คะแนนรวมจะขึ้นประมาณ +${r1(g)}% (เป็น ~${r1(Math.min(100, f.score + g))}%)`);
  return out;
}

function plan7(v, f, advice) {
  return [
    ...f.weak.slice(0, 2).map((x) => `${x.title}: ${advice[x.code] || `ทุกสายต้อง "${x.description || x.title}" ให้ครบ จดไว้บนสคริปต์ แล้วเช็กตัวเองหลังวางสาย`}`),
    ...f.risks.slice(0, 1).map((b) => `เลี่ยง "${b.name_th}"${b.definition ? `: ${b.definition}` : ""}`),
    f.weak.length ? "ขอให้ซุปหรือ QA ฟังสายของคุณ 3 สายภายในสัปดาห์นี้ เพื่อเช็กว่าหัวข้อที่แก้ดีขึ้นจริง" : "แชร์เทคนิคในหัวข้อที่ทำได้ดีให้เพื่อนในทีม",
  ];
}

const Box = ({ icon: I, title, sub, children }) => (
  <div className="card sq-chart"><h4><I size={15} /> {title}</h4>{sub && <p className="sq-chart-sub">{sub}</p>}{children}</div>
);

function Charts({ v, f }) {
  const narrow = typeof window !== "undefined" && window.innerWidth < 560;
  const yw = narrow ? 104 : 150, cut = narrow ? 14 : 22;
  const mix = v.behaviour_mix ? MIX.map(([k, l, c]) => ({ name: l, v: v.behaviour_mix[k] || 0, c })) : [];
  const mixTotal = mix.reduce((s, x) => s + x.v, 0);
  const hasTeam = f.weak.some((w) => w.team != null) || f.trend.some((x) => x.team != null) || f.radar.some((x) => x.team != null);
  const weak = f.weak.map((w) => ({ t: short(w.title || w.code, cut), me: r1(w.pct), team: w.team != null ? r1(w.team) : null }));
  const risks = f.risks.slice(0, 4).map((r) => ({ t: short(r.name_th, cut), me: r1(r.pct), team: r.team != null ? r1(r.team) : null }));
  const gain = f.weak.filter((w) => w.gain > 0).map((w) => ({ t: short(w.title || w.code, cut), g: r1(w.gain) }));
  const boxes = [];
  if (f.trend.length >= 2) boxes.push(
    <Box key="trend" icon={TrendingUp} title={`แนวโน้มคะแนน ${f.trend.length} เดือน`} sub={`เส้นส้ม = คุณ${hasTeam ? " · เส้นเทา = ค่าเฉลี่ยทีม" : ""} · เส้นประเขียว = เป้า ${p0(f.target)}`}>
      <ResponsiveContainer width="100%" height={230}><LineChart data={f.trend} margin={{ top: 16, right: 18, left: -18, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="m" fontSize={12} /><YAxis domain={[0, 100]} fontSize={12} tickFormatter={p0} /><Tooltip formatter={tip} />
        <ReferenceLine y={f.target} stroke={TGT} strokeDasharray="5 4" />
        {hasTeam && <Line dataKey="team" name="ทีม" stroke={TEAM} strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />}
        <Line dataKey="me" name="คุณ" stroke={ME} strokeWidth={3} dot={{ r: 4 }} isAnimationActive={false}><LabelList dataKey="me" position="top" fontSize={11} formatter={(x) => `${x}%`} /></Line>
      </LineChart></ResponsiveContainer>
    </Box>);
  if (f.radar.length) boxes.push(
    <Box key="radar" icon={RadarIcon} title={`จุดแข็ง–จุดอ่อน ${f.radar.length} หัวข้อ`} sub={`พื้นที่ส้ม = คุณ${hasTeam ? " · เส้นเทา = ทีม" : ""} · ส่วนที่เว้าเข้าไปคือเรื่องที่ควรพัฒนา`}>
      <ResponsiveContainer width="100%" height={280}><RadarChart data={f.radar} outerRadius={narrow ? "58%" : "68%"}>
        <PolarGrid /><PolarAngleAxis dataKey="full" fontSize={10} tickFormatter={(t) => short(t, narrow ? 9 : 14)} /><PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
        <Tooltip formatter={tip} />
        {hasTeam && <Radar dataKey="team" name="ทีม" stroke={TEAM} fill="none" strokeWidth={2} isAnimationActive={false} />}
        <Radar dataKey="me" name="คุณ" stroke={ME} fill={ME} fillOpacity={0.35} isAnimationActive={false} />
      </RadarChart></ResponsiveContainer>
    </Box>);
  if (weak.length) boxes.push(
    <Box key="weak" icon={Target} title={hasTeam ? "เรื่องที่ควรพัฒนา: คุณ vs ทีม" : "เรื่องที่ควรพัฒนา"} sub={`% คะแนนของหัวข้อ · เส้นประเขียว = เป้า ${p0(f.target)}`}>
      <ResponsiveContainer width="100%" height={70 + weak.length * (hasTeam ? 56 : 36)}><BarChart data={weak} layout="vertical" margin={{ top: 0, right: 36, left: 8, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" horizontal={false} /><XAxis type="number" domain={[0, 100]} fontSize={12} tickFormatter={p0} /><YAxis type="category" dataKey="t" width={yw} fontSize={12} />
        <Tooltip formatter={tip} /><Legend wrapperStyle={{ fontSize: 12 }} /><ReferenceLine x={f.target} stroke={TGT} strokeDasharray="5 4" />
        <Bar dataKey="me" name="คุณ" fill={ME} radius={[0, 4, 4, 0]} isAnimationActive={false}><LabelList dataKey="me" position="right" fontSize={11} formatter={(x) => `${x}%`} /></Bar>
        {hasTeam && <Bar dataKey="team" name="ทีม" fill={TEAM} radius={[0, 4, 4, 0]} isAnimationActive={false}><LabelList dataKey="team" position="right" fontSize={11} formatter={(x) => (x == null ? "" : `${x}%`)} /></Bar>}
      </BarChart></ResponsiveContainer>
    </Box>);
  if (mixTotal) boxes.push(
    <Box key="mix" icon={PieIcon} title={`พฤติกรรมในสายที่ถูกตรวจ (${mixTotal} สาย)`} sub="สัดส่วนของแต่ละระดับ">
      <div className="sq-donut"><ResponsiveContainer width="55%" height={200}><PieChart>
        <Pie data={mix.filter((x) => x.v)} dataKey="v" nameKey="name" innerRadius={52} outerRadius={82} paddingAngle={2} isAnimationActive={false}>{mix.filter((x) => x.v).map((x) => <Cell key={x.name} fill={x.c} />)}</Pie><Tooltip />
      </PieChart></ResponsiveContainer>
        <ul>{mix.map((x) => <li key={x.name}><i style={{ background: x.c }} />{x.name} <b>{p0((x.v / mixTotal) * 100)}</b> <span>({x.v})</span></li>)}</ul></div>
    </Box>);
  if (risks.length) boxes.push(
    <Box key="risk" icon={AlertTriangle} title="พฤติกรรมเสี่ยง: % ของสายที่พบ" sub={hasTeam ? "คุณ vs ค่าเฉลี่ยทีม" : "เทียบกับจำนวนสายที่ถูกตรวจ"}>
      <ResponsiveContainer width="100%" height={60 + risks.length * (hasTeam ? 56 : 36)}><BarChart data={risks} layout="vertical" margin={{ top: 0, right: 36, left: 8, bottom: 0 }}>
        <XAxis type="number" domain={[0, 100]} fontSize={12} tickFormatter={p0} /><YAxis type="category" dataKey="t" width={yw} fontSize={12} /><Tooltip formatter={tip} /><Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="me" name="คุณ" fill={BAD} radius={[0, 4, 4, 0]} isAnimationActive={false}><LabelList dataKey="me" position="right" fontSize={11} formatter={(x) => `${x}%`} /></Bar>
        {hasTeam && <Bar dataKey="team" name="ทีม" fill={TEAM} radius={[0, 4, 4, 0]} isAnimationActive={false}><LabelList dataKey="team" position="right" fontSize={11} formatter={(x) => (x == null ? "" : `${x}%`)} /></Bar>}
      </BarChart></ResponsiveContainer>
    </Box>);
  if (gain.length) boxes.push(
    <Box key="gain" icon={Target} title="ถ้าแก้ข้อนี้ คะแนนรวมจะขึ้นเท่าไร" sub={`ประมาณการ: ทำหัวข้อนั้นให้ได้ ${f.aim} คะแนนในทุกสาย`}>
      <ResponsiveContainer width="100%" height={50 + gain.length * 40}><BarChart data={gain} layout="vertical" margin={{ top: 0, right: 44, left: 8, bottom: 0 }}>
        <XAxis type="number" fontSize={12} allowDecimals={false} tickFormatter={(x) => `+${x}%`} /><YAxis type="category" dataKey="t" width={yw} fontSize={12} /><Tooltip formatter={(x) => `+${x}%`} />
        <Bar dataKey="g" name="คะแนนรวมเพิ่ม" fill={TGT} radius={[0, 4, 4, 0]} isAnimationActive={false}><LabelList dataKey="g" position="right" fontSize={11} formatter={(x) => `+${x}%`} /></Bar>
      </BarChart></ResponsiveContainer>
    </Box>);
  if (boxes.length % 2) boxes[boxes.length - 1] = <div key="last" className="sq-wide">{boxes[boxes.length - 1]}</div>; // เลขคี่: กล่องสุดท้ายเต็มแถว ไม่เหลือช่องว่าง
  return boxes.length ? <div className="sq-charts">{boxes}</div> : null;
}

function Mix({ m, total }) {
  return (
    <div>
      <div className="sq-mix-bar">{MIX.map(([k, , c]) => (m[k] ? <i key={k} style={{ width: `${(m[k] / total) * 100}%`, background: c }} /> : null))}</div>
      <div className="sq-mix-legend">{MIX.map(([k, l, c]) => <span key={k}><b style={{ background: c }} />{l} {total ? Math.round(((m[k] || 0) / total) * 100) : 0}%</span>)}</div>
    </div>
  );
}

function CritFacts({ w }) {
  const items = [];
  if (w.ok != null && w.evaluations) items.push(<span key="ok">ทำได้ตามมาตรฐาน <b>{w.ok} / {w.evaluations}</b> สาย ({Math.round((w.ok / w.evaluations) * 100)}%)</span>);
  if (w.team != null) { const d = Math.round(w.pct - w.team); items.push(<span key="t" className={d < 0 ? "bad" : "good"}>{d < 0 ? `ต่ำกว่าทีม ${-d}%` : d > 0 ? `สูงกว่าทีม ${d}%` : "เท่ากับทีม"} <i>(ทีม {Math.round(w.team)}%)</i></span>); }
  if (w.prev != null) { const ch = w.avg - w.prev; items.push(<span key="p" className={ch < 0 ? "bad" : ch > 0 ? "good" : ""}>{ch > 0 ? "▲" : ch < 0 ? "▼" : "–"} {Math.abs(ch).toFixed(1)} จากเดือนก่อน</span>); }
  return items.length ? <div className="sq-facts">{items}</div> : null;
}

export function SalesQuality({ supabase, askSup }) {
  const [k, setK] = useState(0);
  const [d, setD] = useState(undefined);
  const [err, setErr] = useState("");
  useEffect(() => { setD(undefined); setErr(""); supabase.rpc("my_qa_detail", { p_month: monthOf(k) }).then(({ data, error }) => (error ? setErr(error.message) : setD(data || null))); }, [k]);
  const st = d?.settings || {}, max = +(st.scale_max || 3), showTeam = st.show_team_avg !== false;
  const f = useMemo(() => (d?.view?.evaluations ? facts(d, max, showTeam) : null), [d]);
  const head = (
    <div className="sx-row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
      <div className="seg">{[0, 1, 2, 3, 4, 5].map((i) => <button key={i} className={"seg-btn" + (k === i ? " on" : "")} onClick={() => setK(i)}>{i === 0 ? "เดือนนี้" : mLabel(monthOf(i))}</button>)}
        <select className={"seg-sel" + (k >= 6 ? " on" : "")} value={k >= 6 ? k : ""} onChange={(e) => e.target.value && setK(+e.target.value)} aria-label="เดือนเก่ากว่า">
          <option value="">เก่ากว่า…</option>{[6, 7, 8, 9, 10, 11].map((i) => <option key={i} value={i}>{mLabel(monthOf(i))}</option>)}
        </select></div>
      {d?.fetched_at && <span className="muted small">ข้อมูลจาก QAM · {new Date(d.fetched_at).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" })}</span>}
    </div>
  );
  if (err) return <div className="sx-stack">{head}<div className="banner-error">{err}</div></div>;
  if (d === undefined) return <div className="sx-stack">{head}<p className="muted">กำลังโหลด…</p></div>;
  if (!d || !d.view?.evaluations) return <div className="sx-stack">{head}<div className="card muted">ยังไม่มีผลตรวจคุณภาพการขายของ{k ? `เดือน ${mLabel(monthOf(k))}` : "เดือนนี้"} · ถ้าเดือนนั้นมีการตรวจแล้ว แจ้งหัวหน้าให้กด "ดึงย้อนหลัง" ในหน้าคะแนน QA</div></div>;

  const v = d.view, mix = v.behaviour_mix, advice = d.advice || {};
  const mixTotal = mix ? MIX.reduce((s, [key]) => s + (mix[key] || 0), 0) : 0;
  const notes = v.qa_notes || [], risky = f.risks, better = v.improved || [], exc = v.excellent || [];
  const notesFor = (code) => notes.filter((x) => x.risk_code === code);
  const otherNotes = notes.filter((x) => !risky.some((r) => r.code === x.risk_code));
  const stats = [
    { k: "สายที่ถูกตรวจ", v: `${v.evaluations} สาย`, s: f.teamScore != null ? `ทีมเฉลี่ย ${r1(f.teamScore)}%` : "เดือนนี้", ok: true },
    v.complaints != null && { k: "เคสร้องเรียน", v: `${v.complaints} เคส`, s: "เดือนนี้", ok: !v.complaints },
    { k: "ระดับพฤติกรรม", v: v.behaviour_level ? LEVEL_TH[v.behaviour_level] || v.behaviour_level : "–", s: "หนักที่สุดในเดือน", ok: !["Critical Error", "Risk Case"].includes(v.behaviour_level) },
    mix && { k: "เสี่ยง / ร้ายแรง", v: `${mix.risk_case || 0} / ${mix.critical_error || 0}`, s: "สายที่ต้องระวัง", ok: !(mix.risk_case || mix.critical_error) },
  ].filter(Boolean);
  const lines = insightLines(v, f), plan = plan7(v, f, advice);

  return (
    <div className="sx-stack">
      {head}
      <div className="card sq-sum">
        <div>
          <div className="sq-k">คะแนน QA เฉลี่ย</div>
          <div className="sq-v" style={{ color: v.passed ? "#0F766E" : "#B2730D" }}>{pct(v.qa_score)}</div>
          <div className="sq-s">เป้า {pct(v.target)} · {v.passed ? "ผ่านเป้า" : "ยังไม่ถึงเป้า"} · ตรวจ {v.evaluations} สาย</div>
          <div style={{ marginTop: 6 }}><QualityBadge q={v.quality} /></div>
        </div>
        <div className="sq-stats">{stats.map((x) => <div key={x.k} className={"sq-stat" + (x.ok ? "" : " warn")}><span>{x.k}</span><b>{x.v}</b><i>{x.s}</i></div>)}</div>
        {mixTotal > 0 && <div className="sq-mixrow"><div className="sq-k">พฤติกรรมในสายที่ถูกตรวจ</div><Mix m={mix} total={mixTotal} /></div>}
      </div>

      <div className="sq-insight">
        {lines.length > 0 && <div><b><Lightbulb size={15} /> สรุปจากข้อมูล</b><ul>{lines.map((l, i) => <li key={i}>{l}</li>)}</ul></div>}
        <div><b><ListChecks size={15} /> แผน 7 วันนี้</b><ol>{plan.map((x, i) => <li key={i}>{x}</li>)}</ol></div>
      </div>

      <Charts v={v} f={f} />

      {d.criteria_hidden != null && <div className="card muted">ข้อมูลรายหัวข้อยังน้อย (ตรวจแล้ว {d.criteria_hidden} สาย ต้องมีอย่างน้อย {st.min_cases} สาย)</div>}
      <div className="sq-pair">
        <div className="card">
          <h4><Target size={15} /> เรื่องที่ควรพัฒนา</h4>
          {f.weak.length ? <ul className="sq-crit">{f.weak.map((c) => (
            <li key={c.code}><div className="sq-crit-h"><b>{c.title || c.code}</b><span><b className="sq-pct">{Math.round(c.pct)}%</b> · {c.avg.toFixed(1)} / {max}</span></div>
              {c.description && <p>{c.description}</p>}
              {advice[c.code] && <p className="sq-how">วิธีทำ: {advice[c.code]}</p>}
              <CritFacts w={c} />
              {askSup && <button className="btn-link small" onClick={() => askSup(`ขอคำแนะนำหัวข้อ ${c.title || c.code} (ได้ ${c.avg.toFixed(1)} จาก ${max})`)}><MessageSquareText size={12} /> ปรึกษาซุปเรื่องนี้</button>}
            </li>))}</ul> : <p className="muted small">{d.criteria_hidden != null ? "จะแสดงเมื่อมีผลตรวจมากพอ" : "ทุกหัวข้อถึงเป้าแล้ว 👍"}</p>}
        </div>
        <div className="card">
          <h4><AlertTriangle size={15} /> ระวังพฤติกรรมนี้</h4>
          {risky.length ? <ul className="sq-crit">{risky.map((r) => {
            const mine = notesFor(r.code), c = LEVEL_C[r.level];
            return (
              <li key={r.code}><div className="sq-crit-h"><b>{r.level && <span className="pill" style={{ background: c + "1A", color: c }}>{LEVEL_TH[r.level] || r.level}</span>} {r.name_th}</b><span>{r.count} ครั้ง{r.pct ? <> · <b className="sq-pct">{Math.round(r.pct)}%</b> ของสาย</> : null}</span></div>
                {mine.length ? mine.map((x, i) => <p key={i} className="sq-note">💬 QA: {x.text}</p>) : <p>{r.definition}{r.example ? ` เช่น ${r.example}` : ""}</p>}
              </li>);
          })}</ul> : <p className="muted small">ไม่พบพฤติกรรมเสี่ยงในเดือนนี้ 👍</p>}
        </div>
      </div>
      {otherNotes.length > 0 && <div className="card"><h4>💬 ความเห็นจาก QA</h4><ul className="sq-crit">{otherNotes.map((x, i) => <li key={i}><p className="sq-note">{x.text}</p></li>)}</ul></div>}
      <div className="sq-pair">
        <div className="card">
          <h4><TrendingUp size={15} /> ทำได้ดีขึ้นจากเดือนก่อน</h4>
          {better.length ? <ul className="sq-crit">{better.map((c) => <li key={c.code}><div className="sq-crit-h"><b>{c.title || c.code}</b><span className="up">{Number(c.avg_prev_month).toFixed(1)} → {Number(c.avg).toFixed(1)}</span></div>{c.description && <p>{c.description}</p>}</li>)}</ul>
            : <p className="muted small">ยังไม่มีหัวข้อที่ดีขึ้นชัดเจน</p>}
        </div>
        <div className="card">
          <h4><Award size={15} /> พฤติกรรมดีเยี่ยม</h4>
          {exc.length ? <ul className="sq-crit">{exc.map((r) => <li key={r.code}><div className="sq-crit-h"><b>{r.name_th}</b><span>{r.count} ครั้ง</span></div></li>)}</ul>
            : <p className="muted small">ยังไม่มีในเดือนนี้</p>}
        </div>
      </div>
    </div>
  );
}
