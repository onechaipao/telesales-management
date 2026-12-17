// ดูในมุมมองพนักงาน: แนบ header เฉพาะตอนดู · ฟังก์ชันเก็บบันทึกไม่ถูกส่ง
import assert from "node:assert";
const sent = [];
globalThis.fetch = async (input, init = {}) => { sent.push({ url: typeof input === "string" ? input : input.url, h: new Headers(init.headers).get("x-view-as") }); return new Response("[]", { status: 200, headers: { "content-type": "application/json" } }); };
const { supabase, setViewAs } = await import("../src/supabaseClient.js");
await supabase.rpc("my_qa", { p_month: "2026-12-01" });
setViewAs("e-123");
await supabase.rpc("my_qa", { p_month: "2026-12-01" });
await supabase.rpc("kb_log", { p_article: "x" });
await supabase.rpc("mark_news_read", { p_news: "x" });
setViewAs(null);
await supabase.rpc("my_leads", { p_view: "all" });
const rpc = sent.filter((x) => x.url.includes("/rpc/")).map((x) => `${x.url.split("/rpc/")[1].split("?")[0]}:${x.h}`);
assert.deepStrictEqual(rpc, ["my_qa:null", "my_qa:e-123", "my_leads:null"]);
console.log("ok   ดูในมุมมองพนักงาน: แนบ x-view-as เฉพาะตอนดู · kb_log / mark_news_read ไม่ถูกส่งระหว่างดู");
