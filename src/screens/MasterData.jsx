import { useState, useEffect } from "react";
import { TH_DOW } from "../lib/helpers";
import { Plus, Pencil, Trash2, Save } from "lucide-react";
import { Modal, Field, PageHead, CodeChip } from "../ui";
import { fmtTime, errText } from "../lib/helpers";

// One generic add / edit / delete list per master table. Renaming a code is safe:
// every table that uses it follows automatically (on update cascade in the database).
const CONFIG = {
  shifts: {
    title: "ประเภทกะ", table: "shift_types", pk: "code", perm: "manageRoster", reloadKey: "shifts",
    hint: "รหัสกะคือสิ่งที่พิมพ์ในตารางกะและไฟล์ Excel (เช่น M08) กะที่เลิกใช้แล้วให้ปิด \"ใช้งาน\" แทนการลบ เพื่อเก็บประวัติเดิมไว้",
    fields: [
      { k: "code", label: "รหัสกะ", type: "text", required: true, upper: true },
      { k: "name", label: "ชื่อกะ", type: "text", required: true },
      { k: "start_time", label: "เวลาเข้า", type: "time" },
      { k: "end_time", label: "เวลาออก (เที่ยงคืน = 00:00)", type: "time" },
      { k: "default_work_mode", label: "สถานที่ทำงาน (ค่าเริ่มต้น)", type: "select", def: "OFFICE", options: [["OFFICE", "Onsite (เข้าออฟฟิศ)"], ["WFH", "WFH (ทำงานที่บ้าน)"]] },
      { k: "color", label: "สี", type: "color" },
      { k: "sort_order", label: "ลำดับ", type: "number" },
      { k: "active", label: "ใช้งาน", type: "bool", def: true },
    ],
    show: (r) => <><CodeChip code={r.code} color={r.color} /> <span>{r.name}</span> <span className="muted small">{fmtTime(r.start_time)}–{fmtTime(r.end_time)} · {r.default_work_mode === "WFH" ? "WFH" : "Onsite"}</span></>,
  },
  leaves: {
    title: "ประเภทวันหยุด / การลา", table: "leave_types", pk: "code", perm: "manageRoster", reloadKey: "leaves",
    hint: "\"เป็นวันหยุดประจำ\" = วันหยุดตามตาราง (ไม่นับเป็นการลา) ส่วนอื่นนับเป็นวันลาในรายงาน",
    fields: [
      { k: "code", label: "รหัส", type: "text", required: true, upper: true },
      { k: "name", label: "ชื่อ", type: "text", required: true },
      { k: "color", label: "สี", type: "color" },
      { k: "is_day_off", label: "เป็นวันหยุดประจำ (ไม่ใช่การลา)", type: "bool", def: false },
      { k: "paid", label: "ได้รับค่าจ้าง", type: "bool", def: true },
      { k: "rule_exempt", label: "ไม่อยู่ภายใต้กติกาวันหยุด (เช่น ลาป่วย)", type: "bool", def: false },
      { k: "requestable", label: "พนักงานยื่นขอเองได้", type: "bool", def: true },
      { k: "allow_half", label: "ลาครึ่งวันได้ (นับเป็นครึ่งวันทำงานในการแบ่งเป้า)", type: "bool", def: false },
      { k: "sort_order", label: "ลำดับ", type: "number" },
      { k: "active", label: "ใช้งาน", type: "bool", def: true },
    ],
    show: (r) => <><CodeChip code={r.code} color={r.color} /> <span>{r.name}</span> <span className="muted small">{r.is_day_off ? "วันหยุดประจำ" : "การลา"}{r.paid ? "" : " · ไม่รับค่าจ้าง"}</span></>,
  },
  teams: {
    title: "ทีม", table: "teams", pk: "code", perm: "manageEmployees", reloadKey: "teams",
    hint: "รหัสทีมตั้งตามตัวอักษรแรกของรหัสพนักงาน (ATLS_ = A, BTLS_ = B, CTLS_ = C) เปลี่ยนชื่อได้ตามจริง",
    fields: [
      { k: "code", label: "รหัสทีม", type: "text", required: true },
      { k: "name", label: "ชื่อทีม", type: "text", required: true },
      { k: "color", label: "สี", type: "color" },
      { k: "sort_order", label: "ลำดับ", type: "number" },
    ],
    show: (r) => <><CodeChip code={r.code} color={r.color} /> <span>{r.name}</span></>,
  },
  reasons: {
    title: "สาเหตุยอดไม่ตรง", table: "recon_reasons", pk: "code", perm: "manageSales", reloadKey: "reasons",
    hint: "รายการที่ซุปเลือกในหน้า \"กระทบยอด\" เวลายอดเพจกับยอด BC ไม่ตรงกัน หรือมีเรื่องรายคนที่ต้องตรวจ",
    fields: [
      { k: "code", label: "รหัส", type: "text", required: true, upper: true },
      { k: "name", label: "สาเหตุ", type: "text", required: true },
      { k: "sort_order", label: "ลำดับ", type: "number" },
      { k: "active", label: "ใช้งาน", type: "bool", def: true },
    ],
    show: (r) => <><span className="mono small">{r.code}</span> <span>{r.name}</span>{!r.active && <span className="muted small"> · ปิดใช้งาน</span>}</>,
  },
  statuses: {
    title: "สถานะพนักงาน", table: "employee_statuses", pk: "name", perm: "manageEmployees", reloadKey: "statuses",
    hint: "สถานะที่ \"นับเป็นพนักงานปัจจุบัน\" จะแสดงในตารางวันหยุดและภาพรวมผลงาน ส่วนสถานะอื่น (เช่น ลาออก) จะถูกซ่อน แต่ประวัติยังอยู่ครบ",
    fields: [
      { k: "name", label: "ชื่อสถานะ", type: "text", required: true },
      { k: "color", label: "สี", type: "color" },
      { k: "is_active", label: "นับเป็นพนักงานปัจจุบัน", type: "bool", def: true },
      { k: "sort_order", label: "ลำดับ", type: "number" },
    ],
    show: (r) => <><CodeChip code={r.name} color={r.color} /> <span className="muted small">{r.is_active ? "พนักงานปัจจุบัน" : "ไม่นับเป็นพนักงานปัจจุบัน"}</span></>,
  },
};

