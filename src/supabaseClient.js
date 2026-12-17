import { createClient } from "@supabase/supabase-js";

const cfg = typeof window !== "undefined" ? window.__APP_CONFIG__ : null;
const url = cfg?.SUPABASE_URL;
const anonKey = cfg?.SUPABASE_ANON_KEY;

// true once /config.js has been edited with real values (the placeholders
// below are what ship in the file until someone fills it in)
export const isSupabaseConfigured = Boolean(
  url && anonKey &&
  !url.includes("YOUR-PROJECT-REF") &&
  !anonKey.includes("YOUR-ANON-PUBLIC-KEY")
);

// createClient() throws if given an empty string, so fall back to a
// harmless placeholder URL when unconfigured — App.jsx shows a full-page
// "please configure config.js" screen before any of this is ever used.
// ดูในมุมมองพนักงาน: ทุกคำขอไปฐานข้อมูลแนบ header x-view-as (ฐานข้อมูลตรวจสิทธิ์และบังคับดูอย่างเดียวเอง)
// ฟังก์ชันที่แค่เก็บบันทึกการอ่าน/การใช้งานของพนักงาน ไม่ส่งไปเลยระหว่างดู เพื่อไม่ให้ขึ้นข้อความผิดพลาด
let viewAsId = null;
export const setViewAs = (id) => { viewAsId = id || null; };
const SKIP_WHEN_VIEWING = /\/rest\/v1\/rpc\/(kb_log|mark_news_read|log_screen_event|ppd_flush|password_changed)(\?|$)/;
const viewAsFetch = (input, init = {}) => {
  if (!viewAsId) return fetch(input, init);
  const u = typeof input === "string" ? input : input.url;
  if (SKIP_WHEN_VIEWING.test(u)) return Promise.resolve(new Response("null", { status: 200, headers: { "content-type": "application/json" } }));
  const headers = new Headers(init.headers || (typeof input === "string" ? undefined : input.headers));
  if (u.includes("/rest/v1/")) headers.set("x-view-as", viewAsId);
  return fetch(input, { ...init, headers });
};

export const supabase = createClient(
  url || "https://placeholder.supabase.co",
  anonKey || "placeholder-anon-key",
  { auth: { persistSession: true, autoRefreshToken: true }, global: { fetch: viewAsFetch } }
);

// A second, throw-away client used only by the admin's "add user" form: signing a
// new person up with it never touches the admin's own logged-in session.
export const createSignupClient = () => createClient(
  url || "https://placeholder.supabase.co",
  anonKey || "placeholder-anon-key",
  { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "sb-signup-tmp" } }
);
