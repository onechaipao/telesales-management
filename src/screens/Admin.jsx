import { useState, useEffect, Fragment } from "react";
import { Plus, Pencil, Trash2, Save, CheckCircle2, Ban, ClipboardList, UserPlus, Clock, ShieldCheck, KeyRound, Users, Download, Copy } from "lucide-react";
import * as XLSX from "xlsx";
import { supabase, createSignupClient } from "../supabaseClient";
import { Modal, Field, EmptyState, PageHead, SortTable } from "../ui";
import { PERMISSION_FIELDS, STAFF_PERMISSION_FIELDS, errText, byKey } from "../lib/helpers";
import { ADMIN_MENUS, STAFF_MENUS } from "../lib/menus";

// readable random password: no look-alike characters (0/O, 1/l/I)
export function genPassword(len = 10) {
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const r = new Uint32Array(len); crypto.getRandomValues(r);
  let p = Array.from(r, (x) => A[x % A.length]).join("");
  if (!/\d/.test(p)) p = p.slice(0, -1) + "7";
  return p;
}

const adminErr = (err) => {
  const m = err?.message || "";
  if (/last remaining admin/.test(m)) return "ต้องมีผู้ใช้ที่จัดการผู้ใช้งานได้ (ผู้ดูแลระบบ) อย่างน้อย 1 คนที่เปิดใช้งานอยู่";
  if (/deactivate your own/.test(m)) return "ระงับบัญชีของตัวเองไม่ได้";
  return errText(err);
};

function AddUserModal({ roles, onClose, onDone }) {
  const [v, setV] = useState({ email: "", display_name: "", role: roles.find((r) => r.code === "SUP")?.code || roles[0]?.code || "", password: "" });
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const submit = async () => {
    const email = v.email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { setErr("อีเมลไม่ถูกต้อง"); return; }
    if (v.password.length < 6) { setErr("รหัสผ่านเริ่มต้นต้องมีอย่างน้อย 6 ตัวอักษร"); return; }
    setBusy(true); setErr("");
    // 1) remember which role this email gets, 2) create the login (a separate client, so the admin stays logged in)
    const { error: e1 } = await supabase.from("user_invites").upsert({ email, display_name: v.display_name.trim() || null, role: v.role }, { onConflict: "email" });
    if (e1) { setBusy(false); setErr(adminErr(e1)); return; }
    const { data, error: e2 } = await createSignupClient().auth.signUp({ email, password: v.password, options: { data: { display_name: v.display_name.trim() } } });
    setBusy(false);
    if (e2) {
      setErr(/registered|already/i.test(e2.message) ? "อีเมลนี้มีบัญชีอยู่แล้ว — กำหนดบทบาทให้ได้จากรายชื่อผู้ใช้"
        : /signups not allowed|disabled/i.test(e2.message) ? "Supabase ยังปิดตัวเลือก \"Allow new users to sign up\" อยู่ — เปิดที่ Authentication → Sign In / Providers → Email (ดู README)"
        : e2.message);
      return;
    }
    const needsConfirm = !data?.session;
    onDone(needsConfirm
      ? `เพิ่ม ${email} แล้ว — ถ้า Supabase เปิด "ยืนยันอีเมล" ไว้ เขาต้องกดลิงก์ในอีเมลก่อนจึงจะล็อกอินได้ด้วยรหัสผ่านที่ตั้งไว้`
      : `เพิ่ม ${email} แล้ว ล็อกอินได้ทันทีด้วยรหัสผ่านที่ตั้งไว้`);
    onClose();
  };
  return (
    <Modal title="เพิ่มผู้ใช้งาน" onClose={onClose}>
      <div className="form-grid">
        <Field label="อีเมล (ใช้ล็อกอิน)"><input type="email" value={v.email} onChange={set("email")} placeholder="name@company.co.th" /></Field>
        <Field label="ชื่อที่แสดง"><input value={v.display_name} onChange={set("display_name")} placeholder="เช่น ซุปเปอร์ไวเซอร์ ทีม B" /></Field>
        <Field label="บทบาท"><select value={v.role} onChange={set("role")}>{roles.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}</select></Field>
        <Field label="รหัสผ่านเริ่มต้น"><input type="text" value={v.password} onChange={set("password")} placeholder="อย่างน้อย 6 ตัวอักษร" /></Field>
      </div>
      <p className="muted small">ส่งอีเมลและรหัสผ่านนี้ให้เจ้าตัว แล้วให้เขาเปลี่ยนรหัสผ่านเองหลังล็อกอิน (เมนูล่างซ้าย "เปลี่ยนรหัสผ่าน")</p>
      {err && <div className="banner-error">{err}</div>}
      <div className="modal-foot">
        <button className="btn-ghost" onClick={onClose}>ยกเลิก</button>
        <button className="btn-primary" disabled={busy} onClick={submit}><UserPlus size={15} /> {busy ? "กำลังเพิ่ม…" : "เพิ่มผู้ใช้"}</button>
      </div>
    </Modal>
  );
}


