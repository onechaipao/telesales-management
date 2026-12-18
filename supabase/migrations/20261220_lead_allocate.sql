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
