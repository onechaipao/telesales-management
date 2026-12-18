// เมนู "สถานะออเดอร์" ของพนักงาน: เฉพาะออเดอร์ของตัวเอง + ค่าเฉลี่ยทีมเป็น % เท่านั้น (my_order_status บังคับ)
// คำแนะนำอิงตัวเลขสถานะ + คะแนน QA (my_qa_detail) + อัตราปิดการขาย (my_compare) ของตัวเอง
import { useState, useEffect, useMemo } from "react";
import { Package, AlertTriangle, ThumbsUp, Truck, RotateCcw, XCircle, Ticket, X } from "lucide-react";
import { Modal } from "../ui";
import { URG, TST, Pill, tkRef, fmtDT, TicketBody, CatChip } from "../components/TicketThread";
import SortTable from "../components/SortTable";
import { thb, todayIso, errText, fmtDMY } from "../lib/helpers";
import DateRangeBar, { monthRange } from "../components/DateRangeBar";

const ST = { dl: ["จัดส่งสำเร็จ", "#0E8A6A"], tr: ["อยู่ระหว่างขนส่ง", "#3E7CB1"], rt: ["ตีกลับ", "#B8791F"], cn: ["ยกเลิก", "#667085"] };
const money = (v) => (v == null || !Number.isFinite(+v) ? "—" : `฿${thb(Math.round(v))}`);
const pc = (v) => (v == null || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(1)}%`);
const days = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5);
const Badge = ({ s }) => <span className="os-badge" style={{ background: ST[s]?.[1] || "#999" }}>{ST[s]?.[0] || s}</span>;
const LATE = 3;

// สูงกว่าทีมชัดเจน (เกิน 10% ของค่าทีม และห่างอย่างน้อย 1 จุด) · ไม่มีค่าทีม ใช้เกณฑ์ 10%
const above = (mine, team) => (mine == null ? false : team == null ? mine >= 0.1 : mine > team * 1.1 && mine - team >= 0.01);

export function orderAdvice({ me, team, qa, conv, late }) {
  const sold = me.dl + me.rt, all = sold + me.tr + me.cn;
  const r = { rt: sold ? me.rt / sold : null, cn: all ? me.cn / all : null };
  const cmp = (k) => (team?.[k] != null ? ` สูงกว่าค่าเฉลี่ยทีม ${pc(+team[k])}` : " ค่อนข้างสูง");
  const out = [];
  if (sold >= 5 && me.rt && above(r.rt, team?.rt != null ? +team.rt : null)) {
    const q = qa && qa.n ? qa : null, low = q && ((q.target && q.score < q.target) || (q.team != null && q.score < q.team));
    out.push({ k: "rt", tone: "warn", icon: RotateCcw, title: `อัตราตีกลับ ${pc(r.rt)}${cmp("rt")}`,
      lines: q ? (low
        ? [`คะแนน QA ${pc(q.score)} ต่ำกว่า${q.target && q.score < q.target ? `เป้า ${pc(q.target)}` : `ค่าเฉลี่ยทีม ${pc(q.team)}`} ตีกลับน่าจะมาจากวิธีขาย`,
          "นัดเทรนเนอร์และ QA ทบทวนสคริปการขาย โดยเฉพาะการยืนยันความต้องการ ราคา และที่อยู่กับลูกค้าก่อนปิดการขาย"]
        : [`คะแนน QA ${pc(q.score)} อยู่ในเกณฑ์ดี ตีกลับอาจไม่ได้มาจากวิธีพูด`,
          "ปรึกษาหัวหน้างานเรื่องสินค้าที่ตีกลับบ่อยและกลุ่มลูกค้าที่เสนอขาย ดูเลขออเดอร์ตีกลับด้านล่างประกอบ"])
        : ["ปรึกษาเทรนเนอร์ QA และหัวหน้างาน เรื่องปรับสคริปการขายหรือวิเคราะห์สินค้าที่ตีกลับ", "ดูเลขออเดอร์ตีกลับด้านล่างประกอบการคุย"] });
  }
  if (all >= 5 && me.cn && above(r.cn, team?.cn != null ? +team.cn : null)) {
    const lines = ["รีเช็กวิธีขายของตัวเอง แจ้งราคา ค่าส่ง และระยะเวลาจัดส่งให้ชัดก่อนปิดการขาย", "โทรสอบถามความพึงพอใจลูกค้าที่ยกเลิก เพื่อหาสาเหตุที่แท้จริง"];
    if (conv && conv.mine != null && conv.med != null && conv.mine > conv.med * 1.1) lines.push(`อัตราปิดการขายของคุณ ${(+conv.mine).toFixed(1)}% สูงกว่าค่ากลางทีม ${(+conv.med).toFixed(1)}% ลองเช็กว่าลูกค้าตกลงซื้อจริงก่อนเปิดออเดอร์`);
    out.push({ k: "cn", tone: "warn", icon: XCircle, title: `อัตรายกเลิก ${pc(r.cn)}${cmp("cn")}`, lines });
  }
  if (late) out.push({ k: "late", tone: "bad", icon: Truck, title: `อยู่ระหว่างขนส่งเกิน ${LATE} วัน ${thb(late)} ออเดอร์`,
    lines: ["ประสานแผนกขนส่งหรือเซลล์ซัพพอร์ทเพื่อเร่งการจัดส่ง แจ้งเลขออเดอร์ตามรายการด้านล่าง"] });
  if (!out.length && sold) out.push({ k: "ok", tone: "good", icon: ThumbsUp, title: "ตีกลับและยกเลิกไม่สูงกว่าค่าเฉลี่ยทีม", lines: ["รักษามาตรฐานการขายแบบนี้ต่อไป"] });
  return { out, r };
}

export default function StaffOrderStatus({ supabase, onTickets, canTicket = true, canClose = true, focusTk = 0, onFocusDone }) {
  // Ticket ติดตามออเดอร์: ติ๊กเลือก 1 หรือหลายออเดอร์ → เปิด Ticket ถึงหัวหน้า พร้อมหมายเหตุ + ความเร่งด่วน
  const [tks, setTks] = useState(null);
  const [sel, setSel] = useState(() => new Set());
  const [form, setForm] = useState(null); // { subject, category, urgency, note }
  const [cats, setCats] = useState([]);
  useEffect(() => { supabase.from("ticket_categories").select("id,label").eq("active", true).order("sort_order").then(({ data }) => setCats(data || [])); }, [supabase]);
  const newForm = () => { setTkMsg(""); setForm({ subject: "", category: "", urgency: "normal", note: "" }); };
  const [openTk, setOpenTk] = useState(null);
  const [tkBusy, setTkBusy] = useState(false);
  const [tkMsg, setTkMsg] = useState("");
  const loadTks = () => supabase.rpc("my_tickets").then(({ data, error }) => setTks(error ? { err: errText(error) } : data || []));
  useEffect(() => { loadTks(); }, [supabase]); // eslint-disable-line react-hooks/exhaustive-deps
  const [rg, setRg] = useState(() => monthRange(todayIso()));
  const [first, setFirst] = useState(true);
  const [d, setD] = useState(null);
  const [qa, setQa] = useState(null);
  const [conv, setConv] = useState(null);
  const [tab, setTab] = useState("all");
  const { from, to } = rg, today = todayIso();

  useEffect(() => {
    let live = true; setD(null); setQa(null); setConv(null);
    supabase.rpc("my_order_status", { p_from: from, p_to: to }).then(({ data, error }) => {
      if (!live) return;
      if (error) { setD({ err: errText(error) }); return; }
      const x = data || {};
      if (first && x.last_date && x.last_date < from && !(x.me && (x.me.dl + x.me.rt + x.me.tr + x.me.cn))) { setFirst(false); setRg(monthRange(x.last_date)); return; }
      setFirst(false); setD(x);
    });
    supabase.rpc("my_qa_detail", { p_month: to.slice(0, 7) + "-01" }) // QA เป็นรายเดือน: ใช้เดือนของวันสุดท้ายในช่วง
    .then(({ data, error }) => {
      if (!live || error || !data?.view) return;
      const v = data.view; if (v.qa_score == null) return;
      setQa({ score: +v.qa_score, target: v.target != null ? +v.target : null, n: +v.evaluations || 0, team: data.team_score != null ? +data.team_score : null });
    }, () => {});
    supabase.rpc("my_compare", { p_from: from < today ? from : today, p_to: to < today ? to : today }).then(({ data, error }) => {
      if (!live || error) return;
      const c = (data || []).find((m) => m.metric === "conversion"); if (c) setConv({ mine: c.mine, med: c.team_median });
    }, () => {});
    return () => { live = false; };
  }, [supabase, from]);

  const orders = useMemo(() => (d?.orders || []).map(([doc, od, s, amt, bs, pf, rdt, rs, sd, on]) => {
    const base = sd || od, age = s === "tr" ? days(base, today) : null;
    return { id: doc, no: on || doc, d: od, s, amt: +amt || 0, bs: bs || "", rdt: rdt || "", rs: rs || "", sd: sd || "", age, late: age != null && age > LATE };
  }), [d, today]);
  const hasSd = orders.some((o) => o.sd);
  const inTk = useMemo(() => { const m = new Map(); for (const t of Array.isArray(tks) ? tks : []) if (t.status !== "closed") for (const [doc] of t.items) m.set(doc, t); return m; }, [tks]);
  const toggle = (id) => setSel((x) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const picked = orders.filter((o) => sel.has(o.id));
  const submitTk = async () => {
    setTkBusy(true); setTkMsg("");
    const { data, error } = await supabase.rpc("my_ticket_open", { p_docs: picked.map((o) => o.id), p_urgency: form.urgency, p_note: form.note, p_subject: form.subject, p_category: form.category });
    setTkBusy(false);
    if (error) { setTkMsg(errText(error)); return; }
    setForm(null); setSel(new Set()); setTkMsg(`เปิด ${tkRef(data.ref)} ถึงหัวหน้าแล้ว`); setOpenTk(data.id); loadTks();
  };
  const sendTk = async (t, { body }) => {
    setTkBusy(true);
    const { error } = await supabase.rpc("my_ticket_reply", { p_id: t.id, p_body: body });
    setTkBusy(false);
    if (error) { setTkMsg(errText(error)); return false; }
    loadTks(); return true;
  };
  const closeTk = async (t, note) => {
    setTkBusy(true);
    const { error } = await supabase.rpc("my_ticket_close", { p_id: t.id, p_body: note || null });
    setTkBusy(false);
    if (error) { setTkMsg(errText(error)); return false; }
    setTkMsg(`ปิด ${tkRef(t.ref)} แล้ว`); loadTks(); onTickets?.(); return true;
  };
  const expand = (t) => {
    setOpenTk(openTk === t.id ? null : t.id);
    if (t.unread) supabase.rpc("my_ticket_seen", { p_id: t.id }).then(() => { setTks((l) => l.map((x) => (x.id === t.id ? { ...x, unread: false } : x))); onTickets?.(); }, () => {});
  };
  const tkList = Array.isArray(tks) ? tks : [];
  useEffect(() => {
    if (!focusTk || !Array.isArray(tks)) return;
    onFocusDone?.();
    const first = tks.find((t) => t.unread);
    if (first && openTk !== first.id) expand(first);
    setTimeout(() => document.getElementById("so-tickets")?.scrollIntoView?.({ behavior: "smooth", block: "start" }), 60);
  }, [focusTk, tks]); // eslint-disable-line react-hooks/exhaustive-deps
  const ticketsCard = (
    <div className="card" id="so-tickets">
      <div className="card-head-row"><h4 style={{ margin: 0 }}><Ticket size={16} style={{ verticalAlign: -3 }} /> Ticket ของฉัน</h4>
        <span className="muted small">เปิด Ticket เรื่องใดก็ได้ถึงหัวหน้า · ถ้าเกี่ยวกับออเดอร์ ติ๊กเลือกในรายการด้านบนเพื่อแนบไปด้วย · หัวหน้าตอบกลับหรือเปลี่ยนสถานะ จะขึ้นตัวเลขที่เมนูสถานะออเดอร์</span>
        {canTicket && <button type="button" className="btn-primary" style={{ marginLeft: "auto" }} onClick={newForm}><Ticket size={15} /> เปิด Ticket ใหม่</button>}</div>
      {tkMsg && <p className="os-warn" style={{ marginTop: 8 }}>{tkMsg}</p>}
      {tks?.err ? <p className="muted">โหลด Ticket ไม่สำเร็จ: {tks.err}</p> : !tks ? <p className="muted">กำลังโหลด…</p> : !tkList.length ? <p className="muted">ยังไม่มี Ticket</p> :
        <div className="tk-list">{tkList.map((t) => (
          <div key={t.id} className={"tk-card" + (openTk === t.id ? " on" : "")} style={{ borderLeftColor: URG[t.urgency]?.[1] }}>
            <button type="button" className="tk-head" onClick={() => expand(t)}>
              <b>{tkRef(t.ref)}</b>{t.unread && <i className="tk-dot" aria-label="มีอัปเดตใหม่" />}<Pill m={TST} k={t.status} /><Pill m={URG} k={t.urgency} /><CatChip t={t} />
              {t.subject && <span className="tk-subj">{t.subject}</span>}
              <span className="tk-nos">{t.items.map((x) => x[1] || x[0]).join(", ")}</span>
              <span className="muted small">เปิด {fmtDT(t.created_at)}{t.msgs.length ? ` · ล่าสุด ${fmtDT(t.updated_at)}` : ""}</span>
            </button>
            {openTk === t.id && <TicketBody t={t} canReply={t.status !== "closed"} canClose={canClose} busy={tkBusy} onSend={(x) => sendTk(t, x)} onClose={(note) => closeTk(t, note)} />}
          </div>))}</div>}
    </div>);
  const me = d?.me ? { dl: +d.me.dl || 0, rt: +d.me.rt || 0, tr: +d.me.tr || 0, cn: +d.me.cn || 0 } : null;
  const late = orders.filter((o) => o.late).length;
  const adv = useMemo(() => (me ? orderAdvice({ me, team: d.team, qa, conv, late }) : null), [d, qa, conv, late]); // eslint-disable-line
  const cnt = { all: orders.length, late, tr: 0, rt: 0, cn: 0 };
  for (const o of orders) cnt[o.s] = (cnt[o.s] || 0) + 1;
  const view = orders.filter((o) => (tab === "all" ? true : tab === "late" ? o.late : o.s === tab));
  const go = (k) => { setTab(k === "ok" ? "all" : k); document.getElementById("so-list")?.scrollIntoView({ behavior: "smooth" }); };

  const picker = <DateRangeBar value={rg} onChange={setRg} max={today} />;
  if (!d) return <div className="sx-stack os-page"><div className="card">{picker}<p className="muted">กำลังโหลด…</p></div>{ticketsCard}</div>;
  if (d.err) return <div className="sx-stack os-page"><div className="card">{picker}<p className="muted">โหลดสถานะออเดอร์ไม่สำเร็จ: {d.err}</p></div>{ticketsCard}</div>;
  const all = me.dl + me.rt + me.tr + me.cn, a = d.me;
  if (!all) return <div className="sx-stack os-page"><div className="card">{picker}<p className="muted">ยังไม่มีข้อมูลออเดอร์ของคุณในช่วงนี้ · ข้อมูลมาจากไฟล์ BC ที่ผู้ดูแลนำเข้า</p></div>{ticketsCard}</div>;
  const t = d.team, tiles = [
    ["ออเดอร์ทั้งหมด", "#1F2937", all, a.a_dl + a.a_rt + a.a_tr + a.a_cn, "รวมทุกสถานะ"],
    [ST.dl[0], ST.dl[1], me.dl, a.a_dl, `${pc(me.dl / all)} ของออเดอร์`],
    [ST.tr[0], ST.tr[1], me.tr, a.a_tr, `${pc(me.tr / all)} ของออเดอร์${t?.tr != null ? ` · ทีม ${pc(+t.tr)}` : ""}`],
    [ST.rt[0], ST.rt[1], me.rt, a.a_rt, `ตีกลับ ${pc(adv.r.rt)}${t?.rt != null ? ` · ทีม ${pc(+t.rt)}` : ""}`],
    [ST.cn[0], ST.cn[1], me.cn, a.a_cn, `${pc(adv.r.cn)} ของออเดอร์${t?.cn != null ? ` · ทีม ${pc(+t.cn)}` : ""}`],
  ];
  const problem = (o) => {
    const extra = o.rs ? <div className="muted small">{o.rs}</div> : null;
    if (o.s === "tr") return <span>ยังไม่ถึงลูกค้า · <b style={o.late ? { color: "#B42318" } : null}>{o.age} วัน</b>{o.late ? " เร่งประสานขนส่ง" : ""}{extra}</span>;
    if (o.s === "rt") return <span>{o.rdt ? `ใบ SR ${fmtDMY(o.rdt)}` : <span className="muted">ยังไม่มีใบ SR</span>}{extra}</span>;
    return <span>ยกเลิกทั้งออเดอร์{extra}</span>;
  };
  const TONE = { warn: "#B8791F", bad: "#B42318", good: "#0E8A6A" };

  return (
    <div className="sx-stack os-page">
      <div className="card">
        <div className="card-head-row"><h4 style={{ margin: 0 }}><Package size={16} style={{ verticalAlign: -3 }} /> ออเดอร์ของฉัน</h4>{picker}
          <span className="muted small">สถานะ ณ การนำเข้าล่าสุด{d.imported_at ? ` (${fmtDMY(d.imported_at.slice(0, 10))})` : ""} · นับตามวันที่สั่งซื้อ</span></div>
        {(d.missing || []).length > 0 && <p className="os-warn">มี {d.missing.length} วันที่ยังไม่มีเลขออเดอร์ (ผู้ดูแลยังไม่นำเข้าไฟล์ใหม่) ตัวเลขรวมครบแล้ว แต่รายการด้านล่างอาจยังไม่ครบ</p>}
        <div className="os-tiles">{tiles.map(([l, c, n, amt, sub]) => <div key={l} className="os-tile" style={{ borderTopColor: c }}><span>{l}</span><b style={{ color: c }}>{thb(n)}</b><small>{money(amt)}</small><small className="muted">{sub}</small></div>)}</div>
        {!t && <p className="muted small" style={{ marginTop: 8 }}>ยังไม่แสดงค่าเฉลี่ยทีม เพราะทีมมีข้อมูลน้อยกว่า 3 คน</p>}
      </div>
      <div className="card">
        <h4 style={{ marginTop: 0 }}><AlertTriangle size={16} style={{ verticalAlign: -3 }} /> คำแนะนำสำหรับคุณ</h4>
        <div className="so-adv">{adv.out.map((x) => { const I = x.icon; return (
          <div key={x.k} className="so-adv-card" style={{ borderLeftColor: TONE[x.tone] }}>
            <b style={{ color: TONE[x.tone] }}><I size={15} style={{ verticalAlign: -2 }} /> {x.title}</b>
            <ul>{x.lines.map((l) => <li key={l}>{l}</li>)}</ul>
            {x.k !== "ok" && <button type="button" className="btn-link" onClick={() => go(x.k)}>ดูรายการ →</button>}
          </div>); })}
          {!adv.out.length && <p className="muted">ยังไม่มีออเดอร์ที่ส่งถึงลูกค้าหรือตีกลับในช่วงนี้</p>}
        </div>
        <p className="muted small" style={{ marginBottom: 0 }}>อิงจากสถานะออเดอร์ คะแนน QA {qa ? pc(qa.score) : "(ยังไม่มีในเดือนนี้)"} และอัตราปิดการขายของคุณ เทียบค่าเฉลี่ยทีมเป็น % เท่านั้น</p>
      </div>
      <div className="card" id="so-list">
        <div className="card-head-row"><h4 style={{ margin: 0 }}>ออเดอร์ที่ยังไม่สำเร็จ</h4>
          <span className="muted small">{hasSd ? "อยู่ระหว่างขนส่ง นับวันจากวันที่จัดส่ง (ถ้าไม่มี นับจากวันที่สั่งซื้อ)" : "อยู่ระหว่างขนส่ง นับวันจากวันที่สั่งซื้อ (ไฟล์ BC ไม่มีวันที่จัดส่ง)"}</span></div>
        <div className="seg" style={{ margin: "10px 0" }}>
          {[["all", "ทั้งหมดที่ยังไม่สำเร็จ"], ["late", `ขนส่งเกิน ${LATE} วัน`], ["tr", ST.tr[0]], ["rt", ST.rt[0]], ["cn", ST.cn[0]]].map(([k, l]) =>
            <button key={k} type="button" className={"seg-btn" + (tab === k ? " on" : "")} onClick={() => setTab(k)}>{l} {thb(cnt[k] || 0)}</button>)}
        </div>
        <SortTable rows={view} rowKey={(o) => o.id} limit={500} initialSort={{ key: "d", dir: -1 }} minWidth={980}
          emptyText={orders.length ? "ไม่มีออเดอร์ในกลุ่มนี้" : "ไม่มีออเดอร์ที่ยังไม่สำเร็จ หรือยังไม่มีเลขออเดอร์ในช่วงนี้"} columns={[
            ...(canTicket ? [{ key: "pick", sortable: false, style: { width: 34 }, label: <input type="checkbox" aria-label="เลือกทั้งหมดในกลุ่มนี้" checked={view.some((o) => !inTk.has(o.id)) && view.filter((o) => !inTk.has(o.id)).every((o) => sel.has(o.id))}
                onChange={(e) => setSel((x) => { const n = new Set(x); for (const o of view) if (!inTk.has(o.id)) { if (e.target.checked) n.add(o.id); else n.delete(o.id); } return n; })} />,
              render: (o) => <input type="checkbox" aria-label={`เลือก ${o.no}`} disabled={inTk.has(o.id)} checked={sel.has(o.id)} onChange={() => toggle(o.id)} /> }] : []),
            { key: "d", label: "วันที่สั่งซื้อ", value: (o) => o.d + o.no, render: (o) => fmtDMY(o.d) },
            { key: "no", label: "เลขออเดอร์", render: (o) => <b>{o.no}</b> },
            { key: "s", label: "สถานะ", value: (o) => o.s, render: (o) => <Badge s={o.s} /> },
            { key: "tk", label: "Ticket", value: (o) => inTk.get(o.id)?.ref ?? null, render: (o) => { const t = inTk.get(o.id); return t ? <button type="button" className="btn-link" onClick={() => { setOpenTk(t.id); document.getElementById("so-tickets")?.scrollIntoView({ behavior: "smooth" }); }}>{tkRef(t.ref)} · {TST[t.status][0]}</button> : ""; } },
            { key: "p", label: "ปัญหา", value: (o) => (o.s === "tr" ? 1000 + (o.age || 0) : o.s === "rt" ? 500 : 0), render: problem },
            { key: "bs", label: "สถานะใน BC" },
            { key: "amt", label: "ยอดเงิน", num: true, render: (o) => money(o.amt) },
          ]} />
        {canTicket && picked.length > 0 && <div className="tk-bar"><b>เลือก {thb(picked.length)} ออเดอร์</b><span className="muted small">{picked.map((o) => o.no).slice(0, 6).join(", ")}{picked.length > 6 ? " …" : ""}</span>
          <button type="button" className="btn-primary" onClick={newForm}><Ticket size={15} /> เปิด Ticket ถึงหัวหน้า</button>
          <button type="button" className="tk-clear" onClick={() => setSel(new Set())}><X size={15} /> ยกเลิกการเลือกทั้งหมด</button></div>}
      </div>
      {ticketsCard}
      {form && <Modal title="เปิด Ticket ถึงหัวหน้า" onClose={() => !tkBusy && setForm(null)}>
        <label className="small"><b>หัวข้อ</b> <span className="muted">(จำเป็น)</span></label>
        <input type="text" style={{ width: "100%", margin: "6px 0 12px" }} maxLength={150} value={form.subject} placeholder="เช่น ลูกค้าถามสถานะพัสดุ" onChange={(e) => setForm({ ...form, subject: e.target.value })} />
        <label className="small"><b>หมวดหมู่ปัญหา</b> <span className="muted">(จำเป็น)</span></label>
        <select style={{ width: "100%", margin: "6px 0 12px" }} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
          <option value="">— เลือกหมวดหมู่ —</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
        <label className="small"><b>ออเดอร์ที่แนบ</b> <span className="muted">(ไม่บังคับ)</span></label>
        <p className="small" style={{ margin: "6px 0 12px" }}>{picked.length ? `${thb(picked.length)} ออเดอร์: ${picked.map((o) => o.no).join(", ")}` : <span className="muted">ไม่ได้แนบออเดอร์ · ถ้าเกี่ยวกับออเดอร์ ให้ติ๊กเลือกในรายการสถานะออเดอร์ก่อนกดเปิด Ticket</span>}</p>
        <label className="small"><b>ความเร่งด่วน</b></label>
        <div className="seg" style={{ margin: "6px 0 12px" }}>{Object.entries(URG).map(([k, [l]]) =>
          <button key={k} type="button" className={"seg-btn" + (form.urgency === k ? " on" : "")} onClick={() => setForm({ ...form, urgency: k })}>{l}</button>)}</div>
        <label className="small"><b>หมายเหตุถึงหัวหน้า</b></label>
        <textarea rows={4} style={{ width: "100%", marginTop: 6 }} maxLength={2000} value={form.note} placeholder="เช่น ลูกค้าโทรตามของ ขอให้ช่วยประสานขนส่ง" onChange={(e) => setForm({ ...form, note: e.target.value })} />
        {tkMsg && <p className="os-warn">{tkMsg}</p>}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 12 }}>
          <button type="button" className="btn-ghost" disabled={tkBusy} onClick={() => setForm(null)}>ยกเลิก</button>
          <button type="button" className="btn-primary" disabled={tkBusy || !form.subject.trim() || !form.category} onClick={submitTk}>{tkBusy ? "กำลังส่ง…" : "เปิด Ticket"}</button>
        </div>
      </Modal>}
    </div>
  );
}