export function CredentialsModal({ title, rows, onClose }) {
  const download = () => {
    const ws = XLSX.utils.aoa_to_sheet([["รหัสพนักงาน (ชื่อผู้ใช้)", "ชื่อเล่น", "รหัสผ่าน"], ...rows.map((r) => [r.code, r.nickname, r.password])]);
    ws["!cols"] = [{ wch: 22 }, { wch: 16 }, { wch: 16 }];
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "บัญชีพนักงาน");
    XLSX.writeFile(wb, `บัญชีพนักงาน_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };
  const copy = () => navigator.clipboard?.writeText(rows.map((r) => `${r.code}\t${r.nickname}\t${r.password}`).join("\n"));
  return (
    <Modal title={title} wide onClose={onClose}>
      <div className="banner-warn">รหัสผ่านแสดงครั้งเดียวเท่านั้น — ดาวน์โหลดหรือคัดลอกเก็บไว้ก่อนปิดหน้าต่างนี้ (ระบบเก็บเฉพาะรหัสที่เข้ารหัสแล้ว)</div>
      <div className="preview-scroll" style={{ maxHeight: 360 }}>
        <table className="tbl"><thead><tr><th>ชื่อผู้ใช้ (รหัสพนักงาน)</th><th>ชื่อเล่น</th><th>รหัสผ่าน</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.code}><td className="mono">{r.code}</td><td>{r.nickname}</td><td className="mono">{r.password}</td></tr>)}</tbody></table>
      </div>
      <p className="muted small">ล็อกอินที่หน้าเว็บเดียวกัน: ช่องแรกใส่รหัสพนักงาน (เช่น {rows[0]?.code}) ช่องที่สองใส่รหัสผ่าน · เข้าครั้งแรกระบบจะให้ตั้งรหัสผ่านใหม่ทันที</p>
      <div className="modal-foot">
        <button className="btn-ghost" onClick={copy}><Copy size={14} /> คัดลอก</button>
        <button className="btn-secondary" onClick={download}><Download size={14} /> ดาวน์โหลด Excel</button>
        <button className="btn-primary" onClick={onClose}>เก็บแล้ว ปิด</button>
      </div>
    </Modal>
  );
}

export function StaffAccountsModal({ app, profiles, onClose, onDone }) {
  const active = new Set(app.m.statuses.filter((s) => s.is_active).map((s) => s.name));
  const linked = new Set(profiles.map((p) => p.employee_id).filter(Boolean));
  const [team, setTeam] = useState("");
  const cands = app.m.employees.filter((e) => active.has(e.status) && e.emp_code && !linked.has(e.id) && (!team || e.team === team));
  const [sel, setSel] = useState(() => new Set(cands.map((e) => e.id)));
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const [prog, setProg] = useState("");
  const toggle = (id) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const run = async () => {
    const list = cands.filter((e) => sel.has(e.id));
    if (!list.length) return;
    setBusy(true); setErr("");
    const out = [], fails = [];
    for (const [i, e] of list.entries()) {
      setProg(`${i + 1} / ${list.length}`);
      const password = genPassword();
      const { error } = await supabase.rpc("admin_create_staff", { p_emp: e.id, p_password: password });
      if (error) fails.push(`${e.emp_code}: ${errText(error)}`); else out.push({ code: e.emp_code, nickname: e.nickname || "", password });
    }
    setBusy(false); setProg("");
    if (fails.length) setErr(fails.join(" · "));
    if (out.length) onDone(out);
  };
  return (
    <Modal title="สร้างบัญชีพนักงาน" wide onClose={onClose}>
      <p className="muted small" style={{ marginTop: 0 }}>ชื่อผู้ใช้ = รหัสพนักงาน · ระบบสุ่มรหัสผ่านให้แต่ละคน (10 ตัวอักษร) · บัญชีพนักงานเห็นเฉพาะผลงาน วันหยุด และเป้าของตัวเอง ยื่นขอลา/สลับวันหยุดได้ แก้ไขข้อมูลอื่นไม่ได้</p>
      <div className="aa-conds">
        <label>ทีม <select value={team} onChange={(e) => { setTeam(e.target.value); setSel(new Set(app.m.employees.filter((x) => active.has(x.status) && x.emp_code && !linked.has(x.id) && (!e.target.value || x.team === e.target.value)).map((x) => x.id))); }}>
          <option value="">ทุกทีม</option>{app.m.teams.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select></label>
        <span className="muted small">พนักงานที่ทำงานอยู่และยังไม่มีบัญชี {cands.length} คน · เลือก {cands.filter((e) => sel.has(e.id)).length} คน</span>
        <button type="button" className="sidebar-link-btn" onClick={() => setSel(new Set(cands.map((e) => e.id)))}>เลือกทั้งหมด</button>
        <button type="button" className="sidebar-link-btn" onClick={() => setSel(new Set())}>ไม่เลือกเลย</button>
      </div>
      <div className="preview-scroll" style={{ maxHeight: 340 }}>
        <table className="tbl"><thead><tr><th></th><th>รหัสพนักงาน</th><th>ชื่อเล่น</th><th>ชื่อ-นามสกุล</th><th>ทีม</th></tr></thead>
          <tbody>{cands.map((e) => (
            <tr key={e.id}><td><input type="checkbox" aria-label={`staff ${e.emp_code}`} checked={sel.has(e.id)} onChange={() => toggle(e.id)} /></td>
              <td className="mono">{e.emp_code}</td><td>{e.nickname}</td><td>{[e.first_name, e.last_name].filter(Boolean).join(" ")}</td><td>{e.team}</td></tr>
          ))}</tbody></table>
      </div>
      {err && <div className="banner-error">{err}</div>}
      <div className="modal-foot">
        <button className="btn-ghost" onClick={onClose}>ยกเลิก</button>
        <button className="btn-primary" disabled={busy || !cands.some((e) => sel.has(e.id))} onClick={run}><Users size={15} /> {busy ? `กำลังสร้าง ${prog}` : `สร้างบัญชี ${cands.filter((e) => sel.has(e.id)).length} คน`}</button>
      </div>
    </Modal>
  );
}

function UserModal({ user, isSelf, roles, employees, onClose, onSave, onReset, onDelete }) {
  const [emp, setEmp] = useState(user.employee_id || "");
  const [role, setRole] = useState(user.role || "");
  const [active, setActive] = useState(user.active);
  const [name, setName] = useState(user.display_name || "");
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const r = roles.find((x) => x.code === role);
  return (
    <Modal title={`ผู้ใช้งาน — ${user.email}`} onClose={onClose}>
      <div className="form-grid">
        <Field label="ชื่อที่แสดง"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="บทบาท"><select value={role} onChange={(e) => setRole(e.target.value)}>{roles.map((x) => <option key={x.code} value={x.code}>{x.name}</option>)}</select></Field>
      </div>
      {r && <div className="chip-row">{PERMISSION_FIELDS.filter((p) => r.permissions?.[p.key]).map((p) => <span key={p.key} className="pill">{p.label}</span>)}
        {!PERMISSION_FIELDS.some((p) => r.permissions?.[p.key]) && <span className="muted small">ดูข้อมูลอย่างเดียว</span>}</div>}
      {role === "STAFF" && (
        <div style={{ marginTop: 10 }}><Field label="เป็นบัญชีของพนักงาน"><select aria-label="link employee" value={emp} onChange={(e) => setEmp(e.target.value)}>
          <option value="">— ยังไม่ผูก —</option>{employees.map((e) => <option key={e.id} value={e.id}>{e.emp_code} {e.nickname}</option>)}</select></Field></div>
      )}
      <label className="perm-row" style={{ marginTop: 12 }}>
        <input type="checkbox" checked={active} disabled={isSelf} onChange={(e) => setActive(e.target.checked)} />
        <div><div className="perm-label">เปิดใช้งานบัญชีนี้</div><div className="perm-hint">{isSelf ? "ระงับบัญชีของตัวเองไม่ได้" : "ปิด = เข้าระบบไม่ได้ทันที โดยไม่ต้องลบบัญชี"}</div></div>
      </label>
      {err && <div className="banner-error">{err}</div>}
      <div className="modal-foot">
        {!isSelf && <button className="btn-ghost danger" style={{ marginRight: "auto" }} onClick={() => onDelete(user)}><Trash2 size={14} /> ลบบัญชี</button>}
        <button className="btn-ghost" onClick={() => onReset(user)}><KeyRound size={14} /> รีเซ็ตรหัสผ่าน</button>
        <button className="btn-ghost" onClick={onClose}>ยกเลิก</button>
        <button className="btn-primary" disabled={busy} onClick={async () => { setBusy(true); const e = await onSave(user.id, role, active, name, emp); setBusy(false); if (e) setErr(e); else onClose(); }}><Save size={15} /> บันทึก</button>
      </div>
    </Modal>
  );
}

const TEAM_SCOPE = { viewAsStaff: "viewAsTeams", chatSup: "chatTeams", assignMissions: "missionTeams", ticketView: "ticketTeams" };
function RoleModal({ role, teams = [], onClose, onSave }) {
  const [v, setV] = useState(role || { code: "", name: "", description: "", permissions: {}, sort_order: 100 });
  const isStaff = v.code.trim().toUpperCase() === "STAFF";
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!v.code.trim() || !v.name.trim()) { setErr("กรุณากรอกรหัสและชื่อบทบาท"); return; }
    setBusy(true);
    const P = v.permissions || {};
    const e = await onSave({ code: v.code.trim().toUpperCase(), name: v.name.trim(), description: v.description || null, sort_order: Number(v.sort_order) || 100,
      permissions: { ...P, ...Object.fromEntries([...PERMISSION_FIELDS, ...STAFF_PERMISSION_FIELDS].map((p) => [p.key, !!P[p.key]])), ticketManage: !!(P.ticketView && P.ticketManage),
        viewAsTeams: P.viewAsStaff ? (P.viewAsTeams || []) : [], chatTeams: P.chatSup ? (P.chatTeams || []) : [], missionTeams: P.assignMissions ? (P.missionTeams || []) : [],
        ticketTeams: P.ticketView ? (P.ticketTeams || []) : [], hideMenus: (P.hideMenus || []).filter((k) => !(k === "admin" && P.manageUsers)) } });
    setBusy(false); if (e) setErr(e); else onClose();
  };
  return (
    <Modal title={role ? `แก้ไขบทบาท — ${role.name}` : "เพิ่มบทบาท"} onClose={onClose}>
      <div className="form-grid">
        <Field label="รหัสบทบาท"><input value={v.code} onChange={(e) => setV({ ...v, code: e.target.value })} placeholder="เช่น TL" /></Field>
        <Field label="ชื่อบทบาท"><input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="เช่น หัวหน้าทีม" /></Field>
      </div>
      <div style={{ height: 10 }} />
      <Field label="คำอธิบาย"><input value={v.description || ""} onChange={(e) => setV({ ...v, description: e.target.value })} /></Field>
      <div className="perm-grid" style={{ marginTop: 12 }}>
        {(isStaff ? STAFF_PERMISSION_FIELDS : PERMISSION_FIELDS).map((p) => (
          <label className="perm-row" key={p.key}>
            <input type="checkbox" checked={!!v.permissions?.[p.key]} onChange={(e) => setV({ ...v, permissions: { ...v.permissions, [p.key]: e.target.checked } })} />
            <div><div className="perm-label">{p.label}</div><div className="perm-hint">{p.hint}</div>
              {TEAM_SCOPE[p.key] && v.permissions?.[p.key] && <div className="small" style={{ marginTop: 6, display: "flex", gap: 10, flexWrap: "wrap" }} onClick={(e) => e.preventDefault()}>
                <span className="muted">ทีม:</span>
                {teams.map((t) => { const tk = TEAM_SCOPE[p.key], cur = v.permissions?.[tk] || [], on = cur.includes(t.code);
                  return <label key={t.code} style={{ display: "inline-flex", gap: 4, alignItems: "center" }} onClick={() => setV({ ...v, permissions: { ...v.permissions, [tk]: on ? cur.filter((x) => x !== t.code) : [...cur, t.code] } })}>
                    <input type="checkbox" readOnly checked={on} /> {t.name}</label>; })}
                <span className="muted">{(v.permissions?.[TEAM_SCOPE[p.key]] || []).length ? "" : "(ไม่ติ๊ก = ทุกทีม)"}</span></div>}
            </div>
          </label>
        ))}
      </div>
      <h4 style={{ margin: "16px 0 4px" }}>เมนูที่บทบาทนี้เห็น</h4>
      <p className="muted small" style={{ margin: "0 0 8px" }}>เอาติ๊กออก = ซ่อนเมนูนั้น · เมนูที่ต้องใช้สิทธิ์ (เช่น ลีด ค่าคอม Ticket) แสดงเมื่อมีสิทธิ์นั้นด้วย{isStaff ? " · หน้าแรกซ่อนไม่ได้" : ""}</p>
      <div className="menu-grid">{(isStaff ? STAFF_MENUS : ADMIN_MENUS).map(([g, items]) => (
        <div key={g} className="menu-col"><b className="small">{g}</b>
          {items.map(([k, label, need]) => { const hide = v.permissions?.hideMenus || [], locked = need === "fixed" || (k === "admin" && v.permissions?.manageUsers);
            return <label key={k} className="small menu-chk"><input type="checkbox" disabled={locked} checked={locked || !hide.includes(k)}
              onChange={(e) => setV({ ...v, permissions: { ...v.permissions, hideMenus: e.target.checked ? hide.filter((x) => x !== k) : [...hide, k] } })} /> {label}</label>; })}
        </div>))}</div>
      <p className="muted small">{isStaff ? "แก้สิทธิ์แล้วมีผลกับพนักงานทุกคนทันที" : "ไม่ติ๊กสิทธิ์เลย = ดูข้อมูลได้อย่างเดียว · แก้สิทธิ์แล้วมีผลกับทุกคนในบทบาทนี้ทันที"} · รับ Ticket เฉพาะหัวหน้าทีม: สร้างบทบาทแยก เช่น หัวหน้าทีม A แล้วเลือกทีม A ที่สิทธิ์ดู Ticket</p>
      {err && <div className="banner-error">{err}</div>}
      <div className="modal-foot">
        <button className="btn-ghost" onClick={onClose}>ยกเลิก</button>
        <button className="btn-primary" disabled={busy} onClick={submit}><Save size={15} /> บันทึก</button>
      </div>
    </Modal>
  );
}

const AUDIT_TABLE_LABELS = {
  employees: "พนักงาน", teams: "ทีม", employee_statuses: "สถานะพนักงาน", shift_types: "ประเภทกะ", leave_types: "ประเภทวันหยุด/ลา",
  roster: "ตารางวันหยุด", pages: "เพจ", page_aliases: "ชื่อเรียกอื่นของเพจ", page_assignments: "การจัดเพจ",
  sales_bc: "นำเข้ายอด BC", page_daily: "นำเข้ารายงานเพจ", tls_daily: "ผลงาน Runrat", tls_flags: "รายการรอตรวจ", daily_targets: "เป้ารายวัน", dayoff_rules: "กติกาวันหยุด", tsm_sources: "ลิงก์ชีต", import_batches: "ไฟล์ที่นำเข้า", profiles: "ผู้ใช้งาน", roles: "บทบาทและสิทธิ์", user_invites: "การเพิ่มผู้ใช้", app_settings: "การตั้งค่า",
};
const AUDIT_ACTION_LABELS = { INSERT: "เพิ่ม", UPDATE: "แก้ไข", DELETE: "ลบ", IMPORT: "นำเข้าไฟล์" };

function AuditLogPanel() {
  const PAGE = 30;
  const [rows, setRows] = useState([]); const [count, setCount] = useState(0);
  const [page, setPage] = useState(0); const [table, setTable] = useState(""); const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(null);
  useEffect(() => { setPage(0); }, [table]);
  useEffect(() => {
    (async () => {
      setLoading(true);
      let q = supabase.from("audit_log").select("*", { count: "exact" }).order("created_at", { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1);
      if (table) q = q.eq("table_name", table);
      const { data, count: c } = await q;
      setRows(data || []); setCount(c || 0); setLoading(false);
    })();
  }, [page, table]);
  const diffs = (r) => {
    if (r.action !== "UPDATE" || !r.old_data || !r.new_data) return [];
    return [...new Set([...Object.keys(r.old_data), ...Object.keys(r.new_data)])]
      .filter((k) => JSON.stringify(r.old_data[k]) !== JSON.stringify(r.new_data[k]) && k !== "updated_at")
      .map((k) => ({ k, from: r.old_data[k], to: r.new_data[k] }));
  };
  return (
    <div className="card no-pad">
      <div className="card-head-row" style={{ padding: "16px 20px 0" }}>
        <h4>ประวัติการแก้ไขข้อมูล</h4>
        <Field label="กรองตามตาราง">
          <select value={table} onChange={(e) => setTable(e.target.value)}>
            <option value="">ทั้งหมด</option>
            {Object.entries(AUDIT_TABLE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
      </div>
      <p className="muted small" style={{ padding: "8px 20px 0" }}>คลิกแถว "แก้ไข" เพื่อดูว่าเปลี่ยนอะไร — การนำเข้าไฟล์ยอดขายบันทึกเป็น 1 รายการต่อไฟล์ ไม่มีใครแก้หรือลบประวัตินี้ได้</p>
      {rows.length ? (
        <div className="preview-scroll" style={{ marginTop: 10, opacity: loading ? 0.55 : 1 }}>
          <SortTable className="tbl clickable">
            <thead><tr><th>เวลา</th><th>ผู้ทำรายการ</th><th>การกระทำ</th><th>ตาราง</th><th>รายละเอียด</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const d = diffs(r);
                return (
                  <Fragment key={r.id}>
                    <tr onClick={() => setOpen(open === r.id ? null : r.id)}>
                      <td className="mono">{new Date(r.created_at).toLocaleString("th-TH")}</td>
                      <td>{r.actor_email || "ระบบ"}</td>
                      <td><span className="pill pill-ink">{AUDIT_ACTION_LABELS[r.action] || r.action}</span></td>
                      <td>{AUDIT_TABLE_LABELS[r.table_name] || r.table_name}</td>
                      <td>{r.summary}</td>
                    </tr>
                    {open === r.id && d.length > 0 && (
                      <tr><td colSpan={5} style={{ background: "#FAF9F5" }}>
                        <div className="audit-diff">{d.map((x) => (
                          <div key={x.k} className="audit-diff-row"><span className="mono small">{x.k}</span><span className="muted small">{JSON.stringify(x.from)} → <strong style={{ color: "var(--ink)" }}>{JSON.stringify(x.to)}</strong></span></div>
                        ))}</div>
                      </td></tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </SortTable>
        </div>
      ) : <EmptyState icon={ClipboardList} text={loading ? "กำลังโหลด…" : "ยังไม่มีประวัติการแก้ไขข้อมูล"} />}
      {count > PAGE && (
        <div className="pager" style={{ padding: "0 20px 16px" }}>
          <button className="btn-secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>ก่อนหน้า</button>
          <span className="muted small">หน้า {page + 1} จาก {Math.ceil(count / PAGE)}</span>
          <button className="btn-secondary" disabled={(page + 1) * PAGE >= count} onClick={() => setPage(page + 1)}>ถัดไป</button>
        </div>
      )}
    </div>
  );
}


export default function AdminPanel({ app, profiles, onChanged }) {
  const roles = app.m.roles;
  const [view, setView] = useState("users");
  const [addUser, setAddUser] = useState(false);
  const [editUser, setEditUser] = useState(null);
  const [editRole, setEditRole] = useState(null);
  const [invites, setInvites] = useState([]);
  const [creds, setCreds] = useState(null);
  const [who, setWho] = useState("all");
  const empBy = byKey(app.m.employees);
  const resetPw = async (u) => {
    if (!window.confirm(`รีเซ็ตรหัสผ่านของ ${u.display_name || u.email}? รหัสเดิมจะใช้ไม่ได้ทันที`)) return;
    const password = genPassword();
    const { error } = await supabase.rpc("admin_set_password", { p_user: u.id, p_password: password });
    if (error) { app.fail("รีเซ็ตไม่สำเร็จ", { message: adminErr(error) }); return; }
    setEditUser(null);
    setCreds({ title: "รหัสผ่านใหม่", rows: [{ code: u.employee_id ? empBy[u.employee_id]?.emp_code || u.email : u.email, nickname: u.display_name || "", password }] });
  };
  const delUser = async (u) => {
    if (!window.confirm(`ลบบัญชี ${u.display_name || u.email} ถาวร? (ข้อมูลพนักงาน ยอดขาย และตารางวันหยุดไม่ถูกลบ)`)) return;
    const { error } = await supabase.rpc("admin_delete_user", { p_user: u.id });
    if (error) { app.fail("ลบไม่สำเร็จ", { message: adminErr(error) }); return; }
    setEditUser(null); await onChanged(); app.flash("ลบบัญชีแล้ว");
  };
  const roleBy = Object.fromEntries(roles.map((r) => [r.code, r]));
  const loadInvites = async () => { const { data } = await supabase.from("user_invites").select("*").order("created_at"); setInvites(data || []); };
  useEffect(() => { loadInvites(); }, []);

  const saveUser = async (id, role, active, name, emp) => {
    const { error } = await supabase.rpc("admin_set_user", { target_id: id, new_role: role, new_active: active, new_name: name });
    if (error) return adminErr(error);
    const cur = profiles.find((p) => p.id === id);
    if (role === "STAFF" && (emp || null) !== (cur?.employee_id || null)) {
      const { error: e2 } = await supabase.rpc("admin_link_employee", { p_user: id, p_emp: emp || null });
      if (e2) return adminErr(e2);
    }
    await onChanged(); app.flash("บันทึกผู้ใช้แล้ว"); return null;
  };
  const saveRole = async (out) => {
    const { error } = editRole === "new" ? await supabase.from("roles").insert(out) : await supabase.from("roles").update(out).eq("code", editRole.code);
    if (error) return adminErr(error);
    await onChanged(); app.flash("บันทึกบทบาทแล้ว"); return null;
  };
  const delRole = async (r) => {
    if (profiles.some((u) => u.role === r.code)) { app.fail(`ยังมีผู้ใช้ในบทบาท "${r.name}" — ย้ายเขาไปบทบาทอื่นก่อน`); return; }
    if (!window.confirm(`ลบบทบาท "${r.name}"?`)) return;
    const { error } = await supabase.from("roles").delete().eq("code", r.code);
    if (error) { app.fail("ลบบทบาทไม่สำเร็จ", { message: adminErr(error) }); return; }
    await onChanged();
  };
  const countBy = profiles.reduce((m, u) => ({ ...m, [u.role]: (m[u.role] || 0) + 1 }), {});

  return (
    <section>
      <PageHead title="ผู้ดูแลระบบ" sub="เพิ่มผู้ใช้ กำหนดบทบาท (Supervisor / ผู้บริหาร / บทบาทใหม่) และดูประวัติการแก้ไข">
        {view === "users" && <button className="btn-primary" onClick={() => setAddUser(true)}><UserPlus size={15} /> เพิ่มผู้ใช้</button>}
        {view === "roles" && <button className="btn-primary" onClick={() => setEditRole("new")}><Plus size={15} /> เพิ่มบทบาท</button>}
      </PageHead>
      <div className="org-tabs">
        <button className={"org-tab" + (view === "users" ? " active" : "")} onClick={() => setView("users")}>ผู้ใช้งาน ({profiles.length})</button>
        <button className={"org-tab" + (view === "roles" ? " active" : "")} onClick={() => setView("roles")}>บทบาทและสิทธิ์ ({roles.length})</button>
        <button className={"org-tab" + (view === "audit" ? " active" : "")} onClick={() => setView("audit")}>ประวัติการแก้ไขข้อมูล</button>
      </div>

      {view === "users" && (
        <>
          <div className="aa-conds">
            <div className="seg">{[["all", `ทั้งหมด (${profiles.length})`], ["staff", `บัญชีพนักงาน (${profiles.filter((p) => p.role === "STAFF").length})`], ["other", "หัวหน้า / ผู้บริหาร"]].map(([v, l]) => (
              <button key={v} className={"seg-btn" + (who === v ? " active" : "")} onClick={() => setWho(v)}>{l}</button>))}</div>
            <span className="muted small">บัญชีพนักงานสร้าง รีเซ็ตรหัส และเปิด/ปิด ที่เมนู "พนักงาน"</span>
          </div>
          <div className="card no-pad">
            <div className="preview-scroll">
              <SortTable className="tbl">
                <thead><tr><th>อีเมล / ชื่อผู้ใช้</th><th>ชื่อที่แสดง</th><th>บทบาท</th><th>สถานะ</th><th></th></tr></thead>
                <tbody>{profiles.filter((u) => who === "all" || (who === "staff") === (u.role === "STAFF")).map((u) => (
                  <tr key={u.id}>
                    <td className="mono">{u.role === "STAFF" && u.employee_id ? empBy[u.employee_id]?.emp_code || u.email : u.email}</td>
                    <td>{u.display_name}{u.id === app.profile.id && <span className="pill pill-ink" style={{ marginLeft: 8 }}>คุณ</span>}</td>
                    <td><strong>{roleBy[u.role]?.name || u.role || "-"}</strong></td>
                    <td>{u.active
                      ? <span className="pill"><CheckCircle2 size={11} style={{ marginRight: 3, verticalAlign: -2 }} />ใช้งานอยู่</span>
                      : <span className="pill" style={{ background: "rgba(193,68,59,0.10)", color: "var(--coral)" }}><Ban size={11} style={{ marginRight: 3, verticalAlign: -2 }} />ระงับ</span>}</td>
                    <td className="row-actions">
                      <button className="icon-btn" aria-label="แก้ไขผู้ใช้" onClick={() => setEditUser(u)}><Pencil size={14} /></button>
                    </td>
                  </tr>
                ))}</tbody>
              </SortTable>
            </div>
          </div>
          {invites.length > 0 && (
            <div className="card">
              <h4><Clock size={14} style={{ verticalAlign: -2 }} /> เพิ่มไว้แล้ว แต่ยังไม่มีบัญชี</h4>
              <p className="muted small">การสร้างบัญชียังไม่สำเร็จ — กด "เพิ่มผู้ใช้" ด้วยอีเมลนี้อีกครั้ง หรือกดถังขยะเพื่อยกเลิก</p>
              {invites.map((i) => (
                <div key={i.email} className="master-row" style={{ marginTop: 6 }}>
                  <div className="master-main"><span className="mono">{i.email}</span> <strong>{roleBy[i.role]?.name || i.role}</strong> <span className="muted small">{i.display_name}</span></div>
                  <button className="icon-btn danger" aria-label="ยกเลิก" onClick={async () => { await supabase.from("user_invites").delete().eq("email", i.email); loadInvites(); }}><Trash2 size={14} /></button>
                </div>
              ))}
            </div>
          )}
          <div className="card">
            <h4>วิธีเพิ่ม Supervisor หรือผู้บริหาร</h4>
            <p className="muted small">กด "เพิ่มผู้ใช้" → ใส่อีเมล เลือกบทบาท ตั้งรหัสผ่านเริ่มต้น → ส่งให้เจ้าตัว · ไม่มีการสมัครเอง เข้าระบบได้เฉพาะคนที่ถูกเพิ่มจากหน้านี้ · ต้องการสิทธิ์แบบใหม่ เช่น หัวหน้าทีมที่จัดตารางวันหยุดได้แต่นำเข้าข้อมูลไม่ได้ ให้สร้างที่แท็บ "บทบาทและสิทธิ์"</p>
          </div>
        </>
      )}

      {view === "roles" && (
        <div className="card">
          <div className="master-list">
            {roles.map((r) => (
              <div key={r.code} className="master-row">
                <div className="master-main" style={{ flexDirection: "column", alignItems: "flex-start", gap: 4 }}>
                  <div><ShieldCheck size={14} style={{ verticalAlign: -2, color: "var(--jade)" }} /> <strong>{r.name}</strong> <span className="muted small mono">{r.code}</span> <span className="muted small">· {countBy[r.code] || 0} คน</span></div>
                  {r.description && <div className="muted small">{r.description}</div>}
                  <div className="chip-row" style={{ marginTop: 2 }}>
                    {(r.code === "STAFF" ? STAFF_PERMISSION_FIELDS : PERMISSION_FIELDS).filter((p) => r.permissions?.[p.key]).map((p) => <span key={p.key} className="pill">{p.label}</span>)}
                    {(r.permissions?.hideMenus || []).length > 0 && <span className="pill">ซ่อน {(r.permissions.hideMenus).length} เมนู</span>}
                    {r.code !== "STAFF" && !PERMISSION_FIELDS.some((p) => r.permissions?.[p.key]) && <span className="pill" style={{ color: "var(--slate)", background: "#F0EEE6" }}>ดูอย่างเดียว</span>}
                  </div>
                </div>
                <div className="row-actions">
                  <button className="icon-btn" aria-label={`แก้ไขบทบาท ${r.name}`} onClick={() => setEditRole(r)}><Pencil size={14} /></button>
                  <button className="icon-btn danger" aria-label={`ลบบทบาท ${r.name}`} onClick={() => delRole(r)}><Trash2 size={14} /></button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {view === "audit" && <AuditLogPanel />}
      {addUser && <AddUserModal roles={roles} onClose={() => setAddUser(false)} onDone={async (msg) => { await onChanged(); await loadInvites(); app.flash(msg, 9000); }} />}
      {editUser && <UserModal user={editUser} isSelf={editUser.id === app.profile.id} roles={roles} employees={app.m.employees} onClose={() => setEditUser(null)} onSave={saveUser} onReset={resetPw} onDelete={delUser} />}
      {creds && <CredentialsModal title={creds.title} rows={creds.rows} onClose={() => setCreds(null)} />}
      {editRole && <RoleModal role={editRole === "new" ? null : editRole} teams={app.m.teams || []} onClose={() => setEditRole(null)} onSave={saveRole} />}
    </section>
  );
}
