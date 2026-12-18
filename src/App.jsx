import TsmLogo from "./components/TsmLogo";
import { useState, useEffect, useCallback, useRef, lazy, Suspense } from "react";
import {
  LayoutDashboard, Users, CalendarDays, LayoutGrid, Upload, Store, Settings2, UserCog,
  LogOut, KeyRound, Eye, EyeOff, Save, AlertCircle, GitCompareArrows, Scale, TrendingUp, Microscope, Inbox, Megaphone, Coins, BookOpen, ShieldCheck,
  FileSpreadsheet, Split, SlidersHorizontal, Columns3, Activity, ListChecks, MessageCircle, Award, Target, Package, ClipboardList, Gift, Swords, ChevronDown, Truck,
} from "lucide-react";
import { supabase, isSupabaseConfigured, setViewAs } from "./supabaseClient";
import { Modal, Field, NavItem } from "./ui";
import { PERMISSION_FIELDS, noPerms, errText } from "./lib/helpers";
import { fetchAll } from "./lib/db";
import StaffApp, { staffLogin } from "./screens/StaffApp";
import ErrorBoundary from "./components/ErrorBoundary";
import { VERSION_TEXT } from "./version";
// แต่ละหน้าโหลดเมื่อเปิดใช้ (แอปเปิดเร็วขึ้น โดยเฉพาะบนมือถือ)
const Dashboard = lazy(() => import("./screens/TsmDashboard"));
const Targets = lazy(() => import("./screens/Targets"));
const Employees = lazy(() => import("./screens/Employees"));
const Roster = lazy(() => import("./screens/Roster"));
const Imports = lazy(() => import("./screens/Imports"));
const AdminPanel = lazy(() => import("./screens/Admin"));
const MasterData = lazy(() => import("./screens/MasterData"));
const StaffRequests = lazy(() => import("./screens/StaffRequests"));
const News = lazy(() => import("./screens/News"));
const Commission = lazy(() => import("./screens/Commission"));
const Deep = lazy(() => import("./screens/TsmDeep"));
const QaScores = lazy(() => import("./screens/QaScores"));
const LeadImport = lazy(() => import("./screens/LeadImport"));
const LeadAllocate = lazy(() => import("./screens/LeadAllocate"));
const LeadRules = lazy(() => import("./screens/LeadRules"));
const LeadTrack = lazy(() => import("./screens/LeadTrack"));
const LeadList = lazy(() => import("./screens/LeadList"));
const LeadFields = lazy(() => import("./screens/LeadFields"));
const LevelAdmin = lazy(() => import("./screens/LevelAdmin"));
const ChatAdmin = lazy(() => import("./screens/ChatAdmin"));
const MissionAdmin = lazy(() => import("./screens/MissionAdmin"));
const StockPage = lazy(() => import("./screens/Stock"));
const Promotions = lazy(() => import("./screens/Promotions"));
const DailyReport = lazy(() => import("./screens/DailyReport"));
const Arena = lazy(() => import("./screens/Arena"));
const OrderStatusPage = lazy(() => import("./screens/OrderStatusPage"));

const APP_TITLE = "TSM · Telesales Management";
const APP_SUB = "ระบบบริหารทีม Telesale";

