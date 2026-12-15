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

comment on table public.daily_targets is 'เลิกใช้ (2026-12-15) — เป้าย้ายไป sales_targets แล้ว เก็บไว้เป็นประวัติเท่านั้น';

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