function EditModal({ cfg, row, onClose, onSave }) {
  const blank = Object.fromEntries(cfg.fields.map((f) => [f.k, f.def ?? (f.type === "color" ? "#2F6F5E" : f.type === "number" ? 100 : "")]));
  const [v, setV] = useState(row ? { ...blank, ...row, start_time: row.start_time?.slice(0, 5) || "", end_time: row.end_time?.slice(0, 5) || "" } : blank);
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const submit = async () => {
    for (const f of cfg.fields) if (f.required && !String(v[f.k] || "").trim()) { setErr(`กรุณากรอก ${f.label}`); return; }
    setBusy(true);
    const out = {};
    for (const f of cfg.fields) {
      let x = v[f.k];
      if (f.type === "text") x = String(x || "").trim(), x = f.upper ? x.toUpperCase() : x;
      if (f.type === "number") x = Number(x) || 0;
      if (f.type === "time") x = x || null;
      out[f.k] = x;
    }
    const r = await onSave(out);
    setBusy(false); if (r) setErr(r); else onClose();
  };
  return (
    <Modal title={(row ? "แก้ไข" : "เพิ่ม") + cfg.title} onClose={onClose}>
      <div className="form-grid">
        {cfg.fields.map((f) => (
          f.type === "bool" ? (
            <label key={f.k} className="inline-check" style={{ gridColumn: "1 / -1" }}>
              <input type="checkbox" checked={!!v[f.k]} onChange={(e) => setV({ ...v, [f.k]: e.target.checked })} /> {f.label}
            </label>
          ) : f.type === "select" ? (
            <Field key={f.k} label={f.label}>
              <select value={v[f.k] ?? f.def} onChange={(e) => setV({ ...v, [f.k]: e.target.value })}>
                {f.options.map(([val, lab]) => <option key={val} value={val}>{lab}</option>)}
              </select>
            </Field>
          ) : (
            <Field key={f.k} label={f.label}>
              <input type={f.type === "color" ? "color" : f.type} className={f.type === "color" ? "color-input" : ""} value={v[f.k] ?? ""}
                onChange={(e) => setV({ ...v, [f.k]: e.target.value })} />
            </Field>
          )
        ))}
      </div>
      {row && <p className="muted small">เปลี่ยนรหัสได้ ข้อมูลเดิมที่ใช้รหัสนี้จะเปลี่ยนตามให้อัตโนมัติ</p>}
      {err && <div className="banner-error">{err}</div>}
      <div className="modal-foot">
        <button className="btn-ghost" onClick={onClose}>ยกเลิก</button>
        <button className="btn-primary" disabled={busy} onClick={submit}><Save size={15} /> บันทึก</button>
      </div>
    </Modal>
  );
}