/* ---------------- auth screens ---------------- */
function LoginScreen({ onLogin, onForgotPassword }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [sent, setSent] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (!email.trim() || !password) return;
    setErr(""); setBusy(true);
    const r = await onLogin(email.trim(), password);
    setBusy(false); if (r) setErr(r);
  };
  const forgot = async () => {
    if (!email.trim()) { setErr("กรอกอีเมลของคุณก่อน แล้วกด \"ลืมรหัสผ่าน\" อีกครั้ง"); return; }
    if (!email.includes("@")) { setErr("บัญชีพนักงาน (รหัสพนักงาน) ให้ติดต่อหัวหน้าหรือผู้ดูแลระบบเพื่อรีเซ็ตรหัสผ่าน"); return; }
    setErr(""); setBusy(true);
    const r = await onForgotPassword(email.trim());
    setBusy(false); if (r) setErr(r); else setSent(true);
  };
  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={submit}>
        <div className="login-brand">
          <TsmLogo size={38} />
          <div><div className="login-title">{APP_TITLE}</div><div className="login-sub">{APP_SUB}</div></div>
        </div>
        <h2>เข้าสู่ระบบ</h2>
        <div className="field"><span>อีเมล หรือ รหัสพนักงาน</span><input type="text" autoCapitalize="none" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.co.th หรือ A_0001" /></div>
        <div className="field">
          <span>รหัสผ่าน</span>
          <div className="login-pw-wrap">
            <input type={showPw ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="รหัสผ่าน" />
            <button type="button" className="login-pw-toggle" onClick={() => setShowPw((s) => !s)}>{showPw ? <EyeOff size={15} /> : <Eye size={15} />}</button>
          </div>
        </div>
        {err && <div className="banner-error" style={{ marginTop: 4 }}>{err}</div>}
        {sent && <div className="banner-ok" style={{ marginTop: 4 }}>ส่งลิงก์ตั้งรหัสผ่านใหม่ไปที่อีเมลแล้ว กรุณาตรวจสอบกล่องจดหมาย</div>}
        <button className="btn-primary login-btn" type="submit" disabled={busy || !email.trim() || !password}>{busy ? "กำลังเข้าสู่ระบบ…" : "เข้าสู่ระบบ"}</button>
        <button type="button" className="login-forgot" onClick={forgot} disabled={busy}>ลืมรหัสผ่าน?</button>
        <p className="muted small login-note">บัญชีใหม่สร้างโดยผู้ดูแลระบบเท่านั้น</p>
        <div className="app-version login">{VERSION_TEXT}</div>
      </form>
    </div>
  );
}

function ResetPasswordScreen({ onSetPassword }) {
  const [pw, setPw] = useState(""); const [confirm, setConfirm] = useState("");
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (pw.length < 6) { setErr("รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร"); return; }
    if (pw !== confirm) { setErr("รหัสผ่านทั้งสองช่องไม่ตรงกัน"); return; }
    setErr(""); setBusy(true); const r = await onSetPassword(pw); setBusy(false); if (r) setErr(r);
  };
  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={submit}>
        <div className="login-brand"><TsmLogo size={38} /><div><div className="login-title">ตั้งรหัสผ่านใหม่</div><div className="login-sub">{APP_SUB}</div></div></div>
        <div className="field"><span>รหัสผ่านใหม่</span><input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus /></div>
        <div className="field"><span>ยืนยันรหัสผ่านใหม่</span><input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></div>
        {err && <div className="banner-error">{err}</div>}
        <button className="btn-primary login-btn" type="submit" disabled={busy}>{busy ? "กำลังบันทึก…" : "ตั้งรหัสผ่านใหม่"}</button>
        <div className="app-version login">{VERSION_TEXT}</div>
      </form>
    </div>
  );
}

function ChangePasswordModal({ onClose, onChangePassword }) {
  const [pw, setPw] = useState(""); const [confirm, setConfirm] = useState("");
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (pw.length < 6) { setErr("รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร"); return; }
    if (pw !== confirm) { setErr("รหัสผ่านทั้งสองช่องไม่ตรงกัน"); return; }
    setErr(""); setBusy(true); const r = await onChangePassword(pw); setBusy(false); if (r) setErr(r); else onClose();
  };
  return (
    <Modal title="เปลี่ยนรหัสผ่านของฉัน" onClose={onClose}>
      <Field label="รหัสผ่านใหม่"><input type="password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
      <div style={{ height: 12 }} />
      <Field label="ยืนยันรหัสผ่านใหม่"><input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
      {err && <div className="banner-error" style={{ marginTop: 12 }}>{err}</div>}
      <div className="modal-foot">
        <button className="btn-ghost" onClick={onClose}>ยกเลิก</button>
        <button className="btn-primary" disabled={busy} onClick={submit}><Save size={15} /> {busy ? "กำลังบันทึก…" : "เปลี่ยนรหัสผ่าน"}</button>
      </div>
    </Modal>
  );
}

