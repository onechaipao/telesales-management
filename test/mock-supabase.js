// A tiny stand-in for the Supabase client that runs every query against the real
// Postgres test database through psql, as the logged-in "authenticated" user, so
// RLS, triggers and RPCs behave exactly as on Supabase.
import { execFileSync } from "child_process";

const PSQL = ["-h", "/tmp/pgt", "-p", "5499", "-U", "postgres", "-d", process.env.PGDB || "sc", "-At", "-v", "ON_ERROR_STOP=1", "-q"];
export const calls = [];
let uid = process.env.TEST_UID || "11111111-1111-1111-1111-111111111111";
export const setUid = (u) => { uid = u; };

function run(sql) {
  const full = `set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false) \\g /dev/null\n${sql}`;
  try {
    const out = execFileSync("psql", PSQL, { input: full, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["pipe", "pipe", "pipe"] });
    const body = out.trim();
    return { data: body ? JSON.parse(body) : null, error: null };
  } catch (e) {
    const msg = (e.stderr || e.message || "").toString().replace(/^psql:.*?ERROR:\s*/m, "").split("\n")[0];
    return { data: null, error: { message: msg } };
  }
}
const lit = (v) => {
  if (v === null || v === undefined) return "null";
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (typeof v === "object") return `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`;
  return `'${String(v).replace(/'/g, "''")}'`;
};
const ident = (c) => `"${c.replace(/"/g, "")}"`;

class Query {
  constructor(table) { this.t = table; this.op = "select"; this.f = []; this.o = []; this.lim = null; this.rng = null; this.one = false; this.cnt = false; }
  select(_cols, opts) { if (this.op === "select") this.cnt = opts?.count === "exact"; this.ret = true; return this; }
  eq(c, v) { this.f.push(`${ident(c)} = ${lit(v)}`); return this; }
  neq(c, v) { this.f.push(`${ident(c)} <> ${lit(v)}`); return this; }
  gte(c, v) { this.f.push(`${ident(c)} >= ${lit(v)}`); return this; }
  lte(c, v) { this.f.push(`${ident(c)} <= ${lit(v)}`); return this; }
  lt(c, v) { this.f.push(`${ident(c)} < ${lit(v)}`); return this; }
  in(c, arr) { this.f.push(arr.length ? `${ident(c)} in (${arr.map(lit).join(",")})` : "false"); return this; }
  is(c, v) { this.f.push(`${ident(c)} is ${v === null ? "null" : v}`); return this; }
  not(c, op, v) { this.f.push(`not (${ident(c)} ${op} ${v === null ? "null" : lit(v)})`); return this; }
  order(c, opts) { this.o.push(`${ident(c)} ${opts?.ascending === false ? "desc" : "asc"}`); return this; }
  limit(n) { this.lim = n; return this; }
  range(a, b) { this.rng = [a, b]; return this; }
  single() { this.one = true; return this; }
  insert(rows) { this.op = "insert"; this.rows = Array.isArray(rows) ? rows : [rows]; return this; }
  upsert(rows, opts) { this.op = "upsert"; this.rows = Array.isArray(rows) ? rows : [rows]; this.oc = opts?.onConflict; this.ign = opts?.ignoreDuplicates; return this; }
  update(obj) { this.op = "update"; this.obj = obj; return this; }
  delete() { this.op = "delete"; return this; }
  returning(sql) {
    if (!this.ret) return run(`with x as (${sql} returning 1) select count(*) from x;`);
    const r = run(`with x as (${sql} returning *) select coalesce(json_agg(x), '[]') from x;`);
    if (r.error || !this.one) return r;
    return r.data.length === 1 ? { data: r.data[0], error: null } : { data: null, error: { message: "JSON object requested, multiple (or no) rows returned" } };
  }
  where() { return this.f.length ? ` where ${this.f.join(" and ")}` : ""; }
  exec() {
    const T = `public.${ident(this.t)}`;
    calls.push({ table: this.t, op: this.op, rows: this.rows, obj: this.obj, filters: this.f });
    if (this.op === "select") {
      let sql = `select * from ${T}${this.where()}${this.o.length ? ` order by ${this.o.join(", ")}` : ""}`;
      // like Supabase: never more than 1,000 rows per request (max-rows), even with a bigger .limit()
      if (this.rng) sql += ` offset ${this.rng[0]} limit ${Math.min(1000, this.rng[1] - this.rng[0] + 1)}`; else sql += ` limit ${Math.min(1000, this.lim || 1000)}`;
      const r = run(`select coalesce(json_agg(t), '[]') from (${sql}) t;`);
      if (r.error) return r;
      let count;
      if (this.cnt) count = run(`select count(*) from ${T}${this.where()};`).data;
      if (this.one) return r.data.length === 1 ? { data: r.data[0], error: null } : { data: null, error: { message: "JSON object requested, multiple (or no) rows returned" } };
      return { data: r.data, error: null, count };
    }
    if (this.op === "insert" || this.op === "upsert") {
      if (!this.rows.length) return { data: [], error: null };
      const cols = [...new Set(this.rows.flatMap((r) => Object.keys(r)))];
      const json = JSON.stringify(this.rows).replace(/'/g, "''");
      let sql = `insert into ${T} (${cols.map(ident).join(",")}) select ${cols.map(ident).join(",")} from jsonb_populate_recordset(null::${T}, '${json}'::jsonb)`;
      if (this.op === "upsert") {
        const oc = (this.oc || "id").split(",").map((s) => s.trim());
        const upd = cols.filter((c) => !oc.includes(c));
        sql += ` on conflict (${oc.map(ident).join(",")}) do ${this.ign || !upd.length ? "nothing" : `update set ${upd.map((c) => `${ident(c)} = excluded.${ident(c)}`).join(", ")}`}`;
      }
      return this.returning(sql);
    }
    if (this.op === "update") {
      const json = JSON.stringify(this.obj).replace(/'/g, "''");
      const sets = Object.keys(this.obj).map((c) => `${ident(c)} = (jsonb_populate_record(null::${T}, '${json}'::jsonb)).${ident(c)}`).join(", ");
      return this.returning(`update ${T} set ${sets}${this.where()}`);
    }
    if (this.op === "delete") return run(`with x as (delete from ${T}${this.where()} returning 1) select count(*) from x;`);
  }
  then(res, rej) { try { res(this.exec()); } catch (e) { rej(e); } }
}

const fnInfo = {};
function fn(name) {
  if (!fnInfo[name]) {
    const r = run(`select json_build_object('set', p.proretset, 'void', p.prorettype = 'void'::regtype, 'args', (select json_agg(json_build_object('n', n, 't', format_type(t, null)) order by i)
      from unnest(p.proargnames, p.proargtypes::oid[]) with ordinality a(n, t, i))) from pg_proc p where p.proname = '${name}' and p.pronamespace = 'public'::regnamespace;`);
    fnInfo[name] = r.data;
  }
  return fnInfo[name];
}
const typed = (v, t) => {
  if (v === null || v === undefined) return `null::${t}`;
  if (t.endsWith("[]")) return `'{${v.map((x) => `"${String(x).replace(/"/g, '\\"')}"`).join(",")}}'::${t}`;
  if (t === "jsonb" || t === "json") return `'${JSON.stringify(v).replace(/'/g, "''")}'::${t}`;
  return `${lit(v)}::${t}`;
};

