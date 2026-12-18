// เมนู "สถานะออเดอร์" ของพนักงาน: เฉพาะออเดอร์ของตัวเอง + ค่าเฉลี่ยทีมเป็น % เท่านั้น (my_order_status บังคับ)
// คำแนะนำอิงตัวเลขสถานะ + คะแนน QA (my_qa_detail) + อัตราปิดการขาย (my_compare) ของตัวเอง
import { useState, useEffect, useMemo } from "react";
import { Package, AlertTriangle, ThumbsUp, Truck, RotateCcw, XCircle } from "lucide-react";
import SortTable from "../components/SortTable";
import { thb, todayIso, errText } from "../lib/helpers";
import DateRangeBar, { monthRange } from "../components/DateRangeBar";

const ST = { dl: ["จัดส่งสำเร็จ", "#0E8A6A"], tr: ["อยู่ระหว่างขนส่ง", "#3E7CB1"], rt: ["ตีกลับ", "#B8791F"], cn: ["ยกเลิก", "#667085"] };
const money = (v) => (v == null || !Number.isFinite(+v) ? "—" : `฿${thb(Math.round(v))}`);
const pc = (v) => (v == null || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(1)}%`);
const dshort = (s) => (s ? `${+s.slice(8)}/${+s.slice(5, 7)}` : "");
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

export default function StaffOrderStatus({ supabase }) {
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
  const me = d?.me ? { dl: +d.me.dl || 0, rt: +d.me.rt || 0, tr: +d.me.tr || 0, cn: +d.me.cn || 0 } : null;
  const late = orders.filter((o) => o.late).length;
  const adv = useMemo(() => (me ? orderAdvice({ me, team: d.team, qa, conv, late }) : null), [d, qa, conv, late]); // eslint-disable-line
  const cnt = { all: orders.length, late, tr: 0, rt: 0, cn: 0 };
  for (const o of orders) cnt[o.s] = (cnt[o.s] || 0) + 1;
  const view = orders.filter((o) => (tab === "all" ? true : tab === "late" ? o.late : o.s === tab));
  const go = (k) => { setTab(k === "ok" ? "all" : k); document.getElementById("so-list")?.scrollIntoView({ behavior: "smooth" }); };

  const picker = <DateRangeBar value={rg} onChange={setRg} max={today} />;
  if (!d) return <div className="card">{picker}<p className="muted">กำลังโหลด…</p></div>;
  if (d.err) return <div className="card">{picker}<p className="muted">โหลดสถานะออเดอร์ไม่สำเร็จ: {d.err}</p></div>;
  const all = me.dl + me.rt + me.tr + me.cn, a = d.me;
  if (!all) return <div className="card">{picker}<p className="muted">ยังไม่มีข้อมูลออเดอร์ของคุณในช่วงนี้ · ข้อมูลมาจากไฟล์ BC ที่ผู้ดูแลนำเข้า</p></div>;
  const t = d.team, tiles = [
    ["ออเดอร์ทั้งหมด", "#1F2937", all, a.a_dl + a.a_rt + a.a_tr + a.a_cn, "รวมทุกสถานะ"],
    [ST.dl[0], ST.dl[1], me.dl, a.a_dl, `${pc(me.dl / all)} ของออเดอร์`],
    [ST.tr[0], ST.tr[1], me.tr, a.a_tr, `${pc(me.tr / all)} ของออเดอร์${t?.tr != null ? ` · ทีม ${pc(+t.tr)}` : ""}`],
    [ST.rt[0], ST.rt[1], me.rt, a.a_rt, `ตีกลับ ${pc(adv.r.rt)}${t?.rt != null ? ` · ทีม ${pc(+t.rt)}` : ""}`],
    [ST.cn[0], ST.cn[1], me.cn, a.a_cn, `${pc(adv.r.cn)} ของออเดอร์${t?.cn != null ? ` · ทีม ${pc(+t.cn)}` : ""}`],
  ];
  // แสดงเฉพาะข้อมูลที่มีในไฟล์ BC จริง (สถานะ · วันที่รับคืนจากใบ SR · จำนวนวัน) ไม่เดาสาเหตุรายออเดอร์
  const problem = (o) => {
    const extra = o.rs ? <div className="muted small">หมายเหตุใน BC: {o.rs}</div> : null;
    if (o.s === "tr") return <span>อยู่ระหว่างขนส่ง <b style={o.late ? { color: "#B42318" } : null}>{o.age} วัน</b> <span className="muted small">นับจาก{o.sd ? "วันจัดส่ง" : "วันสั่ง"}</span>{extra}</span>;
    if (o.s === "rt") return <span>ตีกลับ · {o.rdt ? `รับคืน (SR) ${dshort(o.rdt)}` : <span className="muted">ยังไม่มีใบ SR</span>}{extra}</span>;
    return <span>ยกเลิก{extra}</span>;
  };
  const TONE = { warn: "#B8791F", bad: "#B42318", good: "#0E8A6A" };

  return (
    <div className="sx-stack os-page">
      <div className="card">
        <div className="card-head-row"><h4 style={{ margin: 0 }}><Package size={16} style={{ verticalAlign: -3 }} /> ออเดอร์ของฉัน</h4>{picker}
          <span className="muted small">สถานะ ณ การนำเข้าล่าสุด{d.imported_at ? ` (${dshort(d.imported_at.slice(0, 10))})` : ""} · นับตามวันที่สั่งซื้อ</span></div>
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
        <SortTable rows={view} rowKey={(o) => o.id} limit={500} initialSort={{ key: "d", dir: -1 }} minWidth={860}
          emptyText={orders.length ? "ไม่มีออเดอร์ในกลุ่มนี้" : "ไม่มีออเดอร์ที่ยังไม่สำเร็จ หรือยังไม่มีเลขออเดอร์ในช่วงนี้"} columns={[
            { key: "d", label: "วันที่สั่งซื้อ", value: (o) => o.d + o.no, render: (o) => dshort(o.d) },
            { key: "no", label: "เลขออเดอร์", render: (o) => <b>{o.no}</b> },
            { key: "s", label: "สถานะ", value: (o) => o.s, render: (o) => <Badge s={o.s} /> },
            { key: "p", label: "รายละเอียด", value: (o) => (o.s === "tr" ? 1000 + (o.age || 0) : o.s === "rt" ? 500 : 0), render: problem },
            { key: "bs", label: "สถานะใน BC" },
            { key: "amt", label: "ยอดเงิน", num: true, render: (o) => money(o.amt) },
          ]} />
      </div>
    </div>
  );
}