/* ---------------- main ---------------- */
const MASTER_TABLES = {
  teams: () => supabase.from("teams").select("*").order("sort_order").order("code"),
  statuses: () => supabase.from("employee_statuses").select("*").order("sort_order"),
  shifts: () => supabase.from("shift_types").select("*").order("sort_order").order("code"),
  leaves: () => supabase.from("leave_types").select("*").order("sort_order").order("code"),
  employees: () => fetchAll(() => supabase.from("employees").select("*").order("emp_code")),
  pages: () => fetchAll(() => supabase.from("pages").select("*").order("name").order("id")),
  roles: () => supabase.from("roles").select("*").order("sort_order").order("code"),
};

// Faint name + time across every admin screen, so a leaked screenshot can be traced. No blocking: admins copy data and switch apps all day.
function AdminWatermark({ who }) {
  const [stamp, setStamp] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setStamp(new Date()), 60000); return () => clearInterval(t); }, []);
  const text = `${who || ""} · ${stamp.toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" })}`;
  return <div className="staff-watermark admin-watermark" aria-hidden="true">{Array.from({ length: 48 }, (_, i) => <span key={i}>{text}</span>)}</div>;
}

export default function App() {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [profileChecked, setProfileChecked] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [recovery, setRecovery] = useState(false);
  const [tab, setTabRaw] = useState(() => (window.location.hash.startsWith("#deep") ? "deep" : "dashboard"));
  // leaving the deep report drops its shareable #deep link from the address bar
  const setTab = useCallback((t) => {
    if (t !== "deep" && window.location.hash.startsWith("#deep")) window.history.replaceState(null, "", window.location.pathname + window.location.search);
    setTabRaw(t);
  }, []);
  const [master, setMaster] = useState({ teams: [], statuses: [], shifts: [], leaves: [], employees: [], pages: [], roles: [] });
  const [profiles, setProfiles] = useState([]);
  const [loading, setLoading] = useState(true);
  const loadedOnce = useRef(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pwModal, setPwModal] = useState(false);
  const [schemaMissing, setSchemaMissing] = useState(false);
  const [pendingReq, setPendingReq] = useState(0);
  const loadPending = useCallback(async () => {
    const { count } = await supabase.from("staff_requests").select("id", { count: "exact" }).eq("status", "pending").limit(1);
    setPendingReq(count || 0);
  }, []);
  // keep the per-person lead cache filled in the background (new imports / roster edits mark their days for recompute)
  const warming = useRef(false);
  const warmCache = useCallback(async () => {
    if (warming.current) return; warming.current = true;
    try { for (let i = 0; i < 40; i++) { const { data, error } = await supabase.rpc("ppd_flush", { p_max: 15 }); if (error || !(data > 0)) break; } } finally { warming.current = false; }
  }, []);
  useEffect(() => {
    if (!profile?.active || profile.role === "STAFF") return undefined;
    loadPending(); const t = setInterval(loadPending, 60000);
    const w = setTimeout(warmCache, 3000); const tw = setInterval(warmCache, 120000);
    return () => { clearInterval(t); clearTimeout(w); clearInterval(tw); };
  }, [profile?.id, profile?.active, loadPending, warmCache]);

  const perms = profile?.permissions || noPerms();
  // ดูในมุมมองพนักงาน (ดูอย่างเดียว): ฐานข้อมูลตรวจสิทธิ์และขอบเขตทีมทุกคำขอ
  const [viewAs, setViewAsState] = useState(null);
  const canViewAs = (e) => { const t = profile?.permissions?.viewAsTeams || []; return !!perms.viewAsStaff && !!e && (!t.length || t.includes(e.team)); };
  const startViewAs = async (e) => {
    const { error } = await supabase.rpc("view_as_start", { p_emp: e.id });
    if (error) return fail("เปิดมุมมองพนักงานไม่ได้: " + errText(error));
    setViewAs(e.id); setViewAsState(e); if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
  };
  const stopViewAs = () => { setViewAs(null); setViewAsState(null); };
  const flash = useCallback((msg, ms = 4500) => { setNotice(msg); setTimeout(() => setNotice(""), ms); }, []);
  const fail = useCallback((msg, err) => { console.error(msg, err); setError(err ? `${msg}: ${errText(err)}` : msg); }, []);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setAuthLoading(false); });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === "PASSWORD_RECOVERY") setRecovery(true);
      setSession(s); setAuthLoading(false);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session?.user) { setProfile(null); setProfileChecked(null); return; }
    const uid = session.user.id;
    (async () => {
      const { data, error: err } = await supabase.from("profiles").select("*").eq("id", uid).single();
      if (err) { if (/relation .* does not exist|schema cache/i.test(err.message || "")) setSchemaMissing(true); setProfile(null); setProfileChecked(uid); return; }
      setProfile(data); setProfileChecked(uid);
    })();
  }, [session?.user?.id]);

  const reload = useCallback(async (...keys) => {
    const want = keys.length ? keys : Object.keys(MASTER_TABLES);
    const res = await Promise.all(want.map((k) => MASTER_TABLES[k]()));
    const next = {};
    res.forEach((r, i) => { if (r.error) fail(`โหลดข้อมูลไม่สำเร็จ (${want[i]})`, r.error); else next[want[i]] = r.data || []; });
    setMaster((m) => ({ ...m, ...next }));
  }, [fail]);

  const loadProfiles = useCallback(async () => {
    const { data } = await supabase.from("profiles").select("*").order("created_at");
    setProfiles(data || []);
  }, []);

  useEffect(() => {
    if (!profile?.active || profile.role === "STAFF") return;
    (async () => {
      if (!loadedOnce.current) setLoading(true);
      await reload();
      if (profile.permissions?.manageUsers) await loadProfiles();
      loadedOnce.current = true; setLoading(false);
    })();
  }, [profile?.id, profile?.active, reload, loadProfiles]);

  const login = async (email, password) => {
    const { error: err } = await supabase.auth.signInWithPassword({ email: staffLogin(email), password });
    return err ? (err.message === "Invalid login credentials" ? "อีเมล/รหัสพนักงาน หรือรหัสผ่านไม่ถูกต้อง" : err.message) : null;
  };
  const forgot = async (email) => { const { error: err } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin + window.location.pathname }); return err ? err.message : null; };
  const logout = async () => { loadedOnce.current = false; setLoading(true); await supabase.auth.signOut(); setProfile(null); };
  const setNewPw = async (pw) => { const { error: err } = await supabase.auth.updateUser({ password: pw }); if (err) return err.message; setRecovery(false); flash("ตั้งรหัสผ่านใหม่เรียบร้อยแล้ว"); return null; };
  const changePw = async (pw) => { const { error: err } = await supabase.auth.updateUser({ password: pw }); if (err) return err.message; flash("เปลี่ยนรหัสผ่านเรียบร้อยแล้ว"); return null; };
  const refreshOwnProfile = async () => {
    const { data } = await supabase.from("profiles").select("*").eq("id", profile.id).single();
    if (data) setProfile(data);
  };

  if (!isSupabaseConfigured) {
    return (
      <div className="ts-root"><div className="login-wrap"><div className="login-card">
        <h2>ยังไม่ได้ตั้งค่าการเชื่อมต่อฐานข้อมูล</h2>
        <p className="muted">เปิดไฟล์ <code>config.js</code> แล้วใส่ค่า SUPABASE_URL และ SUPABASE_ANON_KEY ของโปรเจกต์ Supabase ใหม่ (ดูขั้นตอนใน README)</p>
      </div></div></div>
    );
  }
  if (authLoading) return <div className="ts-root"><div className="loading-screen">กำลังโหลด…</div></div>;
  if (recovery) return <div className="ts-root"><ResetPasswordScreen onSetPassword={setNewPw} /></div>;
  if (!session) return <div className="ts-root"><LoginScreen onLogin={login} onForgotPassword={forgot} /></div>;
  if (profileChecked !== session.user.id) return <div className="ts-root"><div className="loading-screen">กำลังโหลด…</div></div>;
  if (!profile) {
    return (
      <div className="ts-root"><div className="login-wrap"><div className="login-card">
        <div className="banner-error"><AlertCircle size={14} style={{ verticalAlign: -2, marginRight: 4 }} />
          {schemaMissing ? "ฐานข้อมูลยังไม่ได้ติดตั้ง — ผู้ดูแลระบบต้องรันไฟล์ schema.sql ใน Supabase ก่อน" : "ไม่พบโปรไฟล์ของคุณ กรุณาติดต่อผู้ดูแลระบบ"}</div>
        <button className="btn-ghost login-btn" onClick={logout}><LogOut size={15} /> ออกจากระบบ</button>
      </div></div></div>
    );
  }
  if (!profile.active) {
    return (
      <div className="ts-root"><div className="login-wrap"><div className="login-card">
        <div className="banner-warn">บัญชี {profile.email} ถูกระงับการใช้งาน — ติดต่อผู้ดูแลระบบ</div>
        <button className="btn-ghost login-btn" onClick={logout}><LogOut size={15} /> ออกจากระบบ</button>
      </div></div></div>
    );
  }
  if (profile.role === "STAFF") return <div className="ts-root"><StaffApp supabase={supabase} onLogout={logout} /></div>;
  if (loading) return <div className="ts-root"><div className="loading-screen">กำลังโหลดข้อมูล…</div></div>;
  if (viewAs) return <div className="ts-root"><StaffApp key={viewAs.id} supabase={supabase} viewAs={viewAs} onLogout={stopViewAs} /></div>;

  const app = { supabase, perms, profile, profiles, reloadProfiles: loadProfiles, m: master, reload, flash, fail, setTab, canViewAs, viewAsStaff: startViewAs };
  const canEditAny = PERMISSION_FIELDS.some((p) => p.key !== "manageUsers" && perms[p.key]);
  // เมนูจัดกลุ่มตามงาน (ตาม UX/UI ที่ออกแบบ): ภาพรวม · งานประจำวัน · ยอดและค่าตอบแทน · สื่อสารกับทีม · จัดการ
  const NAV = [
    ["ภาพรวม", [
      { key: "dashboard", icon: LayoutDashboard, label: "ภาพรวมผลงาน" },
      { key: "deep", icon: Microscope, label: "วิเคราะห์เชิงลึก" },
      { key: "orders", icon: Truck, label: "สถานะออเดอร์" },
      { key: "qa", icon: ShieldCheck, label: "คะแนน QA" },
    ]],
    ["งานประจำวัน", [
      { key: "daily", icon: ClipboardList, label: "รายงานประจำวัน" }, { key: "arena", icon: Swords, label: "Telesale Arena" },
      { key: "imports", icon: Upload, label: "นำเข้าข้อมูล" },
      { key: "roster", icon: CalendarDays, label: "ตารางวันหยุด" },
      { key: "requests", icon: Inbox, label: "คำขอพนักงาน", badge: pendingReq },
    ]],
    ["ลีดและสินค้า", [
      ...(perms.manageLeads ? [{ key: "leadimport", icon: FileSpreadsheet, label: "นำเข้าลีด" }, { key: "leadalloc", icon: Split, label: "แบ่งลีด" }, { key: "leadtrack", icon: Activity, label: "ติดตามลีดวันนี้" }, { key: "leadlist", icon: ListChecks, label: "รายการลีด" }] : []),
      { key: "stock", icon: Package, label: "สต็อกสินค้า" }, { key: "promos", icon: Gift, label: "โปรโมชั่น" },
      ...(perms.manageLeads ? [{ key: "leadrules", icon: SlidersHorizontal, label: "ตั้งค่าการแบ่งลีด" }] : []),
      ...(perms.manageUsers ? [{ key: "leadfields", icon: Columns3, label: "จัดการคอลัมน์ลีด" }] : []),
    ]],
    ...(perms.manageCommission ? [["ยอดและค่าตอบแทน", [{ key: "targets", icon: TrendingUp, label: "เป้าหมาย" }, { key: "commission", icon: Coins, label: "ค่าคอม" }]]] : []),
    ["สื่อสารกับทีม", [
      { key: "news", icon: Megaphone, label: "ประกาศข่าวสาร" },
      { key: "kb", icon: BookOpen, label: "คลังความรู้" },
      ...(perms.chatSup || perms.manageUsers ? [{ key: "chat", icon: MessageCircle, label: "แชทพนักงาน" }] : []),
      ...(perms.assignMissions || perms.manageUsers ? [{ key: "missions", icon: Target, label: "ภารกิจ" }] : []),
    ]],
    ["จัดการ", [
      { key: "employees", icon: Users, label: "พนักงาน" },
      ...(perms.manageUsers ? [{ key: "level", icon: Award, label: "เลเวลอาชีพ" }] : []),
      { key: "master", icon: Settings2, label: "ตั้งค่า ลา / ทีม" },
      ...(perms.manageUsers ? [{ key: "admin", icon: UserCog, label: "ผู้ดูแลระบบ" }] : []),
    ]],
  ];

  return (
    <div className="ts-root">
      <aside className="sidebar no-print">
        <div className="brand">
          <TsmLogo size={38} />
          <div><div className="brand-title">{APP_TITLE}</div><div className="brand-sub">{APP_SUB}</div></div>
        </div>
        <SideNav groups={NAV} tab={tab} setTab={setTab} />
        <div className="sidebar-user">
          <div className="sidebar-user-row">
            <div className="sidebar-user-avatar">{(profile.display_name || profile.email || "?").slice(0, 1).toUpperCase()}</div>
            <div className="sidebar-user-info">
              <div className="sidebar-user-name">{profile.display_name || profile.email}</div>
              <div className="sidebar-user-role">{master.roles.find((r) => r.code === profile.role)?.name || (perms.manageUsers ? "ผู้ดูแลระบบ" : canEditAny ? "Supervisor" : "ดูอย่างเดียว")}{!canEditAny && !perms.manageUsers ? " · ดูอย่างเดียว" : ""}</div>
            </div>
          </div>
          <div className="sidebar-user-actions">
            <button className="sidebar-link-btn" onClick={() => setPwModal(true)}><KeyRound size={13} /> <span>เปลี่ยนรหัสผ่าน</span></button>
            <button className="sidebar-link-btn" onClick={() => window.confirm("ออกจากระบบ?") && logout()}><LogOut size={13} /> <span>ออกจากระบบ</span></button>
          </div>
          <div className="app-version">{VERSION_TEXT}</div>
        </div>
      </aside>
      <AdminWatermark who={profile.display_name && profile.display_name !== profile.email ? `${profile.display_name} · ${profile.email}` : profile.email} />
      <main className="content">
        <ErrorBoundary resetKey={tab}>
        {error && <div className="banner-error no-print" onClick={() => setError("")} style={{ cursor: "pointer" }}>{error} (คลิกเพื่อปิด)</div>}
        {notice && <div className="banner-ok no-print">{notice}</div>}
        <Suspense fallback={<div className="card muted">กำลังเปิดหน้า…</div>}>
        {tab === "dashboard" && <Dashboard app={app} />}
        {tab === "roster" && <Roster app={app} />}
        {tab === "requests" && <StaffRequests app={app} onChanged={loadPending} />}
        {tab === "deep" && <Deep app={app} />}
        {tab === "orders" && <OrderStatusPage app={app} />}
        {tab === "qa" && <QaScores app={app} />}
        {tab === "news" && <News app={app} view="news" />}
        {tab === "kb" && <News app={app} view="kb" />}
        {tab === "commission" && perms.manageCommission && <Commission app={app} />}
        {tab === "targets" && perms.manageCommission && <Targets app={app} />}
        {tab === "imports" && <Imports app={app} />}
        {tab === "leadimport" && perms.manageLeads && <LeadImport app={app} />}
        {tab === "leadalloc" && perms.manageLeads && <LeadAllocate app={app} />}
        {tab === "leadrules" && perms.manageLeads && <LeadRules app={app} />}
        {tab === "leadtrack" && perms.manageLeads && <LeadTrack app={app} />}
        {tab === "leadlist" && perms.manageLeads && <LeadList app={app} />}
        {tab === "leadfields" && perms.manageUsers && <LeadFields app={app} />}
        {tab === "chat" && (perms.chatSup || perms.manageUsers) && <ChatAdmin app={app} />}
        {tab === "stock" && <StockPage supabase={supabase} canImport={!!(perms.manageLeads || perms.manageSales || perms.manageUsers)} flash={flash} fail={fail} />}
        {tab === "promos" && <Promotions supabase={supabase} canEdit={!!(perms.manageLeads || perms.manageSales || perms.manageUsers)} />}
        {tab === "daily" && <DailyReport app={app} />}
        {tab === "arena" && <Arena supabase={supabase} admin={!!(perms.assignMissions || perms.manageUsers)} canSettings={!!perms.manageUsers} flash={flash} fail={fail} />}
        {tab === "missions" && (perms.assignMissions || perms.manageUsers) && <MissionAdmin app={app} />}
        {tab === "level" && perms.manageUsers && <LevelAdmin app={app} />}
        {tab === "employees" && <Employees app={app} />}
        {tab === "master" && <MasterData app={app} />}
        {tab === "admin" && perms.manageUsers && <AdminPanel app={app} profiles={profiles} onChanged={async () => { await loadProfiles(); await reload("roles"); await refreshOwnProfile(); }} />}
        </Suspense>
        </ErrorBoundary>
      </main>
      {pwModal && <ChangePasswordModal onClose={() => setPwModal(false)} onChangePassword={changePw} />}
    </div>
  );
}