class RpcQuery {
  constructor(name, args) { this.name = name; this.args = args; this.rng = null; this.o = []; }
  range(a, b) { this.rng = [a, b]; return this; }
  order(c, opts) { this.o.push(`${ident(c)} ${opts?.ascending === false ? "desc" : "asc"}`); return this; }
  then(res, rej) { try { res(this.exec()); } catch (e) { rej(e); } }
  exec() { return rpcExec(this.name, this.args, this.rng, this.o); }
}
function rpcExec(name, args = {}, rng, ord = []) {
  {
    calls.push({ rpc: name, args });
    const info = fn(name);
    if (!info) return { data: null, error: { message: `function ${name} not found` } };
    const argSql = (info.args || []).filter((a) => a.n in args).map((a) => `${a.n} => ${typed(args[a.n], a.t)}`).join(", ");
    if (info.set) {
      const lim = rng ? ` offset ${rng[0]} limit ${Math.min(1000, rng[1] - rng[0] + 1)}` : " limit 1000";
      return run(`select coalesce(json_agg(t), '[]') from (select * from public.${name}(${argSql})${ord.length ? " order by " + ord.join(", ") : ""} ${lim}) t;`);
    }
    if (info.void) { const r = run(`select public.${name}(${argSql}) \\g /dev/null\nselect 'null';`); return { data: null, error: r.error }; }
    return run(`select to_json(public.${name}(${argSql}));`);
  }
}
// storage: bytes kept in memory, but every access goes through storage.objects in Postgres so the RLS policies decide
const blobs = new Map();
export const storedFiles = blobs;
const storageApi = (bucket) => ({
  upload: async (path, file, opts = {}) => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const r = run(`${opts.upsert ? `delete from storage.objects where bucket_id = ${lit(bucket)} and name = ${lit(path)};` : ""} insert into storage.objects (bucket_id, name, owner) values (${lit(bucket)}, ${lit(path)}, '${uid}') \\g /dev/null\nselect 'null';`);
    if (r.error) return { data: null, error: r.error };
    blobs.set(`${bucket}/${path}`, bytes); return { data: { path }, error: null };
  },
  download: async (path) => {
    const r = run(`select to_json(count(*)) from storage.objects where bucket_id = ${lit(bucket)} and name = ${lit(path)};`);
    if (r.error || !r.data || !blobs.has(`${bucket}/${path}`)) return { data: null, error: { message: "Object not found" } };
    const b = blobs.get(`${bucket}/${path}`);
    return { data: { arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), size: b.byteLength }, error: null };
  },
  remove: async (paths) => {
    const r = run(`delete from storage.objects where bucket_id = ${lit(bucket)} and name = any(array[${paths.map(lit).join(",")}]::text[]) \\g /dev/null\nselect 'null';`);
    paths.forEach((x) => blobs.delete(`${bucket}/${x}`)); return { data: null, error: r.error };
  },
});
export const supabase = {
  storage: { from: storageApi },
  from: (t) => new Query(t),
  rpc: (name, args = {}) => new RpcQuery(name, args),
  auth: {
    getSession: async () => ({ data: { session: { user: { id: uid, email: "sup@x.com" } } } }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    signInWithPassword: async () => ({ error: null }), signOut: async () => ({}), resetPasswordForEmail: async () => ({}), updateUser: async () => ({}),
  },
};
export const isSupabaseConfigured = true;
export const sql = run;

// "sign up" = what Supabase Auth does: a row in auth.users (the handle_new_user trigger does the rest)
export const createSignupClient = () => ({
  auth: {
    signUp: async ({ email }) => {
      const id = (await import("crypto")).randomUUID();
      try {
        execFileSync("psql", PSQL, { input: `insert into auth.users (id, email) values ('${id}', '${email.replace(/'/g, "''")}');`, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
        return { data: { user: { id, identities: [{}] }, session: null }, error: null };
      } catch (e) { return { data: null, error: { message: "User already registered" } }; }
    },
  },
});
