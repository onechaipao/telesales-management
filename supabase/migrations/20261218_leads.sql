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
