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
export const supabase = createClient(
  url || "https://placeholder.supabase.co",
  anonKey || "placeholder-anon-key",
  { auth: { persistSession: true, autoRefreshToken: true } }
);

// A second, throw-away client used only by the admin's "add user" form: signing a
// new person up with it never touches the admin's own logged-in session.
export const createSignupClient = () => createClient(
  url || "https://placeholder.supabase.co",
  anonKey || "placeholder-anon-key",
  { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "sb-signup-tmp" } }
);