// เมนูด้านซ้าย: กลุ่มเปิด/ปิดได้ · กลุ่มของหน้าที่เปิดอยู่เปิดเสมอ · จำกลุ่มที่เปิดไว้ในเครื่อง · กลุ่มที่ปิดอยู่แสดงตัวเลขแจ้งเตือนรวม
export function SideNav({ groups, tab, setTab }) {
  // แบบหีบเพลง: กลุ่มของหน้าที่เปิดอยู่ + กลุ่มที่กดดูล่าสุด เปิดได้ทีละกลุ่ม เมนูจึงพอดีจอเสมอ
  const [peek, setPeek] = useState(null);
  useEffect(() => { setPeek(null); }, [tab]);
  return (
    <nav className="side-nav" aria-label="เมนูหลัก">
      {groups.map(([g, items]) => {
        const here = items.some((n) => n.key === tab), isOpen = here || peek === g, badge = items.reduce((x, n) => x + (n.badge || 0), 0);
        return (
          <div key={g} role="group" aria-label={g} className="nav-sec">
            <button type="button" className={"nav-group nav-toggle" + (here ? " here" : "")} aria-expanded={isOpen} onClick={() => !here && setPeek(peek === g ? null : g)}>
              <span>{g}</span>{!isOpen && badge > 0 && <b className="nav-badge">{badge}</b>}<ChevronDown size={13} className="nav-chev" />
            </button>
            {isOpen && items.map((n) => <NavItem key={n.key} icon={n.icon} label={n.label} badge={n.badge} active={tab === n.key} onClick={() => setTab(n.key)} />)}
          </div>);
      })}
    </nav>
  );
}
