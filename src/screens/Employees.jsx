import { useState, useMemo } from "react";
import { Plus, Pencil, Trash2, Save, Download, Upload, Users, KeyRound, UserPlus, Eye } from "lucide-react";
import { CredentialsModal, StaffAccountsModal, genPassword } from "./Admin";
import { Modal, Field, PageHead, CodeChip, StatusBadge, EmptyState, FileButton, BulkBar, BulkEditModal, ImportPreviewModal, NewItemsModal, SortTable } from "../ui";
import { byKey, errText, fmtDate } from "../lib/helpers";
import { readWorkbook, downloadXlsx } from "../lib/io";
import { EMPLOYEE_HEADERS, parseEmployeeRows, sheetAoa, chunk } from "../lib/parsers";
import { scanEmployees, remapEmployees, applyDecisions, suggest } from "../lib/newItems";
import EmployeeStats from "./EmployeeStats";

function EmployeeModal({ app, row, onClose }) {
  const { teams, statuses, shifts } = app.m;
  const [v, setV] = useState(row || { emp_code: "", first_name: "", last_name: "", nickname: "", team: teams[0]?.code || "", status: statuses.find((s) => s.is_active)?.name || "ทำงานอยู่", default_shift: "", start_date: "", end_date: "", phone: "", note: "" });
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const submit = async () => {
    if (!v.emp_code.trim()) { setErr("กรุณากรอกรหัสพนักงาน (ใช้รหัสเดียวกับในชีต Runrat เช่น ATLS_0001)"); return; }
    setBusy(true);
    const out = {
      emp_code: v.emp_code.trim(), first_name: v.first_name.trim(), last_name: v.last_name.trim(), nickname: v.nickname.trim(),
      team: v.team || null, status: v.status, default_shift: v.default_shift || null, start_date: v.start_date || null, end_date: v.end_date || null,
      phone: v.phone || null, note: v.note || null,
    };
    const { error } = row ? await app.supabase.from("employees").update(out).eq("id", row.id) : await app.supabase.from("employees").insert(out);
    setBusy(false);
    if (error) { setErr(errText(error)); return; }
    await app.reload("employees"); app.flash("บันทึกพนักงานแล้ว"); onClose();
  };
  return (
    <Modal title={row ? "แก้ไขพนักงาน" : "เพิ่มพนักงาน"} onClose={onClose}>
      <div className="form-grid">
        <Field label="รหัสพนักงาน (ตรงกับ BC)"><input value={v.emp_code} onChange={set("emp_code")} placeholder="ATLS_0001" /></Field>
        <Field label="ชื่อเล่น"><input value={v.nickname} onChange={set("nickname")} /></Field>
        <Field label="ชื่อ"><input value={v.first_name} onChange={set("first_name")} /></Field>
        <Field label="นามสกุล"><input value={v.last_name} onChange={set("last_name")} /></Field>
        <Field label="ทีม"><select value={v.team || ""} onChange={set("team")}><option value="">— ไม่ระบุ —</option>{teams.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select></Field>
        <Field label="สถานะ"><select value={v.status} onChange={set("status")}>{statuses.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}</select></Field>
        <Field label="วันทำงานเริ่มต้น (ใช้เติมตารางวันหยุดอัตโนมัติ)"><select value={v.default_shift || ""} onChange={set("default_shift")}><option value="">— ไม่มี —</option>{shifts.filter((s) => s.active).map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</select></Field>
        <Field label="เบอร์โทร"><input value={v.phone || ""} onChange={set("phone")} /></Field>
        <Field label="วันที่เริ่มงาน"><input type="date" value={v.start_date || ""} onChange={set("start_date")} /></Field>
        <Field label="วันที่ลาออก/พ้นสภาพ"><input type="date" value={v.end_date || ""} onChange={set("end_date")} /></Field>
      </div>
      <div style={{ height: 10 }} />
      <Field label="หมายเหตุ"><input value={v.note || ""} onChange={set("note")} /></Field>
      {err && <div className="banner-error" style={{ marginTop: 10 }}>{err}</div>}
      <div className="modal-foot">
        <button className="btn-ghost" onClick={onClose}>ยกเลิก</button>
        <button className="btn-primary" disabled={busy} onClick={submit}><Save size={15} /> บันทึก</button>
      </div>
    </Modal>
  );
}

export default function Employees({ app }) {
  const { employees, teams, statuses, shifts } = app.m;
  const can = app.perms.manageEmployees;
  const canAcc = app.perms.manageUsers; // บัญชีเข้าระบบ: สร้าง / รีเซ็ตรหัส / เปิดใช้ (ตรวจสิทธิ์ซ้ำในฐานข้อมูล)
  const accBy = useMemo(() => Object.fromEntries((app.profiles || []).filter((p) => p.employee_id).map((p) => [p.employee_id, p])), [app.profiles]);
  const [creds, setCreds] = useState(null);
  const [bulkAcc, setBulkAcc] = useState(false);
  const [accBusy, setAccBusy] = useState("");
  const accDone = async (title, rows) => { await app.reloadProfiles?.(); setCreds({ title, rows }); };
  const createAcc = async (e) => {
    const password = genPassword(); setAccBusy(e.id);
    const { error } = await app.supabase.rpc("admin_create_staff", { p_emp: e.id, p_password: password }); setAccBusy("");
    if (error) return app.fail("สร้างบัญชีไม่สำเร็จ: " + errText(error));
    accDone(`สร้างบัญชี ${e.emp_code} แล้ว`, [{ code: e.emp_code, nickname: e.nickname || "", password }]);
  };
  const resetAcc = async (e, u) => {
    if (!window.confirm(`ตั้งรหัสผ่านชั่วคราวใหม่ให้ ${e.emp_code} ${e.nickname || ""}? รหัสเดิมจะใช้ไม่ได้ทันที`)) return;
    const password = genPassword(); setAccBusy(e.id);
    const { error } = await app.supabase.rpc("admin_set_password", { p_user: u.id, p_password: password }); setAccBusy("");
    if (error) return app.fail("รีเซ็ตรหัสไม่สำเร็จ: " + errText(error));
    accDone(`รหัสผ่านชั่วคราวใหม่ของ ${e.emp_code}`, [{ code: e.emp_code, nickname: e.nickname || "", password }]);
  };
  const enableAcc = async (e, u) => {
    setAccBusy(e.id);
    const { error } = await app.supabase.rpc("admin_set_user", { target_id: u.id, new_role: u.role, new_active: true, new_name: u.display_name }); setAccBusy("");
    if (error) return app.fail("เปิดบัญชีไม่สำเร็จ: " + errText(error));
    await app.reloadProfiles?.(); app.flash(`เปิดบัญชี ${e.emp_code} แล้ว`);
  };
  const accCell = (e) => {
    const u = accBy[e.id], busy = accBusy === e.id, active = statusBy[e.status]?.is_active;
    if (!u) return <span className="small"><span className="muted">ยังไม่มี</span>{canAcc && active && e.emp_code && <> <button className="btn-ghost" disabled={busy} onClick={() => createAcc(e)}><UserPlus size={13} /> สร้างบัญชี</button></>}</span>;
    if (!u.active) return <span className="small"><span className="pill" style={{ background: "#EEF0F3", color: "#5B6472" }}>ปิดอยู่</span>{canAcc && active && <> <button className="btn-ghost" disabled={busy} onClick={() => enableAcc(e, u)}>เปิดใช้</button></>}</span>;
    return <span className="small">{u.must_change_password ? <span className="pill" style={{ background: "#FEF3E2", color: "#B54708" }}>รอเปลี่ยนรหัส</span> : <span className="pill" style={{ background: "#E7F4EF", color: "#1F6B54" }}>ใช้งานอยู่</span>}
      {canAcc && <> <button className="btn-ghost" disabled={busy} onClick={() => resetAcc(e, u)}><KeyRound size={13} /> รีเซ็ตรหัส</button></>}</span>;
  };
  const [q, setQ] = useState(""); const [team, setTeam] = useState(""); const [st, setSt] = useState("__active");
  const [edit, setEdit] = useState(null);
  const [importResult, setImportResult] = useState(null);
  const [preview, setPreview] = useState(null);
  const [ask, setAsk] = useState(null);
  const [sel, setSel] = useState(() => new Set());
  const [bulk, setBulk] = useState(false);
  const toggle = (id) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const teamBy = byKey(teams, "code"), statusBy = byKey(statuses, "name"), shiftBy = byKey(shifts, "code");
  const activeNames = new Set(statuses.filter((s) => s.is_active).map((s) => s.name));
  const list = useMemo(() => employees.filter((e) =>
    (!team || e.team === team) &&
    (st === "" || (st === "__active" ? activeNames.has(e.status) : e.status === st)) &&
    (!q || [e.emp_code, e.first_name, e.last_name, e.nickname].join(" ").toLowerCase().includes(q.toLowerCase()))
  ), [employees, team, st, q, statuses]);

  const del = async (e) => {
    if (!window.confirm(`ลบ ${e.nickname || e.first_name} (${e.emp_code})?\n\nตารางวันหยุดของคนนี้จะถูกลบด้วย ส่วนยอดขายที่นำเข้าจะยังอยู่ (แต่ไม่ผูกกับใคร)\nถ้าพนักงานลาออก แนะนำให้เปลี่ยนสถานะเป็น "ลาออก" แทนการลบ`)) return;
    const { error } = await app.supabase.from("employees").delete().eq("id", e.id);
    if (error) { app.fail("ลบไม่สำเร็จ", error); return; }
    await app.reload("employees"); app.flash("ลบแล้ว");
  };
  const selIds = list.filter((e) => sel.has(e.id)).map((e) => e.id);
  const allSel = list.length > 0 && list.every((e) => sel.has(e.id));
  const bulkApply = async (changes) => {
    for (const part of chunk(selIds, 200)) {
      const { error } = await app.supabase.from("employees").update(changes).in("id", part);
      if (error) return errText(error);
    }
    await app.reload("employees"); setSel(new Set()); app.flash(`แก้ไขพนักงาน ${selIds.length} คนแล้ว`); return null;
  };
  const bulkDelete = async () => {
    if (!window.confirm(`ลบพนักงาน ${selIds.length} คน?\n\nตารางวันหยุดของคนเหล่านี้จะถูกลบด้วย ถ้าลาออก แนะนำให้เปลี่ยนสถานะแทน`)) return;
    for (const part of chunk(selIds, 200)) {
      const { error } = await app.supabase.from("employees").delete().in("id", part);
      if (error) { app.fail("ลบไม่สำเร็จ", error); break; }
    }
    await app.reload("employees"); setSel(new Set()); app.flash("ลบแล้ว");
  };
  const exportXlsx = () => downloadXlsx(`พนักงาน_${new Date().toISOString().slice(0, 10)}.xlsx`, [{
    name: "พนักงาน", widths: [14, 16, 16, 10, 8, 12, 10, 14, 14, 14, 20],
    aoa: [EMPLOYEE_HEADERS, ...list.map((e) => [e.emp_code, e.first_name, e.last_name, e.nickname, e.team || "", e.status, e.default_shift || "", e.start_date || "", e.end_date || "", e.phone || "", e.note || ""])],
  }]);
  const template = () => downloadXlsx("เทมเพลตนำเข้าพนักงาน.xlsx", [{ name: "พนักงาน", widths: [14, 16, 16, 10, 8, 12, 10, 14, 14, 14, 20], aoa: [EMPLOYEE_HEADERS, ["ATLS_0001", "ตัวอย่าง", "นามสกุล", "มายด์", teams[0]?.code || "", "ทำงานอยู่", shifts[0]?.code || "", "2026-11-09", "", "", ""]] }]);
  const importFile = async (file) => {
    try {
      const aoa = sheetAoa(await readWorkbook(file));
      const known = { teamCodes: teams.map((t) => t.code), statusNames: statuses.map((s) => s.name), shiftCodes: shifts.map((s) => s.code) };
      const items = scanEmployees(aoa, known);
      if (!items.length) { showPreview(file, aoa, known); return; }
      setAsk({
        items,
        lists: {
          team: { label: "ทีม", hasCode: true, create: [["team", "เพิ่มเป็นทีมใหม่"]], options: teams.map((t) => ({ value: t.code, label: t.name })) },
          status: { label: "สถานะ", hasCode: false, create: [["status", "เพิ่มเป็นสถานะใหม่"]], options: statuses.map((x) => ({ value: x.name })) },
          shift: { label: "วันทำงานเริ่มต้น", hasCode: true, create: [["shift", "เพิ่มเป็นกะใหม่"]], options: shifts.map((x) => ({ value: x.code, label: x.name })) },
        },
        onConfirm: async (dec) => {
          const r = await applyDecisions(app.supabase, dec);
          if (r.error) return errText(r.error);
          if (r.created.length) await app.reload("teams", "statuses", "shifts");
          const [a, b, c] = await Promise.all(["teams", "employee_statuses", "shift_types"].map((t) => app.supabase.from(t).select("*")));
          setAsk(null);
          showPreview(file, remapEmployees(aoa, r.maps), { teamCodes: (a.data || []).map((x) => x.code), statusNames: (b.data || []).map((x) => x.name), shiftCodes: (c.data || []).map((x) => x.code) });
          return null;
        },
      });
    } catch (e) { app.fail("อ่านไฟล์ไม่สำเร็จ", e); }
  };
  const showPreview = (file, aoa, known) => {
    const { rows, errors } = parseEmployeeRows(aoa, known);
    const have = new Set(employees.map((e) => e.emp_code));
    const nNew = rows.filter((r) => !have.has(r.emp_code)).length;
    setPreview({
      title: "ตรวจสอบก่อนนำเข้าพนักงาน", file: file.name,
      stats: [
        { label: "พนักงานใหม่", value: nNew, tone: "good" },
        { label: "อัปเดตคนที่มีอยู่แล้ว", value: rows.length - nNew, tone: rows.length - nNew ? "warn" : "" },
        ...(errors.length ? [{ label: "แถวที่ข้าม", value: errors.length, tone: "bad" }] : []),
      ],
      hint: "จับคู่ด้วยรหัสพนักงาน: รหัสที่มีอยู่แล้วจะถูกอัปเดตตามไฟล์",
      columns: [{ key: "x", label: "" }, { key: "emp_code", label: "รหัส" }, { key: "nickname", label: "ชื่อเล่น" }, { key: "name", label: "ชื่อ-นามสกุล" }, { key: "team", label: "ทีม" }, { key: "status", label: "สถานะ" }, { key: "default_shift", label: "วันทำงานเริ่มต้น" }, { key: "start_date", label: "เริ่มงาน" }],
      rows: rows.map((r) => ({ ...r, x: have.has(r.emp_code) ? "อัปเดต" : "ใหม่", name: `${r.first_name} ${r.last_name}`.trim(), status: r.status || "ทำงานอยู่" })),
      errors,
      okLabel: `ยืนยันนำเข้า ${rows.length} คน`,
      onConfirm: async () => {
        for (const part of chunk(rows.map((r) => Object.fromEntries(Object.entries(r).filter(([, x]) => x !== undefined))), 200)) {
          const { error } = await app.supabase.from("employees").upsert(part, { onConflict: "emp_code" });
          if (error) return errText(error);
        }
        await app.reload("employees"); app.flash(`นำเข้าพนักงาน ${rows.length} คนแล้ว`); return null;
      },
    });
  };

  return (
    <section>
      <PageHead title="พนักงาน Telesale" sub="รหัสพนักงานต้องตรงกับรหัสในชีต Runrat และไฟล์ BC export เพื่อให้ยอดขายผูกกับคนได้อัตโนมัติ">
        <button className="btn-secondary" onClick={exportXlsx}><Download size={15} /> ส่งออก Excel</button>
        {canAcc && <button className="btn-secondary" onClick={() => setBulkAcc(true)}><Users size={15} /> สร้างบัญชีหลายคน</button>}
        {can && <><button className="btn-ghost" onClick={template}>เทมเพลต</button><FileButton label="นำเข้า Excel" icon={Upload} accept=".xlsx,.xls,.csv" onFile={importFile} />
          <button className="btn-primary" onClick={() => setEdit("new")}><Plus size={15} /> เพิ่มพนักงาน</button></>}
      </PageHead>
      {importResult && (
        <div className={importResult.errors.length ? "banner-warn" : "banner-ok"} onClick={() => setImportResult(null)} style={{ cursor: "pointer" }}>
          นำเข้า/อัปเดต {importResult.ok} คน{importResult.errors.length ? ` · ข้าม ${importResult.errors.length} แถว: ${importResult.errors.slice(0, 5).join(" | ")}` : ""} (คลิกเพื่อปิด)
        </div>
      )}
      <div className="filter-bar card">
        <Field label="ค้นหา"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="รหัส ชื่อ ชื่อเล่น" /></Field>
        <Field label="ทีม"><select value={team} onChange={(e) => setTeam(e.target.value)}><option value="">ทุกทีม</option>{teams.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select></Field>
        <Field label="สถานะ"><select value={st} onChange={(e) => setSt(e.target.value)}><option value="__active">เฉพาะพนักงานปัจจุบัน</option><option value="">ทั้งหมด</option>{statuses.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}</select></Field>
        <div className="muted small" style={{ alignSelf: "end", paddingBottom: 8 }}>{list.length} คน</div>
      </div>
      {can && <BulkBar count={selIds.length} onEdit={() => setBulk(true)} onDelete={bulkDelete} onClear={() => setSel(new Set())} />}
      <div className="card no-pad">
        {list.length ? (
          <div className="preview-scroll">
            <SortTable className="tbl">
              <thead><tr>{can && <th className="check-col"><input type="checkbox" aria-label="เลือกทั้งหมด" checked={allSel} onChange={() => setSel(allSel ? new Set() : new Set(list.map((e) => e.id)))} /></th>}<th>รหัส</th><th>ชื่อเล่น</th><th>ชื่อ-นามสกุล</th><th>ทีม</th><th>สถานะ</th><th>วันทำงาน</th><th>เริ่มงาน</th><th>บัญชีเข้าระบบ</th><th></th></tr></thead>
              <tbody>
                {list.map((e) => (
                  <tr key={e.id} className={sel.has(e.id) ? "selected" : ""}>
                    {can && <td className="check-col"><input type="checkbox" aria-label={`เลือก ${e.emp_code}`} checked={sel.has(e.id)} onChange={() => toggle(e.id)} /></td>}
                    <td className="mono">{e.emp_code}</td>
                    <td><strong>{e.nickname}</strong></td>
                    <td>{e.first_name} {e.last_name}</td>
                    <td>{e.team && <CodeChip code={e.team} color={teamBy[e.team]?.color} title={teamBy[e.team]?.name} />}</td>
                    <td><StatusBadge name={e.status} color={statusBy[e.status]?.color} /></td>
                    <td>{e.default_shift && <CodeChip code={e.default_shift} color={shiftBy[e.default_shift]?.color} />}</td>
                    <td>{e.start_date ? fmtDate(e.start_date) : ""}</td>
                    <td style={{ whiteSpace: "nowrap" }}>{accCell(e)}</td>
                    <td className="row-actions">{app.canViewAs?.(e) && <button className="icon-btn" aria-label={`ดูมุมมองของ ${e.emp_code}`} title="ดูในมุมมองพนักงาน (ดูอย่างเดียว)" onClick={() => app.viewAsStaff(e)}><Eye size={14} /></button>}{can && <>
                      <button className="icon-btn" aria-label="แก้ไข" onClick={() => setEdit(e)}><Pencil size={14} /></button>
                      <button className="icon-btn danger" aria-label="ลบ" onClick={() => del(e)}><Trash2 size={14} /></button></>}</td>
                  </tr>
                ))}
              </tbody>
            </SortTable>
          </div>
        ) : <EmptyState icon={Users} text={employees.length ? "ไม่พบพนักงานตามตัวกรอง" : "ยังไม่มีพนักงาน — เพิ่มทีละคน นำเข้า Excel หรือนำเข้าไฟล์ BC แล้วกด \"สร้างพนักงานที่ยังไม่มี\""} />}
      </div>
      {bulk && <BulkEditModal title="แก้ไขพนักงานหลายคน" count={selIds.length} onClose={() => setBulk(false)} onApply={bulkApply} fields={[
        { key: "team", label: "ทีม", options: [...teams.map((t) => ({ value: t.code, label: t.name })), { value: "__null", label: "(ไม่ระบุทีม)" }] },
        { key: "status", label: "สถานะ", options: statuses.map((s) => ({ value: s.name, label: s.name })) },
        { key: "default_shift", label: "วันทำงานเริ่มต้น", options: [...shifts.filter((s) => s.active).map((s) => ({ value: s.code, label: `${s.code} · ${s.name}` })), { value: "__null", label: "(ไม่มีกะประจำ)" }] },
      ]} />}
      {preview && <ImportPreviewModal p={preview} onClose={() => setPreview(null)} />}
      {ask && <NewItemsModal {...ask} suggestFn={suggest} onClose={() => setAsk(null)} />}
      {edit && <EmployeeModal app={app} row={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}
      {bulkAcc && <StaffAccountsModal app={app} profiles={app.profiles || []} onClose={() => setBulkAcc(false)} onDone={async (rows) => { setBulkAcc(false); await accDone(`สร้างบัญชีพนักงานแล้ว ${rows.length} คน`, rows); }} />}
      {creds && <CredentialsModal title={creds.title} rows={creds.rows} onClose={() => setCreds(null)} />}
      <EmployeeStats employees={employees} statuses={statuses} teamFilter={team} />
    </section>
  );
}
