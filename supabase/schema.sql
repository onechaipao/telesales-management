-- ============================================================================
-- ระบบจัดกะ จัดเพจ และบันทึกยอดขาย ทีมแอดมิน (Sale Chat) — Supabase schema
--
-- วิธีใช้: Supabase -> SQL Editor -> New query -> วางทั้งไฟล์ -> Run
-- รันซ้ำได้อย่างปลอดภัย (ใช้ if not exists / or replace ทุกจุด)
--
-- แยกจากระบบประวัติการฝึกอบรมโดยสิ้นเชิง: ใช้โปรเจกต์ Supabase ใหม่ของตัวเอง
--
-- โมเดลความปลอดภัย (เหมือนระบบเดิม):
-- - ทุกตารางเปิด Row Level Security + grant แบบระบุชัด
-- - ผู้ใช้ที่ล็อกอินและยังไม่ถูกระงับ อ่านข้อมูลธุรกิจได้ทั้งหมด (ผู้บริหาร = ดูอย่างเดียว)
-- - การเพิ่ม/แก้ไข/ลบ ต้องมีสิทธิ์ตรงหมวด (has_perm) บังคับที่ฐานข้อมูลจริง
-- - คนแรกที่ล็อกอินเป็นแอดมินอัตโนมัติ คนถัดไปเริ่มเป็น "ดูอย่างเดียว"
-- - ทุกการเปลี่ยนแปลงถูกบันทึกใน audit_log (การนำเข้ายอดขายบันทึกเป็น 1 รายการต่อไฟล์)
-- ============================================================================

create extension if not exists pgcrypto;

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
end $$;

grant usage on schema public to authenticated;

-- ---------------------------------------------------------------------------
-- profiles + permissions
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text not null default '',
  permissions jsonb not null default '{"manageEmployees": false, "manageRoster": false, "managePages": false, "manageSales": false, "manageUsers": false}'::jsonb,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;

-- an active internal user (Supervisor / manager / admin). Staff accounts (role STAFF) are NOT:
-- they never read the shared tables, only their own data through the my_* functions.
-- plpgsql so the body is not checked before the role column exists on a first install.
create or replace function public.is_active_user()
returns boolean language plpgsql stable security definer set search_path = public as $$
begin
  return coalesce((select active and coalesce(role, '') <> 'STAFF' from public.profiles where id = auth.uid()), false);
end; $$;

create or replace function public.has_perm(perm text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select (permissions ->> perm)::boolean from public.profiles where id = auth.uid() and active = true), false);
$$;

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select using ((select public.is_active_user()) or id = (select auth.uid()));
drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());
revoke all on public.profiles from authenticated;
grant select on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;

-- helper: one RLS pattern for every business table (read = active user, write = permission)
create or replace function public.apply_std_policies(tbl text, perm text)
returns void language plpgsql as $$
begin
  execute format('alter table public.%I enable row level security', tbl);
  execute format('grant select, insert, update, delete on public.%I to authenticated', tbl);
  execute format('drop policy if exists %I on public.%I', tbl || '_select', tbl);
  execute format('create policy %I on public.%I for select using ((select public.is_active_user()))', tbl || '_select', tbl);
  execute format('drop policy if exists %I on public.%I', tbl || '_write', tbl);
  execute format('create policy %I on public.%I for all using ((select public.has_perm(%L))) with check ((select public.has_perm(%L)))', tbl || '_write', tbl, perm, perm);
end; $$;

-- ---------------------------------------------------------------------------
-- roles: add as many Supervisors / managers / admins as needed, and define new
-- roles (name + permissions) from the app. A user's permissions always come from
-- their role; changing a role updates everyone in it.
-- ---------------------------------------------------------------------------
create table if not exists public.roles (
  code text primary key,
  name text not null,
  description text,
  permissions jsonb not null default '{}'::jsonb,
  sort_order int not null default 100,
  created_at timestamptz not null default now()
);
select public.apply_std_policies('roles', 'manageUsers');
insert into public.roles (code, name, description, permissions, sort_order) values
  ('ADMIN', 'ผู้ดูแลระบบ', 'ทำได้ทุกอย่าง รวมถึงเพิ่มผู้ใช้และกำหนดสิทธิ์',
   '{"manageEmployees": true, "manageRoster": true, "managePages": true, "manageSales": true, "manageUsers": true}', 1),
  ('SUP', 'Supervisor', 'จัดกะ จัดเพจ นำเข้ายอดขาย และจัดการพนักงาน',
   '{"manageEmployees": true, "manageRoster": true, "managePages": true, "manageSales": true, "manageUsers": false}', 2),
  ('MGR', 'ผู้บริหาร / ผู้จัดการ', 'ดูรายงานและข้อมูลทั้งหมด แก้ไขไม่ได้',
   '{"manageEmployees": false, "manageRoster": false, "managePages": false, "manageSales": false, "manageUsers": false}', 3)
on conflict (code) do nothing;

alter table public.profiles add column if not exists role text;
do $$ begin
  alter table public.profiles add constraint profiles_role_fkey foreign key (role)
    references public.roles(code) on update cascade on delete restrict;
exception when duplicate_object then null; end $$;
update public.profiles set role = case
    when (permissions ->> 'manageUsers')::boolean then 'ADMIN'
    when (permissions ->> 'manageRoster')::boolean or (permissions ->> 'managePages')::boolean or (permissions ->> 'manageSales')::boolean then 'SUP'
    else 'MGR' end
  where role is null;

-- people the admin added from the app; applied when that email first signs up
create table if not exists public.user_invites (
  email text primary key check (email = lower(email)),
  display_name text,
  role text not null references public.roles(code) on update cascade on delete cascade,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
alter table public.user_invites enable row level security;
revoke all on public.user_invites from authenticated;
grant select, insert, update, delete on public.user_invites to authenticated;
drop policy if exists user_invites_admin on public.user_invites;
create policy user_invites_admin on public.user_invites for all
  using ((select public.has_perm('manageUsers'))) with check ((select public.has_perm('manageUsers')));

-- permissions are a copy of the role's, kept in sync automatically
create or replace function public.profiles_sync_perms()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.role is not null then
    select permissions into new.permissions from public.roles where code = new.role;
  end if;
  return new;
end; $$;
drop trigger if exists profiles_sync_perms on public.profiles;
create trigger profiles_sync_perms before insert or update of role on public.profiles
  for each row execute function public.profiles_sync_perms();

create or replace function public.roles_sync_perms()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.profiles set permissions = new.permissions where role = new.code and permissions is distinct from new.permissions;
  return null;
end; $$;
drop trigger if exists roles_sync_perms on public.roles;
create trigger roles_sync_perms after update of permissions on public.roles
  for each row execute function public.roles_sync_perms();

-- there must always be at least one active user who can manage users
create or replace function public.ensure_admin_exists()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.profiles) and not exists (
    select 1 from public.profiles where active and coalesce((permissions ->> 'manageUsers')::boolean, false)) then
    raise exception 'cannot remove the last remaining admin';
  end if;
  return null;
end; $$;
drop trigger if exists ensure_admin_profiles on public.profiles;
create trigger ensure_admin_profiles after update on public.profiles
  for each statement execute function public.ensure_admin_exists();
drop trigger if exists ensure_admin_roles on public.roles;
create trigger ensure_admin_roles after update or delete on public.roles
  for each statement execute function public.ensure_admin_exists();

-- new account: first ever user = ADMIN; after that only emails the admin added
-- from the app ("เพิ่มผู้ใช้") can get an account — any other sign-up is refused.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare is_first boolean; inv public.user_invites%rowtype;
begin
  select not exists(select 1 from public.profiles) into is_first;
  select * into inv from public.user_invites where email = lower(new.email);
  if not is_first and inv.email is null then
    raise exception 'สมัครเองไม่ได้ — ให้ผู้ดูแลระบบเพิ่มผู้ใช้จากในระบบ';
  end if;
  insert into public.profiles (id, email, display_name, role, active)
  values (new.id, new.email,
    coalesce(nullif(inv.display_name, ''), new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1)),
    case when is_first then 'ADMIN' else inv.role end, true);
  delete from public.user_invites where email = lower(new.email);
  return new;
end; $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- the only way a user's role / active flag changes: an admin calling this
create or replace function public.admin_set_user(target_id uuid, new_role text, new_active boolean, new_name text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm('manageUsers') then raise exception 'permission denied: not an admin'; end if;
  if target_id = auth.uid() and new_active = false then raise exception 'cannot deactivate your own account'; end if;
  update public.profiles set role = new_role, active = new_active, display_name = coalesce(nullif(new_name, ''), display_name)
  where id = target_id;
end; $$;
drop function if exists public.admin_set_profile(uuid, jsonb, boolean);

-- name normaliser used to match page / shop names that differ only by spaces or case
create or replace function public.norm_name(t text)
returns text language sql immutable as $$
  select nullif(lower(btrim(regexp_replace(coalesce(t, ''), '\s+', ' ', 'g'))), '');
$$;

-- ---------------------------------------------------------------------------
-- master data (all editable from the app: เพิ่ม / แก้ไข / ลบ)
-- ---------------------------------------------------------------------------
create table if not exists public.teams (
  code text primary key,
  name text not null,
  color text not null default '#2F6F5E',
  sort_order int not null default 100,
  created_at timestamptz not null default now()
);
select public.apply_std_policies('teams', 'manageEmployees');
insert into public.teams (code, name, color, sort_order) values
  ('A', 'ทีม A', '#3E7CB1', 1), ('B', 'ทีม B', '#C98A3A', 2), ('C', 'ทีม C', '#2F6F5E', 3), ('P', 'ทีม P', '#8B5E83', 4)
on conflict (code) do nothing;

create table if not exists public.employee_statuses (
  name text primary key,
  color text not null default '#667085',
  is_active boolean not null default true,
  sort_order int not null default 100,
  created_at timestamptz not null default now()
);
select public.apply_std_policies('employee_statuses', 'manageEmployees');
insert into public.employee_statuses (name, color, is_active, sort_order) values
  ('ทำงานอยู่', '#2F6F5E', true, 1), ('ทดลองงาน', '#C98A3A', true, 2),
  ('ลาพัก', '#3E7CB1', true, 3), ('ลาออก', '#667085', false, 4), ('เลิกจ้าง', '#C1443B', false, 5)
on conflict (name) do nothing;

create table if not exists public.shift_types (
  code text primary key,
  name text not null,
  start_time time,
  end_time time,                 -- 24:00 is stored as 00:00 (ends at midnight)
  color text not null default '#2F6F5E',
  active boolean not null default true,
  sort_order int not null default 100,
  created_at timestamptz not null default now()
);
select public.apply_std_policies('shift_types', 'manageRoster');
insert into public.shift_types (code, name, start_time, end_time, color, sort_order) values
  -- TSM: ทีม Telesale ทำงานกะเดียว ช่องที่ไม่ใช่วันหยุด/ลา = วันทำงาน (D)
  ('D', 'วันทำงาน', null, null, '#E6F0EB', 1)
on conflict (code) do nothing;

-- work location (Onsite = เข้าออฟฟิศ / WFH = ทำงานที่บ้าน). Each shift has a default;
-- the roster cell can override it per person per day.
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'shift_types' and column_name = 'default_work_mode') then
    alter table public.shift_types add column default_work_mode text not null default 'OFFICE'
      constraint shift_types_work_mode_chk check (default_work_mode in ('OFFICE', 'WFH'));
  end if;
end $$;

create table if not exists public.leave_types (
  code text primary key,
  name text not null,
  color text not null default '#667085',
  is_day_off boolean not null default false,   -- วันหยุดประจำ (ไม่ใช่การลา)
  paid boolean not null default true,
  active boolean not null default true,
  sort_order int not null default 100,
  created_at timestamptz not null default now()
);
select public.apply_std_policies('leave_types', 'manageRoster');
insert into public.leave_types (code, name, color, is_day_off, paid, sort_order) values
  ('OFF', 'วันหยุดประจำสัปดาห์', '#98A2B3', true, true, 1),
  ('PH', 'วันหยุดนักขัตฤกษ์', '#5FA8A0', true, true, 2),
  ('SL', 'ลาป่วย', '#C1443B', false, true, 3),
  ('BL', 'ลากิจ', '#B2730D', false, true, 4),
  ('VAC', 'ลาพักร้อน', '#8B5E83', false, true, 5),
  ('ML', 'ลาคลอด', '#D98880', false, true, 6),
  ('OL', 'ลาอุปสมบท (ลาบวช)', '#E0A43A', false, true, 7),
  ('MIL', 'ลารับราชการทหาร', '#1B2A4C', false, true, 8),
  ('TL', 'ลาฝึกอบรม', '#3E5C9A', false, true, 9),
  ('UL', 'ลาไม่รับค่าจ้าง', '#475467', false, false, 10),
  ('ABS', 'ขาดงาน', '#7A271A', false, false, 11),
  ('TRIP', 'เที่ยวบริษัท / Outing', '#0E9384', true, true, 12)
on conflict (code) do nothing;
-- TSM: rule_exempt = ไม่อยู่ภายใต้กติกาวันหยุด
alter table public.leave_types add column if not exists rule_exempt boolean not null default false;
update public.leave_types set rule_exempt = true where code in ('SL', 'ML', 'MIL', 'ABS', 'PH', 'TRIP');
-- พนักงานยื่นขอได้เฉพาะประเภทลา (วันหยุด / นักขัตฤกษ์ / เที่ยวบริษัท / ขาดงาน หัวหน้าเป็นคนลงตาราง)
alter table public.leave_types add column if not exists requestable boolean not null default true;
update public.leave_types set requestable = false where code in ('OFF', 'PH', 'TRIP', 'ABS');

-- ---------------------------------------------------------------------------
-- employees (admins). emp_code = the code used in the BC export, e.g. SCM_0001
-- ---------------------------------------------------------------------------
create table if not exists public.employees (
  id uuid primary key default gen_random_uuid(),
  emp_code text not null unique,
  first_name text not null default '',
  last_name text not null default '',
  nickname text not null default '',
  team text references public.teams(code) on update cascade on delete set null,
  status text not null default 'ทำงานอยู่' references public.employee_statuses(name) on update cascade on delete restrict,
  default_shift text references public.shift_types(code) on update cascade on delete set null,
  start_date date,
  end_date date,
  phone text,
  note text,
  created_at timestamptz not null default now()
);
select public.apply_std_policies('employees', 'manageEmployees');
create index if not exists idx_employees_team on public.employees(team);

-- ---------------------------------------------------------------------------
-- roster: one row per employee per day = a shift OR a leave/day-off
-- ---------------------------------------------------------------------------
create table if not exists public.roster (
  id uuid primary key default gen_random_uuid(),
  work_date date not null,
  employee_id uuid not null references public.employees(id) on delete cascade,
  shift_code text references public.shift_types(code) on update cascade on delete restrict,
  leave_code text references public.leave_types(code) on update cascade on delete restrict,
  note text,
  updated_at timestamptz not null default now(),
  unique (work_date, employee_id),
  constraint roster_one_kind check ((shift_code is null) <> (leave_code is null))
);
select public.apply_std_policies('roster', 'manageRoster');
create index if not exists idx_roster_date on public.roster(work_date);
alter table public.roster add column if not exists work_mode text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'roster_work_mode_chk') then
    alter table public.roster add constraint roster_work_mode_chk check (work_mode in ('OFFICE', 'WFH'));
  end if;
end $$;

-- shift day without an explicit location -> the shift's default; leave day -> no location
create or replace function public.roster_fill_work_mode() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.shift_code is null then
    new.work_mode := null;
  elsif new.work_mode is null then
    select default_work_mode into new.work_mode from public.shift_types where code = new.shift_code;
  end if;
  return new;
end $$;
drop trigger if exists trg_roster_work_mode on public.roster;
create trigger trg_roster_work_mode before insert or update on public.roster
  for each row execute function public.roster_fill_work_mode();
update public.roster r set work_mode = st.default_work_mode
  from public.shift_types st where st.code = r.shift_code and r.work_mode is null;

-- ---------------------------------------------------------------------------
-- pages + aliases (the same page is spelled differently in BC / Facebook / JST)
-- ---------------------------------------------------------------------------
create table if not exists public.pages (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  jst_name text,
  team text references public.teams(code) on update cascade on delete set null,
  active boolean not null default true,
  note text,
  created_at timestamptz not null default now()
);
select public.apply_std_policies('pages', 'managePages');

-- a page can belong to several teams; pages.team stays as the first (primary) team so older reports keep working
alter table public.pages add column if not exists teams text[] not null default '{}';
update public.pages set teams = array[team] where team is not null and cardinality(teams) = 0;
create or replace function public.pages_sync_teams() returns trigger language plpgsql as $$
declare bad text;
begin
  if tg_op = 'INSERT' then
    if cardinality(new.teams) = 0 and new.team is not null then new.teams := array[new.team]; end if;
  elsif new.teams is distinct from old.teams then
    null;
  elsif new.team is distinct from old.team then
    new.teams := case when old.team is null then array_prepend(new.team, old.teams)
                      when new.team is null then array_remove(old.teams, old.team)
                      else array_replace(old.teams, old.team, new.team) end;
  end if;
  new.teams := coalesce((select array_agg(z.t order by z.o) from (select u.t, min(u.o) o from unnest(new.teams) with ordinality u(t, o) where u.t is not null and u.t <> '' group by u.t) z), '{}');
  select t into bad from unnest(new.teams) t where not exists (select 1 from public.teams x where x.code = t) limit 1;
  if bad is not null then raise exception 'ไม่พบทีม %', bad; end if;
  new.team := new.teams[1];
  return new;
end $$;
drop trigger if exists pages_sync_teams on public.pages;
create trigger pages_sync_teams before insert or update on public.pages for each row execute function public.pages_sync_teams();
-- add / remove one team on many pages at once (keeps the other teams each page already has)
create or replace function public.pages_set_team(p_ids uuid[], p_team text, p_add boolean)
returns int language plpgsql security invoker set search_path = public as $$
declare n int;
begin
  if not public.has_perm('managePages') then raise exception 'permission denied'; end if;
  if p_add then
    update public.pages set teams = array_append(teams, p_team) where id = any(p_ids) and not (p_team = any(teams));
  else
    update public.pages set teams = array_remove(teams, p_team) where id = any(p_ids) and p_team = any(teams);
  end if;
  get diagnostics n = row_count; return n;
end; $$;
-- keep pages.teams in step when a team code is renamed or a team is deleted
create or replace function public.teams_sync_pages() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    update public.pages set teams = array_remove(teams, old.code) where old.code = any(teams);
    return old;
  end if;
  if new.code is distinct from old.code then
    update public.pages set teams = array_replace(teams, old.code, new.code) where old.code = any(teams);
  end if;
  return new;
end $$;
drop trigger if exists teams_sync_pages_del on public.teams;
create trigger teams_sync_pages_del before delete on public.teams for each row execute function public.teams_sync_pages();
drop trigger if exists teams_sync_pages_upd on public.teams;
create trigger teams_sync_pages_upd after update of code on public.teams for each row execute function public.teams_sync_pages();

create table if not exists public.page_aliases (
  alias_norm text primary key,
  alias text not null,
  page_id uuid not null references public.pages(id) on delete cascade,
  source text not null default 'manual',     -- name | jst | bc | facebook | manual
  created_at timestamptz not null default now()
);
select public.apply_std_policies('page_aliases', 'managePages');
create index if not exists idx_page_aliases_page on public.page_aliases(page_id);

-- alias_norm is always computed here, so the app only sends the alias text
create or replace function public.page_alias_norm()
returns trigger language plpgsql as $$
begin
  new.alias := btrim(regexp_replace(new.alias, '\s+', ' ', 'g'));
  new.alias_norm := public.norm_name(new.alias);
  if new.alias_norm is null then raise exception 'alias is empty'; end if;
  return new;
end; $$;
drop trigger if exists page_alias_norm on public.page_aliases;
create trigger page_alias_norm before insert or update of alias on public.page_aliases
  for each row execute function public.page_alias_norm();

-- every page automatically answers to its own name and its JST shop name
create or replace function public.pages_auto_alias()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if public.norm_name(new.name) is not null then
    insert into public.page_aliases (alias_norm, alias, page_id, source)
    values (public.norm_name(new.name), new.name, new.id, 'name')
    on conflict (alias_norm) do nothing;
  end if;
  if public.norm_name(new.jst_name) is not null then
    insert into public.page_aliases (alias_norm, alias, page_id, source)
    values (public.norm_name(new.jst_name), new.jst_name, new.id, 'jst')
    on conflict (alias_norm) do nothing;
  end if;
  return new;
end; $$;
drop trigger if exists pages_auto_alias on public.pages;
create trigger pages_auto_alias after insert or update of name, jst_name on public.pages
  for each row execute function public.pages_auto_alias();

-- ---------------------------------------------------------------------------
-- daily page assignment (Supervisor): date x page x admin (x shift). A page may
-- have several admins on the same day.
-- ---------------------------------------------------------------------------
create table if not exists public.page_assignments (
  id uuid primary key default gen_random_uuid(),
  work_date date not null,
  page_id uuid not null references public.pages(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  shift_code text references public.shift_types(code) on update cascade on delete set null,
  note text,
  created_at timestamptz not null default now(),
  unique (work_date, page_id, employee_id)
);
select public.apply_std_policies('page_assignments', 'managePages');
create index if not exists idx_assign_date on public.page_assignments(work_date);
create index if not exists idx_assign_emp on public.page_assignments(employee_id, work_date);

-- ---------------------------------------------------------------------------
-- imported data
-- ---------------------------------------------------------------------------
create table if not exists public.import_batches (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('bc_sales', 'page_report')),
  file_name text,
  date_from date,
  date_to date,
  row_count int not null default 0,
  status text not null default 'loading' check (status in ('loading', 'done')),
  created_by uuid default auth.uid(),
  created_by_email text,
  created_at timestamptz not null default now()
);
select public.apply_std_policies('import_batches', 'manageSales');

-- BC export: sales per salesperson x shop x day (the "who sold on which page" truth)
create table if not exists public.sales_bc (
  id bigint generated always as identity primary key,
  batch_id uuid not null references public.import_batches(id) on delete cascade,
  work_date date not null,
  raw_salesperson text not null,
  raw_shop text not null,
  emp_code text,
  employee_id uuid references public.employees(id) on delete set null,
  page_id uuid references public.pages(id) on delete set null,
  sales numeric(14,2) not null default 0,
  unique (work_date, raw_salesperson, raw_shop)
);
select public.apply_std_policies('sales_bc', 'manageSales');
-- orders per person x shop x day; null = the file had no order columns (older BC export)
alter table public.sales_bc add column if not exists orders int;
create index if not exists idx_sales_bc_date on public.sales_bc(work_date);
create index if not exists idx_sales_bc_emp on public.sales_bc(employee_id, work_date);
create index if not exists idx_sales_bc_page on public.sales_bc(page_id, work_date);

-- Facebook page report: leads / orders / sales per page per day
create table if not exists public.page_daily (
  id bigint generated always as identity primary key,
  batch_id uuid not null references public.import_batches(id) on delete cascade,
  work_date date not null,
  raw_page_name text not null,
  jst_shop text,
  page_id uuid references public.pages(id) on delete set null,
  campaign_count int not null default 0,
  inbox int not null default 0,
  comment int not null default 0,
  leads int not null default 0,
  orders int not null default 0,
  sales numeric(14,2) not null default 0,
  note text,
  unique (work_date, raw_page_name)
);
select public.apply_std_policies('page_daily', 'manageSales');
create index if not exists idx_page_daily_page on public.page_daily(page_id, work_date);

-- Facebook page report, campaign level (kept so campaign detail is never lost)
create table if not exists public.page_campaign_daily (
  id bigint generated always as identity primary key,
  batch_id uuid not null references public.import_batches(id) on delete cascade,
  work_date date not null,
  raw_page_name text not null,
  page_id uuid references public.pages(id) on delete set null,
  seq int not null,
  campaign_name text,
  campaign_id text,
  inbox int not null default 0,
  comment int not null default 0,
  unique (work_date, raw_page_name, seq)
);
select public.apply_std_policies('page_campaign_daily', 'manageSales');
create index if not exists idx_campaign_date on public.page_campaign_daily(work_date);

-- leads per page per HOUR (optional: filled only when the page report has a time column).
-- When a page-day has hourly rows, each admin's lead share follows their shift hours.
create table if not exists public.page_hourly (
  id bigint generated always as identity primary key,
  batch_id uuid not null references public.import_batches(id) on delete cascade,
  work_date date not null,
  raw_page_name text not null,
  page_id uuid references public.pages(id) on delete set null,
  hour int not null check (hour between 0 and 23),
  leads int not null default 0,
  orders int,
  unique (work_date, raw_page_name, hour)
);
select public.apply_std_policies('page_hourly', 'manageSales');
create index if not exists idx_page_hourly_date on public.page_hourly(work_date, page_id);

-- link imported rows to employees / pages automatically ----------------------
create or replace function public.link_import_row()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if TG_TABLE_NAME = 'sales_bc' then
    new.emp_code := coalesce(new.emp_code, nullif(btrim(split_part(new.raw_salesperson, '/', 1)), ''));
    select id into new.employee_id from public.employees where emp_code = new.emp_code;
    select page_id into new.page_id from public.page_aliases where alias_norm = public.norm_name(new.raw_shop);
  elsif TG_TABLE_NAME = 'page_daily' then
    select page_id into new.page_id from public.page_aliases where alias_norm = public.norm_name(new.raw_page_name);
    if new.page_id is null and new.jst_shop is not null then
      select page_id into new.page_id from public.page_aliases where alias_norm = public.norm_name(new.jst_shop);
    end if;
  else
    select page_id into new.page_id from public.page_aliases where alias_norm = public.norm_name(new.raw_page_name);
  end if;
  return new;
end; $$;
drop trigger if exists link_sales_bc on public.sales_bc;
create trigger link_sales_bc before insert on public.sales_bc for each row execute function public.link_import_row();
drop trigger if exists link_page_daily on public.page_daily;
create trigger link_page_daily before insert on public.page_daily for each row execute function public.link_import_row();
drop trigger if exists link_page_campaign on public.page_campaign_daily;
create trigger link_page_campaign before insert on public.page_campaign_daily for each row execute function public.link_import_row();
drop trigger if exists link_page_hourly on public.page_hourly;
create trigger link_page_hourly before insert on public.page_hourly for each row execute function public.link_import_row();

-- when an alias is added/removed, re-link the imported rows that use that name
create or replace function public.relink_alias()
returns trigger language plpgsql security definer set search_path = public as $$
declare a text; pid uuid;
begin
  if TG_OP = 'DELETE' then a := old.alias_norm; pid := null; else a := new.alias_norm; pid := new.page_id; end if;
  if TG_OP = 'UPDATE' and old.alias_norm <> new.alias_norm then
    update public.sales_bc set page_id = null where public.norm_name(raw_shop) = old.alias_norm;
    update public.page_daily set page_id = null where public.norm_name(raw_page_name) = old.alias_norm;
    update public.page_campaign_daily set page_id = null where public.norm_name(raw_page_name) = old.alias_norm;
    update public.page_hourly set page_id = null where public.norm_name(raw_page_name) = old.alias_norm;
  end if;
  update public.sales_bc set page_id = pid where public.norm_name(raw_shop) = a;
  update public.page_daily set page_id = pid where public.norm_name(raw_page_name) = a;
  update public.page_campaign_daily set page_id = pid where public.norm_name(raw_page_name) = a;
  update public.page_hourly set page_id = pid where public.norm_name(raw_page_name) = a;
  return null;
end; $$;
drop trigger if exists relink_alias on public.page_aliases;
create trigger relink_alias after insert or update or delete on public.page_aliases
  for each row execute function public.relink_alias();
create index if not exists idx_sales_bc_shopnorm on public.sales_bc(public.norm_name(raw_shop));
create index if not exists idx_page_daily_namenorm on public.page_daily(public.norm_name(raw_page_name));
create index if not exists idx_campaign_namenorm on public.page_campaign_daily(public.norm_name(raw_page_name));

-- when an employee is added or their code changes, re-link BC rows with that code
create or replace function public.relink_employee()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if TG_OP = 'UPDATE' and old.emp_code <> new.emp_code then
    update public.sales_bc set employee_id = null where emp_code = old.emp_code;
  end if;
  update public.sales_bc set employee_id = new.id where emp_code = new.emp_code and employee_id is distinct from new.id;
  return null;
end; $$;
drop trigger if exists relink_employee on public.employees;
create trigger relink_employee after insert or update of emp_code on public.employees
  for each row execute function public.relink_employee();
create index if not exists idx_sales_bc_empcode on public.sales_bc(emp_code);

-- ---------------------------------------------------------------------------
-- import RPCs: begin (replaces the same dates) -> rows (in chunks) -> finish
-- ---------------------------------------------------------------------------
create or replace function public.import_begin(p_kind text, p_file text, p_dates date[])
returns uuid language plpgsql security invoker set search_path = public as $$
declare b uuid; mail text;
begin
  if not public.has_perm('manageSales') then raise exception 'permission denied'; end if;
  perform set_config('app.skip_audit', 'on', true);
  if p_kind = 'bc_sales' then
    delete from public.sales_bc where work_date = any(p_dates);
  elsif p_kind = 'page_report' then
    delete from public.page_daily where work_date = any(p_dates);
    delete from public.page_campaign_daily where work_date = any(p_dates);
    delete from public.page_hourly where work_date = any(p_dates);
  else raise exception 'unknown import kind %', p_kind; end if;
  -- keep the row counts of earlier files right after part of them was replaced
  update public.import_batches ib set row_count = case when p_kind = 'bc_sales'
      then (select count(*) from public.sales_bc s where s.batch_id = ib.id)
      else (select count(*) from public.page_daily d where d.batch_id = ib.id) end
  where ib.kind = p_kind;
  -- batches that no longer hold any row are removed
  delete from public.import_batches ib where ib.kind = p_kind and not exists (
    select 1 from public.sales_bc s where s.batch_id = ib.id
    union all select 1 from public.page_daily d where d.batch_id = ib.id
    union all select 1 from public.page_campaign_daily c where c.batch_id = ib.id
    union all select 1 from public.page_hourly h where h.batch_id = ib.id);
  select email into mail from public.profiles where id = auth.uid();
  insert into public.import_batches (kind, file_name, date_from, date_to, created_by_email)
  values (p_kind, p_file, (select min(x) from unnest(p_dates) x), (select max(x) from unnest(p_dates) x), mail)
  returning id into b;
  return b;
end; $$;

create or replace function public.import_rows(p_batch uuid, p_table text, p_rows jsonb)
returns int language plpgsql security invoker set search_path = public as $$
declare n int;
begin
  if not public.has_perm('manageSales') then raise exception 'permission denied'; end if;
  perform set_config('app.skip_audit', 'on', true);
  if p_table = 'sales_bc' then
    insert into public.sales_bc (batch_id, work_date, raw_salesperson, raw_shop, sales, orders)
    select p_batch, (r->>'work_date')::date, r->>'raw_salesperson', r->>'raw_shop', coalesce((r->>'sales')::numeric, 0), (r->>'orders')::int
    from jsonb_array_elements(p_rows) r
    on conflict (work_date, raw_salesperson, raw_shop) do update set sales = excluded.sales, orders = excluded.orders, batch_id = excluded.batch_id;
  elsif p_table = 'page_daily' then
    insert into public.page_daily (batch_id, work_date, raw_page_name, jst_shop, campaign_count, inbox, comment, leads, orders, sales, note)
    select p_batch, (r->>'work_date')::date, r->>'raw_page_name', nullif(r->>'jst_shop', ''),
      coalesce((r->>'campaign_count')::int, 0), coalesce((r->>'inbox')::int, 0), coalesce((r->>'comment')::int, 0),
      coalesce((r->>'leads')::int, 0), coalesce((r->>'orders')::int, 0), coalesce((r->>'sales')::numeric, 0), nullif(r->>'note', '')
    from jsonb_array_elements(p_rows) r
    on conflict (work_date, raw_page_name) do update set
      jst_shop = excluded.jst_shop, campaign_count = excluded.campaign_count, inbox = excluded.inbox, comment = excluded.comment,
      leads = excluded.leads, orders = excluded.orders, sales = excluded.sales, note = excluded.note, batch_id = excluded.batch_id;
  elsif p_table = 'page_campaign_daily' then
    insert into public.page_campaign_daily (batch_id, work_date, raw_page_name, seq, campaign_name, campaign_id, inbox, comment)
    select p_batch, (r->>'work_date')::date, r->>'raw_page_name', (r->>'seq')::int, nullif(r->>'campaign_name', ''),
      nullif(r->>'campaign_id', ''), coalesce((r->>'inbox')::int, 0), coalesce((r->>'comment')::int, 0)
    from jsonb_array_elements(p_rows) r
    on conflict (work_date, raw_page_name, seq) do update set
      campaign_name = excluded.campaign_name, campaign_id = excluded.campaign_id, inbox = excluded.inbox, comment = excluded.comment, batch_id = excluded.batch_id;
  elsif p_table = 'page_hourly' then
    insert into public.page_hourly (batch_id, work_date, raw_page_name, hour, leads, orders)
    select p_batch, (r->>'work_date')::date, r->>'raw_page_name', (r->>'hour')::int, coalesce((r->>'leads')::int, 0), (r->>'orders')::int
    from jsonb_array_elements(p_rows) r
    on conflict (work_date, raw_page_name, hour) do update set leads = excluded.leads, orders = excluded.orders, batch_id = excluded.batch_id;
  else raise exception 'unknown table %', p_table; end if;
  get diagnostics n = row_count;
  return n;
end; $$;

-- names found in imported data that are not linked to a page / employee yet
create or replace function public.unmatched_names()
returns table (kind text, raw_name text, days int, total_sales numeric, total_leads bigint, last_date date)
language sql stable security invoker set search_path = public as $$
  select 'bc_shop', raw_shop, count(distinct work_date)::int, sum(sales), 0::bigint, max(work_date)
    from public.sales_bc where page_id is null group by raw_shop
  union all
  select 'fb_page', raw_page_name, count(distinct work_date)::int, sum(sales), sum(leads)::bigint, max(work_date)
    from public.page_daily where page_id is null group by raw_page_name
  union all
  select 'bc_salesperson', min(raw_salesperson), count(distinct work_date)::int, sum(sales), 0::bigint, max(work_date)
    from public.sales_bc where employee_id is null group by emp_code
  order by 4 desc nulls last, 1, 2;
$$;

-- ---------------------------------------------------------------------------
-- reports (security invoker -> RLS applies; any active user may run them)
-- ---------------------------------------------------------------------------

-- estimated leads per assignment: the page's leads that day split equally
-- between the admins assigned to it that day
create or replace view public.v_assignment_leads with (security_invoker = true) as
select a.work_date, a.page_id, a.employee_id, a.shift_code,
       count(*) over (partition by a.work_date, a.page_id) as admins_on_page,
       coalesce(pd.leads, 0)::numeric / count(*) over (partition by a.work_date, a.page_id) as est_leads,
       coalesce(pd.orders, 0)::numeric / count(*) over (partition by a.work_date, a.page_id) as est_orders
from public.page_assignments a
left join (select work_date, page_id, sum(leads) leads, sum(orders) orders from public.page_daily where page_id is not null group by 1, 2) pd
  on pd.work_date = a.work_date and pd.page_id = a.page_id;
grant select on public.v_assignment_leads to authenticated;

drop function if exists public.report_employees(date, date, text);
create or replace function public.report_employees(p_from date, p_to date, p_team text default null)
returns table (
  employee_id uuid, emp_code text, nickname text, full_name text, team text, status text,
  work_days int, office_days int, wfh_days int, leave_days int, off_days int,
  assigned_page_days int, assigned_pages int,
  est_leads numeric, est_orders numeric,
  sales numeric, sold_pages int, sales_on_plan numeric, sales_off_plan numeric
) language sql stable security invoker set search_path = public as $$
  with emp as (
    select * from public.employees e where (p_team is null or e.team = p_team)
  ), ros as (
    select r.employee_id,
      count(*) filter (where r.shift_code is not null) wd,
      count(*) filter (where r.shift_code is not null and r.work_mode = 'OFFICE') owd,
      count(*) filter (where r.shift_code is not null and r.work_mode = 'WFH') hwd,
      count(*) filter (where r.leave_code is not null and not lt.is_day_off) ld,
      count(*) filter (where lt.is_day_off) od
    from public.roster r left join public.leave_types lt on lt.code = r.leave_code
    where r.work_date between p_from and p_to group by 1
  ), asg as (
    select employee_id, count(*) apd, count(distinct page_id) ap, sum(est_leads) el, sum(est_orders) eo
    from public.v_assignment_leads where work_date between p_from and p_to group by 1
  ), sal as (
    select s.employee_id, sum(s.sales) total, count(distinct s.page_id) sp,
      sum(s.sales) filter (where exists (select 1 from public.page_assignments a where a.work_date = s.work_date and a.page_id = s.page_id and a.employee_id = s.employee_id)) onp
    from public.sales_bc s where s.work_date between p_from and p_to and s.employee_id is not null group by 1
  )
  select e.id, e.emp_code, e.nickname, trim(e.first_name || ' ' || e.last_name), e.team, e.status,
    coalesce(ros.wd, 0)::int, coalesce(ros.owd, 0)::int, coalesce(ros.hwd, 0)::int, coalesce(ros.ld, 0)::int, coalesce(ros.od, 0)::int,
    coalesce(asg.apd, 0)::int, coalesce(asg.ap, 0)::int,
    round(coalesce(asg.el, 0), 1), round(coalesce(asg.eo, 0), 1),
    coalesce(sal.total, 0), coalesce(sal.sp, 0)::int, coalesce(sal.onp, 0), coalesce(sal.total, 0) - coalesce(sal.onp, 0)
  from emp e
  left join ros on ros.employee_id = e.id
  left join asg on asg.employee_id = e.id
  left join sal on sal.employee_id = e.id
  order by coalesce(sal.total, 0) desc, e.emp_code;
$$;

create or replace function public.report_daily(p_from date, p_to date, p_team text default null)
returns table (work_date date, bc_sales numeric, sellers int, fb_leads bigint, fb_orders bigint, fb_sales numeric, on_shift int, on_leave int, assigned_pages int)
language sql stable security invoker set search_path = public as $$
  with d as (select generate_series(p_from, p_to, interval '1 day')::date dd),
  emp as (select id from public.employees where p_team is null or team = p_team),
  bc as (select s.work_date, sum(s.sales) total, count(distinct s.employee_id) filter (where s.sales > 0) sellers
         from public.sales_bc s
         where s.work_date between p_from and p_to and (p_team is null or s.employee_id in (select id from emp))
         group by 1),
  fb as (select p.work_date, sum(p.leads) leads, sum(p.orders) orders, sum(p.sales) sales
         from public.page_daily p where p.work_date between p_from and p_to group by 1),
  ro as (select r.work_date, count(*) filter (where r.shift_code is not null) on_shift, count(*) filter (where r.leave_code is not null) on_leave
         from public.roster r where r.work_date between p_from and p_to and r.employee_id in (select id from emp) group by 1),
  asg as (select a.work_date, count(distinct a.page_id) pages from public.page_assignments a
          where a.work_date between p_from and p_to and a.employee_id in (select id from emp) group by 1)
  select d.dd, coalesce(bc.total, 0), coalesce(bc.sellers, 0)::int,
         coalesce(fb.leads, 0)::bigint, coalesce(fb.orders, 0)::bigint, coalesce(fb.sales, 0),
         coalesce(ro.on_shift, 0)::int, coalesce(ro.on_leave, 0)::int, coalesce(asg.pages, 0)::int
  from d left join bc on bc.work_date = d.dd left join fb on fb.work_date = d.dd
         left join ro on ro.work_date = d.dd left join asg on asg.work_date = d.dd
  order by d.dd;
$$;

create or replace function public.report_pages(p_from date, p_to date)
returns table (page_id uuid, page_name text, days int, leads bigint, orders bigint, fb_sales numeric, bc_sales numeric, admins int, assigned_days int)
language sql stable security invoker set search_path = public as $$
  select p.id, p.name,
    (select count(distinct work_date) from public.page_daily d where d.page_id = p.id and d.work_date between p_from and p_to)::int,
    coalesce((select sum(leads) from public.page_daily d where d.page_id = p.id and d.work_date between p_from and p_to), 0)::bigint,
    coalesce((select sum(orders) from public.page_daily d where d.page_id = p.id and d.work_date between p_from and p_to), 0)::bigint,
    coalesce((select sum(sales) from public.page_daily d where d.page_id = p.id and d.work_date between p_from and p_to), 0),
    coalesce((select sum(sales) from public.sales_bc s where s.page_id = p.id and s.work_date between p_from and p_to), 0),
    (select count(distinct employee_id) from public.sales_bc s where s.page_id = p.id and s.work_date between p_from and p_to and s.employee_id is not null)::int,
    (select count(distinct work_date) from public.page_assignments a where a.page_id = p.id and a.work_date between p_from and p_to)::int
  from public.pages p
  order by 6 desc, 4 desc;
$$;

-- workload per page to help the Supervisor balance assignments for p_date:
-- average leads over the p_days days before p_date (and the same weekday)
drop function if exists public.page_load(date, int);
-- average daily load per page over the latest p_days days that HAVE page data before p_date
-- (planning ahead); if nothing is imported before p_date yet, the latest p_days data days overall.
-- Days in the window where a page had no row count as 0 for that page.
create or replace function public.page_load(p_date date, p_days int default 7)
returns table (page_id uuid, avg_leads numeric, last_leads int, same_weekday_leads numeric, avg_orders numeric, avg_sales numeric, days_with_data int,
  win_from date, win_to date, win_days int)
language sql stable security invoker set search_path = public as $$
  with before as (
    select distinct work_date from public.page_daily where work_date < p_date order by 1 desc limit greatest(p_days, 1)
  ), win as (
    select work_date from before
    union all
    select work_date from (select distinct work_date from public.page_daily order by 1 desc limit greatest(p_days, 1)) x
    where not exists (select 1 from before)
  ), w as materialized (select count(*) n, min(work_date) f, max(work_date) t from win)
  select d.page_id,
    round(sum(d.leads)::numeric / nullif(w.n, 0), 1),
    coalesce(sum(d.leads) filter (where d.work_date = w.t), 0)::int,
    round(avg(d.leads) filter (where extract(isodow from d.work_date) = extract(isodow from p_date)), 1),
    round(sum(d.orders)::numeric / nullif(w.n, 0), 1),
    round(sum(d.sales) / nullif(w.n, 0), 0),
    count(distinct d.work_date)::int, w.f, w.t, w.n::int
  from public.page_daily d cross join w
  where d.page_id is not null and d.work_date in (select work_date from win)
  group by d.page_id, w.n, w.f, w.t
  order by d.page_id;
$$;

-- plan (assignment) vs actual (BC sales) per date x page x employee
create or replace function public.plan_vs_actual(p_from date, p_to date, p_employee uuid default null)
returns table (work_date date, page_id uuid, employee_id uuid, assigned boolean, sales numeric)
language sql stable security invoker set search_path = public as $$
  with a as (
    select work_date, page_id, employee_id from public.page_assignments
    where work_date between p_from and p_to and (p_employee is null or employee_id = p_employee)
  ), s as (
    select work_date, page_id, employee_id, sum(sales) sales from public.sales_bc
    where work_date between p_from and p_to and page_id is not null and employee_id is not null
      and (p_employee is null or employee_id = p_employee)
    group by 1, 2, 3
  )
  select coalesce(a.work_date, s.work_date), coalesce(a.page_id, s.page_id), coalesce(a.employee_id, s.employee_id),
         a.page_id is not null, coalesce(s.sales, 0)
  from a full join s on a.work_date = s.work_date and a.page_id = s.page_id and a.employee_id = s.employee_id
  order by 1, 3, 5 desc, 2;
$$;

-- copy one day's assignments to another day (only admins who work that day; replaces the target day)
create or replace function public.copy_assignments(p_from date, p_to date, p_only_working boolean default true)
returns int language plpgsql security invoker set search_path = public as $$
declare n int;
begin
  if not public.has_perm('managePages') then raise exception 'permission denied'; end if;
  delete from public.page_assignments where work_date = p_to;
  insert into public.page_assignments (work_date, page_id, employee_id, shift_code)
  select p_to, a.page_id, a.employee_id, coalesce(r.shift_code, a.shift_code)
  from public.page_assignments a
  left join public.roster r on r.employee_id = a.employee_id and r.work_date = p_to
  join public.pages p on p.id = a.page_id and p.active
  where a.work_date = p_from and (not p_only_working or r.shift_code is not null);
  get diagnostics n = row_count;
  return n;
end; $$;

-- ---------------------------------------------------------------------------
-- app settings + audit log
-- ---------------------------------------------------------------------------
create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
select public.apply_std_policies('app_settings', 'manageUsers');
-- ===========================================================================
-- Reconciliation (page sales from the page report vs BC sales per person) and
-- performance analysis per person / per page. Day-by-day: leads of a day are
-- compared with sales of the same day.
-- ===========================================================================
create table if not exists public.analysis_settings (
  key text primary key,
  value numeric not null,
  label text,
  updated_at timestamptz not null default now()
);
select public.apply_std_policies('analysis_settings', 'manageSales');
insert into public.analysis_settings (key, value, label) values
  ('recon_tol_pct', 1, 'ยอดต่างกันไม่เกินกี่ % ถือว่าตรง'),
  ('recon_tol_baht', 100, 'หรือต่างกันไม่เกินกี่บาท ถือว่าตรง'),
  ('min_leads_rank', 30, 'ลีดขั้นต่ำก่อนนำมาจัดอันดับรายคน')
on conflict (key) do nothing;

create or replace function public.setting_num(k text, dflt numeric) returns numeric
language sql stable security invoker set search_path = public as $$
  select coalesce((select value from public.analysis_settings where key = k), dflt);
$$;

create table if not exists public.recon_reasons (
  code text primary key,
  name text not null,
  active boolean not null default true,
  sort_order int not null default 100,
  created_at timestamptz not null default now()
);
select public.apply_std_policies('recon_reasons', 'manageSales');
insert into public.recon_reasons (code, name, sort_order) values
  ('WRONG_SHOP', 'กรอกผิดร้าน / ผิดเพจ', 1),
  ('CANCEL', 'ยกเลิก / แก้ออเดอร์หลังกรอก', 2),
  ('TIMING', 'ดึงข้อมูลสองฝั่งคนละเวลา', 3),
  ('ROSTER', 'ตารางกะไม่ตรงกับที่ทำงานจริง', 4),
  ('OTHER_USER', 'กรอกในชื่อคนอื่น / ใช้บัญชีร่วม', 5),
  ('OK', 'ตรวจแล้ว ไม่มีปัญหา', 6),
  ('OTHER', 'อื่นๆ (ดูหมายเหตุ)', 99)
on conflict (code) do nothing;

-- one review per item: 'P|<date>|<page_id>' (page-day) or 'E|<date>|<employee_id>|<kind>' (person-day)
create table if not exists public.recon_reviews (
  key text primary key,
  kind text not null,
  work_date date not null,
  page_id uuid references public.pages(id) on delete cascade,
  employee_id uuid references public.employees(id) on delete cascade,
  reason_code text references public.recon_reasons(code) on update cascade on delete set null,
  note text,
  reviewed_by uuid default auth.uid(),
  reviewed_at timestamptz not null default now()
);
select public.apply_std_policies('recon_reviews', 'manageSales');
create index if not exists idx_recon_reviews_date on public.recon_reviews(work_date);

-- a page assignment counts as a PLAN only if it was entered on or before its work day;
-- rows entered afterwards (e.g. rebuilt from BC sales) are history, not a plan
create or replace function public.is_advance_plan(a_created timestamptz, a_date date) returns boolean
language sql immutable as $$ select (a_created at time zone 'Asia/Bangkok')::date <= a_date $$;

-- who shares a page's leads on a day: the admins assigned to it; if nobody was assigned,
-- the admins who sold on it (BC). Leads are split equally between them.
create or replace view public.v_lead_share with (security_invoker = true) as
with pd as (
  select work_date, page_id, sum(leads) leads from public.page_daily where page_id is not null group by 1, 2
), plan as (
  select distinct work_date, page_id, employee_id from public.page_assignments
), sellers as (
  select distinct work_date, page_id, employee_id from public.sales_bc
  where page_id is not null and employee_id is not null and sales <> 0
), who as (
  select * from plan
  union
  select s.* from sellers s where not exists (select 1 from plan p where p.work_date = s.work_date and p.page_id = s.page_id)
)
select w.work_date, w.page_id, w.employee_id,
  count(*) over (partition by w.work_date, w.page_id) as admins,
  pd.leads::numeric / count(*) over (partition by w.work_date, w.page_id) as est_leads
from who w join pd on pd.work_date = w.work_date and pd.page_id = w.page_id;
grant select on public.v_lead_share to authenticated;


create or replace function public.assignment_plan_stats(p_from date, p_to date)
returns table (total int, retro int) language sql stable security invoker set search_path = public as $$
  select count(*)::int, count(*) filter (where not public.is_advance_plan(created_at, work_date))::int
  from public.page_assignments where work_date between p_from and p_to;
$$;

-- page x day reconciliation
drop function if exists public.recon_pages(date, date);
create or replace function public.recon_pages(p_from date, p_to date)
returns table (work_date date, page_id uuid, page_name text, team text, fb_sales numeric, bc_sales numeric, diff numeric,
  leads bigint, orders bigint, sellers int, planned int, sellers_off_plan int, status text,
  reason_code text, note text, reviewed_at timestamptz, reviewer text, bc_orders bigint, orders_diff bigint)
language sql stable security invoker set search_path = public as $$
  with pd as (
    select d.work_date, d.page_id, sum(d.sales) fb, sum(d.leads) leads, sum(d.orders) orders
    from public.page_daily d where d.page_id is not null and d.work_date between p_from and p_to group by 1, 2
  ), bc as (
    select s.work_date, s.page_id, sum(s.sales) bc, count(distinct s.employee_id) filter (where s.sales <> 0) sellers, sum(s.orders) bo
    from public.sales_bc s where s.page_id is not null and s.work_date between p_from and p_to group by 1, 2
  ), pl as (
    select a.work_date, a.page_id, count(*) planned from public.page_assignments a
    where a.work_date between p_from and p_to group by 1, 2
  ), sold as (
    select distinct s.work_date, s.page_id, s.employee_id from public.sales_bc s
    where s.work_date between p_from and p_to and s.page_id is not null and s.employee_id is not null and s.sales <> 0
  ), asg as (
    select distinct a.work_date, a.page_id, a.employee_id from public.page_assignments a where a.work_date between p_from and p_to
  ), offp as (   -- sellers on a page that had a plan, who were not in that plan
    select so.work_date, so.page_id, count(*) n
    from sold so
    join (select distinct work_date, page_id from asg) pp on pp.work_date = so.work_date and pp.page_id = so.page_id
    left join asg on asg.work_date = so.work_date and asg.page_id = so.page_id and asg.employee_id = so.employee_id
    where asg.employee_id is null
    group by 1, 2
  ), j as (
    select coalesce(pd.work_date, bc.work_date) wd, coalesce(pd.page_id, bc.page_id) pid,
      coalesce(pd.fb, 0) fb, coalesce(bc.bc, 0) bcs, coalesce(pd.leads, 0) leads, coalesce(pd.orders, 0) orders,
      coalesce(bc.sellers, 0) sellers, pd.page_id is not null has_fb, bc.bo
    from pd full join bc on bc.work_date = pd.work_date and bc.page_id = pd.page_id
  ), t as materialized (select public.setting_num('recon_tol_pct', 1) pct, public.setting_num('recon_tol_baht', 100) baht)
  select j.wd, j.pid, p.name, p.team, j.fb, j.bcs, j.bcs - j.fb, j.leads::bigint, j.orders::bigint, j.sellers::int,
    coalesce(pl.planned, 0)::int, coalesce(offp.n, 0)::int,
    case when abs(j.bcs - j.fb) <= greatest(t.baht, t.pct / 100 * greatest(j.fb, j.bcs)) then 'OK'
         when j.bcs = 0 then 'FB_ONLY'
         when not j.has_fb or j.fb = 0 then 'BC_ONLY'
         when j.bcs > j.fb then 'BC_MORE' else 'FB_MORE' end,
    r.reason_code, r.note, r.reviewed_at, null::text,
    j.bo::bigint, (j.bo - j.orders)::bigint
  from j cross join t
  join public.pages p on p.id = j.pid
  left join pl on pl.work_date = j.wd and pl.page_id = j.pid
  left join offp on offp.work_date = j.wd and offp.page_id = j.pid
  left join public.recon_reviews r on r.key = 'P|' || j.wd || '|' || j.pid
  -- only days that have BOTH files imported (a day whose BC file is not in yet is not a mismatch)
  where j.wd in (select x.work_date from public.sales_bc x where x.work_date between p_from and p_to
                 intersect select y.work_date from public.page_daily y where y.work_date between p_from and p_to)
  order by j.wd, abs(j.bcs - j.fb) desc;
$$;

-- person x day inconsistencies between BC sales, the roster and the page plan
create or replace function public.recon_people(p_from date, p_to date)
returns table (work_date date, employee_id uuid, emp_code text, nickname text, team text, kind text, detail text, amount numeric,
  reason_code text, note text, reviewed_at timestamptz, reviewer text)
language sql stable security invoker set search_path = public as $$
  with sold as (
    select s.work_date, s.employee_id, sum(s.sales) amt from public.sales_bc s
    where s.employee_id is not null and s.work_date between p_from and p_to group by 1, 2 having sum(s.sales) <> 0
  ), items as (
    select s.work_date, s.employee_id, case when r.id is null then 'SOLD_NO_ROSTER' else 'SOLD_ON_LEAVE' end kind,
      coalesce(r.leave_code, '') detail, s.amt amount
    from sold s left join public.roster r on r.employee_id = s.employee_id and r.work_date = s.work_date
    where r.id is null or r.leave_code is not null
    union all
    select a.work_date, a.employee_id, 'ASSIGNED_ON_LEAVE', r.leave_code, count(*)::numeric
    from public.page_assignments a join public.roster r on r.employee_id = a.employee_id and r.work_date = a.work_date and r.leave_code is not null
    where a.work_date between p_from and p_to group by 1, 2, 4
  )
  select i.work_date, i.employee_id, e.emp_code, e.nickname, e.team, i.kind, i.detail, i.amount,
    rv.reason_code, rv.note, rv.reviewed_at, null::text
  from items i join public.employees e on e.id = i.employee_id
  left join public.recon_reviews rv on rv.key = 'E|' || i.work_date || '|' || i.employee_id || '|' || i.kind
  order by i.work_date, e.emp_code;
$$;

-- person x page x day, the base of every per-person number. Only days that have BC data count
-- (a day with page leads but no BC import yet would look like nobody sold anything).
--   sharers   = admins assigned to the page that day; if none, the admins who sold on it (BC)
--   est_leads = page leads split between the sharers:
--               * page-day with hourly leads (page_hourly): each hour goes to the sharers on shift in that hour;
--                 an hour nobody is on shift (e.g. 00:00-05:59) goes to the next shift to start that day;
--                 if no shift starts later, to every sharer. Shares are scaled to the day's page leads.
--               * otherwise: equal split (lead_basis = 'equal')
--   est_orders= page orders split by each sharer's BC sales (BC has no order counts); equal if no sales
drop function if exists public._ppd_live(date, date, date[]);
create or replace function public._ppd_live(p_from date, p_to date, p_dates date[] default null)
returns table (work_date date, page_id uuid, employee_id uuid, admins int, est_leads numeric, bc_sales numeric, est_orders numeric, bc_orders numeric, lead_basis text)
language plpgsql stable security invoker set search_path = public as $$
#variable_conflict use_column
begin
  return query
  with bd as (
    select distinct s.work_date from public.sales_bc s where s.work_date between p_from and p_to and (p_dates is null or s.work_date = any(p_dates))
  ), pd as (
    select d.work_date, d.page_id, sum(d.leads) leads, sum(d.orders) orders from public.page_daily d
    where d.page_id is not null and d.work_date between p_from and p_to and d.work_date in (select work_date from bd) group by 1, 2
  ), od as (   -- days whose BC file had order counts
    select distinct s.work_date from public.sales_bc s where s.work_date between p_from and p_to and s.orders is not null
  ), b as (
    select s.work_date, s.page_id, s.employee_id, sum(s.sales) s, sum(s.orders) o from public.sales_bc s
    where s.work_date between p_from and p_to and (p_dates is null or s.work_date = any(p_dates)) and s.page_id is not null and s.employee_id is not null group by 1, 2, 3
  ), plan as (
    select distinct a.work_date, a.page_id, a.employee_id from public.page_assignments a
    where a.work_date between p_from and p_to and a.work_date in (select work_date from bd)
  ), who as (
    select * from plan
    union
    select b.work_date, b.page_id, b.employee_id from b
    where b.s <> 0 and not exists (select 1 from plan p where p.work_date = b.work_date and p.page_id = b.page_id)
  ), x as (
    select w.work_date, w.page_id, w.employee_id, count(*) over (partition by w.work_date, w.page_id) n,
      pd.leads, pd.orders, coalesce(b.s, 0) s, sum(coalesce(b.s, 0)) over (partition by w.work_date, w.page_id) ss,
      case when w.work_date in (select work_date from od) then coalesce(b.o, 0) end bo
    from who w join pd on pd.work_date = w.work_date and pd.page_id = w.page_id
    left join b on b.work_date = w.work_date and b.page_id = w.page_id and b.employee_id = w.employee_id
  ), sh as (   -- each sharer's shift hours that day; no shift in the roster = available all day
    select x.work_date, x.page_id, x.employee_id, st.code is not null has_shift,
      coalesce(extract(hour from st.start_time)::int, 0) h0,
      case when st.code is null then 24
           when st.end_time = '00:00'::time or st.end_time <= st.start_time then 24
           else extract(hour from st.end_time)::int + case when extract(minute from st.end_time) > 0 then 1 else 0 end end h1
    from x left join public.roster r on r.employee_id = x.employee_id and r.work_date = x.work_date
    left join public.shift_types st on st.code = r.shift_code
  ), hp as (
    select h.work_date, h.page_id, h.hour, sum(h.leads)::numeric l from public.page_hourly h
    where h.page_id is not null and h.work_date between p_from and p_to and (p_dates is null or h.work_date = any(p_dates)) group by 1, 2, 3
  ), hs as (   -- per page-hour: how many sharers are on shift, and when the next shift starts
    select hp.work_date, hp.page_id, hp.hour, hp.l,
      count(*) filter (where hp.hour >= sh.h0 and hp.hour < sh.h1) oncnt,
      min(sh.h0) filter (where sh.has_shift and sh.h0 > hp.hour) nxt
    from hp join sh on sh.work_date = hp.work_date and sh.page_id = hp.page_id
    group by 1, 2, 3, 4
  ), cov as (
    select hs.work_date, hs.page_id, hs.hour, hs.l, sh.employee_id,
      case when hs.oncnt > 0 then (hs.hour >= sh.h0 and hs.hour < sh.h1)
           when hs.nxt is not null then (sh.has_shift and sh.h0 = hs.nxt)
           else true end takes
    from hs join sh on sh.work_date = hs.work_date and sh.page_id = hs.page_id
  ), cov2 as (
    select cov.*, count(*) filter (where cov.takes) over (partition by cov.work_date, cov.page_id, cov.hour) k from cov
  ), alloc as (
    select cov2.work_date, cov2.page_id, cov2.employee_id, sum(case when cov2.takes then cov2.l / cov2.k else 0 end) a
    from cov2 group by 1, 2, 3
  ), tot as (
    select hp.work_date, hp.page_id, sum(hp.l) t from hp group by 1, 2
  )
  select x.work_date, x.page_id, x.employee_id, x.n::int,
    case when tot.t > 0 then x.leads * coalesce(alloc.a, 0) / tot.t else x.leads::numeric / x.n end,
    x.s,
    coalesce(x.bo::numeric, case when x.ss > 0 then x.orders * x.s / x.ss else x.orders::numeric / x.n end), x.bo::numeric,
    case when tot.t > 0 then 'hourly' else 'equal' end
  from x
  left join tot on tot.work_date = x.work_date and tot.page_id = x.page_id
  left join alloc on alloc.work_date = x.work_date and alloc.page_id = x.page_id and alloc.employee_id = x.employee_id;
end;
$$;

revoke all on function public._ppd_live(date, date, date[]) from public;
grant execute on function public._ppd_live(date, date, date[]) to authenticated;

-- ---------------------------------------------------------------------------
-- Cache of person_page_days. The hourly lead split above is heavy and every report, the staff home and
-- auto-assign ask for it again and again over the same past days. Days are computed once into ppd_cache;
-- any change to sales / page leads / hourly leads / assignments / roster marks its day dirty (cheap
-- statement triggers), and a dirty or never-computed day is simply computed live — so results are always
-- current, the cache only makes them fast. ppd_flush() fills the cache in small batches in the background.
-- ---------------------------------------------------------------------------
create table if not exists public.ppd_cache (
  work_date date not null, page_id uuid not null, employee_id uuid not null, admins int, est_leads numeric, bc_sales numeric,
  est_orders numeric, bc_orders numeric, lead_basis text);
create index if not exists idx_ppd_cache_date on public.ppd_cache(work_date);
create index if not exists idx_ppd_cache_emp on public.ppd_cache(employee_id, work_date);
create table if not exists public.ppd_done (work_date date primary key, at timestamptz not null default now());
create table if not exists public.ppd_dirty (work_date date primary key, at timestamptz not null default now());
alter table public.ppd_cache enable row level security;
alter table public.ppd_done enable row level security;
alter table public.ppd_dirty enable row level security;
grant select on public.ppd_cache, public.ppd_done, public.ppd_dirty to authenticated;
drop policy if exists ppd_cache_select on public.ppd_cache;
create policy ppd_cache_select on public.ppd_cache for select using ((select public.is_active_user()));
drop policy if exists ppd_done_select on public.ppd_done;
create policy ppd_done_select on public.ppd_done for select using ((select public.is_active_user()));
drop policy if exists ppd_dirty_select on public.ppd_dirty;
create policy ppd_dirty_select on public.ppd_dirty for select using ((select public.is_active_user()));

create or replace function public._ppd_mark_new() returns trigger language plpgsql security definer set search_path = public as $$
begin insert into public.ppd_dirty (work_date) select distinct work_date from new_rows where work_date is not null on conflict (work_date) do update set at = now(); return null; end; $$;
create or replace function public._ppd_mark_old() returns trigger language plpgsql security definer set search_path = public as $$
begin insert into public.ppd_dirty (work_date) select distinct work_date from old_rows where work_date is not null on conflict (work_date) do update set at = now(); return null; end; $$;
create or replace function public._ppd_mark_both() returns trigger language plpgsql security definer set search_path = public as $$
begin insert into public.ppd_dirty (work_date) select work_date from new_rows where work_date is not null union select work_date from old_rows where work_date is not null
  on conflict (work_date) do update set at = now(); return null; end; $$;
create or replace function public._ppd_reset_all() returns trigger language plpgsql security definer set search_path = public as $$
begin delete from public.ppd_done; return null; end; $$;
do $$ declare t text; begin
  foreach t in array array['sales_bc', 'page_daily', 'page_hourly', 'page_assignments', 'roster'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_ppd_ins', t);
    execute format('create trigger %I after insert on public.%I referencing new table as new_rows for each statement execute function public._ppd_mark_new()', t || '_ppd_ins', t);
    execute format('drop trigger if exists %I on public.%I', t || '_ppd_del', t);
    execute format('create trigger %I after delete on public.%I referencing old table as old_rows for each statement execute function public._ppd_mark_old()', t || '_ppd_del', t);
    execute format('drop trigger if exists %I on public.%I', t || '_ppd_upd', t);
    execute format('create trigger %I after update on public.%I referencing old table as old_rows new table as new_rows for each statement execute function public._ppd_mark_both()', t || '_ppd_upd', t);
  end loop;
end $$;
drop trigger if exists shift_types_ppd on public.shift_types;
create trigger shift_types_ppd after insert or update or delete on public.shift_types for each statement execute function public._ppd_reset_all();

-- days in a range that must be computed live: sales days never cached, and days changed since they were cached
create or replace function public._ppd_todo(p_from date, p_to date)
returns date[] language sql stable security definer set search_path = public as $$
  select array_agg(d) from (
    select distinct s.work_date d from public.sales_bc s
    where s.work_date between p_from and p_to and not exists (select 1 from public.ppd_done k where k.work_date = s.work_date)
    union select y.work_date from public.ppd_dirty y where y.work_date between p_from and p_to) z;
$$;

create or replace function public.person_page_days(p_from date, p_to date)
returns table (work_date date, page_id uuid, employee_id uuid, admins int, est_leads numeric, bc_sales numeric, est_orders numeric, bc_orders numeric, lead_basis text)
language plpgsql stable security invoker set search_path = public as $$
#variable_conflict use_column
declare todo date[] := public._ppd_todo(p_from, p_to);
begin
  return query select c.work_date, c.page_id, c.employee_id, c.admins, c.est_leads, c.bc_sales, c.est_orders, c.bc_orders, c.lead_basis
    from public.ppd_cache c where c.work_date between p_from and p_to and (todo is null or c.work_date <> all(todo));
  if todo is not null then
    return query select * from public._ppd_live((select min(d) from unnest(todo) d), (select max(d) from unnest(todo) d), todo);
  end if;
end; $$;

-- Fill the cache: up to p_max days per call, newest first. Returns how many days are still waiting (-1 = another flush is running).
create or replace function public.ppd_flush(p_max int default 20)
returns int language plpgsql volatile security definer set search_path = public as $$
declare ds date[]; left_n int;
begin
  if public.my_employee() is null and not public.is_active_user() then raise exception 'not allowed'; end if;
  if not pg_try_advisory_xact_lock(hashtext('ppd_flush')) then return -1; end if;
  select array_agg(d) into ds from (
    select d from (select distinct s.work_date d from public.sales_bc s where not exists (select 1 from public.ppd_done k where k.work_date = s.work_date)
                   union select y.work_date from public.ppd_dirty y) z
    order by d desc limit greatest(1, least(coalesce(p_max, 20), 62))) q;
  if ds is null then return 0; end if;
  delete from public.ppd_dirty where work_date = any(ds);
  delete from public.ppd_cache where work_date = any(ds);
  insert into public.ppd_cache select * from public._ppd_live((select min(d) from unnest(ds) d), (select max(d) from unnest(ds) d), ds);
  insert into public.ppd_done (work_date) select unnest(ds) on conflict (work_date) do update set at = now();
  select count(*) into left_n from (select distinct s.work_date from public.sales_bc s where not exists (select 1 from public.ppd_done k where k.work_date = s.work_date)
                                    union select y.work_date from public.ppd_dirty y) z;
  return left_n;
end; $$;
revoke all on function public.ppd_flush(int) from public;
grant execute on function public.ppd_flush(int) to authenticated;

-- per person: volume, efficiency and a page-adjusted index:
--   expected = sum(est. leads x the page's normal BC sales per lead in the period)
--   index    = (actual + K) / (expected + K), K = min_leads x overall sales per lead
-- (K pulls people with few leads toward 1.00 so luck does not top the ranking)
drop function if exists public.report_people(date, date, text);
create or replace function public.report_people(p_from date, p_to date, p_team text default null)
returns table (employee_id uuid, emp_code text, nickname text, full_name text, team text,
  work_days int, wfh_days int, leave_days int, bc_sales numeric, sales_per_day numeric,
  est_leads numeric, sales_on_leads numeric, sales_per_lead numeric, expected numeric, perf_index numeric, raw_index numeric, ranked boolean,
  plan_days int, sales_on_plan_pct numeric, sold_on_leave_days int, sold_no_roster_days int,
  est_orders numeric, close_rate numeric, bc_orders numeric, avg_order numeric, orders_per_day numeric, order_days int, bc_days int,
  main_shift text, hourly_lead_pct numeric)
language sql stable security invoker set search_path = public as $$
  with ppd as (
    select * from public.person_page_days(p_from, p_to)
  ), base as (
    select page_id, sum(bc_sales) / nullif(sum(est_leads), 0) spl from ppd group by 1
  ), per as (
    select ppd.employee_id, sum(ppd.est_leads) el, sum(ppd.est_leads * coalesce(base.spl, 0)) exp,
      sum(ppd.bc_sales) act, sum(ppd.est_orders) eo, sum(ppd.est_leads) filter (where ppd.lead_basis = 'hourly') hl
    from ppd left join base on base.page_id = ppd.page_id group by 1
  ), k as materialized (
    select public.setting_num('min_leads_rank', 30) ml, coalesce(sum(act) / nullif(sum(el), 0), 0) spl from per
  ), bcd as (
    select s.work_date, s.page_id, s.employee_id, sum(s.sales) s, sum(s.orders) o from public.sales_bc s
    where s.work_date between p_from and p_to and s.employee_id is not null group by 1, 2, 3
  ), ros as (
    select r.employee_id, mode() within group (order by r.shift_code) filter (where r.shift_code is not null) ms,
      count(*) filter (where r.shift_code is not null) wd,
      count(*) filter (where r.shift_code is not null and r.work_mode = 'WFH') hd,
      count(*) filter (where r.leave_code is not null) ld
    from public.roster r where r.work_date between p_from and p_to group by 1
  ), tot as (
    select employee_id, sum(s) total, sum(o) ord, count(distinct work_date) filter (where o is not null) od, count(distinct work_date) bd from bcd group by 1
  ), adv as (
    select a.work_date, a.page_id, a.employee_id from public.page_assignments a
    where a.work_date between p_from and p_to and public.is_advance_plan(a.created_at, a.work_date)
  ), onp as (
    select b.employee_id, count(distinct adv.work_date) pdays,
      sum(b.s) filter (where adv.page_id is not null) onplan,
      sum(b.s) filter (where exists (select 1 from adv x where x.work_date = b.work_date and x.employee_id = b.employee_id)) planned_day_sales
    from bcd b left join adv on adv.work_date = b.work_date and adv.page_id = b.page_id and adv.employee_id = b.employee_id
    group by 1
  ), flags as (
    select s.employee_id,
      count(distinct s.work_date) filter (where r.leave_code is not null) on_leave,
      count(distinct s.work_date) filter (where r.id is null) no_roster
    from bcd s left join public.roster r on r.employee_id = s.employee_id and r.work_date = s.work_date
    where s.s <> 0 group by 1
  )
  select e.id, e.emp_code, e.nickname, trim(e.first_name || ' ' || e.last_name), e.team,
    coalesce(ros.wd, 0)::int, coalesce(ros.hd, 0)::int, coalesce(ros.ld, 0)::int,
    coalesce(tot.total, 0), round(coalesce(tot.total, 0) / nullif(ros.wd, 0), 2),
    round(coalesce(per.el, 0), 1), coalesce(per.act, 0), round(per.act / nullif(per.el, 0), 2), round(coalesce(per.exp, 0), 2),
    round((coalesce(per.act, 0) + k.ml * k.spl) / nullif(coalesce(per.exp, 0) + k.ml * k.spl, 0), 3),
    round(per.act / nullif(per.exp, 0), 3),
    coalesce(per.el, 0) >= k.ml,
    coalesce(onp.pdays, 0)::int, round(100 * onp.onplan / nullif(onp.planned_day_sales, 0), 1),
    coalesce(flags.on_leave, 0)::int, coalesce(flags.no_roster, 0)::int,
    round(coalesce(per.eo, 0), 1), round(100 * per.eo / nullif(per.el, 0), 1),
    tot.ord::numeric, round(tot.total / nullif(tot.ord, 0), 2), round(tot.ord::numeric / nullif(ros.wd, 0), 1), coalesce(tot.od, 0)::int, coalesce(tot.bd, 0)::int,
    ros.ms, round(100 * coalesce(per.hl, 0) / nullif(per.el, 0), 1)
  from public.employees e cross join k
  left join per on per.employee_id = e.id
  left join ros on ros.employee_id = e.id
  left join tot on tot.employee_id = e.id
  left join onp on onp.employee_id = e.id
  left join flags on flags.employee_id = e.id
  where (p_team is null or e.team = p_team)
    and (coalesce(tot.total, 0) <> 0 or coalesce(ros.wd, 0) > 0 or coalesce(per.el, 0) > 0)
  order by 17 desc, 15 desc nulls last, 9 desc;
$$;

-- one person, page by page: leads, estimated orders, close rate, sales per lead vs the page's normal
drop function if exists public.report_person_pages(date, date, uuid);
create or replace function public.report_person_pages(p_from date, p_to date, p_emp uuid)
returns table (page_id uuid, page_name text, days int, est_leads numeric, est_orders numeric, close_rate numeric, bc_sales numeric,
  sales_per_lead numeric, page_sales_per_lead numeric, page_close_rate numeric, perf_index numeric)
language sql stable security invoker set search_path = public as $$
  with ppd as (select * from public.person_page_days(p_from, p_to)),
  me as (
    select page_id, count(distinct work_date) days, sum(est_leads) el, sum(est_orders) eo, sum(bc_sales) s
    from ppd where employee_id = p_emp group by 1
  ), pg as (
    select page_id, sum(est_leads) el, sum(est_orders) eo, sum(bc_sales) s from ppd where page_id in (select page_id from me) group by 1
  )
  select me.page_id, p.name, me.days::int, round(me.el, 1), round(me.eo, 1), round(100 * me.eo / nullif(me.el, 0), 1), me.s,
    round(me.s / nullif(me.el, 0), 2), round(pg.s / nullif(pg.el, 0), 2), round(100 * pg.eo / nullif(pg.el, 0), 1),
    round((me.s / nullif(me.el, 0)) / nullif(pg.s / nullif(pg.el, 0), 0), 2)
  from me join pg on pg.page_id = me.page_id join public.pages p on p.id = me.page_id
  order by me.s desc;
$$;

-- one page, admin by admin
drop function if exists public.report_page_people(date, date, uuid);
create or replace function public.report_page_people(p_from date, p_to date, p_page uuid)
returns table (employee_id uuid, emp_code text, nickname text, days int, est_leads numeric, est_orders numeric, close_rate numeric,
  bc_sales numeric, sales_per_lead numeric, perf_index numeric)
language sql stable security invoker set search_path = public as $$
  with ppd as (select * from public.person_page_days(p_from, p_to) where page_id = p_page),
  pg as (select sum(bc_sales) / nullif(sum(est_leads), 0) spl from ppd),
  me as (select employee_id, count(distinct work_date) days, sum(est_leads) el, sum(est_orders) eo, sum(bc_sales) s from ppd group by 1)
  select me.employee_id, e.emp_code, e.nickname, me.days::int, round(me.el, 1), round(me.eo, 1), round(100 * me.eo / nullif(me.el, 0), 1), me.s,
    round(me.s / nullif(me.el, 0), 2), round((me.s / nullif(me.el, 0)) / nullif(pg.spl, 0), 2)
  from me cross join pg join public.employees e on e.id = me.employee_id
  order by me.s desc;
$$;

-- everything the dashboard plots per day. Page-report numbers are for all pages;
-- BC / roster / plan numbers follow the team filter.
drop function if exists public.dash_daily(date, date, text);
create or replace function public.dash_daily(p_from date, p_to date, p_team text default null)
returns table (work_date date, leads bigint, inbox bigint, comment bigint, orders bigint, fb_sales numeric, active_pages int,
  bc_sales numeric, sellers int, on_shift int, wfh int, on_leave int, recon_ok int, recon_total int,
  plan_sales numeric, planned_day_sales numeric, no_roster int, bc_orders bigint)
language sql stable security invoker set search_path = public as $$
  with d as (select generate_series(p_from, p_to, interval '1 day')::date dd),
  emp as (select id from public.employees where p_team is null or team = p_team),
  staff as (   -- current staff on each day who have no roster row at all
    select d.dd, count(*) n from d
    join public.employees e on (p_team is null or e.team = p_team)
      and (e.start_date is null or e.start_date <= d.dd) and (e.end_date is null or e.end_date >= d.dd)
    join public.employee_statuses st on st.name = e.status and st.is_active
    where not exists (select 1 from public.roster r where r.employee_id = e.id and r.work_date = d.dd)
    group by 1
  ),
  pd as (select work_date, sum(leads) leads, sum(inbox) inbox, sum(comment) comment, sum(orders) orders, sum(sales) sales,
           count(distinct page_id) filter (where leads > 0) pages
         from public.page_daily where work_date between p_from and p_to group by 1),
  bc as (select work_date, sum(sales) s, count(distinct employee_id) filter (where sales <> 0) sellers, sum(orders) o
         from public.sales_bc where work_date between p_from and p_to and employee_id in (select id from emp) group by 1),
  ro as (select work_date, count(*) filter (where shift_code is not null) sh, count(*) filter (where work_mode = 'WFH') wfh,
           count(*) filter (where leave_code is not null) lv
         from public.roster where work_date between p_from and p_to and employee_id in (select id from emp) group by 1),
  rc as (select work_date, count(*) filter (where status = 'OK') ok, count(*) n from public.recon_pages(p_from, p_to) group by 1),
  adv as (select a.work_date, a.page_id, a.employee_id from public.page_assignments a
          where a.work_date between p_from and p_to and a.employee_id in (select id from emp) and public.is_advance_plan(a.created_at, a.work_date)),
  pl as (select s.work_date,
           sum(s.sales) filter (where exists (select 1 from adv where adv.work_date = s.work_date and adv.page_id = s.page_id and adv.employee_id = s.employee_id)) on_plan,
           sum(s.sales) filter (where exists (select 1 from adv where adv.work_date = s.work_date and adv.employee_id = s.employee_id)) planned
         from public.sales_bc s where s.work_date between p_from and p_to and s.employee_id in (select id from emp) group by 1)
  select d.dd, coalesce(pd.leads, 0)::bigint, coalesce(pd.inbox, 0)::bigint, coalesce(pd.comment, 0)::bigint, coalesce(pd.orders, 0)::bigint,
    coalesce(pd.sales, 0), coalesce(pd.pages, 0)::int, coalesce(bc.s, 0), coalesce(bc.sellers, 0)::int,
    coalesce(ro.sh, 0)::int, coalesce(ro.wfh, 0)::int, coalesce(ro.lv, 0)::int, coalesce(rc.ok, 0)::int, coalesce(rc.n, 0)::int,
    coalesce(pl.on_plan, 0), coalesce(pl.planned, 0), coalesce(staff.n, 0)::int, bc.o::bigint
  from d left join staff on staff.dd = d.dd left join pd on pd.work_date = d.dd left join bc on bc.work_date = d.dd left join ro on ro.work_date = d.dd
    left join rc on rc.work_date = d.dd left join pl on pl.work_date = d.dd
  order by d.dd;
$$;

-- per page: demand, conversion, risk
drop function if exists public.report_page_metrics(date, date);
drop function if exists public.report_page_metrics(date, date, text);
-- p_team: only pages the team sold on or was assigned to; BC numbers (sales, admins, top admin) count the team only.
-- Page-report numbers (leads, orders, page sales) are always the whole page.
create or replace function public.report_page_metrics(p_from date, p_to date, p_team text default null)
returns table (page_id uuid, page_name text, team text, days int, leads bigint, inbox bigint, comment bigint, orders bigint, fb_sales numeric,
  close_rate numeric, avg_order numeric, sales_per_lead numeric, bc_sales numeric, admins int, top_admin text, top_share numeric,
  volatility numeric, leads_last7 bigint, leads_prev7 bigint, jst_name text, h1_daily numeric, h2_daily numeric)
language sql stable security invoker set search_path = public as $$
  with pd as (
    select d.page_id, d.work_date, sum(d.leads) leads, sum(d.inbox) inbox, sum(d.comment) comment, sum(d.orders) orders, sum(d.sales) sales
    from public.page_daily d where d.page_id is not null and d.work_date between p_from and p_to group by 1, 2
  ), agg as (
    select pd.page_id, count(*) days, sum(pd.leads) leads, sum(pd.inbox) inbox, sum(pd.comment) comment, sum(pd.orders) orders, sum(pd.sales) sales,
      stddev_pop(pd.sales) sd, avg(pd.sales) av,
      sum(pd.leads) filter (where pd.work_date > p_to - 7) l7, sum(pd.leads) filter (where pd.work_date <= p_to - 7 and pd.work_date > p_to - 14) p7,
      sum(pd.sales) filter (where pd.work_date <= p_from + (p_to - p_from) / 2) s1, sum(pd.sales) filter (where pd.work_date > p_from + (p_to - p_from) / 2) s2
    from pd group by 1
  ), dd as (   -- days that have page data in each half (the same divisor for every page)
    select count(distinct work_date) filter (where work_date <= p_from + (p_to - p_from) / 2) d1,
           count(distinct work_date) filter (where work_date > p_from + (p_to - p_from) / 2) d2
    from public.page_daily where work_date between p_from and p_to
  ), bc as (
    select s.page_id, s.employee_id, sum(s.sales) s from public.sales_bc s
    where s.work_date between p_from and p_to and s.page_id is not null and s.employee_id is not null
      and (p_team is null or s.employee_id in (select id from public.employees where team = p_team))
    group by 1, 2
  ), bcp as (
    select page_id, sum(s) total, count(*) filter (where s > 0) admins from bc group by 1
  ), top as (
    select distinct on (bc.page_id) bc.page_id, bc.employee_id, bc.s from bc order by bc.page_id, bc.s desc
  )
  select p.id, p.name, p.team, coalesce(agg.days, 0)::int, coalesce(agg.leads, 0)::bigint, coalesce(agg.inbox, 0)::bigint, coalesce(agg.comment, 0)::bigint,
    coalesce(agg.orders, 0)::bigint, coalesce(agg.sales, 0),
    round(100 * agg.orders / nullif(agg.leads, 0), 1), round(agg.sales / nullif(agg.orders, 0), 2), round(agg.sales / nullif(agg.leads, 0), 2),
    coalesce(bcp.total, 0), coalesce(bcp.admins, 0)::int, e.nickname, round(100 * top.s / nullif(bcp.total, 0), 1),
    round(agg.sd / nullif(agg.av, 0), 2), coalesce(agg.l7, 0)::bigint, coalesce(agg.p7, 0)::bigint,
    p.jst_name, round(coalesce(agg.s1, 0) / nullif(dd.d1, 0), 2), round(coalesce(agg.s2, 0) / nullif(dd.d2, 0), 2)
  from public.pages p cross join dd
  left join agg on agg.page_id = p.id
  left join bcp on bcp.page_id = p.id
  left join top on top.page_id = p.id
  left join public.employees e on e.id = top.employee_id
  where (p_team is null and (agg.page_id is not null or bcp.page_id is not null))
     or (p_team is not null and (bcp.page_id is not null or p.id in (
          select a.page_id from public.page_assignments a join public.employees e on e.id = a.employee_id
          where e.team = p_team and a.work_date between p_from and p_to)))
  order by 9 desc;
$$;

-- per person per day (BC sales, estimated leads / orders, pages sold on) for trends, consistency and the heatmap
drop function if exists public.dash_person_daily(date, date, text);
create or replace function public.dash_person_daily(p_from date, p_to date, p_team text default null)
returns table (work_date date, employee_id uuid, bc_sales numeric, pages int, est_leads numeric, est_orders numeric, bc_orders bigint)
language sql stable security invoker set search_path = public as $$
  with emp as (select id from public.employees where p_team is null or team = p_team),
  s as (select s.work_date, s.employee_id, sum(s.sales) v, count(distinct s.page_id) filter (where s.sales <> 0) pg, sum(s.orders) o
        from public.sales_bc s where s.work_date between p_from and p_to and s.employee_id in (select id from emp) group by 1, 2),
  l as (select x.work_date, x.employee_id, sum(x.est_leads) el, sum(x.est_orders) eo
        from public.person_page_days(p_from, p_to) x where x.employee_id in (select id from emp) group by 1, 2)
  select coalesce(s.work_date, l.work_date), coalesce(s.employee_id, l.employee_id), coalesce(s.v, 0), coalesce(s.pg, 0)::int,
    round(coalesce(l.el, 0), 2), round(coalesce(l.eo, 0), 2), s.o::bigint
  from s full join l on l.work_date = s.work_date and l.employee_id = s.employee_id;
$$;

-- month by month up to p_to's month: page report and BC totals, plus each month's daily cumulative BC sales
drop function if exists public.dash_monthly(date, int, text);
create or replace function public.dash_monthly(p_to date, p_months int default 6, p_team text default null)
returns table (month date, fb_sales numeric, bc_sales numeric, leads bigint, orders bigint, fb_days int, bc_days int, sellers int, bc_orders bigint, bc_sales_with_orders numeric)
language sql stable security invoker set search_path = public as $$
  with r as (select (date_trunc('month', p_to) - make_interval(months => p_months - 1))::date f, (date_trunc('month', p_to) + interval '1 month - 1 day')::date t),
  emp as (select id from public.employees where p_team is null or team = p_team),
  m as (select generate_series(r.f, r.t, interval '1 month')::date mm from r),
  pd as (select date_trunc('month', work_date)::date mm, sum(sales) s, sum(leads) l, sum(orders) o, count(distinct work_date) d
         from public.page_daily, r where work_date between r.f and r.t group by 1),
  bc as (select date_trunc('month', work_date)::date mm, sum(sales) s, count(distinct work_date) d, count(distinct employee_id) filter (where sales <> 0) n,
           sum(orders) o, sum(sales) filter (where orders is not null) so
         from public.sales_bc, r where work_date between r.f and r.t and employee_id in (select id from emp) group by 1)
  select m.mm, coalesce(pd.s, 0), coalesce(bc.s, 0), coalesce(pd.l, 0)::bigint, coalesce(pd.o, 0)::bigint, coalesce(pd.d, 0)::int, coalesce(bc.d, 0)::int, coalesce(bc.n, 0)::int, bc.o::bigint, bc.so
  from m left join pd on pd.mm = m.mm left join bc on bc.mm = m.mm order by 1;
$$;

create or replace function public.dash_month_days(p_to date, p_team text default null)
returns table (month date, day int, bc_sales numeric, fb_sales numeric)
language sql stable security invoker set search_path = public as $$
  with r as (select (date_trunc('month', p_to) - interval '1 month')::date f, (date_trunc('month', p_to) + interval '1 month - 1 day')::date t),
  emp as (select id from public.employees where p_team is null or team = p_team),
  bc as (select work_date, sum(sales) s from public.sales_bc, r where work_date between r.f and r.t and employee_id in (select id from emp) group by 1),
  pd as (select work_date, sum(sales) s from public.page_daily, r where work_date between r.f and r.t group by 1)
  select date_trunc('month', coalesce(bc.work_date, pd.work_date))::date, extract(day from coalesce(bc.work_date, pd.work_date))::int, coalesce(bc.s, 0), coalesce(pd.s, 0)
  from bc full join pd on pd.work_date = bc.work_date order by 1, 2;
$$;

-- ---- รายงานเชิงลึก (one person / page / shift, or a few side by side), day by day ----
drop function if exists public.deep_person(date, date, uuid[]);
create or replace function public.deep_person(p_from date, p_to date, p_ids uuid[])
returns table (work_date date, employee_id uuid, bc_sales numeric, bc_orders bigint, est_leads numeric, est_orders numeric,
  hourly_leads numeric, shift_code text, work_mode text, leave_code text, pages int)
language sql stable security invoker set search_path = public as $$
  with ppd as (select * from public.person_page_days(p_from, p_to) x where x.employee_id = any(p_ids)),
  l as (select x.work_date, x.employee_id, sum(x.est_leads) el, sum(x.est_orders) eo, sum(x.est_leads) filter (where x.lead_basis = 'hourly') hl
        from ppd x group by 1, 2),
  s as (select s.work_date, s.employee_id, sum(s.sales) v, sum(s.orders) o, count(s.orders) oc, count(distinct s.page_id) filter (where s.sales <> 0) pg
        from public.sales_bc s where s.employee_id = any(p_ids) and s.work_date between p_from and p_to group by 1, 2),
  r as (select r.work_date, r.employee_id, r.shift_code, r.work_mode, r.leave_code from public.roster r
        where r.employee_id = any(p_ids) and r.work_date between p_from and p_to),
  k as (select s.work_date, s.employee_id from s union select l.work_date, l.employee_id from l union select r.work_date, r.employee_id from r)
  select k.work_date, k.employee_id, coalesce(s.v, 0), case when s.oc > 0 then s.o end, round(coalesce(l.el, 0), 2), round(coalesce(l.eo, 0), 2),
    round(coalesce(l.hl, 0), 2), r.shift_code, r.work_mode, r.leave_code, coalesce(s.pg, 0)::int
  from k left join s on s.work_date = k.work_date and s.employee_id = k.employee_id
  left join l on l.work_date = k.work_date and l.employee_id = k.employee_id
  left join r on r.work_date = k.work_date and r.employee_id = k.employee_id
  order by 1, 2;
$$;

drop function if exists public.deep_page(date, date, uuid[]);
create or replace function public.deep_page(p_from date, p_to date, p_ids uuid[])
returns table (work_date date, page_id uuid, leads bigint, inbox bigint, comment bigint, orders bigint, fb_sales numeric,
  bc_sales numeric, bc_orders bigint, admins int, hourly boolean)
language sql stable security invoker set search_path = public as $$
  with d as (select d.work_date, d.page_id, sum(d.leads) l, sum(d.inbox) i, sum(d.comment) c, sum(d.orders) o, sum(d.sales) v
             from public.page_daily d where d.page_id = any(p_ids) and d.work_date between p_from and p_to group by 1, 2),
  b as (select s.work_date, s.page_id, sum(s.sales) v, sum(s.orders) o, count(s.orders) oc, count(distinct s.employee_id) filter (where s.sales <> 0) n
        from public.sales_bc s where s.page_id = any(p_ids) and s.work_date between p_from and p_to group by 1, 2),
  h as (select distinct h.work_date, h.page_id from public.page_hourly h where h.page_id = any(p_ids) and h.work_date between p_from and p_to),
  k as (select d.work_date, d.page_id from d union select b.work_date, b.page_id from b)
  select k.work_date, k.page_id, coalesce(d.l, 0)::bigint, coalesce(d.i, 0)::bigint, coalesce(d.c, 0)::bigint, coalesce(d.o, 0)::bigint, coalesce(d.v, 0),
    coalesce(b.v, 0), case when b.oc > 0 then b.o end::bigint, coalesce(b.n, 0)::int, h.page_id is not null
  from k left join d on d.work_date = k.work_date and d.page_id = k.page_id
  left join b on b.work_date = k.work_date and b.page_id = k.page_id
  left join h on h.work_date = k.work_date and h.page_id = k.page_id
  order by 1, 2;
$$;

-- shifts: one row per day x shift (people on it, their BC sales / orders and lead shares)
drop function if exists public.deep_shift(date, date, text[], text);
create or replace function public.deep_shift(p_from date, p_to date, p_codes text[], p_team text default null)
returns table (work_date date, shift_code text, person_days int, wfh_days int, bc_sales numeric, bc_orders bigint, order_known_days int,
  est_leads numeric, est_orders numeric, hourly_leads numeric)
language sql stable security invoker set search_path = public as $$
  with r as (select r.work_date, r.employee_id, r.shift_code, coalesce(r.work_mode, 'OFFICE') wm from public.roster r
             join public.employees e on e.id = r.employee_id
             where r.shift_code = any(p_codes) and r.work_date between p_from and p_to and (p_team is null or e.team = p_team)),
  s as (select s.work_date, s.employee_id, sum(s.sales) v, sum(s.orders) o, count(s.orders) oc from public.sales_bc s
        where s.work_date between p_from and p_to and s.employee_id in (select employee_id from r) group by 1, 2),
  l as (select x.work_date, x.employee_id, sum(x.est_leads) el, sum(x.est_orders) eo, sum(x.est_leads) filter (where x.lead_basis = 'hourly') hl
        from public.person_page_days(p_from, p_to) x where x.employee_id in (select employee_id from r) group by 1, 2)
  select r.work_date, r.shift_code, count(*)::int, count(*) filter (where r.wm = 'WFH')::int, coalesce(sum(s.v), 0),
    sum(s.o) filter (where s.oc > 0)::bigint, count(*) filter (where s.oc > 0)::int,
    round(coalesce(sum(l.el), 0), 2), round(coalesce(sum(l.eo), 0), 2), round(coalesce(sum(l.hl), 0), 2)
  from r left join s on s.work_date = r.work_date and s.employee_id = r.employee_id
  left join l on l.work_date = r.work_date and l.employee_id = r.employee_id
  group by 1, 2 order by 1, 2;
$$;

-- people ranked within one shift (only their days on that shift)
drop function if exists public.deep_shift_people(date, date, text, text);
create or replace function public.deep_shift_people(p_from date, p_to date, p_code text, p_team text default null)
returns table (employee_id uuid, emp_code text, nickname text, team text, days int, wfh_days int, bc_sales numeric, bc_orders bigint,
  est_leads numeric, est_orders numeric)
language sql stable security invoker set search_path = public as $$
  with r as (select r.work_date, r.employee_id, coalesce(r.work_mode, 'OFFICE') wm from public.roster r
             join public.employees e on e.id = r.employee_id
             where r.shift_code = p_code and r.work_date between p_from and p_to and (p_team is null or e.team = p_team)),
  s as (select s.work_date, s.employee_id, sum(s.sales) v, sum(s.orders) o from public.sales_bc s
        where s.work_date between p_from and p_to and s.employee_id in (select employee_id from r) group by 1, 2),
  l as (select x.work_date, x.employee_id, sum(x.est_leads) el, sum(x.est_orders) eo
        from public.person_page_days(p_from, p_to) x where x.employee_id in (select employee_id from r) group by 1, 2)
  select e.id, e.emp_code, e.nickname, e.team, count(*)::int, count(*) filter (where r.wm = 'WFH')::int, coalesce(sum(s.v), 0), sum(s.o)::bigint,
    round(coalesce(sum(l.el), 0), 1), round(coalesce(sum(l.eo), 0), 1)
  from r join public.employees e on e.id = r.employee_id
  left join s on s.work_date = r.work_date and s.employee_id = r.employee_id
  left join l on l.work_date = r.work_date and l.employee_id = r.employee_id
  group by 1, 2, 3, 4 order by 7 desc;
$$;

-- leads by hour of day (only days with hourly data) vs people on shift in that hour
drop function if exists public.lead_hours(date, date, text);
create or replace function public.lead_hours(p_from date, p_to date, p_team text default null)
returns table (hour int, leads bigint, leads_per_day numeric, staff_per_day numeric, days int)
language sql stable security invoker set search_path = public as $$
  with hd as (select distinct h.work_date from public.page_hourly h where h.work_date between p_from and p_to),
  n as (select count(*) c from hd),
  h as (select h.hour, sum(h.leads) l from public.page_hourly h where h.work_date in (select work_date from hd) group by 1),
  st as (select gs.h, count(*) c
         from public.roster r join public.shift_types t on t.code = r.shift_code
         join public.employees e on e.id = r.employee_id and (p_team is null or e.team = p_team)
         cross join generate_series(0, 23) gs(h)
         where r.work_date in (select work_date from hd)
           and gs.h >= extract(hour from t.start_time)
           and gs.h < case when t.end_time = '00:00'::time or t.end_time <= t.start_time then 24 else extract(hour from t.end_time) + case when extract(minute from t.end_time) > 0 then 1 else 0 end end
         group by 1)
  select gs.h, coalesce(h.l, 0)::bigint, round(coalesce(h.l, 0)::numeric / nullif(n.c, 0), 1), round(coalesce(st.c, 0)::numeric / nullif(n.c, 0), 1), n.c::int
  from generate_series(0, 23) gs(h) cross join n left join h on h.hour = gs.h left join st on st.h = gs.h order by 1;
$$;

-- WFH vs Onsite compared only within the same shift (person-days with a shift)
drop function if exists public.report_work_mode(date, date);
drop function if exists public.report_work_mode(date, date, text);
create or replace function public.report_work_mode(p_from date, p_to date, p_team text default null)
returns table (shift_code text, work_mode text, person_days int, bc_sales numeric, sales_per_day numeric, est_leads numeric, sales_per_lead numeric)
language sql stable security invoker set search_path = public as $$
  with pdays as (
    select r.work_date, r.employee_id, r.shift_code, coalesce(r.work_mode, 'OFFICE') wm from public.roster r
    where r.shift_code is not null and r.work_date between p_from and p_to
      and (p_team is null or r.employee_id in (select id from public.employees where team = p_team))
  ), s as (
    select work_date, employee_id, sum(sales) s from public.sales_bc where work_date between p_from and p_to and employee_id is not null group by 1, 2
  ), l as (
    select work_date, employee_id, sum(est_leads) l from public.person_page_days(p_from, p_to) group by 1, 2
  )
  select d.shift_code, d.wm, count(*)::int, coalesce(sum(s.s), 0), round(coalesce(sum(s.s), 0) / count(*), 2),
    round(coalesce(sum(l.l), 0), 1), round(sum(s.s) filter (where l.l > 0) / nullif(sum(l.l), 0), 2)
  from pdays d left join s on s.work_date = d.work_date and s.employee_id = d.employee_id
  left join l on l.work_date = d.work_date and l.employee_id = d.employee_id
  group by 1, 2 order by 1, 2;
$$;

-- ===========================================================================
-- Automatic page assignment: settings, formulas, page-grade locks, runs.
-- The assignment itself is computed in the browser (src/lib/autoAssign.js) from
-- the statistics below; the database stores settings and what was saved.
-- ===========================================================================
-- pages that must always have at least N admins per day (1 = normal)
alter table public.pages add column if not exists min_admins int not null default 1;

-- grading / capacity / misc settings: Supervisors (managePages) and up
create table if not exists public.assign_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by text
);
select public.apply_std_policies('assign_settings', 'managePages');
-- every change is kept (who / when / from what to what)
create table if not exists public.assign_settings_log (
  id bigint generated always as identity primary key,
  key text not null,
  old_value jsonb,
  new_value jsonb,
  changed_by text,
  changed_at timestamptz not null default now()
);
alter table public.assign_settings_log enable row level security;
grant select on public.assign_settings_log to authenticated;
drop policy if exists assign_settings_log_select on public.assign_settings_log;
create policy assign_settings_log_select on public.assign_settings_log for select using ((select public.is_active_user()));
create or replace function public.log_assign_setting()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if TG_OP = 'UPDATE' and old.value is not distinct from new.value then return null; end if;
  insert into public.assign_settings_log (key, old_value, new_value, changed_by)
  values (new.key, case when TG_OP = 'UPDATE' then old.value end, new.value,
          coalesce(new.updated_by, (select email from public.profiles where id = auth.uid())));
  return null;
end; $$;
drop trigger if exists log_assign_settings on public.assign_settings;
create trigger log_assign_settings after insert or update on public.assign_settings
  for each row execute function public.log_assign_setting();

-- saved mixed formulas (weights + conditions), Supervisors and up
create table if not exists public.assign_formulas (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  note text,
  params jsonb not null,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select public.apply_std_policies('assign_formulas', 'managePages');

-- grade fixed by hand for a page (overrides the computed grade)
create table if not exists public.page_grade_locks (
  page_id uuid primary key references public.pages(id) on delete cascade,
  grade text not null,
  note text,
  locked_by text,
  locked_at timestamptz not null default now()
);
select public.apply_std_policies('page_grade_locks', 'managePages');

-- each saved automatic / formula plan, with its forecast, to compare with what really happened
create table if not exists public.assign_runs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by text,
  date_from date not null,
  date_to date not null,
  team text,
  mode text not null,             -- logic | formula | manual
  method text,                    -- logic key or formula name
  params jsonb,
  pages uuid[] not null default '{}',
  forecast jsonb,
  rows_count int
);
select public.apply_std_policies('assign_runs', 'managePages');
create index if not exists idx_assign_runs_dates on public.assign_runs(date_from, date_to);
alter table public.page_assignments add column if not exists run_id uuid references public.assign_runs(id) on delete set null;

-- per page over a window: totals the page grade is computed from (+ the window just before, for growth)
drop function if exists public.page_stats(date, date);
create or replace function public.page_stats(p_from date, p_to date)
returns table (page_id uuid, days int, leads bigint, sales numeric, orders bigint, order_leads bigint, order_sales numeric,
  sale_days int, sd_sales numeric, prev_days int, prev_sales numeric)
language sql stable security invoker set search_path = public as $$
  with pf as (select p_from - (p_to - p_from + 1) f, p_from - 1 t),
  pd as (select d.page_id, d.work_date, sum(d.leads) l from public.page_daily d, pf
         where d.page_id is not null and d.work_date between pf.f and p_to group by 1, 2),
  b as (select s.page_id, s.work_date, sum(s.sales) s, sum(s.orders) o, count(s.orders) oc from public.sales_bc s, pf
        where s.page_id is not null and s.work_date between pf.f and p_to group by 1, 2),
  k as (select coalesce(pd.page_id, b.page_id) page_id, coalesce(pd.work_date, b.work_date) wd, coalesce(pd.l, 0) l, coalesce(b.s, 0) s,
          case when b.oc > 0 then b.o end o
        from pd full join b on b.page_id = pd.page_id and b.work_date = pd.work_date)
  select k.page_id,
    count(*) filter (where k.wd >= p_from)::int,
    coalesce(sum(k.l) filter (where k.wd >= p_from), 0)::bigint,
    coalesce(sum(k.s) filter (where k.wd >= p_from), 0),
    coalesce(sum(k.o) filter (where k.wd >= p_from), 0)::bigint,
    coalesce(sum(k.l) filter (where k.wd >= p_from and k.o is not null), 0)::bigint,
    coalesce(sum(k.s) filter (where k.wd >= p_from and k.o is not null), 0),
    count(*) filter (where k.wd >= p_from and k.s > 0)::int,
    round(coalesce(stddev_pop(k.s) filter (where k.wd >= p_from), 0), 2),
    count(*) filter (where k.wd < p_from)::int,
    coalesce(sum(k.s) filter (where k.wd < p_from), 0)
  from k group by 1;
$$;

-- per admin x page over a window (lead shares as in the reports)
drop function if exists public.person_page_perf(date, date);
create or replace function public.person_page_perf(p_from date, p_to date)
returns table (employee_id uuid, page_id uuid, days int, est_leads numeric, est_orders numeric, bc_sales numeric)
language sql stable security invoker set search_path = public as $$
  select x.employee_id, x.page_id, count(*)::int, round(sum(x.est_leads), 2), round(sum(x.est_orders), 2), sum(x.bc_sales)
  from public.person_page_days(p_from, p_to) x group by 1, 2;
$$;

-- per admin x day: leads received vs orders / sales (capacity: where more leads stop adding orders)
drop function if exists public.capacity_points(date, date);
create or replace function public.capacity_points(p_from date, p_to date)
returns table (work_date date, employee_id uuid, leads numeric, orders numeric, sales numeric)
language sql stable security invoker set search_path = public as $$
  select x.work_date, x.employee_id, round(sum(x.est_leads), 2), round(sum(x.est_orders), 2), sum(x.bc_sales)
  from public.person_page_days(p_from, p_to) x group by 1, 2 having sum(x.est_leads) > 0;
$$;

-- everything per admin x page and per admin x day that the auto-assign needs, in ONE call:
-- the lead-share calculation runs once (it is the slow part) and the result is sent compactly
-- (ids listed once, rows as arrays), instead of being re-run for every 1000-row page of two big lists.
create or replace function public.assign_bundle(p_from date, p_to date, p_cap_from date, p_cap_to date)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare r jsonb;
begin
  with ppd as materialized (
    select * from public.person_page_days(least(p_from, p_cap_from), greatest(p_to, p_cap_to))
  ), perf as (
    select employee_id, page_id, count(*)::int days, round(sum(est_leads), 2) l, round(sum(est_orders), 2) o, sum(bc_sales) s
    from ppd where work_date between p_from and p_to group by 1, 2
  ), cap as (
    select work_date, employee_id, round(sum(est_leads), 2) l, round(sum(est_orders), 2) o, sum(bc_sales) s
    from ppd where work_date between p_cap_from and p_cap_to group by 1, 2 having sum(est_leads) > 0
  ), emps as (
    select employee_id, (row_number() over (order by employee_id) - 1)::int i from (select employee_id from perf union select employee_id from cap) x
  ), pgs as (
    select page_id, (row_number() over (order by page_id) - 1)::int i from (select distinct page_id from perf) x
  )
  select jsonb_build_object(
    'emps', coalesce((select jsonb_agg(employee_id order by i) from emps), '[]'::jsonb),
    'pages', coalesce((select jsonb_agg(page_id order by i) from pgs), '[]'::jsonb),
    'perf', coalesce((select jsonb_agg(jsonb_build_array(e.i, g.i, perf.days, perf.l, perf.o, perf.s)) from perf join emps e using (employee_id) join pgs g using (page_id)), '[]'::jsonb),
    'cap', coalesce((select jsonb_agg(jsonb_build_array(cap.work_date, e.i, cap.l, cap.o, cap.s) order by cap.work_date) from cap join emps e using (employee_id)), '[]'::jsonb)
  ) into r;
  return r;
end; $$;

-- saved plans overlapping a date range, with what really happened on their pages and days
drop function if exists public.assign_run_results(date, date);
create or replace function public.assign_run_results(p_from date, p_to date)
returns table (id uuid, created_at timestamptz, created_by text, date_from date, date_to date, team text, mode text, method text,
  forecast jsonb, rows_count int, pages int, data_days int, actual_sales numeric, actual_orders bigint, replaced boolean)
language sql stable security invoker set search_path = public as $$
  select r.id, r.created_at, r.created_by, r.date_from, r.date_to, r.team, r.mode, r.method, r.forecast, r.rows_count, cardinality(r.pages),
    (select count(distinct s.work_date) from public.sales_bc s where s.work_date between r.date_from and r.date_to)::int,
    (select coalesce(sum(s.sales), 0) from public.sales_bc s where s.work_date between r.date_from and r.date_to and s.page_id = any(r.pages)),
    (select sum(s.orders) from public.sales_bc s where s.work_date between r.date_from and r.date_to and s.page_id = any(r.pages))::bigint,
    exists (select 1 from public.assign_runs n where n.created_at > r.created_at and n.date_from <= r.date_to and n.date_to >= r.date_from and n.pages && r.pages)
  from public.assign_runs r
  where r.date_from <= p_to and r.date_to >= p_from
  order by r.created_at desc;
$$;

-- which basic logics may be used (admins only): app_settings 'assign_logics' = {"balance":true,...}
insert into public.app_settings (key, value) values ('assign_logics', '{"balance":true,"perf":true,"rank":true,"fit":true,"cont":true}'::jsonb)
on conflict (key) do nothing;

-- ===========================================================================
-- Staff self-service: accounts made by the admin (username = employee code),
-- staff see only their own data (my_* functions), leave / shift-swap requests.
-- ===========================================================================
create extension if not exists pgcrypto;   -- Supabase already has it (schema "extensions")
insert into public.roles (code, name, description, permissions, sort_order) values
  ('STAFF', 'พนักงาน (ดูของตัวเอง)', 'เห็นเฉพาะยอดขาย กะ และเพจของตัวเอง · ยื่นขอลา / สลับกะได้ · แก้ไขข้อมูลอื่นไม่ได้',
   '{"manageEmployees": false, "manageRoster": false, "managePages": false, "manageSales": false, "manageUsers": false}', 9)
on conflict (code) do nothing;
alter table public.profiles add column if not exists employee_id uuid references public.employees(id) on delete set null;
create unique index if not exists idx_profiles_employee on public.profiles(employee_id) where employee_id is not null;
alter table public.profiles add column if not exists must_change_password boolean not null default false;
insert into public.app_settings (key, value) values ('force_password_change', 'false'::jsonb) on conflict (key) do nothing;

-- username A_0001 -> login e-mail a_0001@salechat.staff (never a real mailbox)
create or replace function public.staff_email(p_code text)
returns text language sql immutable as $$
  select lower(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9_.-]', '', 'g')) || '@salechat.staff';
$$;

-- the employee behind the signed-in staff account (null for everyone else)
create or replace function public.my_employee()
returns uuid language plpgsql stable security definer set search_path = public as $$
begin
  return (select employee_id from public.profiles where id = auth.uid() and active and role = 'STAFF');
end; $$;

-- low level: a confirmed e-mail/password user in Supabase Auth. Not callable from the app.
create or replace function public._create_auth_user(p_email text, p_hash text, p_name text, p_role text)
returns uuid language plpgsql security definer set search_path = public, extensions, auth as $$
declare uid uuid := gen_random_uuid(); em text := lower(p_email);
begin
  if exists (select 1 from auth.users where lower(email) = em) then raise exception 'มีบัญชี % อยู่แล้ว', em; end if;
  insert into public.user_invites (email, display_name, role) values (em, p_name, p_role)
    on conflict (email) do update set display_name = excluded.display_name, role = excluded.role;
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change, email_change_token_new, email_change_token_current,
      phone_change, phone_change_token, reauthentication_token, is_sso_user, is_anonymous)
  values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', em, p_hash, now(),
      '{"provider":"email","providers":["email"]}'::jsonb, jsonb_build_object('display_name', p_name), now(), now(),
      '', '', '', '', '', '', '', '', false, false);
  insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), uid, uid::text, 'email',
      jsonb_build_object('sub', uid::text, 'email', em, 'email_verified', true, 'phone_verified', false), now(), now(), now());
  return uid;
end; $$;
revoke all on function public._create_auth_user(text, text, text, text) from public;
do $$ begin execute 'revoke all on function public._create_auth_user(text, text, text, text) from authenticated, anon'; exception when undefined_object then null; end $$;

create or replace function public._force_pw()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select value::text = 'true' from public.app_settings where key = 'force_password_change'), false);
$$;

-- admin: account for an employee (username = employee code)
create or replace function public.admin_create_staff(p_emp uuid, p_password text)
returns text language plpgsql security definer set search_path = public, extensions, auth as $$
declare e public.employees%rowtype; uid uuid;
begin
  if not public.has_perm('manageUsers') then raise exception 'permission denied: not an admin'; end if;
  if length(coalesce(p_password, '')) < 8 then raise exception 'รหัสผ่านต้องยาวอย่างน้อย 8 ตัวอักษร'; end if;
  select * into e from public.employees where id = p_emp;
  if e.id is null or coalesce(e.emp_code, '') = '' then raise exception 'ไม่พบพนักงาน หรือพนักงานยังไม่มีรหัส'; end if;
  if exists (select 1 from public.profiles where employee_id = p_emp) then raise exception '% มีบัญชีอยู่แล้ว', e.emp_code; end if;
  uid := public._create_auth_user(public.staff_email(e.emp_code), crypt(p_password, gen_salt('bf', 10)),
           trim(coalesce(e.nickname, '') || ' (' || e.emp_code || ')'), 'STAFF');
  update public.profiles set employee_id = p_emp, must_change_password = public._force_pw() where id = uid;
  return e.emp_code;
end; $$;

create or replace function public.admin_set_password(p_user uuid, p_password text)
returns void language plpgsql security definer set search_path = public, extensions, auth as $$
begin
  if not public.has_perm('manageUsers') then raise exception 'permission denied: not an admin'; end if;
  if length(coalesce(p_password, '')) < 8 then raise exception 'รหัสผ่านต้องยาวอย่างน้อย 8 ตัวอักษร'; end if;
  update auth.users set encrypted_password = crypt(p_password, gen_salt('bf', 10)), updated_at = now() where id = p_user;
  if not found then raise exception 'ไม่พบบัญชีนี้'; end if;
  update public.profiles set must_change_password = public._force_pw() where id = p_user;
end; $$;

create or replace function public.admin_delete_user(p_user uuid)
returns void language plpgsql security definer set search_path = public, auth as $$
begin
  if not public.has_perm('manageUsers') then raise exception 'permission denied: not an admin'; end if;
  if p_user = auth.uid() then raise exception 'ลบบัญชีของตัวเองไม่ได้'; end if;
  if (select coalesce((permissions ->> 'manageUsers')::boolean, false) from public.profiles where id = p_user)
     and (select count(*) from public.profiles where active and coalesce((permissions ->> 'manageUsers')::boolean, false)) <= 1 then
    raise exception 'cannot remove the last remaining admin';
  end if;
  delete from auth.users where id = p_user;          -- profile goes with it (on delete cascade)
  delete from public.profiles where id = p_user;
end; $$;

create or replace function public.admin_link_employee(p_user uuid, p_emp uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm('manageUsers') then raise exception 'permission denied: not an admin'; end if;
  update public.profiles set employee_id = p_emp where id = p_user;
end; $$;

-- after the user changed their own password
create or replace function public.password_changed()
returns void language sql security definer set search_path = public as $$
  update public.profiles set must_change_password = false where id = auth.uid();
$$;

-- ---------------------------------------------------------------- staff data: only their own
create or replace function public.my_info()
returns table (employee_id uuid, emp_code text, nickname text, full_name text, team text, team_name text, must_change_password boolean)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  return query select e.id, e.emp_code, e.nickname, trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')), e.team, t.name,
    (select p.must_change_password from public.profiles p where p.id = auth.uid())
  from public.employees e left join public.teams t on t.code = e.team where e.id = me;
end; $$;

-- per day: own sales / orders / estimated leads, shift, leave, and the team's median conversion that day
create or replace function public.my_daily(p_from date, p_to date)
returns table (work_date date, bc_sales numeric, bc_orders bigint, est_leads numeric, est_orders numeric, hourly_leads numeric,
  shift_code text, work_mode text, leave_code text, pages int, team_median_conv numeric)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); tm text;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if p_to - p_from > 92 then raise exception 'เลือกช่วงได้ไม่เกิน 3 เดือน'; end if;
  select team into tm from public.employees where id = me;
  return query
  with t as (select d.work_date, percentile_cont(0.5) within group (order by d.est_orders / d.est_leads) m
             from public.dash_person_daily(p_from, p_to, tm) d where d.est_leads > 0 group by 1)
  select x.work_date, x.bc_sales, x.bc_orders, x.est_leads, x.est_orders, x.hourly_leads, x.shift_code, x.work_mode, x.leave_code, x.pages,
         round(t.m::numeric, 4)
  from public.deep_person(p_from, p_to, array[me]) x left join t on t.work_date = x.work_date
  order by 1;
end; $$;

-- first day this employee has any data (sales or roster) — the start of their all-time performance summary
create or replace function public.my_first_date()
returns date language sql stable security definer set search_path = public as $$
  select least((select min(work_date) from public.sales_bc where employee_id = public.my_employee()),
               (select min(work_date) from public.roster where employee_id = public.my_employee()))
  where public.my_employee() is not null;
$$;

-- leave types (names + whether it is a regular day off) for the staff summaries
drop function if exists public.my_leave_types();
create or replace function public.my_leave_types()
returns table (code text, name text, color text, is_day_off boolean)
language sql stable security definer set search_path = public as $$
  select code, name, color, is_day_off from public.leave_types where public.my_employee() is not null and active and requestable order by sort_order, code;
$$;

-- own pages: close rate vs the page's average
create or replace function public.my_pages(p_from date, p_to date)
returns table (page_name text, days int, est_leads numeric, est_orders numeric, close_rate numeric, bc_sales numeric, page_close_rate numeric)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if p_to - p_from > 92 then raise exception 'เลือกช่วงได้ไม่เกิน 3 เดือน'; end if;
  return query select r.page_name, r.days, r.est_leads, r.est_orders, r.close_rate, r.bc_sales, r.page_close_rate
  from public.report_person_pages(p_from, p_to, me) r order by r.bc_sales desc nulls last;
end; $$;

-- own position in the team (no other names): sales, conversion, AOV
create or replace function public.my_rank(p_from date, p_to date)
returns table (people int, sales numeric, sales_rank int, team_median_sales numeric, orders numeric, aov numeric, aov_rank int, team_median_aov numeric,
  conv numeric, conv_rank int, team_median_conv numeric)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); tm text;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if p_to - p_from > 92 then raise exception 'เลือกช่วงได้ไม่เกิน 3 เดือน'; end if;
  select team into tm from public.employees where id = me;
  return query
  with d as (select x.employee_id e, sum(x.bc_sales) s, sum(x.bc_orders) o, sum(x.bc_sales) filter (where x.bc_orders is not null) so,
                    sum(x.est_leads) l, sum(x.est_orders) eo
             from public.dash_person_daily(p_from, p_to, tm) x group by 1 having sum(x.bc_sales) > 0),
  m as (select e, s, o, case when o > 0 then so / o end a, case when l > 0 then eo / l end c from d),
  r as (select m.*, rank() over (order by s desc) rs, rank() over (order by a desc nulls last) ra, rank() over (order by c desc nulls last) rc from m)
  select (select count(*) from m)::int, r.s, r.rs::int, (select percentile_cont(0.5) within group (order by s) from m)::numeric,
    r.o, round(r.a, 2), r.ra::int, round((select percentile_cont(0.5) within group (order by a) from m where a is not null)::numeric, 2),
    round(r.c, 4), r.rc::int, round((select percentile_cont(0.5) within group (order by c) from m where c is not null)::numeric, 4)
  from r where r.e = me;
end; $$;

-- own sales by month (last N months)
create or replace function public.my_monthly(p_to date, p_months int default 6)
returns table (month date, bc_sales numeric, bc_orders bigint, order_sales numeric, days int)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  return query select date_trunc('month', s.work_date)::date, sum(s.sales), sum(s.orders)::bigint, sum(s.sales) filter (where s.orders is not null),
    count(distinct s.work_date)::int
  from public.sales_bc s
  where s.employee_id = me and s.work_date > (date_trunc('month', p_to) - make_interval(months => least(greatest(p_months, 1), 12) - 1))::date - 1
    and s.work_date <= p_to
  group by 1 order by 1;
end; $$;

drop function if exists public.my_roster(date, date);
create or replace function public.my_roster(p_from date, p_to date)
returns table (work_date date, shift_code text, shift_name text, start_time time, end_time time, work_mode text, leave_code text, leave_name text, note text)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  return query select r.work_date, r.shift_code, st.name, st.start_time, st.end_time, r.work_mode, r.leave_code, lt.name, r.note
  from public.roster r left join public.shift_types st on st.code = r.shift_code left join public.leave_types lt on lt.code = r.leave_code
  where r.employee_id = me and r.work_date between p_from and p_to order by 1;
end; $$;

create or replace function public.my_assignments(p_from date, p_to date)
returns table (work_date date, page_name text, shift_code text, note text)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  return query select a.work_date, p.name, a.shift_code, a.note from public.page_assignments a join public.pages p on p.id = a.page_id
  where a.employee_id = me and a.work_date between p_from and p_to order by 1, 2;
end; $$;

-- team mates' names only (to pick who to swap with) — never their shifts
create or replace function public.my_team_names()
returns table (employee_id uuid, nickname text, emp_code text)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  return query select e.id, e.nickname, e.emp_code from public.employees e
  join public.employee_statuses s on s.name = e.status and s.is_active
  where e.team = (select team from public.employees where id = me) and e.id <> me order by e.emp_code;
end; $$;

-- ---------------------------------------------------------------- requests: leave / shift swap / day-off swap
-- swap   = same day, exchange my shift with a team mate's shift (date_from = swap_date)
-- dayoff = I work on date B (swap_date) where the mate is off, the mate works on date A (date_from) where I am off
-- swaps need the mate to agree first (partner_status), then a supervisor approves
create table if not exists public.staff_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  kind text not null check (kind in ('leave', 'swap')),
  date_from date not null,
  date_to date not null,
  leave_code text references public.leave_types(code) on update cascade,
  swap_with uuid references public.employees(id) on delete set null,
  swap_date date,
  reason text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by text,
  decided_at timestamptz,
  decision_note text,
  applied jsonb,
  created_at timestamptz not null default now()
);
select public.apply_std_policies('staff_requests', 'manageRoster');
create index if not exists idx_staff_requests_status on public.staff_requests(status, created_at);
alter table public.staff_requests drop constraint if exists staff_requests_kind_check;
alter table public.staff_requests add constraint staff_requests_kind_check check (kind in ('leave', 'swap', 'dayoff'));
alter table public.staff_requests add column if not exists partner_status text check (partner_status in ('pending', 'accepted', 'declined'));
alter table public.staff_requests add column if not exists partner_at timestamptz;
alter table public.staff_requests add column if not exists partner_note text;
update public.staff_requests set partner_status = 'pending' where kind in ('swap', 'dayoff') and status = 'pending' and partner_status is null;

-- one day of my team: who works which shift, who is off (names + shifts only, same team)
create or replace function public.my_day_people(p_date date)
returns table (employee_id uuid, nickname text, emp_code text, shift_code text, start_time time, end_time time, work_mode text, leave_code text, leave_name text, is_me boolean)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if p_date is null or p_date < current_date - 7 or p_date > current_date + 92 then raise exception 'เลือกวันที่ไม่เกิน 3 เดือนข้างหน้า'; end if;
  return query select e.id, e.nickname, e.emp_code, r.shift_code, st.start_time, st.end_time, r.work_mode, r.leave_code, lt.name, e.id = me
  from public.employees e
  join public.employee_statuses s on s.name = e.status and s.is_active
  left join public.roster r on r.employee_id = e.id and r.work_date = p_date
  left join public.shift_types st on st.code = r.shift_code
  left join public.leave_types lt on lt.code = r.leave_code
  where e.team = (select team from public.employees where id = me)
  order by r.shift_code nulls last, e.emp_code;
end; $$;

create or replace function public._works(p_emp uuid, p_date date) returns boolean language sql stable set search_path = public as $$
  select exists (select 1 from public.roster where employee_id = p_emp and work_date = p_date and shift_code is not null and leave_code is null);
$$;
revoke all on function public._works(uuid, date) from public, authenticated;

drop function if exists public.my_requests();
create or replace function public.my_requests()
returns table (id uuid, kind text, date_from date, date_to date, leave_code text, leave_name text, swap_with_name text, swap_date date,
  reason text, status text, decided_at timestamptz, decision_note text, created_at timestamptz, partner_status text, partner_note text)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  return query select r.id, r.kind, r.date_from, r.date_to, r.leave_code, lt.name, w.nickname, r.swap_date, r.reason, r.status,
    r.decided_at, r.decision_note, r.created_at, r.partner_status, r.partner_note
  from public.staff_requests r left join public.leave_types lt on lt.code = r.leave_code left join public.employees w on w.id = r.swap_with
  where r.employee_id = me order by r.created_at desc limit 100;
end; $$;

-- requests where a team mate asked me to swap
create or replace function public.my_incoming_requests()
returns table (id uuid, kind text, from_name text, from_code text, date_from date, swap_date date, my_now text, my_after text,
  reason text, status text, partner_status text, partner_at timestamptz, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  return query
  with x as (
    select r.*, e.nickname nk, e.emp_code ec from public.staff_requests r join public.employees e on e.id = r.employee_id
    where r.swap_with = me and r.kind in ('swap', 'dayoff') and (r.status = 'pending' or r.created_at > now() - interval '45 days'))
  select x.id, x.kind, x.nk, x.ec, x.date_from, x.swap_date,
    -- what I have now / what I would have after, on the day(s) involved
    case when x.kind = 'swap' then coalesce((select coalesce(r2.shift_code, r2.leave_code) from public.roster r2 where r2.employee_id = me and r2.work_date = x.date_from), 'ไม่มีกะ')
         else 'ทำงาน ' || to_char(x.date_from, 'DD/MM') || ' · หยุด ' || to_char(x.swap_date, 'DD/MM') end,
    case when x.kind = 'swap' then coalesce((select coalesce(r2.shift_code, r2.leave_code) from public.roster r2 where r2.employee_id = x.employee_id and r2.work_date = x.date_from), 'ไม่มีกะ')
         else 'หยุด ' || to_char(x.date_from, 'DD/MM') || ' · ทำงาน ' || to_char(x.swap_date, 'DD/MM') end,
    x.reason, x.status, x.partner_status, x.partner_at, x.created_at
  from x order by (x.status = 'pending') desc, x.created_at desc limit 50;
end; $$;

drop function if exists public.submit_request(text, date, date, text, uuid, date, text);
-- ---------------------------------------------------------------------------
-- TSM: กติกาวันหยุด (ตั้งค่าได้ ค่าเริ่มต้น = ไม่จำกัด)
-- รหัสที่ rule_exempt = true (ลาป่วย ลาคลอด ขาดงาน ฯลฯ) ไม่อยู่ภายใต้กติกา
-- ---------------------------------------------------------------------------

create table if not exists public.dayoff_rules (
  id int primary key default 1 check (id = 1),
  max_off_month int check (max_off_month is null or max_off_month >= 0),          -- วัน OFF สูงสุดต่อคนต่อเดือน
  max_away_team_day int check (max_away_team_day is null or max_away_team_day >= 0), -- หยุด/ลาพร้อมกันสูงสุดต่อทีมต่อวัน
  blocked_weekdays int[] not null default '{}',                                   -- 1 = จันทร์ ... 7 = อาทิตย์
  blocked_dates date[] not null default '{}',
  mode text not null default 'warn' check (mode in ('warn', 'block')),            -- ผิดกติกา: แค่เตือน / ไม่ให้ยื่น
  updated_at timestamptz not null default now()
);
select public.apply_std_policies('dayoff_rules', 'manageRoster');
insert into public.dayoff_rules (id) values (1) on conflict (id) do nothing;
alter table public.staff_requests add column if not exists rule_warnings text[];

-- what would break if p_emp stops working on p_dates with p_code; p_freed = dates p_emp goes back to work in the same request
create or replace function public._rule_issues(p_emp uuid, p_dates date[], p_code text, p_freed date[] default '{}', p_check_team boolean default true)
returns text[] language plpgsql stable security definer set search_path = public as $$
declare r public.dayoff_rules%rowtype; ex boolean; out text[] := '{}'; d date; tm text; n int; m date;
begin
  select * into r from public.dayoff_rules where id = 1;
  select rule_exempt into ex from public.leave_types where code = p_code;
  if r.id is null or coalesce(ex, false) then return out; end if;
  select team into tm from public.employees where id = p_emp;
  foreach d in array p_dates loop
    if extract(isodow from d)::int = any(r.blocked_weekdays) then out := out || format('%s เป็นวันในสัปดาห์ที่ห้ามหยุด', to_char(d, 'DD/MM')); end if;
    if d = any(r.blocked_dates) then out := out || format('%s เป็นวันห้ามหยุด', to_char(d, 'DD/MM')); end if;
    if p_check_team and r.max_away_team_day is not null then
      select count(*) into n from public.roster ro join public.employees e on e.id = ro.employee_id
        join public.leave_types lt on lt.code = ro.leave_code
      where ro.work_date = d and e.team is not distinct from tm and e.id <> p_emp and not lt.rule_exempt;
      if n + 1 > r.max_away_team_day then out := out || format('%s ทีม %s จะหยุด/ลาพร้อมกัน %s คน (กำหนดไม่เกิน %s)', to_char(d, 'DD/MM'), coalesce(tm, '-'), n + 1, r.max_away_team_day); end if;
    end if;
  end loop;
  if p_code = 'OFF' and r.max_off_month is not null then
    for m in select distinct date_trunc('month', x)::date from unnest(p_dates) x loop
      select count(*) into n from public.roster where employee_id = p_emp and leave_code = 'OFF'
        and date_trunc('month', work_date)::date = m and work_date <> all(p_dates) and work_date <> all(p_freed);
      n := n + (select count(*) from unnest(p_dates) x where date_trunc('month', x)::date = m);
      if n > r.max_off_month then out := out || format('เดือน %s วันหยุด OFF รวม %s วัน (กำหนดไม่เกิน %s)', to_char(m, 'MM/YYYY'), n, r.max_off_month); end if;
    end loop;
  end if;
  return out;
end; $$;
revoke all on function public._rule_issues(uuid, date[], text, date[], boolean) from public, authenticated;

create or replace function public.submit_request(p_kind text, p_from date, p_to date, p_leave_code text, p_with uuid, p_with_date date, p_reason text)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); rid uuid; mine text; theirs text; w text[] := '{}'; blk boolean;
begin
  select mode = 'block' into blk from public.dayoff_rules where id = 1;
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if p_from is null or p_from < current_date - 31 then raise exception 'วันที่ไม่ถูกต้อง'; end if;
  if p_kind = 'leave' then
    if p_to is null or p_to < p_from or p_to - p_from > 31 then raise exception 'ช่วงวันลาไม่ถูกต้อง (ไม่เกิน 31 วัน)'; end if;
    if not exists (select 1 from public.leave_types where code = p_leave_code) then raise exception 'ไม่รู้จักประเภทการลา'; end if;
    w := public._rule_issues(me, array(select generate_series(p_from, p_to, interval '1 day')::date), p_leave_code);
    if coalesce(blk, false) and cardinality(w) > 0 then raise exception 'ผิดกติกาวันหยุด: %', array_to_string(w, ' · '); end if;
    insert into public.staff_requests (employee_id, kind, date_from, date_to, leave_code, reason, rule_warnings)
    values (me, 'leave', p_from, p_to, p_leave_code, nullif(trim(p_reason), ''), nullif(w, '{}')) returning id into rid;
    return rid;
  end if;
  if p_kind not in ('swap', 'dayoff') then raise exception 'ประเภทคำขอไม่ถูกต้อง'; end if;
  if p_with is null or p_with = me or not exists (select 1 from public.my_team_names() t where t.employee_id = p_with) then raise exception 'เลือกเพื่อนในทีมที่จะสลับด้วย'; end if;
  if p_from < current_date then raise exception 'ขอสลับได้เฉพาะวันนี้หรือวันข้างหน้า'; end if;
  if exists (select 1 from public.staff_requests where status = 'pending' and kind in ('swap', 'dayoff') and employee_id = me and swap_with = p_with
             and (date_from in (p_from, coalesce(p_with_date, p_from)) or swap_date in (p_from, coalesce(p_with_date, p_from)))) then
    raise exception 'มีคำขอสลับกับคนนี้ในวันนี้ที่ยังรออยู่แล้ว';
  end if;
  if p_kind = 'swap' then
    select coalesce(shift_code, leave_code) into mine from public.roster where employee_id = me and work_date = p_from;
    select coalesce(shift_code, leave_code) into theirs from public.roster where employee_id = p_with and work_date = p_from;
    if not public._works(me, p_from) then raise exception 'วันนั้นคุณไม่มีกะ — ถ้าอยากสลับวันหยุด ให้เลือก "สลับวันหยุด"'; end if;
    if not public._works(p_with, p_from) then raise exception 'วันนั้นเพื่อนไม่ได้เข้ากะ'; end if;
    if mine = theirs then raise exception 'วันนั้นทั้งสองคนอยู่กะเดียวกันแล้ว'; end if;
    insert into public.staff_requests (employee_id, kind, date_from, date_to, swap_with, swap_date, reason, partner_status)
    values (me, 'swap', p_from, p_from, p_with, p_from, nullif(trim(p_reason), ''), 'pending') returning id into rid;
  else
    -- p_from = my day off that I want to work instead (the mate works it), p_with_date = my work day I want off (the mate is off)
    if p_with_date is null or p_with_date = p_from or p_with_date < current_date then raise exception 'เลือกวันที่จะหยุดแทน'; end if;
    if public._works(me, p_from) then raise exception 'วันแรกต้องเป็นวันหยุดของคุณ'; end if;
    if not public._works(me, p_with_date) then raise exception 'วันที่จะหยุดแทนต้องเป็นวันที่คุณมีกะ'; end if;
    if not public._works(p_with, p_from) or public._works(p_with, p_with_date) then raise exception 'เพื่อนต้องเข้ากะในวันหยุดของคุณ และหยุดในวันที่คุณจะหยุดแทน'; end if;
    -- ฉันหยุดวัน p_with_date แทน p_from / เพื่อนหยุดวัน p_from แทน p_with_date (ในทีมเดียวกัน จำนวนคนหยุดต่อวันจึงไม่เปลี่ยน)
    w := public._rule_issues(me, array[p_with_date], 'OFF', array[p_from], false)
      || public._rule_issues(p_with, array[p_from], 'OFF', array[p_with_date], false);
    if coalesce(blk, false) and cardinality(w) > 0 then raise exception 'ผิดกติกาวันหยุด: %', array_to_string(w, ' · '); end if;
    insert into public.staff_requests (employee_id, kind, date_from, date_to, swap_with, swap_date, reason, partner_status, rule_warnings)
    values (me, 'dayoff', p_from, p_from, p_with, p_with_date, nullif(trim(p_reason), ''), 'pending', nullif(w, '{}')) returning id into rid;
  end if;
  return rid;
end; $$;

-- the asked team mate agrees or declines; can change the answer until the supervisor decides (in case of a wrong tap)
create or replace function public.respond_request(p_id uuid, p_accept boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.staff_requests set partner_status = case when p_accept then 'accepted' else 'declined' end, partner_at = now(), partner_note = nullif(trim(p_note), '')
  where id = p_id and swap_with = public.my_employee() and kind in ('swap', 'dayoff') and status = 'pending';
  if not found then raise exception 'ตอบได้เฉพาะคำขอที่ยังรอหัวหน้าอนุมัติ'; end if;
end; $$;

create or replace function public.cancel_my_request(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.staff_requests set status = 'cancelled', decided_at = now()
  where id = p_id and employee_id = public.my_employee() and status = 'pending';
  if not found then raise exception 'ยกเลิกได้เฉพาะคำขอที่ยังรออนุมัติ'; end if;
end; $$;

-- Supervisor decides; approving writes the change into the roster and keeps the before/after in "applied"
create or replace function public.decide_request(p_id uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r public.staff_requests%rowtype; d date; before jsonb := '[]'::jsonb; a public.roster%rowtype; b public.roster%rowtype;
  who text := (select email from public.profiles where id = auth.uid());
begin
  if not public.has_perm('manageRoster') then raise exception 'permission denied: ต้องมีสิทธิ์จัดกะ'; end if;
  select * into r from public.staff_requests where id = p_id for update;
  if r.id is null or r.status <> 'pending' then raise exception 'คำขอนี้ไม่ได้อยู่ในสถานะรออนุมัติ'; end if;
  if not p_approve then
    update public.staff_requests set status = 'rejected', decided_by = who, decided_at = now(), decision_note = nullif(trim(p_note), '') where id = p_id;
    return;
  end if;
  if r.kind in ('swap', 'dayoff') and coalesce(r.partner_status, 'pending') <> 'accepted' then
    raise exception 'ยังอนุมัติไม่ได้ — เพื่อนที่ถูกขอสลับยังไม่ได้กดตกลง';
  end if;
  if r.kind = 'leave' then
    for d in select generate_series(r.date_from, r.date_to, interval '1 day')::date loop
      select * into a from public.roster where employee_id = r.employee_id and work_date = d;
      before := before || jsonb_build_array(jsonb_build_object('employee_id', r.employee_id, 'work_date', d, 'shift_code', a.shift_code, 'leave_code', a.leave_code, 'work_mode', a.work_mode));
      insert into public.roster (work_date, employee_id, shift_code, leave_code, work_mode, note, updated_at)
      values (d, r.employee_id, null, r.leave_code, null, 'อนุมัติคำขอลา', now())
      on conflict (work_date, employee_id) do update set shift_code = null, leave_code = excluded.leave_code, work_mode = null, note = excluded.note, updated_at = now();
    end loop;
  else
    -- exchange the two people's roster rows on each day involved (one day for a shift swap, two for a day-off swap)
    for d in select distinct x from unnest(array[r.date_from, r.swap_date]) x loop
      a := null; b := null;
      select * into a from public.roster where employee_id = r.employee_id and work_date = d;
      select * into b from public.roster where employee_id = r.swap_with and work_date = d;
      before := before || jsonb_build_array(
        jsonb_build_object('employee_id', r.employee_id, 'work_date', d, 'shift_code', a.shift_code, 'leave_code', a.leave_code, 'work_mode', a.work_mode),
        jsonb_build_object('employee_id', r.swap_with, 'work_date', d, 'shift_code', b.shift_code, 'leave_code', b.leave_code, 'work_mode', b.work_mode));
      delete from public.roster where work_date = d and employee_id in (r.employee_id, r.swap_with);
      if b.id is not null then
        insert into public.roster (work_date, employee_id, shift_code, leave_code, work_mode, note)
        values (d, r.employee_id, b.shift_code, b.leave_code, b.work_mode, case when r.kind = 'swap' then 'สลับกะ (อนุมัติคำขอ)' else 'สลับวันหยุด (อนุมัติคำขอ)' end);
      end if;
      if a.id is not null then
        insert into public.roster (work_date, employee_id, shift_code, leave_code, work_mode, note)
        values (d, r.swap_with, a.shift_code, a.leave_code, a.work_mode, case when r.kind = 'swap' then 'สลับกะ (อนุมัติคำขอ)' else 'สลับวันหยุด (อนุมัติคำขอ)' end);
      end if;
      -- the pages each person looked after that day move with the shift (pages both already share stay as they are)
      update public.page_assignments pa set employee_id = case when pa.employee_id = r.employee_id then r.swap_with else r.employee_id end,
        note = coalesce(pa.note || ' · ', '') || 'ย้ายตามการสลับ'
      where pa.work_date = d and pa.employee_id in (r.employee_id, r.swap_with)
        and not exists (select 1 from public.page_assignments o where o.work_date = d and o.page_id = pa.page_id and o.employee_id <> pa.employee_id and o.employee_id in (r.employee_id, r.swap_with));
    end loop;
  end if;
  update public.staff_requests set status = 'approved', decided_by = who, decided_at = now(), decision_note = nullif(trim(p_note), ''), applied = before where id = p_id;
end; $$;

-- screen-capture attempts seen on staff pages (PrintScreen key, page lost focus while open)
create table if not exists public.staff_screen_events (
  id bigint generated always as identity primary key,
  employee_id uuid references public.employees(id) on delete cascade,
  kind text not null,
  detail text,
  at timestamptz not null default now()
);
select public.apply_std_policies('staff_screen_events', 'manageUsers');
create or replace function public.log_screen_event(p_kind text, p_detail text default null)
returns void language sql security definer set search_path = public as $$
  insert into public.staff_screen_events (employee_id, kind, detail)
  select public.my_employee(), left(p_kind, 40), left(p_detail, 200) where public.my_employee() is not null;
$$;

-- ===========================================================================
-- News / announcements to staff (written by people with the postNews permission)
-- ===========================================================================
update public.roles set permissions = permissions || '{"postNews": true}'::jsonb
  where code in ('ADMIN', 'SUP') and not (permissions ? 'postNews');
create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) > 0),
  body text not null default '',
  audience text not null default 'all' check (audience in ('all', 'teams', 'people')),
  teams text[] not null default '{}',
  employee_ids uuid[] not null default '{}',
  pinned boolean not null default false,
  important boolean not null default false,       -- shown as a pop-up until the employee acknowledges it
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select public.apply_std_policies('announcements', 'postNews');
create index if not exists idx_announcements_time on public.announcements(starts_at desc);
create table if not exists public.announcement_reads (
  announcement_id uuid not null references public.announcements(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (announcement_id, employee_id)
);
select public.apply_std_policies('announcement_reads', 'postNews');

-- the announcements an employee should see now (pinned first, newest first)
-- knowledge library: articles employees can browse (scripts, product info, how-tos); written by people with postNews
create table if not exists public.kb_articles (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) > 0),
  category text not null default 'ทั่วไป',
  body text not null default '',
  link_url text,
  audience text not null default 'all' check (audience in ('all', 'teams')),
  teams text[] not null default '{}',
  pinned boolean not null default false,
  active boolean not null default true,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select public.apply_std_policies('kb_articles', 'postNews');

-- knowledge articles can be a written article (HTML from the editor) or an uploaded PDF
alter table public.kb_articles add column if not exists kind text not null default 'article' check (kind in ('article', 'pdf'));
alter table public.kb_articles add column if not exists file_path text;
alter table public.kb_articles add column if not exists file_name text;
alter table public.kb_articles add column if not exists file_size bigint;
alter table public.kb_articles add column if not exists cover_url text;            -- cover picture link (optional)
alter table public.kb_articles add column if not exists cover_thumb text check (cover_thumb is null or (cover_thumb like 'data:image/jpeg;base64,%' and length(cover_thumb) < 400000));  -- first PDF page, made in the browser

-- categories are managed like a CMS: created in advance, renamed, coloured, ordered; each one works like a course
create table if not exists public.kb_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) > 0),
  description text,
  color text check (color is null or color ~ '^#[0-9A-Fa-f]{6}$'),
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
select public.apply_std_policies('kb_categories', 'postNews');
insert into public.kb_categories (name, sort_order)
  select category, row_number() over (order by category) from (select distinct category from public.kb_articles where category is not null) x
  on conflict (name) do nothing;
alter table public.kb_articles add column if not exists category_id uuid references public.kb_categories(id) on delete restrict;
alter table public.kb_articles add column if not exists position int not null default 0;     -- lesson order inside its category
update public.kb_articles a set category_id = c.id from public.kb_categories c where a.category_id is null and c.name = a.category;

-- keep the category name on the article in step with the category (older screens and search use the name)
create or replace function public.kb_article_cat() returns trigger language plpgsql as $$
begin
  if new.category_id is null then
    if coalesce(trim(new.category), '') = '' then new.category := 'ทั่วไป'; end if;
    insert into public.kb_categories (name, sort_order) values (trim(new.category), (select coalesce(max(sort_order), 0) + 1 from public.kb_categories)) on conflict (name) do nothing;
    select id into new.category_id from public.kb_categories where name = trim(new.category);
  end if;
  select name into new.category from public.kb_categories where id = new.category_id;
  return new;
end $$;
drop trigger if exists kb_article_cat on public.kb_articles;
create trigger kb_article_cat before insert or update on public.kb_articles for each row execute function public.kb_article_cat();
create or replace function public.kb_category_renamed() returns trigger language plpgsql as $$
begin
  if new.name is distinct from old.name then update public.kb_articles set category = new.name where category_id = new.id; end if;
  return new;
end $$;
drop trigger if exists kb_category_renamed on public.kb_categories;
create trigger kb_category_renamed after update on public.kb_categories for each row execute function public.kb_category_renamed();

-- every time someone opens (or downloads) an article
create table if not exists public.kb_reads (
  id bigint generated always as identity primary key,
  article_id uuid not null references public.kb_articles(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  kind text not null default 'view' check (kind in ('view', 'download', 'complete')),
  at timestamptz not null default now()
);
create index if not exists idx_kb_reads on public.kb_reads(article_id, employee_id);
alter table public.kb_reads drop constraint if exists kb_reads_kind_check;
alter table public.kb_reads add constraint kb_reads_kind_check check (kind in ('view', 'download', 'complete'));
select public.apply_std_policies('kb_reads', 'postNews');

create or replace function public._kb_visible(p_id uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.kb_articles a where a.id = p_id and a.active
    and (a.audience = 'all' or (select team from public.employees where id = public.my_employee()) = any(a.teams)));
$$;

create or replace function public.kb_log(p_id uuid, p_kind text default 'view')
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then return; end if;                        -- managers previewing are not counted
  if not public._kb_visible(p_id) then raise exception 'ไม่พบบทความ'; end if;
  if p_kind = 'complete' then           -- "read to the end" counts once
    if exists (select 1 from public.kb_reads where article_id = p_id and employee_id = me and kind = 'complete') then return; end if;
  end if;
  insert into public.kb_reads (article_id, employee_id, kind) values (p_id, me, case when p_kind in ('download', 'complete') then p_kind else 'view' end);
end; $$;

-- who has read an article: managers see everyone it is meant for (unread too); staff see the readers only
drop function if exists public.kb_readers(uuid);
create or replace function public.kb_readers(p_id uuid)
returns table (employee_id uuid, nickname text, emp_code text, team text, views int, downloads int, last_at timestamptz, completed boolean)
language plpgsql stable security definer set search_path = public as $$
declare a public.kb_articles%rowtype; mgr boolean := public.has_perm('postNews');
begin
  select * into a from public.kb_articles where id = p_id;
  if a.id is null or (not mgr and not public._kb_visible(p_id)) then raise exception 'ไม่พบบทความ'; end if;
  return query
  select e.id, e.nickname, e.emp_code, e.team,
    count(r.id) filter (where r.kind = 'view')::int, count(r.id) filter (where r.kind = 'download')::int, max(r.at),
    bool_or(r.kind = 'complete') is true
  from public.employees e
  join public.employee_statuses s on s.name = e.status and s.is_active
  left join public.kb_reads r on r.employee_id = e.id and r.article_id = p_id
  where (a.audience = 'all' or e.team = any(a.teams))
  group by e.id, e.nickname, e.emp_code, e.team
  having mgr or count(r.id) > 0
  order by max(r.at) desc nulls last, e.emp_code;
end; $$;

drop function if exists public.kb_stats();
create or replace function public.kb_stats()
returns table (article_id uuid, readers int, views int, downloads int, audience int, completed int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_perm('postNews') then raise exception 'permission denied'; end if;
  return query select a.id,
    (select count(distinct r.employee_id) from public.kb_reads r where r.article_id = a.id)::int,
    (select count(*) from public.kb_reads r where r.article_id = a.id and r.kind = 'view')::int,
    (select count(*) from public.kb_reads r where r.article_id = a.id and r.kind = 'download')::int,
    (select count(*) from public.employees e join public.employee_statuses s on s.name = e.status and s.is_active
      where a.audience = 'all' or e.team = any(a.teams))::int,
    (select count(distinct r.employee_id) from public.kb_reads r where r.article_id = a.id and r.kind = 'complete')::int
  from public.kb_articles a;
end; $$;

create or replace function public._kb_file_visible(p_name text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.kb_articles a where a.file_path = p_name and public._kb_visible(a.id));
$$;

-- PDF files live in a private storage bucket; staff can read only files of articles they can see
do $$ begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('kb-files', 'kb-files', false, 26214400, array['application/pdf'])
    on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
    drop policy if exists kb_files_read on storage.objects;
    create policy kb_files_read on storage.objects for select to authenticated using (
      bucket_id = 'kb-files' and (public.has_perm('postNews')
        or public._kb_file_visible(storage.objects.name)));
    drop policy if exists kb_files_write on storage.objects;
    create policy kb_files_write on storage.objects for insert to authenticated with check (bucket_id = 'kb-files' and public.has_perm('postNews'));
    drop policy if exists kb_files_update on storage.objects;
    create policy kb_files_update on storage.objects for update to authenticated using (bucket_id = 'kb-files' and public.has_perm('postNews'));
    drop policy if exists kb_files_delete on storage.objects;
    create policy kb_files_delete on storage.objects for delete to authenticated using (bucket_id = 'kb-files' and public.has_perm('postNews'));
  end if;
end $$;

drop function if exists public.my_kb();
create or replace function public.my_kb()
returns table (id uuid, title text, category text, body text, link_url text, pinned boolean, updated_at timestamptz, created_by text,
  kind text, file_path text, file_name text, file_size bigint, my_views int, readers int, views int, cover_url text, cover_thumb text,
  category_id uuid, category_color text, category_sort int, category_desc text, lesson int, completed boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee(); tm text;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  select e.team into tm from public.employees e where e.id = me;
  return query select a.id, a.title, a.category, a.body, a.link_url, a.pinned, a.updated_at,
    coalesce((select p.display_name from public.profiles p where p.email = a.created_by limit 1), a.created_by),
    a.kind, a.file_path, a.file_name, a.file_size,
    (select count(*) from public.kb_reads r where r.article_id = a.id and r.employee_id = me and r.kind = 'view')::int,
    (select count(distinct r.employee_id) from public.kb_reads r where r.article_id = a.id)::int,
    (select count(*) from public.kb_reads r where r.article_id = a.id and r.kind = 'view')::int,
    a.cover_url, a.cover_thumb, a.category_id, c.color, c.sort_order, c.description, a.position,
    exists (select 1 from public.kb_reads r where r.article_id = a.id and r.employee_id = me and r.kind = 'complete')
  from public.kb_articles a left join public.kb_categories c on c.id = a.category_id
  where a.active and (a.audience = 'all' or tm = any(a.teams))
  order by c.sort_order nulls last, a.position, a.title;
end; $$;

create or replace function public.my_news()
returns table (id uuid, title text, body text, pinned boolean, important boolean, starts_at timestamptz, created_by text, is_read boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee(); tm text;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  select e.team into tm from public.employees e where e.id = me;
  return query select a.id, a.title, a.body, a.pinned, a.important, a.starts_at,
    coalesce((select p.display_name from public.profiles p where p.email = a.created_by limit 1), a.created_by),
    exists (select 1 from public.announcement_reads r where r.announcement_id = a.id and r.employee_id = me)
  from public.announcements a
  where a.starts_at <= now() and (a.ends_at is null or a.ends_at > now())
    and (a.audience = 'all' or (a.audience = 'teams' and tm = any(a.teams)) or (a.audience = 'people' and me = any(a.employee_ids)))
  order by a.pinned desc, a.starts_at desc limit 100;
end; $$;

create or replace function public.mark_news_read(p_id uuid)
returns void language sql security definer set search_path = public as $$
  insert into public.announcement_reads (announcement_id, employee_id)
  select p_id, public.my_employee() where public.my_employee() is not null and exists (select 1 from public.my_news() n where n.id = p_id)
  on conflict do nothing;
$$;

-- for the writer: how many of the intended staff accounts have read each announcement
create or replace function public.news_read_stats()
returns table (id uuid, readers int, audience_size int)
language sql stable security definer set search_path = public as $$
  select a.id,
    (select count(*) from public.announcement_reads r where r.announcement_id = a.id)::int,
    (select count(*) from public.profiles p join public.employees e on e.id = p.employee_id
      where p.role = 'STAFF' and p.active and (a.audience = 'all' or (a.audience = 'teams' and e.team = any(a.teams)) or (a.audience = 'people' and e.id = any(a.employee_ids))))::int
  from public.announcements a where public.is_active_user();
$$;

-- ===========================================================================
-- Commission estimate: plans (flat % of sales, or tiers), assigned per team with per-person overrides.
-- Base = BC sales of the month. Estimates only — not payroll.
-- ===========================================================================
update public.roles set permissions = permissions || '{"manageCommission": true}'::jsonb
  where code = 'ADMIN' and not (permissions ? 'manageCommission');
create table if not exists public.commission_plans (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null check (kind in ('flat', 'tiered')),
  flat_rate numeric not null default 0,            -- % of sales (flat)
  min_sales numeric not null default 0,            -- flat: no commission below this monthly sales
  tier_mode text not null default 'whole' check (tier_mode in ('whole', 'marginal')),
  tiers jsonb not null default '[]'::jsonb,        -- [{"min": 0, "rate": 1.0, "bonus": 0}, ...] min = monthly sales, rate = %, bonus = baht
  note text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select public.apply_std_policies('commission_plans', 'manageCommission');
create table if not exists public.commission_targets (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.commission_plans(id) on delete cascade,
  team text references public.teams(code) on update cascade on delete cascade,
  employee_id uuid references public.employees(id) on delete cascade,
  check ((team is null) <> (employee_id is null))
);
create unique index if not exists idx_comm_target_team on public.commission_targets(team) where team is not null;
create unique index if not exists idx_comm_target_emp on public.commission_targets(employee_id) where employee_id is not null;
select public.apply_std_policies('commission_targets', 'manageCommission');

-- commission for a monthly sales amount under one plan
--   flat:            sales x rate% (0 below min_sales)
--   tiered / whole:  all sales at the rate of the highest tier reached + that tier's bonus
--   tiered / marginal: each slice of sales at its own tier's rate (like tax brackets) + bonus of the highest tier reached
create or replace function public.commission_amount(p_plan public.commission_plans, p_sales numeric)
returns numeric language plpgsql immutable as $$
declare t jsonb; arr jsonb; i int; lo numeric; hi numeric; total numeric := 0; top jsonb := null; s numeric := greatest(coalesce(p_sales, 0), 0);
begin
  if p_plan.id is null then return null; end if;
  if p_plan.kind = 'flat' then
    return case when s >= coalesce(p_plan.min_sales, 0) then round(s * coalesce(p_plan.flat_rate, 0) / 100, 2) else 0 end;
  end if;
  select coalesce(jsonb_agg(x order by (x->>'min')::numeric), '[]'::jsonb) into arr from jsonb_array_elements(p_plan.tiers) x;
  for i in 0 .. jsonb_array_length(arr) - 1 loop
    t := arr -> i;
    lo := coalesce((t->>'min')::numeric, 0);
    exit when s < lo;
    top := t;
    if p_plan.tier_mode = 'marginal' then
      hi := case when i + 1 < jsonb_array_length(arr) then (arr -> (i + 1) ->> 'min')::numeric else null end;
      total := total + (least(s, coalesce(hi, s)) - lo) * coalesce((t->>'rate')::numeric, 0) / 100;
    end if;
  end loop;
  if top is null then return 0; end if;
  if p_plan.tier_mode = 'whole' then total := s * coalesce((top->>'rate')::numeric, 0) / 100; end if;
  return round(total + coalesce((top->>'bonus')::numeric, 0), 2);
end; $$;

-- the next tier above a sales amount (for "sell X more to reach the next step")
create or replace function public.commission_next_tier(p_plan public.commission_plans, p_sales numeric)
returns numeric language sql immutable as $$
  select min((x->>'min')::numeric) from jsonb_array_elements(case when p_plan.kind = 'tiered' then p_plan.tiers else '[]'::jsonb end) x
  where (x->>'min')::numeric > coalesce(p_sales, 0);
$$;

-- per employee for a month: sales so far, commission so far, projection to month end from the remaining rostered shifts
create or replace function public._commission_rows(p_month date, p_emp uuid default null, p_team text default null)
returns table (employee_id uuid, emp_code text, nickname text, team text, plan_id uuid, plan_name text, data_to date,
  sales numeric, sale_days int, remaining_shifts int, projected_sales numeric, commission numeric, projected_commission numeric,
  next_tier numeric, next_tier_commission numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare m0 date := date_trunc('month', p_month)::date; m1 date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date; last_d date;
begin
  select max(s.work_date) into last_d from public.sales_bc s where s.work_date between m0 and m1;
  last_d := coalesce(last_d, m0 - 1);
  return query
  with emps as (
    select e.id, e.emp_code, e.nickname, e.team from public.employees e
    join public.employee_statuses st on st.name = e.status and st.is_active
    where (p_emp is null or e.id = p_emp) and (p_team is null or e.team = p_team)),
  pl as (
    select e.id eid, coalesce((select t.plan_id from public.commission_targets t join public.commission_plans p on p.id = t.plan_id and p.active where t.employee_id = e.id),
                              (select t.plan_id from public.commission_targets t join public.commission_plans p on p.id = t.plan_id and p.active where t.team = e.team)) pid
    from emps e),
  s as (select x.employee_id eid, sum(x.sales) sales, count(distinct x.work_date) filter (where x.sales > 0) d
        from public.sales_bc x where x.work_date between m0 and last_d and x.employee_id in (select id from emps) group by 1),
  r as (select ro.employee_id eid, count(*) n from public.roster ro
        where ro.work_date > last_d and ro.work_date <= m1 and ro.shift_code is not null and ro.employee_id in (select id from emps) group by 1),
  base as (
    select e.id eid, e.emp_code ecode, e.nickname enick, e.team eteam, pl.pid, cp, coalesce(s.sales, 0) sales, coalesce(s.d, 0)::int d, coalesce(r.n, 0)::int rem,
      coalesce(s.sales, 0) + case when coalesce(s.d, 0) > 0 then s.sales / s.d * coalesce(r.n, 0) else 0 end proj
    from emps e join pl on pl.eid = e.id left join public.commission_plans cp on cp.id = pl.pid
    left join s on s.eid = e.id left join r on r.eid = e.id)
  select b.eid, b.ecode, b.enick, b.eteam, b.pid, (b.cp).name, last_d, b.sales, b.d, b.rem, round(b.proj, 2),
    public.commission_amount(b.cp, b.sales), public.commission_amount(b.cp, b.proj),
    public.commission_next_tier(b.cp, b.sales), public.commission_amount(b.cp, public.commission_next_tier(b.cp, b.sales))
  from base b
  order by b.eteam, b.ecode;
end; $$;
revoke all on function public._commission_rows(date, uuid, text) from public;
do $$ begin execute 'revoke all on function public._commission_rows(date, uuid, text) from authenticated, anon'; exception when undefined_object then null; end $$;

-- managers: everyone (needs manageCommission)
drop function if exists public.commission_report(date, text);
create or replace function public.commission_report(p_month date, p_team text default null)
returns table (employee_id uuid, emp_code text, nickname text, team text, plan_id uuid, plan_name text, data_to date,
  sales numeric, sale_days int, remaining_shifts int, projected_sales numeric, commission numeric, projected_commission numeric,
  next_tier numeric, next_tier_commission numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_perm('manageCommission') then raise exception 'permission denied: ต้องมีสิทธิ์ตั้งค่าค่าคอมมิชชั่น'; end if;
  return query select * from public._commission_rows(p_month, null, p_team);
end; $$;

-- staff: own estimate + how their plan works
create or replace function public.my_commission(p_month date)
returns table (plan_name text, kind text, flat_rate numeric, min_sales numeric, tier_mode text, tiers jsonb, note text, data_to date,
  sales numeric, sale_days int, remaining_shifts int, projected_sales numeric, commission numeric, projected_commission numeric,
  next_tier numeric, next_tier_commission numeric)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  return query select p.name, p.kind, p.flat_rate, p.min_sales, p.tier_mode, p.tiers, p.note, c.data_to, c.sales, c.sale_days, c.remaining_shifts,
    c.projected_sales, c.commission, c.projected_commission, c.next_tier, c.next_tier_commission
  from public._commission_rows(p_month, me, null) c left join public.commission_plans p on p.id = c.plan_id;
end; $$;

-- ===========================================================================
-- Monthly sales targets. A team target set for a month carries forward to later months until a newer
-- one is set; a per-person target applies to its own month only (and wins over the team's).
-- ===========================================================================
create table if not exists public.sales_targets (
  id uuid primary key default gen_random_uuid(),
  month date not null check (extract(day from month) = 1),
  team text references public.teams(code) on update cascade on delete cascade,
  employee_id uuid references public.employees(id) on delete cascade,
  sales numeric not null check (sales >= 0),
  conv numeric check (conv is null or (conv >= 0 and conv <= 100)),     -- % of leads that order
  aov numeric check (aov is null or aov >= 0),
  note text,
  updated_at timestamptz not null default now(),
  check ((team is null) <> (employee_id is null))
);
create unique index if not exists idx_target_team on public.sales_targets(month, team) where team is not null;
create unique index if not exists idx_target_emp on public.sales_targets(month, employee_id) where employee_id is not null;
select public.apply_std_policies('sales_targets', 'manageCommission');

create or replace function public._target_rows(p_month date, p_emp uuid, p_team text)
returns table (employee_id uuid, target_sales numeric, target_conv numeric, target_aov numeric, source text, set_month date, note text)
language sql stable security definer set search_path = public as $$
  select e.id, coalesce(pt.sales, tt.sales), coalesce(pt.conv, tt.conv), coalesce(pt.aov, tt.aov),
         case when pt.id is not null then 'person' when tt.id is not null then 'team' end,
         coalesce(pt.month, tt.month), coalesce(pt.note, tt.note)
  from public.employees e
  join public.employee_statuses s on s.name = e.status and s.is_active
  left join lateral (select * from public.sales_targets x where x.employee_id = e.id and x.month = date_trunc('month', p_month)::date limit 1) pt on true
  left join lateral (select * from public.sales_targets x where x.team = e.team and x.month <= date_trunc('month', p_month)::date order by x.month desc limit 1) tt on true
  where (p_emp is null or e.id = p_emp) and (p_team is null or e.team = p_team);
$$;
revoke all on function public._target_rows(date, uuid, text) from public, authenticated;

create or replace function public.target_report(p_month date, p_team text default null)
returns table (employee_id uuid, target_sales numeric, target_conv numeric, target_aov numeric, source text, set_month date, note text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_perm('manageCommission') and not public.has_perm('manageRoster') then raise exception 'permission denied'; end if;
  return query select * from public._target_rows(p_month, null, p_team);
end; $$;

create or replace function public.my_target(p_month date)
returns table (target_sales numeric, target_conv numeric, target_aov numeric, source text, note text)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  return query select t.target_sales, t.target_conv, t.target_aov, t.source, t.note from public._target_rows(p_month, me, null) t where t.target_sales is not null;
end; $$;

-- ---------------------------------------------------------------------------
-- TSM: ผลงาน Telesale รายคนรายวัน (นำเข้าจากชีต Runrat) — 1 แถวต่อคนต่อวัน
-- talk_hours = เวลาคุยรวม (แปลงจาก ชม.นาที แล้ว) · status_code = รหัสวันหยุด/ลาในช่องยอดขาย (OFF, SL, BL ...)
-- ---------------------------------------------------------------------------
create table if not exists public.tls_daily (
  id bigint generated always as identity primary key,
  batch_id uuid references public.import_batches(id) on delete set null,
  work_date date not null,
  emp_code text not null,
  raw_name text,
  employee_id uuid references public.employees(id) on delete set null,
  team text,
  sales numeric(14,2),
  orders int,
  answered int,
  leads_assigned int,
  leads_called int,
  contactable int,
  talk_hours numeric(8,3),
  avg_talk_sec int,
  status_code text,
  updated_at timestamptz not null default now(),
  unique (work_date, emp_code)
);
select public.apply_std_policies('tls_daily', 'manageSales');
create index if not exists idx_tls_daily_emp on public.tls_daily(employee_id, work_date);
create index if not exists idx_tls_daily_date on public.tls_daily(work_date);

-- import_batches รับการนำเข้า Runrat ด้วย
alter table public.import_batches drop constraint if exists import_batches_kind_check;
alter table public.import_batches add constraint import_batches_kind_check check (kind in ('bc_sales', 'page_report', 'runrat'));

-- ลิงก์แหล่งข้อมูลที่วางไว้ (แท็บ Runrat / แท็บ Daily) ใช้ร่วมกันทุกคน
create table if not exists public.tsm_sources (
  key text primary key check (key in ('runrat', 'daily', 'trainer')),
  url text not null,
  updated_by text,
  updated_at timestamptz not null default now()
);
select public.apply_std_policies('tsm_sources', 'manageSales');

-- แถวที่ติดธง "ผิดปกติ" ให้ตรวจ · status: open = รอตรวจ, ok = ยืนยันว่าถูกต้อง
-- row_sig = ลายเซ็นตัวเลขของแถว ถ้าแถวถูกแก้ในชีตจนตัวเลขเปลี่ยน ธงที่ยืนยันแล้วจะกลับมารอตรวจ
create table if not exists public.tls_flags (
  id bigint generated always as identity primary key,
  work_date date not null,
  emp_code text not null,
  kind text not null,
  message text not null,
  sheet_line int,
  row_sig text,
  status text not null default 'open' check (status in ('open', 'ok')),
  note text,
  decided_by text,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  unique (work_date, emp_code, kind)
);
select public.apply_std_policies('tls_flags', 'manageSales');
create index if not exists idx_tls_flags_open on public.tls_flags(status, work_date);

-- เป้ายอดรายคนรายวัน · source: sheet = ดึงจากแท็บ Daily, manual = ตั้งใน TSM (การดึงครั้งต่อไปไม่เขียนทับ)
-- (ตั้งแต่ migration 20270122 ชื่อนี้เป็นวิว และตารางเดิมเปลี่ยนชื่อเป็น daily_targets_old จึงสร้างเฉพาะตอนยังไม่มี)
do $$ begin
  if to_regclass('public.daily_targets') is null then
    create table public.daily_targets (
      work_date date not null,
      employee_id uuid not null references public.employees(id) on delete cascade,
      target numeric(14,2) not null check (target >= 0),
      source text not null default 'sheet' check (source in ('sheet', 'manual')),
      updated_by text,
      updated_at timestamptz not null default now(),
      primary key (work_date, employee_id)
    );
    perform public.apply_std_policies('daily_targets', 'manageCommission');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- TSM: ผลงานของฉัน (แอปพนักงาน) — คะแนนต้องเทียบกับทุกคนในเดือน จึงส่งตัวเลขของคนอื่นแบบไม่ระบุตัวตน
-- ---------------------------------------------------------------------------
create or replace function public.my_tls_rows(p_from date, p_to date)
returns table (who text, work_date date, sales numeric, orders int, answered int, leads_called int, talk_hours numeric, status_code text)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if p_to < p_from or p_to - p_from > 62 then raise exception 'ช่วงวันที่ยาวเกินไป'; end if;
  return query select case when t.employee_id = me then 'me' else md5(t.employee_id::text || p_from::text) end,
    t.work_date, t.sales, t.orders, t.answered, t.leads_called, t.talk_hours, t.status_code
  from public.tls_daily t where t.work_date between p_from and p_to and t.employee_id is not null;
end; $$;

create or replace function public.my_daily_targets(p_from date, p_to date)
returns table (work_date date, target numeric)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  return query select d.work_date, d.target from public.daily_targets d where d.employee_id = me and d.work_date between p_from and p_to order by 1;
end; $$;

-- reports read many rows: give logged-in users more time than Supabase's default 8 s
alter role authenticated set statement_timeout = '30s';
notify pgrst, 'reload config';

insert into public.app_settings (key, value) values ('schema_version', '11'::jsonb)
on conflict (key) do update set value = excluded.value;

create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid,
  actor_email text,
  action text not null,
  table_name text not null,
  record_id text,
  summary text,
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz not null default now()
);
alter table public.audit_log enable row level security;
revoke all on public.audit_log from authenticated;
grant select on public.audit_log to authenticated;
drop policy if exists audit_log_select on public.audit_log;
create policy audit_log_select on public.audit_log for select using ((select public.has_perm('manageUsers')));
create index if not exists idx_audit_log_created on public.audit_log(created_at desc);
create index if not exists idx_audit_log_table on public.audit_log(table_name);

-- the import RPCs above write their own summary rows: they need insert on audit_log,
-- but only through these security-definer helpers, never directly from the API.
create or replace function public.audit_row()
returns trigger language plpgsql security definer set search_path = public as $$
declare row_data jsonb := to_jsonb(case when TG_OP = 'DELETE' then OLD else NEW end); actor uuid := auth.uid(); actor_mail text;
begin
  if current_setting('app.skip_audit', true) = 'on' then return null; end if;
  select email into actor_mail from public.profiles where id = actor;
  insert into public.audit_log (actor_id, actor_email, action, table_name, record_id, summary, old_data, new_data)
  values (actor, actor_mail, TG_OP, TG_TABLE_NAME,
    coalesce(row_data->>'id', row_data->>'code', row_data->>'name', row_data->>'alias_norm'),
    coalesce(row_data->>'emp_code', row_data->>'name', row_data->>'alias', row_data->>'code', row_data->>'email',
             row_data->>'work_date', row_data->>'id'),
    case when TG_OP in ('UPDATE', 'DELETE') then to_jsonb(OLD) end,
    case when TG_OP in ('UPDATE', 'INSERT') then to_jsonb(NEW) end);
  return null;
end; $$;

do $$ declare t text; begin
  foreach t in array array['roles', 'user_invites', 'teams', 'employee_statuses', 'shift_types', 'leave_types', 'employees', 'roster', 'pages',
                           'page_aliases', 'page_assignments', 'app_settings', 'analysis_settings', 'recon_reasons', 'recon_reviews', 'announcements',
                           'commission_plans', 'commission_targets', 'kb_articles', 'sales_targets', 'kb_categories', 'daily_targets', 'dayoff_rules', 'tls_flags', 'tsm_sources'] loop
    continue when (select relkind from pg_class where oid = to_regclass('public.' || t)) is distinct from 'r';
    execute format('drop trigger if exists %I on public.%I', 'audit_' || t, t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_row()', 'audit_' || t, t);
  end loop;
end $$;
drop trigger if exists audit_profiles on public.profiles;
create trigger audit_profiles after update on public.profiles for each row execute function public.audit_row();

-- import RPCs run as the caller (security invoker), so give them a definer-owned
-- way to write their single summary row into audit_log.
create or replace function public.audit_note(p_action text, p_table text, p_record text, p_summary text)
returns void language sql security definer set search_path = public as $$
  insert into public.audit_log (actor_id, actor_email, action, table_name, record_id, summary)
  select auth.uid(), (select email from public.profiles where id = auth.uid()), p_action, p_table, p_record, p_summary
  where public.is_active_user();
$$;
grant execute on function public.audit_note(text, text, text, text) to authenticated;

-- import finish / delete (log one summary row per file through audit_note)
create or replace function public.import_finish(p_batch uuid)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare k text; n int; res jsonb; info text;
begin
  if not public.has_perm('manageSales') then raise exception 'permission denied'; end if;
  select kind into k from public.import_batches where id = p_batch;
  if k is null then raise exception 'batch not found'; end if;
  if k = 'bc_sales' then select count(*) into n from public.sales_bc where batch_id = p_batch;
  else select count(*) into n from public.page_daily where batch_id = p_batch; end if;
  perform set_config('app.skip_audit', 'on', true);
  update public.import_batches set row_count = n, status = 'done' where id = p_batch;
  select coalesce(file_name, '') || ' (' || n || ' แถว, ' || date_from || ' – ' || date_to || ')' into info
    from public.import_batches where id = p_batch;
  perform public.audit_note('IMPORT', case when k = 'bc_sales' then 'sales_bc' else 'page_daily' end, p_batch::text, info);
  select jsonb_build_object('rows', n,
    'unmatched_employees', (select count(distinct emp_code) from public.sales_bc where batch_id = p_batch and employee_id is null),
    'unmatched_pages', (select count(*) from (
        select public.norm_name(raw_shop) from public.sales_bc where batch_id = p_batch and page_id is null
        union select public.norm_name(raw_page_name) from public.page_daily where batch_id = p_batch and page_id is null) u))
  into res;
  return res;
end; $$;

create or replace function public.import_delete(p_batch uuid)
returns void language plpgsql security invoker set search_path = public as $$
declare info text;
begin
  if not public.has_perm('manageSales') then raise exception 'permission denied'; end if;
  perform set_config('app.skip_audit', 'on', true);
  select kind || ': ' || coalesce(file_name, '') || ' (' || date_from || ' – ' || date_to || ')' into info
    from public.import_batches where id = p_batch;
  delete from public.import_batches where id = p_batch;
  perform public.audit_note('DELETE', 'import_batches', p_batch::text, info);
end; $$;

grant execute on all functions in schema public to authenticated;
revoke execute on function public.apply_std_policies(text, text) from authenticated, public;

-- ===== migrations (ฐานข้อมูลที่ติดตั้งแล้ว: รันเฉพาะไฟล์ใน supabase/migrations ที่ยังไม่เคยรัน) =====
-- ===========================================================================
-- TSM core (2026-12-15) — รันได้ซ้ำ ไม่ลบข้อมูลเดิม
-- 1) นำเข้า Runrat แบบ "สำเนาให้ตรงกับชีต": ส่งแถวขึ้นพักไว้ (tls_staging) แล้วยืนยันใน transaction เดียว
--    เก็บค่าก่อนแก้ทุกแถว (tls_daily_history) จึงย้อนกลับได้ทั้งรอบ
-- 2) เป้ายอดขายเหลือแหล่งเดียว: sales_targets (รายเดือน · ตั้งทั้งทีม = เป้าต่อคนของทีม ใช้ต่อไปเดือนถัดไปจนกว่าจะตั้งใหม่
--    · ตั้งรายคน = ใช้เฉพาะเดือนนั้นและชนะเป้าทีม) · เป้ารายวัน = เป้าเดือน ÷ จำนวนวันในเดือน ทุกวัน (เหมือนแท็บ Daily ในชีต)
-- 3) ค่าคอมคิดจากยอด Runrat (tls_daily) แทนยอด BC
-- ===========================================================================

-- ---------- 1) นำเข้าแบบสำเนา + ย้อนกลับ ----------
alter table public.import_batches drop constraint if exists import_batches_status_check;
alter table public.import_batches add constraint import_batches_status_check check (status in ('loading', 'done', 'rolled_back'));
alter table public.import_batches add column if not exists stats jsonb;
alter table public.import_batches add column if not exists committed_at timestamptz;

create table if not exists public.tls_staging (
  batch_id uuid not null references public.import_batches(id) on delete cascade,
  work_date date not null,
  emp_code text not null,
  action text not null default 'upsert' check (action in ('upsert', 'keep')),   -- keep = แถวที่เลือก "ข้าม": ไม่แก้ แต่ไม่นับว่าหายไปจากชีต
  raw_name text, employee_id uuid, team text,
  sales numeric(14,2), orders int, answered int, leads_assigned int, leads_called int, contactable int,
  talk_hours numeric(8,3), avg_talk_sec int, status_code text,
  primary key (batch_id, work_date, emp_code)
);
select public.apply_std_policies('tls_staging', 'manageSales');

create table if not exists public.tls_daily_history (
  id bigint generated always as identity primary key,
  batch_id uuid not null references public.import_batches(id) on delete cascade,
  op text not null check (op in ('insert', 'update', 'delete')),
  work_date date not null,
  emp_code text not null,
  old_row jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_tls_hist_batch on public.tls_daily_history(batch_id);
alter table public.tls_daily_history enable row level security;
revoke all on public.tls_daily_history from authenticated;
grant select on public.tls_daily_history to authenticated;
drop policy if exists tls_daily_history_select on public.tls_daily_history;
create policy tls_daily_history_select on public.tls_daily_history for select using ((select public.has_perm('manageSales')));

-- ยืนยันการนำเข้า: p_from–p_to = ช่วงวันที่ที่ดึงมา · p_delete_missing = ลบแถวที่ TSM มีแต่ชีตไม่มีแล้วในช่วงนี้
create or replace function public.runrat_commit(p_batch uuid, p_from date, p_to date, p_delete_missing boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n_ins int; n_upd int; n_del int := 0; n_same int; res jsonb;
begin
  if not public.has_perm('manageSales') then raise exception 'permission denied'; end if;
  if not exists (select 1 from public.import_batches where id = p_batch and kind = 'runrat' and status = 'loading') then
    raise exception 'ไม่พบรอบนำเข้านี้ หรือรอบนี้ยืนยันไปแล้ว';
  end if;
  perform pg_advisory_xact_lock(hashtext('runrat_commit'));

  -- ค่าก่อนแก้ (ไว้ย้อนกลับ)
  insert into public.tls_daily_history (batch_id, op, work_date, emp_code, old_row)
  select p_batch, 'update', d.work_date, d.emp_code, to_jsonb(d)
  from public.tls_daily d join public.tls_staging s on s.batch_id = p_batch and s.action = 'upsert' and s.work_date = d.work_date and s.emp_code = d.emp_code
  where (d.raw_name, d.employee_id, d.team, d.sales, d.orders, d.answered, d.leads_assigned, d.leads_called, d.contactable, d.talk_hours, d.avg_talk_sec, d.status_code)
        is distinct from (s.raw_name, s.employee_id, s.team, s.sales, s.orders, s.answered, s.leads_assigned, s.leads_called, s.contactable, s.talk_hours, s.avg_talk_sec, s.status_code);
  get diagnostics n_upd = row_count;

  insert into public.tls_daily_history (batch_id, op, work_date, emp_code)
  select p_batch, 'insert', s.work_date, s.emp_code from public.tls_staging s
  where s.batch_id = p_batch and s.action = 'upsert'
    and not exists (select 1 from public.tls_daily d where d.work_date = s.work_date and d.emp_code = s.emp_code);
  get diagnostics n_ins = row_count;

  if p_delete_missing then
    insert into public.tls_daily_history (batch_id, op, work_date, emp_code, old_row)
    select p_batch, 'delete', d.work_date, d.emp_code, to_jsonb(d) from public.tls_daily d
    where d.work_date between p_from and p_to
      and not exists (select 1 from public.tls_staging s where s.batch_id = p_batch and s.work_date = d.work_date and s.emp_code = d.emp_code);
    get diagnostics n_del = row_count;
    delete from public.tls_daily d using public.tls_daily_history h
    where h.batch_id = p_batch and h.op = 'delete' and d.work_date = h.work_date and d.emp_code = h.emp_code;
  end if;

  insert into public.tls_daily as d (batch_id, work_date, emp_code, raw_name, employee_id, team, sales, orders, answered, leads_assigned,
    leads_called, contactable, talk_hours, avg_talk_sec, status_code, updated_at)
  select p_batch, s.work_date, s.emp_code, s.raw_name, s.employee_id, s.team, s.sales, s.orders, s.answered, s.leads_assigned,
    s.leads_called, s.contactable, s.talk_hours, s.avg_talk_sec, s.status_code, now()
  from public.tls_staging s join public.tls_daily_history h on h.batch_id = p_batch and h.op in ('insert', 'update') and h.work_date = s.work_date and h.emp_code = s.emp_code
  where s.batch_id = p_batch and s.action = 'upsert'
  on conflict (work_date, emp_code) do update set batch_id = excluded.batch_id, raw_name = excluded.raw_name, employee_id = excluded.employee_id,
    team = excluded.team, sales = excluded.sales, orders = excluded.orders, answered = excluded.answered, leads_assigned = excluded.leads_assigned,
    leads_called = excluded.leads_called, contactable = excluded.contactable, talk_hours = excluded.talk_hours, avg_talk_sec = excluded.avg_talk_sec,
    status_code = excluded.status_code, updated_at = now();

  select count(*) - n_ins - n_upd into n_same from public.tls_staging where batch_id = p_batch and action = 'upsert';
  res := jsonb_build_object('inserted', n_ins, 'updated', n_upd, 'deleted', n_del, 'unchanged', n_same);
  delete from public.tls_staging where batch_id = p_batch;
  perform set_config('app.skip_audit', 'on', true);
  update public.import_batches set status = 'done', stats = res, committed_at = clock_timestamp(), row_count = n_ins + n_upd + n_same where id = p_batch;
  perform public.audit_note('IMPORT', 'tls_daily', p_batch::text,
    format('Runrat %s – %s: ใหม่ %s · แก้ %s · ลบ %s · ไม่เปลี่ยน %s', p_from, p_to, n_ins, n_upd, n_del, n_same));
  return res;
end; $$;

-- ย้อนกลับรอบนำเข้า (ได้เฉพาะรอบล่าสุด เพื่อไม่ทับรอบที่ใหม่กว่า)
create or replace function public.runrat_rollback(p_batch uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b record; n int;
begin
  if not public.has_perm('manageSales') then raise exception 'permission denied'; end if;
  perform pg_advisory_xact_lock(hashtext('runrat_commit'));
  select * into b from public.import_batches where id = p_batch and kind = 'runrat';
  if b.id is null or b.status <> 'done' then raise exception 'ย้อนกลับได้เฉพาะรอบที่นำเข้าสำเร็จ'; end if;
  if exists (select 1 from public.import_batches x where x.kind = 'runrat' and x.status = 'done' and x.committed_at > coalesce(b.committed_at, b.created_at)) then
    raise exception 'ย้อนกลับได้เฉพาะรอบล่าสุด — ย้อนรอบที่ใหม่กว่าก่อน';
  end if;
  if not exists (select 1 from public.tls_daily_history where batch_id = p_batch) and b.stats is null then
    raise exception 'รอบนี้นำเข้าด้วยระบบเก่า ไม่มีข้อมูลสำหรับย้อนกลับ';
  end if;
  delete from public.tls_daily d using public.tls_daily_history h
    where h.batch_id = p_batch and h.op = 'insert' and d.work_date = h.work_date and d.emp_code = h.emp_code;
  update public.tls_daily d set batch_id = o.batch_id, raw_name = o.raw_name, employee_id = o.employee_id, team = o.team, sales = o.sales,
    orders = o.orders, answered = o.answered, leads_assigned = o.leads_assigned, leads_called = o.leads_called, contactable = o.contactable,
    talk_hours = o.talk_hours, avg_talk_sec = o.avg_talk_sec, status_code = o.status_code, updated_at = o.updated_at
  from public.tls_daily_history h, jsonb_populate_record(null::public.tls_daily, h.old_row) o
  where h.batch_id = p_batch and h.op = 'update' and d.work_date = h.work_date and d.emp_code = h.emp_code;
  insert into public.tls_daily (batch_id, work_date, emp_code, raw_name, employee_id, team, sales, orders, answered, leads_assigned,
    leads_called, contactable, talk_hours, avg_talk_sec, status_code, updated_at)
  select o.batch_id, o.work_date, o.emp_code, o.raw_name, o.employee_id, o.team, o.sales, o.orders, o.answered, o.leads_assigned,
    o.leads_called, o.contactable, o.talk_hours, o.avg_talk_sec, o.status_code, o.updated_at
  from public.tls_daily_history h, jsonb_populate_record(null::public.tls_daily, h.old_row) o
  where h.batch_id = p_batch and h.op = 'delete'
  on conflict (work_date, emp_code) do nothing;
  select count(*) into n from public.tls_daily_history where batch_id = p_batch;
  perform set_config('app.skip_audit', 'on', true);
  update public.import_batches set status = 'rolled_back' where id = p_batch;
  perform public.audit_note('ROLLBACK', 'tls_daily', p_batch::text, format('ย้อนกลับรอบนำเข้า Runrat %s – %s (%s แถว)', b.date_from, b.date_to, n));
  return jsonb_build_object('restored', n);
end; $$;

-- ---------- 2) เป้ายอดขายแหล่งเดียว ----------
-- ย้ายเป้าที่เคยตั้งในเมนู "เป้าหมาย" (เก็บเป็นรายวัน) มาเป็นเป้ารายคนรายเดือน (ครั้งเดียว · ไม่ทับที่มีอยู่)
do $$ begin
  if to_regclass('public.daily_targets') is not null then
    insert into public.sales_targets (month, employee_id, sales, note)
    select date_trunc('month', work_date)::date, employee_id, round(sum(target)), 'ย้ายจากเป้ารายวันเดิม'
    from public.daily_targets group by 1, 2 having sum(target) > 0
    on conflict do nothing;
  end if;
end $$;

-- เป้ารายคนของเดือน + ยอดถึงวันล่าสุดที่มีข้อมูล (ตัวเลขชุดเดียวที่ทุกหน้าใช้)
-- data_to = วันล่าสุดที่มีข้อมูล Runrat ในเดือนนั้น (ทั้งระบบ) · target_to_date = เป้ารายวัน × จำนวนวันตั้งแต่ 1 ถึง data_to
create or replace function public._tsm_target_rows(p_month date, p_emp uuid default null, p_team text default null)
returns table (employee_id uuid, emp_code text, nickname text, team text, target_month numeric, target_source text, days_in_month int,
  per_day numeric, data_to date, days_elapsed int, sales_to_date numeric, target_to_date numeric, work_days_left int, projected_sales numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare m0 date := date_trunc('month', p_month)::date; m1 date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date; last_d date; dim int;
begin
  dim := extract(day from m1)::int;
  select max(x.work_date) into last_d from public.tls_daily x where x.work_date between m0 and m1;
  return query
  with emps as (
    select e.id, e.emp_code, e.nickname, e.team from public.employees e
    join public.employee_statuses st on st.name = e.status and st.is_active
    where (p_emp is null or e.id = p_emp) and (p_team is null or e.team = p_team)),
  s as (select x.employee_id eid, sum(coalesce(x.sales, 0)) sales, count(*) filter (where x.sales > 0) d
        from public.tls_daily x where x.work_date between m0 and coalesce(last_d, m0 - 1) and x.employee_id in (select id from emps) group by 1),
  r as (select ro.employee_id eid, count(*) n from public.roster ro
        where ro.work_date > coalesce(last_d, m0 - 1) and ro.work_date <= m1 and ro.shift_code is not null and ro.employee_id in (select id from emps) group by 1),
  t as (select tr.employee_id eid, tr.target_sales, tr.source from public._target_rows(m0, p_emp, p_team) tr)
  select e.id, e.emp_code, e.nickname, e.team, t.target_sales, t.source, dim,
    round(t.target_sales / dim, 2), last_d, coalesce(last_d - m0 + 1, 0)::int, coalesce(s.sales, 0),
    round(t.target_sales / dim * coalesce(last_d - m0 + 1, 0), 2), coalesce(r.n, 0)::int,
    round(coalesce(s.sales, 0) + case when coalesce(s.d, 0) > 0 then s.sales / s.d * coalesce(r.n, 0) else 0 end, 2)
  from emps e left join t on t.eid = e.id left join s on s.eid = e.id left join r on r.eid = e.id
  order by e.team, e.emp_code;
end; $$;
revoke all on function public._tsm_target_rows(date, uuid, text) from public, authenticated, anon;

create or replace function public.tsm_targets(p_month date, p_team text default null)
returns table (employee_id uuid, emp_code text, nickname text, team text, target_month numeric, target_source text, days_in_month int,
  per_day numeric, data_to date, days_elapsed int, sales_to_date numeric, target_to_date numeric, work_days_left int, projected_sales numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_perm('manageCommission') and not public.has_perm('manageSales') and not public.has_perm('manageRoster') then raise exception 'permission denied'; end if;
  return query select * from public._tsm_target_rows(p_month, null, p_team);
end; $$;

-- เป้ารายวันของทุกคน (กราฟ) — เป้าเดือน ÷ จำนวนวันในเดือน ทุกวัน รวมวันหยุด
create or replace function public.tsm_daily_targets(p_from date, p_to date)
returns table (work_date date, employee_id uuid, target numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_perm('manageCommission') and not public.has_perm('manageSales') and not public.has_perm('manageRoster') then raise exception 'permission denied'; end if;
  if p_to < p_from or p_to - p_from > 62 then raise exception 'ช่วงวันที่ยาวเกินไป'; end if;
  return query
  select d::date, tr.employee_id, round(tr.target_sales / extract(day from (date_trunc('month', d) + interval '1 month - 1 day'))::numeric, 2)
  from generate_series(p_from, p_to, interval '1 day') d
  cross join lateral public._target_rows(date_trunc('month', d)::date, null, null) tr
  where tr.target_sales > 0;
end; $$;

-- แอปพนักงาน: ชื่อเดิม ผลลัพธ์เดิม แต่คิดจากเป้ารายเดือน
create or replace function public.my_daily_targets(p_from date, p_to date)
returns table (work_date date, target numeric)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if p_to < p_from or p_to - p_from > 62 then raise exception 'ช่วงวันที่ยาวเกินไป'; end if;
  return query
  select d::date, round(tr.target_sales / extract(day from (date_trunc('month', d) + interval '1 month - 1 day'))::numeric, 2)
  from generate_series(p_from, p_to, interval '1 day') d
  cross join lateral public._target_rows(date_trunc('month', d)::date, me, null) tr
  where tr.target_sales > 0 order by 1;
end; $$;

do $$ begin if (select relkind from pg_class where oid = to_regclass('public.daily_targets')) = 'r' then
  comment on table public.daily_targets is 'เลิกใช้ (2026-12-15) — เป้าย้ายไป sales_targets แล้ว เก็บไว้เป็นประวัติเท่านั้น';
end if; end $$;

-- ---------- 3) ค่าคอมคิดจากยอด Runrat ----------
create or replace function public._commission_rows(p_month date, p_emp uuid default null, p_team text default null)
returns table (employee_id uuid, emp_code text, nickname text, team text, plan_id uuid, plan_name text, data_to date,
  sales numeric, sale_days int, remaining_shifts int, projected_sales numeric, commission numeric, projected_commission numeric,
  next_tier numeric, next_tier_commission numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare m0 date := date_trunc('month', p_month)::date;
begin
  return query
  with tr as (select * from public._tsm_target_rows(m0, p_emp, p_team)),
  pl as (
    select tr.employee_id eid, coalesce((select t.plan_id from public.commission_targets t join public.commission_plans p on p.id = t.plan_id and p.active where t.employee_id = tr.employee_id),
                              (select t.plan_id from public.commission_targets t join public.commission_plans p on p.id = t.plan_id and p.active where t.team = tr.team)) pid
    from tr),
  d as (select x.employee_id eid, count(*) filter (where x.sales > 0) n from public.tls_daily x
        where x.work_date between m0 and coalesce((select max(data_to) from tr), m0 - 1) and x.employee_id in (select employee_id from tr) group by 1)
  select tr.employee_id, tr.emp_code, tr.nickname, tr.team, pl.pid, cp.name, coalesce(tr.data_to, m0 - 1), tr.sales_to_date, coalesce(d.n, 0)::int,
    tr.work_days_left, tr.projected_sales,
    public.commission_amount(cp, tr.sales_to_date), public.commission_amount(cp, tr.projected_sales),
    public.commission_next_tier(cp, tr.sales_to_date), public.commission_amount(cp, public.commission_next_tier(cp, tr.sales_to_date))
  from tr join pl on pl.eid = tr.employee_id left join public.commission_plans cp on cp.id = pl.pid left join d on d.eid = tr.employee_id
  order by tr.team, tr.emp_code;
end; $$;
revoke all on function public._commission_rows(date, uuid, text) from public, authenticated, anon;

grant execute on function public.runrat_commit(uuid, date, date, boolean) to authenticated;
grant execute on function public.runrat_rollback(uuid) to authenticated;
grant execute on function public.tsm_targets(date, text) to authenticated;
grant execute on function public.tsm_daily_targets(date, date) to authenticated;
grant execute on function public.my_daily_targets(date, date) to authenticated;

insert into public.app_settings (key, value) values ('schema_version', '12'::jsonb)
on conflict (key) do update set value = excluded.value;
notify pgrst, 'reload schema';

-- TSM: รอบนำเข้าที่ค้าง/ล้มเหลว ไม่ลบทิ้ง (เก็บประวัติทั้งหมด) แต่ติดสถานะ 'failed' และล้างแถวพักที่ไม่ใช้แล้ว
-- รอบที่ค้าง 'loading' เกิน 30 นาที = ไม่เคยยืนยัน จึงไม่ได้เปลี่ยนข้อมูลใน tls_daily
alter table public.import_batches drop constraint if exists import_batches_status_check;
alter table public.import_batches add constraint import_batches_status_check check (status in ('loading', 'done', 'rolled_back', 'failed'));

create or replace function public.runrat_mark_failed(p_batch uuid default null, p_note text default null)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.has_perm('manageSales') then raise exception 'ไม่มีสิทธิ์นำเข้าข้อมูล'; end if;
  with b as (
    update public.import_batches
       set status = 'failed', stats = coalesce(stats, '{}'::jsonb) || jsonb_build_object('note', coalesce(p_note, 'ค้างไม่เสร็จ ไม่มีการเปลี่ยนข้อมูล'))
     where kind = 'runrat' and status = 'loading'
       and (id = p_batch or (p_batch is null and created_at < now() - interval '30 minutes'))
    returning id)
  select count(*) into n from b;
  delete from public.tls_staging s using public.import_batches b where s.batch_id = b.id and b.status = 'failed';
  return n;
end $$;
revoke all on function public.runrat_mark_failed(uuid, text) from public;
grant execute on function public.runrat_mark_failed(uuid, text) to authenticated;

insert into public.app_settings (key, value) values ('schema_version', '13'::jsonb)
on conflict (key) do update set value = excluded.value;
notify pgrst, 'reload schema';

-- TSM: คาดการณ์สิ้นเดือนเดิมนับเฉพาะวันที่ลงตารางวันหยุดแล้ว ถ้ายังไม่ลงตารางวันที่เหลือ คาดการณ์จะเท่ายอดปัจจุบัน
-- แก้: วันที่ยังไม่ลงตาราง คิดตามสัดส่วนวันทำงานจริงของคนนั้นในเดือนนี้ · วันทำงาน = วันที่มีแถวยอด (รวมยอด 0)
create or replace function public._tsm_target_rows(p_month date, p_emp uuid default null, p_team text default null)
returns table (employee_id uuid, emp_code text, nickname text, team text, target_month numeric, target_source text, days_in_month int,
  per_day numeric, data_to date, days_elapsed int, sales_to_date numeric, target_to_date numeric, work_days_left int, projected_sales numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare m0 date := date_trunc('month', p_month)::date; m1 date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date; last_d date; dim int;
begin
  dim := extract(day from m1)::int;
  select max(x.work_date) into last_d from public.tls_daily x where x.work_date between m0 and m1;
  return query
  with emps as (
    select e.id, e.emp_code, e.nickname, e.team from public.employees e
    join public.employee_statuses st on st.name = e.status and st.is_active
    where (p_emp is null or e.id = p_emp) and (p_team is null or e.team = p_team)),
  s as (select x.employee_id eid, sum(coalesce(x.sales, 0)) sales, count(*) filter (where x.sales is not null) d
        from public.tls_daily x where x.work_date between m0 and coalesce(last_d, m0 - 1) and x.employee_id in (select id from emps) group by 1),
  -- วันที่เหลือ: ลงตารางแล้ว = นับตามตาราง (กะ = ทำงาน · ลา/หยุด = ไม่ทำงาน)
  --             ยังไม่ลงตาราง = คิดตามสัดส่วนวันทำงานจริงของคนนั้นในเดือนนี้ (วันทำงาน ÷ วันที่ผ่านไป)
  r as (select ro.employee_id eid, count(*) filter (where ro.shift_code is not null) n, count(*) known from public.roster ro
        where ro.work_date > coalesce(last_d, m0 - 1) and ro.work_date <= m1 and ro.employee_id in (select id from emps) group by 1),
  t as (select tr.employee_id eid, tr.target_sales, tr.source from public._target_rows(m0, p_emp, p_team) tr)
  select e.id, e.emp_code, e.nickname, e.team, t.target_sales, t.source, dim,
    round(t.target_sales / dim, 2), last_d, coalesce(last_d - m0 + 1, 0)::int, coalesce(s.sales, 0),
    round(t.target_sales / dim * coalesce(last_d - m0 + 1, 0), 2), round(w.left_days)::int,
    round(coalesce(s.sales, 0) + case when coalesce(s.d, 0) > 0 then s.sales / s.d * w.left_days else 0 end, 2)
  from emps e left join t on t.eid = e.id left join s on s.eid = e.id left join r on r.eid = e.id
  cross join lateral (select coalesce(r.n, 0)
      + greatest(0, (m1 - coalesce(last_d, m0 - 1)) - coalesce(r.known, 0))
        * case when coalesce(last_d - m0 + 1, 0) > 0 then coalesce(s.d, 0)::numeric / (last_d - m0 + 1) else 1 end as left_days) w
  order by e.team, e.emp_code;
end; $$;
revoke all on function public._tsm_target_rows(date, uuid, text) from public, authenticated, anon;

insert into public.app_settings (key, value) values ('schema_version', '14'::jsonb)
on conflict (key) do update set value = excluded.value;
notify pgrst, 'reload schema';

-- ----- migration 20261218_leads.sql -----
-- TSM ระบบแบ่งลีด · เฟส 1: ตาราง สิทธิ์รายคอลัมน์ และ RPC พื้นฐาน (schema 15)
-- ลีด = ออเดอร์เดิม 1 ใบใน JST · รอบ = การมอบลีดให้ทีม/คนหนึ่งครั้ง (ลีดหนึ่งมีได้หลายรอบ เปิดได้ทีละรอบ)
-- ค่าของทุกคอลัมน์เก็บใน jsonb ตามทะเบียน lead_fields · สิทธิ์ ซ่อน/ดู/แก้ ต่อบทบาท อยู่ใน lead_fields.perms
-- การเขียนทั้งหมดผ่าน RPC (security definer) ที่ตรวจสิทธิ์ทุกคอลัมน์ · ประวัติ (lead_events) แก้หรือลบไม่ได้

-- สิทธิ์ใหม่ manageLeads: ผู้ดูแลและซุป (ทริกเกอร์เดิมคัดลอกสิทธิ์ของบทบาทไปให้ผู้ใช้เอง)
update public.roles set permissions = permissions || '{"manageLeads": true}'::jsonb where code in ('ADMIN', 'SUP') and not permissions ? 'manageLeads';
update public.roles set permissions = permissions || '{"manageLeads": false}'::jsonb where code not in ('ADMIN', 'SUP') and not permissions ? 'manageLeads';

-- ---------------------------------------------------------------------------
-- ทะเบียนคอลัมน์ · perms: {"ADMIN":"edit","SUP":"edit","MGR":"view","team:A":"edit",...}
-- คีย์ = รหัสบทบาทของผู้ใช้ภายใน หรือ team:<รหัสทีม> ของพนักงาน · ไม่มีคีย์ = ภายใน "ดู" / พนักงาน "ซ่อน"
-- ---------------------------------------------------------------------------
create table if not exists public.lead_fields (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{0,39}$'),
  label text not null,
  kind text not null default 'text' check (kind in ('text', 'list', 'number', 'money', 'date', 'order')),
  scope text not null default 'round' check (scope in ('lead', 'round')),   -- lead = ข้อมูลของออเดอร์ · round = ผลของรอบโทร
  core boolean not null default false,   -- ระบบใช้: ลบไม่ได้ เปลี่ยนชนิดไม่ได้
  calc boolean not null default false,   -- ระบบคำนวณ: ไม่มีใครแก้ได้
  perms jsonb not null default '{}'::jsonb,
  aliases text[] not null default '{}',  -- หัวคอลัมน์ในไฟล์ที่รู้จัก
  sort_order int not null default 100,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.lead_field_options (
  id uuid primary key default gen_random_uuid(),
  field_key text not null references public.lead_fields(key) on update cascade,
  label text not null,
  color text not null default '#98A2B3',
  synonyms text[] not null default '{}',  -- ค่าในไฟล์ที่ถือว่าเป็นตัวเลือกนี้
  flags jsonb not null default '{}'::jsonb, -- close / needs_order / callback / no_contact
  sort_order int not null default 100,
  archived_at timestamptz,
  unique (field_key, label)
);

create table if not exists public.lead_batches (
  id uuid primary key default gen_random_uuid(),
  file_name text not null,
  sheet text,
  team text references public.teams(code) on update cascade,
  status text not null default 'done' check (status in ('done', 'failed')),
  total int not null default 0,
  imported int not null default 0,
  skipped int not null default 0,
  summary jsonb not null default '{}'::jsonb,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  order_no text not null unique check (order_no ~ '^\S+$'),
  order_date date,
  data jsonb not null default '{}'::jsonb,   -- คอลัมน์ scope = lead
  raw jsonb not null default '{}'::jsonb,    -- ค่าจากไฟล์ที่ยังจับคู่ไม่ได้ {key: ค่าดิบ}
  first_batch_id uuid references public.lead_batches(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_leads_order_date on public.leads(order_date);

create table if not exists public.allocation_runs (
  id uuid primary key default gen_random_uuid(),
  team text references public.teams(code) on update cascade,
  mode text not null,
  params jsonb not null default '{}'::jsonb,
  total int not null default 0,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

create table if not exists public.lead_rounds (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id),
  round_no int not null,
  team text references public.teams(code) on update cascade,
  employee_id uuid references public.employees(id),
  status text not null default 'pool' check (status in ('pool', 'waiting', 'assigned', 'closed')),
  available_from date,
  outcome text,
  data jsonb not null default '{}'::jsonb,   -- คอลัมน์ scope = round
  batch_id uuid references public.lead_batches(id),
  allocation_run_id uuid references public.allocation_runs(id),
  assigned_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (lead_id, round_no),
  check (status <> 'assigned' or employee_id is not null)
);
-- เปิดได้ทีละรอบต่อลีด
create unique index if not exists uq_lead_rounds_open on public.lead_rounds(lead_id) where status <> 'closed';
create index if not exists idx_lead_rounds_emp on public.lead_rounds(employee_id, status);
create index if not exists idx_lead_rounds_team on public.lead_rounds(team, status);

create table if not exists public.lead_events (
  id bigint generated always as identity primary key,
  lead_id uuid references public.leads(id),
  round_id uuid references public.lead_rounds(id),
  kind text not null,
  detail jsonb not null default '{}'::jsonb,
  actor uuid default auth.uid(),
  at timestamptz not null default now()
);
create index if not exists idx_lead_events_lead on public.lead_events(lead_id, at);

-- วันรอก่อนโทรรอบใหม่ · from_team/to_team = รหัสทีม หรือ * · outcome null = ค่ากลางของเส้นทาง · days null = ไม่โทรซ้ำ
create table if not exists public.lead_cooldowns (
  id uuid primary key default gen_random_uuid(),
  from_team text not null default '*',
  to_team text not null default '*',
  outcome text,
  days int check (days is null or days >= 0),
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_lead_cooldowns on public.lead_cooldowns(from_team, to_team, coalesce(outcome, ''));

create table if not exists public.lead_import_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  team text references public.teams(code) on update cascade,
  mapping jsonb not null default '{}'::jsonb,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

-- บันทึกการเปลี่ยนตั้งค่า (คอลัมน์ ตัวเลือก สิทธิ์ วันรอ)
create table if not exists public.lead_config_log (
  id bigint generated always as identity primary key,
  kind text not null,
  ref text,
  before jsonb,
  after jsonb,
  actor uuid default auth.uid(),
  at timestamptz not null default now()
);

-- RLS: ผู้ใช้ภายในอ่านได้ · เขียนผ่าน RPC เท่านั้น · พนักงานอ่านผ่าน my_* (เฟส 4)
do $$ declare t text; begin
  foreach t in array array['lead_fields', 'lead_field_options', 'lead_batches', 'leads', 'allocation_runs', 'lead_rounds',
                           'lead_events', 'lead_cooldowns', 'lead_import_templates', 'lead_config_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from authenticated, anon', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('create policy %I on public.%I for select using ((select public.is_active_user()))', t || '_select', t);
  end loop;
end $$;
-- ประวัติแก้หรือลบไม่ได้ แม้ผ่านฟังก์ชัน
create or replace function public._lead_events_immutable() returns trigger language plpgsql as $$
begin raise exception 'ประวัติลีดแก้หรือลบไม่ได้'; end; $$;
drop trigger if exists lead_events_immutable on public.lead_events;
create trigger lead_events_immutable before update or delete on public.lead_events
  for each row execute function public._lead_events_immutable();

-- ---------------------------------------------------------------------------
-- สิทธิ์
-- ---------------------------------------------------------------------------
-- ผู้ใช้คนนี้คือใครในตารางสิทธิ์: รหัสบทบาท (ภายใน) หรือ team:<ทีม> (พนักงาน) · null = ไม่มีสิทธิ์
create or replace function public.lead_audience()
returns text language plpgsql stable security definer set search_path = public as $$
declare p record;
begin
  select role, active, employee_id into p from public.profiles where id = auth.uid();
  if not found or not p.active then return null; end if;
  if p.role = 'STAFF' then
    return (select 'team:' || e.team from public.employees e where e.id = p.employee_id and e.team is not null);
  end if;
  return p.role;
end; $$;

create or replace function public._lead_access(f public.lead_fields, aud text)
returns text language sql immutable as $$
  select case
    when aud is null or f.archived_at is not null then 'hide'
    when coalesce(f.perms ->> aud, case when aud like 'team:%' then 'hide' else 'view' end) = 'edit' and f.calc then 'view'
    else coalesce(f.perms ->> aud, case when aud like 'team:%' then 'hide' else 'view' end) end;
$$;

create or replace function public.lead_field_access(p_key text)
returns text language plpgsql stable security definer set search_path = public as $$
declare f public.lead_fields;
begin
  select * into f from public.lead_fields where key = p_key;
  if not found then return 'hide'; end if;
  return public._lead_access(f, public.lead_audience());
end; $$;

-- วันรอ: เส้นทาง+ผลตรงตัว → ทุกทีมต้นทาง+ผล → เส้นทาง ค่ากลาง → ทุกทีมต้นทาง ค่ากลาง → 0
-- คืนค่า -1 = ไม่โทรซ้ำ
create or replace function public.lead_cooldown_days(p_from text, p_to text, p_outcome text)
returns int language plpgsql stable security definer set search_path = public as $$
declare c record;
begin
  select days into c from public.lead_cooldowns
  where to_team in (p_to, '*') and from_team in (coalesce(p_from, '*'), '*') and (outcome = p_outcome or outcome is null)
  order by (outcome is not null) desc, (from_team <> '*') desc, (to_team <> '*') desc limit 1;
  if not found then return 0; end if;
  return coalesce(c.days, -1);
end; $$;

-- ---------------------------------------------------------------------------
-- บันทึกผลของรอบ (พนักงาน: เฉพาะรอบของตัวเองที่ยังเปิด · ภายใน: ตามสิทธิ์คอลัมน์)
-- p_values: {"last": "ขายได้-COD", "amt": 790, "newo": "4584201", "note": "..."}
-- ---------------------------------------------------------------------------
create or replace function public._lead_check_value(f public.lead_fields, v jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s text := v #>> '{}';
begin
  if v is null or v = 'null'::jsonb or coalesce(trim(s), '') = '' then return 'null'::jsonb; end if;
  if f.kind in ('number', 'money') then
    if s !~ '^-?[0-9]+(\.[0-9]+)?$' then raise exception '% ต้องเป็นตัวเลข', f.label; end if;
    return to_jsonb(s::numeric);
  elsif f.kind = 'date' then
    return to_jsonb(s::date);
  elsif f.kind = 'order' then
    return to_jsonb(regexp_replace(trim(s), '\.0+$', ''));
  elsif f.kind = 'list' then
    if not exists (select 1 from public.lead_field_options o where o.field_key = f.key and o.label = trim(s) and o.archived_at is null) then
      raise exception '"%" ไม่มีในตัวเลือกของ %', s, f.label;
    end if;
    return to_jsonb(trim(s));
  end if;
  return to_jsonb(s);
end; $$;

create or replace function public.lead_update_round(p_round uuid, p_values jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare aud text := public.lead_audience(); r public.lead_rounds; l public.leads; f public.lead_fields; k text; v jsonb;
  lead_new jsonb; round_new jsonb; opt record; merged jsonb; closes boolean := false;
begin
  if aud is null then raise exception 'ไม่มีสิทธิ์'; end if;
  select * into r from public.lead_rounds where id = p_round for update;
  if not found then raise exception 'ไม่พบลีด'; end if;
  if aud like 'team:%' and (r.employee_id is distinct from public.my_employee() or r.status <> 'assigned') then
    raise exception 'ลีดนี้ไม่ได้อยู่ในมือคุณ';
  end if;
  select * into l from public.leads where id = r.lead_id for update;
  lead_new := l.data; round_new := r.data;
  for k, v in select * from jsonb_each(coalesce(p_values, '{}'::jsonb)) loop
    if k in ('o', 'emp') then raise exception 'คอลัมน์ % แก้จากที่นี่ไม่ได้', k; end if;
    select * into f from public.lead_fields where key = k;
    if not found then raise exception 'ไม่มีคอลัมน์ %', k; end if;
    if public._lead_access(f, aud) <> 'edit' then raise exception 'ไม่มีสิทธิ์แก้ %', f.label; end if;
    v := public._lead_check_value(f, v);
    if f.scope = 'lead' then lead_new := jsonb_set(lead_new, array[k], v); else round_new := jsonb_set(round_new, array[k], v); end if;
  end loop;
  -- ผลการโทรที่ปิดลีด / ต้องมีเลขออเดอร์ใหม่และยอดขาย
  merged := lead_new || round_new;
  select o.* into opt from public.lead_field_options o where o.field_key = 'last' and o.label = merged ->> 'last';
  if found then closes := coalesce((opt.flags ->> 'close')::boolean, false); end if;
  if found and coalesce((opt.flags ->> 'needs_order')::boolean, false)
     and (coalesce(merged ->> 'newo', '') = '' or coalesce(merged ->> 'amt', '') = '') then
    raise exception '"%" ต้องใส่ New Order และยอดขาย', opt.label;
  end if;
  update public.leads set data = lead_new, order_date = coalesce((lead_new ->> 'od')::date, order_date), updated_at = now() where id = l.id;
  update public.lead_rounds set data = round_new, outcome = round_new ->> 'last', updated_at = now(),
    status = case when closes then 'closed' else status end,
    closed_at = case when closes then coalesce(closed_at, now()) else closed_at end
  where id = r.id returning * into r;
  insert into public.lead_events (lead_id, round_id, kind, detail)
  values (l.id, r.id, 'update', jsonb_build_object('values', p_values, 'status', r.status));
  return jsonb_build_object('round', to_jsonb(r), 'lead', lead_new);
end; $$;

-- ---------------------------------------------------------------------------
-- ผู้ดูแลระบบ: เพิ่ม/แก้คอลัมน์ ตัวเลือก และสิทธิ์
-- p_field: {key,label,kind,scope,perms,aliases,sort_order,archived, options:[{label,color,synonyms,flags,sort_order,archived}]}
-- ---------------------------------------------------------------------------
create or replace function public.lead_set_field(p_field jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare k text := p_field ->> 'key'; old public.lead_fields; nf public.lead_fields; o jsonb; arch boolean := coalesce((p_field ->> 'archived')::boolean, false);
begin
  if not public.has_perm('manageUsers') then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  select * into old from public.lead_fields where key = k;
  if p_field ? 'perms' and coalesce(p_field -> 'perms' ->> 'ADMIN', 'view') = 'hide' then
    raise exception 'ผู้ดูแลระบบซ่อนคอลัมน์จากตัวเองไม่ได้';
  end if;
  if found then
    if old.calc and exists (select 1 from jsonb_each_text(coalesce(p_field -> 'perms', '{}')) e where e.value = 'edit') then
      raise exception '% ระบบคำนวณเอง ตั้งให้แก้ได้ไม่ได้', old.label;
    end if;
    if old.core and arch then raise exception '% ระบบใช้งาน ลบไม่ได้', old.label; end if;
    if old.core and p_field ? 'kind' and p_field ->> 'kind' <> old.kind then raise exception '% ระบบใช้งาน เปลี่ยนชนิดไม่ได้', old.label; end if;
    update public.lead_fields set
      label = coalesce(nullif(trim(p_field ->> 'label'), ''), label),
      kind = coalesce(p_field ->> 'kind', kind),
      perms = coalesce(p_field -> 'perms', perms),
      aliases = coalesce(array(select jsonb_array_elements_text(p_field -> 'aliases')), aliases),
      sort_order = coalesce((p_field ->> 'sort_order')::int, sort_order),
      archived_at = case when p_field ? 'archived' then case when arch then coalesce(archived_at, now()) end else archived_at end,
      updated_at = now()
    where key = k returning * into nf;
  else
    insert into public.lead_fields (key, label, kind, scope, perms, aliases, sort_order)
    values (k, p_field ->> 'label', coalesce(p_field ->> 'kind', 'text'), coalesce(p_field ->> 'scope', 'round'),
      coalesce(p_field -> 'perms', '{"ADMIN": "edit", "SUP": "edit"}'), array(select jsonb_array_elements_text(coalesce(p_field -> 'aliases', '[]'))),
      coalesce((p_field ->> 'sort_order')::int, 100))
    returning * into nf;
  end if;
  for o in select * from jsonb_array_elements(coalesce(p_field -> 'options', '[]')) loop
    insert into public.lead_field_options (field_key, label, color, synonyms, flags, sort_order, archived_at)
    values (k, trim(o ->> 'label'), coalesce(o ->> 'color', '#98A2B3'), array(select jsonb_array_elements_text(coalesce(o -> 'synonyms', '[]'))),
      coalesce(o -> 'flags', '{}'), coalesce((o ->> 'sort_order')::int, 100), case when coalesce((o ->> 'archived')::boolean, false) then now() end)
    on conflict (field_key, label) do update set color = excluded.color, synonyms = excluded.synonyms, flags = excluded.flags,
      sort_order = excluded.sort_order,
      archived_at = case when excluded.archived_at is null then null else coalesce(lead_field_options.archived_at, excluded.archived_at) end;
  end loop;
  insert into public.lead_config_log (kind, ref, before, after) values ('field', k, to_jsonb(old), to_jsonb(nf) || jsonb_build_object('options', p_field -> 'options'));
end; $$;

-- ผู้ดูแลและซุป: วันรอ (p_days null = ไม่โทรซ้ำ)
create or replace function public.lead_set_cooldown(p_from text, p_to text, p_outcome text, p_days int)
returns void language plpgsql security definer set search_path = public as $$
declare old jsonb;
begin
  if not public.has_perm('manageLeads') then raise exception 'ไม่มีสิทธิ์ตั้งวันรอ'; end if;
  if p_days < 0 then raise exception 'วันรอต้องไม่ติดลบ'; end if;
  select to_jsonb(c) into old from public.lead_cooldowns c
  where from_team = coalesce(p_from, '*') and to_team = coalesce(p_to, '*') and coalesce(outcome, '') = coalesce(p_outcome, '');
  insert into public.lead_cooldowns (from_team, to_team, outcome, days) values (coalesce(p_from, '*'), coalesce(p_to, '*'), p_outcome, p_days)
  on conflict (from_team, to_team, coalesce(outcome, '')) do update set days = excluded.days, updated_by = auth.uid(), updated_at = now();
  insert into public.lead_config_log (kind, ref, before, after)
  values ('cooldown', coalesce(p_from, '*') || '→' || coalesce(p_to, '*') || ':' || coalesce(p_outcome, '*'), old, jsonb_build_object('days', p_days));
end; $$;

revoke all on function public._lead_access(public.lead_fields, text), public._lead_check_value(public.lead_fields, jsonb), public._lead_events_immutable() from public, authenticated, anon;
grant execute on function public.lead_audience(), public.lead_field_access(text), public.lead_cooldown_days(text, text, text),
  public.lead_update_round(uuid, jsonb), public.lead_set_field(jsonb), public.lead_set_cooldown(text, text, text, int) to authenticated;
revoke execute on function public.lead_audience(), public.lead_field_access(text), public.lead_cooldown_days(text, text, text),
  public.lead_update_round(uuid, jsonb), public.lead_set_field(jsonb), public.lead_set_cooldown(text, text, text, int) from anon, public;

-- ---------------------------------------------------------------------------
-- ค่าเริ่มต้น (ตามไฟล์ Sup Assign และต้นแบบ L5) · ติดตั้งซ้ำไม่ทับค่าที่ผู้ดูแลแก้แล้ว
-- ---------------------------------------------------------------------------
insert into public.lead_fields (key, label, kind, scope, core, calc, perms, aliases, sort_order) values
 ('o',      'เลขออเดอร์',               'order',  'lead',  true,  false, '{"ADMIN":"view","SUP":"view","MGR":"view","team:A":"view","team:B":"view","team:C":"view"}', '{หมายเลขคำสั่งซื้อภายใน,หมายเลขออเดอร์}', 10),
 ('emp',    'ผู้ถือ (รหัสพนักงาน)',      'text',   'round', true,  false, '{"ADMIN":"view","SUP":"view","MGR":"view"}', '{รหัสพนักงาน}', 20),
 ('code',   'รหัสสินค้า',                'text',   'lead',  false, false, '{"ADMIN":"edit","SUP":"edit","MGR":"view","team:A":"view","team:B":"view","team:C":"view"}', '{รหัสสินค้า}', 30),
 ('p',      'ชื่อสินค้า',                'text',   'lead',  false, false, '{"ADMIN":"edit","SUP":"edit","MGR":"view","team:A":"view","team:B":"view","team:C":"view"}', '{ชื่อสินค้า}', 40),
 ('pr',     'ราคา',                      'money',  'lead',  false, false, '{"ADMIN":"edit","SUP":"edit","MGR":"view","team:A":"view","team:B":"view","team:C":"view"}', '{ราคา}', 50),
 ('last',   'เหตุผลการโทร',              'list',   'round', true,  false, '{"ADMIN":"edit","SUP":"edit","MGR":"view","team:A":"edit","team:B":"edit","team:C":"edit"}', '{เหตุผลการโทร}', 60),
 ('abprod', 'สินค้าที่ทีม AB ขายได้',     'text',   'lead',  false, false, '{"ADMIN":"edit","SUP":"edit","MGR":"view","team:C":"view"}', '{}', 70),
 ('note',   'ข้อความปิดการขาย/หมายเหตุ', 'text',   'round', false, false, '{"ADMIN":"edit","SUP":"edit","MGR":"view","team:A":"edit","team:B":"edit","team:C":"edit"}', '{หมายเหตุจากผู้ขาย}', 80),
 ('amt',    'ยอดขาย',                    'money',  'round', false, false, '{"ADMIN":"edit","SUP":"edit","MGR":"view","team:A":"edit","team:B":"edit","team:C":"edit"}', '{ยอดขาย}', 90),
 ('newo',   'New Order',                 'order',  'round', false, false, '{"ADMIN":"edit","SUP":"edit","MGR":"view","team:A":"edit","team:B":"edit","team:C":"edit"}', '{เลขที่ออร์เดอร์ใหม่,New Order}', 100),
 ('ost',    'สถานะออเดอร์',              'list',   'round', false, false, '{"ADMIN":"edit","SUP":"edit","MGR":"view","team:A":"edit","team:B":"edit"}', '{สถานะออเดอร์}', 110),
 ('fb',     'Feedback',                  'text',   'round', false, false, '{"ADMIN":"edit","SUP":"edit","MGR":"view","team:C":"edit"}', '{Feedback}', 120),
 ('hist',   'ประวัติลีด (ประเภทลีด)',    'list',   'round', false, false, '{"ADMIN":"edit","SUP":"edit","MGR":"view","team:C":"edit"}', '{ผลการโทร,ประวัติลีด}', 130),
 ('od',     'วันที่ออเดอร์เดิม',          'date',   'lead',  false, false, '{"ADMIN":"edit","SUP":"edit","MGR":"view","team:A":"view","team:B":"view","team:C":"view"}', '{วันที่ขาย}', 140),
 ('gnote',  'หมายเหตุทั่วไป',            'text',   'round', false, false, '{"ADMIN":"edit","SUP":"edit","MGR":"view","team:C":"edit"}', '{หมายเหต,หมายเหตุ}', 150),
 ('age',    'อายุลีด (วัน)',              'number', 'lead',  true,  true,  '{"ADMIN":"view","SUP":"view","MGR":"view","team:C":"view"}', '{}', 160),
 ('chk',    'เช็คออร์เดอร์/สรุปการจัดส่ง', 'list',   'round', false, false, '{"ADMIN":"edit","SUP":"edit","MGR":"view","CHK":"edit"}', '{เช็คออร์เดอร์,เช็คออร์เดอร์ /สรุปการจัดส่ง}', 170)
on conflict (key) do nothing;

insert into public.lead_field_options (field_key, label, color, synonyms, flags, sort_order) values
 ('last', 'ขายได้-COD',               '#0E8A6A', '{ขายได้/COD}', '{"close": true, "needs_order": true}', 1),
 ('last', 'ขายได้-นัดจัดส่ง',          '#2F6F5E', '{}', '{"close": true, "needs_order": true}', 2),
 ('last', 'นัดติดต่อกลับ',             '#3E7CB1', '{นัดโทรกลับ}', '{"callback": true}', 3),
 ('last', 'อัฟไม่สำเร็จ',              '#B8791F', '{}', '{"close": true}', 4),
 ('last', 'ไม่รับสาย',                 '#98A2B3', '{}', '{"no_contact": true}', 5),
 ('last', 'ไม่มีสัญญาณ',               '#C7CDD4', '{}', '{"no_contact": true}', 6),
 ('last', 'ปฏิเสธก่อนนำเสนอ/ตัดสาย',   '#C1443B', '{ปฏิเสธก่อนนำเสนอ-ตัดสาย}', '{"close": true}', 7),
 ('ost',  'รอจัดส่ง',   '#3E7CB1', '{}', '{}', 1), ('ost', 'จัดส่งแล้ว', '#0E8A6A', '{}', '{}', 2), ('ost', 'ยกเลิก', '#C1443B', '{}', '{}', 3),
 ('hist', 'AB ขายได้',     '#0E8A6A', '{ลีดของทีม AB ที่ Up&Cross sell ได้}', '{}', 1),
 ('hist', 'ทีม C ขายได้',  '#2F6F5E', '{}', '{}', 2),
 ('hist', 'ไม่เคยโทร',     '#98A2B3', '{Lead Team A&B ไม่ได้โทร}', '{}', 3),
 ('hist', 'ติดต่อไม่ได้',  '#C7CDD4', '{}', '{}', 4),
 ('hist', 'สั่งแล้วไม่รับ', '#C1443B', '{ลีดที่ไม่รับสินค้า(ตีกลับ)}', '{}', 5),
 ('hist', 'ไม่รับสาย',     '#B8791F', '{}', '{}', 6),
 ('chk',  'นัดจัดส่ง OK',  '#0E8A6A', '{}', '{}', 1), ('chk', 'ยกเลิก', '#C1443B', '{}', '{}', 2)
on conflict (field_key, label) do nothing;

insert into public.lead_cooldowns (from_team, to_team, outcome, days) values
 ('*', 'C', 'ไม่รับสาย', 3), ('*', 'C', 'ไม่มีสัญญาณ', 3), ('*', 'C', 'นัดติดต่อกลับ', 0), ('*', 'C', 'อัฟไม่สำเร็จ', 14),
 ('*', 'C', 'ปฏิเสธก่อนนำเสนอ/ตัดสาย', 14), ('*', 'C', 'ขายได้-COD', 30), ('*', 'C', 'ขายได้-นัดจัดส่ง', 30), ('*', 'C', 'สั่งแล้วไม่รับ', null), ('*', 'C', null, 7),
 ('C', 'C', 'ไม่รับสาย', 7), ('C', 'C', 'ไม่มีสัญญาณ', 7), ('C', 'C', 'อัฟไม่สำเร็จ', 30), ('C', 'C', 'ปฏิเสธก่อนนำเสนอ/ตัดสาย', 30),
 ('C', 'C', 'ขายได้-COD', 45), ('C', 'C', 'ขายได้-นัดจัดส่ง', 45), ('C', 'C', null, 14)
on conflict do nothing;

insert into public.app_settings (key, value) values ('schema_version', '15'::jsonb)
on conflict (key) do update set value = excluded.value;
notify pgrst, 'reload schema';

-- ----- migration 20261219_lead_import.sql -----
-- TSM ระบบแบ่งลีด · เฟส 2: นำเข้าลีด (schema 16)
-- นำเข้าแยกจากการแบ่ง: ลีดเข้า "คลังรอแบ่ง" (pool) หรือมอบงานตามผู้ถือในไฟล์ทันที
-- ลีดที่มีในระบบแล้ว → แยกเป็นกรณี (_lead_case) ให้ซุปเลือกวิธีจัดการ · ข้อมูลที่พนักงานกรอก (ค่าของรอบที่เปิดอยู่) ไฟล์ไม่เขียนทับ

-- กรณีของออเดอร์หนึ่งเมื่อจะนำเข้าให้ทีม p_team (ผู้ถือในไฟล์ p_holder ถ้ามี)
create or replace function public._lead_case(p_order text, p_team text, p_holder uuid)
returns table (lead_id uuid, round_id uuid, lead_case text, holder uuid, available_from date)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare l uuid; r public.lead_rounds; d int;
begin
  select id into l from public.leads where order_no = p_order;
  if l is null then return query select null::uuid, null::uuid, 'new', null::uuid, null::date; return; end if;
  select * into r from public.lead_rounds where lead_rounds.lead_id = l and status <> 'closed';
  if found then
    return query select l, r.id,
      case when r.team is distinct from p_team then 'open_other_team'
           when p_holder is not null and r.employee_id is not null and r.employee_id <> p_holder then 'held_other'
           else 'open_same' end, r.employee_id, r.available_from;
    return;
  end if;
  select * into r from public.lead_rounds where lead_rounds.lead_id = l order by round_no desc limit 1;
  if not found then return query select l, null::uuid, 'reopen', null::uuid, null::date; return; end if;
  d := public.lead_cooldown_days(r.team, p_team, coalesce(r.outcome, r.data ->> 'hist'));
  if d < 0 then return query select l, r.id, 'never', null::uuid, null::date;
  elsif coalesce(r.closed_at, r.updated_at)::date + d > current_date then return query select l, r.id, 'waiting', null::uuid, coalesce(r.closed_at, r.updated_at)::date + d;
  else return query select l, r.id, 'reopen', null::uuid, null::date; end if;
end; $$;

-- ตรวจก่อนนำเข้า: p_orders และ p_holders (รหัสพนักงาน) เรียงคู่กัน
create or replace function public.lead_import_preview(p_orders text[], p_team text, p_holders text[] default null)
returns table (order_no text, lead_case text, holder_code text, available_from date)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.has_perm('manageLeads') then raise exception 'ไม่มีสิทธิ์นำเข้าลีด'; end if;
  return query
  select o.v, c.lead_case, e2.emp_code, c.available_from
  from unnest(p_orders, coalesce(p_holders, array_fill(null::text, array[cardinality(p_orders)]))) with ordinality as o(v, h, i)
  left join public.employees e on e.emp_code = o.h
  cross join lateral public._lead_case(o.v, p_team, e.id) c
  left join public.employees e2 on e2.id = c.holder
  order by o.i;
end; $$;

-- ค่าจากไฟล์ → jsonb ของคอลัมน์ scope ที่กำหนด · ค่าที่ไม่ผ่านการตรวจย้ายไปเก็บเป็นค่าดิบ (ไม่ทำให้ทั้งไฟล์ล้ม)
create or replace function public._lead_file_values(p_values jsonb, p_scope text, inout raw jsonb, out vals jsonb)
language plpgsql stable security definer set search_path = public as $$
declare k text; v jsonb; f public.lead_fields;
begin
  vals := '{}';
  for k, v in select * from jsonb_each(coalesce(p_values, '{}')) loop
    select * into f from public.lead_fields where key = k and archived_at is null and scope = p_scope and key not in ('o', 'emp') and not calc;
    if not found then continue; end if;
    begin
      vals := vals || jsonb_build_object(k, public._lead_check_value(f, v));
    exception when others then
      raw := raw || jsonb_build_object(k, v #>> '{}');
    end;
  end loop;
end; $$;

-- นำเข้า · p_batch: {id?, file_name, sheet, team, direct} (ส่ง id เดิมเพื่อนำเข้าต่อเป็นชุด)
-- p_rows: [{order_no, holder (รหัสพนักงาน), values: {key: ค่า}, raw: {key: ค่าดิบ}}] · p_actions: {กรณี: วิธี} ตาม CASES ใน src/lib/leadImport.js
create or replace function public.lead_import_commit(p_batch jsonb, p_rows jsonb, p_actions jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare b public.lead_batches; team text := p_batch ->> 'team'; direct boolean := coalesce((p_batch ->> 'direct')::boolean, false);
  x jsonb; c record; act text; emp uuid; lid uuid; rid uuid; lv record; rv record; fraw jsonb; st text; rno int;
  counts jsonb := '{}'; n_done int := 0; n_skip int := 0; unknown_holders text[] := '{}'; closes boolean; avail date;
  acts constant jsonb := '{"new":"import","open_same":"skip","held_other":"keep","open_other_team":"move","reopen":"reopen","waiting":"wait","never":"skip"}';
begin
  if not public.has_perm('manageLeads') then raise exception 'ไม่มีสิทธิ์นำเข้าลีด'; end if;
  if not exists (select 1 from public.teams where code = team) then raise exception 'ไม่พบทีม %', team; end if;
  if p_batch ? 'id' then
    select * into b from public.lead_batches where id = (p_batch ->> 'id')::uuid for update;
    if not found then raise exception 'ไม่พบชุดนำเข้า'; end if;
  else
    insert into public.lead_batches (file_name, sheet, team, summary) values (coalesce(p_batch ->> 'file_name', '-'), p_batch ->> 'sheet', team,
      jsonb_build_object('direct', direct, 'actions', p_actions)) returning * into b;
  end if;

  for x in select * from jsonb_array_elements(coalesce(p_rows, '[]')) loop
    emp := null;
    if coalesce(x ->> 'holder', '') <> '' then
      select id into emp from public.employees where emp_code = x ->> 'holder';
      if emp is null and not (x ->> 'holder' = any(unknown_holders)) then unknown_holders := unknown_holders || (x ->> 'holder'); end if;
    end if;
    select * into c from public._lead_case(public._norm_order(x ->> 'order_no'), team, emp);
    act := coalesce(p_actions ->> c.lead_case, acts ->> c.lead_case);
    counts := jsonb_set(counts, array[c.lead_case], coalesce(counts -> c.lead_case, '{}') || jsonb_build_object(act, coalesce((counts -> c.lead_case ->> act)::int, 0) + 1));
    if act in ('skip', 'keep') then n_skip := n_skip + 1; continue; end if;

    fraw := coalesce(x -> 'raw', '{}');
    select * into lv from public._lead_file_values(x -> 'values', 'lead', fraw); fraw := lv.raw;
    select * into rv from public._lead_file_values(x -> 'values', 'round', fraw); fraw := rv.raw;

    -- ลีด: ใหม่ → สร้าง · มีแล้ว → เติม/อัปเดตข้อมูลตั้งต้น (scope lead) ค่าดิบรวมกับของเดิม
    if c.lead_id is null then
      insert into public.leads (order_no, order_date, data, raw, first_batch_id)
      values (public._norm_order(x ->> 'order_no'), (lv.vals ->> 'od')::date, lv.vals, fraw, b.id) returning id into lid;
    else
      lid := c.lead_id;
      update public.leads set data = data || lv.vals, raw = leads.raw || fraw, order_date = coalesce((lv.vals ->> 'od')::date, order_date), updated_at = now() where id = lid;
    end if;

    if act = 'update_base' then
      insert into public.lead_events (lead_id, round_id, kind, detail) values (lid, c.round_id, 'import', jsonb_build_object('batch', b.id, 'case', c.lead_case, 'action', act));
      n_done := n_done + 1; continue;
    elsif act = 'pool' then
      update public.lead_rounds set status = 'pool', employee_id = null, assigned_at = null, updated_at = now() where id = c.round_id;
      insert into public.lead_events (lead_id, round_id, kind, detail) values (lid, c.round_id, 'unassign', jsonb_build_object('batch', b.id, 'from', c.holder));
      n_done := n_done + 1; continue;
    elsif act = 'move' and c.lead_case = 'held_other' then
      update public.lead_rounds set employee_id = emp, status = 'assigned', assigned_at = now(), updated_at = now() where id = c.round_id;
      insert into public.lead_events (lead_id, round_id, kind, detail) values (lid, c.round_id, 'move', jsonb_build_object('batch', b.id, 'from', c.holder, 'to', emp));
      n_done := n_done + 1; continue;
    elsif act = 'move' then  -- ยังเปิดอยู่ที่ทีมอื่น: ปิดรอบเดิมว่าย้ายทีม
      update public.lead_rounds set status = 'closed', closed_at = now(), updated_at = now(), data = data || '{"_closed_by":"ย้ายทีม"}' where id = c.round_id;
      insert into public.lead_events (lead_id, round_id, kind, detail) values (lid, c.round_id, 'close', jsonb_build_object('batch', b.id, 'reason', 'ย้ายไปทีม ' || team));
    end if;

    -- รอบใหม่: พักไว้ (ยังไม่ครบวันรอ) · มอบตามผู้ถือในไฟล์ · หรือเข้าคลังรอแบ่ง · ผลการโทรที่ปิดลีดในไฟล์ → ปิดรอบ (ไฟล์ย้อนหลัง)
    select coalesce(max(round_no), 0) + 1 into rno from public.lead_rounds where lead_id = lid;
    select coalesce((o.flags ->> 'close')::boolean, false) into closes from public.lead_field_options o where o.field_key = 'last' and o.label = rv.vals ->> 'last';
    avail := case when act = 'wait' then c.available_from end;
    st := case when coalesce(closes, false) then 'closed' when act = 'wait' then 'waiting' when direct and emp is not null then 'assigned' else 'pool' end;
    insert into public.lead_rounds (lead_id, round_no, team, employee_id, status, available_from, outcome, data, batch_id, assigned_at, closed_at)
    values (lid, rno, team, case when st in ('assigned', 'closed') and direct then emp end, st, avail, rv.vals ->> 'last', rv.vals, b.id,
      case when st = 'assigned' then now() end, case when st = 'closed' then now() end)
    returning id into rid;
    insert into public.lead_events (lead_id, round_id, kind, detail)
    values (lid, rid, 'import', jsonb_build_object('batch', b.id, 'case', c.lead_case, 'action', act, 'status', st, 'holder', emp));
    n_done := n_done + 1;
  end loop;

  update public.lead_batches set total = total + jsonb_array_length(coalesce(p_rows, '[]')), imported = imported + n_done, skipped = lead_batches.skipped + n_skip,
    summary = summary || jsonb_build_object('counts', public._jsonb_add_counts(summary -> 'counts', counts),
      'unknown_holders', coalesce(summary -> 'unknown_holders', '[]') || to_jsonb(unknown_holders))
  where id = b.id returning * into b;
  return jsonb_build_object('batch_id', b.id, 'imported', n_done, 'skipped', n_skip, 'counts', counts, 'unknown_holders', to_jsonb(unknown_holders));
end; $$;

create or replace function public._norm_order(v text) returns text language sql immutable as $$
  select regexp_replace(regexp_replace(coalesce(v, ''), '\s+', '', 'g'), '\.0+$', '');
$$;

-- รวมยอดนับ {กรณี: {วิธี: n}} ของชุดที่นำเข้าเป็นหลายครั้ง
create or replace function public._jsonb_add_counts(a jsonb, b jsonb) returns jsonb language sql immutable as $$
  select coalesce(jsonb_object_agg(c, v), '{}') from (
    select c, jsonb_object_agg(k, n) v from (
      select c, k, sum(n::int) n from (
        select c.key c, x.key k, x.value::text n from jsonb_each(coalesce(a, '{}')) c, jsonb_each_text(c.value) x
        union all select c.key, x.key, x.value::text from jsonb_each(coalesce(b, '{}')) c, jsonb_each_text(c.value) x) s
      group by c, k) t group by c) u;
$$;

-- จำรูปแบบไฟล์ (การจับคู่หัวคอลัมน์) · ซุปและผู้ดูแล
create or replace function public.lead_save_template(p_name text, p_team text, p_mapping jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm('manageLeads') then raise exception 'ไม่มีสิทธิ์'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'ตั้งชื่อรูปแบบไฟล์ก่อน'; end if;
  insert into public.lead_import_templates (name, team, mapping) values (trim(p_name), p_team, coalesce(p_mapping, '{}'))
  on conflict (name) do update set team = excluded.team, mapping = excluded.mapping;
  insert into public.lead_config_log (kind, ref, after) values ('template', trim(p_name), jsonb_build_object('team', p_team, 'mapping', p_mapping));
end; $$;

insert into public.lead_import_templates (name, team, mapping) values
  ('ไฟล์ซุปเตรียมจาก JST (Sup Assign)', 'C', '{"หมายเหตุจากผู้ขาย": "abprod"}'),
  ('ลีดทีม A/B (สด)', 'A', '{}')
on conflict (name) do nothing;

revoke all on function public._lead_case(text, text, uuid), public._lead_file_values(jsonb, text, jsonb), public._norm_order(text), public._jsonb_add_counts(jsonb, jsonb) from public, authenticated, anon;
grant execute on function public.lead_import_preview(text[], text, text[]), public.lead_import_commit(jsonb, jsonb, jsonb), public.lead_save_template(text, text, jsonb) to authenticated;
revoke execute on function public.lead_import_preview(text[], text, text[]), public.lead_import_commit(jsonb, jsonb, jsonb), public.lead_save_template(text, text, jsonb) from anon, public;

insert into public.app_settings (key, value) values ('schema_version', '16'::jsonb)
on conflict (key) do update set value = excluded.value;
notify pgrst, 'reload schema';

-- ----- migration 20261220_lead_allocate.sql -----
-- TSM ระบบแบ่งลีด · เฟส 3: แบ่งลีดจากคลัง (schema 17)
-- เลือกลีดจากคลังรอแบ่งด้วยตัวกรอง → หน้าเว็บคำนวณจำนวนต่อคน (src/lib/allocate.js) → ยืนยันครั้งเดียว ระบบสุ่มลีดให้ตามจำนวน
-- ย้อนการแบ่งได้: คืนเฉพาะลีดที่พนักงานยังไม่ได้บันทึกผล

-- ลีดที่ครบวันรอแล้ว → เข้าคลังรอแบ่ง
create or replace function public._lead_release_waiting()
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  with x as (update public.lead_rounds set status = 'pool', updated_at = now()
             where status = 'waiting' and available_from <= current_date returning id, lead_id)
  insert into public.lead_events (lead_id, round_id, kind, detail) select lead_id, id, 'release', '{"reason":"ครบวันรอ"}' from x;
  get diagnostics n = row_count;
  return n;
end; $$;

-- ลีดในคลังตามตัวกรอง · p_filter: {batches: [uuid], od_from, od_to, hist: ["AB ขายได้", ""]} ("" = ไม่มีประวัติลีด)
create or replace function public._lead_pool(p_team text, p_filter jsonb)
returns table (round_id uuid, lead_id uuid, order_date date, hist text, batch_id uuid)
language sql stable security definer set search_path = public as $$
  select r.id, r.lead_id, l.order_date, coalesce(r.data ->> 'hist', ''), r.batch_id
  from public.lead_rounds r join public.leads l on l.id = r.lead_id
  where r.status = 'pool' and r.team = p_team
    and (coalesce(jsonb_array_length(p_filter -> 'batches'), 0) = 0 or r.batch_id::text in (select jsonb_array_elements_text(p_filter -> 'batches')))
    and (p_filter ->> 'od_from' is null or l.order_date >= (p_filter ->> 'od_from')::date)
    and (p_filter ->> 'od_to' is null or l.order_date <= (p_filter ->> 'od_to')::date)
    and (p_filter -> 'hist' is null or coalesce(r.data ->> 'hist', '') in (select jsonb_array_elements_text(p_filter -> 'hist')));
$$;

create or replace function public.lead_pool_summary(p_team text, p_filter jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = public as $$
declare res jsonb;
begin
  if not public.has_perm('manageLeads') then raise exception 'ไม่มีสิทธิ์แบ่งลีด'; end if;
  perform public._lead_release_waiting();
  select jsonb_build_object(
    'ready', (select count(*) from public._lead_pool(p_team, p_filter)),
    'pool_all', (select count(*) from public.lead_rounds where status = 'pool' and team = p_team),
    'waiting', (select count(*) from public.lead_rounds where status = 'waiting' and team = p_team),
    'waiting_next', (select min(available_from) from public.lead_rounds where status = 'waiting' and team = p_team),
    'by_hist', (select coalesce(jsonb_object_agg(h, n), '{}') from (select coalesce(r.data ->> 'hist', '') h, count(*) n from public.lead_rounds r where r.status = 'pool' and r.team = p_team group by 1) x),
    'batches', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'file_name', b.file_name, 'sheet', b.sheet, 'created_at', b.created_at, 'n', x.n) order by b.created_at desc), '[]')
                from (select batch_id, count(*) n from public.lead_rounds where status = 'pool' and team = p_team group by 1) x join public.lead_batches b on b.id = x.batch_id),
    'od_min', (select min(l.order_date) from public.lead_rounds r join public.leads l on l.id = r.lead_id where r.status = 'pool' and r.team = p_team),
    'od_max', (select max(l.order_date) from public.lead_rounds r join public.leads l on l.id = r.lead_id where r.status = 'pool' and r.team = p_team)
  ) into res;
  return res;
end; $$;

-- พนักงานในทีม: มาทำงานวันนี้ไหม (ตารางวันหยุด) · ลีดค้างในมือ · กำลังโทร (เฉลี่ยโทร/วัน 28 วัน) · คะแนนผลงาน (ยอดต่อสายที่โทร เทียบในทีม 0–100)
drop function if exists public.lead_allocation_people(text, date);  -- ชนิดผลลัพธ์เปลี่ยนใน 20270125
create or replace function public.lead_allocation_people(p_team text, p_date date default current_date)
returns table (employee_id uuid, emp_code text, nickname text, working boolean, day_status text, hold int, cap numeric, score numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.has_perm('manageLeads') then raise exception 'ไม่มีสิทธิ์แบ่งลีด'; end if;
  return query
  with emps as (
    select e.id, e.emp_code, e.nickname from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active where e.team = p_team),
  perf as (
    select d.employee_id eid, avg(d.leads_called) filter (where d.leads_called > 0) cap, sum(d.sales) / nullif(sum(d.leads_called), 0) yld
    from public.tls_daily d where d.work_date between p_date - 28 and p_date - 1 and d.employee_id in (select id from emps) group by 1)
  select e.id, e.emp_code, e.nickname,
    case when ro.id is null then true else ro.shift_code is not null end,
    coalesce(ro.shift_code, lt.name, 'ยังไม่ลงตาราง'),
    (select count(*)::int from public.lead_rounds r where r.employee_id = e.id and r.status = 'assigned'),
    round(coalesce(p.cap, 0), 1),
    round(case when p.yld is null then 50 else 100 * percent_rank() over (partition by p.yld is null order by p.yld) end::numeric, 1)
  from emps e left join perf p on p.eid = e.id
  left join public.roster ro on ro.employee_id = e.id and ro.work_date = p_date
  left join public.leave_types lt on lt.code = ro.leave_code
  order by e.emp_code;
end; $$;

-- ยืนยันการแบ่ง · p_alloc: [{employee_id, n}] · สุ่มลีดจากคลังตามตัวกรองให้ตามจำนวน (แถวที่คนอื่นกำลังแบ่งอยู่ข้ามไป)
create or replace function public.lead_allocate_commit(p_team text, p_filter jsonb, p_alloc jsonb, p_mode text default 'mix', p_params jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = public as $$
declare run uuid; a jsonb; want int; got int; total_want int := 0; total_got int := 0; per jsonb := '[]';
begin
  if not public.has_perm('manageLeads') then raise exception 'ไม่มีสิทธิ์แบ่งลีด'; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_alloc, '[]')) x
             where not exists (select 1 from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active
                               where e.id = (x ->> 'employee_id')::uuid and e.team = p_team)) then
    raise exception 'มีพนักงานที่ไม่ได้อยู่ทีม % หรือไม่ได้ทำงานแล้ว', p_team;
  end if;
  perform public._lead_release_waiting();
  insert into public.allocation_runs (team, mode, params) values (p_team, p_mode, coalesce(p_params, '{}') || jsonb_build_object('filter', p_filter, 'alloc', p_alloc)) returning id into run;
  for a in select * from jsonb_array_elements(coalesce(p_alloc, '[]')) loop
    want := greatest(coalesce((a ->> 'n')::int, 0), 0);
    if want = 0 then continue; end if;
    total_want := total_want + want;
    with pick as (
      select r.id from public.lead_rounds r
      where r.id in (select round_id from public._lead_pool(p_team, p_filter)) and r.status = 'pool'
      order by random() limit want for update skip locked),
    upd as (update public.lead_rounds r set status = 'assigned', employee_id = (a ->> 'employee_id')::uuid, assigned_at = now(), allocation_run_id = run, updated_at = now()
            from pick where r.id = pick.id returning r.id, r.lead_id)
    insert into public.lead_events (lead_id, round_id, kind, detail) select lead_id, id, 'assign', jsonb_build_object('run', run, 'to', a ->> 'employee_id') from upd;
    get diagnostics got = row_count;
    total_got := total_got + got;
    per := per || jsonb_build_object('employee_id', a ->> 'employee_id', 'want', want, 'got', got);
  end loop;
  update public.allocation_runs set total = total_got where id = run;
  return jsonb_build_object('run_id', run, 'assigned', total_got, 'short', total_want - total_got, 'people', per);
end; $$;

-- ย้อนการแบ่ง: คืนลีดที่ยังไม่มีผลการโทรเข้าคลัง · ลีดที่พนักงานบันทึกแล้วคงไว้
create or replace function public.lead_allocate_undo(p_run uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare back int; kept int;
begin
  if not public.has_perm('manageLeads') then raise exception 'ไม่มีสิทธิ์แบ่งลีด'; end if;
  with x as (
    update public.lead_rounds r set status = 'pool', employee_id = null, assigned_at = null, allocation_run_id = null, updated_at = now()
    where r.allocation_run_id = p_run and r.status = 'assigned' and r.outcome is null
      and not exists (select 1 from public.lead_events ev where ev.round_id = r.id and ev.kind = 'update')
    returning r.id, r.lead_id)
  insert into public.lead_events (lead_id, round_id, kind, detail) select lead_id, id, 'unassign', jsonb_build_object('undo_run', p_run) from x;
  get diagnostics back = row_count;
  select count(*) into kept from public.lead_rounds where allocation_run_id = p_run;
  update public.allocation_runs set params = params || jsonb_build_object('undone_at', now(), 'undone', back, 'kept', kept) where id = p_run;
  return jsonb_build_object('returned', back, 'kept', kept);
end; $$;

revoke all on function public._lead_release_waiting(), public._lead_pool(text, jsonb) from public, authenticated, anon;
grant execute on function public.lead_pool_summary(text, jsonb), public.lead_allocation_people(text, date), public.lead_allocate_commit(text, jsonb, jsonb, text, jsonb), public.lead_allocate_undo(uuid) to authenticated;
revoke execute on function public.lead_pool_summary(text, jsonb), public.lead_allocation_people(text, date), public.lead_allocate_commit(text, jsonb, jsonb, text, jsonb), public.lead_allocate_undo(uuid) from anon, public;

insert into public.app_settings (key, value) values ('schema_version', '17'::jsonb)
on conflict (key) do update set value = excluded.value;
notify pgrst, 'reload schema';

-- ----- migration 20261221_my_leads.sql -----
-- TSM ระบบแบ่งลีด · เฟส 4: ลีดของฉัน (พนักงาน) (schema 18)
-- พนักงานเห็นเฉพาะลีดในมือตัวเอง และเฉพาะคอลัมน์ที่สิทธิ์ไม่ใช่ "ซ่อน" · บันทึกผลผ่าน lead_update_round (ตรวจสิทธิ์ทุกคอลัมน์)

-- วันนัดโทรกลับ: ผลการโทรที่ติดธง callback ต้องมีวันนัด
insert into public.lead_fields (key, label, kind, scope, core, calc, perms, aliases, sort_order) values
 ('cb', 'วันนัดโทรกลับ', 'date', 'round', true, false, '{"ADMIN":"edit","SUP":"edit","MGR":"view","team:A":"edit","team:B":"edit","team:C":"edit"}', '{วันนัด,นัดโทรกลับ}', 65)
on conflict (key) do nothing;

create or replace function public.lead_update_round(p_round uuid, p_values jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare aud text := public.lead_audience(); r public.lead_rounds; l public.leads; f public.lead_fields; k text; v jsonb;
  lead_new jsonb; round_new jsonb; opt record; merged jsonb; closes boolean := false;
begin
  if aud is null then raise exception 'ไม่มีสิทธิ์'; end if;
  select * into r from public.lead_rounds where id = p_round for update;
  if not found then raise exception 'ไม่พบลีด'; end if;
  if aud like 'team:%' and (r.employee_id is distinct from public.my_employee() or r.status <> 'assigned') then
    raise exception 'ลีดนี้ไม่ได้อยู่ในมือคุณ';
  end if;
  select * into l from public.leads where id = r.lead_id for update;
  lead_new := l.data; round_new := r.data;
  for k, v in select * from jsonb_each(coalesce(p_values, '{}'::jsonb)) loop
    if k in ('o', 'emp') then raise exception 'คอลัมน์ % แก้จากที่นี่ไม่ได้', k; end if;
    select * into f from public.lead_fields where key = k;
    if not found then raise exception 'ไม่มีคอลัมน์ %', k; end if;
    if public._lead_access(f, aud) <> 'edit' then raise exception 'ไม่มีสิทธิ์แก้ %', f.label; end if;
    v := public._lead_check_value(f, v);
    if f.scope = 'lead' then lead_new := jsonb_set(lead_new, array[k], v); else round_new := jsonb_set(round_new, array[k], v); end if;
  end loop;
  -- ผลการโทรที่ปิดลีด / ต้องมีเลขออเดอร์ใหม่และยอดขาย
  merged := lead_new || round_new;
  select o.* into opt from public.lead_field_options o where o.field_key = 'last' and o.label = merged ->> 'last';
  if found then closes := coalesce((opt.flags ->> 'close')::boolean, false); end if;
  if found and coalesce((opt.flags ->> 'callback')::boolean, false) and coalesce(merged ->> 'cb', '') = '' then
    raise exception '"%" ต้องใส่วันนัดโทรกลับ', opt.label;
  end if;
  if found and coalesce((opt.flags ->> 'needs_order')::boolean, false)
     and (coalesce(merged ->> 'newo', '') = '' or coalesce(merged ->> 'amt', '') = '') then
    raise exception '"%" ต้องใส่ New Order และยอดขาย', opt.label;
  end if;
  update public.leads set data = lead_new, order_date = coalesce((lead_new ->> 'od')::date, order_date), updated_at = now() where id = l.id;
  update public.lead_rounds set data = round_new, outcome = round_new ->> 'last', updated_at = now(),
    status = case when closes then 'closed' else status end,
    closed_at = case when closes then coalesce(closed_at, now()) else closed_at end
  where id = r.id returning * into r;
  insert into public.lead_events (lead_id, round_id, kind, detail)
  values (l.id, r.id, 'update', jsonb_build_object('values', p_values, 'status', r.status));
  return jsonb_build_object('round', to_jsonb(r), 'lead', lead_new);
end; $$;

-- คอลัมน์ที่ผู้ใช้คนนี้เห็น (ไม่รวมที่ซ่อน) พร้อมสิทธิ์และตัวเลือก
create or replace function public.my_lead_fields()
returns table (key text, label text, kind text, access text, sort_order int, options jsonb)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare aud text := public.lead_audience();
begin
  if aud is null then raise exception 'ไม่มีสิทธิ์'; end if;
  return query
  select f.key, f.label, f.kind, public._lead_access(f, aud), f.sort_order,
    coalesce((select jsonb_agg(jsonb_build_object('label', o.label, 'color', o.color, 'flags', o.flags) order by o.sort_order)
              from public.lead_field_options o where o.field_key = f.key and o.archived_at is null), '[]')
  from public.lead_fields f
  where public._lead_access(f, aud) <> 'hide' and f.key <> 'emp'
  order by f.sort_order;
end; $$;

-- ลีดในมือ (open) หรือที่ปิดแล้วใน 30 วัน (done) · ค่าเฉพาะคอลัมน์ที่เห็น · od = วันที่ออเดอร์เดิม · age = อายุลีด (วัน)
create or replace function public.my_leads(p_view text default 'open')
returns table (round_id uuid, order_no text, round_no int, status text, assigned_at timestamptz, closed_at timestamptz, updated_at timestamptz, vals jsonb)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee(); aud text := public.lead_audience(); vis text[];
begin
  if me is null then raise exception 'เฉพาะพนักงาน'; end if;
  select array_agg(f.key) into vis from public.lead_fields f where public._lead_access(f, aud) <> 'hide';
  return query
  select r.id, l.order_no, r.round_no, r.status, r.assigned_at, r.closed_at, r.updated_at,
    (select coalesce(jsonb_object_agg(e.key, e.value), '{}') from jsonb_each(
       l.data || r.data || jsonb_build_object('od', l.order_date, 'age', current_date - l.order_date)) e
     where e.key = any(vis) and e.value <> 'null'::jsonb)
  from public.lead_rounds r join public.leads l on l.id = r.lead_id
  where r.employee_id = me
    and case when p_view = 'done' then r.status = 'closed' and r.closed_at > now() - interval '30 days' else r.status = 'assigned' end
  order by r.assigned_at desc nulls last, l.order_no;
end; $$;

-- ประวัติของลีด (ทุกรอบ ทุกทีม) สำหรับลีดในมือตัวเอง · แสดงเฉพาะเหตุการณ์และผลการโทร ไม่แสดงค่าคอลัมน์ที่ซ่อน
drop function if exists public.my_lead_history(uuid);
create or replace function public.my_lead_history(p_round uuid)
returns table (at timestamptz, kind text, round_no int, team text, outcome text, who text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare l uuid;
begin
  select r.lead_id into l from public.lead_rounds r where r.id = p_round and r.employee_id = public.my_employee();
  if l is null then raise exception 'ลีดนี้ไม่ได้อยู่ในมือคุณ'; end if;
  return query
  select ev.at, ev.kind, r.round_no, r.team, ev.detail -> 'values' ->> 'last',
    coalesce(nullif(p.display_name, ''), case when ev.kind in ('release') then 'ระบบ' else '' end)
  from public.lead_events ev left join public.lead_rounds r on r.id = ev.round_id left join public.profiles p on p.id = ev.actor
  where ev.lead_id = l order by ev.at desc limit 50;
end; $$;

grant execute on function public.my_lead_fields(), public.my_leads(text), public.my_lead_history(uuid) to authenticated;
revoke execute on function public.my_lead_fields(), public.my_leads(text), public.my_lead_history(uuid) from anon, public;

insert into public.app_settings (key, value) values ('schema_version', '18'::jsonb)
on conflict (key) do update set value = excluded.value;
notify pgrst, 'reload schema';

-- ----- migration 20261222_lead_settings.sql -----
-- TSM ระบบแบ่งลีด · เฟส 5: หน้าตั้งค่า (schema 19)
-- ผู้ดูแลระบบ: คอลัมน์ ตัวเลือก สิทธิ์ (lead_set_field มีแล้ว) + ดูค่าที่มีอยู่จริงก่อนแปลงข้อความเป็นรายการ
-- ผู้ดูแลและซุป: วันรอ (เพิ่ม/ลบ) และกติกาการแบ่งต่อทีม (app_settings.lead_alloc_rules)

-- ค่าที่มีอยู่จริงของคอลัมน์ (ทั้งในลีดและรอบ) พร้อมจำนวน · ใช้ตอนแปลงข้อความ → รายการ
create or replace function public.lead_field_values(p_key text)
returns table (value text, n bigint)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare sc text;
begin
  if not public.has_perm('manageUsers') then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  select scope into sc from public.lead_fields where key = p_key;
  if sc is null then raise exception 'ไม่มีคอลัมน์ %', p_key; end if;
  return query
  select v, count(*) from (
    select case when sc = 'lead' then l.data ->> p_key end v from public.leads l where sc = 'lead'
    union all select r.data ->> p_key from public.lead_rounds r where sc = 'round'
    union all select l.raw ->> p_key from public.leads l) x
  where coalesce(trim(v), '') <> '' group by v order by count(*) desc, v limit 200;
end; $$;

-- ลบกติกาวันรอ (ช่องว่าง = กลับไปใช้ค่ากลางของเส้นทาง)
create or replace function public.lead_clear_cooldown(p_from text, p_to text, p_outcome text)
returns void language plpgsql security definer set search_path = public as $$
declare old jsonb;
begin
  if not public.has_perm('manageLeads') then raise exception 'ไม่มีสิทธิ์ตั้งวันรอ'; end if;
  delete from public.lead_cooldowns c where from_team = coalesce(p_from, '*') and to_team = coalesce(p_to, '*') and coalesce(outcome, '') = coalesce(p_outcome, '')
  returning to_jsonb(c) into old;
  if old is not null then
    insert into public.lead_config_log (kind, ref, before) values ('cooldown', coalesce(p_from, '*') || '→' || coalesce(p_to, '*') || ':' || coalesce(p_outcome, '*'), old);
  end if;
end; $$;

-- กติกาการแบ่งต่อทีม · p_rules: {"A": {"mode":"mix","min":300,"max":620,"deductHold":true,"returnDays":3}, ...}
create or replace function public.lead_set_alloc_rules(p_rules jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare t text; r jsonb; old jsonb;
begin
  if not public.has_perm('manageLeads') then raise exception 'ไม่มีสิทธิ์ตั้งกติกาการแบ่ง'; end if;
  for t, r in select * from jsonb_each(coalesce(p_rules, '{}')) loop
    if not exists (select 1 from public.teams where code = t) then raise exception 'ไม่พบทีม %', t; end if;
    if coalesce(r ->> 'mode', '') not in ('equal', 'cap', 'mix') then raise exception 'วิธีแบ่งของทีม % ไม่ถูกต้อง', t; end if;
    if coalesce((r ->> 'min')::int, 0) < 0 or coalesce((r ->> 'max')::int, 0) < coalesce((r ->> 'min')::int, 0) then
      raise exception 'ทีม %: สูงสุดต้องไม่น้อยกว่าขั้นต่ำ', t;
    end if;
  end loop;
  select value into old from public.app_settings where key = 'lead_alloc_rules';
  insert into public.app_settings (key, value, updated_at) values ('lead_alloc_rules', p_rules, now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
  insert into public.lead_config_log (kind, ref, before, after) values ('alloc_rules', 'lead_alloc_rules', old, p_rules);
end; $$;

insert into public.app_settings (key, value) values ('lead_alloc_rules', '{
  "A": {"mode": "mix", "min": 300, "max": 620, "deductHold": true, "returnDays": 3},
  "B": {"mode": "mix", "min": 300, "max": 620, "deductHold": true, "returnDays": 3},
  "C": {"mode": "cap", "min": 280, "max": 520, "deductHold": true, "returnDays": 7}}'::jsonb)
on conflict (key) do nothing;

grant execute on function public.lead_field_values(text), public.lead_clear_cooldown(text, text, text), public.lead_set_alloc_rules(jsonb) to authenticated;
revoke execute on function public.lead_field_values(text), public.lead_clear_cooldown(text, text, text), public.lead_set_alloc_rules(jsonb) from anon, public;

insert into public.app_settings (key, value) values ('schema_version', '19'::jsonb)
on conflict (key) do update set value = excluded.value;
notify pgrst, 'reload schema';

-- ----- migration 20261223_lead_track.sql -----
-- TSM ระบบแบ่งลีด · เฟส 6: ติดตาม · รายการลีด+ประวัติ · ส่งออก · คืนลีดอัตโนมัติ · ยกเลิกชุดนำเข้า (schema 20)
-- "วันนี้" นับตามเวลาไทย

create or replace function public._bkk_today() returns date language sql stable as $$ select (now() at time zone 'Asia/Bangkok')::date $$;

-- ผู้ใช้ภายใน (ไม่ใช่พนักงาน) ที่ยังใช้งานอยู่
create or replace function public._lead_internal() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.lead_audience() not like 'team:%', false);
$$;

-- ติดตามรายคนวันนี้ · ค้าง = มอบไปแล้วยังไม่มีผลการโทรเกินจำนวนวันคืนลีดอัตโนมัติของทีม (ค่าเริ่มต้น 3)
create or replace function public.lead_track(p_team text)
returns table (employee_id uuid, emp_code text, nickname text, hold int, untouched int, stale int, cb_due int,
               touched_today int, closed_today int, sold_today int, sales_today numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare d int; today date := public._bkk_today();
begin
  if not public._lead_internal() then raise exception 'ไม่มีสิทธิ์ดูการติดตามลีด'; end if;
  select coalesce(nullif((value -> p_team ->> 'returnDays')::int, 0), 3) into d from public.app_settings where key = 'lead_alloc_rules';
  d := coalesce(d, 3);
  return query
  with emps as (select e.id, e.emp_code, e.nickname from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active where e.team = p_team),
  upd as (select distinct ev.round_id from public.lead_events ev where ev.kind = 'update'),
  tod as (select distinct ev.round_id from public.lead_events ev where ev.kind = 'update' and (ev.at at time zone 'Asia/Bangkok')::date = today)
  select e.id, e.emp_code, e.nickname,
    count(r.id) filter (where r.status = 'assigned')::int,
    count(r.id) filter (where r.status = 'assigned' and r.outcome is null and r.id not in (select round_id from upd))::int,
    count(r.id) filter (where r.status = 'assigned' and r.outcome is null and r.id not in (select round_id from upd) and r.assigned_at < now() - make_interval(days => d))::int,
    count(r.id) filter (where r.status = 'assigned' and (r.data ->> 'cb')::date <= today)::int,
    count(r.id) filter (where r.id in (select round_id from tod))::int,
    count(r.id) filter (where r.status = 'closed' and (r.closed_at at time zone 'Asia/Bangkok')::date = today)::int,
    count(r.id) filter (where r.status = 'closed' and (r.closed_at at time zone 'Asia/Bangkok')::date = today and coalesce(r.data ->> 'newo', '') <> '')::int,
    coalesce(sum((r.data ->> 'amt')::numeric) filter (where r.status = 'closed' and (r.closed_at at time zone 'Asia/Bangkok')::date = today and coalesce(r.data ->> 'newo', '') <> ''), 0)
  from emps e left join public.lead_rounds r on r.employee_id = e.id and r.team = p_team
  group by e.id, e.emp_code, e.nickname order by e.emp_code;
end; $$;

-- รายการลีด (รอบล่าสุดของแต่ละลีด) · p_filter: {team, status, employee_id, outcome ("" = ยังไม่โทร), hist, batch, q, od_from, od_to}
create or replace function public.lead_list(p_filter jsonb default '{}', p_limit int default 200, p_offset int default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare res jsonb; f jsonb := coalesce(p_filter, '{}');
begin
  if not public._lead_internal() then raise exception 'ไม่มีสิทธิ์ดูรายการลีด'; end if;
  with cur as (
    select distinct on (r.lead_id) r.*, l.order_no, l.order_date, l.data ldata
    from public.lead_rounds r join public.leads l on l.id = r.lead_id order by r.lead_id, r.round_no desc),
  x as (
    select c.*, e.emp_code, e.nickname from cur c left join public.employees e on e.id = c.employee_id
    where (f ->> 'team' is null or c.team = f ->> 'team')
      and (f ->> 'status' is null or c.status = f ->> 'status')
      and (f ->> 'employee_id' is null or c.employee_id = (f ->> 'employee_id')::uuid)
      and (f ->> 'outcome' is null or coalesce(c.outcome, '') = f ->> 'outcome')
      and (f ->> 'hist' is null or coalesce(c.data ->> 'hist', '') = f ->> 'hist')
      and (f ->> 'batch' is null or c.batch_id = (f ->> 'batch')::uuid)
      and (f ->> 'od_from' is null or c.order_date >= (f ->> 'od_from')::date)
      and (f ->> 'od_to' is null or c.order_date <= (f ->> 'od_to')::date)
      and (coalesce(f ->> 'q', '') = '' or c.order_no like (f ->> 'q') || '%' or c.ldata ->> 'p' ilike '%' || (f ->> 'q') || '%'))
  select jsonb_build_object('total', (select count(*) from x), 'rows', coalesce((select jsonb_agg(jsonb_build_object(
      'lead_id', lead_id, 'round_id', id, 'order_no', order_no, 'team', team, 'round_no', round_no, 'status', status, 'emp_code', emp_code, 'nickname', nickname,
      'outcome', outcome, 'assigned_at', assigned_at, 'closed_at', closed_at, 'updated_at', updated_at, 'available_from', available_from,
      'vals', ldata || data || jsonb_build_object('od', order_date)) order by order_no)
    from (select * from x order by order_no limit greatest(least(coalesce(p_limit, 200), 5000), 1) offset greatest(coalesce(p_offset, 0), 0)) y), '[]'))
  into res;
  return res;
end; $$;

-- ประวัติลีดเต็ม (ผู้ใช้ภายใน)
create or replace function public.lead_history(p_lead uuid)
returns table (at timestamptz, kind text, round_no int, team text, detail jsonb, who text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public._lead_internal() then raise exception 'ไม่มีสิทธิ์ดูประวัติลีด'; end if;
  return query
  select ev.at, ev.kind, r.round_no, r.team, ev.detail, coalesce(nullif(p.display_name, ''), case when ev.actor is null then 'ระบบ' else '' end)
  from public.lead_events ev left join public.lead_rounds r on r.id = ev.round_id left join public.profiles p on p.id = ev.actor
  where ev.lead_id = p_lead order by ev.at desc, ev.id desc limit 200;
end; $$;

-- คืนลีดอัตโนมัติ: มอบไปแล้วไม่มีผลการโทรเกิน returnDays วัน (ตั้งต่อทีม, 0 = ไม่คืน) → กลับเข้าคลัง
create or replace function public._lead_auto_return()
returns int language plpgsql security definer set search_path = public as $$
declare t text; r jsonb; n int := 0; k int;
begin
  for t, r in select * from jsonb_each(coalesce((select value from public.app_settings where key = 'lead_alloc_rules'), '{}')) loop
    if coalesce((r ->> 'returnDays')::int, 0) <= 0 then continue; end if;
    with x as (
      update public.lead_rounds q set status = 'pool', employee_id = null, assigned_at = null, updated_at = now()
      where q.team = t and q.status = 'assigned' and q.outcome is null and q.assigned_at < now() - make_interval(days => (r ->> 'returnDays')::int)
        and not exists (select 1 from public.lead_events ev where ev.round_id = q.id and ev.kind = 'update')
      returning q.id, q.lead_id)
    insert into public.lead_events (lead_id, round_id, kind, detail)
    select lead_id, id, 'unassign', jsonb_build_object('reason', 'คืนอัตโนมัติ: ไม่มีผลการโทรเกิน ' || (r ->> 'returnDays') || ' วัน') from x;
    get diagnostics k = row_count; n := n + k;
  end loop;
  perform public._lead_release_waiting();
  return n;
end; $$;
create or replace function public.lead_auto_return_now()
returns int language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm('manageLeads') then raise exception 'ไม่มีสิทธิ์คืนลีด'; end if;
  return public._lead_auto_return();
end; $$;

-- ยกเลิกชุดนำเข้า (ผู้ดูแลระบบ): ได้เฉพาะชุดที่ยังไม่มีใครบันทึกผล/แบ่ง/ย้าย และไม่ได้ไปปิดหรือแก้รอบของชุดอื่น
-- ลบรอบของชุดนี้ ประวัติของรอบเหล่านั้น และลีดที่เกิดจากชุดนี้ซึ่งไม่เหลือรอบอื่น · บันทึกไว้ใน lead_config_log
create or replace function public._lead_events_immutable() returns trigger language plpgsql as $$
begin
  if current_setting('tsm.lead_purge', true) = 'on' then return old; end if;
  raise exception 'ประวัติลีดแก้หรือลบไม่ได้';
end; $$;

create or replace function public.lead_batch_cancel(p_batch uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b public.lead_batches; n_rounds int; n_leads int; bad int;
begin
  if not public.has_perm('manageUsers') then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  select * into b from public.lead_batches where id = p_batch for update;
  if not found then raise exception 'ไม่พบชุดนำเข้า'; end if;
  select count(*) into bad from public.lead_events ev
  where ev.round_id in (select id from public.lead_rounds where batch_id = p_batch) and ev.kind <> 'import';
  if bad > 0 then raise exception 'ยกเลิกไม่ได้: ลีดในชุดนี้ถูกแบ่ง บันทึกผล หรือย้ายไปแล้ว % รายการ', bad; end if;
  select count(*) into bad from public.lead_events ev
  where ev.kind in ('import', 'close', 'move', 'unassign') and ev.detail ->> 'batch' = p_batch::text
    and coalesce(ev.detail ->> 'action', ev.kind) in ('update_base', 'pool', 'move', 'close', 'unassign');
  if bad > 0 then raise exception 'ยกเลิกไม่ได้: ชุดนี้ไปแก้ลีดหรือรอบที่มีอยู่เดิม % รายการ', bad; end if;
  perform set_config('tsm.lead_purge', 'on', true);
  delete from public.lead_events where round_id in (select id from public.lead_rounds where batch_id = p_batch) or detail ->> 'batch' = p_batch::text;
  delete from public.lead_rounds where batch_id = p_batch;
  get diagnostics n_rounds = row_count;
  delete from public.lead_events ev where ev.lead_id in (select id from public.leads l where l.first_batch_id = p_batch and not exists (select 1 from public.lead_rounds r where r.lead_id = l.id));
  delete from public.leads l where l.first_batch_id = p_batch and not exists (select 1 from public.lead_rounds r where r.lead_id = l.id);
  get diagnostics n_leads = row_count;
  update public.leads set first_batch_id = null where first_batch_id = p_batch;
  perform set_config('tsm.lead_purge', 'off', true);
  delete from public.lead_batches where id = p_batch;
  insert into public.lead_config_log (kind, ref, before, after) values ('batch_cancel', b.file_name, to_jsonb(b), jsonb_build_object('rounds', n_rounds, 'leads', n_leads));
  return jsonb_build_object('rounds', n_rounds, 'leads', n_leads);
end; $$;

-- ตั้งเวลาคืนลีดทุกวัน 00:05 น. (เวลาไทย = 17:05 UTC) ถ้าเปิด pg_cron ไว้ · ไม่มีก็ใช้ปุ่ม "คืนลีดค้างตอนนี้" ในหน้าติดตาม
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'tsm-lead-auto-return';
    perform cron.schedule('tsm-lead-auto-return', '5 17 * * *', 'select public._lead_auto_return()');
  end if;
exception when others then raise notice 'ตั้งเวลาคืนลีดอัตโนมัติไม่ได้ (%): ใช้ปุ่มในหน้าติดตามแทน', sqlerrm;
end $$;

revoke all on function public._bkk_today(), public._lead_internal(), public._lead_auto_return() from public, authenticated, anon;
grant execute on function public.lead_track(text), public.lead_list(jsonb, int, int), public.lead_history(uuid), public.lead_auto_return_now(), public.lead_batch_cancel(uuid) to authenticated;
revoke execute on function public.lead_track(text), public.lead_list(jsonb, int, int), public.lead_history(uuid), public.lead_auto_return_now(), public.lead_batch_cancel(uuid) from anon, public;

insert into public.app_settings (key, value) values ('schema_version', '20'::jsonb)
on conflict (key) do update set value = excluded.value;
notify pgrst, 'reload schema';

-- ----- migration 20261224_qam.sql -----
-- TSM · คะแนน QA จากระบบ QAM (schema 21)
-- QAM เก็บคะแนน ระบบนี้เก็บสำเนาไว้แสดงผล (อ่านอย่างเดียว) · ดึงทุกวัน 19:00 น. เวลาไทย (12:00 UTC) และกด "ดึงตอนนี้" ได้
-- ผู้ดูแลระบบวาง "รหัสเชื่อมต่อ" (QAM1.…) จาก QAM → ตั้งค่า → เชื่อมระบบอื่น ในหน้าเว็บ · รหัส API เก็บในฐานข้อมูลนี้เท่านั้น ไม่มีหน้าเว็บไหนอ่านกลับได้
-- เรียก API เดียวกับ TMS: POST {QAM}/rest/v1/rpc/qa_api_department {p_month} (headers apikey + x-api-key)
-- pg_net ทำงานแบบไม่รอผล: งานที่ 2 เก็บคำตอบทุก 5 นาที · เก็บเฉพาะคนที่รหัสตรงกับพนักงานใน TSM

do $$ begin create extension if not exists pg_net with schema extensions; exception when others then raise notice 'ไม่มี pg_net: ดึงคะแนน QA ไม่ได้จนกว่าจะเปิด'; end $$;
do $$ begin create extension if not exists pg_cron with schema pg_catalog; exception when others then raise notice 'ไม่มี pg_cron: ใช้ปุ่มดึงตอนนี้แทน'; end $$;

create table if not exists public.qam_config (
  id int primary key default 1 check (id = 1),
  api_url text not null,
  anon_key text not null,
  api_key text not null,
  enabled boolean not null default true,
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
alter table public.qam_config enable row level security;
revoke all on public.qam_config from public, anon, authenticated;   -- ไม่มีใครอ่านจากหน้าเว็บได้

create table if not exists public.qam_people (
  month date not null,
  emp_code text not null,
  employee_id uuid references public.employees(id) on delete set null,
  department text,
  staff_view jsonb not null default '{}'::jsonb,
  supervisor_view jsonb not null default '{}'::jsonb,
  fetched_at timestamptz not null default now(),
  primary key (month, emp_code)
);
create index if not exists idx_qam_people_emp on public.qam_people(employee_id, month);
create table if not exists public.qam_overview (
  month date not null, department text not null, data jsonb not null, fetched_at timestamptz not null default now(), primary key (month, department));
create table if not exists public.qam_sync_log (
  id bigint generated always as identity primary key,
  requested_at timestamptz not null default now(),
  month date not null,
  request_id bigint,
  status text not null default 'PENDING' check (status in ('PENDING', 'DONE', 'ERROR')),
  http_status int, people int, error text, finished_at timestamptz);
do $$ declare t text; begin
  foreach t in array array['qam_people', 'qam_overview', 'qam_sync_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('create policy %I on public.%I for select using ((select public.is_active_user()))', t || '_select', t);
  end loop;
end $$;

-- ผู้ดูแลระบบ (หรืองานตั้งเวลาที่ไม่มีผู้ใช้)
create or replace function public._qam_admin() returns void language plpgsql stable security definer set search_path = public as $$
begin if auth.uid() is not null and not public.has_perm('manageUsers') then raise exception 'เฉพาะผู้ดูแลระบบ'; end if; end; $$;

-- เชื่อมต่อจากหน้าเว็บ: ข้อมูลจากรหัสเชื่อมต่อ QAM1 (หน้าเว็บถอดรหัสแล้วส่งมา)
create or replace function public.qam_connect(p_url text, p_anon text, p_key text)
returns text language plpgsql security definer set search_path = public as $$
declare u text := rtrim(trim(coalesce(p_url, '')), '/');
begin
  perform public._qam_admin();
  if u !~ '^https://[a-z0-9-]+\.supabase\.co$' then raise exception 'ลิงก์ QAM ไม่ถูกต้อง (ต้องเป็น https://….supabase.co)'; end if;
  if coalesce(trim(p_anon), '') = '' or coalesce(trim(p_key), '') = '' then raise exception 'รหัสเชื่อมต่อไม่ครบ ลองคัดลอกจาก QAM ใหม่'; end if;
  insert into public.qam_config (id, api_url, anon_key, api_key) values (1, u, trim(p_anon), trim(p_key))
  on conflict (id) do update set api_url = excluded.api_url, anon_key = excluded.anon_key, api_key = excluded.api_key, enabled = true, updated_by = auth.uid(), updated_at = now();
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname in ('tsm-qam-sync', 'tsm-qam-collect');
    perform cron.schedule('tsm-qam-sync', '0 12 * * *', 'select public.qam_sync_now()');      -- 19:00 เวลาไทย
    perform cron.schedule('tsm-qam-collect', '*/5 * * * *', 'select public.qam_collect()');
    return 'เชื่อมแล้ว: ดึงคะแนน QA ทุกวัน 19:00';
  end if;
  return 'เชื่อมแล้ว แต่ยังไม่ได้เปิด Cron ใน Supabase: กด "ดึงตอนนี้" เอง หรือเปิด Cron แล้วเชื่อมใหม่';
end; $$;

create or replace function public.qam_disconnect()
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._qam_admin();
  update public.qam_config set enabled = false, updated_by = auth.uid(), updated_at = now() where id = 1;
  if to_regclass('cron.job') is not null then perform cron.unschedule(jobid) from cron.job where jobname in ('tsm-qam-sync', 'tsm-qam-collect'); end if;
end; $$;

-- สถานะ (ไม่ส่งรหัสกลับ)
create or replace function public.qam_status()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c public.qam_config;
begin
  if not public.is_active_user() then raise exception 'ไม่มีสิทธิ์'; end if;
  select * into c from public.qam_config where id = 1;
  return jsonb_build_object('connected', coalesce(c.enabled, false), 'host', substring(c.api_url from 'https://([^.]+)'), 'updated_at', c.updated_at,
    'net', to_regclass('net._http_response') is not null or exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'net' and p.proname = 'http_post'),
    'cron', to_regclass('cron.job') is not null and exists (select 1 from cron.job where jobname = 'tsm-qam-sync'));
exception when undefined_table then
  return jsonb_build_object('connected', coalesce(c.enabled, false), 'host', substring(c.api_url from 'https://([^.]+)'), 'updated_at', c.updated_at, 'net', false, 'cron', false);
end; $$;

create or replace function public.qam_request(p_month date)
returns bigint language plpgsql security definer set search_path = public, extensions as $$
declare c public.qam_config; rid bigint;
begin
  select * into c from public.qam_config where id = 1 and enabled;
  if c.id is null then raise exception 'ยังไม่ได้เชื่อมกับ QAM'; end if;
  select net.http_post(url := c.api_url || '/rest/v1/rpc/qa_api_department', body := jsonb_build_object('p_month', p_month),
    headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', c.anon_key, 'x-api-key', c.api_key), timeout_milliseconds := 60000) into rid;
  insert into public.qam_sync_log (month, request_id) values (date_trunc('month', p_month)::date, rid);
  return rid;
end; $$;

-- ขอเดือนนี้ (และเดือนก่อน ในช่วง 3 วันแรกของเดือน) · ผู้ดูแลหรือคนที่ดูแลยอดขายกดเองได้
create or replace function public.qam_sync_now()
returns int language plpgsql security definer set search_path = public as $$
declare today date := (now() at time zone 'Asia/Bangkok')::date; n int := 1;
begin
  if auth.uid() is not null and not (public.has_perm('manageUsers') or public.has_perm('manageSales')) then raise exception 'ไม่มีสิทธิ์ดึงคะแนน QA'; end if;
  perform public.qam_request(date_trunc('month', today)::date);
  if extract(day from today) <= 3 then perform public.qam_request((date_trunc('month', today) - interval '1 month')::date); n := 2; end if;
  return n;
end; $$;

-- เก็บคำตอบที่มาถึงแล้ว · เก็บเฉพาะคนที่รหัสตรงกับพนักงานใน TSM
create or replace function public.qam_collect()
returns int language plpgsql security definer set search_path = public, extensions as $$
declare l record; r record; j jsonb; m date; done int := 0; n int;
begin
  if auth.uid() is not null and not public.is_active_user() then raise exception 'ไม่มีสิทธิ์'; end if;
  if to_regclass('net._http_response') is null then return 0; end if;
  for l in select * from public.qam_sync_log where status = 'PENDING' order by id loop
    execute 'select status_code, content, error_msg from net._http_response where id = $1' into r using l.request_id;
    if r is null then
      if l.requested_at < now() - interval '30 minutes' then
        update public.qam_sync_log set status = 'ERROR', error = 'ไม่ได้รับคำตอบจาก QAM', finished_at = now() where id = l.id;
      end if;
      continue;
    end if;
    if r.status_code is distinct from 200 then
      update public.qam_sync_log set status = 'ERROR', http_status = r.status_code, error = left(coalesce(r.error_msg, r.content, ''), 500), finished_at = now() where id = l.id;
      continue;
    end if;
    j := r.content::jsonb;
    m := to_date(j ->> 'month', 'YYYY-MM');
    insert into public.qam_people (month, emp_code, employee_id, department, staff_view, supervisor_view, fetched_at)
    select m, e.emp_code, e.id, p ->> 'department', coalesce(p -> 'staff_view', '{}'), coalesce(p -> 'supervisor_view', '{}'), now()
    from jsonb_array_elements(coalesce(j -> 'people', '[]')) p join public.employees e on upper(e.emp_code) = upper(p ->> 'emp_code')
    on conflict (month, emp_code) do update set employee_id = excluded.employee_id, department = excluded.department,
      staff_view = excluded.staff_view, supervisor_view = excluded.supervisor_view, fetched_at = excluded.fetched_at;
    get diagnostics n = row_count;
    delete from public.qam_people q where q.month = m
      and not exists (select 1 from jsonb_array_elements(coalesce(j -> 'people', '[]')) p where upper(p ->> 'emp_code') = upper(q.emp_code));
    insert into public.qam_overview (month, department, data, fetched_at)
    select m, o.key, o.value, now() from jsonb_each(coalesce(j -> 'overview', '{}')) o
    on conflict (month, department) do update set data = excluded.data, fetched_at = excluded.fetched_at;
    update public.qam_sync_log set status = 'DONE', http_status = 200, people = n, finished_at = now() where id = l.id;
    done := done + 1;
  end loop;
  return done;
end; $$;

-- พนักงาน: QA ของตัวเอง เฉพาะ staff_view
create or replace function public.my_qa(p_month date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); m date := date_trunc('month', coalesce(p_month, (now() at time zone 'Asia/Bangkok')::date))::date; res jsonb;
begin
  if me is null then raise exception 'เฉพาะพนักงาน'; end if;
  select jsonb_build_object('month', q.month, 'staff_view', q.staff_view, 'fetched_at', q.fetched_at) into res from public.qam_people q where q.employee_id = me and q.month = m;
  return res;
end; $$;

revoke all on function public._qam_admin(), public.qam_request(date) from public, anon, authenticated;
grant execute on function public.qam_connect(text, text, text), public.qam_disconnect(), public.qam_status(), public.qam_sync_now(), public.qam_collect(), public.my_qa(date) to authenticated;
revoke execute on function public.qam_connect(text, text, text), public.qam_disconnect(), public.qam_status(), public.qam_sync_now(), public.qam_collect(), public.my_qa(date) from anon, public;

insert into public.app_settings (key, value) values ('schema_version', '21'::jsonb)
on conflict (key) do update set value = excluded.value;
notify pgrst, 'reload schema';

-- ----- migration 20261225_staff_accounts -----

create or replace function public._force_pw()
returns boolean language sql stable as $$ select true $$;

create or replace function public._employee_close_account()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status
     and not coalesce((select is_active from public.employee_statuses where name = new.status), false) then
    update public.profiles set active = false where employee_id = new.id and active;
  end if;
  return new;
end; $$;
revoke all on function public._employee_close_account() from public, anon, authenticated;

drop trigger if exists trg_employee_close_account on public.employees;
create trigger trg_employee_close_account after update of status on public.employees
  for each row execute function public._employee_close_account();

-- คนที่ไม่ได้ทำงานอยู่แล้วแต่บัญชียังเปิด → ปิดตอนนี้
update public.profiles p set active = false from public.employees e
where p.employee_id = e.id and p.active
  and not coalesce((select is_active from public.employee_statuses s where s.name = e.status), false);


-- ----- migration 20261226_view_as -----

create table if not exists public.view_as_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  viewer uuid not null,
  employee_id uuid not null references public.employees(id) on delete cascade
);
alter table public.view_as_log enable row level security;
drop policy if exists view_as_log_select on public.view_as_log;
create policy view_as_log_select on public.view_as_log for select using ((select public.has_perm('manageUsers')));
grant select on public.view_as_log to authenticated;

-- ตรวจว่าผู้ใช้ปัจจุบันดูมุมมองของพนักงานคนนี้ได้ไหม (ไม่ได้ = raise)
create or replace function public._view_as_check(p_emp uuid)
returns void language plpgsql stable security definer set search_path = public as $$
declare p record; t text;
begin
  select role, active, permissions into p from public.profiles where id = auth.uid();
  if not found or not p.active or p.role = 'STAFF' or not coalesce((p.permissions ->> 'viewAsStaff')::boolean, false) then
    raise exception 'ไม่มีสิทธิ์ดูในมุมมองพนักงาน';
  end if;
  select team into t from public.employees where id = p_emp;
  if not found then raise exception 'ไม่พบพนักงาน'; end if;
  if jsonb_typeof(p.permissions -> 'viewAsTeams') = 'array' and jsonb_array_length(p.permissions -> 'viewAsTeams') > 0
     and not (p.permissions -> 'viewAsTeams') ? coalesce(t, '') then
    raise exception 'ไม่มีสิทธิ์ดูพนักงานทีม %', coalesce(t, '-');
  end if;
end; $$;

-- พนักงานที่กำลังดูแทน (null = ไม่ได้ดูแทน)
create or replace function public._view_as_target()
returns uuid language plpgsql stable security definer set search_path = public as $$
declare h text; e uuid;
begin
  h := nullif(trim(coalesce(current_setting('request.headers', true)::json ->> 'x-view-as', '')), '');
  if h is null then return null; end if;
  begin e := h::uuid; exception when others then raise exception 'x-view-as ไม่ถูกต้อง'; end;
  perform public._view_as_check(e);
  if current_setting('transaction_read_only') <> 'on' then
    raise exception 'กำลังดูในมุมมองพนักงาน: ดูได้อย่างเดียว แก้ไขข้อมูลไม่ได้';
  end if;
  return e;
end; $$;

create or replace function public.my_employee()
returns uuid language plpgsql stable security definer set search_path = public as $$
begin
  return coalesce(public._view_as_target(),
    (select employee_id from public.profiles where id = auth.uid() and active and role = 'STAFF'));
end; $$;

create or replace function public.lead_audience()
returns text language plpgsql stable security definer set search_path = public as $$
declare p record; v uuid := public._view_as_target();
begin
  if v is not null then return (select 'team:' || e.team from public.employees e where e.id = v and e.team is not null); end if;
  select role, active, employee_id into p from public.profiles where id = auth.uid();
  if not found or not p.active then return null; end if;
  if p.role = 'STAFF' then
    return (select 'team:' || e.team from public.employees e where e.id = p.employee_id and e.team is not null);
  end if;
  return p.role;
end; $$;

create or replace function public.my_info()
returns table (employee_id uuid, emp_code text, nickname text, full_name text, team text, team_name text, must_change_password boolean)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); viewing boolean := public._view_as_target() is not null;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  return query select e.id, e.emp_code, e.nickname, trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')), e.team, t.name,
    case when viewing then false else (select p.must_change_password from public.profiles p where p.id = auth.uid()) end
  from public.employees e left join public.teams t on t.code = e.team where e.id = me;
end; $$;

-- เริ่มดู: ตรวจสิทธิ์ + เก็บบันทึกว่าใครดูใคร
create or replace function public.view_as_start(p_emp uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._view_as_check(p_emp);
  insert into public.view_as_log (viewer, employee_id) values (auth.uid(), p_emp);
end; $$;

revoke all on function public._view_as_check(uuid), public._view_as_target() from public, anon, authenticated;
revoke all on function public.view_as_start(uuid) from public, anon;
grant execute on function public.view_as_start(uuid) to authenticated;

-- ผู้ดูแลระบบได้สิทธิ์นี้เป็นค่าเริ่มต้น (ทุกทีม) · บทบาทอื่นตั้งเองที่ "บทบาทและสิทธิ์"
update public.roles set permissions = permissions || '{"viewAsStaff": true}'::jsonb where code = 'ADMIN' and not permissions ? 'viewAsStaff';
update public.roles set permissions = permissions || '{"viewAsStaff": false}'::jsonb where code <> 'ADMIN' and not permissions ? 'viewAsStaff';


-- ----- migration 20261227_staff_game -----

-- ---------------------------------------------------------------------------
-- ตั้งค่า (ค่าเริ่มต้นอยู่ในฟังก์ชัน · ที่ผู้ดูแลแก้เก็บใน app_settings ทับเฉพาะคีย์ที่แก้)
-- ---------------------------------------------------------------------------
create or replace function public._game_defaults(p_key text)
returns jsonb language sql immutable as $$
  select case p_key
    when 'game_rules' then '{
      "daily": {"perf_per_pct": 1, "perf_cap": 150, "conv_above_team": 20, "leads_done": 10, "callbacks_done": 10, "streak_days": 5, "streak_bonus": 50},
      "monthly": {"month_target": 500, "qa_excellent": 400, "qa_good": 200, "excellent_case": 50, "improved_topic": 100, "improved_max": 3,
                  "return_min_orders": 30, "return_lt5": 400, "return_lt10": 200, "return_high_pct": 15, "return_high": -100,
                  "sales_low_pct": 60, "sales_low": -100, "qa_low_pct": 60, "qa_low": -100},
      "instant": {"qa_risk": -100, "qa_critical": -300, "callback_late": -10},
      "ranks": [{"name": "Bronze", "levels": 5, "exp": 400}, {"name": "Silver", "levels": 5, "exp": 800}, {"name": "Gold", "levels": 5, "exp": 1200},
                {"name": "Platinum", "levels": 5, "exp": 1600}, {"name": "Diamond", "levels": 5, "exp": 2000}, {"name": "Master", "levels": 5, "exp": 2400},
                {"name": "Grandmaster", "levels": 0, "exp": 2800}],
      "kudos_per_day": 5}'::jsonb
    when 'qa_staff' then '{"show_criteria": true, "mode": "number", "min_cases": 5, "show_team_avg": true, "show_prev": true}'::jsonb
    when 'qa_advice' then '{}'::jsonb
    when 'chat' then '{
      "rooms": {"team": true, "consult": true, "dm": true, "all": false},
      "admin_read": {"team": false, "consult": false, "dm": false, "all": false},
      "keep_days": {"team": 180, "consult": 365, "dm": 180, "all": 180},
      "report": true, "warn_phone": true, "files": false, "hours": null}'::jsonb
    else '{}'::jsonb end
$$;

create or replace function public._jsonb_deep_merge(a jsonb, b jsonb)
returns jsonb language sql immutable as $$
  select case when jsonb_typeof(a) = 'object' and jsonb_typeof(b) = 'object' then
    (select jsonb_object_agg(k, case when a ? k and b ? k then public._jsonb_deep_merge(a -> k, b -> k) when b ? k then b -> k else a -> k end)
     from (select jsonb_object_keys(a) k union select jsonb_object_keys(b)) ks)
  else coalesce(b, a) end
$$;

create or replace function public._setting(p_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  select public._jsonb_deep_merge(public._game_defaults(p_key), coalesce((select value from public.app_settings where key = p_key), '{}'::jsonb))
$$;

create or replace function public.game_get_setting(p_key text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if p_key not in ('game_rules', 'qa_staff', 'qa_advice', 'chat') then raise exception 'ไม่รู้จักการตั้งค่า %', p_key; end if;
  if not public.is_active_user() and public.my_employee() is null then raise exception 'ไม่มีสิทธิ์'; end if;
  return public._setting(p_key);
end; $$;

create table if not exists public.game_setting_log (
  id bigserial primary key, at timestamptz not null default now(), actor uuid default auth.uid(), key text not null, value jsonb not null);
alter table public.game_setting_log enable row level security;
drop policy if exists game_setting_log_select on public.game_setting_log;
create policy game_setting_log_select on public.game_setting_log for select using ((select public.has_perm('manageUsers')));
grant select on public.game_setting_log to authenticated;

create or replace function public.game_set_setting(p_key text, p_value jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm('manageUsers') then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  if p_key not in ('game_rules', 'qa_staff', 'qa_advice', 'chat') then raise exception 'ไม่รู้จักการตั้งค่า %', p_key; end if;
  if jsonb_typeof(p_value) <> 'object' then raise exception 'ค่าต้องเป็น object'; end if;
  insert into public.app_settings (key, value, updated_at) values (p_key, p_value, now())
    on conflict (key) do update set value = excluded.value, updated_at = now();
  insert into public.game_setting_log (key, value) values (p_key, p_value);
end; $$;

-- ---------------------------------------------------------------------------
-- EXP: สมุดบัญชีแต้ม (คำนวณซ้ำได้ ทับรายการเดิมของวัน/เดือนนั้น) · สถานะเลเวล · ฟีดทีม
-- ---------------------------------------------------------------------------
create table if not exists public.exp_ledger (
  id bigserial primary key,
  employee_id uuid not null references public.employees(id) on delete cascade,
  day date not null,                 -- วันของรายการ (รายเดือน = วันแรกของเดือน)
  kind text not null,
  ref text not null default '',
  points int not null,
  note text,
  created_at timestamptz not null default now(),
  unique (employee_id, kind, day, ref)
);
create index if not exists idx_exp_ledger_emp on public.exp_ledger(employee_id, day desc);
alter table public.exp_ledger enable row level security;
drop policy if exists exp_ledger_select on public.exp_ledger;
create policy exp_ledger_select on public.exp_ledger for select using ((select public.is_active_user()));
grant select on public.exp_ledger to authenticated;

create table if not exists public.game_state (
  employee_id uuid primary key references public.employees(id) on delete cascade,
  exp int not null default 0, level int not null default 1, rank text not null default 'Bronze', updated_at timestamptz not null default now());
alter table public.game_state enable row level security;
drop policy if exists game_state_select on public.game_state;
create policy game_state_select on public.game_state for select using ((select public.is_active_user()));
grant select on public.game_state to authenticated;

create table if not exists public.team_feed (
  id bigserial primary key,
  team text,
  employee_id uuid references public.employees(id) on delete cascade,
  kind text not null,                -- level_up | rank_up | kudos | team_target
  body jsonb not null default '{}'::jsonb,
  at timestamptz not null default now());
create index if not exists idx_team_feed_team on public.team_feed(team, at desc);
alter table public.team_feed enable row level security;
drop policy if exists team_feed_select on public.team_feed;
create policy team_feed_select on public.team_feed for select using ((select public.is_active_user()));
grant select on public.team_feed to authenticated;

create table if not exists public.feed_claps (
  feed_id bigint not null references public.team_feed(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  at timestamptz not null default now(),
  primary key (feed_id, employee_id));
alter table public.feed_claps enable row level security;

-- ระดับจาก EXP สะสม · ค่าที่ต้องใช้ขึ้นเลเวล L = EXP ต่อเลเวลของยศที่เลเวล L อยู่ (Lv.1 เริ่มที่ 0)
create or replace function public._rank_of_level(p_level int, p_rules jsonb)
returns jsonb language plpgsql immutable as $$
declare r jsonb; acc int := 0; n int;
begin
  for r in select * from jsonb_array_elements(p_rules -> 'ranks') loop
    n := coalesce((r ->> 'levels')::int, 0);
    if n = 0 or p_level <= acc + n then return r || jsonb_build_object('start_level', acc + 1); end if;
    acc := acc + n;
  end loop;
  return r || jsonb_build_object('start_level', acc + 1);
end; $$;

create or replace function public._level_of(p_exp int, p_rules jsonb)
returns jsonb language plpgsql immutable as $$
declare lvl int := 1; floor_exp int := 0; step int; cur jsonb;
begin
  loop
    step := (public._rank_of_level(lvl + 1, p_rules) ->> 'exp')::int;
    exit when p_exp < floor_exp + step or lvl >= 999;
    floor_exp := floor_exp + step; lvl := lvl + 1;
  end loop;
  cur := public._rank_of_level(lvl, p_rules);
  return jsonb_build_object('level', lvl, 'rank', cur ->> 'name', 'rank_start_level', (cur ->> 'start_level')::int,
                            'floor', floor_exp, 'next', floor_exp + step, 'exp', p_exp);
end; $$;

-- ปรับสถานะเลเวลทุกคนตาม EXP สะสม · ขึ้นเลเวล/ยศ → ลงฟีดทีม
create or replace function public._game_sync_levels()
returns int language plpgsql security definer set search_path = public as $$
declare rules jsonb := public._setting('game_rules'); r record; lv jsonb; n int := 0;
begin
  for r in select e.id, e.team, coalesce(sum(l.points), 0)::int as total, s.level as old_level, s.rank as old_rank
           from public.employees e
           left join public.exp_ledger l on l.employee_id = e.id
           left join public.game_state s on s.employee_id = e.id
           where exists (select 1 from public.exp_ledger x where x.employee_id = e.id) or s.employee_id is not null
           group by e.id, e.team, s.level, s.rank loop
    lv := public._level_of(greatest(r.total, 0), rules);
    insert into public.game_state (employee_id, exp, level, rank, updated_at) values (r.id, greatest(r.total, 0), (lv ->> 'level')::int, lv ->> 'rank', now())
      on conflict (employee_id) do update set exp = excluded.exp, level = excluded.level, rank = excluded.rank, updated_at = now();
    if r.old_level is not null and (lv ->> 'level')::int > r.old_level then
      insert into public.team_feed (team, employee_id, kind, body) values (r.team, r.id,
        case when lv ->> 'rank' <> r.old_rank then 'rank_up' else 'level_up' end,
        jsonb_build_object('level', (lv ->> 'level')::int, 'rank', lv ->> 'rank'));
    end if;
    n := n + 1;
  end loop;
  return n;
end; $$;

create or replace function public._game_guard()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.has_perm('manageUsers') then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
end; $$;

-- EXP รายวันจากผลงาน (ยอดเทียบเป้า, Conversion เทียบทีม, ถึงเป้าติดกัน) · คำนวณซ้ำได้
create or replace function public.game_compute_day(p_day date)
returns int language plpgsql security definer set search_path = public as $$
declare rules jsonb := public._setting('game_rules') -> 'daily'; r record; streak int; h record; n int := 0;
begin
  perform public._game_guard();
  delete from public.exp_ledger where day = p_day and kind in ('perf', 'conv', 'streak');
  for r in
    with t as (select d.employee_id e, e.team, d.sales, d.orders, d.answered from public.tls_daily d join public.employees e on e.id = d.employee_id
               where d.work_date = p_day and d.employee_id is not null),
    tm as (select team, sum(orders)::numeric / nullif(sum(answered), 0) c from t group by team)
    select t.*, tm.c team_conv, dt.target from t left join tm on tm.team = t.team
    left join public.daily_targets dt on dt.work_date = p_day and dt.employee_id = t.e and dt.target > 0 loop
    if r.target is not null and r.sales is not null then
      insert into public.exp_ledger (employee_id, day, kind, points, note)
      values (r.e, p_day, 'perf', least(round(r.sales / r.target * 100 * (rules ->> 'perf_per_pct')::numeric), (rules ->> 'perf_cap')::int)::int,
              'ยอดขาย ' || round(r.sales / r.target * 100) || '% ของเป้าวันนี้');
      n := n + 1;
      if r.sales >= r.target then
        streak := 0;
        for h in select d.sales >= x.target hit from public.tls_daily d join public.daily_targets x on x.employee_id = d.employee_id and x.work_date = d.work_date and x.target > 0
                 where d.employee_id = r.e and d.work_date <= p_day and d.sales is not null order by d.work_date desc loop
          exit when not h.hit; streak := streak + 1;
        end loop;
        if streak > 0 and streak % (rules ->> 'streak_days')::int = 0 then
          insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.e, p_day, 'streak', (rules ->> 'streak_bonus')::int, 'ถึงเป้าติดกัน ' || streak || ' วัน');
        end if;
      end if;
    end if;
    if coalesce(r.answered, 0) > 0 and r.team_conv is not null and r.orders::numeric / r.answered > r.team_conv then
      insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.e, p_day, 'conv', (rules ->> 'conv_above_team')::int,
        'Conversion ' || round(r.orders::numeric / r.answered * 100, 1) || '% สูงกว่าค่าเฉลี่ยทีม ' || round(r.team_conv * 100, 1) || '%');
    end if;
  end loop;
  return n;
end; $$;

-- EXP จากวินัยลีด (คิดเฉพาะวันนี้ ตอนปิดวัน): บันทึกลีดครบ, โทรกลับตามนัดครบ, นัดเลยกำหนด
create or replace function public.game_compute_leads(p_day date default null)
returns int language plpgsql security definer set search_path = public as $$
declare d date := coalesce(p_day, public._bkk_today()); rules jsonb := public._setting('game_rules'); r record; n int := 0;
begin
  perform public._game_guard();
  delete from public.exp_ledger where day = d and kind in ('leads_done', 'cb_done');
  for r in select rr.employee_id e,
                  count(*) filter (where rr.outcome is null and rr.assigned_at < d::timestamp at time zone 'Asia/Bangkok') pending,
                  bool_or(exists (select 1 from public.lead_events ev where ev.round_id = rr.id and (ev.at at time zone 'Asia/Bangkok')::date = d)) touched,
                  count(*) filter (where rr.data ->> 'cb' = d::text) cb_due,
                  count(*) filter (where rr.data ->> 'cb' = d::text and exists (select 1 from public.lead_events ev where ev.round_id = rr.id and (ev.at at time zone 'Asia/Bangkok')::date >= d)) cb_ok
           from public.lead_rounds rr where rr.status = 'assigned' and rr.employee_id is not null group by 1 loop
    if r.touched and r.pending = 0 then
      insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.e, d, 'leads_done', (rules #>> '{daily,leads_done}')::int, 'บันทึกผลลีดในมือครบ'); n := n + 1;
    end if;
    if r.cb_due > 0 and r.cb_ok = r.cb_due then
      insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.e, d, 'cb_done', (rules #>> '{daily,callbacks_done}')::int, 'โทรกลับตามนัดครบ ' || r.cb_due || ' ราย'); n := n + 1;
    end if;
  end loop;
  -- นัดโทรกลับเลยกำหนด (ครั้งเดียวต่อใบต่อวันนัด)
  insert into public.exp_ledger (employee_id, day, kind, ref, points, note)
  select rr.employee_id, (rr.data ->> 'cb')::date, 'callback_late', rr.id::text || ':' || (rr.data ->> 'cb'), (rules #>> '{instant,callback_late}')::int,
         'นัดโทรกลับลีด ' || coalesce(l.order_no, '') || ' เลยกำหนด'
  from public.lead_rounds rr join public.leads l on l.id = rr.lead_id
  where rr.status = 'assigned' and rr.employee_id is not null and coalesce(rr.data ->> 'cb', '') ~ '^\d{4}-\d{2}-\d{2}$' and (rr.data ->> 'cb')::date < d
    and not exists (select 1 from public.lead_events ev where ev.round_id = rr.id and (ev.at at time zone 'Asia/Bangkok')::date >= (rr.data ->> 'cb')::date)
  on conflict (employee_id, kind, day, ref) do nothing;
  return n;
end; $$;

-- ---------------------------------------------------------------------------
-- ตีกลับรายเดือนจาก BC (นับตามจำนวนออเดอร์ ตามนิยามของ BC-Return-Rate)
-- ---------------------------------------------------------------------------
create table if not exists public.bc_returns (
  month date not null check (extract(day from month) = 1),
  employee_id uuid not null references public.employees(id) on delete cascade,
  orders int not null check (orders >= 0),
  returned int not null check (returned >= 0),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (month, employee_id));
alter table public.bc_returns enable row level security;
drop policy if exists bc_returns_select on public.bc_returns;
create policy bc_returns_select on public.bc_returns for select using ((select public.is_active_user()));
grant select on public.bc_returns to authenticated;

-- p_rows = [{"emp_code": "CTLS_0001", "orders": 120, "returned": 9}, …] · แทนที่ข้อมูลของเดือนนั้น
create or replace function public.returns_import(p_month date, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; ok int := 0; miss text[] := '{}'; r jsonb; e uuid;
begin
  if not (public.has_perm('manageSales') or public.has_perm('manageUsers')) then raise exception 'ไม่มีสิทธิ์นำเข้าข้อมูลตีกลับ'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'ไม่มีแถวข้อมูล'; end if;
  delete from public.bc_returns where month = m;
  for r in select * from jsonb_array_elements(p_rows) loop
    select id into e from public.employees where upper(emp_code) = upper(trim(r ->> 'emp_code'));
    if e is null then miss := miss || (r ->> 'emp_code'); continue; end if;
    insert into public.bc_returns (month, employee_id, orders, returned) values (m, e, greatest((r ->> 'orders')::int, 0), greatest((r ->> 'returned')::int, 0))
      on conflict (month, employee_id) do update set orders = public.bc_returns.orders + excluded.orders, returned = public.bc_returns.returned + excluded.returned, updated_at = now();
    ok := ok + 1;
  end loop;
  return jsonb_build_object('month', m, 'saved', ok, 'unknown', to_jsonb(miss));
end; $$;

-- EXP รายเดือน: เป้าเดือน, คุณภาพ QA, เคส Excellent, หัวข้อดีขึ้น, ตีกลับ, ยอดต่ำ, QA ต่ำ, เคส Risk / Critical
-- เป้าเดือนและยอดต่ำคิดเมื่อเดือนจบแล้ว · ส่วน QA/ตีกลับคิดจากข้อมูลล่าสุดของเดือนนั้น (คำนวณซ้ำได้)
create or replace function public.game_compute_month(p_month date)
returns int language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; me date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
        ended boolean := (date_trunc('month', p_month) + interval '1 month')::date <= public._bkk_today();
        g jsonb := public._setting('game_rules'); mo jsonb := g -> 'monthly'; ins jsonb := g -> 'instant'; r record; n int := 0; v jsonb; rate numeric; tgt numeric; pts int;
begin
  perform public._game_guard();
  delete from public.exp_ledger where day = m and kind in ('month_target', 'sales_low', 'qa_quality', 'qa_excellent', 'qa_improved', 'qa_low', 'qa_risk', 'qa_critical', 'returns');
  for r in select e.id from public.employees e
           where exists (select 1 from public.tls_daily d where d.employee_id = e.id and d.work_date between m and me)
              or exists (select 1 from public.qam_people q where q.employee_id = e.id and q.month = m)
              or exists (select 1 from public.bc_returns b where b.employee_id = e.id and b.month = m) loop
    -- เป้าเดือน
    if ended then
      select coalesce((select t.sales from public.sales_targets t where t.month = m and t.employee_id = r.id limit 1),
                      (select nullif(sum(x.target), 0) from public.daily_targets x where x.employee_id = r.id and x.work_date between m and me)) into tgt;
      if tgt > 0 then
        select coalesce(sum(d.sales), 0) into rate from public.tls_daily d where d.employee_id = r.id and d.work_date between m and me;
        if rate >= tgt then
          insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.id, m, 'month_target', (mo ->> 'month_target')::int, 'ถึงเป้าทั้งเดือน');
        elsif rate < tgt * (mo ->> 'sales_low_pct')::numeric / 100 then
          insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.id, m, 'sales_low', (mo ->> 'sales_low')::int,
            'ยอดทั้งเดือน ' || round(rate / tgt * 100) || '% ของเป้า (ต่ำกว่า ' || (mo ->> 'sales_low_pct') || '%)');
        end if;
      end if;
    end if;
    -- QA จาก QAM
    select q.staff_view into v from public.qam_people q where q.employee_id = r.id and q.month = m limit 1;
    if v is not null and coalesce((v ->> 'evaluations')::int, 0) > 0 then
      if (v #>> '{behaviour_mix,risk_case}')::int > 0 then
        insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.id, m, 'qa_risk', (ins ->> 'qa_risk')::int * (v #>> '{behaviour_mix,risk_case}')::int,
          'เคส QA ระดับ Risk ' || (v #>> '{behaviour_mix,risk_case}') || ' เคส');
      end if;
      if (v #>> '{behaviour_mix,critical_error}')::int > 0 then
        insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.id, m, 'qa_critical', (ins ->> 'qa_critical')::int * (v #>> '{behaviour_mix,critical_error}')::int,
          'เคส QA ระดับ Critical ' || (v #>> '{behaviour_mix,critical_error}') || ' เคส');
      end if;
      if (v #>> '{behaviour_mix,excellent}')::int > 0 then
        insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.id, m, 'qa_excellent', (mo ->> 'excellent_case')::int * (v #>> '{behaviour_mix,excellent}')::int,
          'เคส QA ระดับ Excellent ' || (v #>> '{behaviour_mix,excellent}') || ' เคส');
      end if;
      if ended then
        pts := case v ->> 'quality' when 'EXCELLENT' then (mo ->> 'qa_excellent')::int when 'GOOD' then (mo ->> 'qa_good')::int else 0 end;
        if pts <> 0 then
          insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.id, m, 'qa_quality', pts, 'คุณภาพการขายทั้งเดือนระดับ ' || case v ->> 'quality' when 'EXCELLENT' then 'ดีเยี่ยม' else 'ดี' end);
        end if;
        if jsonb_typeof(v -> 'improved') = 'array' and jsonb_array_length(v -> 'improved') > 0 then
          insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.id, m, 'qa_improved',
            (mo ->> 'improved_topic')::int * least(jsonb_array_length(v -> 'improved'), (mo ->> 'improved_max')::int),
            'หัวข้อ QA ดีขึ้นจากเดือนก่อน ' || least(jsonb_array_length(v -> 'improved'), (mo ->> 'improved_max')::int) || ' หัวข้อ');
        end if;
        if (v ->> 'qa_score')::numeric * 100 < (mo ->> 'qa_low_pct')::numeric then
          insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.id, m, 'qa_low', (mo ->> 'qa_low')::int,
            'คะแนน QA ทั้งเดือน ' || round((v ->> 'qa_score')::numeric * 100, 1) || '% (ต่ำกว่า ' || (mo ->> 'qa_low_pct') || '%)');
        end if;
      end if;
    end if;
    -- ตีกลับ
    select case when b.orders >= (mo ->> 'return_min_orders')::int then b.returned::numeric / b.orders * 100 end into rate
      from public.bc_returns b where b.employee_id = r.id and b.month = m;
    if rate is not null then
      pts := case when rate < 5 then (mo ->> 'return_lt5')::int when rate < 10 then (mo ->> 'return_lt10')::int
                  when rate > (mo ->> 'return_high_pct')::numeric then (mo ->> 'return_high')::int else 0 end;
      if pts <> 0 then
        insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.id, m, 'returns', pts, 'อัตราตีกลับ ' || round(rate, 1) || '%');
      end if;
    end if;
    n := n + 1;
  end loop;
  return n;
end; $$;

-- ฟีด: ทีมถึงเป้ารวมของวัน (ครั้งเดียวต่อทีมต่อวัน)
create or replace function public._game_team_targets(p_day date)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.team_feed (team, kind, body)
  select x.team, 'team_target', jsonb_build_object('day', p_day, 'pct', round(x.s / x.t * 100))
  from (select e.team, sum(d.sales) s, sum(t.target) t from public.tls_daily d join public.employees e on e.id = d.employee_id
        join public.daily_targets t on t.employee_id = d.employee_id and t.work_date = d.work_date
        where d.work_date = p_day group by e.team) x
  where x.t > 0 and x.s >= x.t
    and not exists (select 1 from public.team_feed f where f.team = x.team and f.kind = 'team_target' and f.body ->> 'day' = p_day::text);
end; $$;

-- งานประจำคืน: ลีดวันนี้, ผลงาน 7 วันล่าสุด, เดือนนี้และเดือนก่อน, แล้วปรับเลเวล
create or replace function public.game_nightly()
returns jsonb language plpgsql security definer set search_path = public as $$
declare t date := public._bkk_today(); d date; n int := 0;
begin
  perform public._game_guard();
  perform public.game_compute_leads(t);
  for d in select generate_series(t - 7, t, interval '1 day')::date loop
    n := n + public.game_compute_day(d); perform public._game_team_targets(d);
  end loop;
  perform public.game_compute_month(date_trunc('month', t)::date);
  perform public.game_compute_month((date_trunc('month', t) - interval '1 month')::date);
  return jsonb_build_object('days', n, 'people', public._game_sync_levels());
end; $$;

-- คำนวณย้อนหลัง (ผู้ดูแล) · ลีด/นัดโทรกลับคิดย้อนไม่ได้ ข้ามไป
create or replace function public.game_backfill(p_from date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t date := public._bkk_today(); d date; m date;
begin
  if not public.has_perm('manageUsers') then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  if p_from < t - 400 then raise exception 'ย้อนได้ไม่เกิน 400 วัน'; end if;
  for d in select generate_series(p_from, t, interval '1 day')::date loop perform public.game_compute_day(d); end loop;
  for m in select generate_series(date_trunc('month', p_from), date_trunc('month', t), interval '1 month')::date loop perform public.game_compute_month(m); end loop;
  return jsonb_build_object('people', public._game_sync_levels());
end; $$;

-- ข้อมูลเกมของฉัน
create or replace function public.my_game()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); rules jsonb := public._setting('game_rules'); total int; t date := public._bkk_today(); streak int := 0; h record;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  select greatest(coalesce(sum(points), 0), 0)::int into total from public.exp_ledger where employee_id = me;
  for h in select d.sales >= x.target hit from public.tls_daily d join public.daily_targets x on x.employee_id = d.employee_id and x.work_date = d.work_date and x.target > 0
           where d.employee_id = me and d.work_date <= t and d.sales is not null order by d.work_date desc loop
    exit when not h.hit; streak := streak + 1;
  end loop;
  return jsonb_build_object(
    'level', public._level_of(total, rules),
    'ranks', rules -> 'ranks',
    'streak', streak,
    'month_gain', (select coalesce(sum(points), 0) from public.exp_ledger where employee_id = me and day >= date_trunc('month', t)::date),
    'week_gain', (select coalesce(sum(points), 0) from public.exp_ledger where employee_id = me and day > t - 7),
    'prev_week_gain', (select coalesce(sum(points), 0) from public.exp_ledger where employee_id = me and day > t - 14 and day <= t - 7),
    'today_gain', (select coalesce(sum(points), 0) from public.exp_ledger where employee_id = me and day = t),
    'ledger', (select coalesce(jsonb_agg(jsonb_build_object('day', l.day, 'kind', l.kind, 'points', l.points, 'note', l.note) order by l.day desc, l.id desc), '[]'::jsonb)
               from (select * from public.exp_ledger where employee_id = me order by day desc, id desc limit 40) l));
end; $$;

-- ---------------------------------------------------------------------------
-- กระดานอันดับในทีม: ชื่อทุกคน · ไม่มียอดขาย (Gross Sales) และไม่มีเลเวล/ยศ
-- p_period = 'day' | 'month' · QA และตีกลับมีเฉพาะรายเดือน
-- ---------------------------------------------------------------------------
drop function if exists public.my_leaderboard(text, date);  -- v1.33.3 เปลี่ยนคอลัมน์ผลลัพธ์ (ติดตั้งซ้ำได้)
create or replace function public.my_leaderboard(p_period text, p_date date default null)
returns table (nickname text, emp_code text, is_me boolean, orders bigint, pct_target numeric, conversion numeric, qa_score numeric, return_rate numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee(); tm text; d date := coalesce(p_date, public._bkk_today()); f date; t date;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if p_period not in ('day', 'month') then raise exception 'ช่วงเวลาไม่ถูกต้อง'; end if;
  select team into tm from public.employees where id = me;
  if p_period = 'day' then f := d; t := d; else f := date_trunc('month', d)::date; t := least(d, (date_trunc('month', d) + interval '1 month - 1 day')::date); end if;
  return query
  select e.nickname, e.emp_code, e.id = me,
         sum(x.orders)::bigint,
         case when sum(dt.target) filter (where x.sales is not null) > 0
              then round(sum(x.sales) filter (where dt.target is not null) / sum(dt.target) filter (where x.sales is not null) * 100, 1) end,
         case when sum(x.answered) > 0 then round(sum(x.orders)::numeric / sum(x.answered) * 100, 1) end,
         case when p_period = 'month' then (select round((q.staff_view ->> 'qa_score')::numeric * 100, 1) from public.qam_people q
                                            where q.employee_id = e.id and q.month = f and coalesce((q.staff_view ->> 'evaluations')::int, 0) > 0 limit 1) end,
         case when p_period = 'month' then (select round(b.returned::numeric / nullif(b.orders, 0) * 100, 1) from public.bc_returns b where b.employee_id = e.id and b.month = f) end
  from public.employees e
  join public.employee_statuses s on s.name = e.status and s.is_active
  left join public.tls_daily x on x.employee_id = e.id and x.work_date between f and t
  left join public.daily_targets dt on dt.employee_id = e.id and dt.work_date = x.work_date and dt.target > 0
  where e.team = tm
  group by e.id, e.nickname, e.emp_code
  having count(x.work_date) > 0 or e.id = me;
end; $$;

-- เทียบตัวเองกับค่ากลางของทีม (ไม่มียอดขายของคนอื่น) สำหรับหน้าวิเคราะห์เชิงลึก
create or replace function public.my_compare(p_from date, p_to date)
returns table (metric text, mine numeric, team_median numeric, my_rank int, people int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee(); tm text;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if p_to < p_from or p_to - p_from > 92 then raise exception 'เลือกช่วงได้ไม่เกิน 3 เดือน'; end if;
  select team into tm from public.employees where id = me;
  return query
  with p as (
    select d.employee_id e, count(*) filter (where d.orders is not null) days, sum(d.orders) o, sum(d.answered) a, sum(d.sales) s, sum(d.talk_hours) h, sum(d.leads_called) lc
    from public.tls_daily d join public.employees e on e.id = d.employee_id where e.team = tm and d.work_date between p_from and p_to group by 1),
  v as (
    select e, 'orders_per_day' k, o::numeric / nullif(days, 0) val from p union all
    select e, 'conversion', o::numeric / nullif(a, 0) * 100 from p union all
    select e, 'basket', s / nullif(o, 0) from p union all
    select e, 'answered_per_day', a::numeric / nullif(days, 0) from p union all
    select e, 'talk_hours_per_day', h / nullif(days, 0) from p union all
    select e, 'calls_per_day', lc::numeric / nullif(days, 0) from p),
  r as (select v.*, rank() over (partition by k order by val desc nulls last) rk, count(*) filter (where val is not null) over (partition by k) cnt from v)
  select r.k, round(r.val, 2), round((select percentile_cont(0.5) within group (order by val) from v x where x.k = r.k and x.val is not null)::numeric, 2), r.rk::int, r.cnt::int
  from r where r.e = me;
end; $$;

-- นัดโทรกลับของฉัน (ปฏิทิน)
create or replace function public.my_callbacks(p_from date, p_to date)
returns table (round_id uuid, order_no text, cb date, product text, done boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee();
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  return query select rr.id, l.order_no, (rr.data ->> 'cb')::date, coalesce(l.data ->> 'p', ''),
    exists (select 1 from public.lead_events ev where ev.round_id = rr.id and (ev.at at time zone 'Asia/Bangkok')::date >= (rr.data ->> 'cb')::date)
  from public.lead_rounds rr join public.leads l on l.id = rr.lead_id
  where rr.employee_id = me and rr.status = 'assigned' and coalesce(rr.data ->> 'cb', '') ~ '^\d{4}-\d{2}-\d{2}$'
    and (rr.data ->> 'cb')::date between p_from and p_to;
end; $$;

-- คุณภาพการขาย: staff_view ตามการตั้งค่า + ค่าเฉลี่ยทีมรายหัวข้อ + คำแนะนำ
create or replace function public.my_qa_detail(p_month date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); m date := date_trunc('month', coalesce(p_month, public._bkk_today()))::date; tm text;
        st jsonb := public._setting('qa_staff'); v jsonb; crit jsonb; v_team jsonb; q record;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  select e.team into tm from public.employees e where e.id = me;
  select * into q from public.qam_people where employee_id = me and month = m limit 1;
  if q is null then return null; end if;
  v := q.staff_view;
  if coalesce((st ->> 'show_team_avg')::boolean, true) then
    select coalesce(jsonb_object_agg(code, a), '{}'::jsonb) into v_team from (
      select c ->> 'code' code, round(avg((c ->> 'avg')::numeric), 2) a
      from public.qam_people p join public.employees e on e.id = p.employee_id, jsonb_array_elements(coalesce(p.staff_view -> 'criteria', '[]'::jsonb)) c
      where p.month = m and e.team = tm and c ->> 'avg' is not null group by 1) z;
  end if;
  crit := case when coalesce((st ->> 'show_criteria')::boolean, true) and coalesce((v ->> 'evaluations')::int, 0) >= coalesce((st ->> 'min_cases')::int, 0)
               then coalesce(v -> 'criteria', '[]'::jsonb) else null end;
  return jsonb_build_object('month', m, 'fetched_at', q.fetched_at, 'settings', st, 'advice', public._setting('qa_advice'),
    'view', v - 'criteria' - 'team' - 'growth', 'criteria', crit, 'team_avg', v_team,
    'criteria_hidden', case when crit is null then coalesce((v ->> 'evaluations')::int, 0) end);
end; $$;

-- ---------------------------------------------------------------------------
-- ฟีดทีม + ปรบมือ + ส่งกำลังใจ
-- ---------------------------------------------------------------------------
create or replace function public.my_feed()
returns table (id bigint, kind text, at timestamptz, nickname text, emp_code text, body jsonb, claps int, clapped boolean, mine boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee(); tm text;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  select team into tm from public.employees where id = me;
  return query select f.id, f.kind, f.at, e.nickname, e.emp_code,
    f.body || case when f.kind = 'kudos' then jsonb_build_object('to_nickname', (select x.nickname from public.employees x where x.id = (f.body ->> 'to')::uuid)) else '{}'::jsonb end,
    (select count(*)::int from public.feed_claps c where c.feed_id = f.id), exists (select 1 from public.feed_claps c where c.feed_id = f.id and c.employee_id = me), f.employee_id = me
  from public.team_feed f left join public.employees e on e.id = f.employee_id
  where f.team = tm and f.at > now() - interval '30 days' order by f.at desc limit 50;
end; $$;

create or replace function public.feed_clap(p_id bigint)
returns boolean language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if not exists (select 1 from public.team_feed f join public.employees e on e.id = me where f.id = p_id and f.team = e.team) then raise exception 'ไม่พบรายการ'; end if;
  if exists (select 1 from public.feed_claps where feed_id = p_id and employee_id = me) then
    delete from public.feed_claps where feed_id = p_id and employee_id = me; return false;
  end if;
  insert into public.feed_claps (feed_id, employee_id) values (p_id, me); return true;
end; $$;

create or replace function public.kudos_send(p_to uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); tm text; lim int := coalesce((public._setting('game_rules') ->> 'kudos_per_day')::int, 5);
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if p_to = me then raise exception 'ส่งกำลังใจให้ตัวเองไม่ได้'; end if;
  select team into tm from public.employees where id = me;
  if not exists (select 1 from public.employees where id = p_to and team = tm) then raise exception 'ส่งได้เฉพาะเพื่อนในทีม'; end if;
  if (select count(*) from public.team_feed where employee_id = me and kind = 'kudos' and (at at time zone 'Asia/Bangkok')::date = public._bkk_today()) >= lim then
    raise exception 'วันนี้ส่งกำลังใจครบ % ครั้งแล้ว', lim;
  end if;
  insert into public.team_feed (team, employee_id, kind, body) values (tm, me, 'kudos', jsonb_build_object('to', p_to, 'note', left(trim(coalesce(p_note, '')), 140)));
end; $$;

-- เพื่อนในทีม (ส่งกำลังใจ / แชท)
create or replace function public.my_teammates()
returns table (employee_id uuid, nickname text, emp_code text, profile_id uuid)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee(); tm text;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  select team into tm from public.employees where id = me;
  return query select e.id, e.nickname, e.emp_code, (select p.id from public.profiles p where p.employee_id = e.id and p.active limit 1)
  from public.employees e join public.employee_statuses s on s.name = e.status and s.is_active
  where e.team = tm and e.id <> me order by e.emp_code;
end; $$;

-- ---------------------------------------------------------------------------
-- แชท
-- ---------------------------------------------------------------------------
create table if not exists public.chat_rooms (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('team', 'consult', 'dm', 'all')),
  team text,
  owner_employee uuid references public.employees(id) on delete cascade,   -- consult
  a uuid references public.profiles(id) on delete cascade,                 -- dm
  b uuid references public.profiles(id) on delete cascade,
  last_at timestamptz,
  created_at timestamptz not null default now());
create unique index if not exists uq_chat_team on public.chat_rooms(team) where kind = 'team';
create unique index if not exists uq_chat_consult on public.chat_rooms(owner_employee) where kind = 'consult';
create unique index if not exists uq_chat_dm on public.chat_rooms(a, b) where kind = 'dm';
create unique index if not exists uq_chat_all on public.chat_rooms(kind) where kind = 'all';

create table if not exists public.chat_messages (
  id bigserial primary key,
  room_id uuid not null references public.chat_rooms(id) on delete cascade,
  sender uuid references public.profiles(id) on delete set null,
  body text not null check (length(body) between 1 and 2000),
  created_at timestamptz not null default now(),
  reported_at timestamptz,
  reported_by uuid);
create index if not exists idx_chat_messages_room on public.chat_messages(room_id, id desc);

create table if not exists public.chat_reads (
  room_id uuid not null references public.chat_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  last_id bigint not null default 0,
  primary key (room_id, user_id));

-- ทีมที่ผู้ใช้ภายในดูแลในแชท (permissions.chatSup + chatTeams ว่าง = ทุกทีม)
create or replace function public._chat_sup_of(p_team text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select p.active and p.role <> 'STAFF' and coalesce((p.permissions ->> 'chatSup')::boolean, false)
    and (jsonb_typeof(p.permissions -> 'chatTeams') is distinct from 'array' or jsonb_array_length(p.permissions -> 'chatTeams') = 0
         or (p.permissions -> 'chatTeams') ? coalesce(p_team, ''))
    from public.profiles p where p.id = auth.uid()), false)
$$;

create or replace function public.chat_can_read(p_room uuid)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare r public.chat_rooms; st jsonb := public._setting('chat'); p record; myteam text;
begin
  select * into r from public.chat_rooms where id = p_room;
  if r.id is null then return false; end if;
  select id, active, role, employee_id into p from public.profiles where id = auth.uid();
  if not found or not p.active then return false; end if;
  if not coalesce((st #>> array['rooms', r.kind])::boolean, false) then return false; end if;
  if p.role = 'STAFF' then select team into myteam from public.employees where id = p.employee_id; end if;
  if coalesce((st #>> array['admin_read', r.kind])::boolean, false) and p.role <> 'STAFF' and public.has_perm('manageUsers') then return true; end if;
  return case r.kind
    when 'all' then true
    when 'team' then (p.role = 'STAFF' and myteam = r.team) or public._chat_sup_of(r.team)
    when 'consult' then (p.role = 'STAFF' and p.employee_id = r.owner_employee)
                        or public._chat_sup_of((select team from public.employees where id = r.owner_employee))
    when 'dm' then p.id in (r.a, r.b)
    else false end;
end; $$;

alter table public.chat_rooms enable row level security;
alter table public.chat_messages enable row level security;
alter table public.chat_reads enable row level security;
drop policy if exists chat_rooms_select on public.chat_rooms;
create policy chat_rooms_select on public.chat_rooms for select using ((select public.chat_can_read(id)));
drop policy if exists chat_messages_select on public.chat_messages;
create policy chat_messages_select on public.chat_messages for select using ((select public.chat_can_read(room_id)));
grant select on public.chat_rooms, public.chat_messages to authenticated;

-- ห้องที่ฉันเข้าได้ (สร้างห้องทีม / ห้องปรึกษาซุปของตัวเองให้อัตโนมัติ)
create or replace function public.chat_my_rooms()
returns table (id uuid, kind text, title text, subtitle text, last_at timestamptz, unread int, readers text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare st jsonb := public._setting('chat'); p record; myteam text; t record;
begin
  select pr.id, pr.active, pr.role, pr.employee_id into p from public.profiles pr where pr.id = auth.uid();
  if not found or not p.active then raise exception 'ไม่มีสิทธิ์'; end if;
  if p.role = 'STAFF' then
    select e.team into myteam from public.employees e where e.id = p.employee_id;
    if (st #>> '{rooms,team}')::boolean and myteam is not null then insert into public.chat_rooms (kind, team) values ('team', myteam) on conflict do nothing; end if;
    if (st #>> '{rooms,consult}')::boolean then insert into public.chat_rooms (kind, owner_employee) values ('consult', p.employee_id) on conflict do nothing; end if;
  else
    for t in select code from public.teams loop
      if (st #>> '{rooms,team}')::boolean and public._chat_sup_of(t.code) then insert into public.chat_rooms (kind, team) values ('team', t.code) on conflict do nothing; end if;
    end loop;
  end if;
  if (st #>> '{rooms,all}')::boolean then insert into public.chat_rooms (kind) values ('all') on conflict do nothing; end if;
  return query
  select r.id, r.kind,
    case r.kind when 'team' then 'ห้องทีม ' || coalesce(tt.name, r.team) when 'all' then 'ห้องรวมทุกทีม'
      when 'consult' then case when p.role = 'STAFF' then 'ปรึกษาซุป' else 'ปรึกษา: ' || coalesce(oe.nickname, '') || ' (' || coalesce(oe.emp_code, '') || ')' end
      else coalesce((select coalesce(e2.nickname, x.display_name) from public.profiles x left join public.employees e2 on e2.id = x.employee_id
                     where x.id = case when r.a = p.id then r.b else r.a end), 'แชทส่วนตัว') end,
    (select left(m.body, 60) from public.chat_messages m where m.room_id = r.id order by m.id desc limit 1),
    r.last_at,
    (select count(*)::int from public.chat_messages m where m.room_id = r.id and m.sender is distinct from p.id
       and m.id > coalesce((select cr.last_id from public.chat_reads cr where cr.room_id = r.id and cr.user_id = p.id), 0)),
    case r.kind when 'team' then 'สมาชิกทีม + ซุปของทีม' when 'consult' then 'คุณ + ซุปของทีม' when 'dm' then 'เฉพาะ 2 คน' else 'ทุกคน' end
      || case when coalesce((st #>> array['admin_read', r.kind])::boolean, false) then ' · ผู้ดูแลระบบอ่านได้' else '' end
  from public.chat_rooms r left join public.teams tt on tt.code = r.team left join public.employees oe on oe.id = r.owner_employee
  where public.chat_can_read(r.id)
  order by case r.kind when 'consult' then case when p.role = 'STAFF' then 0 else 3 end when 'team' then 1 when 'all' then 2 else 4 end, r.last_at desc nulls last;
end; $$;

-- คนที่แชทส่วนตัวได้ (ผู้ใช้ที่ใช้งานอยู่)
create or replace function public.chat_people()
returns table (profile_id uuid, name text, sub text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not coalesce((public._setting('chat') #>> '{rooms,dm}')::boolean, false) then return; end if;
  if not exists (select 1 from public.profiles where id = auth.uid() and active) then raise exception 'ไม่มีสิทธิ์'; end if;
  return query select p.id, coalesce(e.nickname, p.display_name), coalesce(e.emp_code || ' · ทีม ' || coalesce(e.team, '-'), 'หัวหน้า / ผู้ดูแล')
  from public.profiles p left join public.employees e on e.id = p.employee_id
  where p.active and p.id <> auth.uid() order by (p.role = 'STAFF'), 2;
end; $$;

create or replace function public.chat_open_dm(p_profile uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare x uuid := least(auth.uid(), p_profile); y uuid := greatest(auth.uid(), p_profile); rid uuid;
begin
  if not coalesce((public._setting('chat') #>> '{rooms,dm}')::boolean, false) then raise exception 'ปิดแชทส่วนตัวอยู่'; end if;
  if p_profile = auth.uid() or not exists (select 1 from public.profiles where id = p_profile and active) then raise exception 'ไม่พบผู้ใช้'; end if;
  if not exists (select 1 from public.profiles where id = auth.uid() and active) then raise exception 'ไม่มีสิทธิ์'; end if;
  insert into public.chat_rooms (kind, a, b) values ('dm', x, y) on conflict do nothing;
  select id into rid from public.chat_rooms where kind = 'dm' and a = x and b = y;
  return rid;
end; $$;

create or replace function public.chat_list(p_room uuid, p_before bigint default null)
returns table (id bigint, sender_name text, mine boolean, body text, created_at timestamptz, reported boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.chat_can_read(p_room) then raise exception 'ไม่มีสิทธิ์อ่านห้องนี้'; end if;
  return query select * from (
    select m.id, coalesce(e.nickname, p.display_name, '—'), m.sender = auth.uid(), m.body, m.created_at, m.reported_at is not null
    from public.chat_messages m left join public.profiles p on p.id = m.sender left join public.employees e on e.id = p.employee_id
    where m.room_id = p_room and (p_before is null or m.id < p_before) order by m.id desc limit 60) z order by z.id;
end; $$;

create or replace function public.chat_send(p_room uuid, p_body text)
returns bigint language plpgsql security definer set search_path = public as $$
declare st jsonb := public._setting('chat'); b text := trim(coalesce(p_body, '')); nid bigint; h jsonb := st -> 'hours'; now_t time := (now() at time zone 'Asia/Bangkok')::time;
begin
  if not public.chat_can_read(p_room) then raise exception 'ไม่มีสิทธิ์ส่งข้อความในห้องนี้'; end if;
  if b = '' then raise exception 'พิมพ์ข้อความก่อน'; end if;
  if length(b) > 2000 then raise exception 'ข้อความยาวเกิน 2,000 ตัวอักษร'; end if;
  if jsonb_typeof(h) = 'object' and (h ->> 'from') is not null and (h ->> 'to') is not null
     and not (now_t between (h ->> 'from')::time and (h ->> 'to')::time) then
    raise exception 'แชทได้เฉพาะ % – % น.', h ->> 'from', h ->> 'to';
  end if;
  insert into public.chat_messages (room_id, sender, body) values (p_room, auth.uid(), b) returning id into nid;
  update public.chat_rooms set last_at = now() where id = p_room;
  insert into public.chat_reads (room_id, user_id, last_id) values (p_room, auth.uid(), nid)
    on conflict (room_id, user_id) do update set last_id = greatest(public.chat_reads.last_id, excluded.last_id);
  return nid;
end; $$;

create or replace function public.chat_mark_read(p_room uuid, p_last bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.chat_can_read(p_room) then return; end if;
  insert into public.chat_reads (room_id, user_id, last_id) values (p_room, auth.uid(), p_last)
    on conflict (room_id, user_id) do update set last_id = greatest(public.chat_reads.last_id, excluded.last_id);
end; $$;

create or replace function public.chat_unread_total()
returns int language sql stable security definer set search_path = public as $$
  select coalesce(sum((select count(*) from public.chat_messages m where m.room_id = r.id and m.sender is distinct from auth.uid()
     and m.id > coalesce((select cr.last_id from public.chat_reads cr where cr.room_id = r.id and cr.user_id = auth.uid()), 0))), 0)::int
  from public.chat_rooms r where public.chat_can_read(r.id)
$$;

create or replace function public.chat_report(p_msg bigint)
returns void language plpgsql security definer set search_path = public as $$
declare rid uuid;
begin
  if not coalesce((public._setting('chat') ->> 'report')::boolean, true) then raise exception 'ปิดการรายงานข้อความอยู่'; end if;
  select room_id into rid from public.chat_messages where id = p_msg;
  if rid is null or not public.chat_can_read(rid) then raise exception 'ไม่พบข้อความ'; end if;
  update public.chat_messages set reported_at = now(), reported_by = auth.uid() where id = p_msg and reported_at is null;
end; $$;

-- ผู้ดูแลเห็นเฉพาะข้อความที่ถูกรายงาน
create or replace function public.chat_reported()
returns table (id bigint, room_kind text, sender_name text, body text, created_at timestamptz, reported_at timestamptz, reporter text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.has_perm('manageUsers') then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  return query select m.id, r.kind, coalesce(e.nickname, p.display_name), m.body, m.created_at, m.reported_at,
    (select coalesce(e2.nickname, p2.display_name) from public.profiles p2 left join public.employees e2 on e2.id = p2.employee_id where p2.id = m.reported_by)
  from public.chat_messages m join public.chat_rooms r on r.id = m.room_id left join public.profiles p on p.id = m.sender left join public.employees e on e.id = p.employee_id
  where m.reported_at is not null order by m.reported_at desc limit 200;
end; $$;

create or replace function public.chat_purge()
returns int language plpgsql security definer set search_path = public as $$
declare st jsonb := public._setting('chat'); n int;
begin
  delete from public.chat_messages m using public.chat_rooms r
  where r.id = m.room_id and m.reported_at is null
    and m.created_at < now() - make_interval(days => coalesce((st #>> array['keep_days', r.kind])::int, 180));
  get diagnostics n = row_count; return n;
end; $$;

-- แจ้งข้อความใหม่แบบทันที (Supabase Realtime) ถ้ามี publication
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'chat_messages') then
    alter publication supabase_realtime add table public.chat_messages;
  end if;
exception when others then raise notice 'เปิดแจ้งเตือนแชททันทีไม่ได้ (%): ใช้การโหลดซ้ำแทน', sqlerrm;
end $$;

-- ตั้งเวลา: คำนวณ EXP ทุกคืน 23:50 (16:50 UTC) · ลบข้อความเก่าทุกคืน 03:10 (20:10 UTC)
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname in ('tsm-game-nightly', 'tsm-chat-purge');
    perform cron.schedule('tsm-game-nightly', '50 16 * * *', 'select public.game_nightly()');
    perform cron.schedule('tsm-chat-purge', '10 20 * * *', 'select public.chat_purge()');
  end if;
exception when others then raise notice 'ตั้งเวลาไม่ได้ (%): ใช้ปุ่ม "คำนวณ EXP ตอนนี้" แทน', sqlerrm;
end $$;

-- สิทธิ์ใหม่ในบทบาท: chatSup (ตอบแชทพนักงาน) · ผู้ดูแลระบบและซุปได้เป็นค่าเริ่มต้น
update public.roles set permissions = permissions || '{"chatSup": true}'::jsonb where code in ('ADMIN', 'SUP') and not permissions ? 'chatSup';
update public.roles set permissions = permissions || '{"chatSup": false}'::jsonb where not permissions ? 'chatSup';

-- สิทธิ์เรียกฟังก์ชัน
revoke all on function public._game_defaults(text), public._jsonb_deep_merge(jsonb, jsonb), public._setting(text), public._level_of(int, jsonb), public._rank_of_level(int, jsonb),
  public._game_sync_levels(), public._game_guard(), public._game_team_targets(date), public._chat_sup_of(text), public.chat_purge() from public, anon, authenticated;
revoke all on function public.game_get_setting(text), public.game_set_setting(text, jsonb), public.game_compute_day(date), public.game_compute_leads(date),
  public.game_compute_month(date), public.game_nightly(), public.game_backfill(date), public.returns_import(date, jsonb), public.my_game(),
  public.my_leaderboard(text, date), public.my_compare(date, date), public.my_callbacks(date, date), public.my_qa_detail(date), public.my_feed(),
  public.feed_clap(bigint), public.kudos_send(uuid, text), public.my_teammates(), public.chat_can_read(uuid), public.chat_my_rooms(), public.chat_people(),
  public.chat_open_dm(uuid), public.chat_list(uuid, bigint), public.chat_send(uuid, text), public.chat_mark_read(uuid, bigint), public.chat_unread_total(),
  public.chat_report(bigint), public.chat_reported() from public, anon;
grant execute on function public.game_get_setting(text), public.game_set_setting(text, jsonb), public.game_compute_day(date), public.game_compute_leads(date),
  public.game_compute_month(date), public.game_nightly(), public.game_backfill(date), public.returns_import(date, jsonb), public.my_game(),
  public.my_leaderboard(text, date), public.my_compare(date, date), public.my_callbacks(date, date), public.my_qa_detail(date), public.my_feed(),
  public.feed_clap(bigint), public.kudos_send(uuid, text), public.my_teammates(), public.chat_can_read(uuid), public.chat_my_rooms(), public.chat_people(),
  public.chat_open_dm(uuid), public.chat_list(uuid, bigint), public.chat_send(uuid, text), public.chat_mark_read(uuid, bigint), public.chat_unread_total(),
  public.chat_report(bigint), public.chat_reported() to authenticated;


-- ----- migration 20261228_missions -----
-- ===== 2026-12-28 ภารกิจที่มอบหมาย (ซุป/ผู้ดูแล → รายคน หรือทั้งทีม) =====
-- สิทธิ์: permissions.assignMissions (+ missionTeams = ทีมที่มอบหมายได้ ว่าง = ทุกทีม) · manageUsers มอบหมายได้ทุกทีม
-- โหมด: each = วัดผลรายคน (มอบให้คนเดียว หลายคน หรือทั้งทีมก็ได้) · team_sum = นับยอดรวมของทีม สำเร็จแล้วได้รางวัลทุกคน
-- ตัววัดแบบสะสม (ยอดขาย ออเดอร์ ฯลฯ) สำเร็จทันทีที่ถึงเป้า · ตัววัดแบบอัตรา (% เป้า Conversion ฯลฯ) ตัดสินเมื่อหมดช่วง
-- ไม่สำเร็จไม่หัก EXP · รางวัลต่อคนต่อเดือนมีเพดาน (ตั้งค่าได้)
-- ตัววัดจากลีด (lead_*) นับรอบลีดที่พนักงานถือ: โทรแล้ว = บันทึกผลการโทรในช่วงนั้น · ขายได้ = ผลการโทรเป็นตัวเลือกที่ต้องใส่เลขออเดอร์ (ขายได้-COD / นัดจัดส่ง)
--   จำกัดเฉพาะสินค้าได้ (params.product = ชื่อหรือรหัสสินค้า) · lead_sold_pct = ขายได้ ÷ ลีดที่ถืออยู่ในช่วงนั้น

create or replace function public._mission_defaults()
returns jsonb language sql immutable as $$
  select '{"enabled": true, "max_exp": 100, "max_exp_month": 300, "default_exp": 50, "suggest_pct": 10, "lookback_days": 30,
           "metrics": ["sales", "orders", "pct_target", "conversion", "basket", "answered", "called", "talk_hours", "per_hour", "days_hit", "callbacks",
                       "lead_called", "lead_sold", "lead_amt", "lead_close", "lead_sold_pct"]}'::jsonb
$$;

create or replace function public._game_defaults(p_key text)
returns jsonb language sql immutable as $$
  select case p_key
    when 'game_rules' then '{
      "daily": {"perf_per_pct": 1, "perf_cap": 150, "conv_above_team": 20, "leads_done": 10, "callbacks_done": 10, "streak_days": 5, "streak_bonus": 50},
      "monthly": {"month_target": 500, "qa_excellent": 400, "qa_good": 200, "excellent_case": 50, "improved_topic": 100, "improved_max": 3,
                  "return_min_orders": 30, "return_lt5": 400, "return_lt10": 200, "return_high_pct": 15, "return_high": -100,
                  "sales_low_pct": 60, "sales_low": -100, "qa_low_pct": 60, "qa_low": -100},
      "instant": {"qa_risk": -100, "qa_critical": -300, "callback_late": -10},
      "ranks": [{"name": "Bronze", "levels": 5, "exp": 400}, {"name": "Silver", "levels": 5, "exp": 800}, {"name": "Gold", "levels": 5, "exp": 1200},
                {"name": "Platinum", "levels": 5, "exp": 1600}, {"name": "Diamond", "levels": 5, "exp": 2000}, {"name": "Master", "levels": 5, "exp": 2400},
                {"name": "Grandmaster", "levels": 0, "exp": 2800}],
      "kudos_per_day": 5}'::jsonb
    when 'qa_staff' then '{"show_criteria": true, "mode": "number", "min_cases": 5, "show_team_avg": true, "show_prev": true}'::jsonb
    when 'qa_advice' then '{}'::jsonb
    when 'chat' then '{
      "rooms": {"team": true, "consult": true, "dm": true, "all": false},
      "admin_read": {"team": false, "consult": false, "dm": false, "all": false},
      "keep_days": {"team": 180, "consult": 365, "dm": 180, "all": 180},
      "report": true, "warn_phone": true, "files": false, "hours": null}'::jsonb
    when 'missions' then public._mission_defaults()
    else '{}'::jsonb end
$$;

-- การตั้งค่า: เพิ่มคีย์ missions
create or replace function public.game_get_setting(p_key text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if p_key not in ('game_rules', 'qa_staff', 'qa_advice', 'chat', 'missions') then raise exception 'ไม่รู้จักการตั้งค่า %', p_key; end if;
  if not public.is_active_user() and public.my_employee() is null then raise exception 'ไม่มีสิทธิ์'; end if;
  return public._setting(p_key);
end; $$;

create or replace function public.game_set_setting(p_key text, p_value jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm('manageUsers') then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  if p_key not in ('game_rules', 'qa_staff', 'qa_advice', 'chat', 'missions') then raise exception 'ไม่รู้จักการตั้งค่า %', p_key; end if;
  if jsonb_typeof(p_value) <> 'object' then raise exception 'ค่าต้องเป็น object'; end if;
  insert into public.app_settings (key, value, updated_at) values (p_key, p_value, now())
    on conflict (key) do update set value = excluded.value, updated_at = now();
  insert into public.game_setting_log (key, value) values (p_key, p_value);
end; $$;

create table if not exists public.missions (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  note text,
  metric text not null,
  target numeric not null check (target > 0),
  compare text not null default '>=' check (compare in ('>=', '<=')),
  d_from date not null,
  d_to date not null,
  mode text not null check (mode in ('each', 'team_sum')),
  params jsonb not null default '{}'::jsonb,
  team text,
  exp int not null default 0 check (exp >= 0),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  settled_at timestamptz,
  check (d_to >= d_from)
);
alter table public.missions add column if not exists params jsonb not null default '{}'::jsonb;
alter table public.missions add column if not exists group_id uuid;   -- ภารกิจรายวัน: 1 แถวต่อวัน ใช้ group_id เดียวกัน
create index if not exists idx_missions_group on public.missions(group_id) where group_id is not null;
create table if not exists public.mission_members (
  mission_id uuid not null references public.missions(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  value numeric,
  done boolean not null default false,
  settled_at timestamptz,
  seen_at timestamptz,
  primary key (mission_id, employee_id)
);
create index if not exists idx_mission_members_emp on public.mission_members(employee_id);
alter table public.missions enable row level security;
alter table public.mission_members enable row level security;
-- อ่าน/เขียนผ่านฟังก์ชันเท่านั้น
drop policy if exists missions_none on public.missions;
drop policy if exists mission_members_none on public.mission_members;

-- ตัววัดแบบสะสม (ถึงเป้าแล้วสำเร็จได้ทันที)
create or replace function public._mission_is_sum(p_metric text)
returns boolean language sql immutable as $$ select p_metric in ('sales', 'orders', 'answered', 'called', 'talk_hours', 'days_hit', 'lead_called', 'lead_sold', 'lead_amt') $$;

-- ตัวเลขจากลีดของกลุ่มพนักงานในช่วงวัน (กรองสินค้าได้)
create or replace function public._mission_leads(p_emps uuid[], p_from date, p_to date, p_product text)
returns table (called int, sold int, amt numeric, held int)
language sql stable security definer set search_path = public as $$
  with r as (
    select rr.id, rr.outcome, rr.data, rr.assigned_at, rr.closed_at,
      exists (select 1 from public.lead_events ev where ev.round_id = rr.id and ev.kind = 'update' and ev.detail -> 'values' ? 'last'
              and (ev.at at time zone 'Asia/Bangkok')::date between p_from and p_to) touched,
      exists (select 1 from public.lead_events ev where ev.round_id = rr.id and ev.kind = 'update' and ev.detail -> 'values' ->> 'last' = rr.outcome
              and (ev.at at time zone 'Asia/Bangkok')::date between p_from and p_to) set_now
    from public.lead_rounds rr join public.leads l on l.id = rr.lead_id
    where rr.employee_id = any(p_emps)
      and (rr.assigned_at is null or (rr.assigned_at at time zone 'Asia/Bangkok')::date <= p_to)
      and (rr.closed_at is null or (rr.closed_at at time zone 'Asia/Bangkok')::date >= p_from)
      and (coalesce(p_product, '') = '' or l.data ->> 'p' ilike '%' || p_product || '%' or l.data ->> 'code' = p_product)
  ), sale as (select label from public.lead_field_options where field_key = 'last' and coalesce((flags ->> 'needs_order')::boolean, false))
  select count(*) filter (where touched)::int,
         count(*) filter (where set_now and outcome in (select label from sale))::int,
         coalesce(sum(case when (data ->> 'amt') ~ '^-?[0-9]+(\.[0-9]+)?$' then (data ->> 'amt')::numeric end) filter (where set_now and outcome in (select label from sale)), 0),
         count(*)::int
  from r
$$;

-- ค่าของตัววัด สำหรับกลุ่มพนักงานในช่วงวัน (กลุ่ม 1 คน = รายคน)
create or replace function public._mission_value(p_emps uuid[], p_metric text, p_from date, p_to date, p_params jsonb default '{}'::jsonb)
returns numeric language plpgsql stable security definer set search_path = public as $$
declare r record; v numeric; lt date := least(p_to, public._bkk_today());
begin
  if p_metric like 'lead\_%' then
    select * into r from public._mission_leads(p_emps, p_from, lt, p_params ->> 'product');
    return case p_metric when 'lead_called' then r.called when 'lead_sold' then r.sold when 'lead_amt' then r.amt
      when 'lead_close' then round(r.sold * 100.0 / nullif(r.called, 0), 1) when 'lead_sold_pct' then round(r.sold * 100.0 / nullif(r.held, 0), 1) end;
  end if;
  if p_metric = 'callbacks' then
    select count(*) filter (where exists (select 1 from public.lead_events ev where ev.round_id = rr.id
                                            and (ev.at at time zone 'Asia/Bangkok')::date >= (rr.data ->> 'cb')::date)) * 100.0 / nullif(count(*), 0) into v
    from public.lead_rounds rr
    where rr.employee_id = any(p_emps) and coalesce(rr.data ->> 'cb', '') ~ '^\d{4}-\d{2}-\d{2}$'
      and (rr.data ->> 'cb')::date between p_from and least(p_to, public._bkk_today());
    return round(v, 1);
  end if;
  select sum(d.sales) s, sum(d.orders) o, sum(d.answered) a, sum(d.leads_called) c, sum(d.talk_hours) h,
         sum(t.target) filter (where d.sales is not null) tg, count(*) filter (where t.target > 0 and d.sales >= t.target) hit
    into r
  from public.tls_daily d left join public.daily_targets t on t.employee_id = d.employee_id and t.work_date = d.work_date and t.target > 0
  where d.employee_id = any(p_emps) and d.work_date between p_from and p_to;
  return case p_metric
    when 'sales' then coalesce(r.s, 0)
    when 'orders' then coalesce(r.o, 0)
    when 'answered' then coalesce(r.a, 0)
    when 'called' then coalesce(r.c, 0)
    when 'talk_hours' then round(coalesce(r.h, 0), 1)
    when 'days_hit' then coalesce(r.hit, 0)
    when 'pct_target' then round(r.s / nullif(r.tg, 0) * 100, 1)
    when 'conversion' then round(r.o::numeric / nullif(r.a, 0) * 100, 1)
    when 'basket' then round(r.s / nullif(r.o, 0))
    when 'per_hour' then round(r.s / nullif(r.h, 0))
    else null end;
end; $$;

-- ผู้ใช้ปัจจุบันมอบหมายภารกิจให้ทีมนี้ได้ไหม
create or replace function public._mission_can(p_team text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select p.active and p.role <> 'STAFF' and (
      coalesce((p.permissions ->> 'manageUsers')::boolean, false)
      or (coalesce((p.permissions ->> 'assignMissions')::boolean, false)
          and (jsonb_typeof(p.permissions -> 'missionTeams') is distinct from 'array' or jsonb_array_length(p.permissions -> 'missionTeams') = 0
               or (p.permissions -> 'missionTeams') ? coalesce(p_team, ''))))
    from public.profiles p where p.id = auth.uid()), false)
$$;

-- ค่าย้อนหลังและเป้าที่ระบบเสนอ: ตัววัดสะสม = เฉลี่ยต่อวันทำงาน × จำนวนวันของภารกิจ · ตัววัดอัตรา = ค่าช่วงย้อนหลัง
create or replace function public.mission_suggest(p_emps uuid[], p_team text, p_metric text, p_from date, p_to date, p_mode text default 'each', p_params jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s jsonb := public._setting('missions'); t date := public._bkk_today(); lb int := (s ->> 'lookback_days')::int;
  emps uuid[]; base numeric; days int; workdays numeric; people int; out_v numeric;
begin
  if not public._mission_can(p_team) and not exists (select 1 from public.employees e where e.id = any(coalesce(p_emps, '{}'))
     and public._mission_can(e.team)) then raise exception 'ไม่มีสิทธิ์มอบหมายภารกิจ'; end if;
  emps := coalesce(nullif(p_emps, '{}'), (select array_agg(e.id) from public.employees e where e.team = p_team and exists (select 1 from public.employee_statuses st where st.name = e.status and st.is_active)));
  if emps is null then return jsonb_build_object('base', null, 'suggest', null); end if;
  people := case when p_mode = 'team_sum' then 1 else array_length(emps, 1) end;
  base := public._mission_value(emps, p_metric, t - lb, t - 1, coalesce(p_params, '{}'::jsonb));
  if public._mission_is_sum(p_metric) then
    select count(distinct work_date)::numeric into workdays from public.tls_daily where employee_id = any(emps) and work_date between t - lb and t - 1;
    days := (p_to - p_from) + 1;
    -- ฐานต่อคน (each) หรือของทั้งกลุ่ม (team_sum) ต่อวัน × จำนวนวัน (คิดวันทำงานราว 6 ใน 7 วัน)
    out_v := base / nullif(workdays, 0) / people * greatest(1, round(days * 6.0 / 7));
  else
    out_v := base;
  end if;
  return jsonb_build_object('base', round(out_v, 1), 'lookback_days', lb,
    'suggest', case when out_v is null then null when p_metric in ('pct_target', 'conversion', 'callbacks', 'lead_close', 'lead_sold_pct')
                    then least(round(out_v * (1 + (s ->> 'suggest_pct')::numeric / 100), 1), case when p_metric in ('callbacks', 'lead_close', 'lead_sold_pct') then 100 else 999 end)
                    else ceil(out_v * (1 + (s ->> 'suggest_pct')::numeric / 100)) end);
end; $$;

-- สินค้าในลีดที่ทีม/คนเหล่านี้ถืออยู่ (ช่วยเลือกตอนมอบภารกิจขายสินค้า)
create or replace function public.mission_products(p_emps uuid[], p_team text)
returns table (product text, code text, held int, open int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public._mission_can(p_team) and not exists (select 1 from public.employees e where e.id = any(coalesce(p_emps, '{}')) and public._mission_can(e.team))
  then raise exception 'ไม่มีสิทธิ์มอบหมายภารกิจ'; end if;
  return query select l.data ->> 'p', max(l.data ->> 'code'), count(*)::int, count(*) filter (where rr.status = 'assigned')::int
  from public.lead_rounds rr join public.leads l on l.id = rr.lead_id join public.employees e on e.id = rr.employee_id
  where coalesce(l.data ->> 'p', '') <> '' and rr.status in ('assigned', 'closed') and rr.assigned_at > now() - interval '60 days'
    and (case when coalesce(array_length(p_emps, 1), 0) > 0 then rr.employee_id = any(p_emps) else e.team = p_team end)
  group by 1 order by 4 desc, 3 desc limit 200;
end; $$;

create or replace function public.mission_create(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare s jsonb := public._setting('missions'); v_id uuid; one uuid; d date; grp uuid := gen_random_uuid(); emps uuid[]; m text := p ->> 'metric'; mode text := coalesce(p ->> 'mode', 'each');
  ex int := coalesce((p ->> 'exp')::int, (s ->> 'default_exp')::int); v_team text := nullif(p ->> 'team', ''); bad text;
begin
  if not coalesce((s ->> 'enabled')::boolean, true) then raise exception 'ปิดการใช้ภารกิจอยู่'; end if;
  if not (s -> 'metrics') ? m then raise exception 'ตัววัดนี้ไม่ได้เปิดใช้'; end if;
  if coalesce((p ->> 'target')::numeric, 0) <= 0 then raise exception 'ใส่เป้าให้มากกว่า 0'; end if;
  if (p ->> 'd_to')::date < (p ->> 'd_from')::date then raise exception 'วันสิ้นสุดต้องไม่ก่อนวันเริ่ม'; end if;
  if (p ->> 'd_to')::date < public._bkk_today() then raise exception 'ช่วงวันของภารกิจผ่านไปแล้ว'; end if;
  if (p ->> 'd_to')::date - (p ->> 'd_from')::date > 92 then raise exception 'ภารกิจยาวได้ไม่เกิน 3 เดือน'; end if;
  if p ->> 'repeat' = 'daily' and (p ->> 'd_to')::date - greatest((p ->> 'd_from')::date, public._bkk_today()) > 30 then raise exception 'ภารกิจรายวันตั้งได้ไม่เกิน 31 วัน'; end if;
  if ex < 0 or ex > (s ->> 'max_exp')::int then raise exception 'EXP ต่อภารกิจได้ไม่เกิน %', s ->> 'max_exp'; end if;
  if length(trim(coalesce(p ->> 'title', ''))) = 0 then raise exception 'ใส่ชื่อภารกิจ'; end if;
  if mode = 'team_sum' then
    if v_team is null then raise exception 'ภารกิจทีมต้องเลือกทีม'; end if;
    if not public._mission_can(v_team) then raise exception 'ไม่มีสิทธิ์มอบหมายให้ทีม %', v_team; end if;
    select array_agg(e.id) into emps from public.employees e where e.team = v_team and exists (select 1 from public.employee_statuses st where st.name = e.status and st.is_active);
  else
    select array_agg(x::uuid) into emps from jsonb_array_elements_text(coalesce(p -> 'employee_ids', '[]')) x;
    if emps is null and v_team is not null then
      if not public._mission_can(v_team) then raise exception 'ไม่มีสิทธิ์มอบหมายให้ทีม %', v_team; end if;
      select array_agg(e.id) into emps from public.employees e where e.team = v_team and exists (select 1 from public.employee_statuses st where st.name = e.status and st.is_active);
    end if;
    select string_agg(distinct coalesce(e.team, '-'), ', ') into bad from public.employees e where e.id = any(emps) and not public._mission_can(e.team);
    if bad is not null then raise exception 'ไม่มีสิทธิ์มอบหมายให้ทีม %', bad; end if;
  end if;
  if emps is null then raise exception 'ยังไม่ได้เลือกพนักงาน'; end if;
  for d in select generate_series(case when p ->> 'repeat' = 'daily' then greatest((p ->> 'd_from')::date, public._bkk_today()) else (p ->> 'd_from')::date end,
                                  case when p ->> 'repeat' = 'daily' then (p ->> 'd_to')::date else (p ->> 'd_from')::date end, interval '1 day')::date loop
    insert into public.missions (title, note, metric, target, compare, d_from, d_to, mode, team, exp, params, group_id, created_by)
    values (trim(p ->> 'title'), nullif(trim(coalesce(p ->> 'note', '')), ''), m, (p ->> 'target')::numeric, coalesce(p ->> 'compare', '>='),
            case when p ->> 'repeat' = 'daily' then d else (p ->> 'd_from')::date end, case when p ->> 'repeat' = 'daily' then d else (p ->> 'd_to')::date end,
            mode, v_team, ex,
            case when m like 'lead\_%' and nullif(trim(coalesce(p #>> '{params,product}', '')), '') is not null
                 then jsonb_build_object('product', trim(p #>> '{params,product}')) else '{}'::jsonb end,
            case when p ->> 'repeat' = 'daily' then grp end, auth.uid())
    returning missions.id into one;
    v_id := coalesce(v_id, one);
    insert into public.mission_members (mission_id, employee_id) select one, unnest(emps) on conflict do nothing;
  end loop;
  return v_id;
end; $$;

create or replace function public.mission_cancel(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare m record;
begin
  select * into m from public.missions where id = p_id;
  if not found then raise exception 'ไม่พบภารกิจ'; end if;
  if not (case when m.team is not null then public._mission_can(m.team) else not exists (select 1 from public.mission_members mm join public.employees e on e.id = mm.employee_id
          where mm.mission_id = p_id and not public._mission_can(e.team)) end) then raise exception 'ไม่มีสิทธิ์ยกเลิกภารกิจนี้'; end if;
  -- ยกเลิกได้ ส่วน EXP ที่ได้ไปแล้ว (สำเร็จก่อนยกเลิก) ยังอยู่
  update public.missions set cancelled_at = now() where id = p_id and cancelled_at is null;
end; $$;

-- ตัดสินผล: ตัววัดสะสมสำเร็จทันทีที่ถึงเป้า · ที่เหลือตัดสินเมื่อหมดช่วง · ให้ EXP ไม่เกินเพดานต่อเดือน
create or replace function public.mission_settle()
returns int language plpgsql security definer set search_path = public as $$
declare s jsonb := public._setting('missions'); t date := public._bkk_today(); m record; mm record; v numeric; ok boolean; n int := 0;
  cap int := (s ->> 'max_exp_month')::int; used int; pts int; emps uuid[];
begin
  perform public._game_guard();
  for m in select * from public.missions where cancelled_at is null and settled_at is null and d_from <= t loop
    if m.mode = 'team_sum' then
      select array_agg(employee_id) into emps from public.mission_members where mission_id = m.id;
      v := public._mission_value(emps, m.metric, m.d_from, m.d_to, m.params);
      update public.mission_members set value = v where mission_id = m.id;
    end if;
    for mm in select * from public.mission_members where mission_id = m.id and settled_at is null loop
      if m.mode = 'each' then
        v := public._mission_value(array[mm.employee_id], m.metric, m.d_from, m.d_to, m.params);
        update public.mission_members set value = v where mission_id = m.id and employee_id = mm.employee_id;
      end if;
      ok := v is not null and case m.compare when '>=' then v >= m.target else v <= m.target end;
      if (ok and m.compare = '>=' and public._mission_is_sum(m.metric)) or m.d_to < t then
        update public.mission_members set done = ok, settled_at = now() where mission_id = m.id and employee_id = mm.employee_id;
        if ok and m.exp > 0 then
          select coalesce(sum(points), 0) into used from public.exp_ledger
          where employee_id = mm.employee_id and kind = 'mission' and day >= date_trunc('month', least(m.d_to, t))::date and day < (date_trunc('month', least(m.d_to, t)) + interval '1 month')::date;
          pts := greatest(0, least(m.exp, cap - used));
          if pts > 0 then
            insert into public.exp_ledger (employee_id, day, kind, ref, points, note)
            values (mm.employee_id, least(m.d_to, t), 'mission', m.id::text, pts, 'ภารกิจ: ' || m.title)
            on conflict (employee_id, kind, day, ref) do nothing;
          end if;
        end if;
        n := n + 1;
      end if;
    end loop;
    if not exists (select 1 from public.mission_members where mission_id = m.id and settled_at is null) then
      update public.missions set settled_at = now() where id = m.id;
      if m.mode = 'team_sum' and exists (select 1 from public.mission_members where mission_id = m.id and done) then
        insert into public.team_feed (team, kind, body) values (m.team, 'mission_team', jsonb_build_object('title', m.title));
      end if;
    end if;
  end loop;
  return n;
end; $$;

-- งานประจำคืน: เพิ่มการตัดสินภารกิจ (ก่อนปรับเลเวล)
create or replace function public.game_nightly()
returns jsonb language plpgsql security definer set search_path = public as $$
declare t date := public._bkk_today(); d date; n int := 0; ms int;
begin
  perform public._game_guard();
  perform public.game_compute_leads(t);
  for d in select generate_series(t - 7, t, interval '1 day')::date loop
    n := n + public.game_compute_day(d); perform public._game_team_targets(d);
  end loop;
  perform public.game_compute_month(date_trunc('month', t)::date);
  perform public.game_compute_month((date_trunc('month', t) - interval '1 month')::date);
  ms := public.mission_settle();
  return jsonb_build_object('days', n, 'missions', ms, 'people', public._game_sync_levels());
end; $$;

-- แสดงผลภารกิจ (ค่าปัจจุบันคำนวณสด ไม่ต้องรอคืน)
create or replace function public._mission_json(m public.missions, p_emp uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare emps uuid[]; members jsonb; v numeric; t date := public._bkk_today();
begin
  select array_agg(employee_id) into emps from public.mission_members where mission_id = m.id;
  if m.mode = 'team_sum' then v := public._mission_value(emps, m.metric, m.d_from, m.d_to, m.params); end if;
  select jsonb_agg(jsonb_build_object('employee_id', e.id, 'nickname', e.nickname, 'emp_code', e.emp_code, 'team', e.team,
           'value', case when m.mode = 'team_sum' then v when mm.settled_at is not null then mm.value
                         else public._mission_value(array[mm.employee_id], m.metric, m.d_from, m.d_to, m.params) end,
           'done', mm.done, 'settled', mm.settled_at is not null, 'is_me', e.id = p_emp) order by e.emp_code)
    into members
  from public.mission_members mm join public.employees e on e.id = mm.employee_id
  where mm.mission_id = m.id and (p_emp is null or m.mode = 'team_sum' or mm.employee_id = p_emp);
  return jsonb_build_object('id', m.id, 'title', m.title, 'note', m.note, 'metric', m.metric, 'target', m.target, 'compare', m.compare,
    'd_from', m.d_from, 'd_to', m.d_to, 'group_id', m.group_id, 'mode', m.mode, 'team', m.team, 'exp', m.exp, 'params', m.params, 'created_at', m.created_at,
    'by', (select coalesce(nullif(pr.display_name, ''), pr.email) from public.profiles pr where pr.id = m.created_by),
    'status', case when m.cancelled_at is not null then 'cancelled' when m.settled_at is not null then 'ended' when m.d_from > t then 'upcoming' else 'active' end,
    'team_value', v, 'members', coalesce(members, '[]'::jsonb),
    -- ภารกิจทีม: พนักงานไม่เห็นยอดของเพื่อนแต่ละคน
    'people', jsonb_array_length(coalesce(members, '[]'::jsonb)));
end; $$;

create or replace function public.mission_list(p_status text default 'active')
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t date := public._bkk_today();
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.active and p.role <> 'STAFF'
                 and (coalesce((p.permissions ->> 'manageUsers')::boolean, false) or coalesce((p.permissions ->> 'assignMissions')::boolean, false)))
  then raise exception 'ไม่มีสิทธิ์ดูภารกิจ'; end if;
  return coalesce((select jsonb_agg(public._mission_json(m) order by m.d_to desc, m.created_at desc) from public.missions m
    where (case p_status when 'active' then m.cancelled_at is null and m.settled_at is null
                         when 'ended' then m.cancelled_at is not null or m.settled_at is not null else true end)
      and (p_status <> 'ended' or m.d_to >= t - 120)
      and (case when m.team is not null then public._mission_can(m.team) else not exists (select 1 from public.mission_members mm join public.employees e on e.id = mm.employee_id
           where mm.mission_id = m.id and not public._mission_can(e.team)) end)), '[]'::jsonb);
end; $$;

-- ภารกิจของฉัน: ที่กำลังทำ + ที่จบใน 14 วันล่าสุด (ภารกิจทีม: เห็นเฉพาะยอดรวม)
create or replace function public.my_missions()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); t date := public._bkk_today(); r jsonb;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  select jsonb_agg(x order by (x ->> 'status') = 'active' desc, x ->> 'd_to') into r from (
    select public._mission_json(m, me) - 'members' || jsonb_build_object('me', (select j from jsonb_array_elements(public._mission_json(m, me) -> 'members') j
             where (j ->> 'is_me')::boolean), 'new', (select mm.seen_at is null from public.mission_members mm where mm.mission_id = m.id and mm.employee_id = me)) x
    from public.missions m join public.mission_members mm on mm.mission_id = m.id and mm.employee_id = me
    where m.cancelled_at is null and m.d_from <= t + 7 and m.d_to >= t - 14
      and (m.group_id is null or m.d_from between t - 1 and t)) s;
  return coalesce(r, '[]'::jsonb);
end; $$;

create or replace function public.my_missions_seen()
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null or public._view_as_target() is not null then return; end if;
  update public.mission_members set seen_at = now() where employee_id = me and seen_at is null;
end; $$;

revoke all on function public._mission_value(uuid[], text, date, date, jsonb), public._mission_leads(uuid[], date, date, text) from public, anon, authenticated;
revoke all on function public._mission_json(public.missions, uuid) from public, anon, authenticated;
revoke all on function public.mission_settle() from public, anon;
grant execute on function public.mission_suggest(uuid[], text, text, date, date, text, jsonb), public.mission_products(uuid[], text), public.mission_create(jsonb), public.mission_cancel(uuid),
  public.mission_list(text), public.my_missions(), public.my_missions_seen(), public.mission_settle() to authenticated;

-- สิทธิ์ใหม่ในบทบาท: assignMissions · ผู้ดูแลระบบและซุปได้เป็นค่าเริ่มต้น
update public.roles set permissions = permissions || '{"assignMissions": true}'::jsonb where code in ('ADMIN', 'SUP') and not permissions ? 'assignMissions';
update public.roles set permissions = permissions || '{"assignMissions": false}'::jsonb where not permissions ? 'assignMissions';

-- ----- migration 20261229_fix_qa_detail -----
create or replace function public.my_qa_detail(p_month date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); m date := date_trunc('month', coalesce(p_month, public._bkk_today()))::date; tm text;
        st jsonb := public._setting('qa_staff'); v jsonb; crit jsonb; v_team jsonb; q record;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  select e.team into tm from public.employees e where e.id = me;
  select * into q from public.qam_people where employee_id = me and month = m limit 1;
  if q is null then return null; end if;
  v := q.staff_view;
  if coalesce((st ->> 'show_team_avg')::boolean, true) then
    select coalesce(jsonb_object_agg(code, a), '{}'::jsonb) into v_team from (
      select c ->> 'code' code, round(avg((c ->> 'avg')::numeric), 2) a
      from public.qam_people p join public.employees e on e.id = p.employee_id, jsonb_array_elements(coalesce(p.staff_view -> 'criteria', '[]'::jsonb)) c
      where p.month = m and e.team = tm and c ->> 'avg' is not null group by 1) z;
  end if;
  crit := case when coalesce((st ->> 'show_criteria')::boolean, true) and coalesce((v ->> 'evaluations')::int, 0) >= coalesce((st ->> 'min_cases')::int, 0)
               then coalesce(v -> 'criteria', '[]'::jsonb) else null end;
  return jsonb_build_object('month', m, 'fetched_at', q.fetched_at, 'settings', st, 'advice', public._setting('qa_advice'),
    'view', v - 'criteria' - 'team' - 'growth', 'criteria', crit, 'team_avg', v_team,
    'criteria_hidden', case when crit is null then coalesce((v ->> 'evaluations')::int, 0) end);
end; $$;

-- ===== หน้าแรกพนักงาน: ตัวเลขวันนี้จากลีด (อัปเดตทันที ยอดเบื้องต้น ยอดจริงตาม BC เข้าหลังนำเข้า) =====
create or replace function public.my_today_leads()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); t date := public._bkk_today(); r record;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  select * into r from public._mission_leads(array[me], t, t, null);
  return jsonb_build_object('date', t, 'called', r.called, 'sold', r.sold, 'amt', r.amt,
    'last_tls', (select max(work_date) from public.tls_daily where employee_id = me));
end; $$;
grant execute on function public.my_today_leads() to authenticated;

-- ----- migration 20261230_roster_swap -----
-- ===== 2026-12-30 ตารางวันหยุดจาก Excel ของหัวหน้า + สลับวันหยุด 2 แบบ =====
-- รหัสใหม่: EXOFF = วันหยุดเพิ่ม (นับเป็นวันหยุด ไม่ใช่วันลา) · WO = ทำงานในวันหยุด (Work on day Off: นับเป็นวันทำงาน)
-- คำขอแบบใหม่ 'move' = สลับวันของตัวเอง (ไม่ต้องมีเพื่อน รอหัวหน้าอนุมัติ) · 'dayoff' = สลับวันหยุดกับเพื่อน (เหมือนเดิม)
-- ทุกแบบต้องมีตารางของวันที่เกี่ยวข้องก่อน ไม่งั้นแจ้งให้หัวหน้าจัดตาราง (เดิมขึ้นข้อความไม่ชัด)
insert into public.leave_types (code, name, color, is_day_off, paid, sort_order) values ('EXOFF', 'วันหยุดเพิ่ม', '#B4BCC8', true, true, 2)
on conflict (code) do nothing;
insert into public.shift_types (code, name, start_time, end_time, color, sort_order) values ('WO', 'ทำงานในวันหยุด', null, null, '#F2C94C', 2)
on conflict (code) do nothing;
alter table public.staff_requests drop constraint if exists staff_requests_kind_check;
alter table public.staff_requests add constraint staff_requests_kind_check check (kind in ('leave', 'swap', 'dayoff', 'move'));

create or replace function public.submit_request(p_kind text, p_from date, p_to date, p_leave_code text, p_with uuid, p_with_date date, p_reason text)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); rid uuid; mine text; theirs text; w text[] := '{}'; blk boolean; d date;
begin
  select mode = 'block' into blk from public.dayoff_rules where id = 1;
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if p_from is null or p_from < current_date - 31 then raise exception 'วันที่ไม่ถูกต้อง'; end if;
  if p_kind = 'leave' then
    if p_to is null or p_to < p_from or p_to - p_from > 31 then raise exception 'ช่วงวันลาไม่ถูกต้อง (ไม่เกิน 31 วัน)'; end if;
    if not exists (select 1 from public.leave_types where code = p_leave_code) then raise exception 'ไม่รู้จักประเภทการลา'; end if;
    w := public._rule_issues(me, array(select generate_series(p_from, p_to, interval '1 day')::date), p_leave_code);
    if coalesce(blk, false) and cardinality(w) > 0 then raise exception 'ผิดกติกาวันหยุด: %', array_to_string(w, ' · '); end if;
    insert into public.staff_requests (employee_id, kind, date_from, date_to, leave_code, reason, rule_warnings)
    values (me, 'leave', p_from, p_to, p_leave_code, nullif(trim(p_reason), ''), nullif(w, '{}')) returning id into rid;
    return rid;
  end if;
  if p_kind not in ('swap', 'dayoff', 'move') then raise exception 'ประเภทคำขอไม่ถูกต้อง'; end if;
  if p_from < current_date then raise exception 'ขอสลับได้เฉพาะวันนี้หรือวันข้างหน้า'; end if;
  -- ต้องมีตารางวันหยุดของวันที่เกี่ยวข้องก่อน (หัวหน้านำเข้า/จัดตาราง)
  for d in select unnest(array[p_from, coalesce(p_with_date, p_from)]) loop
    if not exists (select 1 from public.roster where employee_id = me and work_date = d) then
      raise exception 'ยังไม่มีตารางวันหยุดของคุณวันที่ % — ให้หัวหน้านำเข้าหรือจัดตารางเดือนนั้นก่อน', to_char(d, 'DD/MM/YYYY'); end if;
  end loop;
  if p_kind = 'move' then
    -- สลับวันของตัวเอง: มาทำงานวัน p_from (เดิมเป็นวันหยุด) แล้วหยุดวัน p_with_date (เดิมเป็นวันทำงาน) ไม่ต้องมีเพื่อน
    if p_with_date is null or p_with_date = p_from or p_with_date < current_date then raise exception 'เลือกวันที่จะหยุดแทน'; end if;
    if public._works(me, p_from) then raise exception 'วันแรกต้องเป็นวันหยุดของคุณ (วันที่จะมาทำงานแทน)'; end if;
    if not public._works(me, p_with_date) then raise exception 'วันที่จะหยุดแทนต้องเป็นวันทำงานของคุณ'; end if;
    if exists (select 1 from public.staff_requests where status = 'pending' and employee_id = me and kind in ('dayoff', 'move')
               and (date_from in (p_from, p_with_date) or swap_date in (p_from, p_with_date))) then raise exception 'มีคำขอเกี่ยวกับวันนี้ที่ยังรออนุมัติอยู่แล้ว'; end if;
    w := public._rule_issues(me, array[p_with_date], coalesce((select leave_code from public.roster where employee_id = me and work_date = p_from), 'OFF'), array[p_from], false);
    if coalesce(blk, false) and cardinality(w) > 0 then raise exception 'ผิดกติกาวันหยุด: %', array_to_string(w, ' · '); end if;
    insert into public.staff_requests (employee_id, kind, date_from, date_to, swap_date, reason, rule_warnings)
    values (me, 'move', p_from, p_from, p_with_date, nullif(trim(p_reason), ''), nullif(w, '{}')) returning id into rid;
    return rid;
  end if;
  if p_with is null or p_with = me or not exists (select 1 from public.my_team_names() t where t.employee_id = p_with) then raise exception 'เลือกเพื่อนในทีมที่จะสลับด้วย'; end if;
  if p_from < current_date then raise exception 'ขอสลับได้เฉพาะวันนี้หรือวันข้างหน้า'; end if;
  if exists (select 1 from public.staff_requests where status = 'pending' and kind in ('swap', 'dayoff') and employee_id = me and swap_with = p_with
             and (date_from in (p_from, coalesce(p_with_date, p_from)) or swap_date in (p_from, coalesce(p_with_date, p_from)))) then
    raise exception 'มีคำขอสลับกับคนนี้ในวันนี้ที่ยังรออยู่แล้ว';
  end if;
  if not exists (select 1 from public.roster where employee_id = p_with and work_date = p_from)
     or (p_kind = 'dayoff' and not exists (select 1 from public.roster where employee_id = p_with and work_date = p_with_date)) then
    raise exception 'ยังไม่มีตารางวันหยุดของเพื่อนในวันที่เลือก — ให้หัวหน้าจัดตารางก่อน'; end if;
  if p_kind = 'swap' then
    select coalesce(shift_code, leave_code) into mine from public.roster where employee_id = me and work_date = p_from;
    select coalesce(shift_code, leave_code) into theirs from public.roster where employee_id = p_with and work_date = p_from;
    if not public._works(me, p_from) then raise exception 'วันนั้นคุณไม่มีกะ — ถ้าอยากสลับวันหยุด ให้เลือก "สลับวันหยุด"'; end if;
    if not public._works(p_with, p_from) then raise exception 'วันนั้นเพื่อนไม่ได้เข้ากะ'; end if;
    if mine = theirs then raise exception 'วันนั้นทั้งสองคนอยู่กะเดียวกันแล้ว'; end if;
    insert into public.staff_requests (employee_id, kind, date_from, date_to, swap_with, swap_date, reason, partner_status)
    values (me, 'swap', p_from, p_from, p_with, p_from, nullif(trim(p_reason), ''), 'pending') returning id into rid;
  else
    -- p_from = my day off that I want to work instead (the mate works it), p_with_date = my work day I want off (the mate is off)
    if p_with_date is null or p_with_date = p_from or p_with_date < current_date then raise exception 'เลือกวันที่จะหยุดแทน'; end if;
    if public._works(me, p_from) then raise exception 'วันแรกต้องเป็นวันหยุดของคุณ'; end if;
    if not public._works(me, p_with_date) then raise exception 'วันที่จะหยุดแทนต้องเป็นวันที่คุณมีกะ'; end if;
    if not public._works(p_with, p_from) or public._works(p_with, p_with_date) then raise exception 'เพื่อนต้องเข้ากะในวันหยุดของคุณ และหยุดในวันที่คุณจะหยุดแทน'; end if;
    -- ฉันหยุดวัน p_with_date แทน p_from / เพื่อนหยุดวัน p_from แทน p_with_date (ในทีมเดียวกัน จำนวนคนหยุดต่อวันจึงไม่เปลี่ยน)
    w := public._rule_issues(me, array[p_with_date], 'OFF', array[p_from], false)
      || public._rule_issues(p_with, array[p_from], 'OFF', array[p_with_date], false);
    if coalesce(blk, false) and cardinality(w) > 0 then raise exception 'ผิดกติกาวันหยุด: %', array_to_string(w, ' · '); end if;
    insert into public.staff_requests (employee_id, kind, date_from, date_to, swap_with, swap_date, reason, partner_status, rule_warnings)
    values (me, 'dayoff', p_from, p_from, p_with, p_with_date, nullif(trim(p_reason), ''), 'pending', nullif(w, '{}')) returning id into rid;
  end if;
  return rid;
end; $$;

create or replace function public.decide_request(p_id uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r public.staff_requests%rowtype; d date; before jsonb := '[]'::jsonb; a public.roster%rowtype; b public.roster%rowtype;
  who text := (select email from public.profiles where id = auth.uid());
begin
  if not public.has_perm('manageRoster') then raise exception 'permission denied: ต้องมีสิทธิ์จัดกะ'; end if;
  select * into r from public.staff_requests where id = p_id for update;
  if r.id is null or r.status <> 'pending' then raise exception 'คำขอนี้ไม่ได้อยู่ในสถานะรออนุมัติ'; end if;
  if not p_approve then
    update public.staff_requests set status = 'rejected', decided_by = who, decided_at = now(), decision_note = nullif(trim(p_note), '') where id = p_id;
    return;
  end if;
  if r.kind = 'move' then
    -- สลับวันของตัวเอง: แลกค่าของ 2 วันในตารางของคนเดียวกัน
    select * into a from public.roster where employee_id = r.employee_id and work_date = r.date_from;
    select * into b from public.roster where employee_id = r.employee_id and work_date = r.swap_date;
    if a.id is null or b.id is null then raise exception 'ไม่พบตารางวันหยุดของวันที่ขอ'; end if;
    before := jsonb_build_array(
      jsonb_build_object('employee_id', r.employee_id, 'work_date', r.date_from, 'shift_code', a.shift_code, 'leave_code', a.leave_code, 'work_mode', a.work_mode),
      jsonb_build_object('employee_id', r.employee_id, 'work_date', r.swap_date, 'shift_code', b.shift_code, 'leave_code', b.leave_code, 'work_mode', b.work_mode));
    update public.roster set shift_code = b.shift_code, leave_code = b.leave_code, work_mode = b.work_mode, note = 'สลับวันหยุด (อนุมัติคำขอ)', updated_at = now() where id = a.id;
    update public.roster set shift_code = a.shift_code, leave_code = a.leave_code, work_mode = a.work_mode, note = 'สลับวันหยุด (อนุมัติคำขอ)', updated_at = now() where id = b.id;
    update public.staff_requests set status = 'approved', decided_by = who, decided_at = now(), decision_note = nullif(trim(p_note), ''), applied = before where id = p_id;
    return;
  end if;
  if r.kind in ('swap', 'dayoff') and coalesce(r.partner_status, 'pending') <> 'accepted' then
    raise exception 'ยังอนุมัติไม่ได้ — เพื่อนที่ถูกขอสลับยังไม่ได้กดตกลง';
  end if;
  if r.kind = 'leave' then
    for d in select generate_series(r.date_from, r.date_to, interval '1 day')::date loop
      select * into a from public.roster where employee_id = r.employee_id and work_date = d;
      before := before || jsonb_build_array(jsonb_build_object('employee_id', r.employee_id, 'work_date', d, 'shift_code', a.shift_code, 'leave_code', a.leave_code, 'work_mode', a.work_mode));
      insert into public.roster (work_date, employee_id, shift_code, leave_code, work_mode, note, updated_at)
      values (d, r.employee_id, null, r.leave_code, null, 'อนุมัติคำขอลา', now())
      on conflict (work_date, employee_id) do update set shift_code = null, leave_code = excluded.leave_code, work_mode = null, note = excluded.note, updated_at = now();
    end loop;
  else
    -- exchange the two people's roster rows on each day involved (one day for a shift swap, two for a day-off swap)
    for d in select distinct x from unnest(array[r.date_from, r.swap_date]) x loop
      a := null; b := null;
      select * into a from public.roster where employee_id = r.employee_id and work_date = d;
      select * into b from public.roster where employee_id = r.swap_with and work_date = d;
      before := before || jsonb_build_array(
        jsonb_build_object('employee_id', r.employee_id, 'work_date', d, 'shift_code', a.shift_code, 'leave_code', a.leave_code, 'work_mode', a.work_mode),
        jsonb_build_object('employee_id', r.swap_with, 'work_date', d, 'shift_code', b.shift_code, 'leave_code', b.leave_code, 'work_mode', b.work_mode));
      delete from public.roster where work_date = d and employee_id in (r.employee_id, r.swap_with);
      if b.id is not null then
        insert into public.roster (work_date, employee_id, shift_code, leave_code, work_mode, note)
        values (d, r.employee_id, b.shift_code, b.leave_code, b.work_mode, case when r.kind = 'swap' then 'สลับกะ (อนุมัติคำขอ)' else 'สลับวันหยุด (อนุมัติคำขอ)' end);
      end if;
      if a.id is not null then
        insert into public.roster (work_date, employee_id, shift_code, leave_code, work_mode, note)
        values (d, r.swap_with, a.shift_code, a.leave_code, a.work_mode, case when r.kind = 'swap' then 'สลับกะ (อนุมัติคำขอ)' else 'สลับวันหยุด (อนุมัติคำขอ)' end);
      end if;
      -- the pages each person looked after that day move with the shift (pages both already share stay as they are)
      update public.page_assignments pa set employee_id = case when pa.employee_id = r.employee_id then r.swap_with else r.employee_id end,
        note = coalesce(pa.note || ' · ', '') || 'ย้ายตามการสลับ'
      where pa.work_date = d and pa.employee_id in (r.employee_id, r.swap_with)
        and not exists (select 1 from public.page_assignments o where o.work_date = d and o.page_id = pa.page_id and o.employee_id <> pa.employee_id and o.employee_id in (r.employee_id, r.swap_with));
    end loop;
  end if;
  update public.staff_requests set status = 'approved', decided_by = who, decided_at = now(), decision_note = nullif(trim(p_note), ''), applied = before where id = p_id;
end; $$;

-- ----- migration 20261231_stock -----
-- ===== 2026-12-31 สต็อกสินค้า: นำเข้าไฟล์ SkuInventory (ระบบคลัง) แล้วจับคู่กับสินค้าในลีด =====
-- จับคู่: ลีดคอลัมน์ code = รหัสสินค้า (ตรงตัว) · สินค้าเสนอขาย (abprod) จับคู่ด้วยชื่อสินค้าตรงตัว ถ้าหลาย SKU ใช้ตัวที่ใช้ได้มากที่สุด
-- สถานะ: หมด (ใช้ได้ <= 0) · ใกล้หมด (ใช้ได้ <= ระดับแจ้งเตือน/สต็อกปลอดภัย หรือขายได้อีกไม่ถึง N วัน ตั้งค่าได้) · พร้อมขาย
create table if not exists public.product_stock (
  sku text primary key,
  name text,
  image_url text,
  on_hand int,               -- สินค้าคงคลัง
  pending_orders int,        -- จำนวนออเดอร์ที่มีอยู่
  locked int,                -- จำนวนการล็อคสินค้า
  available int,             -- จำนวนที่ใช้ได้
  days_left numeric,         -- จำนวนวันที่สามารถขายได้
  sales_7 int, sales_30 int, sales_90 int,
  incoming int,              -- อยู่ระหว่างการจัดซื้อ
  safety_min int,            -- สต็อกความปลอดภัยน้อยสุด
  alert_level int,           -- ระดับสต็อกแจ้งเตือน
  category text,
  barcode text,
  in_latest boolean not null default true,   -- อยู่ในไฟล์ล่าสุดไหม
  updated_at timestamptz not null default now()
);
create index if not exists idx_product_stock_name on public.product_stock (lower(name));
create table if not exists public.stock_imports (
  id bigserial primary key, file_name text, rows int, at timestamptz not null default now(),
  by_user uuid default auth.uid()
);
alter table public.product_stock enable row level security;
alter table public.stock_imports enable row level security;
drop policy if exists product_stock_read on public.product_stock;
create policy product_stock_read on public.product_stock for select to authenticated using (public.is_active_user());
drop policy if exists stock_imports_read on public.stock_imports;
create policy stock_imports_read on public.stock_imports for select to authenticated using (public.is_active_user());
grant select on public.product_stock, public.stock_imports to authenticated;

create or replace function public._stock_status(s public.product_stock)
returns text language sql stable set search_path = public as $$
  select case when s.available is null then 'unknown'
              when s.available <= 0 then 'out'
              when s.available <= greatest(coalesce(s.alert_level, 0), coalesce(s.safety_min, 0))
                or (s.days_left is not null and s.days_left > 0 and s.days_left < coalesce((public._setting('stock') ->> 'low_days')::numeric, 7)) then 'low'
              else 'ok' end
$$;

create or replace function public._stock_json(s public.product_stock)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('sku', s.sku, 'name', s.name, 'image', s.image_url, 'available', s.available, 'on_hand', s.on_hand,
    'locked', s.locked, 'pending', s.pending_orders, 'days_left', s.days_left, 'sales_7', s.sales_7, 'sales_30', s.sales_30,
    'incoming', s.incoming, 'status', public._stock_status(s), 'in_latest', s.in_latest, 'updated_at', s.updated_at)
$$;

-- นำเข้า: ทั้งไฟล์คือภาพล่าสุดของคลัง · SKU ที่ไม่อยู่ในไฟล์ถูกทำเครื่องหมายว่าไม่อยู่ในไฟล์ล่าสุด (ไม่ลบ)
create or replace function public.stock_import(p_rows jsonb, p_file text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n int; ins int; t timestamptz := clock_timestamp();
begin
  if not (public.has_perm('manageLeads') or public.has_perm('manageSales') or public.has_perm('manageUsers')) then raise exception 'ไม่มีสิทธิ์นำเข้าสต็อก'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'ไม่มีแถวข้อมูล'; end if;
  select count(*) into ins from jsonb_array_elements(p_rows) r where not exists (select 1 from public.product_stock s where s.sku = trim(r ->> 'sku'));
  insert into public.product_stock as s (sku, name, image_url, on_hand, pending_orders, locked, available, days_left, sales_7, sales_30, sales_90, incoming, safety_min, alert_level, category, barcode, in_latest, updated_at)
  select distinct on (trim(r ->> 'sku')) trim(r ->> 'sku'), nullif(trim(r ->> 'name'), ''), nullif(trim(r ->> 'image'), ''),
    (r ->> 'on_hand')::int, (r ->> 'pending')::int, (r ->> 'locked')::int, (r ->> 'available')::int, (r ->> 'days_left')::numeric,
    (r ->> 'sales_7')::int, (r ->> 'sales_30')::int, (r ->> 'sales_90')::int, (r ->> 'incoming')::int, (r ->> 'safety_min')::int, (r ->> 'alert_level')::int,
    nullif(trim(r ->> 'category'), ''), nullif(trim(r ->> 'barcode'), ''), true, t
  from jsonb_array_elements(p_rows) r where coalesce(trim(r ->> 'sku'), '') <> ''
  on conflict (sku) do update set name = excluded.name, image_url = coalesce(excluded.image_url, s.image_url), on_hand = excluded.on_hand,
    pending_orders = excluded.pending_orders, locked = excluded.locked, available = excluded.available, days_left = excluded.days_left,
    sales_7 = excluded.sales_7, sales_30 = excluded.sales_30, sales_90 = excluded.sales_90, incoming = excluded.incoming,
    safety_min = excluded.safety_min, alert_level = excluded.alert_level, category = excluded.category, barcode = excluded.barcode, in_latest = true, updated_at = t;
  get diagnostics n = row_count;
  update public.product_stock set in_latest = false where updated_at < t and in_latest;
  insert into public.stock_imports (file_name, rows) values (p_file, n);
  return jsonb_build_object('rows', n, 'new', ins, 'not_in_file', (select count(*) from public.product_stock where not in_latest));
end; $$;

-- สต็อกของสินค้าตามรหัส/ชื่อ (ใช้ทั้งหน้าลีดของพนักงานและของหัวหน้า)
create or replace function public.stock_lookup(p_codes text[], p_names text[] default '{}')
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_active_user() and public.my_employee() is null then raise exception 'ไม่มีสิทธิ์'; end if;
  return jsonb_build_object(
    'codes', coalesce((select jsonb_object_agg(s.sku, public._stock_json(s)) from public.product_stock s where s.sku = any(coalesce(p_codes, '{}'))), '{}'::jsonb),
    'names', coalesce((select jsonb_object_agg(nm, j) from (
      select distinct on (lower(trim(s.name))) lower(trim(s.name)) nm, public._stock_json(s) j from public.product_stock s
      where lower(trim(s.name)) = any(select lower(trim(x)) from unnest(coalesce(p_names, '{}')) x)
      order by lower(trim(s.name)), s.in_latest desc, s.available desc nulls last) z), '{}'::jsonb),
    'updated_at', (select max(at) from public.stock_imports));
end; $$;

-- หน้าสถานะสต็อก: สินค้าที่อยู่ในลีด (เปิดอยู่) พร้อมจำนวนลีด + สต็อกทั้งหมด
create or replace function public.stock_overview()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if not public.is_active_user() and me is null then raise exception 'ไม่มีสิทธิ์'; end if;
  return jsonb_build_object(
    'updated_at', (select max(at) from public.stock_imports),
    'file', (select file_name from public.stock_imports order by id desc limit 1),
    'in_leads', coalesce((select jsonb_agg(jsonb_build_object('code', g.code, 'product', g.product, 'open_leads', g.open_leads, 'mine', g.mine, 'sold_30', g.sold_30,
        'stock', (select public._stock_json(s) from public.product_stock s where s.sku = g.code)) order by g.open_leads desc) from (
      select l.data ->> 'code' code, max(l.data ->> 'p') product,
        count(*) filter (where r.status = 'assigned' or r.id is null)::int open_leads,
        count(*) filter (where r.status = 'assigned' and r.employee_id = me)::int mine,
        count(*) filter (where r.outcome in (select label from public.lead_field_options where field_key = 'last' and coalesce((flags ->> 'needs_order')::boolean, false))
                           and r.closed_at > now() - interval '30 days')::int sold_30
      from public.leads l left join public.lead_rounds r on r.lead_id = l.id
      where coalesce(l.data ->> 'code', '') <> '' and (me is null or r.employee_id = me or public.is_active_user())
      group by 1) g where g.open_leads > 0 or g.sold_30 > 0), '[]'::jsonb),
    'all', coalesce((select jsonb_agg(public._stock_json(s) order by s.in_latest desc, s.available desc nulls last) from public.product_stock s), '[]'::jsonb));
end; $$;

revoke all on function public._stock_json(public.product_stock), public._stock_status(public.product_stock) from public, anon;
grant execute on function public.stock_import(jsonb, text), public.stock_lookup(text[], text[]), public.stock_overview() to authenticated;

-- ===== รายงานประจำวัน (Daily Report) แบบชีตเดิม: ข้อมูลจากลีด + เป้า + ตารางวันหยุด + Telesale performance =====
-- ลีดที่ถือ = รอบลีดที่อยู่ในมือ ณ วันนั้น · โทรแล้ว = มีการบันทึกผลวันนั้น · ติดต่อได้ = ผลที่ไม่ใช่ "ติดต่อไม่ได้" (ไม่รับสาย/ไม่มีสัญญาณ)
-- ออเดอร์/ยอด = ลีดที่บันทึกผลเป็นขายได้ในวันนั้น (ยอดจากลีด ไม่ใช่ยอด BC)
create or replace function public.daily_report(p_date date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_active_user() then raise exception 'ไม่มีสิทธิ์ดูรายงาน'; end if;
  return coalesce((select jsonb_agg(x order by x ->> 'team', x ->> 'emp_code') from (
    select jsonb_build_object('employee_id', e.id, 'emp_code', e.emp_code, 'nickname', e.nickname, 'team', e.team,
      'shift', ro.shift_code, 'leave', ro.leave_code, 'target', t.target,
      'held', lv.held, 'called', lv.called, 'contact', lv.contact, 'orders', lv.orders, 'amt', lv.amt,
      'answered', d.answered, 'talk_hours', d.talk_hours, 'tls_sales', d.sales, 'tls_orders', d.orders) x
    from public.employees e
    join public.employee_statuses st on st.name = e.status and st.is_active
    left join public.roster ro on ro.employee_id = e.id and ro.work_date = p_date
    left join public.daily_targets t on t.employee_id = e.id and t.work_date = p_date
    left join public.tls_daily d on d.employee_id = e.id and d.work_date = p_date
    left join lateral (
      with r as (
        select rr.id, rr.outcome, rr.data,
          (select ev.detail -> 'values' ->> 'last' from public.lead_events ev where ev.round_id = rr.id and ev.kind = 'update' and ev.detail -> 'values' ? 'last'
             and (ev.at at time zone 'Asia/Bangkok')::date = p_date order by ev.at desc limit 1) last_today
        from public.lead_rounds rr
        where rr.employee_id = e.id and rr.assigned_at is not null and (rr.assigned_at at time zone 'Asia/Bangkok')::date <= p_date
          and (rr.closed_at is null or (rr.closed_at at time zone 'Asia/Bangkok')::date >= p_date)
      ), o as (select label, flags from public.lead_field_options where field_key = 'last')
      select count(*)::int held, count(last_today)::int called,
        count(*) filter (where last_today is not null and not exists (select 1 from o where o.label = r.last_today and coalesce((o.flags ->> 'no_contact')::boolean, false)))::int contact,
        count(*) filter (where exists (select 1 from o where o.label = r.last_today and coalesce((o.flags ->> 'needs_order')::boolean, false)))::int orders,
        coalesce(sum(case when (r.data ->> 'amt') ~ '^-?[0-9]+(\.[0-9]+)?$' then (r.data ->> 'amt')::numeric end)
          filter (where exists (select 1 from o where o.label = r.last_today and coalesce((o.flags ->> 'needs_order')::boolean, false))), 0) amt
      from r) lv on true
    where e.team is not null) z), '[]'::jsonb);
end; $$;
grant execute on function public.daily_report(date) to authenticated;

-- ----- migration 20270101_tv_feed -----
-- ===== 2027-01-01 จอทีวี (รายงานประจำวัน): ขายล่าสุดของวันนั้น =====
create or replace function public.daily_sales_feed(p_date date, p_limit int default 12)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_active_user() then raise exception 'ไม่มีสิทธิ์ดูรายงาน'; end if;
  return coalesce((select jsonb_agg(x) from (
    select jsonb_build_object('at', ev.at, 'nickname', e.nickname, 'emp_code', e.emp_code, 'team', e.team, 'product', l.data ->> 'p',
      'outcome', ev.detail -> 'values' ->> 'last',
      'amt', case when (coalesce(ev.detail -> 'values' ->> 'amt', r.data ->> 'amt')) ~ '^-?[0-9]+(\.[0-9]+)?$' then coalesce(ev.detail -> 'values' ->> 'amt', r.data ->> 'amt')::numeric end) x
    from public.lead_events ev
    join public.lead_rounds r on r.id = ev.round_id
    join public.leads l on l.id = r.lead_id
    join public.employees e on e.id = r.employee_id
    where ev.kind = 'update' and (ev.at at time zone 'Asia/Bangkok')::date = p_date
      and ev.detail -> 'values' ->> 'last' in (select label from public.lead_field_options where field_key = 'last' and coalesce((flags ->> 'needs_order')::boolean, false))
    order by ev.at desc limit greatest(1, least(coalesce(p_limit, 12), 50))) z), '[]'::jsonb);
end; $$;
grant execute on function public.daily_sales_feed(date, int) to authenticated;

-- ----- migration 20270102_sales_promo_qa -----
-- ===== 2027-01-02 ลงออเดอร์ในลีด (หลายออเดอร์ หลายสินค้า) + โปรโมชั่น/เซ็ต + ประวัติลีดละเอียด + QA ย้อนหลัง =====

-- ---------- โปรโมชั่น (เซ็ต = จับคู่สินค้าขายด้วยกัน เป็นโปรโมชั่นแบบหนึ่ง) ----------
create table if not exists public.promotions (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null default 'set' check (kind in ('set', 'promo')),
  description text,
  price numeric,                         -- ราคาเซ็ต/โปร (ใช้อ้างอิง ไม่บังคับ)
  items jsonb not null default '[]',     -- [{sku, name, qty}]
  starts date, ends date,
  active boolean not null default true,
  created_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
alter table public.promotions enable row level security;
drop policy if exists promotions_read on public.promotions;
create policy promotions_read on public.promotions for select to authenticated using (public.is_active_user());
grant select on public.promotions to authenticated;

create or replace function public._can_manage_sales_setup() returns boolean language sql stable security definer set search_path = public as $$
  select public.has_perm('manageLeads') or public.has_perm('manageSales') or public.has_perm('manageUsers')
$$;

create or replace function public.promo_list(p_all boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t date := public._bkk_today();
begin
  if not public.is_active_user() and public.my_employee() is null then raise exception 'ไม่มีสิทธิ์'; end if;
  return coalesce((select jsonb_agg(to_jsonb(p) || jsonb_build_object('live', p.active and (p.starts is null or p.starts <= t) and (p.ends is null or p.ends >= t))
    order by p.active desc, p.kind, p.name) from public.promotions p
    where (p_all and public._can_manage_sales_setup()) or (p.active and (p.starts is null or p.starts <= t) and (p.ends is null or p.ends >= t))), '[]'::jsonb);
end; $$;

create or replace function public.promo_save(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid := nullif(p ->> 'id', '')::uuid;
begin
  if not public._can_manage_sales_setup() then raise exception 'ไม่มีสิทธิ์จัดการโปรโมชั่น'; end if;
  if length(trim(coalesce(p ->> 'name', ''))) = 0 then raise exception 'ใส่ชื่อโปรโมชั่น'; end if;
  if p ->> 'kind' = 'set' and jsonb_array_length(coalesce(p -> 'items', '[]')) < 2 then raise exception 'เซ็ตต้องมีสินค้าอย่างน้อย 2 รายการ'; end if;
  if v_id is null then
    insert into public.promotions (name, kind, description, price, items, starts, ends, active)
    values (trim(p ->> 'name'), coalesce(p ->> 'kind', 'set'), nullif(trim(coalesce(p ->> 'description', '')), ''), nullif(p ->> 'price', '')::numeric,
            coalesce(p -> 'items', '[]'), nullif(p ->> 'starts', '')::date, nullif(p ->> 'ends', '')::date, coalesce((p ->> 'active')::boolean, true))
    returning id into v_id;
  else
    update public.promotions set name = trim(p ->> 'name'), kind = coalesce(p ->> 'kind', kind), description = nullif(trim(coalesce(p ->> 'description', '')), ''),
      price = nullif(p ->> 'price', '')::numeric, items = coalesce(p -> 'items', items), starts = nullif(p ->> 'starts', '')::date, ends = nullif(p ->> 'ends', '')::date,
      active = coalesce((p ->> 'active')::boolean, active), updated_at = now() where id = v_id;
  end if;
  return v_id;
end; $$;

-- ค้นหาสินค้าจากไฟล์สต็อก (ช่องพิมพ์แล้วขึ้นรายการให้เลือก)
create or replace function public.product_search(p_q text, p_limit int default 12)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare q text := lower(trim(coalesce(p_q, '')));
begin
  if not public.is_active_user() and public.my_employee() is null then raise exception 'ไม่มีสิทธิ์'; end if;
  if length(q) < 1 then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(public._stock_json(s)) from (
    select * from public.product_stock s where s.in_latest and (lower(s.sku) like q || '%' or lower(s.name) like '%' || q || '%')
    order by (lower(s.sku) = q) desc, (lower(s.sku) like q || '%') desc, (s.available > 0) desc, s.sales_30 desc nulls last limit least(coalesce(p_limit, 12), 30)) s), '[]'::jsonb);
end; $$;

-- ---------- ออเดอร์ที่ขายได้ในลีด ----------
create table if not exists public.lead_sales (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references public.lead_rounds(id) on delete cascade,
  lead_id uuid not null references public.leads(id) on delete cascade,
  employee_id uuid references public.employees(id) on delete set null,
  jst_order text not null,            -- เลขออเดอร์จากระบบ JST (บังคับ)
  pay_type text not null,             -- ผลการโทรแบบขายได้ เช่น ขายได้-COD / ขายได้-นัดจัดส่ง
  promo_id uuid references public.promotions(id) on delete set null,
  items jsonb not null,               -- [{sku, name, qty, price}] ราคา = ราคาต่อชิ้นที่ขายจริง (พนักงานใส่เอง)
  total numeric not null,
  note_text text not null,            -- ข้อความหมายเหตุจากผู้ขาย (คัดลอกไปฝ่ายบัญชี)
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists idx_lead_sales_round on public.lead_sales(round_id) where deleted_at is null;
create index if not exists idx_lead_sales_day on public.lead_sales((created_at at time zone 'Asia/Bangkok')) where deleted_at is null;
alter table public.lead_sales enable row level security;   -- ผ่านฟังก์ชันเท่านั้น

-- ข้อความ: ขายได้-COD/CTLS_0008 ปิงปอง/[Set ชื่อ/]SKU/ชื่อ/จำนวน[/SKU/ชื่อ/จำนวน...]/จาก<เลขออเดอร์เดิม>/฿<ยอดรวม>
create or replace function public._sale_note(p_pay text, p_emp uuid, p_promo uuid, p_items jsonb, p_from text, p_total numeric)
returns text language sql stable set search_path = public as $$
  select concat_ws('/', p_pay,
    (select e.emp_code || ' ' || coalesce(e.nickname, '') from public.employees e where e.id = p_emp),
    (select 'Set ' || p.name from public.promotions p where p.id = p_promo and p.kind = 'set'),
    (select string_agg(concat_ws('/', i ->> 'sku', i ->> 'name', i ->> 'qty'), '/' order by o) from jsonb_array_elements(p_items) with ordinality x(i, o)),
    'จาก' || p_from,
    '฿' || trim(to_char(p_total, 'FM999G999G990D00')) )
$$;

create or replace function public._sale_round_check(p_round uuid)
returns public.lead_rounds language plpgsql stable security definer set search_path = public as $$
declare r public.lead_rounds;
begin
  select * into r from public.lead_rounds where id = p_round;
  if r.id is null then raise exception 'ไม่พบลีด'; end if;
  if not (r.employee_id = public.my_employee() or public.has_perm('manageLeads')) then raise exception 'ลีดนี้ไม่ได้อยู่ในมือคุณ'; end if;
  if public._view_as_target() is not null then raise exception 'โหมดดูอย่างเดียว'; end if;
  return r;
end; $$;

create or replace function public.lead_sale_save(p_round uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.lead_rounds := public._sale_round_check(p_round); v_id uuid := nullif(p ->> 'id', '')::uuid; v_items jsonb; tot numeric; note text;
  ord text := trim(coalesce(p ->> 'jst_order', '')); pay text := p ->> 'pay_type'; promo uuid := nullif(p ->> 'promo_id', '')::uuid; prev public.lead_sales; orig text;
begin
  if ord = '' then raise exception 'ใส่เลขออเดอร์จากระบบ JST'; end if;
  if not exists (select 1 from public.lead_field_options where field_key = 'last' and label = pay and coalesce((flags ->> 'needs_order')::boolean, false)) then raise exception 'เลือกประเภทการขาย (ขายได้-…)'; end if;
  if exists (select 1 from public.lead_sales where jst_order = ord and deleted_at is null and id is distinct from v_id) then raise exception 'เลขออเดอร์ JST % ถูกบันทึกไปแล้ว', ord; end if;
  select jsonb_agg(jsonb_build_object('sku', trim(i ->> 'sku'), 'name', trim(coalesce(i ->> 'name', '')), 'qty', (i ->> 'qty')::numeric, 'price', (i ->> 'price')::numeric) order by o)
    into v_items from jsonb_array_elements(coalesce(p -> 'items', '[]')) with ordinality x(i, o) where coalesce(trim(i ->> 'sku'), '') <> '';
  if v_items is null then raise exception 'เพิ่มสินค้าอย่างน้อย 1 รายการ'; end if;
  if exists (select 1 from jsonb_array_elements(v_items) i where coalesce((i ->> 'qty')::numeric, 0) <= 0) then raise exception 'จำนวนต้องมากกว่า 0'; end if;
  if exists (select 1 from jsonb_array_elements(v_items) i where (i ->> 'price') is null or (i ->> 'price')::numeric < 0) then raise exception 'ใส่ราคาที่ขายของทุกรายการ'; end if;
  tot := coalesce(nullif(p ->> 'total', '')::numeric, (select sum((i ->> 'qty')::numeric * (i ->> 'price')::numeric) from jsonb_array_elements(v_items) i));
  select l.order_no into orig from public.leads l where l.id = r.lead_id;
  note := public._sale_note(pay, coalesce(r.employee_id, public.my_employee()), promo, v_items, orig, tot);
  if v_id is null then
    insert into public.lead_sales (round_id, lead_id, employee_id, jst_order, pay_type, promo_id, items, total, note_text)
    values (r.id, r.lead_id, r.employee_id, ord, pay, promo, v_items, tot, note) returning id into v_id;
    insert into public.lead_events (lead_id, round_id, kind, detail) values (r.lead_id, r.id, 'sale_add', jsonb_build_object('sale', v_id, 'jst_order', ord, 'total', tot, 'note', note));
  else
    select * into prev from public.lead_sales where id = v_id and round_id = r.id and deleted_at is null;
    if prev.id is null then raise exception 'ไม่พบออเดอร์นี้'; end if;
    update public.lead_sales set jst_order = ord, pay_type = pay, promo_id = promo, items = v_items, total = tot, note_text = note, updated_at = now() where id = v_id;
    insert into public.lead_events (lead_id, round_id, kind, detail) values (r.lead_id, r.id, 'sale_edit',
      jsonb_build_object('sale', v_id, 'jst_order', ord, 'total', tot, 'note', note, 'before', jsonb_build_object('jst_order', prev.jst_order, 'total', prev.total, 'note', prev.note_text)));
  end if;
  perform public._sale_sync_round(r.id);
  return jsonb_build_object('id', v_id, 'note', note, 'total', tot);
end; $$;

create or replace function public.lead_sale_delete(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare s public.lead_sales; r public.lead_rounds;
begin
  select * into s from public.lead_sales where id = p_id and deleted_at is null;
  if s.id is null then raise exception 'ไม่พบออเดอร์นี้'; end if;
  r := public._sale_round_check(s.round_id);
  update public.lead_sales set deleted_at = now() where id = p_id;
  insert into public.lead_events (lead_id, round_id, kind, detail) values (s.lead_id, s.round_id, 'sale_delete', jsonb_build_object('sale', s.id, 'jst_order', s.jst_order, 'total', s.total, 'note', s.note_text));
  perform public._sale_sync_round(s.round_id);
end; $$;

-- เลขออเดอร์ใหม่ / ยอดขาย ในคอลัมน์ลีด = รวมจากออเดอร์ที่บันทึก (ให้รายงานเดิมและการตรวจ "ต้องใส่เลขออเดอร์" ยังใช้ได้)
create or replace function public._sale_sync_round(p_round uuid)
returns void language plpgsql security definer set search_path = public as $$
declare n int; ords text; tot numeric; notes text;
begin
  select count(*), string_agg(jst_order, ', ' order by created_at), sum(total), string_agg(note_text, E'\n' order by created_at) into n, ords, tot, notes
  from public.lead_sales where round_id = p_round and deleted_at is null;
  if n > 0 then
    -- ข้อความปิดการขาย/หมายเหตุ (หมายเหตุจากผู้ขาย) = ข้อความของทุกออเดอร์ บรรทัดละออเดอร์
    update public.lead_rounds set data = data || jsonb_build_object('newo', ords, 'amt', tot, 'note', notes), updated_at = now() where id = p_round;
  else
    update public.lead_rounds set data = data - 'newo' - 'amt' - 'note', updated_at = now() where id = p_round and data ? 'newo';
  end if;
end; $$;

create or replace function public.lead_sales_of(p_round uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r public.lead_rounds;
begin
  select * into r from public.lead_rounds where id = p_round;
  if r.id is null or not (r.employee_id = public.my_employee() or public.is_active_user()) then raise exception 'ไม่มีสิทธิ์ดูลีดนี้'; end if;
  return coalesce((select jsonb_agg(to_jsonb(s) - 'deleted_at' || jsonb_build_object('promo_name', (select name from public.promotions where id = s.promo_id),
      'by', (select coalesce(nullif(display_name, ''), email) from public.profiles where id = s.created_by)) order by s.created_at)
    from public.lead_sales s where s.round_id = p_round and s.deleted_at is null), '[]'::jsonb);
end; $$;

-- ประวัติลีด: ทุกการกระทำ พร้อมรายละเอียด (ผลการโทร คอลัมน์ที่แก้ ออเดอร์ที่เพิ่ม/แก้/ลบ)
drop function if exists public.my_lead_history(uuid);
create or replace function public.my_lead_history(p_round uuid)
returns table (at timestamptz, kind text, round_no int, team text, outcome text, who text, detail text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare l uuid;
begin
  select r.lead_id into l from public.lead_rounds r where r.id = p_round and (r.employee_id = public.my_employee() or public.is_active_user());
  if l is null then raise exception 'ลีดนี้ไม่ได้อยู่ในมือคุณ'; end if;
  return query
  select ev.at, ev.kind, r.round_no, r.team, ev.detail -> 'values' ->> 'last',
    coalesce(nullif(p.display_name, ''), case when ev.kind in ('release') then 'ระบบ' else '' end),
    case ev.kind
      when 'sale_add' then 'เพิ่มออเดอร์ JST ' || (ev.detail ->> 'jst_order') || ' ฿' || (ev.detail ->> 'total')
      when 'sale_edit' then 'แก้ออเดอร์ JST ' || (ev.detail ->> 'jst_order') || ' ฿' || (ev.detail ->> 'total')
      when 'sale_delete' then 'ลบออเดอร์ JST ' || (ev.detail ->> 'jst_order')
      when 'update' then (select 'แก้ ' || string_agg(coalesce(f.label, k), ', ') from jsonb_object_keys(coalesce(ev.detail -> 'values', '{}')) k left join public.lead_fields f on f.key = k)
      else null end
  from public.lead_events ev left join public.lead_rounds r on r.id = ev.round_id left join public.profiles p on p.id = ev.actor
  where ev.lead_id = l order by ev.at desc limit 80;
end; $$;

-- ---------- รายงานประจำวัน / จอทีวี: นับออเดอร์จริงจากที่บันทึก (2 ออเดอร์ = 2) ลีดเก่าที่ไม่มีออเดอร์ย่อยนับแบบเดิม ----------
create or replace function public.daily_report(p_date date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_active_user() then raise exception 'ไม่มีสิทธิ์ดูรายงาน'; end if;
  return coalesce((select jsonb_agg(x order by x ->> 'team', x ->> 'emp_code') from (
    select jsonb_build_object('employee_id', e.id, 'emp_code', e.emp_code, 'nickname', e.nickname, 'team', e.team,
      'shift', ro.shift_code, 'leave', ro.leave_code, 'target', t.target,
      'held', lv.held, 'called', lv.called, 'contact', lv.contact, 'orders', lv.orders + sv.n, 'amt', lv.amt + sv.amt,
      'answered', d.answered, 'talk_hours', d.talk_hours, 'tls_sales', d.sales, 'tls_orders', d.orders) x
    from public.employees e
    join public.employee_statuses st on st.name = e.status and st.is_active
    left join public.roster ro on ro.employee_id = e.id and ro.work_date = p_date
    left join public.daily_targets t on t.employee_id = e.id and t.work_date = p_date
    left join public.tls_daily d on d.employee_id = e.id and d.work_date = p_date
    left join lateral (select count(*)::int n, coalesce(sum(s.total), 0) amt from public.lead_sales s
      where s.employee_id = e.id and s.deleted_at is null and (s.created_at at time zone 'Asia/Bangkok')::date = p_date) sv on true
    left join lateral (
      with r as (
        select rr.id, rr.outcome, rr.data,
          (select ev.detail -> 'values' ->> 'last' from public.lead_events ev where ev.round_id = rr.id and ev.kind = 'update' and ev.detail -> 'values' ? 'last'
             and (ev.at at time zone 'Asia/Bangkok')::date = p_date order by ev.at desc limit 1) last_today,
          exists (select 1 from public.lead_sales s where s.round_id = rr.id and s.deleted_at is null) has_sales
        from public.lead_rounds rr
        where rr.employee_id = e.id and rr.assigned_at is not null and (rr.assigned_at at time zone 'Asia/Bangkok')::date <= p_date
          and (rr.closed_at is null or (rr.closed_at at time zone 'Asia/Bangkok')::date >= p_date)
      ), o as (select label, flags from public.lead_field_options where field_key = 'last')
      select count(*)::int held, count(last_today)::int called,
        count(*) filter (where last_today is not null and not exists (select 1 from o where o.label = r.last_today and coalesce((o.flags ->> 'no_contact')::boolean, false)))::int contact,
        count(*) filter (where not has_sales and exists (select 1 from o where o.label = r.last_today and coalesce((o.flags ->> 'needs_order')::boolean, false)))::int orders,
        coalesce(sum(case when (r.data ->> 'amt') ~ '^-?[0-9]+(\.[0-9]+)?$' then (r.data ->> 'amt')::numeric end)
          filter (where not has_sales and exists (select 1 from o where o.label = r.last_today and coalesce((o.flags ->> 'needs_order')::boolean, false))), 0) amt
      from r) lv on true
    where e.team is not null) z), '[]'::jsonb);
end; $$;

create or replace function public.daily_sales_feed(p_date date, p_limit int default 12)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_active_user() then raise exception 'ไม่มีสิทธิ์ดูรายงาน'; end if;
  return coalesce((select jsonb_agg(x order by (x ->> 'at') desc) from (
    select jsonb_build_object('at', s.created_at, 'nickname', e.nickname, 'emp_code', e.emp_code, 'team', e.team,
      'product', (select string_agg(i ->> 'name', ' + ') from jsonb_array_elements(s.items) i), 'outcome', s.pay_type, 'amt', s.total) x
    from public.lead_sales s join public.employees e on e.id = s.employee_id
    where s.deleted_at is null and (s.created_at at time zone 'Asia/Bangkok')::date = p_date
    order by s.created_at desc limit greatest(1, least(coalesce(p_limit, 12), 50))) z), '[]'::jsonb);
end; $$;

-- ---------- QA: ดึงย้อนหลังหลายเดือน + ทุกวันดึงเดือนนี้และเดือนก่อน ----------
create or replace function public.qam_sync_months(p_months int default 6)
returns int language plpgsql security definer set search_path = public as $$
declare today date := (now() at time zone 'Asia/Bangkok')::date; i int;
begin
  if auth.uid() is not null and not (public.has_perm('manageUsers') or public.has_perm('manageSales')) then raise exception 'ไม่มีสิทธิ์ดึงคะแนน QA'; end if;
  for i in 0 .. greatest(0, least(coalesce(p_months, 6), 12) - 1) loop
    perform public.qam_request((date_trunc('month', today) - make_interval(months => i))::date);
  end loop;
  return least(coalesce(p_months, 6), 12);
end; $$;
create or replace function public.qam_sync_now()
returns int language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not (public.has_perm('manageUsers') or public.has_perm('manageSales')) then raise exception 'ไม่มีสิทธิ์ดึงคะแนน QA'; end if;
  return public.qam_sync_months(2);
end; $$;

-- คุณภาพการขาย: ส่งแนวโน้มของทีมไปด้วย (เดิมถูกตัดทิ้ง)
create or replace function public.my_qa_detail(p_month date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); m date := date_trunc('month', coalesce(p_month, public._bkk_today()))::date; tm text;
        st jsonb := public._setting('qa_staff'); v jsonb; crit jsonb; v_team jsonb; q record;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  select e.team into tm from public.employees e where e.id = me;
  select * into q from public.qam_people where employee_id = me and month = m limit 1;
  if q is null then return null; end if;
  v := q.staff_view;
  if coalesce((st ->> 'show_team_avg')::boolean, true) then
    select coalesce(jsonb_object_agg(code, a), '{}'::jsonb) into v_team from (
      select c ->> 'code' code, round(avg((c ->> 'avg')::numeric), 2) a
      from public.qam_people p join public.employees e on e.id = p.employee_id, jsonb_array_elements(coalesce(p.staff_view -> 'criteria', '[]'::jsonb)) c
      where p.month = m and e.team = tm and c ->> 'avg' is not null group by 1) z;
  end if;
  crit := case when coalesce((st ->> 'show_criteria')::boolean, true) and coalesce((v ->> 'evaluations')::int, 0) >= coalesce((st ->> 'min_cases')::int, 0)
               then coalesce(v -> 'criteria', '[]'::jsonb) else null end;
  return jsonb_build_object('month', m, 'fetched_at', q.fetched_at, 'settings', st, 'advice', public._setting('qa_advice'),
    'view', v - 'criteria' - 'team' - 'growth' || jsonb_build_object('team', jsonb_build_object('trend', v -> 'team' -> 'trend')),
    'criteria', crit, 'team_avg', v_team,
    'criteria_hidden', case when crit is null then coalesce((v ->> 'evaluations')::int, 0) end);
end; $$;

revoke all on function public._sale_note(text, uuid, uuid, jsonb, text, numeric), public._sale_round_check(uuid), public._sale_sync_round(uuid), public._can_manage_sales_setup() from public, anon;
grant execute on function public.promo_list(boolean), public.promo_save(jsonb), public.product_search(text, int), public.lead_sale_save(uuid, jsonb),
  public.lead_sale_delete(uuid), public.lead_sales_of(uuid), public.my_lead_history(uuid), public.qam_sync_months(int) to authenticated;

-- ดึง QA ย้อนหลัง 6 เดือนครั้งแรก (ถ้าเชื่อม QAM แล้ว)
do $$ begin
  if exists (select 1 from public.qam_config where id = 1 and enabled) then perform public.qam_sync_months(6); end if;
exception when others then raise notice 'ข้ามการดึง QA ย้อนหลัง: %', sqlerrm;
end $$;

-- ----- migration 20270103_arena -----
-- ===== 2027-01-03 Telesale Arena: ข้ามทีม (ลีกทีม · อันดับทั้งบริษัท · ความเคลื่อนไหวรวม · ท้าดวล · ภารกิจทั้งบริษัท) =====
-- พนักงานไม่เห็นยอดขายเป็นบาทของคนอื่น (เห็นออเดอร์ / % เป้า / Conversion) · ทีมชนะประจำสัปดาห์ได้ EXP ทุกคน (ตั้งค่าได้)
-- แชท: ห้องรวมเปิดเป็นค่าเริ่มต้น · คุยส่วนตัวได้เฉพาะในทีม (+ หัวหน้า) เว้นแต่ผู้ดูแลเปิด dm_cross

create or replace function public._game_defaults(p_key text)
returns jsonb language sql immutable as $$
  select case p_key
    when 'game_rules' then '{
      "daily": {"perf_per_pct": 1, "perf_cap": 150, "conv_above_team": 20, "leads_done": 10, "callbacks_done": 10, "streak_days": 5, "streak_bonus": 50},
      "monthly": {"month_target": 500, "qa_excellent": 400, "qa_good": 200, "excellent_case": 50, "improved_topic": 100, "improved_max": 3,
                  "return_min_orders": 30, "return_lt5": 400, "return_lt10": 200, "return_high_pct": 15, "return_high": -100,
                  "sales_low_pct": 60, "sales_low": -100, "qa_low_pct": 60, "qa_low": -100},
      "instant": {"qa_risk": -100, "qa_critical": -300, "callback_late": -10},
      "ranks": [{"name": "Bronze", "levels": 5, "exp": 400}, {"name": "Silver", "levels": 5, "exp": 800}, {"name": "Gold", "levels": 5, "exp": 1200},
                {"name": "Platinum", "levels": 5, "exp": 1600}, {"name": "Diamond", "levels": 5, "exp": 2000}, {"name": "Master", "levels": 5, "exp": 2400},
                {"name": "Grandmaster", "levels": 0, "exp": 2800}],
      "kudos_per_day": 5}'::jsonb
    when 'qa_staff' then '{"show_criteria": true, "mode": "number", "min_cases": 5, "show_team_avg": true, "show_prev": true}'::jsonb
    when 'qa_advice' then '{}'::jsonb
    when 'chat' then '{
      "rooms": {"team": true, "consult": true, "dm": true, "all": true}, "dm_cross": false,
      "admin_read": {"team": false, "consult": false, "dm": false, "all": false},
      "keep_days": {"team": 180, "consult": 365, "dm": 180, "all": 180},
      "report": true, "warn_phone": true, "files": false, "hours": null}'::jsonb
    when 'missions' then public._mission_defaults()
    when 'arena' then '{"enabled": true, "cross_board": true, "cross_feed": true,
      "league": {"enabled": true, "win_points": 3, "second_points": 1, "weekly_bonus_exp": 50},
      "duels": {"enabled": true, "exp": 30, "max_days": 7, "max_open": 3,
                "metrics": ["orders", "pct_target", "conversion", "answered", "called", "lead_sold", "days_hit"]}}'::jsonb
    else '{}'::jsonb end
$$;

create or replace function public.game_get_setting(p_key text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if p_key not in ('game_rules', 'qa_staff', 'qa_advice', 'chat', 'missions', 'arena') then raise exception 'ไม่รู้จักการตั้งค่า %', p_key; end if;
  if not public.is_active_user() and public.my_employee() is null then raise exception 'ไม่มีสิทธิ์'; end if;
  return public._setting(p_key);
end; $$;
create or replace function public.game_set_setting(p_key text, p_value jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm('manageUsers') then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  if p_key not in ('game_rules', 'qa_staff', 'qa_advice', 'chat', 'missions', 'arena') then raise exception 'ไม่รู้จักการตั้งค่า %', p_key; end if;
  if jsonb_typeof(p_value) <> 'object' then raise exception 'ค่าต้องเป็น object'; end if;
  insert into public.app_settings (key, value, updated_at) values (p_key, p_value, now())
    on conflict (key) do update set value = excluded.value, updated_at = now();
  insert into public.game_setting_log (key, value) values (p_key, p_value);
end; $$;

-- ผู้ที่ดู Arena ได้: พนักงาน (ทุกทีม) หรือหัวหน้า/ผู้ดูแล
create or replace function public._arena_viewer() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((public._setting('arena') ->> 'enabled')::boolean, true) and (public.my_employee() is not null or public.is_active_user())
$$;

-- รายงานรายคนของวัน (ใช้ร่วม: รายงานประจำวันของหัวหน้า + ศึกทีมสดของ Arena)
create or replace function public._daily_rows(p_date date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  return coalesce((select jsonb_agg(x order by x ->> 'team', x ->> 'emp_code') from (
    select jsonb_build_object('employee_id', e.id, 'emp_code', e.emp_code, 'nickname', e.nickname, 'team', e.team,
      'shift', ro.shift_code, 'leave', ro.leave_code, 'target', t.target,
      'held', lv.held, 'called', lv.called, 'contact', lv.contact, 'orders', lv.orders + sv.n, 'amt', lv.amt + sv.amt,
      'answered', d.answered, 'talk_hours', d.talk_hours, 'tls_sales', d.sales, 'tls_orders', d.orders) x
    from public.employees e
    join public.employee_statuses st on st.name = e.status and st.is_active
    left join public.roster ro on ro.employee_id = e.id and ro.work_date = p_date
    left join public.daily_targets t on t.employee_id = e.id and t.work_date = p_date
    left join public.tls_daily d on d.employee_id = e.id and d.work_date = p_date
    left join lateral (select count(*)::int n, coalesce(sum(s.total), 0) amt from public.lead_sales s
      where s.employee_id = e.id and s.deleted_at is null and (s.created_at at time zone 'Asia/Bangkok')::date = p_date) sv on true
    left join lateral (
      with r as (
        select rr.id, rr.outcome, rr.data,
          (select ev.detail -> 'values' ->> 'last' from public.lead_events ev where ev.round_id = rr.id and ev.kind = 'update' and ev.detail -> 'values' ? 'last'
             and (ev.at at time zone 'Asia/Bangkok')::date = p_date order by ev.at desc limit 1) last_today,
          exists (select 1 from public.lead_sales s where s.round_id = rr.id and s.deleted_at is null) has_sales
        from public.lead_rounds rr
        where rr.employee_id = e.id and rr.assigned_at is not null and (rr.assigned_at at time zone 'Asia/Bangkok')::date <= p_date
          and (rr.closed_at is null or (rr.closed_at at time zone 'Asia/Bangkok')::date >= p_date)
      ), o as (select label, flags from public.lead_field_options where field_key = 'last')
      select count(*)::int held, count(last_today)::int called,
        count(*) filter (where last_today is not null and not exists (select 1 from o where o.label = r.last_today and coalesce((o.flags ->> 'no_contact')::boolean, false)))::int contact,
        count(*) filter (where not has_sales and exists (select 1 from o where o.label = r.last_today and coalesce((o.flags ->> 'needs_order')::boolean, false)))::int orders,
        coalesce(sum(case when (r.data ->> 'amt') ~ '^-?[0-9]+(\.[0-9]+)?$' then (r.data ->> 'amt')::numeric end)
          filter (where not has_sales and exists (select 1 from o where o.label = r.last_today and coalesce((o.flags ->> 'needs_order')::boolean, false))), 0) amt
      from r) lv on true
    where e.team is not null) z), '[]'::jsonb);
end; $$;
create or replace function public.daily_report(p_date date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_active_user() then raise exception 'ไม่มีสิทธิ์ดูรายงาน'; end if;
  return public._daily_rows(p_date);
end; $$;

-- ศึกวันนี้ (สด จากลีด): % เป้าและออเดอร์รายทีม ไม่ส่งยอดบาท
create or replace function public.arena_today()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t date := public._bkk_today(); me uuid := public.my_employee();
begin
  if not public._arena_viewer() then raise exception 'ไม่มีสิทธิ์'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('team', team, 'orders', orders, 'people', people,
      'pct', case when target > 0 then round(amt / target * 100, 1) end, 'mine', team = (select e.team from public.employees e where e.id = me))
      order by case when target > 0 then amt / target end desc nulls last, orders desc) from (
    select x ->> 'team' team, sum((x ->> 'orders')::int) orders, count(*) filter (where x ->> 'leave' is null) people,
           sum((x ->> 'amt')::numeric) amt, sum(coalesce((x ->> 'target')::numeric, 0)) target
    from jsonb_array_elements(public._daily_rows(t)) x group by 1) z), '[]'::jsonb);
end; $$;

-- ลีกทีม: แต่ละวันที่มีผลงาน (นำเข้าแล้ว) ทีมที่ % เป้าสูงสุดได้แต้มชนะ อันดับ 2 ได้แต้มรอง
create or replace function public._arena_days(p_from date, p_to date)
returns table (day date, team text, pct numeric, orders int, people int, place int)
language sql stable security definer set search_path = public as $$
  with d as (
    select x.work_date as day, e.team, sum(x.sales) filter (where dt.target > 0) s, sum(dt.target) filter (where x.sales is not null) tg,
           sum(x.orders)::int orders, count(distinct e.id)::int people
    from public.tls_daily x join public.employees e on e.id = x.employee_id
    left join public.daily_targets dt on dt.employee_id = x.employee_id and dt.work_date = x.work_date
    where x.work_date between p_from and p_to and e.team is not null and x.sales is not null
    group by 1, 2)
  select day, team, round(s / nullif(tg, 0) * 100, 1), orders, people,
         rank() over (partition by day order by s / nullif(tg, 0) desc nulls last)::int
  from d
$$;

create or replace function public.arena_league(p_period text default 'week', p_date date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d date := coalesce(p_date, public._bkk_today()); f date; t date; cfg jsonb := public._setting('arena') -> 'league'; me uuid := public.my_employee();
  w int := coalesce((cfg ->> 'win_points')::int, 3); s int := coalesce((cfg ->> 'second_points')::int, 1);
begin
  if not public._arena_viewer() then raise exception 'ไม่มีสิทธิ์'; end if;
  if p_period = 'month' then f := date_trunc('month', d)::date; t := (date_trunc('month', d) + interval '1 month - 1 day')::date;
  else f := date_trunc('week', d)::date; t := f + 6; end if;
  return jsonb_build_object('from', f, 'to', t, 'win_points', w, 'second_points', s,
    'my_team', (select e.team from public.employees e where e.id = me),
    'teams', coalesce((select jsonb_agg(jsonb_build_object('team', team, 'points', points, 'wins', wins, 'pct', pct, 'orders', orders) order by points desc, pct desc nulls last) from (
      select team, sum(case place when 1 then w when 2 then s else 0 end)::int points, count(*) filter (where place = 1)::int wins,
             round(avg(pct), 1) pct, sum(orders)::int orders
      from public._arena_days(f, least(t, public._bkk_today())) group by team) z), '[]'::jsonb),
    'days', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'ranking', r) order by day) from (
      select day, jsonb_agg(jsonb_build_object('team', team, 'pct', pct, 'place', place) order by place) r from public._arena_days(f, least(t, public._bkk_today())) group by day) z), '[]'::jsonb),
    'champions', coalesce((select jsonb_agg(jsonb_build_object('week', week_start, 'team', team, 'points', points) order by week_start desc)
      from (select * from public.arena_champions order by week_start desc limit 8) c), '[]'::jsonb));
end; $$;

create table if not exists public.arena_champions (
  week_start date primary key, team text not null, points int not null, settled_at timestamptz not null default now());
alter table public.arena_champions enable row level security;

-- ปิดสัปดาห์ (ทุกคืน: สัปดาห์ที่จบแล้วและยังไม่ได้ปิด ย้อน 4 สัปดาห์) · ทีมแชมป์ได้ EXP ทุกคน + ข่าวในความเคลื่อนไหวรวม
create or replace function public.arena_settle_weeks()
returns int language plpgsql security definer set search_path = public as $$
declare cfg jsonb := public._setting('arena') -> 'league'; wk date; champ record; n int := 0; bonus int := coalesce((cfg ->> 'weekly_bonus_exp')::int, 0);
  w int := coalesce((cfg ->> 'win_points')::int, 3); s int := coalesce((cfg ->> 'second_points')::int, 1);
begin
  perform public._game_guard();
  if not coalesce((cfg ->> 'enabled')::boolean, true) then return 0; end if;
  for wk in select generate_series(date_trunc('week', public._bkk_today())::date - 28, date_trunc('week', public._bkk_today())::date - 7, interval '7 days')::date loop
    continue when exists (select 1 from public.arena_champions where week_start = wk);
    select team, sum(case place when 1 then w when 2 then s else 0 end)::int pts, avg(pct) ap into champ
    from public._arena_days(wk, wk + 6) group by team order by 2 desc, 3 desc nulls last limit 1;
    continue when champ.team is null;
    insert into public.arena_champions (week_start, team, points) values (wk, champ.team, champ.pts);
    if bonus > 0 then
      insert into public.exp_ledger (employee_id, day, kind, ref, points, note)
      select e.id, wk + 6, 'league', wk::text, bonus, 'ทีม ' || champ.team || ' แชมป์ประจำสัปดาห์'
      from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active where e.team = champ.team
      on conflict (employee_id, kind, day, ref) do nothing;
    end if;
    insert into public.team_feed (team, kind, body) values ('*', 'league_champion', jsonb_build_object('team', champ.team, 'week', wk, 'points', champ.pts));
    n := n + 1;
  end loop;
  return n;
end; $$;

-- อันดับทั้งบริษัท (รายวัน / สัปดาห์ / เดือน) ไม่มียอดบาท
drop function if exists public.arena_board(text, date);  -- v1.33.3 เปลี่ยนคอลัมน์ผลลัพธ์ (ติดตั้งซ้ำได้)
create or replace function public.arena_board(p_period text default 'month', p_date date default null)
returns table (nickname text, emp_code text, team text, is_me boolean, orders bigint, pct_target numeric, conversion numeric, qa_score numeric, return_rate numeric, level int, rank text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee(); d date := coalesce(p_date, public._bkk_today()); f date; t date;
begin
  if not public._arena_viewer() or not coalesce((public._setting('arena') ->> 'cross_board')::boolean, true) then raise exception 'ปิดอันดับทั้งบริษัทอยู่'; end if;
  if p_period not in ('day', 'week', 'month') then raise exception 'ช่วงเวลาไม่ถูกต้อง'; end if;
  if p_period = 'day' then f := d; t := d; elsif p_period = 'week' then f := date_trunc('week', d)::date; t := least(d, f + 6);
  else f := date_trunc('month', d)::date; t := least(d, (date_trunc('month', d) + interval '1 month - 1 day')::date); end if;
  return query
  select e.nickname, e.emp_code, e.team, e.id = me,
         sum(x.orders)::bigint,
         case when sum(dt.target) filter (where x.sales is not null) > 0
              then round(sum(x.sales) filter (where dt.target is not null) / sum(dt.target) filter (where x.sales is not null) * 100, 1) end,
         case when sum(x.answered) > 0 then round(sum(x.orders)::numeric / sum(x.answered) * 100, 1) end,
         case when p_period = 'month' then (select round((q.staff_view ->> 'qa_score')::numeric * 100, 1) from public.qam_people q
                                            where q.employee_id = e.id and q.month = f and coalesce((q.staff_view ->> 'evaluations')::int, 0) > 0 limit 1) end,
         case when p_period = 'month' then (select round(b.returned::numeric / nullif(b.orders, 0) * 100, 1) from public.bc_returns b where b.employee_id = e.id and b.month = f) end,
         gs.level, public._rank_of_level(gs.level, public._setting('game_rules')) ->> 'rank'
  from public.employees e
  join public.employee_statuses s on s.name = e.status and s.is_active
  left join public.game_state gs on gs.employee_id = e.id
  left join public.tls_daily x on x.employee_id = e.id and x.work_date between f and t
  left join public.daily_targets dt on dt.employee_id = e.id and dt.work_date = x.work_date and dt.target > 0
  where e.team is not null
  group by e.id, e.nickname, e.emp_code, e.team, gs.level
  having count(x.work_date) > 0 or e.id = me;
end; $$;

-- ความเคลื่อนไหวรวมทุกทีม (+ ข่าวรวมของบริษัท team = '*')
create or replace function public.arena_feed()
returns table (id bigint, kind text, at timestamptz, team text, nickname text, emp_code text, body jsonb, claps int, clapped boolean, mine boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee();
begin
  if not public._arena_viewer() or not coalesce((public._setting('arena') ->> 'cross_feed')::boolean, true) then raise exception 'ปิดความเคลื่อนไหวรวมอยู่'; end if;
  return query select f.id, f.kind, f.at, coalesce(e.team, f.team), e.nickname, e.emp_code,
    f.body || case when f.kind = 'kudos' then jsonb_build_object('to_nickname', x.nickname, 'to_team', x.team) else '{}'::jsonb end,
    (select count(*)::int from public.feed_claps c where c.feed_id = f.id), exists (select 1 from public.feed_claps c where c.feed_id = f.id and c.employee_id = me), f.employee_id = me
  from public.team_feed f left join public.employees e on e.id = f.employee_id left join public.employees x on f.kind = 'kudos' and x.id = (f.body ->> 'to')::uuid
  where f.at > now() - interval '14 days' order by f.at desc limit 80;
end; $$;

-- ปรบมือ / ส่งกำลังใจ ข้ามทีมได้เมื่อเปิด cross_feed
create or replace function public.feed_clap(p_id bigint)
returns boolean language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); v_cross boolean := coalesce((public._setting('arena') ->> 'cross_feed')::boolean, true);
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if not exists (select 1 from public.team_feed f join public.employees e on e.id = me where f.id = p_id and (v_cross or f.team = e.team)) then raise exception 'ไม่พบรายการ'; end if;
  if exists (select 1 from public.feed_claps where feed_id = p_id and employee_id = me) then
    delete from public.feed_claps where feed_id = p_id and employee_id = me; return false;
  end if;
  insert into public.feed_claps (feed_id, employee_id) values (p_id, me); return true;
end; $$;
create or replace function public.kudos_send(p_to uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); tm text; lim int := coalesce((public._setting('game_rules') ->> 'kudos_per_day')::int, 5);
  v_cross boolean := coalesce((public._setting('arena') ->> 'cross_feed')::boolean, true);
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if p_to = me then raise exception 'ส่งกำลังใจให้ตัวเองไม่ได้'; end if;
  select team into tm from public.employees where id = me;
  if not exists (select 1 from public.employees x join public.employee_statuses st on st.name = x.status and st.is_active where x.id = p_to and (v_cross or x.team = tm)) then raise exception 'ส่งได้เฉพาะเพื่อนในทีม'; end if;
  if (select count(*) from public.team_feed where employee_id = me and kind = 'kudos' and (at at time zone 'Asia/Bangkok')::date = public._bkk_today()) >= lim then
    raise exception 'วันนี้ส่งกำลังใจครบ % ครั้งแล้ว', lim;
  end if;
  insert into public.team_feed (team, employee_id, kind, body) values (tm, me, 'kudos', jsonb_build_object('to', p_to, 'note', left(trim(coalesce(p_note, '')), 140)));
end; $$;
-- รายชื่อสำหรับส่งกำลังใจ / ท้าดวล: ทุกทีม (เมื่อเปิดข้ามทีม)
create or replace function public.arena_people()
returns table (employee_id uuid, nickname text, emp_code text, team text, level int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee();
begin
  if not public._arena_viewer() then raise exception 'ไม่มีสิทธิ์'; end if;
  return query select e.id, e.nickname, e.emp_code, e.team, gs.level from public.employees e
  join public.employee_statuses s on s.name = e.status and s.is_active left join public.game_state gs on gs.employee_id = e.id
  where e.team is not null and e.id is distinct from me order by e.team, e.emp_code;
end; $$;

-- แชทส่วนตัว: ในทีม + หัวหน้า เว้นแต่เปิด dm_cross
create or replace function public.chat_people()
returns table (profile_id uuid, name text, sub text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_cross boolean := coalesce((public._setting('chat') ->> 'dm_cross')::boolean, false); myteam text := (select e.team from public.employees e where e.id = public.my_employee());
begin
  if not coalesce((public._setting('chat') #>> '{rooms,dm}')::boolean, false) then return; end if;
  if not exists (select 1 from public.profiles where id = auth.uid() and active) then raise exception 'ไม่มีสิทธิ์'; end if;
  return query select p.id, coalesce(e.nickname, p.display_name), coalesce(e.emp_code || ' · ทีม ' || coalesce(e.team, '-'), 'หัวหน้า / ผู้ดูแล')
  from public.profiles p left join public.employees e on e.id = p.employee_id
  where p.active and p.id <> auth.uid() and (v_cross or myteam is null or p.role <> 'STAFF' or e.team = myteam) order by (p.role = 'STAFF'), 2;
end; $$;
create or replace function public.chat_open_dm(p_profile uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare x uuid := least(auth.uid(), p_profile); y uuid := greatest(auth.uid(), p_profile); rid uuid;
  v_cross boolean := coalesce((public._setting('chat') ->> 'dm_cross')::boolean, false); myteam text := (select e.team from public.employees e where e.id = public.my_employee());
begin
  if not coalesce((public._setting('chat') #>> '{rooms,dm}')::boolean, false) then raise exception 'ปิดแชทส่วนตัวอยู่'; end if;
  if p_profile = auth.uid() or not exists (select 1 from public.profiles where id = p_profile and active) then raise exception 'ไม่พบผู้ใช้'; end if;
  if not exists (select 1 from public.profiles where id = auth.uid() and active) then raise exception 'ไม่มีสิทธิ์'; end if;
  if not v_cross and myteam is not null and exists (select 1 from public.profiles p join public.employees e on e.id = p.employee_id where p.id = p_profile and p.role = 'STAFF' and e.team is distinct from myteam) then
    raise exception 'คุยส่วนตัวได้เฉพาะเพื่อนในทีม · คุยข้ามทีมใช้ห้องรวม'; end if;
  insert into public.chat_rooms (kind, a, b) values ('dm', x, y) on conflict do nothing;
  select id into rid from public.chat_rooms where kind = 'dm' and a = x and b = y;
  return rid;
end; $$;

-- ---------- ท้าดวล ----------
create table if not exists public.duels (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('person', 'team')),
  a_emp uuid references public.employees(id) on delete cascade, b_emp uuid references public.employees(id) on delete cascade,
  a_team text, b_team text,
  metric text not null, d_from date not null, d_to date not null, note text,
  status text not null default 'pending' check (status in ('pending', 'active', 'declined', 'cancelled', 'done')),
  a_value numeric, b_value numeric, winner text,       -- 'a' | 'b' | 'tie'
  exp int not null default 0, created_by uuid default auth.uid(), created_at timestamptz not null default now(), settled_at timestamptz,
  check (d_to >= d_from));
alter table public.duels enable row level security;

create or replace function public._duel_side(d public.duels, side text) returns uuid[] language sql stable security definer set search_path = public as $$
  select case when d.kind = 'person' then array[case side when 'a' then d.a_emp else d.b_emp end]
    else (select array_agg(e.id) from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active
          where e.team = case side when 'a' then d.a_team else d.b_team end) end
$$;

create or replace function public.duel_create(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); cfg jsonb := public._setting('arena') -> 'duels'; v_id uuid; k text := coalesce(p ->> 'kind', 'person');
  f date := coalesce(nullif(p ->> 'd_from', '')::date, public._bkk_today()); t date := coalesce(nullif(p ->> 'd_to', '')::date, public._bkk_today()); m text := p ->> 'metric';
begin
  if not public._arena_viewer() or not coalesce((cfg ->> 'enabled')::boolean, true) then raise exception 'ปิดการท้าดวลอยู่'; end if;
  if not (cfg -> 'metrics') ? m then raise exception 'ตัววัดนี้ใช้ท้าดวลไม่ได้'; end if;
  if f < public._bkk_today() or t < f or t - f + 1 > coalesce((cfg ->> 'max_days')::int, 7) then raise exception 'ช่วงวันไม่ถูกต้อง (ไม่เกิน % วัน เริ่มวันนี้หรือหลังจากนี้)', coalesce((cfg ->> 'max_days')::int, 7); end if;
  if k = 'person' then
    if me is null then raise exception 'ท้าดวลรายคนได้เฉพาะบัญชีพนักงาน'; end if;
    if public._view_as_target() is not null then raise exception 'โหมดดูอย่างเดียว'; end if;
    if (p ->> 'b_emp')::uuid = me or not exists (select 1 from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active where e.id = (p ->> 'b_emp')::uuid and e.team is not null) then raise exception 'เลือกคู่ดวล'; end if;
    if (select count(*) from public.duels where status in ('pending', 'active') and kind = 'person' and (a_emp = me or b_emp = me)) >= coalesce((cfg ->> 'max_open')::int, 3) then
      raise exception 'มีดวลที่ยังไม่จบครบ % รายการแล้ว', coalesce((cfg ->> 'max_open')::int, 3); end if;
    insert into public.duels (kind, a_emp, b_emp, metric, d_from, d_to, note, exp)
    values ('person', me, (p ->> 'b_emp')::uuid, m, f, t, left(nullif(trim(coalesce(p ->> 'note', '')), ''), 120), coalesce((cfg ->> 'exp')::int, 30)) returning id into v_id;
    insert into public.team_feed (team, employee_id, kind, body) select e.team, me, 'duel_new', jsonb_build_object('duel', v_id, 'to', p ->> 'b_emp', 'metric', m) from public.employees e where e.id = me;
  else
    if not (public.has_perm('manageUsers') or public.has_perm('assignMissions')) then raise exception 'ทีมท้าทีมตั้งได้เฉพาะหัวหน้า'; end if;
    if coalesce(p ->> 'a_team', '') = '' or coalesce(p ->> 'b_team', '') = '' or p ->> 'a_team' = p ->> 'b_team' then raise exception 'เลือก 2 ทีมที่ต่างกัน'; end if;
    insert into public.duels (kind, a_team, b_team, metric, d_from, d_to, note, status, exp)
    values ('team', p ->> 'a_team', p ->> 'b_team', m, f, t, left(nullif(trim(coalesce(p ->> 'note', '')), ''), 120), 'active', coalesce(nullif(p ->> 'exp', '')::int, (cfg ->> 'exp')::int, 30)) returning id into v_id;
    insert into public.team_feed (team, kind, body) values ('*', 'duel_new', jsonb_build_object('duel', v_id, 'a_team', p ->> 'a_team', 'b_team', p ->> 'b_team', 'metric', m));
  end if;
  return v_id;
end; $$;

create or replace function public.duel_respond(p_id uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if public._view_as_target() is not null then raise exception 'โหมดดูอย่างเดียว'; end if;
  update public.duels set status = case when p_accept then 'active' else 'declined' end where id = p_id and b_emp = me and status = 'pending';
  if not found then
    update public.duels set status = 'cancelled' where id = p_id and a_emp = me and status = 'pending' and not p_accept;
    if not found then raise exception 'ตอบคำท้านี้ไม่ได้'; end if;
  end if;
end; $$;

create or replace function public.arena_duels()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if not public._arena_viewer() then raise exception 'ไม่มีสิทธิ์'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'metric', d.metric, 'd_from', d.d_from, 'd_to', d.d_to, 'note', d.note, 'status', d.status, 'exp', d.exp,
      'a_name', coalesce(ea.nickname, 'ทีม ' || d.a_team), 'a_team', coalesce(ea.team, d.a_team), 'b_name', coalesce(eb.nickname, 'ทีม ' || d.b_team), 'b_team', coalesce(eb.team, d.b_team),
      'a_value', case when d.status = 'done' then d.a_value when d.status = 'active' and d.d_from <= public._bkk_today() then public._mission_value(public._duel_side(d, 'a'), d.metric, d.d_from, d.d_to) end,
      'b_value', case when d.status = 'done' then d.b_value when d.status = 'active' and d.d_from <= public._bkk_today() then public._mission_value(public._duel_side(d, 'b'), d.metric, d.d_from, d.d_to) end,
      'winner', d.winner, 'me', case when d.a_emp = me then 'a' when d.b_emp = me then 'b'
        when d.kind = 'team' and ea.id is null and (select team from public.employees where id = me) = d.a_team then 'a'
        when d.kind = 'team' and (select team from public.employees where id = me) = d.b_team then 'b' end,
      'created_at', d.created_at) order by (d.status in ('pending', 'active')) desc, d.created_at desc)
    from public.duels d left join public.employees ea on ea.id = d.a_emp left join public.employees eb on eb.id = d.b_emp
    where d.status in ('pending', 'active') or (d.status = 'done' and d.settled_at > now() - interval '14 days')), '[]'::jsonb);
end; $$;

-- ตัดสินดวลที่จบช่วงแล้ว · ผู้ชนะได้ EXP (ทีม = ทุกคนในทีม) · เสมอไม่มีใครได้ · ดวลที่ไม่มีใครรับภายในวันเริ่ม = ยกเลิก
create or replace function public.duel_settle()
returns int language plpgsql security definer set search_path = public as $$
declare d public.duels; a numeric; b numeric; w text; n int := 0; t date := public._bkk_today(); lower_better boolean;
begin
  perform public._game_guard();
  update public.duels set status = 'cancelled' where status = 'pending' and d_to < t;
  for d in select * from public.duels where status = 'active' and d_to < t loop
    a := public._mission_value(public._duel_side(d, 'a'), d.metric, d.d_from, d.d_to);
    b := public._mission_value(public._duel_side(d, 'b'), d.metric, d.d_from, d.d_to);
    w := case when coalesce(a, 0) = coalesce(b, 0) then 'tie' when coalesce(a, 0) > coalesce(b, 0) then 'a' else 'b' end;
    update public.duels set a_value = a, b_value = b, winner = w, status = 'done', settled_at = now() where id = d.id;
    if w <> 'tie' and d.exp > 0 then
      insert into public.exp_ledger (employee_id, day, kind, ref, points, note)
      select x, d.d_to, 'duel', d.id::text, d.exp, 'ชนะดวล' from unnest(public._duel_side(d, w)) x
      on conflict (employee_id, kind, day, ref) do nothing;
    end if;
    insert into public.team_feed (team, employee_id, kind, body)
    values ('*', case when d.kind = 'person' then case w when 'a' then d.a_emp when 'b' then d.b_emp end end, 'duel_won',
            jsonb_build_object('duel', d.id, 'winner', w, 'metric', d.metric, 'a_value', a, 'b_value', b,
              'a', coalesce((select nickname from public.employees where id = d.a_emp), 'ทีม ' || d.a_team), 'b', coalesce((select nickname from public.employees where id = d.b_emp), 'ทีม ' || d.b_team)));
    n := n + 1;
  end loop;
  return n;
end; $$;

-- ภารกิจทั้งบริษัท: team = '*' (ทุกทีมรวมกัน) ใช้ได้เฉพาะคนที่มอบหมายได้ทุกทีม
create or replace function public.mission_create(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare s jsonb := public._setting('missions'); v_id uuid; one uuid; d date; grp uuid := gen_random_uuid(); emps uuid[]; m text := p ->> 'metric'; mode text := coalesce(p ->> 'mode', 'each');
  ex int := coalesce((p ->> 'exp')::int, (s ->> 'default_exp')::int); v_team text := nullif(p ->> 'team', ''); bad text;
begin
  if not coalesce((s ->> 'enabled')::boolean, true) then raise exception 'ปิดการใช้ภารกิจอยู่'; end if;
  if not (s -> 'metrics') ? m then raise exception 'ตัววัดนี้ไม่ได้เปิดใช้'; end if;
  if coalesce((p ->> 'target')::numeric, 0) <= 0 then raise exception 'ใส่เป้าให้มากกว่า 0'; end if;
  if (p ->> 'd_to')::date < (p ->> 'd_from')::date then raise exception 'วันสิ้นสุดต้องไม่ก่อนวันเริ่ม'; end if;
  if (p ->> 'd_to')::date < public._bkk_today() then raise exception 'ช่วงวันของภารกิจผ่านไปแล้ว'; end if;
  if (p ->> 'd_to')::date - (p ->> 'd_from')::date > 92 then raise exception 'ภารกิจยาวได้ไม่เกิน 3 เดือน'; end if;
  if p ->> 'repeat' = 'daily' and (p ->> 'd_to')::date - greatest((p ->> 'd_from')::date, public._bkk_today()) > 30 then raise exception 'ภารกิจรายวันตั้งได้ไม่เกิน 31 วัน'; end if;
  if ex < 0 or ex > (s ->> 'max_exp')::int then raise exception 'EXP ต่อภารกิจได้ไม่เกิน %', s ->> 'max_exp'; end if;
  if length(trim(coalesce(p ->> 'title', ''))) = 0 then raise exception 'ใส่ชื่อภารกิจ'; end if;
  if mode = 'team_sum' then
    if v_team is null then raise exception 'ภารกิจทีมต้องเลือกทีม'; end if;
    if not public._mission_can(v_team) then raise exception 'ไม่มีสิทธิ์มอบหมายให้ทีม %', v_team; end if;
    select array_agg(e.id) into emps from public.employees e where (e.team = v_team or (v_team = '*' and e.team is not null)) and exists (select 1 from public.employee_statuses st where st.name = e.status and st.is_active);
  else
    select array_agg(x::uuid) into emps from jsonb_array_elements_text(coalesce(p -> 'employee_ids', '[]')) x;
    if emps is null and v_team is not null then
      if not public._mission_can(v_team) then raise exception 'ไม่มีสิทธิ์มอบหมายให้ทีม %', v_team; end if;
      select array_agg(e.id) into emps from public.employees e where (e.team = v_team or (v_team = '*' and e.team is not null)) and exists (select 1 from public.employee_statuses st where st.name = e.status and st.is_active);
    end if;
    select string_agg(distinct coalesce(e.team, '-'), ', ') into bad from public.employees e where e.id = any(emps) and not public._mission_can(e.team);
    if bad is not null then raise exception 'ไม่มีสิทธิ์มอบหมายให้ทีม %', bad; end if;
  end if;
  if emps is null then raise exception 'ยังไม่ได้เลือกพนักงาน'; end if;
  for d in select generate_series(case when p ->> 'repeat' = 'daily' then greatest((p ->> 'd_from')::date, public._bkk_today()) else (p ->> 'd_from')::date end,
                                  case when p ->> 'repeat' = 'daily' then (p ->> 'd_to')::date else (p ->> 'd_from')::date end, interval '1 day')::date loop
    insert into public.missions (title, note, metric, target, compare, d_from, d_to, mode, team, exp, params, group_id, created_by)
    values (trim(p ->> 'title'), nullif(trim(coalesce(p ->> 'note', '')), ''), m, (p ->> 'target')::numeric, coalesce(p ->> 'compare', '>='),
            case when p ->> 'repeat' = 'daily' then d else (p ->> 'd_from')::date end, case when p ->> 'repeat' = 'daily' then d else (p ->> 'd_to')::date end,
            mode, v_team, ex,
            case when m like 'lead\_%' and nullif(trim(coalesce(p #>> '{params,product}', '')), '') is not null
                 then jsonb_build_object('product', trim(p #>> '{params,product}')) else '{}'::jsonb end,
            case when p ->> 'repeat' = 'daily' then grp end, auth.uid())
    returning missions.id into one;
    v_id := coalesce(v_id, one);
    insert into public.mission_members (mission_id, employee_id) select one, unnest(emps) on conflict do nothing;
  end loop;
  return v_id;
end; $$;

-- งานประจำคืน: + ดวล + ปิดลีกประจำสัปดาห์ (ก่อนปรับเลเวล)
create or replace function public.game_nightly()
returns jsonb language plpgsql security definer set search_path = public as $$
declare t date := public._bkk_today(); d date; n int := 0; ms int; ds int; lg int;
begin
  perform public._game_guard();
  perform public.game_compute_leads(t);
  for d in select generate_series(t - 7, t, interval '1 day')::date loop
    n := n + public.game_compute_day(d); perform public._game_team_targets(d);
  end loop;
  perform public.game_compute_month(date_trunc('month', t)::date);
  perform public.game_compute_month((date_trunc('month', t) - interval '1 month')::date);
  ms := public.mission_settle();
  ds := public.duel_settle();
  lg := public.arena_settle_weeks();
  return jsonb_build_object('days', n, 'missions', ms, 'duels', ds, 'league_weeks', lg, 'people', public._game_sync_levels());
end; $$;

revoke all on function public._daily_rows(date), public._arena_days(date, date), public._duel_side(public.duels, text), public._arena_viewer() from public, anon, authenticated;
revoke all on function public.duel_settle(), public.arena_settle_weeks() from public, anon;
grant execute on function public.arena_today(), public.arena_league(text, date), public.arena_board(text, date), public.arena_feed(), public.arena_people(),
  public.duel_create(jsonb), public.duel_respond(uuid, boolean), public.arena_duels(), public.duel_settle(), public.arena_settle_weeks() to authenticated;

-- ============================================================================
-- v1.30.1 · ดึงคะแนน QA ทีละเดือน (คิว) + ลองใหม่อัตโนมัติ + ย้อนหลังได้ 12 เดือน
-- เดิมยิงคำขอทุกเดือนพร้อมกัน QAM ประมวลผลไม่ทัน (statement timeout 57014) ได้มาเดือนเดียว
-- ============================================================================
alter table public.qam_sync_log add column if not exists tries int not null default 0;
alter table public.qam_sync_log drop constraint if exists qam_sync_log_status_check;
alter table public.qam_sync_log add constraint qam_sync_log_status_check check (status in ('QUEUED', 'PENDING', 'DONE', 'ERROR'));
alter table public.qam_sync_log alter column status set default 'QUEUED';

-- ยิงคำขอจริงของแถวในคิว
create or replace function public._qam_fire(p_id bigint)
returns bigint language plpgsql security definer set search_path = public, extensions as $$
declare c public.qam_config; l public.qam_sync_log; rid bigint;
begin
  select * into c from public.qam_config where id = 1 and enabled;
  select * into l from public.qam_sync_log where id = p_id;
  if c.id is null or l.id is null then return null; end if;
  select net.http_post(url := c.api_url || '/rest/v1/rpc/qa_api_department', body := jsonb_build_object('p_month', l.month),
    headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', c.anon_key, 'x-api-key', c.api_key), timeout_milliseconds := 60000) into rid;
  update public.qam_sync_log set status = 'PENDING', request_id = rid, requested_at = now(), tries = tries + 1 where id = p_id;
  return rid;
end; $$;

-- ส่งเดือนถัดไปในคิว เมื่อไม่มีคำขอที่กำลังรอคำตอบ (ทีละ 1 เดือน)
create or replace function public.qam_pump()
returns bigint language plpgsql security definer set search_path = public as $$
declare nxt bigint;
begin
  if not exists (select 1 from public.qam_config where id = 1 and enabled) then return null; end if;
  if exists (select 1 from public.qam_sync_log where status = 'PENDING' and requested_at > now() - interval '5 minutes') then return null; end if;
  select id into nxt from public.qam_sync_log where status = 'QUEUED' order by id limit 1 for update skip locked;
  if nxt is null then return null; end if;
  return public._qam_fire(nxt);
end; $$;

-- ขอเดือนหนึ่ง: ใส่คิว (ไม่ซ้ำกับเดือนที่รออยู่) แล้วส่งถ้าว่าง
create or replace function public.qam_request(p_month date)
returns bigint language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; lid bigint;
begin
  if not exists (select 1 from public.qam_config where id = 1 and enabled) then raise exception 'ยังไม่ได้เชื่อมกับ QAM'; end if;
  select id into lid from public.qam_sync_log where month = m and status in ('QUEUED', 'PENDING') limit 1;
  if lid is null then insert into public.qam_sync_log (month, status) values (m, 'QUEUED') returning id into lid; end if;
  perform public.qam_pump();
  return lid;
end; $$;

create or replace function public.qam_sync_months(p_months int default 12)
returns int language plpgsql security definer set search_path = public as $$
declare today date := public._bkk_today(); i int; n int := greatest(1, least(coalesce(p_months, 12), 12));
begin
  if auth.uid() is not null and not (public.has_perm('manageUsers') or public.has_perm('manageSales')) then raise exception 'ไม่มีสิทธิ์ดึงคะแนน QA'; end if;
  for i in 0 .. n - 1 loop   -- เดือนนี้ก่อน แล้วย้อนไปทีละเดือน
    perform public.qam_request((date_trunc('month', today) - make_interval(months => i))::date);
  end loop;
  return n;
end; $$;

-- เก็บคำตอบ · พังเพราะ QAM ช้า/ล่ม (5xx) ลองใหม่ได้ 3 ครั้ง · จบแล้วส่งเดือนถัดไป
create or replace function public.qam_collect()
returns int language plpgsql security definer set search_path = public, extensions as $$
declare l record; r record; j jsonb; m date; done int := 0; n int;
begin
  if auth.uid() is not null and not public.is_active_user() then raise exception 'ไม่มีสิทธิ์'; end if;
  if to_regclass('net._http_response') is null then return 0; end if;
  for l in select * from public.qam_sync_log where status = 'PENDING' order by id loop
    execute 'select status_code, content, error_msg from net._http_response where id = $1' into r using l.request_id;
    if r is null then
      if l.requested_at < now() - interval '30 minutes' then
        update public.qam_sync_log set status = 'ERROR', error = 'ไม่ได้รับคำตอบจาก QAM', finished_at = now() where id = l.id;
      end if;
      continue;
    end if;
    if r.status_code is distinct from 200 then
      if (r.status_code is null or r.status_code >= 500) and l.tries < 3 then
        update public.qam_sync_log set status = 'QUEUED', http_status = r.status_code, error = left(coalesce(r.error_msg, r.content, ''), 500) where id = l.id;
      else
        update public.qam_sync_log set status = 'ERROR', http_status = r.status_code, error = left(coalesce(r.error_msg, r.content, ''), 500), finished_at = now() where id = l.id;
      end if;
      continue;
    end if;
    j := r.content::jsonb;
    m := coalesce(to_date(j ->> 'month', 'YYYY-MM'), l.month);
    insert into public.qam_people (month, emp_code, employee_id, department, staff_view, supervisor_view, fetched_at)
    select m, e.emp_code, e.id, p ->> 'department', coalesce(p -> 'staff_view', '{}'), coalesce(p -> 'supervisor_view', '{}'), now()
    from jsonb_array_elements(coalesce(j -> 'people', '[]')) p join public.employees e on upper(e.emp_code) = upper(p ->> 'emp_code')
    on conflict (month, emp_code) do update set employee_id = excluded.employee_id, department = excluded.department,
      staff_view = excluded.staff_view, supervisor_view = excluded.supervisor_view, fetched_at = excluded.fetched_at;
    get diagnostics n = row_count;
    delete from public.qam_people q where q.month = m
      and not exists (select 1 from jsonb_array_elements(coalesce(j -> 'people', '[]')) p where upper(p ->> 'emp_code') = upper(q.emp_code));
    insert into public.qam_overview (month, department, data, fetched_at)
    select m, o.key, o.value, now() from jsonb_each(coalesce(j -> 'overview', '{}')) o
    on conflict (month, department) do update set data = excluded.data, fetched_at = excluded.fetched_at;
    update public.qam_sync_log set status = 'DONE', http_status = 200, people = n, error = null, finished_at = now() where id = l.id;
    done := done + 1;
  end loop;
  perform public.qam_pump();
  return done;
end; $$;

-- แนวโน้มรายเดือน: รวมของที่ QAM ส่งมา (6 เดือน) กับเดือนที่เก็บไว้ใน TSM (สูงสุด 12 เดือน)
create or replace function public.my_qa_detail(p_month date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); m date := date_trunc('month', coalesce(p_month, public._bkk_today()))::date; tm text;
        st jsonb := public._setting('qa_staff'); v jsonb; crit jsonb; v_team jsonb; q record; tr jsonb; ttr jsonb; t_score numeric; t_risk jsonb;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  select e.team into tm from public.employees e where e.id = me;
  select * into q from public.qam_people where employee_id = me and month = m limit 1;
  if q is null then return null; end if;
  v := q.staff_view;
  if coalesce((st ->> 'show_team_avg')::boolean, true) then
    select coalesce(jsonb_object_agg(code, a), '{}'::jsonb) into v_team from (
      select c ->> 'code' code, round(avg((c ->> 'avg')::numeric), 2) a
      from public.qam_people p join public.employees e on e.id = p.employee_id, jsonb_array_elements(coalesce(p.staff_view -> 'criteria', '[]'::jsonb)) c
      where p.month = m and e.team = tm and c ->> 'avg' is not null group by 1) z;
    -- คะแนนเฉลี่ยทีม และ % ของเคสที่พบพฤติกรรมเสี่ยงแต่ละแบบ (ทั้งทีม)
    select round(avg((p.staff_view ->> 'qa_score')::numeric), 4) into t_score
      from public.qam_people p join public.employees e on e.id = p.employee_id where p.month = m and e.team = tm and p.staff_view ->> 'qa_score' is not null;
    select coalesce(jsonb_object_agg(code, rate), '{}'::jsonb) into t_risk from (
      select r ->> 'code' code, round(sum((r ->> 'count')::numeric) / nullif((select sum((p2.staff_view ->> 'evaluations')::numeric)
          from public.qam_people p2 join public.employees e2 on e2.id = p2.employee_id where p2.month = m and e2.team = tm), 0), 4) rate
      from public.qam_people p join public.employees e on e.id = p.employee_id, jsonb_array_elements(coalesce(p.staff_view -> 'risky_behaviours', '[]'::jsonb)) r
      where p.month = m and e.team = tm and r ->> 'code' is not null group by 1) z where rate is not null;
  end if;
  crit := case when coalesce((st ->> 'show_criteria')::boolean, true) and coalesce((v ->> 'evaluations')::int, 0) >= coalesce((st ->> 'min_cases')::int, 0)
               then coalesce(v -> 'criteria', '[]'::jsonb) else null end;
  -- ของฉัน: เดือนที่เก็บไว้ชนะ (ข้อมูลล่าสุด) เติมด้วย trend จาก QAM
  select coalesce(jsonb_agg(jsonb_build_object('month', mon, 'qa_score', s, 'evaluations', n) order by mon), '[]'::jsonb) into tr from (
    select distinct on (mon) mon, s, n from (
      select to_char(p.month, 'YYYY-MM') mon, (p.staff_view ->> 'qa_score')::numeric s, (p.staff_view ->> 'evaluations')::int n, 0 pri
        from public.qam_people p where p.employee_id = me and p.month between (m - interval '11 months')::date and m and p.staff_view ->> 'qa_score' is not null
      union all
      select t ->> 'month', (t ->> 'qa_score')::numeric, (t ->> 'evaluations')::int, 1
        from jsonb_array_elements(coalesce(v -> 'trend', '[]'::jsonb)) t where t ->> 'qa_score' is not null
    ) x order by mon, pri) y;
  -- ทีม: trend ทีมจาก QAM ก่อน เติมเดือนที่ขาดด้วยค่าเฉลี่ยทีมเดียวกันใน TSM
  select coalesce(jsonb_agg(jsonb_build_object('month', mon, 'qa_score', s) order by mon), '[]'::jsonb) into ttr from (
    select distinct on (mon) mon, s from (
      select t ->> 'month' mon, (t ->> 'qa_score')::numeric s, 0 pri
        from jsonb_array_elements(coalesce(v -> 'team' -> 'trend', '[]'::jsonb)) t where t ->> 'qa_score' is not null
      union all
      select to_char(p.month, 'YYYY-MM'), round(avg((p.staff_view ->> 'qa_score')::numeric), 4), 1
        from public.qam_people p join public.employees e on e.id = p.employee_id
        where e.team = tm and p.month between (m - interval '11 months')::date and m and p.staff_view ->> 'qa_score' is not null group by p.month
    ) x order by mon, pri) y;
  return jsonb_build_object('month', m, 'fetched_at', q.fetched_at, 'settings', st, 'advice', public._setting('qa_advice'),
    'view', v - 'criteria' - 'team' - 'growth' - 'trend' || jsonb_build_object('trend', tr, 'team', jsonb_build_object('trend', ttr)),
    'criteria', crit, 'team_avg', v_team, 'team_score', t_score, 'team_risk', t_risk,
    'criteria_hidden', case when crit is null then coalesce((v ->> 'evaluations')::int, 0) end);
end; $$;

revoke all on function public._qam_fire(bigint), public.qam_pump() from public, anon, authenticated;
grant execute on function public.qam_sync_months(int) to authenticated;

-- เก็บคำตอบทุกนาที (เดิม 5 นาที) ให้คิวเดินเร็ว: 12 เดือนเสร็จในราว 12 นาที
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('tsm-qam-collect', '* * * * *', 'select public.qam_collect()');
  end if;
exception when others then raise notice 'ข้ามการตั้งเวลา: %', sqlerrm;
end $$;

-- ล้างคำขอเก่าที่ค้าง แล้วขอย้อนหลัง 12 เดือนใหม่ทีละเดือน
do $$ begin
  update public.qam_sync_log set status = 'ERROR', error = coalesce(error, 'ยกเลิก: เปลี่ยนเป็นคิว'), finished_at = now() where status = 'PENDING' and requested_at < now() - interval '5 minutes';
  if exists (select 1 from public.qam_config where id = 1 and enabled) then perform public.qam_sync_months(12); end if;
exception when others then raise notice 'ข้ามการดึง QA ย้อนหลัง: %', sqlerrm;
end $$;

-- ===== 2027-01-05 v1.31.0 โปรโมชั่นแบบมีกติกา (ใช้กับลีดไหน · เงื่อนไข · สิทธิ์ · ซ้อนโปร · จำกัดจำนวน) + แนะนำโปรตอนเปิดลีด + รายงานผลโปร
-- ===== + สถิติการจัดการลีดเชิงลึกแบบเรียลไทม์ (พนักงานดูของตัวเองเทียบทีม · หัวหน้าดูรายคน/ทั้งทีม) =====

-- ---------- 1) โปรโมชั่น: ชนิดใหม่ + กติกา ----------
-- kind: set = เซ็ตราคาเดียว · percent = ลด % · baht = ลดเป็นบาท · bxgy = ซื้อ X แถม Y · gift = ของแถม · tier = ราคาขั้นบันได (เช่น 2 ชิ้น 1,918) · promo = อื่นๆ (ข้อความ)
alter table public.promotions drop constraint if exists promotions_kind_check;
alter table public.promotions add constraint promotions_kind_check check (kind in ('set', 'promo', 'percent', 'baht', 'bxgy', 'gift', 'tier'));
alter table public.promotions add column if not exists code text;                          -- รหัสโปร (ฝ่ายบัญชี)
alter table public.promotions add column if not exists rules jsonb not null default '{}';  -- ใช้กับลีดไหนได้ (ทุกข้อที่ตั้งต้องผ่าน)
alter table public.promotions add column if not exists cond jsonb not null default '{}';   -- เงื่อนไขในออเดอร์ (ขั้นต่ำ สินค้าที่ร่วม)
alter table public.promotions add column if not exists benefit jsonb not null default '{}';-- ได้อะไร (ตามชนิด)
alter table public.promotions add column if not exists stackable boolean not null default false;  -- ใช้ร่วมกับโปรอื่นได้
alter table public.promotions add column if not exists priority int not null default 100;         -- น้อย = คิดก่อน / แนะนำก่อน
alter table public.promotions add column if not exists max_per_order int;   -- ใช้ซ้ำในออเดอร์เดียวได้กี่ชุด
alter table public.promotions add column if not exists quota int;           -- ใช้ได้ทั้งหมดกี่ออเดอร์
alter table public.promotions add column if not exists quota_per_emp int;   -- ต่อพนักงานกี่ออเดอร์

-- ออเดอร์: ใช้ได้หลายโปร + ส่วนลด + รายละเอียดสำหรับบัญชี
alter table public.lead_sales add column if not exists promo_ids uuid[] not null default '{}';
alter table public.lead_sales add column if not exists subtotal numeric;
alter table public.lead_sales add column if not exists discount numeric not null default 0;
alter table public.lead_sales add column if not exists promo_detail jsonb not null default '[]';   -- [{promo_id, name, code, discount, times}]
update public.lead_sales set promo_ids = array[promo_id] where promo_id is not null and promo_ids = '{}';
update public.lead_sales set subtotal = total where subtotal is null;
create index if not exists idx_lead_sales_emp on public.lead_sales(employee_id, created_at) where deleted_at is null;
create index if not exists idx_lead_sales_promos on public.lead_sales using gin (promo_ids);
create index if not exists idx_lead_events_round_at on public.lead_events(round_id, at);
create index if not exists idx_lead_events_upd_at on public.lead_events(at) where kind = 'update';

-- ข้อมูลลีดที่ใช้ตัดสินโปร (ทีม รอบ อายุลีด สินค้าเดิม หมวด คอลัมน์ทั้งหมด พนักงาน)
create or replace function public._promo_ctx(p_round uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('team', r.team, 'round_no', r.round_no, 'lead_kind', case when r.round_no <= 1 then 'new' else 'old' end,
    'age_days', case when l.order_date is not null then public._bkk_today() - l.order_date end,
    'code', l.data ->> 'code', 'product', l.data ->> 'p', 'price', l.data ->> 'pr',
    'category', (select s.category from public.product_stock s where s.sku = l.data ->> 'code'),
    'emp_code', (select e.emp_code from public.employees e where e.id = r.employee_id),
    'employee_id', r.employee_id, 'dow', extract(dow from public._bkk_today())::int, 'order_no', l.order_no,
    'fields', l.data || r.data)
  from public.lead_rounds r join public.leads l on l.id = r.lead_id where r.id = p_round
$$;

-- จับคู่ค่า: รายการ SKU/คำ รองรับ * ท้ายคำ (ขึ้นต้นด้วย)
create or replace function public._promo_like(p_val text, p_list jsonb)
returns boolean language sql immutable as $$
  select exists (select 1 from jsonb_array_elements_text(coalesce(p_list, '[]')) x
    where lower(coalesce(p_val, '')) = lower(trim(x)) or (right(trim(x), 1) = '*' and lower(coalesce(p_val, '')) like lower(left(trim(x), -1)) || '%'))
$$;

-- เหตุผลที่โปรนี้ใช้กับลีดนี้ไม่ได้ (ว่าง = ใช้ได้) · p_pay = ประเภทการขาย (ว่างได้)
create or replace function public._promo_check(p public.promotions, c jsonb, p_pay text default null)
returns text[] language plpgsql stable security definer set search_path = public as $$
declare r jsonb := coalesce(p.rules, '{}'); why text[] := '{}'; ok boolean; t date := public._bkk_today(); f jsonb; v text; want text; n int; used int;
begin
  if not p.active then why := array_append(why, ('ปิดใช้อยู่')::text); end if;
  if p.starts is not null and p.starts > t then why := array_append(why, (('เริ่ม ' || to_char(p.starts, 'DD/MM')))::text); end if;
  if p.ends is not null and p.ends < t then why := array_append(why, ('หมดเขตแล้ว')::text); end if;
  if jsonb_array_length(coalesce(r -> 'teams', '[]')) > 0 and not (r -> 'teams') ? coalesce(c ->> 'team', '') then
    why := array_append(why, (('เฉพาะทีม ' || (select string_agg(x, ', ') from jsonb_array_elements_text(r -> 'teams') x)))::text); end if;
  if coalesce(r ->> 'lead_kind', 'any') = 'new' and (c ->> 'lead_kind') <> 'new' then why := array_append(why, ('เฉพาะลีดใหม่ (รอบแรก)')::text); end if;
  if coalesce(r ->> 'lead_kind', 'any') = 'old' and (c ->> 'lead_kind') <> 'old' then why := array_append(why, ('เฉพาะลีดเก่า (โทรซ้ำ)')::text); end if;
  if nullif(r ->> 'round_min', '') is not null and (c ->> 'round_no')::int < (r ->> 'round_min')::int then why := array_append(why, (('ตั้งแต่รอบ ' || (r ->> 'round_min')))::text); end if;
  if nullif(r ->> 'round_max', '') is not null and (c ->> 'round_no')::int > (r ->> 'round_max')::int then why := array_append(why, (('ไม่เกินรอบ ' || (r ->> 'round_max')))::text); end if;
  if nullif(r ->> 'age_min', '') is not null and coalesce((c ->> 'age_days')::int, -1) < (r ->> 'age_min')::int then why := array_append(why, (('ลีดอายุอย่างน้อย ' || (r ->> 'age_min') || ' วัน'))::text); end if;
  if nullif(r ->> 'age_max', '') is not null and coalesce((c ->> 'age_days')::int, 1000000) > (r ->> 'age_max')::int then why := array_append(why, (('ลีดอายุไม่เกิน ' || (r ->> 'age_max') || ' วัน'))::text); end if;
  if jsonb_array_length(coalesce(r -> 'lead_skus', '[]')) > 0 and not public._promo_like(c ->> 'code', r -> 'lead_skus') then why := array_append(why, ('สินค้าเดิมของลูกค้าไม่ตรง')::text); end if;
  if jsonb_array_length(coalesce(r -> 'lead_categories', '[]')) > 0 and not public._promo_like(c ->> 'category', r -> 'lead_categories') then why := array_append(why, ('หมวดสินค้าเดิมไม่ตรง')::text); end if;
  if jsonb_array_length(coalesce(r -> 'employees', '[]')) > 0 and not public._promo_like(c ->> 'emp_code', r -> 'employees') then why := array_append(why, ('เฉพาะพนักงานที่กำหนด')::text); end if;
  if jsonb_array_length(coalesce(r -> 'dows', '[]')) > 0 and not (r -> 'dows') @> to_jsonb((c ->> 'dow')::int) then why := array_append(why, ('ไม่ใช่วันที่ร่วมโปร')::text); end if;
  if p_pay is not null and p_pay <> '' and jsonb_array_length(coalesce(r -> 'pay_types', '[]')) > 0 and not (r -> 'pay_types') ? p_pay then why := array_append(why, (('เฉพาะ ' || (select string_agg(x, ', ') from jsonb_array_elements_text(r -> 'pay_types') x)))::text); end if;
  for f in select * from jsonb_array_elements(coalesce(r -> 'fields', '[]')) loop
    v := coalesce(c -> 'fields' ->> (f ->> 'key'), ''); want := coalesce(f ->> 'value', '');
    ok := case f ->> 'op'
      when 'eq' then lower(v) = lower(want)
      when 'neq' then lower(v) <> lower(want)
      when 'in' then lower(v) = any (select lower(trim(x)) from unnest(string_to_array(want, ',')) x)
      when 'contains' then position(lower(want) in lower(v)) > 0
      when 'empty' then v = ''
      when 'notempty' then v <> ''
      when 'gte' then case when v ~ '^-?[0-9.]+$' and want ~ '^-?[0-9.]+$' then v::numeric >= want::numeric else v >= want end
      when 'lte' then case when v ~ '^-?[0-9.]+$' and want ~ '^-?[0-9.]+$' then v::numeric <= want::numeric else v <> '' and v <= want end
      else true end;
    if not coalesce(ok, false) then
      why := array_append(why, (coalesce(nullif(f ->> 'label', ''), (select fl.label from public.lead_fields fl where fl.key = f ->> 'key'), f ->> 'key') || ' ไม่ตรงเงื่อนไข')::text);
    end if;
  end loop;
  if p.quota is not null then
    select count(*) into used from public.lead_sales s where s.deleted_at is null and p.id = any(s.promo_ids);
    if used >= p.quota then why := array_append(why, ('ครบจำนวนสิทธิ์แล้ว')::text); end if;
  end if;
  if p.quota_per_emp is not null and c ->> 'employee_id' is not null then
    select count(*) into used from public.lead_sales s where s.deleted_at is null and p.id = any(s.promo_ids) and s.employee_id = (c ->> 'employee_id')::uuid;
    if used >= p.quota_per_emp then why := array_append(why, ('คุณใช้ครบสิทธิ์แล้ว')::text); end if;
  end if;
  return why;
end; $$;

-- บันทึกโปร (เพิ่มฟิลด์ใหม่ทั้งหมด)
create or replace function public.promo_save(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid := nullif(p ->> 'id', '')::uuid; k text := coalesce(nullif(p ->> 'kind', ''), 'set'); b jsonb := coalesce(p -> 'benefit', '{}'); old jsonb;
begin
  if not public._can_manage_sales_setup() then raise exception 'ไม่มีสิทธิ์จัดการโปรโมชั่น'; end if;
  if length(trim(coalesce(p ->> 'name', ''))) = 0 then raise exception 'ใส่ชื่อโปรโมชั่น'; end if;
  if k = 'set' and jsonb_array_length(coalesce(p -> 'items', '[]')) < 2 then raise exception 'เซ็ตต้องมีสินค้าอย่างน้อย 2 รายการ'; end if;
  if k = 'percent' and not coalesce((b ->> 'pct')::numeric between 0.01 and 100, false) then raise exception 'ใส่เปอร์เซ็นต์ส่วนลด 0–100'; end if;
  if k = 'baht' and not coalesce((b ->> 'amount')::numeric > 0, false) then raise exception 'ใส่จำนวนเงินที่ลด'; end if;
  if k = 'bxgy' and not (coalesce((b ->> 'buy')::int, 0) >= 1 and coalesce((b ->> 'get')::int, 0) >= 1) then raise exception 'ใส่จำนวนที่ซื้อและที่แถม'; end if;
  if k = 'gift' and jsonb_array_length(coalesce(b -> 'gifts', '[]')) < 1 then raise exception 'เลือกของแถมอย่างน้อย 1 รายการ'; end if;
  if k = 'tier' and jsonb_array_length(coalesce(b -> 'tiers', '[]')) < 1 then raise exception 'ใส่ราคาขั้นบันไดอย่างน้อย 1 ขั้น'; end if;
  if nullif(p ->> 'starts', '') is not null and nullif(p ->> 'ends', '') is not null and (p ->> 'ends')::date < (p ->> 'starts')::date then raise exception 'วันสิ้นสุดต้องไม่ก่อนวันเริ่ม'; end if;
  if v_id is null then
    insert into public.promotions (name, kind, code, description, price, items, starts, ends, active, rules, cond, benefit, stackable, priority, max_per_order, quota, quota_per_emp)
    values (trim(p ->> 'name'), k, nullif(trim(coalesce(p ->> 'code', '')), ''), nullif(trim(coalesce(p ->> 'description', '')), ''), nullif(p ->> 'price', '')::numeric,
      coalesce(p -> 'items', '[]'), nullif(p ->> 'starts', '')::date, nullif(p ->> 'ends', '')::date, coalesce((p ->> 'active')::boolean, true),
      coalesce(p -> 'rules', '{}'), coalesce(p -> 'cond', '{}'), b, coalesce((p ->> 'stackable')::boolean, false), coalesce(nullif(p ->> 'priority', '')::int, 100),
      nullif(p ->> 'max_per_order', '')::int, nullif(p ->> 'quota', '')::int, nullif(p ->> 'quota_per_emp', '')::int)
    returning id into v_id;
  else
    select to_jsonb(x) into old from public.promotions x where x.id = v_id;
    if old is null then raise exception 'ไม่พบโปรโมชั่นนี้'; end if;
    update public.promotions set name = trim(p ->> 'name'), kind = k, code = nullif(trim(coalesce(p ->> 'code', '')), ''),
      description = nullif(trim(coalesce(p ->> 'description', '')), ''), price = nullif(p ->> 'price', '')::numeric, items = coalesce(p -> 'items', items),
      starts = nullif(p ->> 'starts', '')::date, ends = nullif(p ->> 'ends', '')::date, active = coalesce((p ->> 'active')::boolean, active),
      rules = coalesce(p -> 'rules', rules), cond = coalesce(p -> 'cond', cond), benefit = coalesce(p -> 'benefit', benefit),
      stackable = coalesce((p ->> 'stackable')::boolean, stackable), priority = coalesce(nullif(p ->> 'priority', '')::int, priority),
      max_per_order = nullif(p ->> 'max_per_order', '')::int, quota = nullif(p ->> 'quota', '')::int, quota_per_emp = nullif(p ->> 'quota_per_emp', '')::int,
      updated_at = now() where id = v_id;
  end if;
  insert into public.lead_config_log (kind, ref, before, after) values ('promo', v_id::text, old, p);
  return v_id;
end; $$;

-- ลบโปร (ถ้ามีออเดอร์ใช้แล้ว = ปิดใช้แทน เพื่อให้รายงานย้อนหลังยังอ่านได้)
create or replace function public.promo_delete(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
begin
  if not public._can_manage_sales_setup() then raise exception 'ไม่มีสิทธิ์จัดการโปรโมชั่น'; end if;
  if exists (select 1 from public.lead_sales s where p_id = any(s.promo_ids) or s.promo_id = p_id) then
    update public.promotions set active = false, updated_at = now() where id = p_id; return 'closed';
  end if;
  delete from public.promotions where id = p_id; return 'deleted';
end; $$;

-- รายการโปร: เพิ่มจำนวนที่ใช้ไปแล้ว
create or replace function public.promo_list(p_all boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t date := public._bkk_today();
begin
  if not public.is_active_user() and public.my_employee() is null then raise exception 'ไม่มีสิทธิ์'; end if;
  return coalesce((select jsonb_agg(to_jsonb(p) || jsonb_build_object('live', p.active and (p.starts is null or p.starts <= t) and (p.ends is null or p.ends >= t),
      'used', (select count(*) from public.lead_sales s where s.deleted_at is null and p.id = any(s.promo_ids)))
    order by p.active desc, p.priority, p.name) from public.promotions p
    where (p_all and public._can_manage_sales_setup()) or (p.active and (p.starts is null or p.starts <= t) and (p.ends is null or p.ends >= t))), '[]'::jsonb);
end; $$;

-- แนะนำโปรตอนเปิดลีด: ทุกโปรที่เปิดอยู่ + ใช้กับลีดนี้ได้ไหม (เหตุผล) + ตรงสินค้าเดิมของลูกค้าไหม + สต็อกของสินค้าในโปร
create or replace function public.promo_for_round(p_round uuid, p_pay text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r public.lead_rounds; c jsonb; t date := public._bkk_today();
begin
  select * into r from public.lead_rounds where id = p_round;
  if r.id is null or not (r.employee_id = public.my_employee() or public.is_active_user()) then raise exception 'ไม่มีสิทธิ์ดูลีดนี้'; end if;
  c := public._promo_ctx(p_round);
  return jsonb_build_object('ctx', c - 'fields', 'promos', coalesce((select jsonb_agg(x order by (x ->> 'fits')::boolean desc, (x ->> 'match')::int desc, (x ->> 'priority')::int, x ->> 'name') from (
    select to_jsonb(p) || jsonb_build_object('why_not', to_jsonb(w.why), 'fits', cardinality(w.why) = 0,
      -- ตรงสินค้าเดิม 2 · หมวดเดียวกัน 1 · ไม่เกี่ยว 0 (ใช้จัดลำดับแนะนำ)
      'match', case when exists (select 1 from jsonb_array_elements(p.items) i where lower(i ->> 'sku') = lower(coalesce(c ->> 'code', ''))) or public._promo_like(c ->> 'code', p.rules -> 'lead_skus') then 2
                    when c ->> 'category' is not null and exists (select 1 from jsonb_array_elements(p.items) i join public.product_stock s on s.sku = i ->> 'sku' where s.category = c ->> 'category') then 1 else 0 end,
      'stock', coalesce((select jsonb_agg(public._stock_json(s)) from public.product_stock s
        where s.sku in (select i ->> 'sku' from jsonb_array_elements(p.items || coalesce(p.benefit -> 'gifts', '[]')) i)), '[]'::jsonb)) x
    from public.promotions p cross join lateral (select public._promo_check(p, c, p_pay) why) w
    where p.active and (p.ends is null or p.ends >= t)) z), '[]'::jsonb));
end; $$;

-- ---------- 2) บันทึกออเดอร์: หลายโปร + ส่วนลด + ของแถม · ตรวจสิทธิ์โปรที่ฝั่งเซิร์ฟเวอร์ ----------
-- ข้อความ: ประเภท/รหัส ชื่อ/[Set ชื่อ/]SKU/ชื่อ/จำนวน.../[แถม/SKU/ชื่อ/จำนวน]/[โปร รหัสหรือชื่อ -฿ส่วนลด]/จาก<ออเดอร์เดิม>/฿ยอดสุทธิ
create or replace function public._sale_note2(p_pay text, p_emp uuid, p_detail jsonb, p_items jsonb, p_from text, p_total numeric)
returns text language sql stable set search_path = public as $$
  select concat_ws('/', p_pay,
    (select e.emp_code || ' ' || coalesce(e.nickname, '') from public.employees e where e.id = p_emp),
    (select string_agg('Set ' || p.name, '/') from public.promotions p where p.kind = 'set' and p.id in (select (d ->> 'promo_id')::uuid from jsonb_array_elements(p_detail) d)),
    (select string_agg(concat_ws('/', i ->> 'sku', i ->> 'name', i ->> 'qty'), '/' order by o) from jsonb_array_elements(p_items) with ordinality x(i, o) where not coalesce((i ->> 'gift')::boolean, false)),
    (select string_agg(concat_ws('/', 'แถม', i ->> 'sku', i ->> 'name', i ->> 'qty'), '/' order by o) from jsonb_array_elements(p_items) with ordinality x(i, o) where coalesce((i ->> 'gift')::boolean, false)),
    (select string_agg('โปร ' || coalesce(nullif(d ->> 'code', ''), d ->> 'name') || case when coalesce((d ->> 'discount')::numeric, 0) > 0 then ' -฿' || trim(to_char((d ->> 'discount')::numeric, 'FM999G999G990D00')) else '' end, '/' order by o)
       from jsonb_array_elements(p_detail) with ordinality x(d, o) where p_detail is not null and not exists (select 1 from public.promotions p where p.id = (d ->> 'promo_id')::uuid and p.kind = 'set' and coalesce((d ->> 'discount')::numeric, 0) = 0)),
    'จาก' || p_from,
    '฿' || trim(to_char(p_total, 'FM999G999G990D00')))
$$;

create or replace function public.lead_sale_save(p_round uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.lead_rounds := public._sale_round_check(p_round); v_id uuid := nullif(p ->> 'id', '')::uuid; v_items jsonb; sub numeric; disc numeric := 0; tot numeric; note text;
  ord text := trim(coalesce(p ->> 'jst_order', '')); pay text := p ->> 'pay_type'; prev public.lead_sales; orig text; c jsonb;
  ids uuid[] := '{}'; det jsonb := '[]'; d jsonb; pr public.promotions; why text[]; n_solo int := 0; n int := 0;
begin
  if ord = '' then raise exception 'ใส่เลขออเดอร์จากระบบ JST'; end if;
  if not exists (select 1 from public.lead_field_options where field_key = 'last' and label = pay and coalesce((flags ->> 'needs_order')::boolean, false)) then raise exception 'เลือกประเภทการขาย (ขายได้-…)'; end if;
  if exists (select 1 from public.lead_sales where jst_order = ord and deleted_at is null and id is distinct from v_id) then raise exception 'เลขออเดอร์ JST % ถูกบันทึกไปแล้ว', ord; end if;
  select jsonb_agg(jsonb_build_object('sku', trim(i ->> 'sku'), 'name', trim(coalesce(i ->> 'name', '')), 'qty', (i ->> 'qty')::numeric, 'price', (i ->> 'price')::numeric)
      || case when coalesce((i ->> 'gift')::boolean, false) then jsonb_build_object('gift', true, 'promo_id', i ->> 'promo_id') else '{}'::jsonb end order by o)
    into v_items from jsonb_array_elements(coalesce(p -> 'items', '[]')) with ordinality x(i, o) where coalesce(trim(i ->> 'sku'), '') <> '';
  if v_items is null or not exists (select 1 from jsonb_array_elements(v_items) i where not coalesce((i ->> 'gift')::boolean, false)) then raise exception 'เพิ่มสินค้าอย่างน้อย 1 รายการ'; end if;
  if exists (select 1 from jsonb_array_elements(v_items) i where coalesce((i ->> 'qty')::numeric, 0) <= 0) then raise exception 'จำนวนต้องมากกว่า 0'; end if;
  if exists (select 1 from jsonb_array_elements(v_items) i where (i ->> 'price') is null or (i ->> 'price')::numeric < 0) then raise exception 'ใส่ราคาที่ขายของทุกรายการ'; end if;
  sub := (select sum((i ->> 'qty')::numeric * (i ->> 'price')::numeric) from jsonb_array_elements(v_items) i);
  -- โปร: รับได้ทั้ง promo_detail (หลายโปร) และ promo_id แบบเดิม
  c := public._promo_ctx(r.id);
  for d in select * from jsonb_array_elements(coalesce(nullif(p -> 'promo_detail', 'null'::jsonb),
      case when nullif(p ->> 'promo_id', '') is not null then jsonb_build_array(jsonb_build_object('promo_id', p ->> 'promo_id', 'discount', 0)) else '[]'::jsonb end)) loop
    select * into pr from public.promotions where id = (d ->> 'promo_id')::uuid;
    if pr.id is null then raise exception 'ไม่พบโปรโมชั่นที่เลือก'; end if;
    if pr.id = any(ids) then continue; end if;
    -- แก้ออเดอร์เดิมที่ใช้โปรนี้อยู่แล้ว: ไม่นับสิทธิ์ซ้ำ
    why := public._promo_check(pr, c, pay);
    if v_id is not null and exists (select 1 from public.lead_sales s where s.id = v_id and pr.id = any(s.promo_ids)) then
      why := array(select x from unnest(why) x where x not in ('ครบจำนวนสิทธิ์แล้ว', 'คุณใช้ครบสิทธิ์แล้ว'));
    end if;
    if cardinality(why) > 0 then raise exception 'ใช้โปร "%" กับลีดนี้ไม่ได้: %', pr.name, array_to_string(why, ', '); end if;
    if coalesce((d ->> 'discount')::numeric, 0) < 0 then raise exception 'ส่วนลดติดลบไม่ได้'; end if;
    ids := ids || pr.id; n := n + 1; if not pr.stackable then n_solo := n_solo + 1; end if;
    disc := disc + coalesce((d ->> 'discount')::numeric, 0);
    det := det || jsonb_build_object('promo_id', pr.id, 'name', pr.name, 'code', pr.code, 'kind', pr.kind, 'discount', round(coalesce((d ->> 'discount')::numeric, 0), 2), 'times', coalesce((d ->> 'times')::int, 1));
  end loop;
  if n > 1 and n_solo > 0 then raise exception 'มีโปรที่ใช้ร่วมกับโปรอื่นไม่ได้ เลือกได้โปรเดียว'; end if;
  disc := round(disc, 2);
  if disc > sub then raise exception 'ส่วนลดรวมมากกว่ายอดสินค้า'; end if;
  tot := sub - disc;
  select l.order_no into orig from public.leads l where l.id = r.lead_id;
  note := public._sale_note2(pay, coalesce(r.employee_id, public.my_employee()), det, v_items, orig, tot);
  if v_id is null then
    insert into public.lead_sales (round_id, lead_id, employee_id, jst_order, pay_type, promo_id, promo_ids, promo_detail, items, subtotal, discount, total, note_text)
    values (r.id, r.lead_id, r.employee_id, ord, pay, ids[1], ids, det, v_items, sub, disc, tot, note) returning id into v_id;
    insert into public.lead_events (lead_id, round_id, kind, detail) values (r.lead_id, r.id, 'sale_add', jsonb_build_object('sale', v_id, 'jst_order', ord, 'total', tot, 'note', note));
  else
    select * into prev from public.lead_sales where id = v_id and round_id = r.id and deleted_at is null;
    if prev.id is null then raise exception 'ไม่พบออเดอร์นี้'; end if;
    update public.lead_sales set jst_order = ord, pay_type = pay, promo_id = ids[1], promo_ids = ids, promo_detail = det, items = v_items, subtotal = sub, discount = disc,
      total = tot, note_text = note, updated_at = now() where id = v_id;
    insert into public.lead_events (lead_id, round_id, kind, detail) values (r.lead_id, r.id, 'sale_edit',
      jsonb_build_object('sale', v_id, 'jst_order', ord, 'total', tot, 'note', note, 'before', jsonb_build_object('jst_order', prev.jst_order, 'total', prev.total, 'note', prev.note_text)));
  end if;
  perform public._sale_sync_round(r.id);
  return jsonb_build_object('id', v_id, 'note', note, 'total', tot, 'subtotal', sub, 'discount', disc);
end; $$;

create or replace function public.lead_sales_of(p_round uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r public.lead_rounds;
begin
  select * into r from public.lead_rounds where id = p_round;
  if r.id is null or not (r.employee_id = public.my_employee() or public.is_active_user()) then raise exception 'ไม่มีสิทธิ์ดูลีดนี้'; end if;
  return coalesce((select jsonb_agg(to_jsonb(s) - 'deleted_at' || jsonb_build_object(
      'promo_name', (select string_agg(p.name, ' + ') from public.promotions p where p.id = any(s.promo_ids)),
      'by', (select coalesce(nullif(display_name, ''), email) from public.profiles where id = s.created_by)) order by s.created_at)
    from public.lead_sales s where s.round_id = p_round and s.deleted_at is null), '[]'::jsonb);
end; $$;

-- ---------- 3) รายงานผลโปร: แถวละออเดอร์ (ทุกออเดอร์ในช่วง ใช้โปรหรือไม่ก็ได้) ให้หน้าจอจัดกลุ่มเองได้ทุกแบบ ----------
create or replace function public.promo_report(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (public._can_manage_sales_setup() or public._lead_internal()) then raise exception 'ไม่มีสิทธิ์ดูรายงานโปรโมชั่น'; end if;
  return coalesce((select jsonb_agg(x order by x ->> 'at') from (
    select jsonb_build_object('at', s.created_at, 'day', (s.created_at at time zone 'Asia/Bangkok')::date, 'jst_order', s.jst_order, 'pay_type', s.pay_type,
      'employee_id', s.employee_id, 'emp_code', e.emp_code, 'nickname', e.nickname, 'team', coalesce(r.team, e.team), 'round_no', r.round_no,
      'promo_ids', to_jsonb(s.promo_ids), 'promo_detail', s.promo_detail,
      'units', (select coalesce(sum((i ->> 'qty')::numeric), 0) from jsonb_array_elements(s.items) i where not coalesce((i ->> 'gift')::boolean, false)),
      'gift_units', (select coalesce(sum((i ->> 'qty')::numeric), 0) from jsonb_array_elements(s.items) i where coalesce((i ->> 'gift')::boolean, false)),
      'subtotal', coalesce(s.subtotal, s.total), 'discount', s.discount, 'total', s.total) x
    from public.lead_sales s left join public.employees e on e.id = s.employee_id left join public.lead_rounds r on r.id = s.round_id
    where s.deleted_at is null and (s.created_at at time zone 'Asia/Bangkok')::date between p_from and p_to
    limit 50000) z), '[]'::jsonb);
end; $$;

-- ---------- 4) สถิติการจัดการลีดเชิงลึก ----------
-- "การโทร" = บันทึกผลการโทร 1 ครั้ง (event update ที่มีค่า last) · ติดต่อได้ = ผลที่ไม่ใช่ no_contact · ขาย = ผล needs_order
create or replace function public._lead_calls(p_emps uuid[], p_from timestamptz, p_to timestamptz)
returns table (round_id uuid, employee_id uuid, at timestamptz, outcome text, contact boolean, sold boolean)
language sql stable security definer set search_path = public as $$
  select ev.round_id, r.employee_id, ev.at, ev.detail -> 'values' ->> 'last',
    not coalesce((o.flags ->> 'no_contact')::boolean, false), coalesce((o.flags ->> 'needs_order')::boolean, false)
  from public.lead_events ev join public.lead_rounds r on r.id = ev.round_id
  left join public.lead_field_options o on o.field_key = 'last' and o.label = ev.detail -> 'values' ->> 'last'
  where ev.kind = 'update' and coalesce(ev.detail -> 'values' ->> 'last', '') <> ''
    and r.employee_id = any(p_emps) and ev.at >= p_from and ev.at < p_to
$$;

-- ตัวเลขรายคน (ไม่มีรายละเอียด) · p_emps หลายคนได้ · คืน {employee_id: {...}}
create or replace function public._lead_stats(p_emps uuid[], p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t0 timestamptz := (p_from::timestamp at time zone 'Asia/Bangkok'); t1 timestamptz := ((p_to + 1)::timestamp at time zone 'Asia/Bangkok');
  today date := public._bkk_today(); tt timestamptz := (public._bkk_today()::timestamp at time zone 'Asia/Bangkok'); res jsonb;
begin
  with calls as (select * from public._lead_calls(p_emps, t0, t1)),
  gaps as (select c.employee_id, extract(epoch from c.at - lag(c.at) over (partition by c.round_id order by c.at)) / 3600.0 h from calls c),
  coh as (select r.id, r.employee_id, r.assigned_at, r.status,
      (select min(ev.at) from public.lead_events ev where ev.round_id = r.id and ev.kind = 'update' and coalesce(ev.detail -> 'values' ->> 'last', '') <> '') first_at,
      (select count(*) from public.lead_events ev where ev.round_id = r.id and ev.kind = 'update' and coalesce(ev.detail -> 'values' ->> 'last', '') <> '') n_calls,
      exists (select 1 from public.lead_events ev join public.lead_field_options o on o.field_key = 'last' and o.label = ev.detail -> 'values' ->> 'last'
        where ev.round_id = r.id and ev.kind = 'update' and not coalesce((o.flags ->> 'no_contact')::boolean, false)) contacted,
      exists (select 1 from public.lead_sales s where s.round_id = r.id and s.deleted_at is null) sold
    from public.lead_rounds r where r.employee_id = any(p_emps) and r.assigned_at >= t0 and r.assigned_at < t1),
  held as (select r.id, r.employee_id, r.assigned_at, r.data,
      exists (select 1 from public.lead_events ev where ev.round_id = r.id and ev.kind = 'update' and coalesce(ev.detail -> 'values' ->> 'last', '') <> '') touched
    from public.lead_rounds r where r.employee_id = any(p_emps) and r.status = 'assigned'),
  sales as (select s.employee_id, s.round_id, s.created_at, s.total, s.discount, cardinality(s.promo_ids) > 0 promo,
      (select coalesce(sum((i ->> 'qty')::numeric), 0) from jsonb_array_elements(s.items) i where not coalesce((i ->> 'gift')::boolean, false)) units
    from public.lead_sales s where s.deleted_at is null and s.employee_id = any(p_emps) and s.created_at >= least(t0, tt) and s.created_at < greatest(t1, tt + interval '1 day')),
  cbs as (select r.employee_id, (r.data ->> 'cb')::date cb,
      exists (select 1 from public.lead_events ev where ev.round_id = r.id and ev.kind = 'update' and coalesce(ev.detail -> 'values' ->> 'last', '') <> ''
        and (ev.at at time zone 'Asia/Bangkok')::date between (r.data ->> 'cb')::date and (r.data ->> 'cb')::date + 1) kept
    from public.lead_rounds r where r.employee_id = any(p_emps) and (r.data ->> 'cb') ~ '^\d{4}-\d{2}-\d{2}$'
      and (r.data ->> 'cb')::date between p_from and least(p_to, today - 1)),
  per as (
    select e.id emp,
      -- ตอนนี้
      (select count(*) from held h where h.employee_id = e.id) held,
      (select count(*) from held h where h.employee_id = e.id and not h.touched) untouched,
      (select count(*) from held h where h.employee_id = e.id and not h.touched and h.assigned_at < now() - interval '2 days') untouched_2d,
      (select count(*) from held h where h.employee_id = e.id and (h.data ->> 'cb') ~ '^\d{4}-\d{2}-\d{2}$' and (h.data ->> 'cb')::date = today) cb_today,
      (select count(*) from held h where h.employee_id = e.id and (h.data ->> 'cb') ~ '^\d{4}-\d{2}-\d{2}$' and (h.data ->> 'cb')::date < today) cb_overdue,
      (select round(extract(epoch from now() - min(h.assigned_at)) / 3600.0, 1) from held h where h.employee_id = e.id and not h.touched) oldest_untouched_h,
      (select count(*) from public._lead_calls(array[e.id], tt, tt + interval '1 day')) calls_today,
      (select count(*) filter (where x.contact) from public._lead_calls(array[e.id], tt, tt + interval '1 day') x) contacts_today,
      (select count(distinct x.round_id) from public._lead_calls(array[e.id], tt, tt + interval '1 day') x) leads_called_today,
      (select count(*) from sales s where s.employee_id = e.id and s.created_at >= tt) orders_today,
      (select coalesce(sum(s.total), 0) from sales s where s.employee_id = e.id and s.created_at >= tt) sales_today,
      (select max(c.at) from public._lead_calls(array[e.id], tt, tt + interval '1 day') c) last_call_at,
      -- ช่วงที่เลือก
      (select count(distinct (c.at at time zone 'Asia/Bangkok')::date) from calls c where c.employee_id = e.id) days,
      (select count(*) from calls c where c.employee_id = e.id) calls,
      (select count(distinct c.round_id) from calls c where c.employee_id = e.id) leads_called,
      (select count(*) from calls c where c.employee_id = e.id and c.contact) contacts,
      (select count(distinct c.round_id) from calls c where c.employee_id = e.id and c.contact) leads_contacted,
      (select count(*) from sales s where s.employee_id = e.id and s.created_at >= t0 and s.created_at < t1) orders,
      (select count(distinct s.round_id) from sales s where s.employee_id = e.id and s.created_at >= t0 and s.created_at < t1) leads_sold,
      (select count(*) from sales s where s.employee_id = e.id and s.created_at >= t0 and s.created_at < t1 and s.promo) promo_orders,
      (select coalesce(sum(s.units), 0) from sales s where s.employee_id = e.id and s.created_at >= t0 and s.created_at < t1) units,
      (select coalesce(sum(s.total), 0) from sales s where s.employee_id = e.id and s.created_at >= t0 and s.created_at < t1) sales,
      (select coalesce(sum(s.discount), 0) from sales s where s.employee_id = e.id and s.created_at >= t0 and s.created_at < t1) discount,
      -- กลุ่มลีดที่ได้รับในช่วงนี้ (ติดตามถึงตอนนี้)
      (select count(*) from coh where coh.employee_id = e.id) assigned,
      (select count(*) from coh where coh.employee_id = e.id and coh.first_at is not null) c_called,
      (select count(*) from coh where coh.employee_id = e.id and coh.contacted) c_contacted,
      (select count(*) from coh where coh.employee_id = e.id and coh.sold) c_sold,
      (select percentile_cont(0.5) within group (order by extract(epoch from coh.first_at - coh.assigned_at) / 60.0) from coh where coh.employee_id = e.id and coh.first_at is not null) fc_med_min,
      (select round(100.0 * count(*) filter (where coh.first_at - coh.assigned_at <= interval '1 hour') / nullif(count(*), 0), 1) from coh where coh.employee_id = e.id and coh.first_at is not null) fc_1h_pct,
      (select round(100.0 * count(*) filter (where (coh.first_at at time zone 'Asia/Bangkok')::date = (coh.assigned_at at time zone 'Asia/Bangkok')::date) / nullif(count(*), 0), 1) from coh where coh.employee_id = e.id and coh.first_at is not null) fc_sameday_pct,
      (select round(avg(coh.n_calls), 2) from coh where coh.employee_id = e.id and coh.n_calls > 0) attempts,
      (select percentile_cont(0.5) within group (order by g.h) from gaps g where g.employee_id = e.id and g.h is not null) recall_gap_h,
      (select count(*) from cbs where cbs.employee_id = e.id) cb_due,
      (select count(*) from cbs where cbs.employee_id = e.id and cbs.kept) cb_kept,
      (select round(100.0 * b.returned / nullif(b.orders, 0), 2) from public.bc_returns b where b.employee_id = e.id and b.month <= p_to order by b.month desc limit 1) return_rate
    from unnest(p_emps) e(id))
  select coalesce(jsonb_object_agg(per.emp, to_jsonb(per) - 'emp' || jsonb_build_object(
      'contact_rate', round(100.0 * per.contacts / nullif(per.calls, 0), 1),
      'conv', round(100.0 * least(per.leads_sold, per.leads_contacted) / nullif(per.leads_contacted, 0), 1),
      'close_rate', round(100.0 * per.c_sold / nullif(per.assigned, 0), 1),
      'call_cover', round(100.0 * per.c_called / nullif(per.assigned, 0), 1),
      'calls_per_day', round(per.calls::numeric / nullif(per.days, 0), 1),
      'orders_per_day', round(per.orders::numeric / nullif(per.days, 0), 2),
      'aov', round(per.sales / nullif(per.orders, 0), 0),
      'upt', round(per.units / nullif(per.orders, 0), 2),
      'promo_share', round(100.0 * per.promo_orders / nullif(per.orders, 0), 1),
      'cb_kept_pct', round(100.0 * per.cb_kept / nullif(per.cb_due, 0), 1),
      'fc_med_min', round(per.fc_med_min::numeric, 0), 'recall_gap_h', round(per.recall_gap_h::numeric, 1))), '{}'::jsonb) into res from per;
  return res;
end; $$;

-- รายละเอียดของคนเดียว: ผลการโทร รายชั่วโมง รายวัน สินค้า โปร อายุลีดในมือ เวลาโทรแรก ลีดที่ยังไม่โทร นัดเลย
create or replace function public._lead_detail(p_emp uuid, p_from date, p_to date, p_baht boolean)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t0 timestamptz := (p_from::timestamp at time zone 'Asia/Bangkok'); t1 timestamptz := ((p_to + 1)::timestamp at time zone 'Asia/Bangkok'); today date := public._bkk_today();
begin
  return (with calls as (select * from public._lead_calls(array[p_emp], t0, t1)),
  sales as (select s.* from public.lead_sales s where s.deleted_at is null and s.employee_id = p_emp and s.created_at >= t0 and s.created_at < t1)
  select jsonb_build_object(
    'outcomes', coalesce((select jsonb_agg(jsonb_build_object('label', x.outcome, 'n', x.n, 'color', o.color, 'contact', x.contact, 'sold', x.sold) order by x.n desc)
      from (select c.outcome, bool_or(c.contact) contact, bool_or(c.sold) sold, count(*) n from calls c group by c.outcome) x
      left join public.lead_field_options o on o.field_key = 'last' and o.label = x.outcome), '[]'::jsonb),
    'hours', coalesce((select jsonb_agg(jsonb_build_object('h', h, 'calls', n, 'contacts', k, 'sold', s) order by h) from (
      select extract(hour from c.at at time zone 'Asia/Bangkok')::int h, count(*) n, count(*) filter (where c.contact) k, count(*) filter (where c.sold) s from calls c group by 1) z), '[]'::jsonb),
    'days', coalesce((select jsonb_agg(jsonb_build_object('d', d, 'calls', coalesce(c.n, 0), 'contacts', coalesce(c.k, 0), 'leads', coalesce(c.l, 0), 'orders', coalesce(s.n, 0),
        'sales', case when p_baht then coalesce(s.amt, 0) end) order by d)
      from generate_series(p_from, p_to, interval '1 day') g(d0) cross join lateral (select g.d0::date d) dd
      left join (select (c.at at time zone 'Asia/Bangkok')::date d, count(*) n, count(*) filter (where c.contact) k, count(distinct c.round_id) l from calls c group by 1) c using (d)
      left join (select (s.created_at at time zone 'Asia/Bangkok')::date d, count(*) n, sum(s.total) amt from sales s group by 1) s using (d)), '[]'::jsonb),
    'products', coalesce((select jsonb_agg(jsonb_build_object('sku', sku, 'name', name, 'units', u, 'orders', o, 'sales', case when p_baht then amt end) order by u desc) from (
      select i ->> 'sku' sku, max(i ->> 'name') name, sum((i ->> 'qty')::numeric) u, count(distinct s.id) o, sum((i ->> 'qty')::numeric * (i ->> 'price')::numeric) amt
      from sales s cross join jsonb_array_elements(s.items) i where not coalesce((i ->> 'gift')::boolean, false) group by 1 order by 3 desc limit 15) z), '[]'::jsonb),
    'promos', coalesce((select jsonb_agg(jsonb_build_object('promo_id', pid, 'name', p.name, 'kind', p.kind, 'orders', o, 'sales', case when p_baht then amt end, 'discount', case when p_baht then dis end) order by o desc)
      from (select unnest(s.promo_ids) pid, count(*) o, sum(s.total) amt, sum(s.discount) dis from sales s group by 1) z join public.promotions p on p.id = z.pid), '[]'::jsonb),
    'age', (select jsonb_build_object('d0', count(*) filter (where r.assigned_at >= now() - interval '1 day'),
        'd1_3', count(*) filter (where r.assigned_at < now() - interval '1 day' and r.assigned_at >= now() - interval '3 days'),
        'd4_7', count(*) filter (where r.assigned_at < now() - interval '3 days' and r.assigned_at >= now() - interval '7 days'),
        'd8', count(*) filter (where r.assigned_at < now() - interval '7 days'))
      from public.lead_rounds r where r.employee_id = p_emp and r.status = 'assigned'),
    'first_call', (select jsonb_build_object('m30', count(*) filter (where m <= 30), 'h1', count(*) filter (where m > 30 and m <= 60), 'h4', count(*) filter (where m > 60 and m <= 240),
        'd1', count(*) filter (where m > 240 and m <= 1440), 'd1p', count(*) filter (where m > 1440), 'never', count(*) filter (where m is null))
      from (select extract(epoch from (select min(ev.at) from public.lead_events ev where ev.round_id = r.id and ev.kind = 'update' and coalesce(ev.detail -> 'values' ->> 'last', '') <> '') - r.assigned_at) / 60.0 m
        from public.lead_rounds r where r.employee_id = p_emp and r.assigned_at >= t0 and r.assigned_at < t1) f),
    'attempts', coalesce((select jsonb_agg(jsonb_build_object('n', n, 'leads', k, 'contact', kc) order by n) from (
      select least(x.n, 5) n, count(*) k, count(*) filter (where x.contacted) kc from (select c.round_id, count(*) n, bool_or(c.contact) contacted from calls c group by 1) x group by 1) z), '[]'::jsonb),
    'untouched', coalesce((select jsonb_agg(jsonb_build_object('round_id', r.id, 'order_no', l.order_no, 'product', l.data ->> 'p', 'assigned_at', r.assigned_at, 'round_no', r.round_no) order by r.assigned_at)
      from (select * from public.lead_rounds r where r.employee_id = p_emp and r.status = 'assigned'
              and not exists (select 1 from public.lead_events ev where ev.round_id = r.id and ev.kind = 'update' and coalesce(ev.detail -> 'values' ->> 'last', '') <> '')
            order by r.assigned_at limit 10) r join public.leads l on l.id = r.lead_id), '[]'::jsonb),
    'cb_overdue', coalesce((select jsonb_agg(jsonb_build_object('round_id', r.id, 'order_no', l.order_no, 'product', l.data ->> 'p', 'cb', r.data ->> 'cb', 'last', r.data ->> 'last') order by r.data ->> 'cb')
      from (select * from public.lead_rounds r where r.employee_id = p_emp and r.status = 'assigned' and (r.data ->> 'cb') ~ '^\d{4}-\d{2}-\d{2}$' and (r.data ->> 'cb')::date <= today
            order by r.data ->> 'cb' limit 10) r join public.leads l on l.id = r.lead_id), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('at', c.at, 'outcome', c.outcome, 'contact', c.contact, 'sold', c.sold, 'order_no', l.order_no, 'product', l.data ->> 'p') order by c.at desc)
      from (select * from public._lead_calls(array[p_emp], (today::timestamp at time zone 'Asia/Bangkok'), now() + interval '1 minute') order by at desc limit 12) c
      join public.lead_rounds r on r.id = c.round_id join public.leads l on l.id = r.lead_id), '[]'::jsonb)));
end; $$;

-- ค่ากลางทีม + อันดับของฉัน (ไม่มียอดเงินของคนอื่น)
create or replace function public._lead_team_cmp(p_all jsonb, p_me uuid)
returns jsonb language sql stable set search_path = public as $$
  with k(key, hi) as (values ('calls_per_day', true), ('contact_rate', true), ('conv', true), ('close_rate', true), ('call_cover', true), ('orders_per_day', true),
      ('fc_med_min', false), ('fc_1h_pct', true), ('attempts', true), ('recall_gap_h', false), ('cb_kept_pct', true), ('upt', true), ('promo_share', true),
      ('untouched', false), ('cb_overdue', false), ('calls_today', true), ('orders_today', true), ('orders', true), ('calls', true), ('return_rate', false), ('leads_called_today', true)),
  v as (select k.key, k.hi, (e.value ->> k.key)::numeric val, e.key::uuid emp from k cross join jsonb_each(p_all) e where e.value ->> k.key is not null)
  select jsonb_build_object('n', (select count(*) from jsonb_object_keys(p_all)),
    'median', coalesce((select jsonb_object_agg(key, round(m::numeric, 2)) from (select key, percentile_cont(0.5) within group (order by val) m from v group by key) z), '{}'),
    'top', coalesce((select jsonb_object_agg(key, round(m::numeric, 2)) from (select key, case when bool_and(hi) then percentile_cont(0.75) within group (order by val) else percentile_cont(0.25) within group (order by val) end m from v group by key) z), '{}'),
    'rank', coalesce((select jsonb_object_agg(a.key, (select count(*) + 1 from v b where b.key = a.key and case when a.hi then b.val > a.val else b.val < a.val end)) from v a where a.emp = p_me), '{}'),
    'ranked', coalesce((select jsonb_object_agg(key, n) from (select key, count(*) n from v group by key) z), '{}'))
$$;

-- พนักงาน: ของฉัน (ช่วงที่เลือก + ตอนนี้) เทียบทีม
create or replace function public.my_lead_stats(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); tm text; emps uuid[]; allx jsonb;
begin
  if me is null then raise exception 'สำหรับพนักงานเท่านั้น'; end if;
  if p_to < p_from or p_to - p_from > 120 then raise exception 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 120 วัน)'; end if;
  select team into tm from public.employees where id = me;
  select array_agg(e.id) into emps from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active where e.team = tm;
  emps := coalesce(emps, '{}') || me;
  allx := public._lead_stats(array(select distinct unnest(emps)), p_from, p_to);
  return jsonb_build_object('me', allx -> me::text, 'detail', public._lead_detail(me, p_from, p_to, true), 'team', public._lead_team_cmp(allx, me), 'team_code', tm, 'at', now());
end; $$;

-- หัวหน้า: รายคน (เปิดจากตาราง)
create or replace function public.lead_stats_person(p_emp uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare tm text; emps uuid[]; allx jsonb;
begin
  if not public._lead_internal() then raise exception 'ไม่มีสิทธิ์ดูสถิติลีดรายคน'; end if;
  if p_to < p_from or p_to - p_from > 120 then raise exception 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 120 วัน)'; end if;
  select team into tm from public.employees where id = p_emp;
  select array_agg(e.id) into emps from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active where e.team = tm;
  emps := coalesce(emps, '{}') || p_emp;
  allx := public._lead_stats(array(select distinct unnest(emps)), p_from, p_to);
  return jsonb_build_object('me', allx -> p_emp::text, 'detail', public._lead_detail(p_emp, p_from, p_to, true), 'team', public._lead_team_cmp(allx, p_emp), 'team_code', tm, 'at', now(),
    'person', (select jsonb_build_object('emp_code', e.emp_code, 'nickname', e.nickname, 'team', e.team) from public.employees e where e.id = p_emp));
end; $$;

-- หัวหน้า: ทั้งทีม (ตารางรายคน)
create or replace function public.lead_stats_team(p_team text, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare emps uuid[]; allx jsonb;
begin
  if not public._lead_internal() then raise exception 'ไม่มีสิทธิ์ดูสถิติลีด'; end if;
  if p_to < p_from or p_to - p_from > 120 then raise exception 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 120 วัน)'; end if;
  select array_agg(e.id) into emps from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active where (p_team is null or p_team = '' or e.team = p_team) and e.team is not null;
  if emps is null then return jsonb_build_object('rows', '[]'::jsonb, 'at', now()); end if;
  allx := public._lead_stats(emps, p_from, p_to);
  return jsonb_build_object('at', now(), 'rows', coalesce((select jsonb_agg((allx -> e.id::text) || jsonb_build_object('employee_id', e.id, 'emp_code', e.emp_code, 'nickname', e.nickname, 'team', e.team) order by e.emp_code)
    from public.employees e where e.id = any(emps)), '[]'::jsonb));
end; $$;

revoke all on function public._promo_ctx(uuid), public._promo_like(text, jsonb), public._promo_check(public.promotions, jsonb, text), public._sale_note2(text, uuid, jsonb, jsonb, text, numeric),
  public._lead_calls(uuid[], timestamptz, timestamptz), public._lead_stats(uuid[], date, date), public._lead_detail(uuid, date, date, boolean), public._lead_team_cmp(jsonb, uuid) from public, anon;
grant execute on function public.promo_save(jsonb), public.promo_delete(uuid), public.promo_list(boolean), public.promo_for_round(uuid, text), public.lead_sale_save(uuid, jsonb),
  public.lead_sales_of(uuid), public.promo_report(date, date), public.my_lead_stats(date, date), public.lead_stats_person(uuid, date, date), public.lead_stats_team(text, date, date) to authenticated;

-- สต็อกส่งหมวดสินค้าด้วย (ใช้กรองสินค้าที่ร่วมโปรตามหมวด)
create or replace function public._stock_json(s public.product_stock)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('sku', s.sku, 'name', s.name, 'image', s.image_url, 'available', s.available, 'on_hand', s.on_hand,
    'locked', s.locked, 'pending', s.pending_orders, 'days_left', s.days_left, 'sales_7', s.sales_7, 'sales_30', s.sales_30,
    'incoming', s.incoming, 'status', public._stock_status(s), 'in_latest', s.in_latest, 'updated_at', s.updated_at, 'category', s.category)
$$;

-- ----- migration 20270106_duel_propose -----
-- ===== v1.31.2: เสนอท้าดวล (ผู้ดูแล/หัวหน้าเป็นผู้จัดคู่ ไม่ได้เป็นผู้เล่น) =====
-- คู่ดวล 5 แบบ: person คนกับคน · team ทีมกับทีม · p_team คนกับค่าเฉลี่ยทีม · team_co ทีม(เฉลี่ย)กับค่าเฉลี่ยบริษัท · group หลายคนแข่งกัน
-- โหมด: challenge = พนักงานท้ากันเอง (เดิม) · optional = ผู้ดูแลเสนอ ผู้ถูกเชิญกดรับ/ปฏิเสธได้ · mandatory = ผู้ดูแลตั้งเป็นดวลบังคับ เริ่มทันที
-- ตัววัดไม่มีหน่วยเงินบาท (พนักงานไม่เห็นยอดเงินของคนอื่น) · ตัววัดใหม่: lead_calls (จำนวนครั้งที่โทร), promo_orders (ออเดอร์ที่ใช้โปร)

alter table public.duels drop constraint if exists duels_kind_check;
alter table public.duels add constraint duels_kind_check check (kind in ('person', 'team', 'p_team', 'team_co', 'group'));
alter table public.duels drop constraint if exists duels_status_check;
alter table public.duels add constraint duels_status_check check (status in ('review', 'pending', 'active', 'declined', 'cancelled', 'done'));
alter table public.duels add column if not exists mode text not null default 'challenge';
alter table public.duels add column if not exists proposed boolean not null default false;
alter table public.duels add column if not exists members uuid[] not null default '{}';
alter table public.duels add column if not exists accepts jsonb not null default '{}'::jsonb;
alter table public.duels add column if not exists results jsonb;
alter table public.duels drop constraint if exists duels_mode_check;
alter table public.duels add constraint duels_mode_check check (mode in ('challenge', 'optional', 'mandatory'));

-- พนักงานที่ทำงานอยู่ของทีม ('*' = ทุกทีม)
create or replace function public._duel_team(p_team text) returns uuid[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(e.id), '{}') from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active
  where e.team is not null and (p_team = '*' or e.team = p_team)
$$;

-- ค่าของกลุ่มคน (รวมกัน) ตามตัววัด
drop function if exists public._duel_avg(uuid[], text, date, date, text);  -- รุ่น 5 ตัว (20270127) ทำให้เรียกแบบ 4 ตัวกำกวมตอนรันซ้ำ
drop function if exists public._duel_value(uuid[], text, date, date, text);
create or replace function public._duel_value(p_emps uuid[], p_metric text, p_from date, p_to date)
returns numeric language plpgsql stable security definer set search_path = public as $$
declare t0 timestamptz := (p_from::timestamp at time zone 'Asia/Bangkok'); t1 timestamptz := ((least(p_to, public._bkk_today()) + 1)::timestamp at time zone 'Asia/Bangkok');
begin
  if p_metric = 'lead_calls' then return (select count(*) from public._lead_calls(p_emps, t0, t1)); end if;
  if p_metric = 'promo_orders' then
    return (select count(*) from public.lead_sales s where s.deleted_at is null and s.employee_id = any(p_emps)
              and cardinality(s.promo_ids) > 0 and s.created_at >= t0 and s.created_at < t1);
  end if;
  return public._mission_value(p_emps, p_metric, p_from, p_to);
end; $$;

-- ค่าเฉลี่ยต่อคน (นับเฉพาะคนที่มีค่า)
create or replace function public._duel_avg(p_emps uuid[], p_metric text, p_from date, p_to date)
returns numeric language sql stable security definer set search_path = public as $$
  select round(avg(v), 2) from (select public._duel_value(array[x], p_metric, p_from, p_to) v from unnest(p_emps) x) q where v is not null
$$;

-- คำนวณผลดวล: {a, b} หรือ {results: [{id, name, team, value}]} สำหรับแบบกลุ่ม
create or replace function public._duel_eval(d public.duels)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if d.kind = 'group' then
    return jsonb_build_object('results', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.nickname, 'team', e.team,
        'value', public._duel_value(array[e.id], d.metric, d.d_from, d.d_to)) order by e.nickname)
      from public.employees e where e.id = any(d.members)), '[]'::jsonb));
  end if;
  return jsonb_build_object(
    'a', case d.kind when 'person' then public._duel_value(array[d.a_emp], d.metric, d.d_from, d.d_to)
                     when 'p_team' then public._duel_value(array[d.a_emp], d.metric, d.d_from, d.d_to)
                     when 'team' then public._duel_value(public._duel_side(d, 'a'), d.metric, d.d_from, d.d_to)
                     when 'team_co' then public._duel_avg(public._duel_team(d.a_team), d.metric, d.d_from, d.d_to) end,
    'b', case d.kind when 'person' then public._duel_value(array[d.b_emp], d.metric, d.d_from, d.d_to)
                     when 'p_team' then public._duel_avg(array_remove(public._duel_team(d.b_team), d.a_emp), d.metric, d.d_from, d.d_to)
                     when 'team' then public._duel_value(public._duel_side(d, 'b'), d.metric, d.d_from, d.d_to)
                     when 'team_co' then public._duel_avg(public._duel_team('*'), d.metric, d.d_from, d.d_to) end);
end; $$;

-- ชื่อคู่ดวลสำหรับแสดง
create or replace function public._duel_title(d public.duels) returns text language sql stable security definer set search_path = public as $$
  select case d.kind
    when 'person' then (select nickname from public.employees where id = d.a_emp) || ' ปะทะ ' || (select nickname from public.employees where id = d.b_emp)
    when 'team' then 'ทีม ' || d.a_team || ' ปะทะ ทีม ' || d.b_team
    when 'p_team' then (select nickname from public.employees where id = d.a_emp) || ' ปะทะ ค่าเฉลี่ยทีม ' || d.b_team
    when 'team_co' then 'ทีม ' || d.a_team || ' (เฉลี่ยต่อคน) ปะทะ ค่าเฉลี่ยทั้งบริษัท'
    else 'ดวลกลุ่ม ' || cardinality(d.members) || ' คน' end
$$;

-- ผู้ที่ต้องกดรับ (เฉพาะดวลที่ผู้ดูแลเสนอแบบรับ/ปฏิเสธได้)
create or replace function public._duel_invitees(d public.duels) returns uuid[] language sql stable as $$
  select case when not d.proposed or d.mode <> 'optional' then '{}'::uuid[]
    when d.kind = 'person' then array[d.a_emp, d.b_emp] when d.kind = 'p_team' then array[d.a_emp]
    when d.kind = 'group' then d.members else '{}'::uuid[] end
$$;

-- ผู้ดูแล/หัวหน้าเสนอท้าดวล
create or replace function public.duel_propose(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare cfg jsonb := public._setting('arena') -> 'duels'; k text := coalesce(p ->> 'kind', 'person'); m text := p ->> 'metric';
  md text := coalesce(nullif(p ->> 'mode', ''), 'optional');
  f date := coalesce(nullif(p ->> 'd_from', '')::date, public._bkk_today()); t date := coalesce(nullif(p ->> 'd_to', '')::date, public._bkk_today());
  ae uuid := nullif(p ->> 'a_emp', '')::uuid; be uuid := nullif(p ->> 'b_emp', '')::uuid; at text := nullif(p ->> 'a_team', ''); bt text := nullif(p ->> 'b_team', '');
  mem uuid[] := coalesce((select array_agg(distinct x::uuid) from jsonb_array_elements_text(coalesce(p -> 'members', '[]'::jsonb)) x), '{}');
  ok_emp uuid[] := public._duel_team('*'); v_id uuid; d public.duels; st text;
begin
  if not (public.has_perm('manageUsers') or public.has_perm('assignMissions')) then raise exception 'เสนอท้าดวลได้เฉพาะผู้ดูแลและหัวหน้า'; end if;
  if not coalesce((cfg ->> 'enabled')::boolean, true) then raise exception 'ปิดการท้าดวลอยู่'; end if;
  if m is null or m not in ('orders', 'pct_target', 'conversion', 'answered', 'called', 'lead_calls', 'lead_called', 'lead_sold', 'lead_close', 'promo_orders', 'days_hit', 'callbacks') then
    raise exception 'ตัววัดนี้ใช้ท้าดวลไม่ได้'; end if;
  if md not in ('optional', 'mandatory') then raise exception 'เลือกว่าให้รับ/ปฏิเสธได้ หรือเป็นดวลบังคับ'; end if;
  if t < f or f < public._bkk_today() - 31 or t - f + 1 > 62 then raise exception 'ช่วงวันไม่ถูกต้อง (ไม่เกิน 62 วัน)'; end if;
  if k = 'person' then
    if ae is null or be is null or ae = be or not (ae = any(ok_emp) and be = any(ok_emp)) then raise exception 'เลือกพนักงาน 2 คนที่ต่างกัน'; end if;
  elsif k = 'team' then
    if at is null or bt is null or at = bt or cardinality(public._duel_team(at)) = 0 or cardinality(public._duel_team(bt)) = 0 then raise exception 'เลือก 2 ทีมที่ต่างกัน'; end if;
  elsif k = 'p_team' then
    if ae is null or not ae = any(ok_emp) then raise exception 'เลือกพนักงาน'; end if;
    bt := coalesce(bt, (select team from public.employees where id = ae));
    if cardinality(array_remove(public._duel_team(bt), ae)) = 0 then raise exception 'ทีมที่เทียบต้องมีคนอื่นอย่างน้อย 1 คน'; end if;
  elsif k = 'team_co' then
    if at is null or cardinality(public._duel_team(at)) = 0 then raise exception 'เลือกทีม'; end if;
    bt := '*';
  elsif k = 'group' then
    if cardinality(mem) < 3 or exists (select 1 from unnest(mem) x where not x = any(ok_emp)) then raise exception 'ดวลกลุ่มต้องเลือกพนักงานอย่างน้อย 3 คน'; end if;
  else raise exception 'รูปแบบคู่ดวลไม่ถูกต้อง'; end if;
  st := case when md = 'mandatory' or k in ('team', 'team_co') then 'active' else 'pending' end;
  insert into public.duels (kind, a_emp, b_emp, a_team, b_team, members, metric, d_from, d_to, note, status, exp, mode, proposed)
  values (k, case when k in ('person', 'p_team') then ae end, case when k = 'person' then be end,
          case when k in ('team', 'team_co') then at end, case when k in ('team', 'p_team', 'team_co') then bt end,
          case when k = 'group' then mem else '{}' end, m, f, t, left(nullif(trim(coalesce(p ->> 'note', '')), ''), 160), st,
          greatest(0, least(1000, coalesce(nullif(p ->> 'exp', '')::int, (cfg ->> 'exp')::int, 30))),
          case when k in ('team', 'team_co') then 'mandatory' else md end, true)
  returning * into d;
  insert into public.team_feed (team, kind, body)
  values ('*', 'duel_new', jsonb_build_object('duel', d.id, 'proposed', true, 'kind', k, 'metric', m, 'title', public._duel_title(d), 'mode', d.mode));
  return d.id;
end; $$;

-- พนักงานท้ากันเอง (เดิม) · ผู้ดูแล/หัวหน้าไม่เป็นผู้เล่น · ถ้าเปิด "ดวลของพนักงานต้องอนุมัติ" จะรอผู้ดูแลอนุมัติก่อนส่งถึงคู่ดวล
create or replace function public.duel_create(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); cfg jsonb := public._setting('arena') -> 'duels'; v_id uuid; k text := coalesce(p ->> 'kind', 'person');
  f date := coalesce(nullif(p ->> 'd_from', '')::date, public._bkk_today()); t date := coalesce(nullif(p ->> 'd_to', '')::date, public._bkk_today()); m text := p ->> 'metric';
begin
  if not public._arena_viewer() or not coalesce((cfg ->> 'enabled')::boolean, true) then raise exception 'ปิดการท้าดวลอยู่'; end if;
  if k <> 'person' then return public.duel_propose(p || jsonb_build_object('mode', 'mandatory')); end if;
  if not (cfg -> 'metrics') ? m then raise exception 'ตัววัดนี้ใช้ท้าดวลไม่ได้'; end if;
  if f < public._bkk_today() or t < f or t - f + 1 > coalesce((cfg ->> 'max_days')::int, 7) then raise exception 'ช่วงวันไม่ถูกต้อง (ไม่เกิน % วัน เริ่มวันนี้หรือหลังจากนี้)', coalesce((cfg ->> 'max_days')::int, 7); end if;
  if public.has_perm('manageUsers') or public.has_perm('assignMissions') then raise exception 'ผู้ดูแลและหัวหน้าใช้ "เสนอท้าดวล" เพื่อจัดคู่ให้พนักงานแทน'; end if;
  if me is null then raise exception 'ท้าดวลรายคนได้เฉพาะบัญชีพนักงาน'; end if;
  if public._view_as_target() is not null then raise exception 'โหมดดูอย่างเดียว'; end if;
  if (p ->> 'b_emp')::uuid = me or not exists (select 1 from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active where e.id = (p ->> 'b_emp')::uuid and e.team is not null) then raise exception 'เลือกคู่ดวล'; end if;
  if (select count(*) from public.duels where status in ('review', 'pending', 'active') and kind = 'person' and not proposed and (a_emp = me or b_emp = me)) >= coalesce((cfg ->> 'max_open')::int, 3) then
    raise exception 'มีดวลที่ยังไม่จบครบ % รายการแล้ว', coalesce((cfg ->> 'max_open')::int, 3); end if;
  insert into public.duels (kind, a_emp, b_emp, metric, d_from, d_to, note, exp, status)
  values ('person', me, (p ->> 'b_emp')::uuid, m, f, t, left(nullif(trim(coalesce(p ->> 'note', '')), ''), 120), coalesce((cfg ->> 'exp')::int, 30),
          case when coalesce((cfg ->> 'approve_staff')::boolean, false) then 'review' else 'pending' end) returning id into v_id;
  if not coalesce((cfg ->> 'approve_staff')::boolean, false) then
    insert into public.team_feed (team, employee_id, kind, body) select e.team, me, 'duel_new', jsonb_build_object('duel', v_id, 'to', p ->> 'b_emp', 'metric', m) from public.employees e where e.id = me;
  end if;
  return v_id;
end; $$;

-- ผู้ดูแลอนุมัติ/ไม่อนุมัติดวลที่พนักงานท้ากัน
create or replace function public.duel_review(p_id uuid, p_ok boolean)
returns void language plpgsql security definer set search_path = public as $$
declare d public.duels;
begin
  if not (public.has_perm('manageUsers') or public.has_perm('assignMissions')) then raise exception 'ไม่มีสิทธิ์'; end if;
  update public.duels set status = case when p_ok then 'pending' else 'declined' end where id = p_id and status = 'review' returning * into d;
  if not found then raise exception 'ดวลนี้ไม่ได้รออนุมัติ'; end if;
  if p_ok then
    insert into public.team_feed (team, employee_id, kind, body) select e.team, d.a_emp, 'duel_new', jsonb_build_object('duel', d.id, 'to', d.b_emp, 'metric', d.metric) from public.employees e where e.id = d.a_emp;
  end if;
end; $$;

-- ผู้ดูแลยกเลิกดวลที่ยังไม่จบ
create or replace function public.duel_cancel(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (public.has_perm('manageUsers') or public.has_perm('assignMissions')) then raise exception 'ไม่มีสิทธิ์'; end if;
  update public.duels set status = 'cancelled' where id = p_id and status in ('review', 'pending', 'active');
  if not found then raise exception 'ยกเลิกดวลนี้ไม่ได้'; end if;
end; $$;

-- ตอบคำท้า: ดวลระหว่างพนักงาน (เดิม) และดวลที่ผู้ดูแลเสนอแบบรับ/ปฏิเสธได้
create or replace function public.duel_respond(p_id uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); d public.duels; inv uuid[]; yes uuid[];
begin
  if public._view_as_target() is not null then raise exception 'โหมดดูอย่างเดียว'; end if;
  select * into d from public.duels where id = p_id for update;
  if d.proposed then
    inv := public._duel_invitees(d);
    if d.status <> 'pending' or me is null or not me = any(inv) then raise exception 'ตอบคำท้านี้ไม่ได้'; end if;
    d.accepts := d.accepts || jsonb_build_object(me::text, p_accept);
    yes := array(select x from unnest(inv) x where (d.accepts ->> x::text)::boolean);
    if d.kind = 'group' then
      if not exists (select 1 from unnest(inv) x where not d.accepts ? x::text) then
        update public.duels set accepts = d.accepts, members = yes, status = case when cardinality(yes) >= 2 then 'active' else 'declined' end where id = p_id;
      else update public.duels set accepts = d.accepts where id = p_id; end if;
    elsif not p_accept then update public.duels set accepts = d.accepts, status = 'declined' where id = p_id;
    else update public.duels set accepts = d.accepts, status = case when cardinality(yes) = cardinality(inv) then 'active' else 'pending' end where id = p_id;
    end if;
    return;
  end if;
  update public.duels set status = case when p_accept then 'active' else 'declined' end where id = p_id and b_emp = me and status = 'pending';
  if not found then
    update public.duels set status = 'cancelled' where id = p_id and a_emp = me and status in ('pending', 'review') and not p_accept;
    if not found then raise exception 'ตอบคำท้านี้ไม่ได้'; end if;
  end if;
end; $$;

create or replace function public.arena_duels()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); my_team text := (select team from public.employees where id = public.my_employee());
  mgr boolean := public.has_perm('manageUsers') or public.has_perm('assignMissions');
begin
  if not public._arena_viewer() then raise exception 'ไม่มีสิทธิ์'; end if;
  return coalesce((select jsonb_agg(x.j order by (x.status in ('review', 'pending', 'active')) desc, x.created_at desc) from (
    select d.status, d.created_at, jsonb_build_object('id', d.id, 'kind', d.kind, 'mode', d.mode, 'proposed', d.proposed, 'metric', d.metric, 'd_from', d.d_from, 'd_to', d.d_to,
      'note', d.note, 'status', d.status, 'exp', d.exp, 'title', public._duel_title(d),
      'a_name', case d.kind when 'team' then 'ทีม ' || d.a_team when 'team_co' then 'ทีม ' || d.a_team || ' (เฉลี่ย)' else ea.nickname end,
      'a_team', coalesce(ea.team, d.a_team),
      'b_name', case d.kind when 'team' then 'ทีม ' || d.b_team when 'team_co' then 'ค่าเฉลี่ยบริษัท' when 'p_team' then 'ค่าเฉลี่ยทีม ' || d.b_team else eb.nickname end,
      'b_team', case when d.kind = 'team_co' then null else coalesce(eb.team, d.b_team) end,
      'a_value', case when d.status = 'done' then d.a_value when d.status = 'active' and d.d_from <= public._bkk_today() and d.kind <> 'group' then (ev ->> 'a')::numeric end,
      'b_value', case when d.status = 'done' then d.b_value when d.status = 'active' and d.d_from <= public._bkk_today() and d.kind <> 'group' then (ev ->> 'b')::numeric end,
      'results', case when d.kind <> 'group' then null when d.status = 'done' then d.results
        else (select jsonb_agg(r || jsonb_build_object('value', case when d.status = 'active' and d.d_from <= public._bkk_today() then r -> 'value' end,
                     'answer', d.accepts -> (r ->> 'id'))) from jsonb_array_elements(ev -> 'results') r) end,
      'invited', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'name', e.nickname, 'answer', d.accepts -> e.id::text)), '[]'::jsonb)
                  from public.employees e where e.id = any(public._duel_invitees(d))),
      'need_reply', d.status = 'pending' and me is not null and me = any(public._duel_invitees(d)) and not d.accepts ? me::text,
      'can_manage', mgr,
      'winner', d.winner,
      'me', case when d.a_emp = me then 'a' when d.b_emp = me then 'b' when me = any(d.members) then 'g'
        when d.kind in ('team', 'team_co') and my_team = d.a_team then 'a'
        when d.kind in ('team', 'p_team') and my_team = d.b_team then 'b' end,
      'created_at', d.created_at) j
    from public.duels d left join public.employees ea on ea.id = d.a_emp left join public.employees eb on eb.id = d.b_emp
      cross join lateral (select case when d.status = 'active' and d.d_from <= public._bkk_today() or (d.kind = 'group' and d.status <> 'done') then public._duel_eval(d) end ev) e2
    where (d.status in ('pending', 'active') or (d.status = 'done' and d.settled_at > now() - interval '14 days')
           or (d.status = 'review' and (mgr or d.a_emp = me)))) x), '[]'::jsonb);
end; $$;

-- ตัดสินดวล · ผู้ชนะได้ EXP: คน = คนนั้น · ทีม/ทีมเทียบบริษัท = ทุกคนในทีม · ถ้าค่าเฉลี่ยเป็นฝ่ายชนะ ไม่มีใครได้ · กลุ่ม = คนที่ได้อันดับ 1 คนเดียว
create or replace function public.duel_settle()
returns int language plpgsql security definer set search_path = public as $$
declare d public.duels; ev jsonb; a numeric; b numeric; w text; n int := 0; t date := public._bkk_today(); win uuid[]; top numeric; wname text;
begin
  perform public._game_guard();
  update public.duels set status = 'cancelled' where status in ('pending', 'review') and d_to < t;
  for d in select * from public.duels where status = 'active' and d_to < t loop
    ev := public._duel_eval(d); win := '{}'; a := null; b := null; wname := null;
    if d.kind = 'group' then
      select max((r ->> 'value')::numeric) into top from jsonb_array_elements(ev -> 'results') r;
      win := array(select (r ->> 'id')::uuid from jsonb_array_elements(ev -> 'results') r where top is not null and (r ->> 'value')::numeric = top);
      if cardinality(win) = 1 then w := win[1]::text; wname := (select nickname from public.employees where id = win[1]); else w := 'tie'; win := '{}'; end if;
      update public.duels set results = (select jsonb_agg(r order by (r ->> 'value')::numeric desc nulls last) from jsonb_array_elements(ev -> 'results') r),
        winner = w, status = 'done', settled_at = now() where id = d.id;
    else
      a := (ev ->> 'a')::numeric; b := (ev ->> 'b')::numeric;
      w := case when coalesce(a, 0) = coalesce(b, 0) then 'tie' when coalesce(a, 0) > coalesce(b, 0) then 'a' else 'b' end;
      update public.duels set a_value = a, b_value = b, winner = w, status = 'done', settled_at = now() where id = d.id;
      win := case when w = 'a' and d.kind in ('person', 'p_team') then array[d.a_emp] when w = 'b' and d.kind = 'person' then array[d.b_emp]
                  when w in ('a', 'b') and d.kind = 'team' then public._duel_side(d, w) when w = 'a' and d.kind = 'team_co' then public._duel_team(d.a_team) else '{}' end;
      wname := case w when 'a' then coalesce((select nickname from public.employees where id = d.a_emp), 'ทีม ' || d.a_team)
                      when 'b' then case d.kind when 'p_team' then 'ค่าเฉลี่ยทีม ' || d.b_team when 'team_co' then 'ค่าเฉลี่ยบริษัท' else coalesce((select nickname from public.employees where id = d.b_emp), 'ทีม ' || d.b_team) end end;
    end if;
    if cardinality(win) > 0 and d.exp > 0 then
      insert into public.exp_ledger (employee_id, day, kind, ref, points, note)
      select x, d.d_to, 'duel', d.id::text, d.exp, 'ชนะดวล' from unnest(win) x
      on conflict (employee_id, kind, day, ref) do nothing;
    end if;
    insert into public.team_feed (team, employee_id, kind, body)
    values ('*', case when cardinality(win) = 1 then win[1] end, 'duel_won',
            jsonb_build_object('duel', d.id, 'winner', case when d.kind = 'group' and w <> 'tie' then 'g' else w end, 'metric', d.metric, 'a_value', a, 'b_value', b,
              'title', public._duel_title(d), 'wname', wname,
              'a', coalesce((select nickname from public.employees where id = d.a_emp), 'ทีม ' || d.a_team), 'b', coalesce((select nickname from public.employees where id = d.b_emp), 'ทีม ' || d.b_team)));
    n := n + 1;
  end loop;
  return n;
end; $$;

revoke all on function public._duel_team(text), public._duel_value(uuid[], text, date, date), public._duel_avg(uuid[], text, date, date),
  public._duel_eval(public.duels), public._duel_title(public.duels), public._duel_invitees(public.duels) from public, anon, authenticated;
grant execute on function public.duel_propose(jsonb), public.duel_review(uuid, boolean), public.duel_cancel(uuid), public.duel_create(jsonb),
  public.duel_respond(uuid, boolean), public.arena_duels() to authenticated;

-- ----- migration 20270107_lead_products -----
-- v1.31.3 สินค้าขายดีในวิเคราะห์เชิงลึกจากลีด (พนักงาน + หัวหน้า รายคน/ทีม)
-- พนักงานเห็นยอดเงินของตัวเองเท่านั้น · ของทีมเป็นชิ้น/ออเดอร์ ไม่มียอดเงินของคนอื่น

-- สินค้าที่ขายได้จากลีด ของกลุ่มคน: ชิ้น ออเดอร์ ใช้โปร เทียบช่วงก่อนหน้า (ยาวเท่ากัน) คนขาย คนขายมากสุด
create or replace function public._lead_prod(p_emps uuid[], p_from date, p_to date, p_baht boolean)
returns jsonb language sql stable security definer set search_path = public as $$
  with b as (select (p_from::timestamp at time zone 'Asia/Bangkok') t0, ((p_to + 1)::timestamp at time zone 'Asia/Bangkok') t1,
                    ((p_from - (p_to - p_from + 1))::timestamp at time zone 'Asia/Bangkok') p0),
  it as (select s.id, s.employee_id, s.created_at >= b.t0 cur, cardinality(s.promo_ids) > 0 promo,
                i ->> 'sku' sku, i ->> 'name' name, coalesce((i ->> 'qty')::numeric, 0) qty, coalesce((i ->> 'qty')::numeric, 0) * coalesce((i ->> 'price')::numeric, 0) amt
         from b, public.lead_sales s cross join jsonb_array_elements(s.items) i
         where s.deleted_at is null and s.employee_id = any(p_emps) and s.created_at >= b.p0 and s.created_at < b.t1
           and not coalesce((i ->> 'gift')::boolean, false) and coalesce(i ->> 'sku', '') <> ''),
  per as (select sku, employee_id, sum(qty) u from it where cur group by 1, 2),
  topp as (select distinct on (sku) sku, employee_id, u from per order by sku, u desc),
  agg as (select sku, max(name) filter (where cur) name, sum(qty) filter (where cur) units, count(distinct id) filter (where cur) orders,
                 sum(amt) filter (where cur) amt, count(distinct id) filter (where cur and promo) promo_orders, coalesce(sum(qty) filter (where not cur), 0) prev_units,
                 count(distinct employee_id) filter (where cur) sellers
          from it group by sku having sum(qty) filter (where cur) > 0),
  tot as (select coalesce(sum(units), 0) u from agg)
  select coalesce(jsonb_agg(jsonb_build_object('sku', a.sku, 'name', a.name, 'units', a.units, 'orders', a.orders, 'promo_orders', a.promo_orders,
      'share', round(100.0 * a.units / nullif(tot.u, 0), 1), 'prev_units', a.prev_units, 'sellers', a.sellers,
      'top_name', (select e.nickname from public.employees e where e.id = tp.employee_id), 'top_units', tp.u,
      'sales', case when p_baht then round(a.amt, 0) end) order by a.units desc, a.orders desc), '[]'::jsonb)
  from (select * from agg order by units desc, orders desc limit 40) a cross join tot left join topp tp on tp.sku = a.sku
$$;

-- ลีดแยกตามสินค้าเดิมของลูกค้า: โทร คุยได้ ขายได้ (ใช้ดูว่าลีดสินค้าไหนปิดง่าย/ยาก)
create or replace function public._lead_offer(p_emps uuid[], p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = public as $$
  with c as (select c.round_id, bool_or(c.contact) k, bool_or(c.sold) s
             from public._lead_calls(p_emps, (p_from::timestamp at time zone 'Asia/Bangkok'), ((p_to + 1)::timestamp at time zone 'Asia/Bangkok')) c group by 1),
  x as (select coalesce(nullif(trim(l.data ->> 'p'), ''), 'ไม่ระบุ') p, count(*) called, count(*) filter (where c.k) contacted, count(*) filter (where c.s) sold
        from c join public.lead_rounds r on r.id = c.round_id join public.leads l on l.id = r.lead_id group by 1)
  select coalesce(jsonb_agg(jsonb_build_object('product', p, 'called', called, 'contacted', contacted, 'sold', sold,
      'conv', round(100.0 * sold / nullif(called, 0), 1), 'contact_rate', round(100.0 * contacted / nullif(called, 0), 1)) order by called desc), '[]'::jsonb)
  from (select * from x order by called desc limit 25) z
$$;

-- รายคน: สินค้าที่ขายมากสุด 3 อันดับ (สำหรับหัวหน้า)
create or replace function public._lead_prod_people(p_emps uuid[], p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = public as $$
  with it as (select s.id, s.employee_id, i ->> 'sku' sku, max(i ->> 'name') over (partition by i ->> 'sku') name, coalesce((i ->> 'qty')::numeric, 0) qty,
                     coalesce((i ->> 'qty')::numeric, 0) * coalesce((i ->> 'price')::numeric, 0) amt
              from public.lead_sales s cross join jsonb_array_elements(s.items) i
              where s.deleted_at is null and s.employee_id = any(p_emps) and not coalesce((i ->> 'gift')::boolean, false) and coalesce(i ->> 'sku', '') <> ''
                and s.created_at >= (p_from::timestamp at time zone 'Asia/Bangkok') and s.created_at < ((p_to + 1)::timestamp at time zone 'Asia/Bangkok')),
  ps as (select employee_id, sku, max(name) name, sum(qty) u, row_number() over (partition by employee_id order by sum(qty) desc, sku) rn from it group by 1, 2)
  select coalesce(jsonb_agg(jsonb_build_object('employee_id', e.id, 'emp_code', e.emp_code, 'nickname', e.nickname, 'team', e.team,
      'units', (select sum(qty) from it where it.employee_id = e.id), 'orders', (select count(distinct id) from it where it.employee_id = e.id),
      'sales', (select round(sum(amt), 0) from it where it.employee_id = e.id), 'products', (select count(*) from ps where ps.employee_id = e.id),
      'top', coalesce((select jsonb_agg(jsonb_build_object('sku', sku, 'name', name, 'units', u) order by rn) from ps where ps.employee_id = e.id and rn <= 3), '[]'::jsonb)) order by e.emp_code), '[]'::jsonb)
  from public.employees e where e.id = any(p_emps)
$$;

-- p_emp ว่าง + พนักงาน = ของฉัน · p_emp + หัวหน้า = รายคน · p_emp ว่าง + หัวหน้า = ทั้งทีม (p_team ว่าง = ทุกทีม)
create or replace function public.lead_products(p_emp uuid, p_team text, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare who uuid; tm text; emps uuid[]; staff boolean := not public._lead_internal();
begin
  if p_to < p_from or p_to - p_from > 120 then raise exception 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 120 วัน)'; end if;
  if staff then
    who := public.my_employee();
    if who is null then raise exception 'ไม่มีสิทธิ์ดูสินค้าขายดี'; end if;
  else who := p_emp;
  end if;
  if who is null then
    select array_agg(e.id) into emps from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active
      where (coalesce(p_team, '') = '' or e.team = p_team) and e.team is not null;
    emps := coalesce(emps, '{}');
    return jsonb_build_object('scope', 'team', 'at', now(), 'team', public._lead_prod(emps, p_from, p_to, true),
      'team_offer', public._lead_offer(emps, p_from, p_to), 'people', public._lead_prod_people(emps, p_from, p_to));
  end if;
  select team into tm from public.employees where id = who;
  select array_agg(e.id) into emps from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active where e.team = tm;
  emps := array(select distinct unnest(coalesce(emps, '{}') || who));
  return jsonb_build_object('scope', 'person', 'at', now(), 'team_code', tm, 'team_n', cardinality(emps),
    'mine', public._lead_prod(array[who], p_from, p_to, true), 'team', public._lead_prod(emps, p_from, p_to, not staff),
    'offer', public._lead_offer(array[who], p_from, p_to), 'team_offer', public._lead_offer(emps, p_from, p_to));
end; $$;

revoke all on function public._lead_prod(uuid[], date, date, boolean), public._lead_offer(uuid[], date, date), public._lead_prod_people(uuid[], date, date) from public, anon, authenticated;
grant execute on function public.lead_products(uuid, text, date, date) to authenticated;

-- สินค้าใกล้เคียง (ทดแทนกันได้) / สินค้าที่เกี่ยวข้อง (ขายคู่กัน) · ผู้ดูแลปักหมุดเพิ่มเองได้เมื่อข้อมูลยังน้อย
create table if not exists public.product_links (
  sku text not null, related_sku text not null,
  kind text not null check (kind in ('similar', 'related')),
  note text, created_at timestamptz not null default now(), created_by uuid default auth.uid(),
  primary key (sku, related_sku), check (sku <> related_sku)
);
alter table public.product_links enable row level security;   -- ผ่านฟังก์ชันเท่านั้น

create or replace function public._prod_brief(p_sku text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('sku', p_sku, 'name', s.name, 'image', s.image_url, 'category', s.category, 'available', s.available,
    'days_left', s.days_left, 'sales_30', s.sales_30, 'status', case when s.sku is null then null else public._stock_status(s) end)
  from (select p_sku k) k left join public.product_stock s on s.sku = p_sku
$$;

-- ใกล้เคียง = ปักหมุด + หมวดเดียวกัน (พร้อมขายก่อน ขายดี 30 วันก่อน) · เกี่ยวข้อง = ปักหมุด + ซื้อในออเดอร์เดียวกัน + อยู่ในโปรเซ็ตเดียวกัน
create or replace function public._prod_related(p_sku text)
returns jsonb language sql stable security definer set search_path = public as $$
  with pin as (select case when l.sku = p_sku then l.related_sku else l.sku end other, l.kind, l.note from public.product_links l where p_sku in (l.sku, l.related_sku)),
  cat as (select category from public.product_stock where sku = p_sku and coalesce(category, '') <> ''),
  sim as (select other sku, 0 ord, true pinned, note, null::int n from pin where kind = 'similar'
          union all
          select s.sku, 1, false, null, null from public.product_stock s, cat
          where s.category = cat.category and s.sku <> p_sku and s.sku not in (select other from pin)
            and coalesce(s.in_latest, true)),
  sim2 as (select z.*, b from sim z cross join lateral public._prod_brief(z.sku) b
           order by z.ord, ((b ->> 'available')::numeric > 0) desc nulls last, (b ->> 'sales_30')::numeric desc nulls last limit 6),
  co as (select i2 ->> 'sku' sku, count(distinct s.id) n, max(i2 ->> 'name') name
         from public.lead_sales s cross join jsonb_array_elements(s.items) i cross join jsonb_array_elements(s.items) i2
         where s.deleted_at is null and lower(i ->> 'sku') = lower(p_sku) and lower(i2 ->> 'sku') <> lower(p_sku)
           and coalesce(i2 ->> 'sku', '') <> '' and not coalesce((i2 ->> 'gift')::boolean, false) group by 1),
  st as (select distinct i2 ->> 'sku' sku, p.name pname from public.promotions p cross join jsonb_array_elements(p.items) i cross join jsonb_array_elements(p.items) i2
         where p.active and p.kind = 'set' and lower(i ->> 'sku') = lower(p_sku) and lower(i2 ->> 'sku') <> lower(p_sku)),
  rel as (select other sku, 0 ord, true pinned, note, null::bigint n, null::text pname from pin where kind = 'related'
          union all select co.sku, 1, false, null, co.n, null from co where co.sku not in (select other from pin)
          union all select st.sku, 2, false, null, null, st.pname from st where st.sku not in (select other from pin) and st.sku not in (select sku from co)),
  rel2 as (select distinct on (sku) * from rel order by sku, ord),
  rel3 as (select z.*, b from rel2 z cross join lateral public._prod_brief(z.sku) b order by z.ord, z.n desc nulls last, ((b ->> 'available')::numeric > 0) desc nulls last limit 6)
  select jsonb_build_object(
    'similar', coalesce((select jsonb_agg(b || jsonb_build_object('pinned', pinned, 'note', note, 'why', case when pinned then 'ผู้ดูแลแนะนำ' else 'หมวดเดียวกัน' end)) from sim2), '[]'::jsonb),
    'related', coalesce((select jsonb_agg(b || jsonb_build_object('pinned', pinned, 'note', note, 'name', coalesce(b ->> 'name', (select name from co where co.sku = rel3.sku)),
        'why', case when pinned then 'ผู้ดูแลแนะนำ' when n is not null then format('ลูกค้าซื้อคู่กัน %s ออเดอร์', n) else 'อยู่ในโปรเซ็ต ' || pname end)) from rel3), '[]'::jsonb))
$$;

create or replace function public.product_related(p_sku text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_active_user() and public.my_employee() is null then raise exception 'ไม่มีสิทธิ์'; end if;
  return public._prod_related(p_sku) || jsonb_build_object('can_edit', public.has_perm('manageLeads') or public.has_perm('manageSales') or public.has_perm('manageUsers'));
end; $$;

create or replace function public.product_link_save(p_sku text, p_related text, p_kind text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare a text := trim(p_sku); b text := trim(p_related);
begin
  if not (public.has_perm('manageLeads') or public.has_perm('manageSales') or public.has_perm('manageUsers')) then raise exception 'เฉพาะผู้ดูแลลีด/ยอดขาย'; end if;
  if coalesce(a, '') = '' or coalesce(b, '') = '' or lower(a) = lower(b) then raise exception 'เลือกสินค้า 2 รายการที่ต่างกัน'; end if;
  if p_kind not in ('similar', 'related') then raise exception 'เลือกว่าใกล้เคียงหรือขายคู่กัน'; end if;
  delete from public.product_links where (sku = b and related_sku = a);
  insert into public.product_links (sku, related_sku, kind, note) values (a, b, p_kind, nullif(trim(coalesce(p_note, '')), ''))
    on conflict (sku, related_sku) do update set kind = excluded.kind, note = excluded.note;
end; $$;

create or replace function public.product_link_delete(p_sku text, p_related text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (public.has_perm('manageLeads') or public.has_perm('manageSales') or public.has_perm('manageUsers')) then raise exception 'เฉพาะผู้ดูแลลีด/ยอดขาย'; end if;
  delete from public.product_links where (sku = p_sku and related_sku = p_related) or (sku = p_related and related_sku = p_sku);
end; $$;

revoke all on function public._prod_brief(text), public._prod_related(text) from public, anon, authenticated;
grant execute on function public.product_related(text), public.product_link_save(text, text, text, text), public.product_link_delete(text, text) to authenticated;

-- คำแนะนำรายลีด (ในหน้าจัดการลีด): ข้อมูลจริงทั้งหมด ไม่มียอดเงินของคนอื่น
-- ลูกค้าคนนี้ (รอบก่อน ๆ + สิ่งที่เคยซื้อจากลีด) · ลีดสินค้าเดียวกัน 180 วัน (ปิดได้กี่ % ซื้ออะไร ชั่วโมงที่คุยได้) · สินค้าที่ฉันขายดี · สต็อก · โปรที่เข้าเงื่อนไข
create or replace function public.lead_advice(p_round uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r public.lead_rounds; l public.leads; me uuid; c jsonb; key text; t0 timestamptz := now() - interval '180 days';
  sim uuid[]; res jsonb; skus text[];
begin
  select * into r from public.lead_rounds where id = p_round;
  if r.id is null or not (r.employee_id = public.my_employee() or public.is_active_user()) then raise exception 'ไม่มีสิทธิ์ดูลีดนี้'; end if;
  select * into l from public.leads where id = r.lead_id;
  me := coalesce(r.employee_id, public.my_employee());
  c := public._promo_ctx(p_round) - 'fields';
  key := lower(coalesce(nullif(trim(l.data ->> 'code'), ''), nullif(trim(l.data ->> 'p'), ''), ''));
  -- ลีดแบบเดียวกัน = รหัสสินค้าเดิม (หรือชื่อสินค้า) เดียวกัน ที่มีการโทรใน 180 วัน (ไม่รวมลีดนี้)
  select array_agg(x.id) into sim from (
    select r2.id from public.lead_rounds r2 join public.leads l2 on l2.id = r2.lead_id
    where key <> '' and l2.id <> l.id and lower(coalesce(nullif(trim(l2.data ->> 'code'), ''), nullif(trim(l2.data ->> 'p'), ''), '')) = key
      and exists (select 1 from public.lead_events ev where ev.round_id = r2.id and ev.kind = 'update' and ev.at >= t0)
    order by r2.updated_at desc limit 3000) x;
  sim := coalesce(sim, '{}');
  with calls as (select ev.round_id, ev.at, not coalesce((o.flags ->> 'no_contact')::boolean, false) k, coalesce((o.flags ->> 'needs_order')::boolean, false) s
                 from public.lead_events ev left join public.lead_field_options o on o.field_key = 'last' and o.label = ev.detail -> 'values' ->> 'last'
                 where ev.round_id = any(sim) and ev.kind = 'update' and coalesce(ev.detail -> 'values' ->> 'last', '') <> '' and ev.at >= t0),
  sales as (select s.* from public.lead_sales s where s.deleted_at is null and s.round_id = any(sim)),
  bought as (select i ->> 'sku' sku, max(i ->> 'name') name, count(distinct s.id) orders, sum(coalesce((i ->> 'qty')::numeric, 0)) units
             from sales s cross join jsonb_array_elements(s.items) i where not coalesce((i ->> 'gift')::boolean, false) and coalesce(i ->> 'sku', '') <> '' group by 1),
  mine as (select i ->> 'sku' sku, max(i ->> 'name') name, count(distinct s.id) orders, sum(coalesce((i ->> 'qty')::numeric, 0)) units
           from public.lead_sales s cross join jsonb_array_elements(s.items) i
           where s.deleted_at is null and s.employee_id = me and s.created_at >= now() - interval '60 days'
             and not coalesce((i ->> 'gift')::boolean, false) and coalesce(i ->> 'sku', '') <> '' group by 1),
  hrs as (select extract(hour from at at time zone 'Asia/Bangkok')::int h, count(*) n, count(*) filter (where k) kc, count(*) filter (where s) sc from calls group by 1)
  select jsonb_build_object(
    'ctx', c, 'age_days', c -> 'age_days', 'abprod', l.data ->> 'abprod', 'hist', r.data ->> 'hist',
    -- ลีดนี้: โทรไปแล้วกี่ครั้งในรอบนี้ + ผลล่าสุด + รอบก่อน ๆ ของลูกค้าคนนี้
    'this_calls', (select count(*) from public.lead_events ev where ev.round_id = r.id and ev.kind = 'update' and coalesce(ev.detail -> 'values' ->> 'last', '') <> ''),
    'past', coalesce((select jsonb_agg(jsonb_build_object('round_no', r3.round_no, 'team', r3.team, 'outcome', coalesce(r3.outcome, r3.data ->> 'last'),
        'bought', (select jsonb_agg(distinct i ->> 'name') from public.lead_sales s cross join jsonb_array_elements(s.items) i where s.round_id = r3.id and s.deleted_at is null and not coalesce((i ->> 'gift')::boolean, false)))
        order by r3.round_no) from public.lead_rounds r3 where r3.lead_id = l.id and r3.id <> r.id and r3.round_no < r.round_no), '[]'::jsonb),
    'sim', jsonb_build_object('leads', (select count(distinct round_id) from calls), 'contacted', (select count(distinct round_id) from calls where k),
       'sold', (select count(distinct round_id) from calls where s),
       'my_leads', (select count(distinct c2.round_id) from calls c2 join public.lead_rounds r4 on r4.id = c2.round_id where r4.employee_id = me),
       'my_sold', (select count(distinct c2.round_id) from calls c2 join public.lead_rounds r4 on r4.id = c2.round_id where r4.employee_id = me and c2.s),
       'avg_calls_to_sell', (select round(avg(n), 1) from (select count(*) n from calls where round_id in (select round_id from calls where s) group by round_id) z)),
    'bought', coalesce((select jsonb_agg(jsonb_build_object('sku', sku, 'name', name, 'orders', orders, 'units', units) order by orders desc, units desc) from (select * from bought order by orders desc, units desc limit 5) z), '[]'::jsonb),
    'mine', coalesce((select jsonb_agg(jsonb_build_object('sku', sku, 'name', name, 'orders', orders, 'units', units) order by orders desc, units desc) from (select * from mine order by orders desc, units desc limit 5) z), '[]'::jsonb),
    'hours', coalesce((select jsonb_agg(jsonb_build_object('h', h, 'calls', n, 'contact_rate', round(100.0 * kc / n, 0), 'sold', sc) order by round(100.0 * kc / n, 0) desc, n desc) from (select * from hrs where n >= 3) z), '[]'::jsonb)
  ) into res;
  skus := array(select x ->> 'sku' from jsonb_array_elements(res -> 'bought') x union select x ->> 'sku' from jsonb_array_elements(res -> 'mine') x union select l.data ->> 'code');
  res := res || jsonb_build_object('stock', coalesce((select jsonb_object_agg(s.sku, jsonb_build_object('status', public._stock_status(s), 'available', s.available, 'days_left', s.days_left))
      from public.product_stock s where s.sku = any(skus)), '{}'::jsonb),
    'products', public._prod_related(coalesce(l.data ->> 'code', '')),
    'promos', coalesce((select jsonb_agg(jsonb_build_object('name', x ->> 'name', 'match', x -> 'match')) from (
      select x from jsonb_array_elements(public.promo_for_round(p_round) -> 'promos') x where (x ->> 'fits')::boolean limit 3) z), '[]'::jsonb));
  return res;
end; $$;
grant execute on function public.lead_advice(uuid) to authenticated;

-- ----- migration 20270108_lead_products_fix -----
-- v1.31.5 แก้การเลือกสินค้าใกล้เคียง/ที่เกี่ยวข้อง
-- เดิม: ใกล้เคียง = หมวดเดียวกันอย่างเดียว เรียงตามยอดขาย 30 วัน (ไม่ดูชนิดสินค้า ไม่ดูประวัติลูกค้า) · สินค้าที่ฉันขายเก่งไม่กรองหมวด/ชนิด
-- ใหม่: ให้คะแนนจาก ชนิดสินค้า (ตระกูลรหัส SKU ตัดเลขท้าย + คำแรกของชื่อ) และหมวดหมู่ · ต้องตรงอย่างน้อยหนึ่งอย่างถึงจะแนะนำ
--       ใช้ประวัติลูกค้า (ลีดทุกรอบของออเดอร์นี้ + ลีดอื่นของลูกค้าเบอร์เดียวกันถ้ามีเบอร์) ทั้งสินค้าเดิมและที่เคยซื้อจากลีด
create or replace function public._prod_family(p_sku text) returns text language sql immutable as $$
  select nullif(regexp_replace(upper(trim(coalesce(p_sku, ''))), '[-_ ./]*[0-9]+$', ''), '')
$$;
create or replace function public._prod_word(p_name text) returns text language sql immutable as $$
  select nullif(lower(split_part(regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g'), ' ', 1)), '')
$$;

drop function if exists public._prod_related(text);
create or replace function public._prod_related(p_sku text, p_name text default null, p_hist text[] default '{}')
returns jsonb language sql stable security definer set search_path = public as $$
  with base as (select coalesce((select category from public.product_stock where lower(sku) = lower(p_sku) and coalesce(category, '') <> '' limit 1), '') cat,
                       public._prod_family(p_sku) fam,
                       public._prod_word(coalesce((select name from public.product_stock where lower(sku) = lower(p_sku) limit 1), p_name)) wrd),
  hist as (select lower(h) h from unnest(coalesce(p_hist, '{}')) h where coalesce(h, '') <> ''),
  pin as (select case when lower(l.sku) = lower(p_sku) then l.related_sku else l.sku end other, l.kind, l.note from public.product_links l where lower(p_sku) in (lower(l.sku), lower(l.related_sku))),
  cand as (select s.sku, s.available, s.sales_30,
             (public._prod_family(s.sku) is not null and public._prod_family(s.sku) = base.fam) f,
             (base.cat <> '' and s.category = base.cat) c,
             (base.wrd is not null and length(base.wrd) >= 2 and public._prod_word(s.name) = base.wrd) w,
             lower(s.sku) in (select h from hist) b
           from public.product_stock s, base
           where lower(s.sku) <> lower(p_sku) and coalesce(s.in_latest, true) and s.sku not in (select other from pin)),
  sim as (select other sku, 0 ord, true pinned, note, 99 sc, false b, null::text why from pin where kind = 'similar'
          union all
          select sku, 1, false, null, (case when f then 3 else 0 end) + (case when w then 2 else 0 end) + (case when c then 2 else 0 end), b,
                 concat_ws(' · ', case when f or w then 'ชนิดเดียวกัน' end, case when c then 'หมวดเดียวกัน' end)
          from cand where f or w or c),
  sim2 as (select z.*, x from sim z cross join lateral public._prod_brief(z.sku) x
           order by z.ord, z.sc desc, z.b desc, ((x ->> 'available')::numeric > 0) desc nulls last, (x ->> 'sales_30')::numeric desc nulls last limit 6),
  -- ซื้อคู่กัน: นับจากออเดอร์ที่มีสินค้าตัวนี้ หรือสินค้าที่ลูกค้าคนนี้เคยซื้อ · ไม่เสนอของที่ลูกค้ามีอยู่แล้ว
  src as (select lower(p_sku) k union select h from hist),
  co as (select i2 ->> 'sku' sku, count(distinct s.id) n, max(i2 ->> 'name') name
         from public.lead_sales s cross join jsonb_array_elements(s.items) i cross join jsonb_array_elements(s.items) i2
         where s.deleted_at is null and lower(i ->> 'sku') in (select k from src) and lower(i2 ->> 'sku') not in (select k from src)
           and coalesce(i2 ->> 'sku', '') <> '' and not coalesce((i2 ->> 'gift')::boolean, false) group by 1),
  st as (select distinct i2 ->> 'sku' sku, p.name pname from public.promotions p cross join jsonb_array_elements(p.items) i cross join jsonb_array_elements(p.items) i2
         where p.active and p.kind = 'set' and lower(i ->> 'sku') in (select k from src) and lower(i2 ->> 'sku') not in (select k from src)),
  rel as (select other sku, 0 ord, true pinned, note, null::bigint n, null::text pname from pin where kind = 'related'
          union all select co.sku, 1, false, null, co.n, null from co where co.sku not in (select other from pin)
          union all select st.sku, 2, false, null, null, st.pname from st where st.sku not in (select other from pin) and st.sku not in (select sku from co)),
  rel2 as (select distinct on (sku) * from rel order by sku, ord),
  rel3 as (select z.*, x from rel2 z cross join lateral public._prod_brief(z.sku) x order by z.ord, z.n desc nulls last, ((x ->> 'available')::numeric > 0) desc nulls last limit 6)
  select jsonb_build_object(
    'similar', coalesce((select jsonb_agg(x || jsonb_build_object('pinned', pinned, 'note', note, 'bought_before', b,
        'why', case when pinned then 'ผู้ดูแลแนะนำ' else why || case when b then ' · ลูกค้าเคยซื้อ' else '' end end)) from sim2), '[]'::jsonb),
    'related', coalesce((select jsonb_agg(x || jsonb_build_object('pinned', pinned, 'note', note, 'name', coalesce(x ->> 'name', (select name from co where co.sku = rel3.sku)),
        'why', case when pinned then 'ผู้ดูแลแนะนำ' when n is not null then format('ลูกค้าซื้อคู่กัน %s ออเดอร์', n) else 'อยู่ในโปรเซ็ต ' || pname end)) from rel3), '[]'::jsonb))
$$;
revoke all on function public._prod_related(text, text, text[]) from public, anon, authenticated;

create or replace function public.product_related(p_sku text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_active_user() and public.my_employee() is null then raise exception 'ไม่มีสิทธิ์'; end if;
  return public._prod_related(p_sku) || jsonb_build_object('can_edit', public.has_perm('manageLeads') or public.has_perm('manageSales') or public.has_perm('manageUsers'));
end; $$;

-- เบอร์ลูกค้า (ถ้าไฟล์ลีดมีคอลัมน์เบอร์) ใช้รวมประวัติข้ามออเดอร์
create or replace function public._lead_phone(l public.leads) returns text language sql immutable as $$
  select nullif(right(regexp_replace(coalesce(l.data ->> 'tel', l.data ->> 'phone', l.raw ->> 'เบอร์โทร', l.raw ->> 'เบอร์โทรศัพท์', l.raw ->> 'โทรศัพท์',
    l.raw ->> 'เบอร์', l.raw ->> 'phone', l.raw ->> 'tel', l.raw ->> 'Phone', l.raw ->> 'Tel', ''), '\D', '', 'g'), 9), '')
$$;

create or replace function public.lead_advice(p_round uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r public.lead_rounds; l public.leads; me uuid; c jsonb; key text; t0 timestamptz := now() - interval '180 days';
  sim uuid[]; res jsonb; skus text[]; ph text; cl uuid[]; hist text[]; fam text[]; wrd text[]; cats text[];
begin
  select * into r from public.lead_rounds where id = p_round;
  if r.id is null or not (r.employee_id = public.my_employee() or public.is_active_user()) then raise exception 'ไม่มีสิทธิ์ดูลีดนี้'; end if;
  select * into l from public.leads where id = r.lead_id;
  me := coalesce(r.employee_id, public.my_employee());
  c := public._promo_ctx(p_round) - 'fields';
  -- ประวัติลูกค้า: ออเดอร์นี้ทุกรอบ + ออเดอร์อื่นที่เบอร์เดียวกัน (ถ้ามีเบอร์ในไฟล์ลีด)
  ph := public._lead_phone(l);
  if length(coalesce(ph, '')) < 9 then ph := null; end if;
  select array_agg(x.id) into cl from public.leads x where x.id = l.id or (ph is not null and public._lead_phone(x) = ph);
  select array_agg(distinct k) into hist from (
    select nullif(trim(x.data ->> 'code'), '') k from public.leads x where x.id = any(cl)
    union select i ->> 'sku' from public.lead_sales s join public.lead_rounds r5 on r5.id = s.round_id cross join jsonb_array_elements(s.items) i
      where r5.lead_id = any(cl) and s.deleted_at is null and not coalesce((i ->> 'gift')::boolean, false)) z where coalesce(k, '') <> '';
  hist := coalesce(hist, '{}');
  select array_agg(distinct public._prod_family(h)) filter (where public._prod_family(h) is not null) into fam from unnest(hist) h;
  select array_agg(distinct w) filter (where length(w) >= 2) into wrd from (
    select public._prod_word(coalesce(s.name, x.data ->> 'p')) w from public.leads x left join public.product_stock s on lower(s.sku) = lower(x.data ->> 'code') where x.id = any(cl)
    union select public._prod_word(s.name) from public.product_stock s where lower(s.sku) = any(select lower(h) from unnest(hist) h)) z;
  select array_agg(distinct s.category) filter (where coalesce(s.category, '') <> '') into cats from public.product_stock s where lower(s.sku) = any(select lower(h) from unnest(hist) h);
  key := lower(coalesce(nullif(trim(l.data ->> 'code'), ''), nullif(trim(l.data ->> 'p'), ''), ''));
  -- ลีดแบบเดียวกัน = รหัสสินค้าเดิม (หรือชื่อสินค้า) เดียวกัน ที่มีการโทรใน 180 วัน (ไม่รวมลีดนี้)
  select array_agg(x.id) into sim from (
    select r2.id from public.lead_rounds r2 join public.leads l2 on l2.id = r2.lead_id
    where key <> '' and l2.id <> l.id and lower(coalesce(nullif(trim(l2.data ->> 'code'), ''), nullif(trim(l2.data ->> 'p'), ''), '')) = key
      and exists (select 1 from public.lead_events ev where ev.round_id = r2.id and ev.kind = 'update' and ev.at >= t0)
    order by r2.updated_at desc limit 3000) x;
  sim := coalesce(sim, '{}');
  with calls as (select ev.round_id, ev.at, not coalesce((o.flags ->> 'no_contact')::boolean, false) k, coalesce((o.flags ->> 'needs_order')::boolean, false) s
                 from public.lead_events ev left join public.lead_field_options o on o.field_key = 'last' and o.label = ev.detail -> 'values' ->> 'last'
                 where ev.round_id = any(sim) and ev.kind = 'update' and coalesce(ev.detail -> 'values' ->> 'last', '') <> '' and ev.at >= t0),
  sales as (select s.* from public.lead_sales s where s.deleted_at is null and s.round_id = any(sim)),
  bought as (select i ->> 'sku' sku, max(i ->> 'name') name, count(distinct s.id) orders, sum(coalesce((i ->> 'qty')::numeric, 0)) units
             from sales s cross join jsonb_array_elements(s.items) i where not coalesce((i ->> 'gift')::boolean, false) and coalesce(i ->> 'sku', '') <> '' group by 1),
  mine as (select i ->> 'sku' sku, max(i ->> 'name') name, count(distinct s.id) orders, sum(coalesce((i ->> 'qty')::numeric, 0)) units
           from public.lead_sales s cross join jsonb_array_elements(s.items) i
           where s.deleted_at is null and s.employee_id = me and s.created_at >= now() - interval '60 days'
             and not coalesce((i ->> 'gift')::boolean, false) and coalesce(i ->> 'sku', '') <> ''
             and (public._prod_family(i ->> 'sku') = any(coalesce(fam, '{}')) or public._prod_word(i ->> 'name') = any(coalesce(wrd, '{}'))
                  or exists (select 1 from public.product_stock ps where lower(ps.sku) = lower(i ->> 'sku') and ps.category = any(coalesce(cats, '{}'))))
           group by 1),
  -- สินค้าที่ลูกค้าคนนี้เคยซื้อ (ออเดอร์เดิม + ที่ขายได้จากลีด)
  cust as (select x.data ->> 'code' sku, x.data ->> 'p' name, x.order_date d, 'ออเดอร์เดิม ' || x.order_no src from public.leads x where x.id = any(cl) and coalesce(x.data ->> 'code', x.data ->> 'p', '') <> ''
           union all select i ->> 'sku', i ->> 'name', s.created_at::date, 'ขายได้จากลีด' from public.lead_sales s join public.lead_rounds r5 on r5.id = s.round_id cross join jsonb_array_elements(s.items) i
           where r5.lead_id = any(cl) and s.deleted_at is null and not coalesce((i ->> 'gift')::boolean, false)),
  hrs as (select extract(hour from at at time zone 'Asia/Bangkok')::int h, count(*) n, count(*) filter (where k) kc, count(*) filter (where s) sc from calls group by 1)
  select jsonb_build_object(
    'ctx', c, 'age_days', c -> 'age_days', 'abprod', l.data ->> 'abprod', 'hist', r.data ->> 'hist',
    -- ลีดนี้: โทรไปแล้วกี่ครั้งในรอบนี้ + ผลล่าสุด + รอบก่อน ๆ ของลูกค้าคนนี้
    'this_calls', (select count(*) from public.lead_events ev where ev.round_id = r.id and ev.kind = 'update' and coalesce(ev.detail -> 'values' ->> 'last', '') <> ''),
    'past', coalesce((select jsonb_agg(jsonb_build_object('round_no', r3.round_no, 'team', r3.team, 'outcome', coalesce(r3.outcome, r3.data ->> 'last'),
        'bought', (select jsonb_agg(distinct i ->> 'name') from public.lead_sales s cross join jsonb_array_elements(s.items) i where s.round_id = r3.id and s.deleted_at is null and not coalesce((i ->> 'gift')::boolean, false)))
        order by r3.round_no) from public.lead_rounds r3 where r3.lead_id = l.id and r3.id <> r.id and r3.round_no < r.round_no), '[]'::jsonb),
    'sim', jsonb_build_object('leads', (select count(distinct round_id) from calls), 'contacted', (select count(distinct round_id) from calls where k),
       'sold', (select count(distinct round_id) from calls where s),
       'my_leads', (select count(distinct c2.round_id) from calls c2 join public.lead_rounds r4 on r4.id = c2.round_id where r4.employee_id = me),
       'my_sold', (select count(distinct c2.round_id) from calls c2 join public.lead_rounds r4 on r4.id = c2.round_id where r4.employee_id = me and c2.s),
       'avg_calls_to_sell', (select round(avg(n), 1) from (select count(*) n from calls where round_id in (select round_id from calls where s) group by round_id) z)),
    'bought', coalesce((select jsonb_agg(jsonb_build_object('sku', sku, 'name', name, 'orders', orders, 'units', units) order by orders desc, units desc) from (select * from bought order by orders desc, units desc limit 5) z), '[]'::jsonb),
    'mine', coalesce((select jsonb_agg(jsonb_build_object('sku', sku, 'name', name, 'orders', orders, 'units', units) order by orders desc, units desc) from (select * from mine order by orders desc, units desc limit 5) z), '[]'::jsonb),
    'cust', coalesce((select jsonb_agg(jsonb_build_object('sku', sku, 'name', name, 'times', n, 'last', d) order by d desc nulls last) from (
        select coalesce(sku, name) k, max(sku) sku, max(name) name, count(*) n, max(d) d from cust group by 1 order by max(d) desc nulls last limit 8) z), '[]'::jsonb),
    'cust_leads', coalesce(array_length(cl, 1), 1),
    'hours', coalesce((select jsonb_agg(jsonb_build_object('h', h, 'calls', n, 'contact_rate', round(100.0 * kc / n, 0), 'sold', sc) order by round(100.0 * kc / n, 0) desc, n desc) from (select * from hrs where n >= 3) z), '[]'::jsonb)
  ) into res;
  skus := array(select x ->> 'sku' from jsonb_array_elements(res -> 'bought') x union select x ->> 'sku' from jsonb_array_elements(res -> 'mine') x union select x ->> 'sku' from jsonb_array_elements(res -> 'cust') x union select l.data ->> 'code');
  res := res || jsonb_build_object('stock', coalesce((select jsonb_object_agg(s.sku, jsonb_build_object('status', public._stock_status(s), 'available', s.available, 'days_left', s.days_left))
      from public.product_stock s where lower(s.sku) = any(select lower(k) from unnest(skus) k)), '{}'::jsonb),
    'products', public._prod_related(coalesce(l.data ->> 'code', ''), l.data ->> 'p', hist),
    'promos', coalesce((select jsonb_agg(jsonb_build_object('name', x ->> 'name', 'match', x -> 'match')) from (
      select x from jsonb_array_elements(public.promo_for_round(p_round) -> 'promos') x where (x ->> 'fits')::boolean limit 3) z), '[]'::jsonb));
  return res;
end; $$;
grant execute on function public.lead_advice(uuid) to authenticated;

-- ----- migration 20270109_sales_analytics -----
-- v1.32.0 วิเคราะห์ยอดขายจากชีต (Runrat / tls_daily) เชิงสถิติ
-- รายวัน (ยอด ออเดอร์ โทร ติดต่อได้ รับสาย ชั่วโมงคุย คนทำงาน คนลา วันหยุด) + รายคน + ตีกลับรายเดือน (bc_returns) + ค่าคอมประมาณการ (_commission_rows)
-- พนักงาน: เห็นของตัวเองเท่านั้น · เทียบทีมเป็นค่ากลางออเดอร์/อัตรา และอันดับเปอร์เซ็นไทล์ ไม่มียอดเงินของคนอื่น
create or replace function public.sales_analytics(p_from date, p_to date, p_team text default null, p_emp uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); staff boolean := not public._lead_internal(); emps uuid[]; res jsonb; m date; months date[];
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then raise exception 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 1 ปี)'; end if;
  if staff then
    if me is null then raise exception 'ไม่มีสิทธิ์'; end if;
    emps := array[me];
  elsif p_emp is not null then emps := array[p_emp];
  else select array_agg(e.id) into emps from public.employees e
       where exists (select 1 from public.tls_daily t where t.employee_id = e.id and t.work_date between p_from and p_to)
         and (coalesce(p_team, '') = '' or e.id in (select t.employee_id from public.tls_daily t where t.team = p_team and t.work_date between p_from and p_to));
  end if;
  emps := coalesce(emps, '{}');
  select array_agg(distinct date_trunc('month', d)::date order by date_trunc('month', d)::date) into months from generate_series(p_from, p_to, interval '1 day') d;

  with t as (select * from public.tls_daily where employee_id = any(emps) and work_date between p_from and p_to),
  ro as (select r.work_date, r.employee_id, r.leave_code, lt.is_day_off from public.roster r left join public.leave_types lt on lt.code = r.leave_code
         where r.employee_id = any(emps) and r.work_date between p_from and p_to and r.leave_code is not null),
  days as (select d::date d from generate_series(p_from, p_to, interval '1 day') d),
  dd as (select x.d,
           coalesce(sum(t.sales), 0) sales, coalesce(sum(t.orders), 0) orders, coalesce(sum(t.leads_called), 0) calls, coalesce(sum(t.contactable), 0) contact,
           coalesce(sum(t.answered), 0) answered, round(coalesce(sum(t.talk_hours), 0), 2) talk,
           count(t.id) filter (where coalesce(t.orders, 0) > 0 or coalesce(t.leads_called, 0) > 0 or coalesce(t.sales, 0) > 0) people
         from days x left join t on t.work_date = x.d group by x.d),
  rd as (select work_date d, count(*) filter (where not coalesce(is_day_off, false)) leave, count(*) filter (where is_day_off and leave_code <> 'PH') off,
           bool_or(leave_code = 'PH') ph from ro group by 1)
  select jsonb_build_object(
    'scope', case when staff then 'me' when p_emp is not null then 'person' else 'team' end,
    'people_n', cardinality(emps),
    'days', coalesce((select jsonb_agg(jsonb_build_object('d', dd.d, 'sales', dd.sales, 'orders', dd.orders, 'calls', dd.calls, 'contact', dd.contact,
        'answered', dd.answered, 'talk', dd.talk, 'people', dd.people, 'leave', coalesce(rd.leave, 0), 'off', coalesce(rd.off, 0), 'ph', coalesce(rd.ph, false)) order by dd.d)
      from dd left join rd on rd.d = dd.d), '[]'::jsonb),
    -- รายคน x รายวัน (ใช้คำนวณความผันผวน การกระจาย และอันดับ) · พนักงานได้เฉพาะของตัวเอง
    'cells', coalesce((select jsonb_agg(jsonb_build_object('e', t.employee_id, 'd', t.work_date, 's', t.sales, 'o', t.orders, 'c', t.leads_called, 'k', t.contactable, 'a', t.answered, 'h', t.talk_hours))
      from t where coalesce(t.orders, 0) > 0 or coalesce(t.leads_called, 0) > 0 or coalesce(t.sales, 0) > 0), '[]'::jsonb),
    'people', case when staff then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('employee_id', e.id, 'emp_code', e.emp_code, 'nickname', coalesce(nullif(e.nickname, ''), e.emp_code), 'team', e.team,
        'leave_days', (select count(*) from ro where ro.employee_id = e.id and not coalesce(ro.is_day_off, false)))) from public.employees e where e.id = any(emps)), '[]'::jsonb) end,
    'returns', coalesce((select jsonb_agg(jsonb_build_object('m', z.m, 'orders', z.o, 'returned', z.r) order by z.m) from (
        select b.month m, sum(b.orders) o, sum(b.returned) r from public.bc_returns b
        where b.employee_id = any(emps) and b.month between (date_trunc('month', p_to) - interval '11 months')::date and p_to group by 1) z), '[]'::jsonb),
    'returns_people', case when staff then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('employee_id', b.employee_id, 'orders', b.o, 'returned', b.r)) from (
        select employee_id, sum(orders) o, sum(returned) r from public.bc_returns where employee_id = any(emps) and month between date_trunc('month', p_from)::date and p_to group by 1) b), '[]'::jsonb) end
  ) into res;

  -- ค่าคอมประมาณการรายเดือน (ตามแผนที่ตั้งไว้ในหน้าค่าคอมมิชชั่น)
  res := res || jsonb_build_object('commission', coalesce((select jsonb_agg(x order by x ->> 'm') from (
      select jsonb_build_object('m', mm, 'plans', count(c.plan_id), 'people', count(*), 'sales', sum(c.sales), 'projected_sales', sum(c.projected_sales),
        'commission', sum(c.commission), 'projected_commission', sum(c.projected_commission),
        'next_tier', case when cardinality(emps) = 1 then max(c.next_tier) end, 'next_tier_commission', case when cardinality(emps) = 1 then max(c.next_tier_commission) end,
        'remaining_shifts', case when cardinality(emps) = 1 then max(c.remaining_shifts) end) x
      from unnest(coalesce(months, '{}')) mm cross join lateral public._commission_rows(mm, null, null) c
      where c.employee_id = any(emps) group by mm) z), '[]'::jsonb),
    'commission_people', case when staff then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('employee_id', c.employee_id, 'plan', c.plan_name, 'projected_commission', c.projected_commission))
      from public._commission_rows(p_to, null, null) c where c.employee_id = any(emps)), '[]'::jsonb) end,
    'has_plans', exists (select 1 from public.commission_plans where active));

  -- พนักงาน: เทียบทีม (ไม่มีบาท) ค่ากลางต่อคนต่อวัน + อันดับเปอร์เซ็นไทล์ยอดขายของฉัน
  if staff then
    res := res || jsonb_build_object('team_cmp', (
      with tm as (select t.* from public.tls_daily t join public.employees e on e.id = t.employee_id
                  where e.team = (select team from public.employees where id = me) and t.work_date between p_from and p_to
                    and (coalesce(t.orders, 0) > 0 or coalesce(t.leads_called, 0) > 0)),
      per as (select employee_id, sum(sales) s, avg(orders) o, avg(leads_called) c, sum(orders)::numeric / nullif(sum(answered), 0) conv,
                stddev_samp(sales) / nullif(avg(sales), 0) cv from tm group by 1)
      select jsonb_build_object('n', count(*),
        'orders_day', round((percentile_cont(0.5) within group (order by o))::numeric, 2), 'calls_day', round((percentile_cont(0.5) within group (order by c))::numeric, 1),
        'conv', round((percentile_cont(0.5) within group (order by conv))::numeric, 4), 'cv', round((percentile_cont(0.5) within group (order by cv))::numeric, 3),
        'my_pct', round(100.0 * (select count(*) from per p2 where p2.s < (select s from per where employee_id = me)) / nullif(count(*) - 1, 0)))
      from per));
  end if;
  return res;
end; $$;
grant execute on function public.sales_analytics(date, date, text, uuid) to authenticated;

-- ----- migration 20270110_returns_daily -----
-- v1.33.0 ตีกลับรายวันจาก BC (Sales Lines) — นับตามวันที่สั่งซื้อ (Order Date) รายพนักงาน
-- หน้าเว็บอ่านไฟล์ Sales Lines (view "TSM ตีกลับรายวัน") แล้วรวมต่อ Order Date ต่อรหัสพนักงาน (จาก Dim Salesperson Name ก่อน "/")
-- กติกา (ตกลงกับผู้ใช้ 18 ธ.ค. ตรวจกับข้อมูลจริง 1 ธ.ค.): นับเฉพาะ Document Type = Order (ตัดเอกสาร Return Order/SR ที่ซ้ำกับออเดอร์ตีกลับ)
--   นับเลขเอกสารไม่ซ้ำ + รวม Amount Including VAT ตาม Order Management Status: Delivered = ส่งสำเร็จ · Return = ตีกลับ · Cancelled = ยกเลิก (ไม่นับ) · Question = รอสรุป (ไม่อยู่ในตัวหาร)
--   sold = Delivered + Return (ตัวหาร) · % ตีกลับ = Return ÷ (Delivered + Return) ทั้งแบบจำนวนออเดอร์และยอดเงิน
-- นำเข้าซ้ำช่วงวันเดิม = แทนที่ช่วงนั้นเฉพาะทีมที่อยู่ในไฟล์ · รวมเป็นรายเดือน (bc_returns ที่ EXP, อันดับ, สถิติลีด ใช้) เฉพาะเดือนที่นำเข้ารายวันครบทุกวัน
create table if not exists public.bc_return_daily (
  order_date date not null,
  employee_id uuid not null references public.employees(id) on delete cascade,
  sold_orders int not null default 0 check (sold_orders >= 0),
  sold_amount numeric(14,2) not null default 0,
  returned_orders int not null default 0 check (returned_orders >= 0),
  returned_amount numeric(14,2) not null default 0,
  pending_orders int not null default 0 check (pending_orders >= 0),
  pending_amount numeric(14,2) not null default 0,
  cancelled_orders int not null default 0 check (cancelled_orders >= 0),
  cancelled_amount numeric(14,2) not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (order_date, employee_id));
alter table public.bc_return_daily add column if not exists pending_orders int not null default 0, add column if not exists pending_amount numeric(14,2) not null default 0,
  add column if not exists cancelled_orders int not null default 0, add column if not exists cancelled_amount numeric(14,2) not null default 0;
create index if not exists bc_return_daily_emp on public.bc_return_daily (employee_id, order_date);
alter table public.bc_return_daily enable row level security;
-- พนักงานเห็นเฉพาะของตัวเอง (มียอดเงิน) · หัวหน้า/ผู้ดูแลเห็นทั้งหมด
drop policy if exists bc_return_daily_select on public.bc_return_daily;
create policy bc_return_daily_select on public.bc_return_daily for select using ((select public._lead_internal()) or employee_id = (select public.my_employee()));
grant select on public.bc_return_daily to authenticated;

-- วันที่ตีกลับต่อออเดอร์ตีกลับ = Posting Date ของใบ SR (จับคู่ด้วย Platform Order No.) · ret_date ว่าง = ยังไม่มีใบ SR
-- ใช้คิด EXP ตีกลับ: นับเฉพาะตีกลับที่ลงวันที่ก่อนวันตัดรอบ จึงนำเข้าช้าได้ผลเท่าเดิม
create table if not exists public.bc_return_dates (
  id bigserial primary key,
  order_date date not null,
  employee_id uuid not null references public.employees(id) on delete cascade,
  ret_date date,
  orders int not null default 0 check (orders >= 0),
  amount numeric(14,2) not null default 0);
create index if not exists bc_return_dates_emp on public.bc_return_dates (employee_id, order_date);
alter table public.bc_return_dates enable row level security;
drop policy if exists bc_return_dates_select on public.bc_return_dates;
create policy bc_return_dates_select on public.bc_return_dates for select using ((select public._lead_internal()) or employee_id = (select public.my_employee()));
grant select on public.bc_return_dates to authenticated;

-- วันที่นำเข้าแล้ว (ต่อทีม) ใช้ตัดสินว่าเดือนไหนข้อมูลรายวันครบทั้งเดือน จึงรวมเป็นรายเดือนแทนข้อมูลรายเดือนเดิม
create table if not exists public.bc_return_daily_cover (
  order_date date not null, team text not null, imported_at timestamptz not null default now(), imported_by uuid default auth.uid(),
  primary key (order_date, team));
alter table public.bc_return_daily_cover enable row level security;
drop policy if exists bc_return_daily_cover_select on public.bc_return_daily_cover;
create policy bc_return_daily_cover_select on public.bc_return_daily_cover for select using ((select public._lead_internal()));
grant select on public.bc_return_daily_cover to authenticated;

-- p_rows = [{"emp_code":"CTLS_0001","d":"2026-07-01","sold_orders":10,"sold_amount":12000,"returned_orders":1,"returned_amount":990,"pending_orders":0,"pending_amount":0,"cancelled_orders":0,"cancelled_amount":0}, …]
-- แทนที่เฉพาะช่วงวันที่ p_from..p_to ของทีมที่มีพนักงานอยู่ในไฟล์ (ทีมอื่นไม่ถูกแตะ) · รหัสที่ไม่มีใน TSM ข้ามและแจ้งกลับ
-- รวมเป็นรายเดือน (bc_returns) เฉพาะเดือนที่นำเข้ารายวันครบทุกวันของทีมนั้น เดือนที่ยังไม่ครบใช้ข้อมูลรายเดือนเดิมต่อ
drop function if exists public.returns_daily_import(date, date, jsonb);
create or replace function public.returns_daily_import(p_from date, p_to date, p_rows jsonb, p_dates jsonb default '[]'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ok int := 0; miss text[] := '{}'; r jsonb; e uuid; d date; teams text[]; months date[]; synced date[] := '{}'; mo date; tm text;
begin
  if not (public.has_perm('manageSales') or public.has_perm('manageUsers')) then raise exception 'ไม่มีสิทธิ์นำเข้าข้อมูลตีกลับ'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'ช่วงวันที่ไม่ถูกต้อง'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'ไม่มีแถวข้อมูล'; end if;
  select array_agg(distinct x.team) into teams from public.employees x
   where x.team is not null and upper(x.emp_code) in (select upper(trim(j ->> 'emp_code')) from jsonb_array_elements(p_rows) j);
  if teams is null then raise exception 'ไม่พบรหัสพนักงานในไฟล์ที่ตรงกับระบบ TSM'; end if;
  delete from public.bc_return_daily x using public.employees em
   where em.id = x.employee_id and x.order_date between p_from and p_to and em.team = any(teams);
  delete from public.bc_return_dates x using public.employees em
   where em.id = x.employee_id and x.order_date between p_from and p_to and em.team = any(teams);
  insert into public.bc_return_dates (order_date, employee_id, ret_date, orders, amount)
  select (j ->> 'd')::date, em.id, nullif(j ->> 'rd', '')::date, greatest(coalesce((j ->> 'orders')::int, 0), 0), coalesce((j ->> 'amount')::numeric, 0)
    from jsonb_array_elements(case when jsonb_typeof(p_dates) = 'array' then p_dates else '[]'::jsonb end) j
    join public.employees em on upper(em.emp_code) = upper(trim(j ->> 'emp_code'))
   where (j ->> 'd')::date between p_from and p_to and em.team = any(teams);
  for r in select * from jsonb_array_elements(p_rows) loop
    d := (r ->> 'd')::date;
    if d is null or d < p_from or d > p_to then continue; end if;
    select id into e from public.employees where upper(emp_code) = upper(trim(r ->> 'emp_code'));
    if e is null then if not (r ->> 'emp_code') = any(miss) then miss := miss || (r ->> 'emp_code'); end if; continue; end if;
    insert into public.bc_return_daily (order_date, employee_id, sold_orders, sold_amount, returned_orders, returned_amount, pending_orders, pending_amount, cancelled_orders, cancelled_amount)
    values (d, e, greatest(coalesce((r ->> 'sold_orders')::int, 0), 0), coalesce((r ->> 'sold_amount')::numeric, 0),
            greatest(coalesce((r ->> 'returned_orders')::int, 0), 0), coalesce((r ->> 'returned_amount')::numeric, 0),
            greatest(coalesce((r ->> 'pending_orders')::int, 0), 0), coalesce((r ->> 'pending_amount')::numeric, 0),
            greatest(coalesce((r ->> 'cancelled_orders')::int, 0), 0), coalesce((r ->> 'cancelled_amount')::numeric, 0))
    on conflict (order_date, employee_id) do update set sold_orders = public.bc_return_daily.sold_orders + excluded.sold_orders,
      sold_amount = public.bc_return_daily.sold_amount + excluded.sold_amount, returned_orders = public.bc_return_daily.returned_orders + excluded.returned_orders,
      returned_amount = public.bc_return_daily.returned_amount + excluded.returned_amount,
      pending_orders = public.bc_return_daily.pending_orders + excluded.pending_orders, pending_amount = public.bc_return_daily.pending_amount + excluded.pending_amount,
      cancelled_orders = public.bc_return_daily.cancelled_orders + excluded.cancelled_orders, cancelled_amount = public.bc_return_daily.cancelled_amount + excluded.cancelled_amount, updated_at = now(), updated_by = auth.uid();
    ok := ok + 1;
  end loop;
  insert into public.bc_return_daily_cover (order_date, team)
  select g::date, t from generate_series(p_from, p_to, interval '1 day') g, unnest(teams) t
  on conflict (order_date, team) do update set imported_at = now(), imported_by = auth.uid();
  -- รวมเป็นรายเดือนเฉพาะทีม × เดือนที่ข้อมูลรายวันครบทุกวัน
  select array_agg(distinct date_trunc('month', g)::date) into months from generate_series(p_from, p_to, interval '1 day') g;
  foreach mo in array months loop
    foreach tm in array teams loop
      if (select count(*) from public.bc_return_daily_cover c where c.team = tm and c.order_date between mo and (mo + interval '1 month - 1 day')::date)
         = extract(day from (mo + interval '1 month - 1 day'))::int then
        delete from public.bc_returns b using public.employees em where em.id = b.employee_id and b.month = mo and em.team = tm;
        insert into public.bc_returns (month, employee_id, orders, returned)
        select mo, x.employee_id, sum(x.sold_orders), sum(x.returned_orders) from public.bc_return_daily x join public.employees em on em.id = x.employee_id
         where em.team = tm and x.order_date between mo and (mo + interval '1 month - 1 day')::date group by x.employee_id
        on conflict (month, employee_id) do update set orders = excluded.orders, returned = excluded.returned, updated_at = now();
        synced := synced || mo;
      end if;
    end loop;
  end loop;
  -- เดือนที่เลยวันตัดรอบแล้ว: คิด EXP ตีกลับใหม่จากไฟล์นี้ (ยึดวันที่ตีกลับ ผลเท่าเดิมไม่ว่านำเข้าวันไหน)
  foreach mo in array months loop
    if public._returns_cutoff(mo) <= public._bkk_today() then perform public._returns_settle(mo); end if;
  end loop;
  perform public._game_sync_levels();
  return jsonb_build_object('from', p_from, 'to', p_to, 'saved', ok, 'unknown', to_jsonb(miss), 'teams', to_jsonb(teams),
    'months_synced', (select coalesce(jsonb_agg(distinct m), '[]'::jsonb) from unnest(synced) m));
end; $$;

-- สถิติตีกลับรายวัน: ช่วงที่เลือก (เริ่มต้นเดือนของ p_from เพื่อคิดสะสมเดือน) · พนักงาน = ของตัวเอง + ค่ากลางทีมเป็น % (ไม่มียอดเงินคนอื่น)
create or replace function public.returns_daily_stats(p_from date, p_to date, p_team text default null, p_emp uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); staff boolean := not public._lead_internal(); emps uuid[]; f date := date_trunc('month', p_from)::date; tm text;
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then raise exception 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 1 ปี)'; end if;
  if staff then
    if me is null then raise exception 'ไม่มีสิทธิ์'; end if;
    emps := array[me];
  elsif p_emp is not null then emps := array[p_emp];
  else select array_agg(e.id) into emps from public.employees e
       where (exists (select 1 from public.bc_return_daily x where x.employee_id = e.id and x.order_date between f and p_to)
              or exists (select 1 from public.tls_daily t where t.employee_id = e.id and t.work_date between p_from and p_to))
         and (coalesce(p_team, '') = '' or e.team = p_team or e.id in (select t.employee_id from public.tls_daily t where t.team = p_team and t.work_date between p_from and p_to));
  end if;
  emps := coalesce(emps, '{}');
  select team into tm from public.employees where id = me;
  return jsonb_build_object(
    'scope', case when staff then 'me' when p_emp is not null then 'person' else 'team' end,
    'last_date', (select max(order_date) from public.bc_return_daily),
    'days', coalesce((select jsonb_agg(jsonb_build_object('d', x.d, 'sold', x.so, 'sold_amt', x.sa, 'ret', x.ro, 'ret_amt', x.ra, 'pend', x.po, 'pend_amt', x.pa, 'canc', x.co, 'canc_amt', x.ca) order by x.d) from (
        select order_date d, sum(sold_orders) so, sum(sold_amount) sa, sum(returned_orders) ro, sum(returned_amount) ra,
               sum(pending_orders) po, sum(pending_amount) pa, sum(cancelled_orders) co, sum(cancelled_amount) ca
        from public.bc_return_daily where employee_id = any(emps) and order_date between f and p_to group by 1) x), '[]'::jsonb),
    'people', case when staff then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('employee_id', x.employee_id, 'nickname', coalesce(nullif(e.nickname, ''), e.emp_code), 'emp_code', e.emp_code, 'team', e.team,
        'sold', x.so, 'sold_amt', x.sa, 'ret', x.ro, 'ret_amt', x.ra, 'pend', x.po, 'pend_amt', x.pa)) from (
        select employee_id, sum(sold_orders) so, sum(sold_amount) sa, sum(returned_orders) ro, sum(returned_amount) ra, sum(pending_orders) po, sum(pending_amount) pa
        from public.bc_return_daily where employee_id = any(emps) and order_date between p_from and p_to group by 1) x join public.employees e on e.id = x.employee_id), '[]'::jsonb) end,
    -- ผู้ดูแล: ตารางพนักงาน × วันที่สั่งซื้อ (ตารางสี)
    'matrix', case when staff then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('e', x.employee_id, 'd', x.order_date, 'so', x.sold_orders, 'sa', x.sold_amount, 'ro', x.returned_orders, 'ra', x.returned_amount) order by x.order_date)
        from public.bc_return_daily x where x.employee_id = any(emps) and x.order_date between p_from and p_to and (x.sold_orders > 0 or x.returned_orders > 0)), '[]'::jsonb) end,
    -- พนักงาน: ค่ากลางอัตราตีกลับของคนในทีมเดียวกัน (เฉพาะ % ไม่มียอดเงิน)
    'team_cmp', case when not staff then null else (
        with z as (select x.employee_id, sum(x.returned_orders)::numeric / sum(x.sold_orders) rt, sum(x.returned_amount) / nullif(sum(x.sold_amount), 0) rta from public.bc_return_daily x join public.employees e on e.id = x.employee_id
                   where e.team = tm and x.order_date between p_from and p_to group by 1 having sum(x.sold_orders) > 0)
        select jsonb_build_object('n', count(*), 'rate', percentile_cont(0.5) within group (order by z.rt), 'rate_amt', percentile_cont(0.5) within group (order by z.rta),
          -- สัดส่วนคนในทีมที่ตีกลับมากกว่าหรือเท่ากับเรา (ยิ่งสูงยิ่งดี)
          'better_than', case when (select rt from z where employee_id = me) is null then null else avg(case when z.rt >= (select rt from z where employee_id = me) then 1.0 else 0 end) end) from z) end
  );
end; $$;
grant execute on function public.returns_daily_import(date, date, jsonb, jsonb), public.returns_daily_stats(date, date, text, uuid) to authenticated;

-- ----- migration 20270111_returns_exp_cutoff -----
-- v1.33.0 EXP ตีกลับ: ตัดรอบรายเดือน ไม่คิดใหม่ทุกคืน (ตกลงกับผู้ใช้ 18 ธ.ค.)
-- ยอดขายเดือน M: นับเฉพาะตีกลับที่ใบ SR ลงวันที่ (Posting Date) ไม่เกินสิ้นเดือน M+1 · ให้ EXP วันที่ 1 ของเดือน M+2
-- นำเข้าไฟล์ของเดือนนั้นช้าเมื่อไร ระบบคิดใหม่ได้ผลเท่าเดิม เพราะตีกลับหลังวันตัดรอบไม่ถูกนับ
-- ออเดอร์สถานะ Return ที่ยังไม่มีใบ SR ไม่นับใน EXP จนกว่าใบ SR จะมา · เดือนที่ไม่มีข้อมูลรายวันครบใช้ตัวเลขรายเดือนเดิม
-- เกณฑ์เดิม: ออเดอร์ตั้งแต่ return_min_orders (30) · ต่ำกว่า 5% = +400 · ต่ำกว่า 10% = +200 · เกิน 15% = -100
-- ระหว่างรอ แสดงเป็น "รอตัดรอบ" ในหน้า EXP ของพนักงาน
-- วันให้ EXP ตีกลับของยอดขายเดือน p_month = วันที่ 1 ของเดือน M+2 (นับตีกลับที่ลงวันที่ก่อนวันนี้)
create or replace function public._returns_cutoff(p_month date)
returns date language sql immutable as $$ select (date_trunc('month', p_month) + interval '2 month')::date $$;

create table if not exists public.game_returns_settled (
  month date primary key check (extract(day from month) = 1),
  settled_on date not null, settled_at timestamptz not null default now());
alter table public.game_returns_settled enable row level security;
drop policy if exists game_returns_settled_select on public.game_returns_settled;
create policy game_returns_settled_select on public.game_returns_settled for select using ((select public.is_active_user()));
grant select on public.game_returns_settled to authenticated;

-- ติดตั้งครั้งแรก: เดือนที่เลยวันตัดรอบแล้ว ถือว่าปิดแล้ว (คง EXP ตีกลับเดิมไว้) · เดือนที่ยังไม่ถึง ลบ EXP ตีกลับแบบเดิมออก รอตัดรอบ
do $$
declare t date := public._bkk_today();
begin
  if not exists (select 1 from public.game_returns_settled) then
    insert into public.game_returns_settled (month, settled_on)
    select distinct m, t from (select day m from public.exp_ledger where kind = 'returns' union select month from public.bc_returns) x
    where public._returns_cutoff(m) <= t on conflict do nothing;
    delete from public.exp_ledger where kind = 'returns' and public._returns_cutoff(day) > t;
  end if;
end $$;

-- คิด EXP ตีกลับของยอดขายเดือนเดียว (แทนที่ของเดิม) แล้วบันทึกว่าตัดรอบแล้ว · ใช้ภายในเท่านั้น
create or replace function public._returns_settle(p_month date)
returns void language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; me date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  c date := public._returns_cutoff(p_month); mo jsonb := public._setting('game_rules') -> 'monthly'; r record; rate numeric; pts int;
begin
  delete from public.exp_ledger where kind = 'returns' and ref = to_char(m, 'YYYY-MM');
  for r in
    select b.employee_id, b.orders,
           case when f.full_month then coalesce((select sum(x.orders) from public.bc_return_dates x
                  where x.employee_id = b.employee_id and x.order_date between m and me and x.ret_date < c), 0)
                else b.returned end as returned
      from public.bc_returns b join public.employees em on em.id = b.employee_id
      cross join lateral (select em.team is not null and (select count(*) from public.bc_return_daily_cover cv
                   where cv.team = em.team and cv.order_date between m and me) = extract(day from me)::int as full_month) f
     where b.month = m
  loop
    rate := case when r.orders >= (mo ->> 'return_min_orders')::int then r.returned::numeric / r.orders * 100 end;
    if rate is null then continue; end if;
    pts := case when rate < 5 then (mo ->> 'return_lt5')::int when rate < 10 then (mo ->> 'return_lt10')::int
                when rate > (mo ->> 'return_high_pct')::numeric then (mo ->> 'return_high')::int else 0 end;
    if pts <> 0 then
      insert into public.exp_ledger (employee_id, day, kind, ref, points, note)
      values (r.employee_id, c, 'returns', to_char(m, 'YYYY-MM'), pts,
              'อัตราตีกลับยอดขายเดือน ' || to_char(m, 'MM/YYYY') || ' ' || round(rate, 1) || '% (' || r.returned || '/' || r.orders || ' ออเดอร์)');
    end if;
  end loop;
  insert into public.game_returns_settled (month, settled_on) values (m, public._bkk_today())
  on conflict (month) do update set settled_on = excluded.settled_on, settled_at = now();
end; $$;
revoke all on function public._returns_settle(date) from public, anon, authenticated;

-- ให้ EXP ตีกลับของเดือนที่ถึงวันตัดรอบแล้วและยังไม่เคยให้ (เรียกจากงานประจำคืน)
create or replace function public.game_settle_returns()
returns int language plpgsql security definer set search_path = public as $$
declare t date := public._bkk_today(); m date; n int := 0;
begin
  perform public._game_guard();
  for m in select distinct b.month from public.bc_returns b
           where public._returns_cutoff(b.month) <= t and not exists (select 1 from public.game_returns_settled s where s.month = b.month) order by 1 loop
    perform public._returns_settle(m); n := n + 1;
  end loop;
  return n;
end; $$;
revoke all on function public.game_settle_returns() from public, anon, authenticated;

create or replace function public.game_compute_month(p_month date)
returns int language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; me date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
        ended boolean := (date_trunc('month', p_month) + interval '1 month')::date <= public._bkk_today();
        g jsonb := public._setting('game_rules'); mo jsonb := g -> 'monthly'; ins jsonb := g -> 'instant'; r record; n int := 0; v jsonb; rate numeric; tgt numeric; pts int;
begin
  perform public._game_guard();
  delete from public.exp_ledger where day = m and kind in ('month_target', 'sales_low', 'qa_quality', 'qa_excellent', 'qa_improved', 'qa_low', 'qa_risk', 'qa_critical');
  for r in select e.id from public.employees e
           where exists (select 1 from public.tls_daily d where d.employee_id = e.id and d.work_date between m and me)
              or exists (select 1 from public.qam_people q where q.employee_id = e.id and q.month = m)
              or exists (select 1 from public.bc_returns b where b.employee_id = e.id and b.month = m) loop
    -- เป้าเดือน
    if ended then
      select coalesce((select t.sales from public.sales_targets t where t.month = m and t.employee_id = r.id limit 1),
                      (select nullif(sum(x.target), 0) from public.daily_targets x where x.employee_id = r.id and x.work_date between m and me)) into tgt;
      if tgt > 0 then
        select coalesce(sum(d.sales), 0) into rate from public.tls_daily d where d.employee_id = r.id and d.work_date between m and me;
        if rate >= tgt then
          insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.id, m, 'month_target', (mo ->> 'month_target')::int, 'ถึงเป้าทั้งเดือน');
        elsif rate < tgt * (mo ->> 'sales_low_pct')::numeric / 100 then
          insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.id, m, 'sales_low', (mo ->> 'sales_low')::int,
            'ยอดทั้งเดือน ' || round(rate / tgt * 100) || '% ของเป้า (ต่ำกว่า ' || (mo ->> 'sales_low_pct') || '%)');
        end if;
      end if;
    end if;
    -- QA จาก QAM
    select q.staff_view into v from public.qam_people q where q.employee_id = r.id and q.month = m limit 1;
    if v is not null and coalesce((v ->> 'evaluations')::int, 0) > 0 then
      if (v #>> '{behaviour_mix,risk_case}')::int > 0 then
        insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.id, m, 'qa_risk', (ins ->> 'qa_risk')::int * (v #>> '{behaviour_mix,risk_case}')::int,
          'เคส QA ระดับ Risk ' || (v #>> '{behaviour_mix,risk_case}') || ' เคส');
      end if;
      if (v #>> '{behaviour_mix,critical_error}')::int > 0 then
        insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.id, m, 'qa_critical', (ins ->> 'qa_critical')::int * (v #>> '{behaviour_mix,critical_error}')::int,
          'เคส QA ระดับ Critical ' || (v #>> '{behaviour_mix,critical_error}') || ' เคส');
      end if;
      if (v #>> '{behaviour_mix,excellent}')::int > 0 then
        insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.id, m, 'qa_excellent', (mo ->> 'excellent_case')::int * (v #>> '{behaviour_mix,excellent}')::int,
          'เคส QA ระดับ Excellent ' || (v #>> '{behaviour_mix,excellent}') || ' เคส');
      end if;
      if ended then
        pts := case v ->> 'quality' when 'EXCELLENT' then (mo ->> 'qa_excellent')::int when 'GOOD' then (mo ->> 'qa_good')::int else 0 end;
        if pts <> 0 then
          insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.id, m, 'qa_quality', pts, 'คุณภาพการขายทั้งเดือนระดับ ' || case v ->> 'quality' when 'EXCELLENT' then 'ดีเยี่ยม' else 'ดี' end);
        end if;
        if jsonb_typeof(v -> 'improved') = 'array' and jsonb_array_length(v -> 'improved') > 0 then
          insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.id, m, 'qa_improved',
            (mo ->> 'improved_topic')::int * least(jsonb_array_length(v -> 'improved'), (mo ->> 'improved_max')::int),
            'หัวข้อ QA ดีขึ้นจากเดือนก่อน ' || least(jsonb_array_length(v -> 'improved'), (mo ->> 'improved_max')::int) || ' หัวข้อ');
        end if;
        if (v ->> 'qa_score')::numeric * 100 < (mo ->> 'qa_low_pct')::numeric then
          insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.id, m, 'qa_low', (mo ->> 'qa_low')::int,
            'คะแนน QA ทั้งเดือน ' || round((v ->> 'qa_score')::numeric * 100, 1) || '% (ต่ำกว่า ' || (mo ->> 'qa_low_pct') || '%)');
        end if;
      end if;
    end if;
    -- ตีกลับ: ไม่คิดที่นี่แล้ว ดู game_settle_returns (ตัดรอบสิ้นเดือนถัดไป ให้ครั้งเดียว)
    n := n + 1;
  end loop;
  return n;
end; $$;

create or replace function public.game_backfill(p_from date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t date := public._bkk_today(); d date; m date;
begin
  if not public.has_perm('manageUsers') then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  if p_from < t - 400 then raise exception 'ย้อนได้ไม่เกิน 400 วัน'; end if;
  for d in select generate_series(p_from, t, interval '1 day')::date loop perform public.game_compute_day(d); end loop;
  for m in select generate_series(date_trunc('month', p_from), date_trunc('month', t), interval '1 month')::date loop perform public.game_compute_month(m); end loop;
  perform public.game_settle_returns();
  return jsonb_build_object('people', public._game_sync_levels());
end; $$;

create or replace function public.game_nightly()
returns jsonb language plpgsql security definer set search_path = public as $$
declare t date := public._bkk_today(); d date; n int := 0; ms int; ds int; lg int;
begin
  perform public._game_guard();
  perform public.game_compute_leads(t);
  for d in select generate_series(t - 7, t, interval '1 day')::date loop
    n := n + public.game_compute_day(d); perform public._game_team_targets(d);
  end loop;
  perform public.game_compute_month(date_trunc('month', t)::date);
  perform public.game_compute_month((date_trunc('month', t) - interval '1 month')::date);
  perform public.game_settle_returns();
  ms := public.mission_settle();
  ds := public.duel_settle();
  lg := public.arena_settle_weeks();
  return jsonb_build_object('days', n, 'missions', ms, 'duels', ds, 'league_weeks', lg, 'people', public._game_sync_levels());
end; $$;

create or replace function public.my_game()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); rules jsonb := public._setting('game_rules'); total int; t date := public._bkk_today(); streak int := 0; h record;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  select greatest(coalesce(sum(points), 0), 0)::int into total from public.exp_ledger where employee_id = me;
  for h in select d.sales >= x.target hit from public.tls_daily d join public.daily_targets x on x.employee_id = d.employee_id and x.work_date = d.work_date and x.target > 0
           where d.employee_id = me and d.work_date <= t and d.sales is not null order by d.work_date desc loop
    exit when not h.hit; streak := streak + 1;
  end loop;
  return jsonb_build_object(
    'level', public._level_of(total, rules),
    'ranks', rules -> 'ranks',
    'streak', streak,
    'month_gain', (select coalesce(sum(points), 0) from public.exp_ledger where employee_id = me and day >= date_trunc('month', t)::date),
    'week_gain', (select coalesce(sum(points), 0) from public.exp_ledger where employee_id = me and day > t - 7),
    'prev_week_gain', (select coalesce(sum(points), 0) from public.exp_ledger where employee_id = me and day > t - 14 and day <= t - 7),
    'today_gain', (select coalesce(sum(points), 0) from public.exp_ledger where employee_id = me and day = t),
    -- ตีกลับที่ยังไม่ตัดรอบ: เดือนขายที่ยังไม่ถึงวันให้ EXP (วันที่ 1 ของเดือนที่ถัดไปอีก 2 เดือน)
    'returns_pending', (select coalesce(jsonb_agg(jsonb_build_object('month', b.month, 'settle_on', public._returns_cutoff(b.month),
        'orders', b.orders, 'returned', b.returned, 'rate', round(b.returned::numeric / nullif(b.orders, 0) * 100, 1)) order by b.month), '[]'::jsonb)
        from public.bc_returns b where b.employee_id = me and public._returns_cutoff(b.month) > t
          and not exists (select 1 from public.game_returns_settled s where s.month = b.month)),
    'ledger', (select coalesce(jsonb_agg(jsonb_build_object('day', l.day, 'kind', l.kind, 'points', l.points, 'note', l.note) order by l.day desc, l.id desc), '[]'::jsonb)
               from (select * from public.exp_ledger where employee_id = me order by day desc, id desc limit 40) l));
end; $$;

-- ----- migration 20270112_returns_unified -----
-- v1.33.2 แก้ด่วน: ทุกหน้าที่แสดงตีกลับอ่านจากข้อมูลรายวันด้วย (เดิมอ่านแต่ตารางรายเดือน bc_returns
-- ซึ่งจะมีข้อมูลก็ต่อเมื่อนำเข้ารายวันครบทั้งเดือน เดือนที่ยังไม่จบจึงไม่ขึ้นเลย)
-- v_returns_month = ตีกลับรายเดือนรายคน: เดือน × ทีมที่เคยนำเข้ารายวัน ใช้ผลรวมรายวัน (เดือนที่ยังไม่จบ = ถึงวันที่นำเข้า)
--                    เดือนเก่าที่ไม่เคยนำเข้ารายวัน ใช้ bc_returns เดิม
-- อ่านผ่านฟังก์ชัน security definer เท่านั้น (ไม่เปิดให้ผู้ใช้อ่านตรง)
drop view if exists public.v_returns_month;  -- เปลี่ยนคอลัมน์ได้ (ติดตั้งซ้ำได้)
create view public.v_returns_month as
  with cov as (select distinct date_trunc('month', c.order_date)::date m, c.team from public.bc_return_daily_cover c)
  select date_trunc('month', x.order_date)::date as month, x.employee_id, sum(x.sold_orders)::int as orders, sum(x.returned_orders)::int as returned
    from public.bc_return_daily x group by 1, 2
  union all
  select b.month, b.employee_id, b.orders, b.returned
    from public.bc_returns b join public.employees em on em.id = b.employee_id
   where not exists (select 1 from cov where cov.m = b.month and cov.team = em.team);
revoke all on public.v_returns_month from public, anon, authenticated;

-- ให้ทุกฟังก์ชันที่แสดงตีกลับ (กระดานอันดับ, สนามแข่ง, สถิติลีด, วิเคราะห์ยอดขาย, EXP ของฉัน) อ่านจาก v_returns_month
do $$
declare f text; def text;
begin
  foreach f in array array['public.my_leaderboard(text,date)', 'public.arena_board(text,date)', 'public._lead_stats(uuid[],date,date)',
                           'public.sales_analytics(date,date,text,uuid)', 'public.my_game()', 'public.game_compute_month(date)'] loop
    if to_regprocedure(f) is null then continue; end if;
    def := pg_get_functiondef(to_regprocedure(f));
    if position('public.bc_returns' in def) > 0 then execute replace(def, 'public.bc_returns', 'public.v_returns_month'); end if;
  end loop;
end $$;

-- EXP ตีกลับ: ตัวหารจาก v_returns_month · เดือนที่นำเข้ารายวันแล้ว นับตีกลับเฉพาะที่ใบ SR ลงวันที่ก่อนวันตัดรอบ
create or replace function public._returns_settle(p_month date)
returns void language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; me date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  c date := public._returns_cutoff(p_month); mo jsonb := public._setting('game_rules') -> 'monthly'; r record; rate numeric; pts int;
begin
  delete from public.exp_ledger where kind = 'returns' and ref = to_char(m, 'YYYY-MM');
  for r in
    select v.employee_id, v.orders,
           case when exists (select 1 from public.bc_return_daily_cover cv where cv.team = em.team and cv.order_date between m and me)
                then coalesce((select sum(x.orders) from public.bc_return_dates x
                  where x.employee_id = v.employee_id and x.order_date between m and me and x.ret_date < c), 0)
                else v.returned end as returned
      from public.v_returns_month v join public.employees em on em.id = v.employee_id
     where v.month = m
  loop
    rate := case when r.orders >= (mo ->> 'return_min_orders')::int then r.returned::numeric / r.orders * 100 end;
    if rate is null then continue; end if;
    pts := case when rate < 5 then (mo ->> 'return_lt5')::int when rate < 10 then (mo ->> 'return_lt10')::int
                when rate > (mo ->> 'return_high_pct')::numeric then (mo ->> 'return_high')::int else 0 end;
    if pts <> 0 then
      insert into public.exp_ledger (employee_id, day, kind, ref, points, note)
      values (r.employee_id, c, 'returns', to_char(m, 'YYYY-MM'), pts,
              'อัตราตีกลับยอดขายเดือน ' || to_char(m, 'MM/YYYY') || ' ' || round(rate, 1) || '% (' || r.returned || '/' || r.orders || ' ออเดอร์)');
    end if;
  end loop;
  insert into public.game_returns_settled (month, settled_on) values (m, public._bkk_today())
  on conflict (month) do update set settled_on = excluded.settled_on, settled_at = now();
end; $$;
revoke all on function public._returns_settle(date) from public, anon, authenticated;

create or replace function public.game_settle_returns()
returns int language plpgsql security definer set search_path = public as $$
declare t date := public._bkk_today(); m date; n int := 0;
begin
  perform public._game_guard();
  for m in select distinct v.month from public.v_returns_month v
           where public._returns_cutoff(v.month) <= t and not exists (select 1 from public.game_returns_settled s where s.month = v.month) order by 1 loop
    perform public._returns_settle(m); n := n + 1;
  end loop;
  return n;
end; $$;
revoke all on function public.game_settle_returns() from public, anon, authenticated;

-- ----- migration 20270113_returns_amount -----
-- v1.33.3 อัตราตีกลับ 2 แบบ: % ตามออเดอร์ และ % ตามยอดเงิน (บาท)
-- ยอดเงินมีเฉพาะเดือนที่นำเข้ารายวัน (bc_return_daily) · เดือนเก่าที่มีแต่ข้อมูลรายเดือนไม่มียอดเงิน = null (แสดง "—")
-- รวมหลายคน/หลายเดือน: % ยอดเงินคิดจากส่วนที่มียอดเงิน (sum ข้าม null) ถ้าไม่มีเลย = null
-- EXP ตีกลับยังคิดจากจำนวนออเดอร์เหมือนเดิม
drop view if exists public.v_returns_month;  -- เปลี่ยนคอลัมน์ได้ (ติดตั้งซ้ำได้)
create view public.v_returns_month as
  with cov as (select distinct date_trunc('month', c.order_date)::date m, c.team from public.bc_return_daily_cover c)
  select date_trunc('month', x.order_date)::date as month, x.employee_id, sum(x.sold_orders)::int as orders, sum(x.returned_orders)::int as returned,
         sum(x.sold_amount)::numeric as sold_amount, sum(x.returned_amount)::numeric as returned_amount
    from public.bc_return_daily x group by 1, 2
  union all
  select b.month, b.employee_id, b.orders, b.returned, null::numeric, null::numeric
    from public.bc_returns b join public.employees em on em.id = b.employee_id
   where not exists (select 1 from cov where cov.m = b.month and cov.team = em.team);
revoke all on public.v_returns_month from public, anon, authenticated;

-- กระดานอันดับทีม / สนามแข่ง: เพิ่มคอลัมน์ return_rate_amt (เป็นอัตราส่วน ไม่เปิดยอดเงินของคนอื่น)
drop function if exists public.my_leaderboard(text, date);
create or replace function public.my_leaderboard(p_period text, p_date date default null)
returns table (nickname text, emp_code text, is_me boolean, orders bigint, pct_target numeric, conversion numeric, qa_score numeric, return_rate numeric, return_rate_amt numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee(); tm text; d date := coalesce(p_date, public._bkk_today()); f date; t date;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if p_period not in ('day', 'month') then raise exception 'ช่วงเวลาไม่ถูกต้อง'; end if;
  select team into tm from public.employees where id = me;
  if p_period = 'day' then f := d; t := d; else f := date_trunc('month', d)::date; t := least(d, (date_trunc('month', d) + interval '1 month - 1 day')::date); end if;
  return query
  select e.nickname, e.emp_code, e.id = me,
         sum(x.orders)::bigint,
         case when sum(dt.target) filter (where x.sales is not null) > 0
              then round(sum(x.sales) filter (where dt.target is not null) / sum(dt.target) filter (where x.sales is not null) * 100, 1) end,
         case when sum(x.answered) > 0 then round(sum(x.orders)::numeric / sum(x.answered) * 100, 1) end,
         case when p_period = 'month' then (select round((q.staff_view ->> 'qa_score')::numeric * 100, 1) from public.qam_people q
                                            where q.employee_id = e.id and q.month = f and coalesce((q.staff_view ->> 'evaluations')::int, 0) > 0 limit 1) end,
         case when p_period = 'month' then (select round(sum(b.returned)::numeric / nullif(sum(b.orders), 0) * 100, 1) from public.v_returns_month b where b.employee_id = e.id and b.month = f) end,
         case when p_period = 'month' then (select round(sum(b.returned_amount) / nullif(sum(b.sold_amount), 0) * 100, 1) from public.v_returns_month b
                                            where b.employee_id = e.id and b.month = f) end
  from public.employees e
  join public.employee_statuses s on s.name = e.status and s.is_active
  left join public.tls_daily x on x.employee_id = e.id and x.work_date between f and t
  left join public.daily_targets dt on dt.employee_id = e.id and dt.work_date = x.work_date and dt.target > 0
  where e.team = tm
  group by e.id, e.nickname, e.emp_code
  having count(x.work_date) > 0 or e.id = me;
end; $$;
revoke all on function public.my_leaderboard(text, date) from public, anon;
grant execute on function public.my_leaderboard(text, date) to authenticated;

drop function if exists public.arena_board(text, date);
create or replace function public.arena_board(p_period text default 'month', p_date date default null)
returns table (nickname text, emp_code text, team text, is_me boolean, orders bigint, pct_target numeric, conversion numeric, qa_score numeric, return_rate numeric, return_rate_amt numeric, level int, rank text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee(); d date := coalesce(p_date, public._bkk_today()); f date; t date;
begin
  if not public._arena_viewer() or not coalesce((public._setting('arena') ->> 'cross_board')::boolean, true) then raise exception 'ปิดอันดับทั้งบริษัทอยู่'; end if;
  if p_period not in ('day', 'week', 'month') then raise exception 'ช่วงเวลาไม่ถูกต้อง'; end if;
  if p_period = 'day' then f := d; t := d; elsif p_period = 'week' then f := date_trunc('week', d)::date; t := least(d, f + 6);
  else f := date_trunc('month', d)::date; t := least(d, (date_trunc('month', d) + interval '1 month - 1 day')::date); end if;
  return query
  select e.nickname, e.emp_code, e.team, e.id = me,
         sum(x.orders)::bigint,
         case when sum(dt.target) filter (where x.sales is not null) > 0
              then round(sum(x.sales) filter (where dt.target is not null) / sum(dt.target) filter (where x.sales is not null) * 100, 1) end,
         case when sum(x.answered) > 0 then round(sum(x.orders)::numeric / sum(x.answered) * 100, 1) end,
         case when p_period = 'month' then (select round((q.staff_view ->> 'qa_score')::numeric * 100, 1) from public.qam_people q
                                            where q.employee_id = e.id and q.month = f and coalesce((q.staff_view ->> 'evaluations')::int, 0) > 0 limit 1) end,
         case when p_period = 'month' then (select round(sum(b.returned)::numeric / nullif(sum(b.orders), 0) * 100, 1) from public.v_returns_month b where b.employee_id = e.id and b.month = f) end,
         case when p_period = 'month' then (select round(sum(b.returned_amount) / nullif(sum(b.sold_amount), 0) * 100, 1) from public.v_returns_month b
                                            where b.employee_id = e.id and b.month = f) end,
         gs.level, public._rank_of_level(gs.level, public._setting('game_rules')) ->> 'rank'
  from public.employees e
  join public.employee_statuses s on s.name = e.status and s.is_active
  left join public.game_state gs on gs.employee_id = e.id
  left join public.tls_daily x on x.employee_id = e.id and x.work_date between f and t
  left join public.daily_targets dt on dt.employee_id = e.id and dt.work_date = x.work_date and dt.target > 0
  where e.team is not null
  group by e.id, e.nickname, e.emp_code, e.team, gs.level
  having count(x.work_date) > 0 or e.id = me;
end; $$;
grant execute on function public.arena_board(text, date) to authenticated;

-- สถิติลีด + วิเคราะห์ยอดขาย: เพิ่มยอดเงินตีกลับ (แก้ในข้อความฟังก์ชันเดิม ถ้าหาจุดไม่เจอให้หยุดทั้งไฟล์)
do $$
declare def text;
  a1 text := $q$from public.v_returns_month b where b.employee_id = e.id and b.month <= p_to order by b.month desc limit 1) return_rate$q$;
  b1 text := a1 || $q$,
      (select round(100.0 * b.returned_amount / nullif(b.sold_amount, 0), 2) from public.v_returns_month b where b.employee_id = e.id and b.month <= p_to order by b.month desc limit 1) return_rate_amt$q$;
  a2 text := $q$jsonb_build_object('m', z.m, 'orders', z.o, 'returned', z.r)$q$;
  b2 text := $q$jsonb_build_object('m', z.m, 'orders', z.o, 'returned', z.r, 'sold_amount', z.sa, 'returned_amount', z.ra)$q$;
  a3 text := $q$select b.month m, sum(b.orders) o, sum(b.returned) r from public.v_returns_month b$q$;
  b3 text := $q$select b.month m, sum(b.orders) o, sum(b.returned) r,
          sum(b.sold_amount) sa, sum(b.returned_amount) ra from public.v_returns_month b$q$;
  a4 text := $q$jsonb_build_object('employee_id', b.employee_id, 'orders', b.o, 'returned', b.r)$q$;
  b4 text := $q$jsonb_build_object('employee_id', b.employee_id, 'orders', b.o, 'returned', b.r, 'sold_amount', b.sa, 'returned_amount', b.ra)$q$;
  a5 text := $q$select employee_id, sum(orders) o, sum(returned) r from public.v_returns_month where$q$;
  b5 text := $q$select employee_id, sum(orders) o, sum(returned) r,
          sum(sold_amount) sa, sum(returned_amount) ra from public.v_returns_month where$q$;
begin
  def := pg_get_functiondef('public._lead_stats(uuid[],date,date)'::regprocedure);
  if position('return_rate_amt' in def) = 0 then
    if position(a1 in def) = 0 then raise exception '_lead_stats: ไม่พบจุดอัตราตีกลับ'; end if;
    execute replace(def, a1, b1);
  end if;
  def := pg_get_functiondef('public.sales_analytics(date,date,text,uuid)'::regprocedure);
  if position('returned_amount' in def) = 0 then
    if position(a2 in def) = 0 or position(a3 in def) = 0 or position(a4 in def) = 0 or position(a5 in def) = 0 then raise exception 'sales_analytics: ไม่พบจุดตีกลับ'; end if;
    execute replace(replace(replace(replace(def, a2, b2), a3, b3), a4, b4), a5, b5);
  end if;
  -- ค่ากลางทีม/อันดับในทีมของหน้าวิเคราะห์ลีด: เพิ่ม % ตีกลับตามยอดเงิน (ยิ่งต่ำยิ่งดี)
  def := pg_get_functiondef('public._lead_team_cmp(jsonb,uuid)'::regprocedure);
  if position('return_rate_amt' in def) = 0 then
    if position($q$('return_rate', false)$q$ in def) = 0 then raise exception '_lead_team_cmp: ไม่พบจุดอัตราตีกลับ'; end if;
    execute replace(def, $q$('return_rate', false)$q$, $q$('return_rate', false), ('return_rate_amt', false)$q$);
  end if;
end $$;

-- ----- migration 20270114_order_status -----
-- v1.33.6 สถานะออเดอร์ 4 สถานะ + ยกเลิก: เพิ่มยอดอยู่ระหว่างขนส่ง/ยกเลิก ในตารางรายคนและรายคน×วัน (ไม่แตะ EXP)
create or replace function public.returns_daily_stats(p_from date, p_to date, p_team text default null, p_emp uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); staff boolean := not public._lead_internal(); emps uuid[]; f date := date_trunc('month', p_from)::date; tm text;
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then raise exception 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 1 ปี)'; end if;
  if staff then
    if me is null then raise exception 'ไม่มีสิทธิ์'; end if;
    emps := array[me];
  elsif p_emp is not null then emps := array[p_emp];
  else select array_agg(e.id) into emps from public.employees e
       where (exists (select 1 from public.bc_return_daily x where x.employee_id = e.id and x.order_date between f and p_to)
              or exists (select 1 from public.tls_daily t where t.employee_id = e.id and t.work_date between p_from and p_to))
         and (coalesce(p_team, '') = '' or e.team = p_team or e.id in (select t.employee_id from public.tls_daily t where t.team = p_team and t.work_date between p_from and p_to));
  end if;
  emps := coalesce(emps, '{}');
  select team into tm from public.employees where id = me;
  return jsonb_build_object(
    'scope', case when staff then 'me' when p_emp is not null then 'person' else 'team' end,
    'last_date', (select max(order_date) from public.bc_return_daily),
    'days', coalesce((select jsonb_agg(jsonb_build_object('d', x.d, 'sold', x.so, 'sold_amt', x.sa, 'ret', x.ro, 'ret_amt', x.ra, 'pend', x.po, 'pend_amt', x.pa, 'canc', x.co, 'canc_amt', x.ca) order by x.d) from (
        select order_date d, sum(sold_orders) so, sum(sold_amount) sa, sum(returned_orders) ro, sum(returned_amount) ra,
               sum(pending_orders) po, sum(pending_amount) pa, sum(cancelled_orders) co, sum(cancelled_amount) ca
        from public.bc_return_daily where employee_id = any(emps) and order_date between f and p_to group by 1) x), '[]'::jsonb),
    'people', case when staff then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('employee_id', x.employee_id, 'nickname', coalesce(nullif(e.nickname, ''), e.emp_code), 'emp_code', e.emp_code, 'team', e.team,
        'sold', x.so, 'sold_amt', x.sa, 'ret', x.ro, 'ret_amt', x.ra, 'pend', x.po, 'pend_amt', x.pa, 'canc', x.co, 'canc_amt', x.ca)) from (
        select employee_id, sum(sold_orders) so, sum(sold_amount) sa, sum(returned_orders) ro, sum(returned_amount) ra, sum(pending_orders) po, sum(pending_amount) pa, sum(cancelled_orders) co, sum(cancelled_amount) ca
        from public.bc_return_daily where employee_id = any(emps) and order_date between p_from and p_to group by 1) x join public.employees e on e.id = x.employee_id), '[]'::jsonb) end,
    -- ผู้ดูแล: ตารางพนักงาน × วันที่สั่งซื้อ (ตารางสี)
    'matrix', case when staff then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('e', x.employee_id, 'd', x.order_date, 'so', x.sold_orders, 'sa', x.sold_amount, 'ro', x.returned_orders, 'ra', x.returned_amount, 'po', x.pending_orders, 'pa', x.pending_amount, 'co', x.cancelled_orders, 'ca', x.cancelled_amount) order by x.order_date)
        from public.bc_return_daily x where x.employee_id = any(emps) and x.order_date between p_from and p_to and (x.sold_orders > 0 or x.returned_orders > 0 or x.pending_orders > 0 or x.cancelled_orders > 0)), '[]'::jsonb) end,
    -- พนักงาน: ค่ากลางอัตราตีกลับของคนในทีมเดียวกัน (เฉพาะ % ไม่มียอดเงิน)
    'team_cmp', case when not staff then null else (
        with z as (select x.employee_id, sum(x.returned_orders)::numeric / sum(x.sold_orders) rt, sum(x.returned_amount) / nullif(sum(x.sold_amount), 0) rta from public.bc_return_daily x join public.employees e on e.id = x.employee_id
                   where e.team = tm and x.order_date between p_from and p_to group by 1 having sum(x.sold_orders) > 0)
        select jsonb_build_object('n', count(*), 'rate', percentile_cont(0.5) within group (order by z.rt), 'rate_amt', percentile_cont(0.5) within group (order by z.rta),
          -- สัดส่วนคนในทีมที่ตีกลับมากกว่าหรือเท่ากับเรา (ยิ่งสูงยิ่งดี)
          'better_than', case when (select rt from z where employee_id = me) is null then null else avg(case when z.rt >= (select rt from z where employee_id = me) then 1.0 else 0 end) end) from z) end
  );
end; $$;
grant execute on function public.returns_daily_stats(date, date, text, uuid) to authenticated;

-- ----- migration 20270115_order_lines -----
-- v1.33.9 สถานะออเดอร์รายออเดอร์ (เมนู "สถานะออเดอร์" ของผู้ดูแล): เก็บเลขออเดอร์ทุกใบจากไฟล์ Sales Lines เดิม
-- ไม่เปลี่ยนตัวเลขรวมรายวัน (bc_return_daily) · ตารางนี้ใช้ดูรายออเดอร์และ Export เท่านั้น · พนักงานอ่านไม่ได้
-- สถานะ: dl จัดส่งสำเร็จ (Delivered) · tr อยู่ระหว่างขนส่ง (Question) · rt ตีกลับ (Return) · cn ยกเลิก (Cancelled)
-- ยอดเงินแยกตามสถานะของแต่ละบรรทัด (ตรงกับยอดรวมรายวัน) · amount = ยอดของออเดอร์ (ไม่รวมบรรทัดที่ยกเลิก ยกเว้นออเดอร์ที่ยกเลิกทั้งใบ)
create table if not exists public.bc_orders (
  doc_no text not null,
  employee_id uuid not null references public.employees(id) on delete cascade,
  order_date date not null,
  status text not null check (status in ('dl', 'tr', 'rt', 'cn')),
  bc_status text,
  platform_no text,
  amount numeric(14,2) not null default 0,
  amt_dl numeric(14,2) not null default 0,
  amt_tr numeric(14,2) not null default 0,
  amt_rt numeric(14,2) not null default 0,
  amt_cn numeric(14,2) not null default 0,
  ret_date date,
  reason text,
  ship_date date,
  imported_at timestamptz not null default now(),
  primary key (doc_no, employee_id));
-- สาเหตุ/หมายเหตุ และวันที่จัดส่ง: เก็บเมื่อไฟล์ BC มีคอลัมน์นั้น (ไม่มี = ว่าง ไม่เดา)
alter table public.bc_orders add column if not exists reason text, add column if not exists ship_date date;
create index if not exists bc_orders_date on public.bc_orders (order_date, employee_id);
alter table public.bc_orders enable row level security;
-- อ่านผ่าน order_status_list (ผู้ดูแลเท่านั้น) · ไม่เปิดให้อ่านตารางตรง
drop policy if exists bc_orders_select on public.bc_orders;
revoke all on public.bc_orders from anon, authenticated;
-- วันที่ × ทีม ที่นำเข้าพร้อมรายออเดอร์แล้ว (วันที่นำเข้าก่อน v1.33.9 = false ต้องนำเข้าใหม่จึงจะเห็นเลขออเดอร์)
alter table public.bc_return_daily_cover add column if not exists has_orders boolean not null default false;

create or replace function public._bc_orders_put(p_from date, p_to date, p_teams text[], p_rows jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into public.bc_orders as o (doc_no, employee_id, order_date, status, bc_status, platform_no, amount, amt_dl, amt_tr, amt_rt, amt_cn, ret_date, reason, ship_date)
  select trim(j ->> 'no'), em.id, (j ->> 'd')::date, j ->> 'st', nullif(j ->> 'bs', ''), nullif(j ->> 'pf', ''),
         case when j ->> 'st' = 'cn' then coalesce((j ->> 'cn')::numeric, 0) else coalesce((j ->> 'dl')::numeric, 0) + coalesce((j ->> 'tr')::numeric, 0) + coalesce((j ->> 'rt')::numeric, 0) end,
         coalesce((j ->> 'dl')::numeric, 0), coalesce((j ->> 'tr')::numeric, 0), coalesce((j ->> 'rt')::numeric, 0), coalesce((j ->> 'cn')::numeric, 0), nullif(j ->> 'rd', '')::date,
         nullif(left(trim(j ->> 'rs'), 300), ''), nullif(j ->> 'sd', '')::date
    from jsonb_array_elements(case when jsonb_typeof(p_rows) = 'array' then p_rows else '[]'::jsonb end) j
    join public.employees em on upper(em.emp_code) = upper(trim(j ->> 'emp_code'))
   where coalesce(trim(j ->> 'no'), '') <> '' and j ->> 'st' in ('dl', 'tr', 'rt', 'cn')
     and (j ->> 'd')::date between p_from and p_to and em.team = any(p_teams)
  on conflict (doc_no, employee_id) do update set order_date = excluded.order_date, status = excluded.status, bc_status = excluded.bc_status,
    platform_no = excluded.platform_no, amount = excluded.amount, amt_dl = excluded.amt_dl, amt_tr = excluded.amt_tr, amt_rt = excluded.amt_rt,
    amt_cn = excluded.amt_cn, ret_date = excluded.ret_date, reason = excluded.reason, ship_date = excluded.ship_date, imported_at = now();
  get diagnostics n = row_count; return n;
end; $$;
revoke all on function public._bc_orders_put(date, date, text[], jsonb) from public, anon, authenticated;

drop function if exists public.returns_daily_import(date, date, jsonb, jsonb);
create or replace function public.returns_daily_import(p_from date, p_to date, p_rows jsonb, p_dates jsonb default '[]'::jsonb, p_orders jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ok int := 0; miss text[] := '{}'; r jsonb; e uuid; d date; teams text[]; months date[]; synced date[] := '{}'; mo date; tm text;
begin
  if not (public.has_perm('manageSales') or public.has_perm('manageUsers')) then raise exception 'ไม่มีสิทธิ์นำเข้าข้อมูลตีกลับ'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'ช่วงวันที่ไม่ถูกต้อง'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'ไม่มีแถวข้อมูล'; end if;
  select array_agg(distinct x.team) into teams from public.employees x
   where x.team is not null and upper(x.emp_code) in (select upper(trim(j ->> 'emp_code')) from jsonb_array_elements(p_rows) j);
  if teams is null then raise exception 'ไม่พบรหัสพนักงานในไฟล์ที่ตรงกับระบบ TSM'; end if;
  delete from public.bc_return_daily x using public.employees em
   where em.id = x.employee_id and x.order_date between p_from and p_to and em.team = any(teams);
  delete from public.bc_return_dates x using public.employees em
   where em.id = x.employee_id and x.order_date between p_from and p_to and em.team = any(teams);
  -- รายออเดอร์ (เลขออเดอร์ · สถานะ): แทนที่ช่วงเดียวกัน เฉพาะทีมในไฟล์ · ไฟล์ที่ไม่ส่งรายออเดอร์มา (null) ไม่แตะของเดิม
  if jsonb_typeof(p_orders) = 'array' then
    delete from public.bc_orders x using public.employees em
     where em.id = x.employee_id and x.order_date between p_from and p_to and em.team = any(teams);
    perform public._bc_orders_put(p_from, p_to, teams, p_orders);
  end if;
  insert into public.bc_return_dates (order_date, employee_id, ret_date, orders, amount)
  select (j ->> 'd')::date, em.id, nullif(j ->> 'rd', '')::date, greatest(coalesce((j ->> 'orders')::int, 0), 0), coalesce((j ->> 'amount')::numeric, 0)
    from jsonb_array_elements(case when jsonb_typeof(p_dates) = 'array' then p_dates else '[]'::jsonb end) j
    join public.employees em on upper(em.emp_code) = upper(trim(j ->> 'emp_code'))
   where (j ->> 'd')::date between p_from and p_to and em.team = any(teams);
  for r in select * from jsonb_array_elements(p_rows) loop
    d := (r ->> 'd')::date;
    if d is null or d < p_from or d > p_to then continue; end if;
    select id into e from public.employees where upper(emp_code) = upper(trim(r ->> 'emp_code'));
    if e is null then if not (r ->> 'emp_code') = any(miss) then miss := miss || (r ->> 'emp_code'); end if; continue; end if;
    insert into public.bc_return_daily (order_date, employee_id, sold_orders, sold_amount, returned_orders, returned_amount, pending_orders, pending_amount, cancelled_orders, cancelled_amount)
    values (d, e, greatest(coalesce((r ->> 'sold_orders')::int, 0), 0), coalesce((r ->> 'sold_amount')::numeric, 0),
            greatest(coalesce((r ->> 'returned_orders')::int, 0), 0), coalesce((r ->> 'returned_amount')::numeric, 0),
            greatest(coalesce((r ->> 'pending_orders')::int, 0), 0), coalesce((r ->> 'pending_amount')::numeric, 0),
            greatest(coalesce((r ->> 'cancelled_orders')::int, 0), 0), coalesce((r ->> 'cancelled_amount')::numeric, 0))
    on conflict (order_date, employee_id) do update set sold_orders = public.bc_return_daily.sold_orders + excluded.sold_orders,
      sold_amount = public.bc_return_daily.sold_amount + excluded.sold_amount, returned_orders = public.bc_return_daily.returned_orders + excluded.returned_orders,
      returned_amount = public.bc_return_daily.returned_amount + excluded.returned_amount,
      pending_orders = public.bc_return_daily.pending_orders + excluded.pending_orders, pending_amount = public.bc_return_daily.pending_amount + excluded.pending_amount,
      cancelled_orders = public.bc_return_daily.cancelled_orders + excluded.cancelled_orders, cancelled_amount = public.bc_return_daily.cancelled_amount + excluded.cancelled_amount, updated_at = now(), updated_by = auth.uid();
    ok := ok + 1;
  end loop;
  insert into public.bc_return_daily_cover (order_date, team)
  select g::date, t from generate_series(p_from, p_to, interval '1 day') g, unnest(teams) t
  on conflict (order_date, team) do update set imported_at = now(), imported_by = auth.uid(),
    has_orders = case when jsonb_typeof(p_orders) = 'array' then true else public.bc_return_daily_cover.has_orders end;
  if jsonb_typeof(p_orders) = 'array' then
    update public.bc_return_daily_cover set has_orders = true where order_date between p_from and p_to and team = any(teams);
  end if;
  -- รวมเป็นรายเดือนเฉพาะทีม × เดือนที่ข้อมูลรายวันครบทุกวัน
  select array_agg(distinct date_trunc('month', g)::date) into months from generate_series(p_from, p_to, interval '1 day') g;
  foreach mo in array months loop
    foreach tm in array teams loop
      if (select count(*) from public.bc_return_daily_cover c where c.team = tm and c.order_date between mo and (mo + interval '1 month - 1 day')::date)
         = extract(day from (mo + interval '1 month - 1 day'))::int then
        delete from public.bc_returns b using public.employees em where em.id = b.employee_id and b.month = mo and em.team = tm;
        insert into public.bc_returns (month, employee_id, orders, returned)
        select mo, x.employee_id, sum(x.sold_orders), sum(x.returned_orders) from public.bc_return_daily x join public.employees em on em.id = x.employee_id
         where em.team = tm and x.order_date between mo and (mo + interval '1 month - 1 day')::date group by x.employee_id
        on conflict (month, employee_id) do update set orders = excluded.orders, returned = excluded.returned, updated_at = now();
        synced := synced || mo;
      end if;
    end loop;
  end loop;
  -- เดือนที่เลยวันตัดรอบแล้ว: คิด EXP ตีกลับใหม่จากไฟล์นี้ (ยึดวันที่ตีกลับ ผลเท่าเดิมไม่ว่านำเข้าวันไหน)
  foreach mo in array months loop
    if public._returns_cutoff(mo) <= public._bkk_today() then perform public._returns_settle(mo); end if;
  end loop;
  perform public._game_sync_levels();
  return jsonb_build_object('from', p_from, 'to', p_to, 'saved', ok, 'unknown', to_jsonb(miss), 'teams', to_jsonb(teams),
    'months_synced', (select coalesce(jsonb_agg(distinct m), '[]'::jsonb) from unnest(synced) m));
end; $$;

-- ส่งรายออเดอร์ที่เหลือเป็นชุด (ไฟล์ใหญ่) หลัง returns_daily_import ชุดแรก · ทีมต้องอยู่ในช่วงที่เพิ่งนำเข้า
create or replace function public.bc_orders_append(p_from date, p_to date, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare teams text[]; n int;
begin
  if not (public.has_perm('manageSales') or public.has_perm('manageUsers')) then raise exception 'ไม่มีสิทธิ์นำเข้าข้อมูลตีกลับ'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'ช่วงวันที่ไม่ถูกต้อง'; end if;
  select array_agg(distinct x.team) into teams from public.employees x
   where x.team is not null and upper(x.emp_code) in (select upper(trim(j ->> 'emp_code')) from jsonb_array_elements(p_rows) j);
  n := public._bc_orders_put(p_from, p_to, coalesce(teams, '{}'), p_rows);
  return jsonb_build_object('saved', n);
end; $$;

-- ผู้ดูแล: รายการออเดอร์ทุกสถานะในช่วงที่เลือก (ไม่เกิน 93 วัน) + วันที่ที่ยังไม่มีเลขออเดอร์ (นำเข้าก่อน v1.33.9)
create or replace function public.order_status_list(p_from date, p_to date, p_team text default null, p_emp uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public._lead_internal() then raise exception 'ไม่มีสิทธิ์'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 92 then raise exception 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 3 เดือน)'; end if;
  return jsonb_build_object(
    'orders', coalesce((select jsonb_agg(jsonb_build_array(o.doc_no, o.order_date, o.employee_id, o.status, o.amount, o.bc_status, o.platform_no, o.ret_date, o.reason, o.ship_date) order by o.order_date, o.doc_no)
        from public.bc_orders o join public.employees e on e.id = o.employee_id
       where o.order_date between p_from and p_to and (coalesce(p_team, '') = '' or e.team = p_team) and (p_emp is null or o.employee_id = p_emp)), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'emp_code', e.emp_code, 'nickname', coalesce(nullif(e.nickname, ''), e.emp_code), 'team', e.team) order by e.emp_code)
        from public.employees e where e.id in (select distinct employee_id from public.bc_orders where order_date between p_from and p_to)
          or e.id in (select distinct employee_id from public.bc_return_daily where order_date between p_from and p_to)), '[]'::jsonb),
    -- วันที่มีตัวเลขรวมแล้วแต่ยังไม่มีรายออเดอร์ (ต้องนำเข้าไฟล์วันนั้นใหม่)
    'missing', coalesce((select jsonb_agg(distinct c.order_date order by c.order_date) from public.bc_return_daily_cover c
       where c.order_date between p_from and p_to and not c.has_orders and (coalesce(p_team, '') = '' or c.team = p_team)
         and exists (select 1 from public.bc_return_daily x join public.employees e on e.id = x.employee_id where x.order_date = c.order_date and e.team = c.team)), '[]'::jsonb),
    'last_date', (select max(order_date) from public.bc_return_daily));
end; $$;
-- พนักงาน: ออเดอร์ของตัวเองที่ยังไม่สำเร็จ (อยู่ระหว่างขนส่ง · ตีกลับ · ยกเลิก) + อัตราของตัวเองเทียบค่าเฉลี่ยทีม (เฉพาะ % ไม่มีตัวเลขหรือยอดเงินของคนอื่น)
create or replace function public.my_order_status(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); tm text;
begin
  if me is null then raise exception 'ไม่มีสิทธิ์'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 92 then raise exception 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 3 เดือน)'; end if;
  select team into tm from public.employees where id = me;
  return jsonb_build_object(
    'me', (select jsonb_build_object('dl', coalesce(sum(sold_orders - returned_orders), 0), 'rt', coalesce(sum(returned_orders), 0), 'tr', coalesce(sum(pending_orders), 0), 'cn', coalesce(sum(cancelled_orders), 0),
        'a_dl', coalesce(sum(sold_amount - returned_amount), 0), 'a_rt', coalesce(sum(returned_amount), 0), 'a_tr', coalesce(sum(pending_amount), 0), 'a_cn', coalesce(sum(cancelled_amount), 0))
      from public.bc_return_daily where employee_id = me and order_date between p_from and p_to),
    -- ค่าเฉลี่ยทีม = อัตรารวมของทั้งทีม (ต้องมีอย่างน้อย 3 คนจึงแสดง)
    'team', (select case when count(distinct x.employee_id) < 3 then null else jsonb_build_object('n', count(distinct x.employee_id),
        'rt', sum(x.returned_orders)::numeric / nullif(sum(x.sold_orders), 0),
        'cn', sum(x.cancelled_orders)::numeric / nullif(sum(x.sold_orders + x.pending_orders + x.cancelled_orders), 0),
        'tr', sum(x.pending_orders)::numeric / nullif(sum(x.sold_orders + x.pending_orders + x.cancelled_orders), 0)) end
      from public.bc_return_daily x join public.employees e on e.id = x.employee_id where e.team = tm and x.order_date between p_from and p_to),
    'orders', coalesce((select jsonb_agg(jsonb_build_array(o.doc_no, o.order_date, o.status, o.amount, o.bc_status, o.platform_no, o.ret_date, o.reason, o.ship_date) order by o.order_date desc, o.doc_no)
        from public.bc_orders o where o.employee_id = me and o.order_date between p_from and p_to and o.status <> 'dl'), '[]'::jsonb),
    'missing', coalesce((select jsonb_agg(c.order_date order by c.order_date) from public.bc_return_daily_cover c
       where c.team = tm and c.order_date between p_from and p_to and not c.has_orders
         and exists (select 1 from public.bc_return_daily x where x.employee_id = me and x.order_date = c.order_date)), '[]'::jsonb),
    'imported_at', (select max(c.imported_at) from public.bc_return_daily_cover c where c.team = tm),
    'last_date', (select max(order_date) from public.bc_return_daily where employee_id = me));
end; $$;
grant execute on function public.my_order_status(date, date) to authenticated;
grant execute on function public.returns_daily_import(date, date, jsonb, jsonb, jsonb), public.bc_orders_append(date, date, jsonb), public.order_status_list(date, date, text, uuid) to authenticated;

-- ----- migration 20270116_home_wow -----
-- v1.33.9 หน้าแรกพนักงาน: ตัวเลขลีดของเมื่อวาน (ไว้เทียบกับวันนี้) + ผลศึกทีมของเมื่อวาน
-- ใช้ข้อมูลที่มีอยู่แล้วทั้งหมด (ลีด เป้า ตารางกะ) ไม่มีการนำเข้าใหม่ · เห็นเฉพาะของตัวเอง / ระดับทีม เป็น % และจำนวนออเดอร์
create or replace function public.my_today_leads()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); t date := public._bkk_today(); r record; p record;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  select * into r from public._mission_leads(array[me], t, t, null);
  select * into p from public._mission_leads(array[me], t - 1, t - 1, null);
  return jsonb_build_object('date', t, 'called', r.called, 'sold', r.sold, 'amt', r.amt,
    'prev', jsonb_build_object('date', t - 1, 'called', p.called, 'sold', p.sold, 'amt', p.amt),
    'last_tls', (select max(work_date) from public.tls_daily where employee_id = me));
end; $$;
grant execute on function public.my_today_leads() to authenticated;

-- ผลศึกของเมื่อวาน: รูปแบบเดียวกับ arena_today (ทีม ออเดอร์ คน % เป้า) คิดจากลีดของเมื่อวาน
create or replace function public.arena_yesterday()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t date := public._bkk_today() - 1; me uuid := public.my_employee();
begin
  if not public._arena_viewer() then raise exception 'ไม่มีสิทธิ์'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('team', team, 'orders', orders, 'people', people,
      'pct', case when target > 0 then round(amt / target * 100, 1) end, 'mine', team = (select e.team from public.employees e where e.id = me))
      order by case when target > 0 then amt / target end desc nulls last, orders desc) from (
    select x ->> 'team' team, sum((x ->> 'orders')::int) orders, count(*) filter (where x ->> 'leave' is null) people,
           sum((x ->> 'amt')::numeric) amt, sum(coalesce((x ->> 'target')::numeric, 0)) target
    from jsonb_array_elements(public._daily_rows(t)) x where x ->> 'team' is not null group by 1) z), '[]'::jsonb);
end; $$;
revoke all on function public.arena_yesterday() from public, anon;
grant execute on function public.arena_yesterday() to authenticated;

-- ----- migration 20270117_order_no -----
-- v1.33.10 เลขออเดอร์ที่พนักงานใช้ (เลข 6-8 หลัก เลือกจากคอลัมน์ในไฟล์ BC ตามรูปแบบค่า) + External Document No.
alter table public.bc_orders add column if not exists order_no text, add column if not exists ext_doc text;

create or replace function public._bc_orders_put(p_from date, p_to date, p_teams text[], p_rows jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into public.bc_orders as o (doc_no, employee_id, order_date, status, bc_status, platform_no, amount, amt_dl, amt_tr, amt_rt, amt_cn, ret_date, reason, ship_date, order_no, ext_doc)
  select trim(j ->> 'no'), em.id, (j ->> 'd')::date, j ->> 'st', nullif(j ->> 'bs', ''), nullif(j ->> 'pf', ''),
         case when j ->> 'st' = 'cn' then coalesce((j ->> 'cn')::numeric, 0) else coalesce((j ->> 'dl')::numeric, 0) + coalesce((j ->> 'tr')::numeric, 0) + coalesce((j ->> 'rt')::numeric, 0) end,
         coalesce((j ->> 'dl')::numeric, 0), coalesce((j ->> 'tr')::numeric, 0), coalesce((j ->> 'rt')::numeric, 0), coalesce((j ->> 'cn')::numeric, 0), nullif(j ->> 'rd', '')::date,
         nullif(left(trim(j ->> 'rs'), 300), ''), nullif(j ->> 'sd', '')::date,
         nullif(left(trim(j ->> 'on'), 60), ''), nullif(left(trim(j ->> 'ex'), 100), '')
    from jsonb_array_elements(case when jsonb_typeof(p_rows) = 'array' then p_rows else '[]'::jsonb end) j
    join public.employees em on upper(em.emp_code) = upper(trim(j ->> 'emp_code'))
   where coalesce(trim(j ->> 'no'), '') <> '' and j ->> 'st' in ('dl', 'tr', 'rt', 'cn')
     and (j ->> 'd')::date between p_from and p_to and em.team = any(p_teams)
  on conflict (doc_no, employee_id) do update set order_date = excluded.order_date, status = excluded.status, bc_status = excluded.bc_status,
    platform_no = excluded.platform_no, amount = excluded.amount, amt_dl = excluded.amt_dl, amt_tr = excluded.amt_tr, amt_rt = excluded.amt_rt,
    amt_cn = excluded.amt_cn, ret_date = excluded.ret_date, reason = excluded.reason, ship_date = excluded.ship_date,
    order_no = excluded.order_no, ext_doc = excluded.ext_doc, imported_at = now();
  get diagnostics n = row_count; return n;
end; $$;
revoke all on function public._bc_orders_put(date, date, text[], jsonb) from public, anon, authenticated;


-- ผู้ดูแล: รายการออเดอร์ทุกสถานะในช่วงที่เลือก (ไม่เกิน 93 วัน) + วันที่ที่ยังไม่มีเลขออเดอร์ (นำเข้าก่อน v1.33.9)
create or replace function public.order_status_list(p_from date, p_to date, p_team text default null, p_emp uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public._lead_internal() then raise exception 'ไม่มีสิทธิ์'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 92 then raise exception 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 3 เดือน)'; end if;
  return jsonb_build_object(
    'orders', coalesce((select jsonb_agg(jsonb_build_array(o.doc_no, o.order_date, o.employee_id, o.status, o.amount, o.bc_status, o.platform_no, o.ret_date, o.reason, o.ship_date, o.order_no) order by o.order_date, o.doc_no)
        from public.bc_orders o join public.employees e on e.id = o.employee_id
       where o.order_date between p_from and p_to and (coalesce(p_team, '') = '' or e.team = p_team) and (p_emp is null or o.employee_id = p_emp)), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'emp_code', e.emp_code, 'nickname', coalesce(nullif(e.nickname, ''), e.emp_code), 'team', e.team) order by e.emp_code)
        from public.employees e where e.id in (select distinct employee_id from public.bc_orders where order_date between p_from and p_to)
          or e.id in (select distinct employee_id from public.bc_return_daily where order_date between p_from and p_to)), '[]'::jsonb),
    -- วันที่มีตัวเลขรวมแล้วแต่ยังไม่มีรายออเดอร์ (ต้องนำเข้าไฟล์วันนั้นใหม่)
    'missing', coalesce((select jsonb_agg(distinct c.order_date order by c.order_date) from public.bc_return_daily_cover c
       where c.order_date between p_from and p_to and not c.has_orders and (coalesce(p_team, '') = '' or c.team = p_team)
         and exists (select 1 from public.bc_return_daily x join public.employees e on e.id = x.employee_id where x.order_date = c.order_date and e.team = c.team)), '[]'::jsonb),
    'last_date', (select max(order_date) from public.bc_return_daily));
end; $$;
-- พนักงาน: ออเดอร์ของตัวเองที่ยังไม่สำเร็จ (อยู่ระหว่างขนส่ง · ตีกลับ · ยกเลิก) + อัตราของตัวเองเทียบค่าเฉลี่ยทีม (เฉพาะ % ไม่มีตัวเลขหรือยอดเงินของคนอื่น)
create or replace function public.my_order_status(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); tm text;
begin
  if me is null then raise exception 'ไม่มีสิทธิ์'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 92 then raise exception 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 3 เดือน)'; end if;
  select team into tm from public.employees where id = me;
  return jsonb_build_object(
    'me', (select jsonb_build_object('dl', coalesce(sum(sold_orders - returned_orders), 0), 'rt', coalesce(sum(returned_orders), 0), 'tr', coalesce(sum(pending_orders), 0), 'cn', coalesce(sum(cancelled_orders), 0),
        'a_dl', coalesce(sum(sold_amount - returned_amount), 0), 'a_rt', coalesce(sum(returned_amount), 0), 'a_tr', coalesce(sum(pending_amount), 0), 'a_cn', coalesce(sum(cancelled_amount), 0))
      from public.bc_return_daily where employee_id = me and order_date between p_from and p_to),
    -- ค่าเฉลี่ยทีม = อัตรารวมของทั้งทีม (ต้องมีอย่างน้อย 3 คนจึงแสดง)
    'team', (select case when count(distinct x.employee_id) < 3 then null else jsonb_build_object('n', count(distinct x.employee_id),
        'rt', sum(x.returned_orders)::numeric / nullif(sum(x.sold_orders), 0),
        'cn', sum(x.cancelled_orders)::numeric / nullif(sum(x.sold_orders + x.pending_orders + x.cancelled_orders), 0),
        'tr', sum(x.pending_orders)::numeric / nullif(sum(x.sold_orders + x.pending_orders + x.cancelled_orders), 0)) end
      from public.bc_return_daily x join public.employees e on e.id = x.employee_id where e.team = tm and x.order_date between p_from and p_to),
    'orders', coalesce((select jsonb_agg(jsonb_build_array(o.doc_no, o.order_date, o.status, o.amount, o.bc_status, o.platform_no, o.ret_date, o.reason, o.ship_date, o.order_no) order by o.order_date desc, o.doc_no)
        from public.bc_orders o where o.employee_id = me and o.order_date between p_from and p_to and o.status <> 'dl'), '[]'::jsonb),
    'missing', coalesce((select jsonb_agg(c.order_date order by c.order_date) from public.bc_return_daily_cover c
       where c.team = tm and c.order_date between p_from and p_to and not c.has_orders
         and exists (select 1 from public.bc_return_daily x where x.employee_id = me and x.order_date = c.order_date)), '[]'::jsonb),
    'imported_at', (select max(c.imported_at) from public.bc_return_daily_cover c where c.team = tm),
    'last_date', (select max(order_date) from public.bc_return_daily where employee_id = me));
end; $$;
grant execute on function public.my_order_status(date, date) to authenticated;
grant execute on function public.order_status_list(date, date, text, uuid) to authenticated;


-- ----- migration 20270118_order_tickets -----
-- v1.33.17: Ticket ติดตามออเดอร์ · พนักงานติ๊กเลือกออเดอร์ของตัวเอง (1 หรือหลายรายการ) เปิด Ticket ถึงหัวหน้า
-- พร้อมหมายเหตุ + ความเร่งด่วน · หัวหน้า/ผู้ดูแล (บัญชีที่ไม่ใช่ STAFF) เห็นทุกทีม กรองตามทีมได้ ตอบกลับและเปลี่ยนสถานะได้
-- ตารางเปิด RLS ไม่มี policy: อ่าน/เขียนผ่านฟังก์ชันด้านล่างเท่านั้น · รันซ้ำได้
create table if not exists public.order_tickets (
  id uuid primary key default gen_random_uuid(),
  ref bigint generated always as identity,
  employee_id uuid not null references public.employees(id) on delete cascade,
  team text,
  urgency text not null default 'normal' check (urgency in ('normal', 'urgent', 'critical')),
  note text,
  status text not null default 'open' check (status in ('open', 'doing', 'closed')),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz,
  staff_at timestamptz not null default now(),   -- ความเคลื่อนไหวล่าสุดจากพนักงาน
  sup_at timestamptz,                            -- ความเคลื่อนไหวล่าสุดจากหัวหน้า (ตอบ / เปลี่ยนสถานะ)
  staff_seen_at timestamptz,
  sup_seen_at timestamptz);
create index if not exists order_tickets_emp on public.order_tickets (employee_id, created_at desc);
create index if not exists order_tickets_created on public.order_tickets (created_at desc);
create index if not exists order_tickets_status on public.order_tickets (status) where status <> 'closed';

create table if not exists public.order_ticket_items (
  ticket_id uuid not null references public.order_tickets(id) on delete cascade,
  doc_no text not null,
  order_no text,
  order_date date,
  status text,
  bc_status text,
  amount numeric(14,2),
  primary key (ticket_id, doc_no));
create index if not exists order_ticket_items_doc on public.order_ticket_items (doc_no);

create table if not exists public.order_ticket_msgs (
  id bigint generated always as identity primary key,
  ticket_id uuid not null references public.order_tickets(id) on delete cascade,
  author uuid default auth.uid(),
  is_staff boolean not null default false,
  body text,
  new_status text,
  created_at timestamptz not null default now());
create index if not exists order_ticket_msgs_t on public.order_ticket_msgs (ticket_id, id);

alter table public.order_tickets enable row level security;
alter table public.order_ticket_items enable row level security;
alter table public.order_ticket_msgs enable row level security;
revoke all on public.order_tickets, public.order_ticket_items, public.order_ticket_msgs from public, anon, authenticated;

-- สิทธิ์ Ticket ตั้งได้ในบทบาท (ผู้ดูแลระบบ > บทบาทและสิทธิ์) และบังคับที่ฐานข้อมูล
--   ticketView   ดู Ticket และได้รับแจ้งเตือน · ticketTeams = ทีมที่รับ (ว่าง = ทุกทีม)
--   ticketManage ตอบ เปลี่ยนสถานะ และปิด Ticket (ในทีมที่รับ)
--   ticketOpen   (บทบาทพนักงาน) เปิด Ticket จากรายการออเดอร์ของตัวเอง
--   hideMenus    เมนูที่บทบาทนี้ไม่เห็น (ว่าง = เห็นทุกเมนูตามสิทธิ์)
-- ค่าเริ่มต้นเหมือนเดิม: ทุกบทบาทฝั่งหัวหน้าดูได้ทุกทีม · บทบาทที่จัดตาราง/พนักงาน/ผู้ใช้ได้ จัดการ Ticket ได้ · พนักงานเปิด Ticket ได้
update public.roles set permissions = permissions || jsonb_build_object('ticketView', true, 'ticketTeams', '[]'::jsonb,
    'ticketManage', coalesce((permissions ->> 'manageRoster')::boolean, false) or coalesce((permissions ->> 'manageEmployees')::boolean, false)
      or coalesce((permissions ->> 'manageUsers')::boolean, false))
  where code <> 'STAFF' and not permissions ? 'ticketView';
update public.roles set permissions = permissions || '{"ticketOpen": true}'::jsonb where code = 'STAFF' and not permissions ? 'ticketOpen';
update public.roles set permissions = permissions || '{"hideMenus": []}'::jsonb where not permissions ? 'hideMenus';

drop function if exists public._ticket_mgr();
-- p_team = ทีมของ Ticket · p_any = ถามแค่ว่าเข้าถึง Ticket ได้บ้างไหม (ไม่ดูทีม)
create or replace function public._ticket_can(p_team text, p_manage boolean, p_any boolean default false) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select p.active and p.role <> 'STAFF'
    and coalesce((p.permissions ->> 'ticketView')::boolean, false)
    and (not p_manage or coalesce((p.permissions ->> 'ticketManage')::boolean, false))
    and not coalesce(p.permissions -> 'hideMenus' ? 'tickets', false)
    and (p_any or jsonb_array_length(coalesce(p.permissions -> 'ticketTeams', '[]'::jsonb)) = 0
         or (p_team is not null and p.permissions -> 'ticketTeams' ? p_team))
    from public.profiles p where p.id = auth.uid()), false);
$$;
revoke all on function public._ticket_can(text, boolean, boolean) from public, anon, authenticated;

-- สิทธิ์ของบัญชีพนักงานที่กำลังใช้แอปพนักงาน (มุมมองพนักงานของหัวหน้า = สิทธิ์ของพนักงานคนนั้น)
create or replace function public.my_staff_perms() returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select p.permissions from public.profiles p where p.employee_id = public.my_employee() and p.role = 'STAFF' order by p.active desc limit 1),
    (select permissions from public.roles where code = 'STAFF'), '{}'::jsonb)
    - 'viewAsTeams' - 'chatTeams' - 'missionTeams' - 'ticketTeams';
$$;
revoke all on function public.my_staff_perms() from public, anon;
grant execute on function public.my_staff_perms() to authenticated;

-- ข้อมูล Ticket หนึ่งใบเป็น jsonb (ใช้ทั้งฝั่งพนักงานและหัวหน้า) · p_staff = มุมมองพนักงาน (ไม่ส่งชื่อผู้ใช้ฝั่งหัวหน้า)
create or replace function public._ticket_json(t public.order_tickets, p_staff boolean) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', t.id, 'ref', t.ref, 'urgency', t.urgency, 'note', t.note, 'status', t.status, 'team', t.team,
    'created_at', t.created_at, 'updated_at', t.updated_at, 'closed_at', t.closed_at,
    'unread', case when p_staff then t.sup_at is not null and t.sup_at > coalesce(t.staff_seen_at, '-infinity'::timestamptz)
                   else t.staff_at > coalesce(t.sup_seen_at, '-infinity'::timestamptz) end,
    'items', coalesce((select jsonb_agg(jsonb_build_array(i.doc_no, i.order_no, i.order_date, i.status, i.amount, i.bc_status) order by i.order_date, i.doc_no)
      from public.order_ticket_items i where i.ticket_id = t.id), '[]'::jsonb),
    'msgs', coalesce((select jsonb_agg(jsonb_build_array(m.is_staff,
        case when m.is_staff then coalesce(e.nickname, e.emp_code) when p_staff then 'หัวหน้า' else coalesce(nullif(p.display_name, ''), p.email, 'หัวหน้า') end,
        m.body, m.new_status, m.created_at) order by m.id)
      from public.order_ticket_msgs m left join public.profiles p on p.id = m.author left join public.employees e on e.id = t.employee_id
      where m.ticket_id = t.id), '[]'::jsonb));
$$;
revoke all on function public._ticket_json(public.order_tickets, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------- ฝั่งพนักงาน
create or replace function public.my_ticket_open(p_docs text[], p_urgency text, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); docs text[]; tid uuid; r bigint; bad text;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if not coalesce((public.my_staff_perms() ->> 'ticketOpen')::boolean, true) or coalesce(public.my_staff_perms() -> 'hideMenus' ? 'orders', false)
    then raise exception 'บทบาทของคุณยังไม่ได้เปิดสิทธิ์เปิด Ticket'; end if;
  if p_urgency is null or p_urgency not in ('normal', 'urgent', 'critical') then raise exception 'เลือกระดับความเร่งด่วน'; end if;
  select array_agg(distinct d) into docs from unnest(p_docs) d where nullif(trim(d), '') is not null;
  if docs is null or cardinality(docs) = 0 then raise exception 'เลือกออเดอร์อย่างน้อย 1 รายการ'; end if;
  if cardinality(docs) > 100 then raise exception 'เปิดได้ครั้งละไม่เกิน 100 ออเดอร์'; end if;
  if length(coalesce(p_note, '')) > 2000 then raise exception 'หมายเหตุยาวเกิน 2,000 ตัวอักษร'; end if;
  select d into bad from unnest(docs) d where not exists (select 1 from public.bc_orders o where o.doc_no = d and o.employee_id = me) limit 1;
  if bad is not null then raise exception 'ไม่พบออเดอร์ % ในรายการของคุณ', bad; end if;
  select coalesce(o.order_no, i.doc_no) into bad from public.order_ticket_items i join public.order_tickets t on t.id = i.ticket_id
    left join public.bc_orders o on o.doc_no = i.doc_no and o.employee_id = me
    where t.employee_id = me and t.status <> 'closed' and i.doc_no = any(docs) limit 1;
  if bad is not null then raise exception 'ออเดอร์ % มี Ticket ที่ยังไม่ปิดอยู่แล้ว', bad; end if;
  insert into public.order_tickets (employee_id, team, urgency, note)
    values (me, (select team from public.employees where id = me), p_urgency, nullif(left(trim(coalesce(p_note, '')), 2000), ''))
    returning id, ref into tid, r;
  insert into public.order_ticket_items (ticket_id, doc_no, order_no, order_date, status, bc_status, amount)
    select tid, o.doc_no, o.order_no, o.order_date, o.status, o.bc_status, o.amount from public.bc_orders o where o.employee_id = me and o.doc_no = any(docs);
  return jsonb_build_object('id', tid, 'ref', r);
end; $$;

create or replace function public.my_tickets()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  return coalesce((select jsonb_agg(public._ticket_json(t, true) order by (t.status = 'closed'), t.created_at desc)
    from (select * from public.order_tickets where employee_id = me and (status <> 'closed' or created_at > now() - interval '400 days')
          order by created_at desc limit 200) t), '[]'::jsonb);
end; $$;

create or replace function public.my_ticket_badge()
returns int language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then return 0; end if;
  return (select count(*) from public.order_tickets where employee_id = me and sup_at is not null and sup_at > coalesce(staff_seen_at, '-infinity'::timestamptz));
end; $$;

create or replace function public.my_ticket_reply(p_id uuid, p_body text)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); st text;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if nullif(trim(coalesce(p_body, '')), '') is null then raise exception 'พิมพ์ข้อความก่อนส่ง'; end if;
  select status into st from public.order_tickets where id = p_id and employee_id = me for update;
  if not found then raise exception 'ไม่พบ Ticket'; end if;
  if st = 'closed' then raise exception 'Ticket นี้ปิดแล้ว · เปิด Ticket ใหม่ได้จากรายการออเดอร์'; end if;
  insert into public.order_ticket_msgs (ticket_id, is_staff, body) values (p_id, true, left(trim(p_body), 2000));
  update public.order_tickets set staff_at = now(), updated_at = now(), staff_seen_at = now() where id = p_id;
end; $$;

create or replace function public.my_ticket_seen(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then return; end if;
  update public.order_tickets set staff_seen_at = now() where id = p_id and employee_id = me;
end; $$;

-- ---------------------------------------------------------------- ฝั่งหัวหน้า / ผู้ดูแล
-- Ticket ที่ยังไม่ปิดทั้งหมด + Ticket ที่เปิดในช่วงวันที่เลือก (ไม่เกิน 366 วัน)
create or replace function public.ticket_list(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public._ticket_can(null, false, true) then raise exception 'ไม่มีสิทธิ์ดู Ticket'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then raise exception 'เลือกช่วงวันที่ไม่เกิน 1 ปี'; end if;
  return jsonb_build_object('can_edit', public._ticket_can(null, true, true), 'tickets', coalesce((
    select jsonb_agg(public._ticket_json(t, false) || jsonb_build_object('emp_id', e.id, 'emp_code', e.emp_code, 'nickname', e.nickname)
      order by t.created_at desc)
    from public.order_tickets t join public.employees e on e.id = t.employee_id
    where public._ticket_can(t.team, false) and (t.status <> 'closed' or (t.created_at >= p_from::timestamptz - interval '7 hours' and t.created_at < (p_to + 1)::timestamptz - interval '7 hours'))), '[]'::jsonb));
end; $$;

create or replace function public.ticket_badge()
returns int language plpgsql stable security definer set search_path = public as $$
begin
  if not public._ticket_can(null, false, true) then return 0; end if;
  return (select count(*) from public.order_tickets where public._ticket_can(team, false)
    and (status = 'open' or (status <> 'closed' and staff_at > coalesce(sup_seen_at, '-infinity'::timestamptz))));
end; $$;

create or replace function public.ticket_update(p_id uuid, p_status text, p_body text)
returns void language plpgsql security definer set search_path = public as $$
declare st text; tm text; ns text := nullif(p_status, ''); b text := nullif(trim(coalesce(p_body, '')), '');
begin
  if not public._ticket_can(null, true, true) then raise exception 'ไม่มีสิทธิ์จัดการ Ticket'; end if;
  if ns is not null and ns not in ('open', 'doing', 'closed') then raise exception 'สถานะไม่ถูกต้อง'; end if;
  select status, team into st, tm from public.order_tickets where id = p_id for update;
  if not found then raise exception 'ไม่พบ Ticket'; end if;
  if not public._ticket_can(tm, true) then raise exception 'ไม่มีสิทธิ์จัดการ Ticket ของทีมนี้'; end if;
  if ns = st then ns := null; end if;
  if ns is null and b is null then raise exception 'พิมพ์ข้อความหรือเปลี่ยนสถานะก่อนบันทึก'; end if;
  insert into public.order_ticket_msgs (ticket_id, is_staff, body, new_status) values (p_id, false, left(b, 2000), ns);
  update public.order_tickets set status = coalesce(ns, status), updated_at = now(), sup_at = now(), sup_seen_at = now(),
    closed_at = case when ns = 'closed' then now() when ns is not null then null else closed_at end where id = p_id;
end; $$;

create or replace function public.ticket_seen(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public._ticket_can(null, false, true) then return; end if;
  update public.order_tickets set sup_seen_at = now() where id = p_id and public._ticket_can(team, false);
end; $$;

revoke all on function public.my_ticket_open(text[], text, text), public.my_tickets(), public.my_ticket_badge(), public.my_ticket_reply(uuid, text),
  public.my_ticket_seen(uuid), public.ticket_list(date, date), public.ticket_badge(), public.ticket_update(uuid, text, text), public.ticket_seen(uuid) from public, anon;
grant execute on function public.my_ticket_open(text[], text, text), public.my_tickets(), public.my_ticket_badge(), public.my_ticket_reply(uuid, text),
  public.my_ticket_seen(uuid), public.ticket_list(date, date), public.ticket_badge(), public.ticket_update(uuid, text, text), public.ticket_seen(uuid) to authenticated;
notify pgrst, 'reload schema';

-- ----- migration 20270119_arena_nowin -----
-- v1.33.23 ศึกวันนี้: วันที่ไม่มีทีมไหนทำยอดได้ (ทุกทีม 0% หรือไม่มีข้อมูล) ไม่มีผู้ชนะ และไม่ได้แต้มลีก
-- เดิม rank() ให้ทุกทีมที่เสมอกันที่ 0 เป็นอันดับ 1 ทำให้ได้แต้มชนะกันหมด
create or replace function public._arena_days(p_from date, p_to date)
returns table (day date, team text, pct numeric, orders int, people int, place int)
language sql stable security definer set search_path = public as $$
  with d as (
    select x.work_date as day, e.team, sum(x.sales) filter (where dt.target > 0) s, sum(dt.target) filter (where x.sales is not null) tg,
           sum(x.orders)::int orders, count(distinct e.id)::int people
    from public.tls_daily x join public.employees e on e.id = x.employee_id
    left join public.daily_targets dt on dt.employee_id = x.employee_id and dt.work_date = x.work_date
    where x.work_date between p_from and p_to and e.team is not null and x.sales is not null
    group by 1, 2)
  select day, team, round(s / nullif(tg, 0) * 100, 1), orders, people,
         case when coalesce(s / nullif(tg, 0), 0) > 0 then rank() over (partition by day order by s / nullif(tg, 0) desc nulls last)::int end
  from d
$$;
create or replace function public.arena_settle_weeks()
returns int language plpgsql security definer set search_path = public as $$
declare cfg jsonb := public._setting('arena') -> 'league'; wk date; champ record; n int := 0; bonus int := coalesce((cfg ->> 'weekly_bonus_exp')::int, 0);
  w int := coalesce((cfg ->> 'win_points')::int, 3); s int := coalesce((cfg ->> 'second_points')::int, 1);
begin
  perform public._game_guard();
  if not coalesce((cfg ->> 'enabled')::boolean, true) then return 0; end if;
  for wk in select generate_series(date_trunc('week', public._bkk_today())::date - 28, date_trunc('week', public._bkk_today())::date - 7, interval '7 days')::date loop
    continue when exists (select 1 from public.arena_champions where week_start = wk);
    select team, sum(case place when 1 then w when 2 then s else 0 end)::int pts, avg(pct) ap into champ
    from public._arena_days(wk, wk + 6) group by team order by 2 desc, 3 desc nulls last limit 1;
    continue when champ.team is null or coalesce(champ.pts, 0) = 0;  -- ทั้งสัปดาห์ไม่มีทีมได้แต้ม = ไม่มีแชมป์
    insert into public.arena_champions (week_start, team, points) values (wk, champ.team, champ.pts);
    if bonus > 0 then
      insert into public.exp_ledger (employee_id, day, kind, ref, points, note)
      select e.id, wk + 6, 'league', wk::text, bonus, 'ทีม ' || champ.team || ' แชมป์ประจำสัปดาห์'
      from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active where e.team = champ.team
      on conflict (employee_id, kind, day, ref) do nothing;
    end if;
    insert into public.team_feed (team, kind, body) values ('*', 'league_champion', jsonb_build_object('team', champ.team, 'week', wk, 'points', champ.pts));
    n := n + 1;
  end loop;
  return n;
end; $$;
revoke all on function public._arena_days(date, date) from public, anon, authenticated;
notify pgrst, 'reload schema';

-- ----- migration 20270120_today_from_leads -----
-- v1.33.24: แท็บ "วันนี้" ของไต่อันดับ ใช้ยอดที่บันทึกในลีด (ออเดอร์ · % เทียบเป้ารายวัน) แทนข้อมูลนำเข้า BC ที่เข้าช้า 1 วัน
-- รายเดือนคงเดิมทุกอย่าง
create or replace function public.my_leaderboard(p_period text, p_date date default null)
returns table (nickname text, emp_code text, is_me boolean, orders bigint, pct_target numeric, conversion numeric, qa_score numeric, return_rate numeric, return_rate_amt numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee(); tm text; d date := coalesce(p_date, public._bkk_today()); f date; t date;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if p_period not in ('day', 'month') then raise exception 'ช่วงเวลาไม่ถูกต้อง'; end if;
  select team into tm from public.employees where id = me;
  if p_period = 'day' then
    -- วันนี้: ออเดอร์และ % เป้า นับจากยอดที่บันทึกในลีด (แบบเดียวกับศึกวันนี้) เพราะ BC เข้าช้า 1 วัน
    -- Conversion ยังใช้ข้อมูลนำเข้า (ลีดไม่มีจำนวนสายที่รับ) · QA/ตีกลับ เป็นรายเดือนเหมือนเดิม
    return query
    select r ->> 'nickname', r ->> 'emp_code', (r ->> 'employee_id')::uuid = me,
           (r ->> 'orders')::bigint,
           case when (r ->> 'target')::numeric > 0 then round((r ->> 'amt')::numeric / (r ->> 'target')::numeric * 100, 1) end,
           case when (r ->> 'answered')::numeric > 0 then round((r ->> 'tls_orders')::numeric / (r ->> 'answered')::numeric * 100, 1) end,
           null::numeric, null::numeric, null::numeric
    from jsonb_array_elements(public._daily_rows(d)) r
    where r ->> 'team' = tm
      and ((r ->> 'orders')::int > 0 or (r ->> 'amt')::numeric > 0 or (r ->> 'tls_orders') is not null
           or ((r ->> 'target')::numeric > 0 and r ->> 'leave' is null) or (r ->> 'employee_id')::uuid = me);
    return;
  end if;
  if false then f := d; t := d; else f := date_trunc('month', d)::date; t := least(d, (date_trunc('month', d) + interval '1 month - 1 day')::date); end if;
  return query
  select e.nickname, e.emp_code, e.id = me,
         sum(x.orders)::bigint,
         case when sum(dt.target) filter (where x.sales is not null) > 0
              then round(sum(x.sales) filter (where dt.target is not null) / sum(dt.target) filter (where x.sales is not null) * 100, 1) end,
         case when sum(x.answered) > 0 then round(sum(x.orders)::numeric / sum(x.answered) * 100, 1) end,
         case when p_period = 'month' then (select round((q.staff_view ->> 'qa_score')::numeric * 100, 1) from public.qam_people q
                                            where q.employee_id = e.id and q.month = f and coalesce((q.staff_view ->> 'evaluations')::int, 0) > 0 limit 1) end,
         case when p_period = 'month' then (select round(sum(b.returned)::numeric / nullif(sum(b.orders), 0) * 100, 1) from public.v_returns_month b where b.employee_id = e.id and b.month = f) end,
         case when p_period = 'month' then (select round(sum(b.returned_amount) / nullif(sum(b.sold_amount), 0) * 100, 1) from public.v_returns_month b
                                            where b.employee_id = e.id and b.month = f) end
  from public.employees e
  join public.employee_statuses s on s.name = e.status and s.is_active
  left join public.tls_daily x on x.employee_id = e.id and x.work_date between f and t
  left join public.daily_targets dt on dt.employee_id = e.id and dt.work_date = x.work_date and dt.target > 0
  where e.team = tm
  group by e.id, e.nickname, e.emp_code
  having count(x.work_date) > 0 or e.id = me;
end; $$;
revoke all on function public.my_leaderboard(text, date) from public, anon;
grant execute on function public.my_leaderboard(text, date) to authenticated;
-- การ์ด "เป้าวันนี้" บนหน้าแรก + "วันนี้ (จากลีด)" + ความท้าทายถึงเป้ารายวัน: ขาย/ยอด นับแบบเดียวกับศึกวันนี้ (_daily_rows)
-- เดิมนับเฉพาะผลลีดที่ตั้งเป็นขาย ไม่รวมยอดที่บันทึกในฟอร์มขาย (lead_sales) จึงเป็น 0 ทั้งที่มีออเดอร์
create or replace function public.my_today_leads()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); t date := public._bkk_today(); r record; p record; a jsonb; b jsonb;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  select * into r from public._mission_leads(array[me], t, t, null);
  select * into p from public._mission_leads(array[me], t - 1, t - 1, null);
  select x into a from jsonb_array_elements(public._daily_rows(t)) x where (x ->> 'employee_id')::uuid = me;
  select x into b from jsonb_array_elements(public._daily_rows(t - 1)) x where (x ->> 'employee_id')::uuid = me;
  return jsonb_build_object('date', t, 'called', r.called, 'sold', coalesce((a ->> 'orders')::int, r.sold), 'amt', coalesce((a ->> 'amt')::numeric, r.amt),
    'prev', jsonb_build_object('date', t - 1, 'called', p.called, 'sold', coalesce((b ->> 'orders')::int, p.sold), 'amt', coalesce((b ->> 'amt')::numeric, p.amt)),
    'last_tls', (select max(work_date) from public.tls_daily where employee_id = me));
end; $$;
grant execute on function public.my_today_leads() to authenticated;

notify pgrst, 'reload schema';

-- ----- migration 20270121_missions_today_leads -----
-- v1.33.25: ภารกิจ
-- 1) ลีดที่ขายได้ / ยอดขายจากลีด: นับยอดที่บันทึกในฟอร์มขาย (lead_sales) ด้วย แบบเดียวกับศึกวันนี้ (เดิมนับแค่ผลลีดที่ตั้งเป็นขาย)
-- 2) ภารกิจ/ดวลที่จบในวันเดียว วัดยอดขาย ออเดอร์ % เป้า จากลีดของวันนั้น (BC เข้าช้า 1 วัน) · หลายวันยังใช้ BC เหมือนเดิม
create or replace function public._mission_leads(p_emps uuid[], p_from date, p_to date, p_product text)
returns table (called int, sold int, amt numeric, held int)
language sql stable security definer set search_path = public as $$
  with r as (
    select rr.id, rr.outcome, rr.data, rr.assigned_at, rr.closed_at,
      exists (select 1 from public.lead_events ev where ev.round_id = rr.id and ev.kind = 'update' and ev.detail -> 'values' ? 'last'
              and (ev.at at time zone 'Asia/Bangkok')::date between p_from and p_to) touched,
      exists (select 1 from public.lead_events ev where ev.round_id = rr.id and ev.kind = 'update' and ev.detail -> 'values' ->> 'last' = rr.outcome
              and (ev.at at time zone 'Asia/Bangkok')::date between p_from and p_to) set_now,
      exists (select 1 from public.lead_sales s where s.round_id = rr.id and s.deleted_at is null) has_sales
    from public.lead_rounds rr join public.leads l on l.id = rr.lead_id
    where rr.employee_id = any(p_emps)
      and (rr.assigned_at is null or (rr.assigned_at at time zone 'Asia/Bangkok')::date <= p_to)
      and (rr.closed_at is null or (rr.closed_at at time zone 'Asia/Bangkok')::date >= p_from)
      and (coalesce(p_product, '') = '' or l.data ->> 'p' ilike '%' || p_product || '%' or l.data ->> 'code' = p_product)
  ), sale as (select label from public.lead_field_options where field_key = 'last' and coalesce((flags ->> 'needs_order')::boolean, false)),
  fs as (select count(*)::int n, coalesce(sum(s.total), 0) amt from public.lead_sales s join public.leads l on l.id = s.lead_id
         where s.employee_id = any(p_emps) and s.deleted_at is null and (s.created_at at time zone 'Asia/Bangkok')::date between p_from and p_to
           and (coalesce(p_product, '') = '' or l.data ->> 'p' ilike '%' || p_product || '%' or l.data ->> 'code' = p_product))
  select count(*) filter (where touched)::int,
         (count(*) filter (where set_now and not has_sales and outcome in (select label from sale)) + (select n from fs))::int,
         coalesce(sum(case when (data ->> 'amt') ~ '^-?[0-9]+(\.[0-9]+)?$' then (data ->> 'amt')::numeric end) filter (where set_now and not has_sales and outcome in (select label from sale)), 0) + (select amt from fs),
         count(*)::int
  from r
$$;

create or replace function public._mission_value(p_emps uuid[], p_metric text, p_from date, p_to date, p_params jsonb default '{}'::jsonb)
returns numeric language plpgsql stable security definer set search_path = public as $$
declare r record; v numeric; lt date := least(p_to, public._bkk_today());
begin
  if p_metric like 'lead\_%' then
    select * into r from public._mission_leads(p_emps, p_from, lt, p_params ->> 'product');
    return case p_metric when 'lead_called' then r.called when 'lead_sold' then r.sold when 'lead_amt' then r.amt
      when 'lead_close' then round(r.sold * 100.0 / nullif(r.called, 0), 1) when 'lead_sold_pct' then round(r.sold * 100.0 / nullif(r.held, 0), 1) end;
  end if;
  if p_from = p_to and p_metric in ('sales', 'orders', 'pct_target') then
    select sum((x ->> 'amt')::numeric) s, sum((x ->> 'orders')::int) o, sum((x ->> 'target')::numeric) filter (where (x ->> 'target')::numeric > 0) tg into r
    from jsonb_array_elements(public._daily_rows(p_from)) x where (x ->> 'employee_id')::uuid = any(p_emps);
    return case p_metric when 'sales' then coalesce(r.s, 0) when 'orders' then coalesce(r.o, 0) else round(r.s / nullif(r.tg, 0) * 100, 1) end;
  end if;
  if p_metric = 'callbacks' then
    select count(*) filter (where exists (select 1 from public.lead_events ev where ev.round_id = rr.id
                                            and (ev.at at time zone 'Asia/Bangkok')::date >= (rr.data ->> 'cb')::date)) * 100.0 / nullif(count(*), 0) into v
    from public.lead_rounds rr
    where rr.employee_id = any(p_emps) and coalesce(rr.data ->> 'cb', '') ~ '^\d{4}-\d{2}-\d{2}$'
      and (rr.data ->> 'cb')::date between p_from and least(p_to, public._bkk_today());
    return round(v, 1);
  end if;
  select sum(d.sales) s, sum(d.orders) o, sum(d.answered) a, sum(d.leads_called) c, sum(d.talk_hours) h,
         sum(t.target) filter (where d.sales is not null) tg, count(*) filter (where t.target > 0 and d.sales >= t.target) hit
    into r
  from public.tls_daily d left join public.daily_targets t on t.employee_id = d.employee_id and t.work_date = d.work_date and t.target > 0
  where d.employee_id = any(p_emps) and d.work_date between p_from and p_to;
  return case p_metric
    when 'sales' then coalesce(r.s, 0)
    when 'orders' then coalesce(r.o, 0)
    when 'answered' then coalesce(r.a, 0)
    when 'called' then coalesce(r.c, 0)
    when 'talk_hours' then round(coalesce(r.h, 0), 1)
    when 'days_hit' then coalesce(r.hit, 0)
    when 'pct_target' then round(r.s / nullif(r.tg, 0) * 100, 1)
    when 'conversion' then round(r.o::numeric / nullif(r.a, 0) * 100, 1)
    when 'basket' then round(r.s / nullif(r.o, 0))
    when 'per_hour' then round(r.s / nullif(r.h, 0))
    else null end;
end; $$;
revoke all on function public._mission_value(uuid[], text, date, date, jsonb), public._mission_leads(uuid[], date, date, text) from public, anon, authenticated;
notify pgrst, 'reload schema';

-- ----- migration 20270122_targets_workdays -----
-- v1.33.28 เป้ารายวันแหล่งเดียว (แบบ 3 ที่วันเลือก 18 ธ.ค.) + ลาครึ่งวัน + เทียบตารางตอนนำเข้า Runrat
-- เป้ารายวัน = เป้าเดือน × น้ำหนักวัน ÷ ผลรวมน้ำหนักวันทำงานตามแผนของเดือน
--   น้ำหนัก: วันหยุดในตาราง (OFF / PH / EXOFF ฯลฯ ที่ตั้งเป็นวันหยุด) และวัน WO = 0 · ลาครึ่งวัน = 0.5 · วันอื่น (รวมวันลาเต็มวัน) = 1
--   ยอดวัน WO เป็นโบนัส: นับรวมยอดเดือนและ % เทียบเป้า ไม่ทำให้ถึงเป้าติดกันขาด
-- เก็บผลไว้ในตาราง day_targets (คำนวณใหม่อัตโนมัติเมื่อแก้ตารางวันทำงาน เป้าเดือน หรือข้อมูลพนักงาน + ทุกคืน)
-- ชื่อ daily_targets เดิม (เลิกใช้ 15 ธ.ค.) เปลี่ยนเป็น daily_targets_old · ชื่อ daily_targets กลายเป็นวิวอ่านจาก day_targets
--   ทุกฟังก์ชันที่เคยอ่าน daily_targets จึงใช้เป้าชุดเดียวกับหน้าพนักงานทันที

do $$ begin
  if exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'daily_targets' and c.relkind = 'r') then
    alter table public.daily_targets rename to daily_targets_old;
    comment on table public.daily_targets_old is 'ประวัติเป้ารายวันเดิม (เลิกใช้ 2026-12-15) — ไม่มีส่วนไหนอ่านแล้ว';
  end if;
end $$;

-- ลาครึ่งวัน: วันที่มีกะ + ลาครึ่งวัน (ประเภทลาที่เปิดให้ลาครึ่งวันได้ ตั้งในข้อมูลหลัก)
alter table public.leave_types add column if not exists allow_half boolean not null default false;
alter table public.roster add column if not exists half_leave_code text references public.leave_types(code) on update cascade on delete restrict;
alter table public.staff_requests add column if not exists half boolean not null default false;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'roster_half_needs_shift') then
    alter table public.roster add constraint roster_half_needs_shift check (half_leave_code is null or shift_code is not null);
  end if;
  if not exists (select 1 from public.leave_types where allow_half) then
    update public.leave_types set allow_half = true where code in ('SL', 'BL', 'VAC');
  end if;
end $$;

create table if not exists public.day_targets (
  employee_id uuid not null references public.employees(id) on delete cascade,
  work_date date not null,
  weight numeric(3,2) not null,
  target numeric(14,2) not null,
  primary key (employee_id, work_date)
);
create index if not exists idx_day_targets_date on public.day_targets(work_date);
alter table public.day_targets enable row level security;
revoke all on public.day_targets from public, anon, authenticated;
comment on table public.day_targets is 'เป้ารายวัน (คำนวณอัตโนมัติ) = เป้าเดือน × น้ำหนักวัน ÷ ผลรวมน้ำหนัก · วันหยุด/WO น้ำหนัก 0 · ลาครึ่งวัน 0.5';

-- คำนวณเป้ารายวันของเดือน (ทุกคน หรือคนเดียว)
create or replace function public._refresh_day_targets(p_month date, p_emp uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare m0 date := date_trunc('month', p_month)::date; m1 date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
begin
  delete from public.day_targets where work_date between m0 and m1 and (p_emp is null or employee_id = p_emp);
  insert into public.day_targets (employee_id, work_date, weight, target)
  select z.employee_id, z.d, z.w, coalesce(round(z.target_sales * z.w / nullif(sum(z.w) over (partition by z.employee_id), 0), 2), 0)
  from (
    select tr.employee_id, d::date d, tr.target_sales,
      case when ro.shift_code = 'WO' or coalesce(lt.is_day_off, false) then 0 when ro.half_leave_code is not null then 0.5 else 1 end::numeric w
    from public._target_rows(m0, p_emp, null) tr
    cross join generate_series(m0, m1, interval '1 day') d
    left join public.roster ro on ro.employee_id = tr.employee_id and ro.work_date = d::date
    left join public.leave_types lt on lt.code = ro.leave_code
    where tr.target_sales > 0
  ) z;
end; $$;
revoke all on function public._refresh_day_targets(date, uuid) from public, anon, authenticated;

create or replace function public._dt_roster_trg() returns trigger language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in
    select distinct employee_id, date_trunc('month', work_date)::date m from (
      select employee_id, work_date from newrows union all select employee_id, work_date from oldrows) x
  loop perform public._refresh_day_targets(r.m, r.employee_id); end loop;
  return null;
end; $$;
create or replace function public._dt_roster_ins() returns trigger language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select distinct employee_id, date_trunc('month', work_date)::date m from newrows loop perform public._refresh_day_targets(r.m, r.employee_id); end loop;
  return null;
end; $$;
create or replace function public._dt_roster_del() returns trigger language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select distinct employee_id, date_trunc('month', work_date)::date m from oldrows loop perform public._refresh_day_targets(r.m, r.employee_id); end loop;
  return null;
end; $$;
drop trigger if exists day_targets_ins on public.roster;
drop trigger if exists day_targets_upd on public.roster;
drop trigger if exists day_targets_del on public.roster;
create trigger day_targets_ins after insert on public.roster referencing new table as newrows for each statement execute function public._dt_roster_ins();
create trigger day_targets_upd after update on public.roster referencing new table as newrows old table as oldrows for each statement execute function public._dt_roster_trg();
create trigger day_targets_del after delete on public.roster referencing old table as oldrows for each statement execute function public._dt_roster_del();

-- เป้าเดือนเปลี่ยน: คำนวณเดือนนั้นถึงเดือนหน้า (เป้าทีมใช้ต่อไปเดือนถัดไปจนกว่าจะตั้งใหม่)
create or replace function public._dt_target_trg() returns trigger language plpgsql security definer set search_path = public as $$
declare m date; m_from date := least(coalesce(new.month, old.month), coalesce(old.month, new.month)); m_to date := (date_trunc('month', public._bkk_today()) + interval '1 month')::date;
begin
  for m in select generate_series(greatest(m_from, (m_to - interval '24 month')::date), greatest(m_from, m_to), interval '1 month')::date loop
    perform public._refresh_day_targets(m, case when coalesce(new.team, old.team) is null then coalesce(new.employee_id, old.employee_id) end);
  end loop;
  return null;
end; $$;
drop trigger if exists day_targets_trg on public.sales_targets;
create trigger day_targets_trg after insert or update or delete on public.sales_targets for each row execute function public._dt_target_trg();

-- พนักงานเปลี่ยนสถานะ/ทีม: คำนวณเดือนก่อน เดือนนี้ เดือนหน้า
create or replace function public._dt_emp_trg() returns trigger language plpgsql security definer set search_path = public as $$
declare t date := date_trunc('month', public._bkk_today())::date;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status and new.team is not distinct from old.team then return null; end if;
  perform public._refresh_day_targets((t - interval '1 month')::date, new.id);
  perform public._refresh_day_targets(t, new.id);
  perform public._refresh_day_targets((t + interval '1 month')::date, new.id);
  return null;
end; $$;
drop trigger if exists day_targets_emp on public.employees;
create trigger day_targets_emp after insert or update of status, team on public.employees for each row execute function public._dt_emp_trg();

create or replace view public.daily_targets as
  select t.work_date, t.employee_id, t.target, 'auto'::text as source, t.weight from public.day_targets t;
comment on view public.daily_targets is 'เป้ารายวัน (อ่านจาก day_targets) · วันหยุดและวัน WO เป้า 0';
revoke all on public.daily_targets from public, anon, authenticated;

-- คำนวณครั้งแรก: ทุกเดือนที่มีเป้า (ย้อนหลังไม่เกิน 12 เดือน) ถึงเดือนหน้า
do $$ declare m date; begin
  for m in select generate_series(greatest(date_trunc('month', coalesce((select min(month) from public.sales_targets), public._bkk_today())), date_trunc('month', public._bkk_today()) - interval '12 month'),
                                  date_trunc('month', public._bkk_today()) + interval '1 month', interval '1 month')::date loop
    perform public._refresh_day_targets(m);
  end loop;
end $$;

-- ===== ลาครึ่งวัน: ยื่นคำขอ / อนุมัติ / ดูในปฏิทิน =====
drop function if exists public.my_leave_types();
create function public.my_leave_types()
returns table (code text, name text, color text, is_day_off boolean, allow_half boolean)
language sql stable security definer set search_path = public as $$
  select code, name, color, is_day_off, allow_half from public.leave_types where public.my_employee() is not null and active and requestable order by sort_order, code;
$$;

drop function if exists public.my_roster(date, date);
create function public.my_roster(p_from date, p_to date)
returns table (work_date date, shift_code text, shift_name text, start_time time, end_time time, work_mode text, leave_code text, leave_name text, note text, half_leave_code text, half_leave_name text)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  return query select r.work_date, r.shift_code, st.name, st.start_time, st.end_time, r.work_mode, r.leave_code, lt.name, r.note, r.half_leave_code, hl.name
  from public.roster r left join public.shift_types st on st.code = r.shift_code left join public.leave_types lt on lt.code = r.leave_code
    left join public.leave_types hl on hl.code = r.half_leave_code
  where r.employee_id = me and r.work_date between p_from and p_to order by 1;
end; $$;

-- ยื่นลา: p_half = ลาครึ่งวัน (วันเดียว · ประเภทลาที่เปิดให้ลาครึ่งวัน · วันนั้นต้องเป็นวันทำงาน)
drop function if exists public.submit_request(text, date, date, text, uuid, date, text);
create or replace function public.submit_request(p_kind text, p_from date, p_to date, p_leave_code text, p_with uuid, p_with_date date, p_reason text, p_half boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); rid uuid; mine text; theirs text; w text[] := '{}'; blk boolean; d date;
begin
  select mode = 'block' into blk from public.dayoff_rules where id = 1;
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if p_from is null or p_from < current_date - 31 then raise exception 'วันที่ไม่ถูกต้อง'; end if;
  if p_kind = 'leave' and coalesce(p_half, false) then
    if p_to is distinct from p_from then raise exception 'ลาครึ่งวันได้ครั้งละ 1 วัน'; end if;
    if not exists (select 1 from public.leave_types where code = p_leave_code and allow_half) then raise exception 'ประเภทลานี้ลาครึ่งวันไม่ได้'; end if;
    if exists (select 1 from public.roster where employee_id = me and work_date = p_from and shift_code is null) then raise exception 'วันนั้นเป็นวันหยุดหรือวันลาอยู่แล้ว'; end if;
    insert into public.staff_requests (employee_id, kind, date_from, date_to, leave_code, reason, half)
    values (me, 'leave', p_from, p_from, p_leave_code, nullif(trim(p_reason), ''), true) returning id into rid;
    return rid;
  end if;
  if p_kind = 'leave' then
    if p_to is null or p_to < p_from or p_to - p_from > 31 then raise exception 'ช่วงวันลาไม่ถูกต้อง (ไม่เกิน 31 วัน)'; end if;
    if not exists (select 1 from public.leave_types where code = p_leave_code) then raise exception 'ไม่รู้จักประเภทการลา'; end if;
    w := public._rule_issues(me, array(select generate_series(p_from, p_to, interval '1 day')::date), p_leave_code);
    if coalesce(blk, false) and cardinality(w) > 0 then raise exception 'ผิดกติกาวันหยุด: %', array_to_string(w, ' · '); end if;
    insert into public.staff_requests (employee_id, kind, date_from, date_to, leave_code, reason, rule_warnings)
    values (me, 'leave', p_from, p_to, p_leave_code, nullif(trim(p_reason), ''), nullif(w, '{}')) returning id into rid;
    return rid;
  end if;
  if p_kind not in ('swap', 'dayoff', 'move') then raise exception 'ประเภทคำขอไม่ถูกต้อง'; end if;
  if p_from < current_date then raise exception 'ขอสลับได้เฉพาะวันนี้หรือวันข้างหน้า'; end if;
  for d in select unnest(array[p_from, coalesce(p_with_date, p_from)]) loop
    if not exists (select 1 from public.roster where employee_id = me and work_date = d) then
      raise exception 'ยังไม่มีตารางวันหยุดของคุณวันที่ % — ให้หัวหน้านำเข้าหรือจัดตารางเดือนนั้นก่อน', to_char(d, 'DD/MM/YYYY'); end if;
  end loop;
  if p_kind = 'move' then
    if p_with_date is null or p_with_date = p_from or p_with_date < current_date then raise exception 'เลือกวันที่จะหยุดแทน'; end if;
    if public._works(me, p_from) then raise exception 'วันแรกต้องเป็นวันหยุดของคุณ (วันที่จะมาทำงานแทน)'; end if;
    if not public._works(me, p_with_date) then raise exception 'วันที่จะหยุดแทนต้องเป็นวันทำงานของคุณ'; end if;
    if exists (select 1 from public.staff_requests where status = 'pending' and employee_id = me and kind in ('dayoff', 'move')
               and (date_from in (p_from, p_with_date) or swap_date in (p_from, p_with_date))) then raise exception 'มีคำขอเกี่ยวกับวันนี้ที่ยังรออนุมัติอยู่แล้ว'; end if;
    w := public._rule_issues(me, array[p_with_date], coalesce((select leave_code from public.roster where employee_id = me and work_date = p_from), 'OFF'), array[p_from], false);
    if coalesce(blk, false) and cardinality(w) > 0 then raise exception 'ผิดกติกาวันหยุด: %', array_to_string(w, ' · '); end if;
    insert into public.staff_requests (employee_id, kind, date_from, date_to, swap_date, reason, rule_warnings)
    values (me, 'move', p_from, p_from, p_with_date, nullif(trim(p_reason), ''), nullif(w, '{}')) returning id into rid;
    return rid;
  end if;
  if p_with is null or p_with = me or not exists (select 1 from public.my_team_names() t where t.employee_id = p_with) then raise exception 'เลือกเพื่อนในทีมที่จะสลับด้วย'; end if;
  if exists (select 1 from public.staff_requests where status = 'pending' and kind in ('swap', 'dayoff') and employee_id = me and swap_with = p_with
             and (date_from in (p_from, coalesce(p_with_date, p_from)) or swap_date in (p_from, coalesce(p_with_date, p_from)))) then
    raise exception 'มีคำขอสลับกับคนนี้ในวันนี้ที่ยังรออยู่แล้ว';
  end if;
  if not exists (select 1 from public.roster where employee_id = p_with and work_date = p_from)
     or (p_kind = 'dayoff' and not exists (select 1 from public.roster where employee_id = p_with and work_date = p_with_date)) then
    raise exception 'ยังไม่มีตารางวันหยุดของเพื่อนในวันที่เลือก — ให้หัวหน้าจัดตารางก่อน'; end if;
  if p_kind = 'swap' then
    select coalesce(shift_code, leave_code) into mine from public.roster where employee_id = me and work_date = p_from;
    select coalesce(shift_code, leave_code) into theirs from public.roster where employee_id = p_with and work_date = p_from;
    if not public._works(me, p_from) then raise exception 'วันนั้นคุณไม่มีกะ — ถ้าอยากสลับวันหยุด ให้เลือก "สลับวันหยุด"'; end if;
    if not public._works(p_with, p_from) then raise exception 'วันนั้นเพื่อนไม่ได้เข้ากะ'; end if;
    if mine = theirs then raise exception 'วันนั้นทั้งสองคนอยู่กะเดียวกันแล้ว'; end if;
    insert into public.staff_requests (employee_id, kind, date_from, date_to, swap_with, swap_date, reason, partner_status)
    values (me, 'swap', p_from, p_from, p_with, p_from, nullif(trim(p_reason), ''), 'pending') returning id into rid;
  else
    if p_with_date is null or p_with_date = p_from or p_with_date < current_date then raise exception 'เลือกวันที่จะหยุดแทน'; end if;
    if public._works(me, p_from) then raise exception 'วันแรกต้องเป็นวันหยุดของคุณ'; end if;
    if not public._works(me, p_with_date) then raise exception 'วันที่จะหยุดแทนต้องเป็นวันที่คุณมีกะ'; end if;
    if not public._works(p_with, p_from) or public._works(p_with, p_with_date) then raise exception 'เพื่อนต้องเข้ากะในวันหยุดของคุณ และหยุดในวันที่คุณจะหยุดแทน'; end if;
    w := public._rule_issues(me, array[p_with_date], 'OFF', array[p_from], false)
      || public._rule_issues(p_with, array[p_from], 'OFF', array[p_with_date], false);
    if coalesce(blk, false) and cardinality(w) > 0 then raise exception 'ผิดกติกาวันหยุด: %', array_to_string(w, ' · '); end if;
    insert into public.staff_requests (employee_id, kind, date_from, date_to, swap_with, swap_date, reason, partner_status, rule_warnings)
    values (me, 'dayoff', p_from, p_from, p_with, p_with_date, nullif(trim(p_reason), ''), 'pending', nullif(w, '{}')) returning id into rid;
  end if;
  return rid;
end; $$;

-- อนุมัติ: ลาครึ่งวัน = คงกะเดิม (ไม่มีกะ = วันทำงาน D) + ใส่ประเภทลาครึ่งวัน · สลับ/ลาเต็มวัน ย้ายข้อมูลลาครึ่งวันไปด้วย
create or replace function public.decide_request(p_id uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r public.staff_requests%rowtype; d date; before jsonb := '[]'::jsonb; a public.roster%rowtype; b public.roster%rowtype;
  who text := (select email from public.profiles where id = auth.uid());
begin
  if not public.has_perm('manageRoster') then raise exception 'permission denied: ต้องมีสิทธิ์จัดกะ'; end if;
  select * into r from public.staff_requests where id = p_id for update;
  if r.id is null or r.status <> 'pending' then raise exception 'คำขอนี้ไม่ได้อยู่ในสถานะรออนุมัติ'; end if;
  if not p_approve then
    update public.staff_requests set status = 'rejected', decided_by = who, decided_at = now(), decision_note = nullif(trim(p_note), '') where id = p_id;
    return;
  end if;
  if r.kind = 'leave' and r.half then
    select * into a from public.roster where employee_id = r.employee_id and work_date = r.date_from;
    if a.id is not null and a.shift_code is null then raise exception 'วันนั้นเป็นวันหยุดหรือวันลาอยู่แล้ว ลาครึ่งวันไม่ได้'; end if;
    before := jsonb_build_array(jsonb_build_object('employee_id', r.employee_id, 'work_date', r.date_from, 'shift_code', a.shift_code, 'leave_code', a.leave_code, 'work_mode', a.work_mode, 'half_leave_code', a.half_leave_code));
    insert into public.roster (work_date, employee_id, shift_code, leave_code, half_leave_code, note, updated_at)
    values (r.date_from, r.employee_id, coalesce(a.shift_code, 'D'), null, r.leave_code, 'อนุมัติลาครึ่งวัน', now())
    on conflict (work_date, employee_id) do update set half_leave_code = excluded.half_leave_code, note = excluded.note, updated_at = now();
    update public.staff_requests set status = 'approved', decided_by = who, decided_at = now(), decision_note = nullif(trim(p_note), ''), applied = before where id = p_id;
    return;
  end if;
  if r.kind = 'move' then
    select * into a from public.roster where employee_id = r.employee_id and work_date = r.date_from;
    select * into b from public.roster where employee_id = r.employee_id and work_date = r.swap_date;
    if a.id is null or b.id is null then raise exception 'ไม่พบตารางวันหยุดของวันที่ขอ'; end if;
    before := jsonb_build_array(
      jsonb_build_object('employee_id', r.employee_id, 'work_date', r.date_from, 'shift_code', a.shift_code, 'leave_code', a.leave_code, 'work_mode', a.work_mode, 'half_leave_code', a.half_leave_code),
      jsonb_build_object('employee_id', r.employee_id, 'work_date', r.swap_date, 'shift_code', b.shift_code, 'leave_code', b.leave_code, 'work_mode', b.work_mode, 'half_leave_code', b.half_leave_code));
    update public.roster set shift_code = b.shift_code, leave_code = b.leave_code, work_mode = b.work_mode, half_leave_code = b.half_leave_code, note = 'สลับวันหยุด (อนุมัติคำขอ)', updated_at = now() where id = a.id;
    update public.roster set shift_code = a.shift_code, leave_code = a.leave_code, work_mode = a.work_mode, half_leave_code = a.half_leave_code, note = 'สลับวันหยุด (อนุมัติคำขอ)', updated_at = now() where id = b.id;
    update public.staff_requests set status = 'approved', decided_by = who, decided_at = now(), decision_note = nullif(trim(p_note), ''), applied = before where id = p_id;
    return;
  end if;
  if r.kind in ('swap', 'dayoff') and coalesce(r.partner_status, 'pending') <> 'accepted' then
    raise exception 'ยังอนุมัติไม่ได้ — เพื่อนที่ถูกขอสลับยังไม่ได้กดตกลง';
  end if;
  if r.kind = 'leave' then
    for d in select generate_series(r.date_from, r.date_to, interval '1 day')::date loop
      select * into a from public.roster where employee_id = r.employee_id and work_date = d;
      before := before || jsonb_build_array(jsonb_build_object('employee_id', r.employee_id, 'work_date', d, 'shift_code', a.shift_code, 'leave_code', a.leave_code, 'work_mode', a.work_mode, 'half_leave_code', a.half_leave_code));
      insert into public.roster (work_date, employee_id, shift_code, leave_code, work_mode, note, updated_at)
      values (d, r.employee_id, null, r.leave_code, null, 'อนุมัติคำขอลา', now())
      on conflict (work_date, employee_id) do update set shift_code = null, leave_code = excluded.leave_code, half_leave_code = null, work_mode = null, note = excluded.note, updated_at = now();
    end loop;
  else
    for d in select distinct x from unnest(array[r.date_from, r.swap_date]) x loop
      a := null; b := null;
      select * into a from public.roster where employee_id = r.employee_id and work_date = d;
      select * into b from public.roster where employee_id = r.swap_with and work_date = d;
      before := before || jsonb_build_array(
        jsonb_build_object('employee_id', r.employee_id, 'work_date', d, 'shift_code', a.shift_code, 'leave_code', a.leave_code, 'work_mode', a.work_mode, 'half_leave_code', a.half_leave_code),
        jsonb_build_object('employee_id', r.swap_with, 'work_date', d, 'shift_code', b.shift_code, 'leave_code', b.leave_code, 'work_mode', b.work_mode, 'half_leave_code', b.half_leave_code));
      delete from public.roster where work_date = d and employee_id in (r.employee_id, r.swap_with);
      if b.id is not null then
        insert into public.roster (work_date, employee_id, shift_code, leave_code, work_mode, half_leave_code, note)
        values (d, r.employee_id, b.shift_code, b.leave_code, b.work_mode, b.half_leave_code, case when r.kind = 'swap' then 'สลับกะ (อนุมัติคำขอ)' else 'สลับวันหยุด (อนุมัติคำขอ)' end);
      end if;
      if a.id is not null then
        insert into public.roster (work_date, employee_id, shift_code, leave_code, work_mode, half_leave_code, note)
        values (d, r.swap_with, a.shift_code, a.leave_code, a.work_mode, a.half_leave_code, case when r.kind = 'swap' then 'สลับกะ (อนุมัติคำขอ)' else 'สลับวันหยุด (อนุมัติคำขอ)' end);
      end if;
      update public.page_assignments pa set employee_id = case when pa.employee_id = r.employee_id then r.swap_with else r.employee_id end,
        note = coalesce(pa.note || ' · ', '') || 'ย้ายตามการสลับ'
      where pa.work_date = d and pa.employee_id in (r.employee_id, r.swap_with)
        and not exists (select 1 from public.page_assignments o where o.work_date = d and o.page_id = pa.page_id and o.employee_id <> pa.employee_id and o.employee_id in (r.employee_id, r.swap_with));
    end loop;
  end if;
  update public.staff_requests set status = 'approved', decided_by = who, decided_at = now(), decision_note = nullif(trim(p_note), ''), applied = before where id = p_id;
end; $$;

drop function if exists public.my_requests();
create or replace function public.my_requests()
returns table (id uuid, kind text, date_from date, date_to date, leave_code text, leave_name text, swap_with_name text, swap_date date,
  reason text, status text, decided_at timestamptz, decision_note text, created_at timestamptz, partner_status text, partner_note text, half boolean)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  return query select r.id, r.kind, r.date_from, r.date_to, r.leave_code, lt.name, w.nickname, r.swap_date, r.reason, r.status,
    r.decided_at, r.decision_note, r.created_at, r.partner_status, r.partner_note, r.half
  from public.staff_requests r left join public.leave_types lt on lt.code = r.leave_code left join public.employees w on w.id = r.swap_with
  where r.employee_id = me order by r.created_at desc limit 100;
end; $$;

-- กราฟผู้ดูแล + แอปพนักงาน: อ่านจากวิวเดียวกัน (วันหยุด/WO ไม่มีแถว)
create or replace function public.tsm_daily_targets(p_from date, p_to date)
returns table (work_date date, employee_id uuid, target numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_perm('manageCommission') and not public.has_perm('manageSales') and not public.has_perm('manageRoster') then raise exception 'permission denied'; end if;
  if p_to < p_from or p_to - p_from > 62 then raise exception 'ช่วงวันที่ยาวเกินไป'; end if;
  return query select t.work_date, t.employee_id, t.target::numeric from public.daily_targets t where t.work_date between p_from and p_to and t.target > 0;
end; $$;

create or replace function public.my_daily_targets(p_from date, p_to date)
returns table (work_date date, target numeric)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if p_to < p_from or p_to - p_from > 62 then raise exception 'ช่วงวันที่ยาวเกินไป'; end if;
  return query select t.work_date, t.target::numeric from public.daily_targets t where t.employee_id = me and t.work_date between p_from and p_to and t.target > 0 order by 1;
end; $$;

-- เป้าถึงวันล่าสุด = ผลรวมเป้าของวันทำงานจนถึงวันที่มีข้อมูล · per_day = เป้าต่อวันทำงาน
create or replace function public._tsm_target_rows(p_month date, p_emp uuid default null, p_team text default null)
returns table (employee_id uuid, emp_code text, nickname text, team text, target_month numeric, target_source text, days_in_month int,
  per_day numeric, data_to date, days_elapsed int, sales_to_date numeric, target_to_date numeric, work_days_left int, projected_sales numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare m0 date := date_trunc('month', p_month)::date; m1 date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date; last_d date; dim int;
begin
  dim := extract(day from m1)::int;
  select max(x.work_date) into last_d from public.tls_daily x where x.work_date between m0 and m1;
  return query
  with emps as (
    select e.id, e.emp_code, e.nickname, e.team from public.employees e
    join public.employee_statuses st on st.name = e.status and st.is_active
    where (p_emp is null or e.id = p_emp) and (p_team is null or e.team = p_team)),
  s as (select x.employee_id eid, sum(coalesce(x.sales, 0)) sales, count(*) filter (where x.sales is not null) d
        from public.tls_daily x where x.work_date between m0 and coalesce(last_d, m0 - 1) and x.employee_id in (select id from emps) group by 1),
  -- วันที่เหลือ: ลงตารางแล้ว = นับตามตาราง (กะ = ทำงาน · ลา/หยุด = ไม่ทำงาน)
  --             ยังไม่ลงตาราง = คิดตามสัดส่วนวันทำงานจริงของคนนั้นในเดือนนี้ (วันทำงาน ÷ วันที่ผ่านไป)
  r as (select ro.employee_id eid, count(*) filter (where ro.shift_code is not null) n, count(*) known from public.roster ro
        where ro.work_date > coalesce(last_d, m0 - 1) and ro.work_date <= m1 and ro.employee_id in (select id from emps) group by 1),
  t as (select tr.employee_id eid, tr.target_sales, tr.source from public._target_rows(m0, p_emp, p_team) tr),
  dt as (select x.employee_id eid, sum(x.weight) filter (where x.weight > 0) n, sum(x.target) filter (where x.work_date <= coalesce(last_d, m0 - 1)) to_date
         from public.daily_targets x where x.work_date between m0 and m1 and x.employee_id in (select id from emps) group by 1)
  select e.id, e.emp_code, e.nickname, e.team, t.target_sales, t.source, dim,
    round(t.target_sales / nullif(dt.n, 0), 2), last_d, coalesce(last_d - m0 + 1, 0)::int, coalesce(s.sales, 0),
    coalesce(dt.to_date, 0), round(w.left_days)::int,
    round(coalesce(s.sales, 0) + case when coalesce(s.d, 0) > 0 then s.sales / s.d * w.left_days else 0 end, 2)
  from emps e left join t on t.eid = e.id left join s on s.eid = e.id left join r on r.eid = e.id left join dt on dt.eid = e.id
  cross join lateral (select coalesce(r.n, 0)
      + greatest(0, (m1 - coalesce(last_d, m0 - 1)) - coalesce(r.known, 0))
        * case when coalesce(last_d - m0 + 1, 0) > 0 then coalesce(s.d, 0)::numeric / (last_d - m0 + 1) else 1 end as left_days) w
  order by e.team, e.emp_code;
end; $$;

-- % เทียบเป้า: ยอดทั้งหมดของเดือนที่มีเป้า (รวมวัน WO) ÷ เป้าของวันที่มีข้อมูล
create or replace function public.arena_board(p_period text default 'month', p_date date default null)
returns table (nickname text, emp_code text, team text, is_me boolean, orders bigint, pct_target numeric, conversion numeric, qa_score numeric, return_rate numeric, return_rate_amt numeric, level int, rank text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee(); d date := coalesce(p_date, public._bkk_today()); f date; t date;
begin
  if not public._arena_viewer() or not coalesce((public._setting('arena') ->> 'cross_board')::boolean, true) then raise exception 'ปิดอันดับทั้งบริษัทอยู่'; end if;
  if p_period not in ('day', 'week', 'month') then raise exception 'ช่วงเวลาไม่ถูกต้อง'; end if;
  if p_period = 'day' then f := d; t := d; elsif p_period = 'week' then f := date_trunc('week', d)::date; t := least(d, f + 6);
  else f := date_trunc('month', d)::date; t := least(d, (date_trunc('month', d) + interval '1 month - 1 day')::date); end if;
  return query
  select e.nickname, e.emp_code, e.team, e.id = me,
         sum(x.orders)::bigint,
         case when sum(dt.target) filter (where x.sales is not null) > 0
              then round(sum(x.sales) filter (where dt.employee_id is not null) / sum(dt.target) filter (where x.sales is not null) * 100, 1) end,
         case when sum(x.answered) > 0 then round(sum(x.orders)::numeric / sum(x.answered) * 100, 1) end,
         case when p_period = 'month' then (select round((q.staff_view ->> 'qa_score')::numeric * 100, 1) from public.qam_people q
                                            where q.employee_id = e.id and q.month = f and coalesce((q.staff_view ->> 'evaluations')::int, 0) > 0 limit 1) end,
         case when p_period = 'month' then (select round(sum(b.returned)::numeric / nullif(sum(b.orders), 0) * 100, 1) from public.v_returns_month b where b.employee_id = e.id and b.month = f) end,
         case when p_period = 'month' then (select round(sum(b.returned_amount) / nullif(sum(b.sold_amount), 0) * 100, 1) from public.v_returns_month b
                                            where b.employee_id = e.id and b.month = f) end,
         gs.level, public._rank_of_level(gs.level, public._setting('game_rules')) ->> 'rank'
  from public.employees e
  join public.employee_statuses s on s.name = e.status and s.is_active
  left join public.game_state gs on gs.employee_id = e.id
  left join public.tls_daily x on x.employee_id = e.id and x.work_date between f and t
  left join public.daily_targets dt on dt.employee_id = e.id and dt.work_date = x.work_date
  where e.team is not null
  group by e.id, e.nickname, e.emp_code, e.team, gs.level
  having count(x.work_date) > 0 or e.id = me;
end; $$;

create or replace function public.my_leaderboard(p_period text, p_date date default null)
returns table (nickname text, emp_code text, is_me boolean, orders bigint, pct_target numeric, conversion numeric, qa_score numeric, return_rate numeric, return_rate_amt numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee(); tm text; d date := coalesce(p_date, public._bkk_today()); f date; t date;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if p_period not in ('day', 'month') then raise exception 'ช่วงเวลาไม่ถูกต้อง'; end if;
  select team into tm from public.employees where id = me;
  if p_period = 'day' then
    -- วันนี้: ออเดอร์และ % เป้า นับจากยอดที่บันทึกในลีด (แบบเดียวกับศึกวันนี้) เพราะ BC เข้าช้า 1 วัน
    -- Conversion ยังใช้ข้อมูลนำเข้า (ลีดไม่มีจำนวนสายที่รับ) · QA/ตีกลับ เป็นรายเดือนเหมือนเดิม
    return query
    select r ->> 'nickname', r ->> 'emp_code', (r ->> 'employee_id')::uuid = me,
           (r ->> 'orders')::bigint,
           case when (r ->> 'target')::numeric > 0 then round((r ->> 'amt')::numeric / (r ->> 'target')::numeric * 100, 1) end,
           case when (r ->> 'answered')::numeric > 0 then round((r ->> 'tls_orders')::numeric / (r ->> 'answered')::numeric * 100, 1) end,
           null::numeric, null::numeric, null::numeric
    from jsonb_array_elements(public._daily_rows(d)) r
    where r ->> 'team' = tm
      and ((r ->> 'orders')::int > 0 or (r ->> 'amt')::numeric > 0 or (r ->> 'tls_orders') is not null
           or ((r ->> 'target')::numeric > 0 and r ->> 'leave' is null) or (r ->> 'employee_id')::uuid = me);
    return;
  end if;
  if false then f := d; t := d; else f := date_trunc('month', d)::date; t := least(d, (date_trunc('month', d) + interval '1 month - 1 day')::date); end if;
  return query
  select e.nickname, e.emp_code, e.id = me,
         sum(x.orders)::bigint,
         case when sum(dt.target) filter (where x.sales is not null) > 0
              then round(sum(x.sales) filter (where dt.employee_id is not null) / sum(dt.target) filter (where x.sales is not null) * 100, 1) end,
         case when sum(x.answered) > 0 then round(sum(x.orders)::numeric / sum(x.answered) * 100, 1) end,
         case when p_period = 'month' then (select round((q.staff_view ->> 'qa_score')::numeric * 100, 1) from public.qam_people q
                                            where q.employee_id = e.id and q.month = f and coalesce((q.staff_view ->> 'evaluations')::int, 0) > 0 limit 1) end,
         case when p_period = 'month' then (select round(sum(b.returned)::numeric / nullif(sum(b.orders), 0) * 100, 1) from public.v_returns_month b where b.employee_id = e.id and b.month = f) end,
         case when p_period = 'month' then (select round(sum(b.returned_amount) / nullif(sum(b.sold_amount), 0) * 100, 1) from public.v_returns_month b
                                            where b.employee_id = e.id and b.month = f) end
  from public.employees e
  join public.employee_statuses s on s.name = e.status and s.is_active
  left join public.tls_daily x on x.employee_id = e.id and x.work_date between f and t
  left join public.daily_targets dt on dt.employee_id = e.id and dt.work_date = x.work_date
  where e.team = tm
  group by e.id, e.nickname, e.emp_code
  having count(x.work_date) > 0 or e.id = me;
end; $$;

-- ศึกทีม/ลีก: ยอดวัน WO นับรวมยอดทีม (เป้า 0)
create or replace function public._arena_days(p_from date, p_to date)
returns table (day date, team text, pct numeric, orders int, people int, place int)
language sql stable security definer set search_path = public as $$
  with d as (
    select x.work_date as day, e.team, sum(x.sales) filter (where dt.employee_id is not null) s, sum(dt.target) filter (where x.sales is not null) tg,
           sum(x.orders)::int orders, count(distinct e.id)::int people
    from public.tls_daily x join public.employees e on e.id = x.employee_id
    left join public.daily_targets dt on dt.employee_id = x.employee_id and dt.work_date = x.work_date
    where x.work_date between p_from and p_to and e.team is not null and x.sales is not null
    group by 1, 2)
  select day, team, round(s / nullif(tg, 0) * 100, 1), orders, people,
         case when coalesce(s / nullif(tg, 0), 0) > 0 then rank() over (partition by day order by s / nullif(tg, 0) desc nulls last)::int end
  from d
$$;
create or replace function public.arena_settle_weeks()
returns int language plpgsql security definer set search_path = public as $$
declare cfg jsonb := public._setting('arena') -> 'league'; wk date; champ record; n int := 0; bonus int := coalesce((cfg ->> 'weekly_bonus_exp')::int, 0);
  w int := coalesce((cfg ->> 'win_points')::int, 3); s int := coalesce((cfg ->> 'second_points')::int, 1);
begin
  perform public._game_guard();
  if not coalesce((cfg ->> 'enabled')::boolean, true) then return 0; end if;
  for wk in select generate_series(date_trunc('week', public._bkk_today())::date - 28, date_trunc('week', public._bkk_today())::date - 7, interval '7 days')::date loop
    continue when exists (select 1 from public.arena_champions where week_start = wk);
    select team, sum(case place when 1 then w when 2 then s else 0 end)::int pts, avg(pct) ap into champ
    from public._arena_days(wk, wk + 6) group by team order by 2 desc, 3 desc nulls last limit 1;
    continue when champ.team is null or coalesce(champ.pts, 0) = 0;  -- ทั้งสัปดาห์ไม่มีทีมได้แต้ม = ไม่มีแชมป์
    insert into public.arena_champions (week_start, team, points) values (wk, champ.team, champ.pts);
    if bonus > 0 then
      insert into public.exp_ledger (employee_id, day, kind, ref, points, note)
      select e.id, wk + 6, 'league', wk::text, bonus, 'ทีม ' || champ.team || ' แชมป์ประจำสัปดาห์'
      from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active where e.team = champ.team
      on conflict (employee_id, kind, day, ref) do nothing;
    end if;
    insert into public.team_feed (team, kind, body) values ('*', 'league_champion', jsonb_build_object('team', champ.team, 'week', wk, 'points', champ.pts));
    n := n + 1;
  end loop;
  return n;
end; $$;

-- ทุกคืน: คำนวณเป้ารายวันเดือนนี้/เดือนหน้าใหม่ (ขึ้นเดือนใหม่ หรือพนักงานเข้า-ออก)
create or replace function public.game_nightly()
returns jsonb language plpgsql security definer set search_path = public as $$
declare t date := public._bkk_today(); d date; n int := 0; ms int; ds int; lg int;
begin
  perform public._game_guard();
  perform public._refresh_day_targets(t); perform public._refresh_day_targets((date_trunc('month', t) + interval '1 month')::date);
  perform public.game_compute_leads(t);
  for d in select generate_series(t - 7, t, interval '1 day')::date loop
    n := n + public.game_compute_day(d); perform public._game_team_targets(d);
  end loop;
  perform public.game_compute_month(date_trunc('month', t)::date);
  perform public.game_compute_month((date_trunc('month', t) - interval '1 month')::date);
  perform public.game_settle_returns();
  ms := public.mission_settle();
  ds := public.duel_settle();
  lg := public.arena_settle_weeks();
  return jsonb_build_object('days', n, 'missions', ms, 'duels', ds, 'league_weeks', lg, 'people', public._game_sync_levels());
end; $$;

-- ตั้งค่า: เทียบตารางวันทำงานตอนนำเข้า Runrat (ผู้ดูแลเปิด/ปิดแต่ละแบบได้)
create or replace function public._game_defaults(p_key text)
returns jsonb language sql immutable as $$
  select case p_key
    when 'game_rules' then '{
      "daily": {"perf_per_pct": 1, "perf_cap": 150, "conv_above_team": 20, "leads_done": 10, "callbacks_done": 10, "streak_days": 5, "streak_bonus": 50},
      "monthly": {"month_target": 500, "qa_excellent": 400, "qa_good": 200, "excellent_case": 50, "improved_topic": 100, "improved_max": 3,
                  "return_min_orders": 30, "return_lt5": 400, "return_lt10": 200, "return_high_pct": 15, "return_high": -100,
                  "sales_low_pct": 60, "sales_low": -100, "qa_low_pct": 60, "qa_low": -100},
      "instant": {"qa_risk": -100, "qa_critical": -300, "callback_late": -10},
      "ranks": [{"name": "Bronze", "levels": 5, "exp": 400}, {"name": "Silver", "levels": 5, "exp": 800}, {"name": "Gold", "levels": 5, "exp": 1200},
                {"name": "Platinum", "levels": 5, "exp": 1600}, {"name": "Diamond", "levels": 5, "exp": 2000}, {"name": "Master", "levels": 5, "exp": 2400},
                {"name": "Grandmaster", "levels": 0, "exp": 2800}],
      "kudos_per_day": 5}'::jsonb
    when 'qa_staff' then '{"show_criteria": true, "mode": "number", "min_cases": 5, "show_team_avg": true, "show_prev": true}'::jsonb
    when 'qa_advice' then '{}'::jsonb
    when 'chat' then '{
      "rooms": {"team": true, "consult": true, "dm": true, "all": true}, "dm_cross": false,
      "admin_read": {"team": false, "consult": false, "dm": false, "all": false},
      "keep_days": {"team": 180, "consult": 365, "dm": 180, "all": 180},
      "report": true, "warn_phone": true, "files": false, "hours": null}'::jsonb
    when 'missions' then public._mission_defaults()
    when 'arena' then '{"enabled": true, "cross_board": true, "cross_feed": true,
      "league": {"enabled": true, "win_points": 3, "second_points": 1, "weekly_bonus_exp": 50},
      "duels": {"enabled": true, "exp": 30, "max_days": 7, "max_open": 3,
                "metrics": ["orders", "pct_target", "conversion", "answered", "called", "lead_sold", "days_hit"]}}'::jsonb
    when 'roster_check' then '{"off_worked": true, "work_absent": true, "leave_worked": true, "leave_diff": true}'::jsonb
    else '{}'::jsonb end
$$;
create or replace function public.game_get_setting(p_key text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if p_key not in ('game_rules', 'qa_staff', 'qa_advice', 'chat', 'missions', 'arena', 'roster_check') then raise exception 'ไม่รู้จักการตั้งค่า %', p_key; end if;
  if not public.is_active_user() and public.my_employee() is null then raise exception 'ไม่มีสิทธิ์'; end if;
  return public._setting(p_key);
end; $$;
create or replace function public.game_set_setting(p_key text, p_value jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm('manageUsers') then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  if p_key not in ('game_rules', 'qa_staff', 'qa_advice', 'chat', 'missions', 'arena', 'roster_check') then raise exception 'ไม่รู้จักการตั้งค่า %', p_key; end if;
  if jsonb_typeof(p_value) <> 'object' then raise exception 'ค่าต้องเป็น object'; end if;
  insert into public.app_settings (key, value, updated_at) values (p_key, p_value, now())
    on conflict (key) do update set value = excluded.value, updated_at = now();
  insert into public.game_setting_log (key, value) values (p_key, p_value);
end; $$;

-- ----- migration 20270123_roster_stats_perm -----
-- สิทธิ์ดูกราฟสถิติวันหยุด / การลา ในหน้าตารางวันหยุด (ตั้งค่าได้ในบทบาท: ผู้ดูแลระบบ > บทบาทและสิทธิ์)
-- ค่าเริ่มต้น: ทุกบทบาทฝั่งหัวหน้าเห็น (ปิดรายบทบาทได้ภายหลัง) · รันซ้ำได้ ไม่ทับค่าที่ตั้งไว้แล้ว
update public.roles set permissions = permissions || '{"viewRosterStats": true}'::jsonb
  where code <> 'STAFF' and not permissions ? 'viewRosterStats';

-- ----- migration 20270124_ticket_close -----
-- ปิด Ticket: พนักงานปิด Ticket ของตัวเองได้ (สิทธิ์ ticketClose ในบทบาทพนักงาน) · หัวหน้าปิดได้ด้วยปุ่มปิด (ใช้ ticket_update เดิม)
-- บันทึกว่าใครปิด เมื่อไร และขึ้นในประวัติข้อความ · รันซ้ำได้
alter table public.order_tickets add column if not exists closed_by uuid;
alter table public.order_tickets add column if not exists closed_by_staff boolean;
update public.roles set permissions = permissions || '{"ticketClose": true}'::jsonb where code = 'STAFF' and not permissions ? 'ticketClose';

create or replace function public._ticket_json(t public.order_tickets, p_staff boolean) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', t.id, 'ref', t.ref, 'urgency', t.urgency, 'note', t.note, 'status', t.status, 'team', t.team,
    'created_at', t.created_at, 'updated_at', t.updated_at, 'closed_at', t.closed_at,
    'closed_by', case when t.status <> 'closed' then null
      when t.closed_by_staff then (select coalesce(e.nickname, e.emp_code) from public.employees e where e.id = t.employee_id)
      when p_staff then 'หัวหน้า'
      else (select coalesce(nullif(p.display_name, ''), p.email, 'หัวหน้า') from public.profiles p where p.id = t.closed_by) end,
    'closed_by_staff', t.status = 'closed' and coalesce(t.closed_by_staff, false),
    'unread', case when p_staff then t.sup_at is not null and t.sup_at > coalesce(t.staff_seen_at, '-infinity'::timestamptz)
                   else t.staff_at > coalesce(t.sup_seen_at, '-infinity'::timestamptz) end,
    'items', coalesce((select jsonb_agg(jsonb_build_array(i.doc_no, i.order_no, i.order_date, i.status, i.amount, i.bc_status) order by i.order_date, i.doc_no)
      from public.order_ticket_items i where i.ticket_id = t.id), '[]'::jsonb),
    'msgs', coalesce((select jsonb_agg(jsonb_build_array(m.is_staff,
        case when m.is_staff then coalesce(e.nickname, e.emp_code) when p_staff then 'หัวหน้า' else coalesce(nullif(p.display_name, ''), p.email, 'หัวหน้า') end,
        m.body, m.new_status, m.created_at) order by m.id)
      from public.order_ticket_msgs m left join public.profiles p on p.id = m.author left join public.employees e on e.id = t.employee_id
      where m.ticket_id = t.id), '[]'::jsonb));
$$;
revoke all on function public._ticket_json(public.order_tickets, boolean) from public, anon, authenticated;

create or replace function public.my_ticket_close(p_id uuid, p_body text default null)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); st text; b text := nullif(trim(coalesce(p_body, '')), '');
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if not coalesce((public.my_staff_perms() ->> 'ticketClose')::boolean, true) then raise exception 'บทบาทของคุณยังไม่ได้เปิดสิทธิ์ปิด Ticket'; end if;
  select status into st from public.order_tickets where id = p_id and employee_id = me for update;
  if not found then raise exception 'ไม่พบ Ticket'; end if;
  if st = 'closed' then raise exception 'Ticket นี้ปิดแล้ว'; end if;
  insert into public.order_ticket_msgs (ticket_id, is_staff, body, new_status) values (p_id, true, left(b, 2000), 'closed');
  update public.order_tickets set status = 'closed', closed_at = now(), closed_by = auth.uid(), closed_by_staff = true,
    staff_at = now(), updated_at = now(), staff_seen_at = now() where id = p_id;
end; $$;
revoke all on function public.my_ticket_close(uuid, text) from public, anon;
grant execute on function public.my_ticket_close(uuid, text) to authenticated;

create or replace function public.ticket_update(p_id uuid, p_status text, p_body text)
returns void language plpgsql security definer set search_path = public as $$
declare st text; tm text; ns text := nullif(p_status, ''); b text := nullif(trim(coalesce(p_body, '')), '');
begin
  if not public._ticket_can(null, true, true) then raise exception 'ไม่มีสิทธิ์จัดการ Ticket'; end if;
  if ns is not null and ns not in ('open', 'doing', 'closed') then raise exception 'สถานะไม่ถูกต้อง'; end if;
  select status, team into st, tm from public.order_tickets where id = p_id for update;
  if not found then raise exception 'ไม่พบ Ticket'; end if;
  if not public._ticket_can(tm, true) then raise exception 'ไม่มีสิทธิ์จัดการ Ticket ของทีมนี้'; end if;
  if ns = st then ns := null; end if;
  if ns is null and b is null then raise exception 'พิมพ์ข้อความหรือเปลี่ยนสถานะก่อนบันทึก'; end if;
  insert into public.order_ticket_msgs (ticket_id, is_staff, body, new_status) values (p_id, false, left(b, 2000), ns);
  update public.order_tickets set status = coalesce(ns, status), updated_at = now(), sup_at = now(), sup_seen_at = now(),
    closed_at = case when ns = 'closed' then now() when ns is not null then null else closed_at end,
    closed_by = case when ns = 'closed' then auth.uid() when ns is not null then null else closed_by end,
    closed_by_staff = case when ns = 'closed' then false when ns is not null then null else closed_by_staff end
  where id = p_id;
end; $$;
notify pgrst, 'reload schema';

-- ----- migration 20270125_lead_wo_half -----
-- แบ่งลีดวัน WO / ลาครึ่งวัน + คาดการณ์ยอดนับวันทำงานแบบถ่วงน้ำหนัก
-- lead_allocation_people: เพิ่ม day_kind (work · wo · half · off · none) และรหัสลาครึ่งวัน ให้หน้าแบ่งลีดติดป้ายและลดส่วนแบ่งคนลาครึ่งวัน
drop function if exists public.lead_allocation_people(text, date);
create function public.lead_allocation_people(p_team text, p_date date default current_date)
returns table (employee_id uuid, emp_code text, nickname text, working boolean, day_status text, hold int, cap numeric, score numeric, day_kind text, half_code text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.has_perm('manageLeads') then raise exception 'ไม่มีสิทธิ์แบ่งลีด'; end if;
  return query
  with emps as (
    select e.id, e.emp_code, e.nickname from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active where e.team = p_team),
  perf as (
    select d.employee_id eid, avg(d.leads_called) filter (where d.leads_called > 0) cap, sum(d.sales) / nullif(sum(d.leads_called), 0) yld
    from public.tls_daily d where d.work_date between p_date - 28 and p_date - 1 and d.employee_id in (select id from emps) group by 1)
  select e.id, e.emp_code, e.nickname,
    case when ro.id is null then true else ro.shift_code is not null end,
    coalesce(ro.shift_code, lt.name, 'ยังไม่ลงตาราง'),
    (select count(*)::int from public.lead_rounds r where r.employee_id = e.id and r.status = 'assigned'),
    round(coalesce(p.cap, 0), 1),
    round(case when p.yld is null then 50 else 100 * percent_rank() over (partition by p.yld is null order by p.yld) end::numeric, 1),
    case when ro.id is null then 'none' when ro.shift_code is null then 'off' when ro.shift_code = 'WO' then 'wo'
         when ro.half_leave_code is not null then 'half' else 'work' end,
    ro.half_leave_code
  from emps e left join perf p on p.eid = e.id
  left join public.roster ro on ro.employee_id = e.id and ro.work_date = p_date
  left join public.leave_types lt on lt.code = ro.leave_code
  order by e.emp_code;
end; $$;
grant execute on function public.lead_allocation_people(text, date) to authenticated;
revoke execute on function public.lead_allocation_people(text, date) from anon, public;

-- ค่าเริ่มต้น: ลาครึ่งวันได้ลีด 50% ของส่วนแบ่ง (ตั้งต่อทีมได้ในตั้งค่าการแบ่งลีด)
update public.app_settings set value = (select jsonb_object_agg(k, case when v ? 'halfShare' then v else v || '{"halfShare": 50}' end) from jsonb_each(value) x(k, v))
where key = 'lead_alloc_rules' and jsonb_typeof(value) = 'object' and value <> '{}'::jsonb;

create or replace function public._tsm_target_rows(p_month date, p_emp uuid default null, p_team text default null)
returns table (employee_id uuid, emp_code text, nickname text, team text, target_month numeric, target_source text, days_in_month int,
  per_day numeric, data_to date, days_elapsed int, sales_to_date numeric, target_to_date numeric, work_days_left int, projected_sales numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare m0 date := date_trunc('month', p_month)::date; m1 date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date; last_d date; dim int;
begin
  dim := extract(day from m1)::int;
  select max(x.work_date) into last_d from public.tls_daily x where x.work_date between m0 and m1;
  return query
  with emps as (
    select e.id, e.emp_code, e.nickname, e.team from public.employees e
    join public.employee_statuses st on st.name = e.status and st.is_active
    where (p_emp is null or e.id = p_emp) and (p_team is null or e.team = p_team)),
  s as (select x.employee_id eid, sum(coalesce(x.sales, 0)) sales, count(*) filter (where x.sales is not null) d
        from public.tls_daily x where x.work_date between m0 and coalesce(last_d, m0 - 1) and x.employee_id in (select id from emps) group by 1),
  -- วันที่เหลือ: ลงตารางแล้ว = นับตามตาราง (กะ/WO = 1 วัน · ลาครึ่งวัน = 0.5 · ลา/หยุด = 0)
  --             ยังไม่ลงตาราง = คิดตามสัดส่วนวันทำงานจริงของคนนั้นในเดือนนี้ (วันทำงาน ÷ วันที่ผ่านไป)
  r as (select ro.employee_id eid, sum(case when ro.shift_code is null then 0 when ro.half_leave_code is not null then 0.5 else 1 end) n, count(*) known from public.roster ro
        where ro.work_date > coalesce(last_d, m0 - 1) and ro.work_date <= m1 and ro.employee_id in (select id from emps) group by 1),
  t as (select tr.employee_id eid, tr.target_sales, tr.source from public._target_rows(m0, p_emp, p_team) tr),
  dt as (select x.employee_id eid, sum(x.weight) filter (where x.weight > 0) n, sum(x.target) filter (where x.work_date <= coalesce(last_d, m0 - 1)) to_date
         from public.daily_targets x where x.work_date between m0 and m1 and x.employee_id in (select id from emps) group by 1)
  select e.id, e.emp_code, e.nickname, e.team, t.target_sales, t.source, dim,
    round(t.target_sales / nullif(dt.n, 0), 2), last_d, coalesce(last_d - m0 + 1, 0)::int, coalesce(s.sales, 0),
    coalesce(dt.to_date, 0), round(w.left_days)::int,
    round(coalesce(s.sales, 0) + case when coalesce(s.d, 0) > 0 then s.sales / s.d * w.left_days else 0 end, 2)
  from emps e left join t on t.eid = e.id left join s on s.eid = e.id left join r on r.eid = e.id left join dt on dt.eid = e.id
  cross join lateral (select coalesce(r.n, 0)
      + greatest(0, (m1 - coalesce(last_d, m0 - 1)) - coalesce(r.known, 0))
        * case when coalesce(last_d - m0 + 1, 0) > 0 then coalesce(s.d, 0)::numeric / (last_d - m0 + 1) else 1 end as left_days) w
  order by e.team, e.emp_code;
end; $$;

notify pgrst, 'reload schema';

-- ----- migration 20270126_ticket_topics -----
-- Ticket: หัวข้อ + หมวดหมู่ปัญหา (บังคับ) · แนบออเดอร์ไม่บังคับ · หมวดหมู่เพิ่ม/แก้/ปิดใช้/เรียงได้ในตั้งค่า (สิทธิ์ ticketCategories)
create table if not exists public.ticket_categories (
  id uuid primary key default gen_random_uuid(),
  label text not null unique check (length(trim(label)) between 1 and 80),
  sort_order int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.ticket_categories enable row level security;
drop policy if exists ticket_categories_read on public.ticket_categories;
create policy ticket_categories_read on public.ticket_categories for select to authenticated using (true);
grant select on public.ticket_categories to authenticated;

insert into public.ticket_categories (label, sort_order) values
  ('ติดตามการจัดส่ง', 1), ('ปรึกษาเรื่องลูกค้า', 2), ('แก้ไขออเดอร์', 3), ('ยกเลิกคำสั่งซื้อ', 4), ('ขอคำแนะนำ', 5),
  ('ขอรายละเอียดสินค้า', 6), ('ขอโปร', 7), ('ขอเข้าโค้ชชิ่ง', 8), ('ตรวจสอบการชำระเงิน / ยอดโอน', 9),
  ('เปลี่ยน / คืนสินค้า / เคลม', 10), ('เช็คสต็อกสินค้า', 11), ('ขอเอกสาร / ใบกำกับภาษี', 12), ('ปัญหาระบบ / ลีด', 13), ('อื่นๆ', 99)
on conflict (label) do nothing;

alter table public.order_tickets add column if not exists subject text;
alter table public.order_tickets add column if not exists category_id uuid references public.ticket_categories(id) on delete set null;

-- สิทธิ์ตั้งค่าหมวดหมู่: ให้บทบาทที่จัดการ Ticket ได้อยู่แล้ว
update public.roles set permissions = permissions || '{"ticketCategories": true}'::jsonb
where code <> 'STAFF' and coalesce((permissions ->> 'ticketManage')::boolean, false) and not permissions ? 'ticketCategories';

-- บันทึกหมวดหมู่ทั้งชุดตามลำดับ · p_rows: [{id?, label, active}] · ไม่ลบ (ปิดใช้แทน เพื่อให้ Ticket เก่ายังแสดงหมวดเดิม)
create or replace function public.ticket_categories_save(p_rows jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare r jsonb; i int := 0; lb text;
begin
  if not public.has_perm('ticketCategories') then raise exception 'ไม่มีสิทธิ์ตั้งค่าหมวดหมู่ Ticket'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'ข้อมูลหมวดหมู่ไม่ถูกต้อง'; end if;
  if not exists (select 1 from jsonb_array_elements(p_rows) x where coalesce((x ->> 'active')::boolean, true)) then raise exception 'ต้องเปิดใช้อย่างน้อย 1 หมวดหมู่'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    i := i + 1; lb := trim(coalesce(r ->> 'label', ''));
    if lb = '' then raise exception 'ชื่อหมวดหมู่ลำดับที่ % ว่าง', i; end if;
    if length(lb) > 80 then raise exception 'ชื่อหมวดหมู่ "%" ยาวเกิน 80 ตัวอักษร', left(lb, 20); end if;
    if exists (select 1 from jsonb_array_elements(p_rows) x where lower(trim(x ->> 'label')) = lower(lb) and x is distinct from r) then raise exception 'ชื่อหมวดหมู่ "%" ซ้ำ', lb; end if;
  end loop;
  -- เลี่ยงชื่อชนกันระหว่างเปลี่ยนชื่อสลับกัน
  update public.ticket_categories c set label = c.id::text where c.id in (select (x ->> 'id')::uuid from jsonb_array_elements(p_rows) x where nullif(x ->> 'id', '') is not null);
  i := 0;
  for r in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    if nullif(r ->> 'id', '') is not null then
      update public.ticket_categories set label = trim(r ->> 'label'), active = coalesce((r ->> 'active')::boolean, true), sort_order = i, updated_at = now() where id = (r ->> 'id')::uuid;
      if not found then raise exception 'ไม่พบหมวดหมู่ที่แก้ไข'; end if;
    else
      insert into public.ticket_categories (label, active, sort_order) values (trim(r ->> 'label'), coalesce((r ->> 'active')::boolean, true), i);
    end if;
  end loop;
end; $$;
revoke all on function public.ticket_categories_save(jsonb) from public, anon;
grant execute on function public.ticket_categories_save(jsonb) to authenticated;

create or replace function public._ticket_json(t public.order_tickets, p_staff boolean) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', t.id, 'ref', t.ref, 'subject', t.subject, 'category_id', t.category_id,
    'category', (select c.label from public.ticket_categories c where c.id = t.category_id), 'urgency', t.urgency, 'note', t.note, 'status', t.status, 'team', t.team,
    'created_at', t.created_at, 'updated_at', t.updated_at, 'closed_at', t.closed_at,
    'closed_by', case when t.status <> 'closed' then null
      when t.closed_by_staff then (select coalesce(e.nickname, e.emp_code) from public.employees e where e.id = t.employee_id)
      when p_staff then 'หัวหน้า'
      else (select coalesce(nullif(p.display_name, ''), p.email, 'หัวหน้า') from public.profiles p where p.id = t.closed_by) end,
    'closed_by_staff', t.status = 'closed' and coalesce(t.closed_by_staff, false),
    'unread', case when p_staff then t.sup_at is not null and t.sup_at > coalesce(t.staff_seen_at, '-infinity'::timestamptz)
                   else t.staff_at > coalesce(t.sup_seen_at, '-infinity'::timestamptz) end,
    'items', coalesce((select jsonb_agg(jsonb_build_array(i.doc_no, i.order_no, i.order_date, i.status, i.amount, i.bc_status) order by i.order_date, i.doc_no)
      from public.order_ticket_items i where i.ticket_id = t.id), '[]'::jsonb),
    'msgs', coalesce((select jsonb_agg(jsonb_build_array(m.is_staff,
        case when m.is_staff then coalesce(e.nickname, e.emp_code) when p_staff then 'หัวหน้า' else coalesce(nullif(p.display_name, ''), p.email, 'หัวหน้า') end,
        m.body, m.new_status, m.created_at) order by m.id)
      from public.order_ticket_msgs m left join public.profiles p on p.id = m.author left join public.employees e on e.id = t.employee_id
      where m.ticket_id = t.id), '[]'::jsonb));
$$;
revoke all on function public._ticket_json(public.order_tickets, boolean) from public, anon, authenticated;

-- เปิด Ticket: หัวข้อ + หมวดหมู่ (บังคับ) · ออเดอร์ 0–100 รายการ
drop function if exists public.my_ticket_open(text[], text, text);
create or replace function public.my_ticket_open(p_docs text[], p_urgency text, p_note text, p_subject text default null, p_category uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); docs text[]; tid uuid; r bigint; bad text; subj text := nullif(trim(coalesce(p_subject, '')), '');
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if not coalesce((public.my_staff_perms() ->> 'ticketOpen')::boolean, true) or coalesce(public.my_staff_perms() -> 'hideMenus' ? 'orders', false)
    then raise exception 'บทบาทของคุณยังไม่ได้เปิดสิทธิ์เปิด Ticket'; end if;
  if subj is null then raise exception 'ใส่หัวข้อ Ticket'; end if;
  if length(subj) > 150 then raise exception 'หัวข้อยาวเกิน 150 ตัวอักษร'; end if;
  if p_category is null or not exists (select 1 from public.ticket_categories where id = p_category and active) then raise exception 'เลือกหมวดหมู่ปัญหา'; end if;
  if p_urgency is null or p_urgency not in ('normal', 'urgent', 'critical') then raise exception 'เลือกระดับความเร่งด่วน'; end if;
  select array_agg(distinct d) into docs from unnest(coalesce(p_docs, '{}'::text[])) d where nullif(trim(d), '') is not null;
  docs := coalesce(docs, '{}'::text[]);
  if cardinality(docs) > 100 then raise exception 'เปิดได้ครั้งละไม่เกิน 100 ออเดอร์'; end if;
  if length(coalesce(p_note, '')) > 2000 then raise exception 'หมายเหตุยาวเกิน 2,000 ตัวอักษร'; end if;
  select d into bad from unnest(docs) d where not exists (select 1 from public.bc_orders o where o.doc_no = d and o.employee_id = me) limit 1;
  if bad is not null then raise exception 'ไม่พบออเดอร์ % ในรายการของคุณ', bad; end if;
  select coalesce(o.order_no, i.doc_no) into bad from public.order_ticket_items i join public.order_tickets t on t.id = i.ticket_id
    left join public.bc_orders o on o.doc_no = i.doc_no and o.employee_id = me
    where t.employee_id = me and t.status <> 'closed' and i.doc_no = any(docs) limit 1;
  if bad is not null then raise exception 'ออเดอร์ % มี Ticket ที่ยังไม่ปิดอยู่แล้ว', bad; end if;
  insert into public.order_tickets (employee_id, team, urgency, note, subject, category_id)
    values (me, (select team from public.employees where id = me), p_urgency, nullif(left(trim(coalesce(p_note, '')), 2000), ''), subj, p_category)
    returning id, ref into tid, r;
  insert into public.order_ticket_items (ticket_id, doc_no, order_no, order_date, status, bc_status, amount)
    select tid, o.doc_no, o.order_no, o.order_date, o.status, o.bc_status, o.amount from public.bc_orders o where o.employee_id = me and o.doc_no = any(docs);
  return jsonb_build_object('id', tid, 'ref', r);
end; $$;
revoke all on function public.my_ticket_open(text[], text, text, text, uuid) from public, anon;
grant execute on function public.my_ticket_open(text[], text, text, text, uuid) to authenticated;
notify pgrst, 'reload schema';

-- ----- migration 20270127_duel_source -----
-- v1.33.37 ท้าดวล: เลือกแหล่งข้อมูล "วัดจากลีด" (ค่าเริ่มต้น เรียลไทม์ ตัดสินเช้าวันถัดไป) หรือ "วัดจาก BC" (รอข้อมูลนำเข้าวันสุดท้าย 1–2 วัน)
-- ทุกความยาว (1 / 3 / 7 วัน) ใช้แหล่งเดียวกันตามที่เลือก · v1.33.38: Conversion / รับสาย / โทรออก / วันถึงเป้า วัดจากลีดได้ด้วย · เหลือ BC อย่างเดียวคือชั่วโมงคุยสาย
-- ดวลที่มีอยู่แล้ว: เดิม 1 วันนับจากลีด หลายวันนับจาก BC → คงผลแบบเดิม (ทำครั้งเดียวตอนเพิ่มคอลัมน์ รันซ้ำไม่ทับ)
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'duels' and column_name = 'source') then
    alter table public.duels add column source text not null default 'lead';
    update public.duels set source = 'bc' where (d_to > d_from and metric in ('orders', 'sales', 'pct_target'))
      or metric in ('conversion', 'answered', 'called', 'days_hit', 'talk_hours', 'basket', 'per_hour');
  end if;
end $$;
alter table public.duels drop constraint if exists duels_source_check;
alter table public.duels add constraint duels_source_check check (source in ('lead', 'bc'));

-- ค้นเหตุการณ์ของรอบลีด (ใช้ทั้งหน้าแรก "วันนี้" ภารกิจ และดวล) · เดิมไม่มีดัชนีตาม round_id
create index if not exists idx_lead_events_round on public.lead_events(round_id, at);

-- แหล่งข้อมูลจริงของตัววัด
create or replace function public._duel_src(p_metric text, p_source text) returns text language sql immutable as $$
  -- ชั่วโมงคุยสายมีเฉพาะใน BC · ลีดไม่มีฟิลด์นี้ · ตัววัดจากลีดล้วน (lead_* โทร โปร นัดโทรกลับ) BC ไม่มีข้อมูลรายลีด
  select case when p_metric in ('talk_hours', 'per_hour') then 'bc'
              when p_metric in ('orders', 'sales', 'pct_target', 'conversion', 'answered', 'called', 'days_hit', 'basket') then case when p_source = 'bc' then 'bc' else 'lead' end
              else 'lead' end
$$;

-- ออเดอร์ / ยอดขาย / เป้า จากลีดในช่วงวันที่ (ตรรกะเดียวกับ "วันนี้ (จากลีด)" บนหน้าแรก แต่คิดทั้งช่วงในครั้งเดียว เฉพาะคนที่ระบุ)
drop function if exists public._lead_range_values(uuid[], date, date);
create or replace function public._lead_range_values(p_emps uuid[], p_from date, p_to date)
returns table (orders int, amt numeric, target numeric, called int, contact int, days_hit int)
language sql stable security definer set search_path = public as $$
  with lt as (select least(p_to, public._bkk_today()) d),
  ev as (  -- ผลโทรล่าสุดของแต่ละลีดในแต่ละวัน (เหมือนตัวเลข "วันนี้ (จากลีด)")
    select distinct on (ev.round_id, (ev.at at time zone 'Asia/Bangkok')::date) ev.round_id, rr.employee_id emp,
      (ev.at at time zone 'Asia/Bangkok')::date as dy, ev.detail -> 'values' ->> 'last' lbl
    from public.lead_events ev join public.lead_rounds rr on rr.id = ev.round_id
    where rr.employee_id = any(p_emps) and ev.kind = 'update' and ev.detail -> 'values' ? 'last'
      and ev.at >= (p_from::timestamp at time zone 'Asia/Bangkok') and ev.at < (((select d from lt) + 1)::timestamp at time zone 'Asia/Bangkok')
    order by ev.round_id, (ev.at at time zone 'Asia/Bangkok')::date, ev.at desc),
  evx as (select ev.*, coalesce((o.flags ->> 'no_contact')::boolean, false) nc, coalesce((o.flags ->> 'needs_order')::boolean, false) sale
          from ev left join public.lead_field_options o on o.field_key = 'last' and o.label = ev.lbl),
  sold as (select x.emp, x.dy, count(*)::int n, coalesce(sum(case when (rr.data ->> 'amt') ~ '^-?[0-9]+(\.[0-9]+)?$' then (rr.data ->> 'amt')::numeric end), 0) amt
           from evx x join public.lead_rounds rr on rr.id = x.round_id
           where x.sale and not exists (select 1 from public.lead_sales s where s.round_id = x.round_id and s.deleted_at is null) group by 1, 2),
  fs as (select s.employee_id emp, (s.created_at at time zone 'Asia/Bangkok')::date as dy, count(*)::int n, coalesce(sum(s.total), 0) amt from public.lead_sales s
         where s.employee_id = any(p_emps) and s.deleted_at is null
           and s.created_at >= (p_from::timestamp at time zone 'Asia/Bangkok') and s.created_at < (((select d from lt) + 1)::timestamp at time zone 'Asia/Bangkok') group by 1, 2),
  dd as (select emp, dy, sum(n)::int n, sum(amt) amt from (select * from sold union all select * from fs) u group by 1, 2),
  tg as (select t.employee_id emp, t.work_date as dy, t.target from public.daily_targets t
         where t.employee_id = any(p_emps) and t.target > 0 and t.work_date between p_from and (select d from lt))
  select coalesce((select sum(n) from dd), 0)::int, coalesce((select sum(amt) from dd), 0), (select sum(target) from tg),
    (select count(*) from evx)::int, (select count(*) from evx where not nc)::int,
    (select count(*) from tg join dd using (emp, dy) where dd.amt >= tg.target)::int
$$;

drop function if exists public._duel_avg(uuid[], text, date, date);
drop function if exists public._duel_value(uuid[], text, date, date);
create or replace function public._duel_value(p_emps uuid[], p_metric text, p_from date, p_to date, p_source text default 'lead')
returns numeric language plpgsql stable security definer set search_path = public as $$
declare t0 timestamptz := (p_from::timestamp at time zone 'Asia/Bangkok'); t1 timestamptz := ((least(p_to, public._bkk_today()) + 1)::timestamp at time zone 'Asia/Bangkok');
  src text := public._duel_src(p_metric, p_source); r record;
begin
  if p_metric = 'lead_calls' then return (select count(*) from public._lead_calls(p_emps, t0, t1)); end if;
  if p_metric = 'promo_orders' then
    return (select count(*) from public.lead_sales s where s.deleted_at is null and s.employee_id = any(p_emps)
              and cardinality(s.promo_ids) > 0 and s.created_at >= t0 and s.created_at < t1);
  end if;
  if p_metric in ('orders', 'sales', 'pct_target', 'conversion', 'answered', 'called', 'days_hit', 'basket') and src = 'lead' then
    select * into r from public._lead_range_values(p_emps, p_from, p_to);
    return case p_metric when 'orders' then r.orders when 'sales' then r.amt when 'pct_target' then round(r.amt / nullif(r.target, 0) * 100, 1)
      when 'conversion' then round(r.orders * 100.0 / nullif(r.contact, 0), 1) when 'answered' then r.contact when 'called' then r.called
      when 'days_hit' then r.days_hit else round(r.amt / nullif(r.orders, 0)) end;
  end if;
  if p_metric in ('orders', 'sales', 'pct_target') then
    select sum(d.sales) s, sum(d.orders) o, sum(t.target) filter (where d.sales is not null) tg into r
    from public.tls_daily d left join public.daily_targets t on t.employee_id = d.employee_id and t.work_date = d.work_date and t.target > 0
    where d.employee_id = any(p_emps) and d.work_date between p_from and least(p_to, public._bkk_today());
    return case p_metric when 'orders' then coalesce(r.o, 0) when 'sales' then coalesce(r.s, 0) else round(r.s / nullif(r.tg, 0) * 100, 1) end;
  end if;
  return public._mission_value(p_emps, p_metric, p_from, p_to);
end; $$;

create or replace function public._duel_avg(p_emps uuid[], p_metric text, p_from date, p_to date, p_source text default 'lead')
returns numeric language sql stable security definer set search_path = public as $$
  select round(avg(v), 2) from (select public._duel_value(array[x], p_metric, p_from, p_to, p_source) v from unnest(p_emps) x) q where v is not null
$$;

-- ตัดสินได้เมื่อข้อมูลครบ: ลีด = หลังจบวันสุดท้าย · BC = เมื่อนำเข้าข้อมูลถึงวันสุดท้ายแล้ว หรือเลยมา 2 วัน (กันค้างถ้าไม่มีการนำเข้า)
create or replace function public._duel_ready(d public.duels) returns boolean language sql stable security definer set search_path = public as $$
  select d.d_to < public._bkk_today() and (public._duel_src(d.metric, d.source) = 'lead'
    or exists (select 1 from public.tls_daily x where x.work_date >= d.d_to) or public._bkk_today() - d.d_to > 2)
$$;

create or replace function public._duel_eval(d public.duels)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if d.kind = 'group' then
    return jsonb_build_object('results', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.nickname, 'team', e.team,
        'value', public._duel_value(array[e.id], d.metric, d.d_from, d.d_to, d.source)) order by e.nickname)
      from public.employees e where e.id = any(d.members)), '[]'::jsonb));
  end if;
  return jsonb_build_object(
    'a', case d.kind when 'person' then public._duel_value(array[d.a_emp], d.metric, d.d_from, d.d_to, d.source)
                     when 'p_team' then public._duel_value(array[d.a_emp], d.metric, d.d_from, d.d_to, d.source)
                     when 'team' then public._duel_value(public._duel_side(d, 'a'), d.metric, d.d_from, d.d_to, d.source)
                     when 'team_co' then public._duel_avg(public._duel_team(d.a_team), d.metric, d.d_from, d.d_to, d.source) end,
    'b', case d.kind when 'person' then public._duel_value(array[d.b_emp], d.metric, d.d_from, d.d_to, d.source)
                     when 'p_team' then public._duel_avg(array_remove(public._duel_team(d.b_team), d.a_emp), d.metric, d.d_from, d.d_to, d.source)
                     when 'team' then public._duel_value(public._duel_side(d, 'b'), d.metric, d.d_from, d.d_to, d.source)
                     when 'team_co' then public._duel_avg(public._duel_team('*'), d.metric, d.d_from, d.d_to, d.source) end);
end; $$;

create or replace function public.duel_settle()
returns int language plpgsql security definer set search_path = public as $$
declare d public.duels; ev jsonb; a numeric; b numeric; w text; n int := 0; t date := public._bkk_today(); win uuid[]; top numeric; wname text;
begin
  perform public._game_guard();
  update public.duels set status = 'cancelled' where status in ('pending', 'review') and d_to < t;
  for d in select * from public.duels where status = 'active' and d_to < t and public._duel_ready(duels.*) loop
    ev := public._duel_eval(d); win := '{}'; a := null; b := null; wname := null;
    if d.kind = 'group' then
      select max((r ->> 'value')::numeric) into top from jsonb_array_elements(ev -> 'results') r;
      win := array(select (r ->> 'id')::uuid from jsonb_array_elements(ev -> 'results') r where top is not null and (r ->> 'value')::numeric = top);
      if cardinality(win) = 1 then w := win[1]::text; wname := (select nickname from public.employees where id = win[1]); else w := 'tie'; win := '{}'; end if;
      update public.duels set results = (select jsonb_agg(r order by (r ->> 'value')::numeric desc nulls last) from jsonb_array_elements(ev -> 'results') r),
        winner = w, status = 'done', settled_at = now() where id = d.id;
    else
      a := (ev ->> 'a')::numeric; b := (ev ->> 'b')::numeric;
      w := case when coalesce(a, 0) = coalesce(b, 0) then 'tie' when coalesce(a, 0) > coalesce(b, 0) then 'a' else 'b' end;
      update public.duels set a_value = a, b_value = b, winner = w, status = 'done', settled_at = now() where id = d.id;
      win := case when w = 'a' and d.kind in ('person', 'p_team') then array[d.a_emp] when w = 'b' and d.kind = 'person' then array[d.b_emp]
                  when w in ('a', 'b') and d.kind = 'team' then public._duel_side(d, w) when w = 'a' and d.kind = 'team_co' then public._duel_team(d.a_team) else '{}' end;
      wname := case w when 'a' then coalesce((select nickname from public.employees where id = d.a_emp), 'ทีม ' || d.a_team)
                      when 'b' then case d.kind when 'p_team' then 'ค่าเฉลี่ยทีม ' || d.b_team when 'team_co' then 'ค่าเฉลี่ยบริษัท' else coalesce((select nickname from public.employees where id = d.b_emp), 'ทีม ' || d.b_team) end end;
    end if;
    if cardinality(win) > 0 and d.exp > 0 then
      insert into public.exp_ledger (employee_id, day, kind, ref, points, note)
      select x, d.d_to, 'duel', d.id::text, d.exp, 'ชนะดวล' from unnest(win) x
      on conflict (employee_id, kind, day, ref) do nothing;
    end if;
    insert into public.team_feed (team, employee_id, kind, body)
    values ('*', case when cardinality(win) = 1 then win[1] end, 'duel_won',
            jsonb_build_object('duel', d.id, 'winner', case when d.kind = 'group' and w <> 'tie' then 'g' else w end, 'metric', d.metric, 'a_value', a, 'b_value', b,
              'title', public._duel_title(d), 'wname', wname,
              'a', coalesce((select nickname from public.employees where id = d.a_emp), 'ทีม ' || d.a_team), 'b', coalesce((select nickname from public.employees where id = d.b_emp), 'ทีม ' || d.b_team)));
    n := n + 1;
  end loop;
  return n;
end; $$;

create or replace function public.arena_duels()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); my_team text := (select team from public.employees where id = public.my_employee());
  mgr boolean := public.has_perm('manageUsers') or public.has_perm('assignMissions');
begin
  if not public._arena_viewer() then raise exception 'ไม่มีสิทธิ์'; end if;
  return coalesce((select jsonb_agg(x.j order by (x.status in ('review', 'pending', 'active')) desc, x.created_at desc) from (
    select d.status, d.created_at, jsonb_build_object('id', d.id, 'kind', d.kind, 'mode', d.mode, 'proposed', d.proposed, 'metric', d.metric, 'd_from', d.d_from, 'd_to', d.d_to,
      'note', d.note, 'status', d.status, 'source', d.source, 'judging', d.status = 'active' and d.d_to < public._bkk_today(),
      'bc_last', case when d.source = 'bc' then (select max(x.work_date) from public.tls_daily x) end, 'exp', d.exp, 'title', public._duel_title(d),
      'a_name', case d.kind when 'team' then 'ทีม ' || d.a_team when 'team_co' then 'ทีม ' || d.a_team || ' (เฉลี่ย)' else ea.nickname end,
      'a_team', coalesce(ea.team, d.a_team),
      'b_name', case d.kind when 'team' then 'ทีม ' || d.b_team when 'team_co' then 'ค่าเฉลี่ยบริษัท' when 'p_team' then 'ค่าเฉลี่ยทีม ' || d.b_team else eb.nickname end,
      'b_team', case when d.kind = 'team_co' then null else coalesce(eb.team, d.b_team) end,
      'a_value', case when d.status = 'done' then d.a_value when d.status = 'active' and d.d_from <= public._bkk_today() and d.kind <> 'group' then (ev ->> 'a')::numeric end,
      'b_value', case when d.status = 'done' then d.b_value when d.status = 'active' and d.d_from <= public._bkk_today() and d.kind <> 'group' then (ev ->> 'b')::numeric end,
      'results', case when d.kind <> 'group' then null when d.status = 'done' then d.results
        else (select jsonb_agg(r || jsonb_build_object('value', case when d.status = 'active' and d.d_from <= public._bkk_today() then r -> 'value' end,
                     'answer', d.accepts -> (r ->> 'id'))) from jsonb_array_elements(ev -> 'results') r) end,
      'invited', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'name', e.nickname, 'answer', d.accepts -> e.id::text)), '[]'::jsonb)
                  from public.employees e where e.id = any(public._duel_invitees(d))),
      'need_reply', d.status = 'pending' and me is not null and me = any(public._duel_invitees(d)) and not d.accepts ? me::text,
      'can_manage', mgr,
      'winner', d.winner,
      'me', case when d.a_emp = me then 'a' when d.b_emp = me then 'b' when me = any(d.members) then 'g'
        when d.kind in ('team', 'team_co') and my_team = d.a_team then 'a'
        when d.kind in ('team', 'p_team') and my_team = d.b_team then 'b' end,
      'created_at', d.created_at) j
    from public.duels d left join public.employees ea on ea.id = d.a_emp left join public.employees eb on eb.id = d.b_emp
      cross join lateral (select case when d.status = 'active' and d.d_from <= public._bkk_today() or (d.kind = 'group' and d.status <> 'done') then public._duel_eval(d) end ev) e2
    where (d.status in ('pending', 'active') or (d.status = 'done' and d.settled_at > now() - interval '14 days')
           or (d.status = 'review' and (mgr or d.a_emp = me)))) x), '[]'::jsonb);
end; $$;

create or replace function public.duel_create(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); cfg jsonb := public._setting('arena') -> 'duels'; v_id uuid; k text := coalesce(p ->> 'kind', 'person');
  f date := coalesce(nullif(p ->> 'd_from', '')::date, public._bkk_today()); t date := coalesce(nullif(p ->> 'd_to', '')::date, public._bkk_today()); m text := p ->> 'metric';
begin
  if not public._arena_viewer() or not coalesce((cfg ->> 'enabled')::boolean, true) then raise exception 'ปิดการท้าดวลอยู่'; end if;
  if k <> 'person' then return public.duel_propose(p || jsonb_build_object('mode', 'mandatory')); end if;
  if not (cfg -> 'metrics') ? m then raise exception 'ตัววัดนี้ใช้ท้าดวลไม่ได้'; end if;
  if f < public._bkk_today() or t < f or t - f + 1 > coalesce((cfg ->> 'max_days')::int, 7) then raise exception 'ช่วงวันไม่ถูกต้อง (ไม่เกิน % วัน เริ่มวันนี้หรือหลังจากนี้)', coalesce((cfg ->> 'max_days')::int, 7); end if;
  if public.has_perm('manageUsers') or public.has_perm('assignMissions') then raise exception 'ผู้ดูแลและหัวหน้าใช้ "เสนอท้าดวล" เพื่อจัดคู่ให้พนักงานแทน'; end if;
  if me is null then raise exception 'ท้าดวลรายคนได้เฉพาะบัญชีพนักงาน'; end if;
  if public._view_as_target() is not null then raise exception 'โหมดดูอย่างเดียว'; end if;
  if (p ->> 'b_emp')::uuid = me or not exists (select 1 from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active where e.id = (p ->> 'b_emp')::uuid and e.team is not null) then raise exception 'เลือกคู่ดวล'; end if;
  if (select count(*) from public.duels where status in ('review', 'pending', 'active') and kind = 'person' and not proposed and (a_emp = me or b_emp = me)) >= coalesce((cfg ->> 'max_open')::int, 3) then
    raise exception 'มีดวลที่ยังไม่จบครบ % รายการแล้ว', coalesce((cfg ->> 'max_open')::int, 3); end if;
  insert into public.duels (kind, a_emp, b_emp, metric, d_from, d_to, note, exp, status, source)
  values ('person', me, (p ->> 'b_emp')::uuid, m, f, t, left(nullif(trim(coalesce(p ->> 'note', '')), ''), 120), coalesce((cfg ->> 'exp')::int, 30),
          case when coalesce((cfg ->> 'approve_staff')::boolean, false) then 'review' else 'pending' end, public._duel_src(m, p ->> 'source')) returning id into v_id;
  if not coalesce((cfg ->> 'approve_staff')::boolean, false) then
    insert into public.team_feed (team, employee_id, kind, body) select e.team, me, 'duel_new', jsonb_build_object('duel', v_id, 'to', p ->> 'b_emp', 'metric', m) from public.employees e where e.id = me;
  end if;
  return v_id;
end; $$;

create or replace function public.duel_propose(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare cfg jsonb := public._setting('arena') -> 'duels'; k text := coalesce(p ->> 'kind', 'person'); m text := p ->> 'metric';
  md text := coalesce(nullif(p ->> 'mode', ''), 'optional');
  f date := coalesce(nullif(p ->> 'd_from', '')::date, public._bkk_today()); t date := coalesce(nullif(p ->> 'd_to', '')::date, public._bkk_today());
  ae uuid := nullif(p ->> 'a_emp', '')::uuid; be uuid := nullif(p ->> 'b_emp', '')::uuid; at text := nullif(p ->> 'a_team', ''); bt text := nullif(p ->> 'b_team', '');
  mem uuid[] := coalesce((select array_agg(distinct x::uuid) from jsonb_array_elements_text(coalesce(p -> 'members', '[]'::jsonb)) x), '{}');
  ok_emp uuid[] := public._duel_team('*'); v_id uuid; d public.duels; st text;
begin
  if not (public.has_perm('manageUsers') or public.has_perm('assignMissions')) then raise exception 'เสนอท้าดวลได้เฉพาะผู้ดูแลและหัวหน้า'; end if;
  if not coalesce((cfg ->> 'enabled')::boolean, true) then raise exception 'ปิดการท้าดวลอยู่'; end if;
  if m is null or m not in ('orders', 'pct_target', 'conversion', 'answered', 'called', 'lead_calls', 'lead_called', 'lead_sold', 'lead_close', 'promo_orders', 'days_hit', 'callbacks') then
    raise exception 'ตัววัดนี้ใช้ท้าดวลไม่ได้'; end if;
  if md not in ('optional', 'mandatory') then raise exception 'เลือกว่าให้รับ/ปฏิเสธได้ หรือเป็นดวลบังคับ'; end if;
  if t < f or f < public._bkk_today() - 31 or t - f + 1 > 62 then raise exception 'ช่วงวันไม่ถูกต้อง (ไม่เกิน 62 วัน)'; end if;
  if k = 'person' then
    if ae is null or be is null or ae = be or not (ae = any(ok_emp) and be = any(ok_emp)) then raise exception 'เลือกพนักงาน 2 คนที่ต่างกัน'; end if;
  elsif k = 'team' then
    if at is null or bt is null or at = bt or cardinality(public._duel_team(at)) = 0 or cardinality(public._duel_team(bt)) = 0 then raise exception 'เลือก 2 ทีมที่ต่างกัน'; end if;
  elsif k = 'p_team' then
    if ae is null or not ae = any(ok_emp) then raise exception 'เลือกพนักงาน'; end if;
    bt := coalesce(bt, (select team from public.employees where id = ae));
    if cardinality(array_remove(public._duel_team(bt), ae)) = 0 then raise exception 'ทีมที่เทียบต้องมีคนอื่นอย่างน้อย 1 คน'; end if;
  elsif k = 'team_co' then
    if at is null or cardinality(public._duel_team(at)) = 0 then raise exception 'เลือกทีม'; end if;
    bt := '*';
  elsif k = 'group' then
    if cardinality(mem) < 3 or exists (select 1 from unnest(mem) x where not x = any(ok_emp)) then raise exception 'ดวลกลุ่มต้องเลือกพนักงานอย่างน้อย 3 คน'; end if;
  else raise exception 'รูปแบบคู่ดวลไม่ถูกต้อง'; end if;
  st := case when md = 'mandatory' or k in ('team', 'team_co') then 'active' else 'pending' end;
  insert into public.duels (kind, a_emp, b_emp, a_team, b_team, members, metric, d_from, d_to, note, status, exp, mode, proposed, source)
  values (k, case when k in ('person', 'p_team') then ae end, case when k = 'person' then be end,
          case when k in ('team', 'team_co') then at end, case when k in ('team', 'p_team', 'team_co') then bt end,
          case when k = 'group' then mem else '{}' end, m, f, t, left(nullif(trim(coalesce(p ->> 'note', '')), ''), 160), st,
          greatest(0, least(1000, coalesce(nullif(p ->> 'exp', '')::int, (cfg ->> 'exp')::int, 30))),
          case when k in ('team', 'team_co') then 'mandatory' else md end, true, public._duel_src(m, p ->> 'source'))
  returning * into d;
  insert into public.team_feed (team, kind, body)
  values ('*', 'duel_new', jsonb_build_object('duel', d.id, 'proposed', true, 'kind', k, 'metric', m, 'title', public._duel_title(d), 'mode', d.mode));
  return d.id;
end; $$;

revoke all on function public._duel_value(uuid[], text, date, date, text), public._duel_avg(uuid[], text, date, date, text), public._duel_ready(public.duels),
  public._lead_range_values(uuid[], date, date) from public, anon, authenticated;
notify pgrst, 'reload schema';

-- ----- migration 20270128_duel_rules -----
-- v1.33.38 กติกาท้าดวลที่ทบทวนแล้ว
-- 1) ทีมกับทีม เทียบ "ค่าเฉลี่ยต่อคนที่ทำงาน" (เดิมรวมยอด ทีมคนมากได้เปรียบ)
-- 2) สมาชิกทีมล็อกตอนดวลเริ่ม (ย้ายทีม / เข้าใหม่ / ลาออกกลางดวล ไม่ทำให้ผลเปลี่ยน)
-- 3) ค่าเฉลี่ยนับเฉพาะคนที่มีข้อมูลการทำงานในช่วงดวล (คนลาทั้งช่วงไม่ดึงค่าเฉลี่ยลง)
-- 4) รับคำท้าได้ถึงวันเริ่มดวลเท่านั้น (กันการรอดูคะแนนก่อนแล้วค่อยรับ) · เลยวันเริ่มแล้วยกเลิกอัตโนมัติ
-- 5) ตรวจก่อนส่ง: ใครไม่ได้ทำงาน (หยุด / ลา) วันไหนในช่วงดวล และใครไม่มีเป้า (ตัววัด % เป้า / วันที่ถึงเป้า)
-- 6) Conversion / รับสาย / โทรออก / วันถึงเป้า วัดจากลีดได้ (ใน 20270127)
alter table public.duels add column if not exists a_members uuid[] not null default '{}';
alter table public.duels add column if not exists b_members uuid[] not null default '{}';

-- ล็อกสมาชิกทีมตอนดวลเริ่ม (ดวลระดับทีมเริ่มทันทีตอนสร้าง · คนกับค่าเฉลี่ยทีมล็อกตอนกลายเป็น active)
create or replace function public._duel_snapshot() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'active' and new.kind in ('team', 'team_co', 'p_team') then
    if cardinality(new.a_members) = 0 and new.kind in ('team', 'team_co') then new.a_members := public._duel_team(new.a_team); end if;
    if cardinality(new.b_members) = 0 then
      new.b_members := case new.kind when 'team_co' then public._duel_team('*') else public._duel_team(new.b_team) end;
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists duels_snapshot on public.duels;
create trigger duels_snapshot before insert or update of status on public.duels for each row execute function public._duel_snapshot();
-- ดวลระดับทีมที่กำลังแข่งอยู่: ล็อกสมาชิกตามทีมปัจจุบัน
update public.duels set status = status where status = 'active' and kind in ('team', 'team_co', 'p_team') and cardinality(b_members) = 0;

create or replace function public._duel_side(d public.duels, side text) returns uuid[] language sql stable security definer set search_path = public as $$
  select case when d.kind = 'person' then array[case side when 'a' then d.a_emp else d.b_emp end]
    when side = 'a' and cardinality(d.a_members) > 0 then d.a_members
    when side = 'b' and cardinality(d.b_members) > 0 then d.b_members
    when d.kind = 'team_co' and side = 'b' then public._duel_team('*')
    when side = 'a' and d.kind in ('team', 'team_co') then public._duel_team(d.a_team)
    else public._duel_team(d.b_team) end
$$;

-- มีข้อมูลการทำงานในช่วงนี้ไหม (ลีด: บันทึกผลโทรหรือขาย · BC: มีแถวยอดรายวัน)
create or replace function public._duel_worked(p_emp uuid, p_from date, p_to date, p_src text) returns boolean
language sql stable security definer set search_path = public as $$
  select case when p_src = 'bc' then exists (select 1 from public.tls_daily x where x.employee_id = p_emp and x.work_date between p_from and least(p_to, public._bkk_today()))
    else exists (select 1 from public.lead_events ev join public.lead_rounds rr on rr.id = ev.round_id where rr.employee_id = p_emp and ev.kind = 'update'
                   and ev.at >= (p_from::timestamp at time zone 'Asia/Bangkok') and ev.at < ((least(p_to, public._bkk_today()) + 1)::timestamp at time zone 'Asia/Bangkok'))
      or exists (select 1 from public.lead_sales s where s.employee_id = p_emp and s.deleted_at is null
                   and s.created_at >= (p_from::timestamp at time zone 'Asia/Bangkok') and s.created_at < ((least(p_to, public._bkk_today()) + 1)::timestamp at time zone 'Asia/Bangkok')) end
$$;

create or replace function public._duel_avg(p_emps uuid[], p_metric text, p_from date, p_to date, p_source text default 'lead')
returns numeric language sql stable security definer set search_path = public as $$
  select round(avg(v), 2) from (select public._duel_value(array[x], p_metric, p_from, p_to, p_source) v from unnest(p_emps) x
    where public._duel_worked(x, p_from, p_to, public._duel_src(p_metric, p_source))) q where v is not null
$$;

create or replace function public._duel_eval(d public.duels)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if d.kind = 'group' then
    return jsonb_build_object('results', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.nickname, 'team', e.team,
        'value', public._duel_value(array[e.id], d.metric, d.d_from, d.d_to, d.source)) order by e.nickname)
      from public.employees e where e.id = any(d.members)), '[]'::jsonb));
  end if;
  return jsonb_build_object(
    'a', case d.kind when 'person' then public._duel_value(array[d.a_emp], d.metric, d.d_from, d.d_to, d.source)
                     when 'p_team' then public._duel_value(array[d.a_emp], d.metric, d.d_from, d.d_to, d.source)
                     when 'team' then public._duel_avg(public._duel_side(d, 'a'), d.metric, d.d_from, d.d_to, d.source)
                     when 'team_co' then public._duel_avg(public._duel_side(d, 'a'), d.metric, d.d_from, d.d_to, d.source) end,
    'b', case d.kind when 'person' then public._duel_value(array[d.b_emp], d.metric, d.d_from, d.d_to, d.source)
                     when 'p_team' then public._duel_avg(array_remove(public._duel_side(d, 'b'), d.a_emp), d.metric, d.d_from, d.d_to, d.source)
                     when 'team' then public._duel_avg(public._duel_side(d, 'b'), d.metric, d.d_from, d.d_to, d.source)
                     when 'team_co' then public._duel_avg(public._duel_side(d, 'b'), d.metric, d.d_from, d.d_to, d.source) end);
end; $$;

create or replace function public.duel_settle()
returns int language plpgsql security definer set search_path = public as $$
declare d public.duels; ev jsonb; a numeric; b numeric; w text; n int := 0; t date := public._bkk_today(); win uuid[]; top numeric; wname text;
begin
  perform public._game_guard();
  -- ดวลกลุ่มที่ตอบไม่ครบเมื่อพ้นวันเริ่ม: เริ่มกับคนที่รับแล้ว (อย่างน้อย 2 คน)
  update public.duels x set members = q.yes, status = 'active'
    from (select g.id, array(select k::uuid from jsonb_each_text(g.accepts) j(k, v) where v::boolean) yes from public.duels g
          where g.kind = 'group' and g.status = 'pending' and g.d_from < t) q
    where x.id = q.id and cardinality(q.yes) >= 2;
  -- ยังไม่มีใครตอบ/ยังไม่อนุมัติเมื่อพ้นวันเริ่ม = ยกเลิก (รับคำท้าได้ถึงสิ้นวันเริ่มดวลเท่านั้น)
  update public.duels set status = 'cancelled' where status in ('pending', 'review') and d_from < t;
  for d in select * from public.duels where status = 'active' and d_to < t and public._duel_ready(duels.*) loop
    ev := public._duel_eval(d); win := '{}'; a := null; b := null; wname := null;
    if d.kind = 'group' then
      select max((r ->> 'value')::numeric) into top from jsonb_array_elements(ev -> 'results') r;
      win := array(select (r ->> 'id')::uuid from jsonb_array_elements(ev -> 'results') r where top is not null and (r ->> 'value')::numeric = top);
      if cardinality(win) = 1 then w := win[1]::text; wname := (select nickname from public.employees where id = win[1]); else w := 'tie'; win := '{}'; end if;
      update public.duels set results = (select jsonb_agg(r order by (r ->> 'value')::numeric desc nulls last) from jsonb_array_elements(ev -> 'results') r),
        winner = w, status = 'done', settled_at = now() where id = d.id;
    else
      a := (ev ->> 'a')::numeric; b := (ev ->> 'b')::numeric;
      w := case when coalesce(a, 0) = coalesce(b, 0) then 'tie' when coalesce(a, 0) > coalesce(b, 0) then 'a' else 'b' end;
      update public.duels set a_value = a, b_value = b, winner = w, status = 'done', settled_at = now() where id = d.id;
      win := case when w = 'a' and d.kind in ('person', 'p_team') then array[d.a_emp] when w = 'b' and d.kind = 'person' then array[d.b_emp]
                  when w in ('a', 'b') and d.kind = 'team' then public._duel_side(d, w) when w = 'a' and d.kind = 'team_co' then public._duel_side(d, 'a') else '{}' end;
      wname := case w when 'a' then coalesce((select nickname from public.employees where id = d.a_emp), 'ทีม ' || d.a_team)
                      when 'b' then case d.kind when 'p_team' then 'ค่าเฉลี่ยทีม ' || d.b_team when 'team_co' then 'ค่าเฉลี่ยบริษัท' else coalesce((select nickname from public.employees where id = d.b_emp), 'ทีม ' || d.b_team) end end;
    end if;
    if cardinality(win) > 0 and d.exp > 0 then
      insert into public.exp_ledger (employee_id, day, kind, ref, points, note)
      select x, d.d_to, 'duel', d.id::text, d.exp, 'ชนะดวล' from unnest(win) x
      where d.kind not in ('team', 'team_co') or public._duel_worked(x, d.d_from, d.d_to, d.source)  -- EXP ทีมให้เฉพาะคนที่ได้ทำงานในช่วงดวล
      on conflict (employee_id, kind, day, ref) do nothing;
    end if;
    insert into public.team_feed (team, employee_id, kind, body)
    values ('*', case when cardinality(win) = 1 then win[1] end, 'duel_won',
            jsonb_build_object('duel', d.id, 'winner', case when d.kind = 'group' and w <> 'tie' then 'g' else w end, 'metric', d.metric, 'a_value', a, 'b_value', b,
              'title', public._duel_title(d), 'wname', wname,
              'a', coalesce((select nickname from public.employees where id = d.a_emp), 'ทีม ' || d.a_team), 'b', coalesce((select nickname from public.employees where id = d.b_emp), 'ทีม ' || d.b_team)));
    n := n + 1;
  end loop;
  return n;
end; $$;

create or replace function public.arena_duels()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); my_team text := (select team from public.employees where id = public.my_employee());
  mgr boolean := public.has_perm('manageDuels');
begin
  if not public._arena_viewer() then raise exception 'ไม่มีสิทธิ์'; end if;
  return coalesce((select jsonb_agg(x.j order by (x.status in ('review', 'pending', 'active')) desc, x.created_at desc) from (
    select d.status, d.created_at, jsonb_build_object('id', d.id, 'kind', d.kind, 'mode', d.mode, 'proposed', d.proposed, 'metric', d.metric, 'd_from', d.d_from, 'd_to', d.d_to,
      'note', d.note, 'status', d.status, 'source', d.source, 'judging', d.status = 'active' and d.d_to < public._bkk_today(),
      'bc_last', case when d.source = 'bc' then (select max(x.work_date) from public.tls_daily x) end, 'exp', d.exp, 'title', public._duel_title(d),
      'a_name', case d.kind when 'team' then 'ทีม ' || d.a_team when 'team_co' then 'ทีม ' || d.a_team || ' (เฉลี่ย)' else ea.nickname end,
      'a_team', coalesce(ea.team, d.a_team),
      'b_name', case d.kind when 'team' then 'ทีม ' || d.b_team when 'team_co' then 'ค่าเฉลี่ยบริษัท' when 'p_team' then 'ค่าเฉลี่ยทีม ' || d.b_team else eb.nickname end,
      'b_team', case when d.kind = 'team_co' then null else coalesce(eb.team, d.b_team) end,
      'a_value', case when d.status = 'done' then d.a_value when d.status = 'active' and d.d_from <= public._bkk_today() and d.kind <> 'group' then (ev ->> 'a')::numeric end,
      'b_value', case when d.status = 'done' then d.b_value when d.status = 'active' and d.d_from <= public._bkk_today() and d.kind <> 'group' then (ev ->> 'b')::numeric end,
      'results', case when d.kind <> 'group' then null when d.status = 'done' then d.results
        else (select jsonb_agg(r || jsonb_build_object('value', case when d.status = 'active' and d.d_from <= public._bkk_today() then r -> 'value' end,
                     'answer', d.accepts -> (r ->> 'id'))) from jsonb_array_elements(ev -> 'results') r) end,
      'invited', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'name', e.nickname, 'answer', d.accepts -> e.id::text)), '[]'::jsonb)
                  from public.employees e where e.id = any(public._duel_invitees(d))),
      'need_reply', d.status = 'pending' and d.d_from >= public._bkk_today() and me is not null and me = any(public._duel_invitees(d)) and not d.accepts ? me::text,
      'can_manage', mgr,
      'winner', d.winner,
      'me', case when d.a_emp = me then 'a' when d.b_emp = me then 'b' when me = any(d.members) then 'g'
        when d.kind in ('team', 'team_co') and my_team = d.a_team then 'a'
        when d.kind in ('team', 'p_team') and my_team = d.b_team then 'b' end,
      'created_at', d.created_at) j
    from public.duels d left join public.employees ea on ea.id = d.a_emp left join public.employees eb on eb.id = d.b_emp
      cross join lateral (select case when d.status = 'active' and d.d_from <= public._bkk_today() or (d.kind = 'group' and d.status <> 'done') then public._duel_eval(d) end ev) e2
    where (d.status in ('pending', 'active') or (d.status = 'done' and d.settled_at > now() - interval '14 days')
           or (d.status = 'review' and (mgr or d.a_emp = me)))) x), '[]'::jsonb);
end; $$;

create or replace function public.duel_respond(p_id uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); d public.duels; inv uuid[]; yes uuid[];
begin
  if public._view_as_target() is not null then raise exception 'โหมดดูอย่างเดียว'; end if;
  select * into d from public.duels where id = p_id for update;
  if p_accept and d.status = 'pending' and d.d_from < public._bkk_today() then raise exception 'หมดเวลารับคำท้านี้แล้ว (ดวลเริ่มตั้งแต่ %)', to_char(d.d_from, 'DD/MM'); end if;
  if d.proposed then
    inv := public._duel_invitees(d);
    if d.status <> 'pending' or me is null or not me = any(inv) then raise exception 'ตอบคำท้านี้ไม่ได้'; end if;
    d.accepts := d.accepts || jsonb_build_object(me::text, p_accept);
    yes := array(select x from unnest(inv) x where (d.accepts ->> x::text)::boolean);
    if d.kind = 'group' then
      if not exists (select 1 from unnest(inv) x where not d.accepts ? x::text) then
        update public.duels set accepts = d.accepts, members = yes, status = case when cardinality(yes) >= 2 then 'active' else 'declined' end where id = p_id;
      else update public.duels set accepts = d.accepts where id = p_id; end if;
    elsif not p_accept then update public.duels set accepts = d.accepts, status = 'declined' where id = p_id;
    else update public.duels set accepts = d.accepts, status = case when cardinality(yes) = cardinality(inv) then 'active' else 'pending' end where id = p_id;
    end if;
    return;
  end if;
  update public.duels set status = case when p_accept then 'active' else 'declined' end where id = p_id and b_emp = me and status = 'pending';
  if not found then
    update public.duels set status = 'cancelled' where id = p_id and a_emp = me and status in ('pending', 'review') and not p_accept;
    if not found then raise exception 'ตอบคำท้านี้ไม่ได้'; end if;
  end if;
end; $$;


-- ===== สิทธิ์ตั้งได้ตามบทบาท =====
-- manageDuels (บทบาทฝั่งหัวหน้า) เสนอ / อนุมัติ / ยกเลิกดวล · ค่าเริ่มต้น = บทบาทที่มอบหมายภารกิจหรือจัดการผู้ใช้ได้ (เหมือนเดิม)
-- duelCreate (บทบาทพนักงาน) ท้าดวลเพื่อนเอง · ค่าเริ่มต้น = เปิด
update public.roles set permissions = permissions || jsonb_build_object('manageDuels',
    coalesce((permissions ->> 'assignMissions')::boolean, false) or coalesce((permissions ->> 'manageUsers')::boolean, false))
  where code <> 'STAFF' and not permissions ? 'manageDuels';
update public.roles set permissions = permissions || '{"duelCreate": true}'::jsonb where code = 'STAFF' and not permissions ? 'duelCreate';

-- ตัววัดที่ใช้ดวลได้ (ไม่มีตัววัดที่เป็นเงินบาท เพราะพนักงานห้ามเห็นยอดเงินของคนอื่น)
create or replace function public._duel_metric_ok(p_metric text, p_staff boolean) returns boolean language sql stable security definer set search_path = public as $$
  select p_metric in ('orders', 'pct_target', 'conversion', 'answered', 'called', 'talk_hours', 'days_hit', 'callbacks',
                      'lead_called', 'lead_sold', 'lead_close', 'lead_calls', 'promo_orders')
     and coalesce(public._setting('arena') -> 'duels' -> case when p_staff then 'metrics' else 'propose_metrics' end,
                  case when p_staff then '["orders","pct_target","conversion","answered","called","lead_sold","days_hit"]'::jsonb
                       else '["orders","pct_target","conversion","answered","called","lead_calls","lead_called","lead_sold","lead_close","promo_orders","days_hit","callbacks"]'::jsonb end) ? p_metric
$$;

create or replace function public.duel_create(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); cfg jsonb := public._setting('arena') -> 'duels'; v_id uuid; k text := coalesce(p ->> 'kind', 'person');
  f date := coalesce(nullif(p ->> 'd_from', '')::date, public._bkk_today()); t date := coalesce(nullif(p ->> 'd_to', '')::date, public._bkk_today()); m text := p ->> 'metric';
begin
  if not public._arena_viewer() or not coalesce((cfg ->> 'enabled')::boolean, true) then raise exception 'ปิดการท้าดวลอยู่'; end if;
  if k <> 'person' then return public.duel_propose(p || jsonb_build_object('mode', 'mandatory')); end if;
  if public.has_perm('manageDuels') then raise exception 'ผู้ดูแลและหัวหน้าใช้ "เสนอท้าดวล" เพื่อจัดคู่ให้พนักงานแทน'; end if;
  if me is null then raise exception 'ท้าดวลรายคนได้เฉพาะบัญชีพนักงาน'; end if;
  if public._view_as_target() is not null then raise exception 'โหมดดูอย่างเดียว'; end if;
  if not coalesce((public.my_staff_perms() ->> 'duelCreate')::boolean, true) then raise exception 'บทบาทของคุณยังไม่ได้เปิดสิทธิ์ท้าดวล'; end if;
  if not public._duel_metric_ok(m, true) then raise exception 'ตัววัดนี้ใช้ท้าดวลไม่ได้'; end if;
  if f < public._bkk_today() or t < f or t - f + 1 > coalesce((cfg ->> 'max_days')::int, 7) then raise exception 'ช่วงวันไม่ถูกต้อง (ไม่เกิน % วัน เริ่มวันนี้หรือหลังจากนี้)', coalesce((cfg ->> 'max_days')::int, 7); end if;
  if (p ->> 'b_emp')::uuid = me or not exists (select 1 from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active where e.id = (p ->> 'b_emp')::uuid and e.team is not null) then raise exception 'เลือกคู่ดวล'; end if;
  if (select count(*) from public.duels where status in ('review', 'pending', 'active') and kind = 'person' and not proposed and (a_emp = me or b_emp = me)) >= coalesce((cfg ->> 'max_open')::int, 3) then
    raise exception 'มีดวลที่ยังไม่จบครบ % รายการแล้ว', coalesce((cfg ->> 'max_open')::int, 3); end if;
  insert into public.duels (kind, a_emp, b_emp, metric, d_from, d_to, note, exp, status, source)
  values ('person', me, (p ->> 'b_emp')::uuid, m, f, t, left(nullif(trim(coalesce(p ->> 'note', '')), ''), 120), coalesce((cfg ->> 'exp')::int, 30),
          case when coalesce((cfg ->> 'approve_staff')::boolean, false) then 'review' else 'pending' end, public._duel_src(m, p ->> 'source')) returning id into v_id;
  if not coalesce((cfg ->> 'approve_staff')::boolean, false) then
    insert into public.team_feed (team, employee_id, kind, body) select e.team, me, 'duel_new', jsonb_build_object('duel', v_id, 'to', p ->> 'b_emp', 'metric', m) from public.employees e where e.id = me;
  end if;
  return v_id;
end; $$;

create or replace function public.duel_propose(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare cfg jsonb := public._setting('arena') -> 'duels'; k text := coalesce(p ->> 'kind', 'person'); m text := p ->> 'metric';
  md text := coalesce(nullif(p ->> 'mode', ''), 'optional');
  f date := coalesce(nullif(p ->> 'd_from', '')::date, public._bkk_today()); t date := coalesce(nullif(p ->> 'd_to', '')::date, public._bkk_today());
  ae uuid := nullif(p ->> 'a_emp', '')::uuid; be uuid := nullif(p ->> 'b_emp', '')::uuid; at text := nullif(p ->> 'a_team', ''); bt text := nullif(p ->> 'b_team', '');
  mem uuid[] := coalesce((select array_agg(distinct x::uuid) from jsonb_array_elements_text(coalesce(p -> 'members', '[]'::jsonb)) x), '{}');
  ok_emp uuid[] := public._duel_team('*'); d public.duels; st text; mx int := coalesce((cfg ->> 'propose_max_days')::int, 62);
begin
  if not public.has_perm('manageDuels') then raise exception 'บทบาทของคุณยังไม่ได้เปิดสิทธิ์เสนอท้าดวล'; end if;
  if not coalesce((cfg ->> 'enabled')::boolean, true) then raise exception 'ปิดการท้าดวลอยู่'; end if;
  if m is null or not public._duel_metric_ok(m, false) then raise exception 'ตัววัดนี้ใช้เสนอท้าดวลไม่ได้ (ตั้งได้ที่ตั้งค่า Arena)'; end if;
  if md not in ('optional', 'mandatory') then raise exception 'เลือกว่าให้รับ/ปฏิเสธได้ หรือเป็นดวลบังคับ'; end if;
  if k in ('team', 'team_co') then md := 'mandatory'; end if;
  if t < f or t - f + 1 > mx then raise exception 'ช่วงวันไม่ถูกต้อง (ไม่เกิน % วัน)', mx; end if;
  -- ดวลที่ต้องรอตอบรับ ต้องเริ่มวันนี้หรือหลังจากนี้ (รับได้ถึงสิ้นวันเริ่ม) · ดวลบังคับย้อนหลังได้ไม่เกิน 31 วัน
  if md = 'optional' and f < public._bkk_today() then raise exception 'ดวลที่ให้รับ/ปฏิเสธได้ ต้องเริ่มวันนี้หรือหลังจากนี้'; end if;
  if f < public._bkk_today() - 31 then raise exception 'เริ่มย้อนหลังได้ไม่เกิน 31 วัน'; end if;
  if k = 'person' then
    if ae is null or be is null or ae = be or not (ae = any(ok_emp) and be = any(ok_emp)) then raise exception 'เลือกพนักงาน 2 คนที่ต่างกัน'; end if;
  elsif k = 'team' then
    if at is null or bt is null or at = bt or cardinality(public._duel_team(at)) = 0 or cardinality(public._duel_team(bt)) = 0 then raise exception 'เลือก 2 ทีมที่ต่างกัน'; end if;
  elsif k = 'p_team' then
    if ae is null or not ae = any(ok_emp) then raise exception 'เลือกพนักงาน'; end if;
    bt := coalesce(bt, (select team from public.employees where id = ae));
    if cardinality(array_remove(public._duel_team(bt), ae)) = 0 then raise exception 'ทีมที่เทียบต้องมีคนอื่นอย่างน้อย 1 คน'; end if;
  elsif k = 'team_co' then
    if at is null or cardinality(public._duel_team(at)) = 0 then raise exception 'เลือกทีม'; end if;
    bt := '*';
  elsif k = 'group' then
    if cardinality(mem) < 3 or exists (select 1 from unnest(mem) x where not x = any(ok_emp)) then raise exception 'ดวลกลุ่มต้องเลือกพนักงานอย่างน้อย 3 คน'; end if;
  else raise exception 'รูปแบบคู่ดวลไม่ถูกต้อง'; end if;
  st := case when md = 'mandatory' then 'active' else 'pending' end;
  insert into public.duels (kind, a_emp, b_emp, a_team, b_team, members, metric, d_from, d_to, note, status, exp, mode, proposed, source)
  values (k, case when k in ('person', 'p_team') then ae end, case when k = 'person' then be end,
          case when k in ('team', 'team_co') then at end, case when k in ('team', 'p_team', 'team_co') then bt end,
          case when k = 'group' then mem else '{}' end, m, f, t, left(nullif(trim(coalesce(p ->> 'note', '')), ''), 160), st,
          greatest(0, least(1000, coalesce(nullif(p ->> 'exp', '')::int, (cfg ->> 'exp')::int, 30))), md, true, public._duel_src(m, p ->> 'source'))
  returning * into d;
  insert into public.team_feed (team, kind, body)
  values ('*', 'duel_new', jsonb_build_object('duel', d.id, 'proposed', true, 'kind', k, 'metric', m, 'title', public._duel_title(d), 'mode', d.mode));
  return d.id;
end; $$;

create or replace function public.duel_review(p_id uuid, p_ok boolean)
returns void language plpgsql security definer set search_path = public as $$
declare d public.duels;
begin
  if not public.has_perm('manageDuels') then raise exception 'ไม่มีสิทธิ์'; end if;
  select * into d from public.duels where id = p_id and status = 'review' for update;
  if not found then raise exception 'ดวลนี้ไม่ได้รออนุมัติ'; end if;
  if p_ok and d.d_from < public._bkk_today() then raise exception 'เลยวันเริ่มดวลแล้ว อนุมัติไม่ได้ ให้พนักงานท้าใหม่'; end if;
  update public.duels set status = case when p_ok then 'pending' else 'declined' end where id = p_id;
  if p_ok then
    insert into public.team_feed (team, employee_id, kind, body) select e.team, d.a_emp, 'duel_new', jsonb_build_object('duel', d.id, 'to', d.b_emp, 'metric', d.metric) from public.employees e where e.id = d.a_emp;
  end if;
end; $$;

-- ยกเลิก: ก่อนเริ่มได้เสมอ · ระหว่างแข่งได้จนถึงวันสุดท้าย · หลังวันสุดท้าย (รอผลตัดสิน) ยกเลิกไม่ได้ เพื่อไม่ให้ยกเลิกหลังรู้ผล
create or replace function public.duel_cancel(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm('manageDuels') then raise exception 'ไม่มีสิทธิ์'; end if;
  update public.duels set status = 'cancelled' where id = p_id and (status in ('review', 'pending') or (status = 'active' and d_to >= public._bkk_today()));
  if not found then raise exception 'ยกเลิกดวลนี้ไม่ได้ (จบช่วงดวลแล้ว รอผลตัดสิน)'; end if;
end; $$;
revoke all on function public._duel_metric_ok(text, boolean) from public, anon, authenticated;

-- ตรวจก่อนส่งคำท้า: ใครไม่ได้ทำงานวันไหน (บอกแค่วันที่ ไม่บอกประเภทการลา) · ใครไม่มีเป้าในช่วงนี้
create or replace function public.duel_check(p jsonb) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare f date := nullif(p ->> 'd_from', '')::date; t date := nullif(p ->> 'd_to', '')::date; m text := p ->> 'metric'; k text := coalesce(p ->> 'kind', 'person');
  emps uuid[];
begin
  if not public._arena_viewer() then raise exception 'ไม่มีสิทธิ์'; end if;
  if f is null or t is null or t < f or t - f > 62 then return '[]'::jsonb; end if;
  emps := case when k in ('person', 'p_team') then array_remove(array[nullif(p ->> 'a_emp', '')::uuid, coalesce(nullif(p ->> 'b_emp', '')::uuid, public.my_employee())], null)
               when k = 'group' then coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(p -> 'members', '[]'::jsonb)) x), '{}')
               else '{}' end;
  if k = 'person' and p ->> 'a_emp' is null then emps := array_remove(array[public.my_employee(), nullif(p ->> 'b_emp', '')::uuid], null); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('name', e.nickname, 'off', off.days, 'no_target', nt.none) order by e.nickname)
    from public.employees e
    cross join lateral (select coalesce(jsonb_agg(ro.work_date order by ro.work_date), '[]'::jsonb) days from public.roster ro
                        where ro.employee_id = e.id and ro.work_date between f and t and ro.shift_code is null) off
    cross join lateral (select m in ('pct_target', 'days_hit') and not exists (select 1 from public.daily_targets x where x.employee_id = e.id and x.work_date between f and t and x.target > 0) none) nt
    where e.id = any(emps) and (jsonb_array_length(off.days) > 0 or nt.none)), '[]'::jsonb);
end; $$;
revoke all on function public.duel_check(jsonb) from public, anon;
grant execute on function public.duel_check(jsonb) to authenticated;
revoke all on function public._duel_worked(uuid, date, date, text), public._duel_snapshot() from public, anon, authenticated;
notify pgrst, 'reload schema';

-- ----- migration 20270129_duel_sales -----
-- v1.33.39 เก็บ "ยอดขาย" (บาท) ไว้ในท้าดวล
-- วัดจากลีด (ค่าเริ่มต้น): ยอดรวมรายการขายในลีด (lead_sales.total) + ยอดในข้อมูลลีดที่ขายได้แต่ยังไม่บันทึกรายการ
-- วัดจาก BC: คอลัมน์ยอดขายในยอดนำเข้ารายวัน (tls_daily) รอผล 1-2 วัน
-- ข้อยกเว้นเฉพาะท้าดวล (ผู้ใช้เลือก 19 ธ.ค.): การ์ดดวล / ผลดวล / ความเคลื่อนไหวของดวลแสดงยอดเงินจริงของทั้งสองฝั่ง
--   หน้าอื่น (อันดับ, ศึกทีม, หน้าแรก ฯลฯ) ยังไม่แสดงยอดเงินของคนอื่นเหมือนเดิม
-- เพิ่ม "ยอดขาย" เข้าไปในรายการตัววัดที่บันทึกไว้แล้วครั้งเดียว (ผู้ดูแลเอาออกได้ที่ตั้งค่า Arena) · ค่าเริ่มต้นรวมยอดขายแล้ว
-- ค่าเริ่มต้นของตัววัดดวล (ตั้งค่าเป็นรายการเดียวกับหน้าตั้งค่า Arena)
create or replace function public._game_defaults(p_key text)
returns jsonb language sql immutable as $$
  select case p_key
    when 'game_rules' then '{
      "daily": {"perf_per_pct": 1, "perf_cap": 150, "conv_above_team": 20, "leads_done": 10, "callbacks_done": 10, "streak_days": 5, "streak_bonus": 50},
      "monthly": {"month_target": 500, "qa_excellent": 400, "qa_good": 200, "excellent_case": 50, "improved_topic": 100, "improved_max": 3,
                  "return_min_orders": 30, "return_lt5": 400, "return_lt10": 200, "return_high_pct": 15, "return_high": -100,
                  "sales_low_pct": 60, "sales_low": -100, "qa_low_pct": 60, "qa_low": -100},
      "instant": {"qa_risk": -100, "qa_critical": -300, "callback_late": -10},
      "ranks": [{"name": "Bronze", "levels": 5, "exp": 400}, {"name": "Silver", "levels": 5, "exp": 800}, {"name": "Gold", "levels": 5, "exp": 1200},
                {"name": "Platinum", "levels": 5, "exp": 1600}, {"name": "Diamond", "levels": 5, "exp": 2000}, {"name": "Master", "levels": 5, "exp": 2400},
                {"name": "Grandmaster", "levels": 0, "exp": 2800}],
      "kudos_per_day": 5}'::jsonb
    when 'qa_staff' then '{"show_criteria": true, "mode": "number", "min_cases": 5, "show_team_avg": true, "show_prev": true}'::jsonb
    when 'qa_advice' then '{}'::jsonb
    when 'chat' then '{
      "rooms": {"team": true, "consult": true, "dm": true, "all": true}, "dm_cross": false,
      "admin_read": {"team": false, "consult": false, "dm": false, "all": false},
      "keep_days": {"team": 180, "consult": 365, "dm": 180, "all": 180},
      "report": true, "warn_phone": true, "files": false, "hours": null}'::jsonb
    when 'missions' then public._mission_defaults()
    when 'arena' then '{"enabled": true, "cross_board": true, "cross_feed": true,
      "league": {"enabled": true, "win_points": 3, "second_points": 1, "weekly_bonus_exp": 50},
      "duels": {"enabled": true, "exp": 30, "max_days": 7, "max_open": 3,
                "metrics": ["orders", "sales", "pct_target", "conversion", "answered", "called", "lead_sold", "days_hit"],
                "propose_metrics": ["orders", "sales", "pct_target", "conversion", "answered", "called", "lead_calls", "lead_called", "lead_sold", "lead_close", "promo_orders", "days_hit", "callbacks"]}}'::jsonb
    when 'roster_check' then '{"off_worked": true, "work_absent": true, "leave_worked": true, "leave_diff": true}'::jsonb
    else '{}'::jsonb end
$$;

create or replace function public._duel_metric_ok(p_metric text, p_staff boolean) returns boolean language sql stable security definer set search_path = public as $$
  select p_metric in ('sales', 'orders', 'pct_target', 'conversion', 'answered', 'called', 'talk_hours', 'days_hit', 'callbacks',
                      'lead_called', 'lead_sold', 'lead_close', 'lead_calls', 'promo_orders')
     and coalesce(public._setting('arena') -> 'duels' -> case when p_staff then 'metrics' else 'propose_metrics' end,
                  case when p_staff then '["orders","sales","pct_target","conversion","answered","called","lead_sold","days_hit"]'::jsonb
                       else '["orders","sales","pct_target","conversion","answered","called","lead_calls","lead_called","lead_sold","lead_close","promo_orders","days_hit","callbacks"]'::jsonb end) ? p_metric
$$;
revoke all on function public._duel_metric_ok(text, boolean) from public, anon, authenticated;
notify pgrst, 'reload schema';

do $$ begin
  if not exists (select 1 from public.app_settings where key = 'arena_duel_sales_added') then
    update public.app_settings set value = jsonb_set(value, '{duels,metrics}', (value -> 'duels' -> 'metrics') || '["sales"]'::jsonb)
      where key = 'arena' and jsonb_typeof(value -> 'duels' -> 'metrics') = 'array' and not (value -> 'duels' -> 'metrics') ? 'sales';
    update public.app_settings set value = jsonb_set(value, '{duels,propose_metrics}', (value -> 'duels' -> 'propose_metrics') || '["sales"]'::jsonb)
      where key = 'arena' and jsonb_typeof(value -> 'duels' -> 'propose_metrics') = 'array' and not (value -> 'duels' -> 'propose_metrics') ? 'sales';
    insert into public.app_settings (key, value) values ('arena_duel_sales_added', 'true'::jsonb) on conflict (key) do nothing;
  end if;
end $$;