function MasterList({ app, cfgKey }) {
  const cfg = CONFIG[cfgKey];
  const rows = app.m[cfg.reloadKey] || [];
  const canEdit = app.perms[cfg.perm];
  const [edit, setEdit] = useState(null); // null | "new" | row
  const save = async (out) => {
    const q = edit === "new"
      ? app.supabase.from(cfg.table).insert(out)
      : app.supabase.from(cfg.table).update(out).eq(cfg.pk, edit[cfg.pk]);
    const { error } = await q;
    if (error) return errText(error);
    await app.reload(cfg.reloadKey, ...(cfgKey === "teams" || cfgKey === "statuses" || cfgKey === "shifts" ? ["employees"] : []));
    app.flash("บันทึกแล้ว"); return null;
  };
  const del = async (r) => {
    if (!window.confirm(`ลบ "${r[cfg.pk]}"?`)) return;
    const { error } = await app.supabase.from(cfg.table).delete().eq(cfg.pk, r[cfg.pk]);
    if (error) { app.fail("ลบไม่สำเร็จ", error); return; }
    await app.reload(cfg.reloadKey); app.flash("ลบแล้ว");
  };
  return (
    <div className="card">
      <div className="card-head-row">
        <h4>{cfg.title}</h4>
        {canEdit && <button className="btn-primary" onClick={() => setEdit("new")}><Plus size={15} /> เพิ่ม</button>}
      </div>
      <p className="muted small">{cfg.hint}</p>
      <div className="master-list">
        {rows.map((r) => (
          <div key={r[cfg.pk]} className={"master-row" + (r.active === false ? " inactive" : "")}>
            <div className="master-main">{cfg.show(r)}{r.active === false && <span className="pill">ปิดใช้งาน</span>}</div>
            {canEdit && (
              <div className="row-actions">
                <button className="icon-btn" aria-label="แก้ไข" onClick={() => setEdit(r)}><Pencil size={14} /></button>
                <button className="icon-btn danger" aria-label="ลบ" onClick={() => del(r)}><Trash2 size={14} /></button>
              </div>
            )}
          </div>
        ))}
        {!rows.length && <p className="muted small">ยังไม่มีรายการ</p>}
      </div>
      {edit && <EditModal cfg={cfg} row={edit === "new" ? null : edit} onClose={() => setEdit(null)} onSave={save} />}
    </div>
  );
}

