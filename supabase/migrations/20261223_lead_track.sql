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
