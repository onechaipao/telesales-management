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