// TSM: กติกาวันหยุด (แถวเดียว) ค่าว่าง = ไม่จำกัด
function DayoffRules({ app }) {
  const can = app.perms.manageRoster;
  const [r, setR] = useState(null);
  const [busy, setBusy] = useState(false);
  const [newDate, setNewDate] = useState("");
  useEffect(() => { app.supabase.from("dayoff_rules").select("*").eq("id", 1).maybeSingle().then(({ data }) => setR(data || { id: 1, blocked_weekdays: [], blocked_dates: [], mode: "warn" })); }, []);
  if (!r) return <div className="card muted">กำลังโหลด…</div>;
  const num = (v) => (v === "" || v == null ? null : Math.max(0, Math.round(+v)));
  const wd = new Set(r.blocked_weekdays || []);
  const toggleWd = (iso) => { const n = new Set(wd); n.has(iso) ? n.delete(iso) : n.add(iso); setR({ ...r, blocked_weekdays: [...n].sort() }); };
  const save = async () => {
    setBusy(true);
    const { error } = await app.supabase.from("dayoff_rules").upsert({ id: 1, max_off_month: r.max_off_month, max_away_team_day: r.max_away_team_day, blocked_weekdays: r.blocked_weekdays || [], blocked_dates: r.blocked_dates || [], mode: r.mode, updated_at: new Date().toISOString() });
    setBusy(false);
    if (error) app.fail("บันทึกกติกาไม่สำเร็จ", error); else app.flash("บันทึกกติกาวันหยุดแล้ว");
  };
  return (
    <div className="card">
      <p className="muted small">ช่องที่เว้นว่าง = ไม่จำกัด · กติกาใช้กับวันหยุด (OFF) และการลาที่ไม่ได้ยกเว้น ส่วนลาป่วย ลาคลอด ขาดงาน ฯลฯ ไม่นับ (ตั้งได้ที่แท็บ "ประเภทวันหยุด / การลา")</p>
      <div className="form-grid">
        <Field label="วันหยุด OFF สูงสุดต่อคนต่อเดือน"><input type="number" min={0} disabled={!can} value={r.max_off_month ?? ""} onChange={(e) => setR({ ...r, max_off_month: num(e.target.value) })} placeholder="ไม่จำกัด" /></Field>
        <Field label="หยุด/ลาพร้อมกันสูงสุดต่อทีมต่อวัน (คน)"><input type="number" min={0} disabled={!can} value={r.max_away_team_day ?? ""} onChange={(e) => setR({ ...r, max_away_team_day: num(e.target.value) })} placeholder="ไม่จำกัด" /></Field>
        <Field label="เมื่อผิดกติกา (คำขอของพนักงาน)">
          <select disabled={!can} value={r.mode} onChange={(e) => setR({ ...r, mode: e.target.value })}>
            <option value="warn">แค่เตือน — ส่งคำขอได้ หัวหน้าเห็นคำเตือน</option>
            <option value="block">ไม่ให้ยื่น — ระบบปฏิเสธคำขอ</option>
          </select>
        </Field>
      </div>
      <div className="field" style={{ marginTop: 10 }}><span>วันในสัปดาห์ที่ห้ามหยุด</span>
        <div className="chip-row">{[1, 2, 3, 4, 5, 6, 7].map((iso) => (
          <label key={iso} className={"chip" + (wd.has(iso) ? " chip-on" : "")}><input type="checkbox" disabled={!can} checked={wd.has(iso)} onChange={() => toggleWd(iso)} /> {TH_DOW[iso % 7]}</label>
        ))}</div>
      </div>
      <div className="field" style={{ marginTop: 10 }}><span>วันที่ห้ามหยุด (เช่น วันแคมเปญ)</span>
        <div className="chip-row">
          {(r.blocked_dates || []).map((d) => <span key={d} className="chip chip-on">{d} {can && <button type="button" className="btn-link" aria-label={`ลบ ${d}`} onClick={() => setR({ ...r, blocked_dates: r.blocked_dates.filter((x) => x !== d) })}>×</button>}</span>)}
          {can && <span className="inline-row"><input type="date" value={newDate} onChange={(e) => setNewDate(e.target.value)} /><button type="button" className="btn-secondary" disabled={!newDate} onClick={() => { setR({ ...r, blocked_dates: [...new Set([...(r.blocked_dates || []), newDate])].sort() }); setNewDate(""); }}><Plus size={14} /> เพิ่ม</button></span>}
        </div>
      </div>
      {can && <div className="modal-foot"><button className="btn-primary" disabled={busy} onClick={save}><Save size={15} /> {busy ? "กำลังบันทึก…" : "บันทึกกติกา"}</button></div>}
    </div>
  );
}

export default function MasterData({ app }) {
  const [view, setView] = useState("rules");
  return (
    <section>
      <PageHead title="ตั้งค่า วันหยุด / วันลา / ทีม / สถานะ" sub="ทุกรายการเพิ่ม ลบ แก้ไขได้เอง ไม่ต้องแก้โค้ด" />
      <div className="org-tabs">
        <button className={"org-tab" + (view === "rules" ? " active" : "")} onClick={() => setView("rules")}>กติกาวันหยุด</button>
        {Object.entries(CONFIG).filter(([k]) => !["shifts", "reasons"].includes(k)).map(([k, c]) => (
          <button key={k} className={"org-tab" + (view === k ? " active" : "")} onClick={() => setView(k)}>{c.title}</button>
        ))}
      </div>
      {view === "rules" ? <DayoffRules app={app} /> : <MasterList key={view} app={app} cfgKey={view} />}
    </section>
  );
}
