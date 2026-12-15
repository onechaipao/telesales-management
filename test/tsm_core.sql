-- ทดสอบ migration 20261215_tsm_core บนฐานข้อมูลที่มีข้อมูลแบบระบบจริง (รันหลัง auth_stub.sql + schema เดิม)
\set ON_ERROR_STOP 1
insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111', 'sup@x.com') on conflict do nothing;
insert into public.employees (emp_code, nickname, team, status) values
  ('CTLS_0001', 'ปิคนิค', 'C', 'ทำงานอยู่'), ('CTLS_0002', 'ดา', 'C', 'ทำงานอยู่'), ('ATLS_0001', 'เอื้อง', 'A', 'ทำงานอยู่');
insert into public.import_batches (id, kind, file_name, status) values ('00000000-0000-0000-0000-0000000000b0', 'runrat', 'old', 'done');
-- ข้อมูลเดิม 1–11 ธ.ค. ทุกคน ยอดวันละ 1000 (วันที่ 11 คือวันที่หายไปจากชีตภายหลัง)
insert into public.tls_daily (batch_id, work_date, emp_code, employee_id, team, sales, orders, answered)
select '00000000-0000-0000-0000-0000000000b0', d::date, e.emp_code, e.id, e.team, 1000, 2, 10
from generate_series('2026-12-01'::date, '2026-12-11', '1 day') d, public.employees e;
-- เป้าแบบเดิม: ตั้ง 243,750 แล้วกระจายตามวันทำงาน 27 วัน (ทีม C)
insert into public.daily_targets (work_date, employee_id, target, source)
select d::date, e.id, case when d::date = '2026-12-27' then 243750 - 9027 * 26 else 9027 end, 'manual'
from generate_series('2026-12-01'::date, '2026-12-27', '1 day') d, public.employees e where e.team = 'C';

\i ../supabase/migrations/20261215_tsm_core.sql
\i ../supabase/migrations/20261215_tsm_core.sql

set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false) \g /dev/null

do $$ declare r record; b1 uuid; b2 uuid; res jsonb; n int; s numeric;
begin
  -- เป้าย้ายมาครบ
  select sales into s from public.sales_targets t join public.employees e on e.id = t.employee_id where e.emp_code = 'CTLS_0001' and month = '2026-12-01';
  if s <> 243750 then raise exception 'FAIL target migrated %', s; end if;
  select * into r from public.tsm_targets('2026-12-01') where emp_code = 'CTLS_0001';
  if r.per_day <> 7862.90 or r.days_elapsed <> 11 or r.target_to_date <> 86491.94 or r.sales_to_date <> 11000 then raise exception 'FAIL tsm_targets %', row_to_json(r); end if;
  if (select target_month from public.tsm_targets('2026-12-01') where emp_code = 'ATLS_0001') is not null then raise exception 'FAIL A has no target'; end if;
  select count(*) into n from public.tsm_daily_targets('2026-12-01', '2026-12-31');
  if n <> 62 then raise exception 'FAIL daily target rows % (2 คน × 31 วัน รวมวันหยุด)', n; end if;
  raise notice 'OK targets: per_day % to_date %', r.per_day, r.target_to_date;

  -- รอบ 1: ชีตไม่มีวันที่ 11 · แก้ยอด 1 แถว · เพิ่มวันที่ 12 · ไม่ลบแถวที่หาย
  insert into public.import_batches (kind, file_name, date_from, date_to) values ('runrat', 'Runrat', '2026-12-01', '2026-12-12') returning id into b1;
  insert into public.tls_staging (batch_id, work_date, emp_code, employee_id, team, sales, orders, answered)
  select b1, t.work_date, t.emp_code, t.employee_id, t.team, case when t.work_date = '2026-12-05' and t.emp_code = 'CTLS_0001' then 5000 else t.sales end, t.orders, t.answered
  from public.tls_daily t where t.work_date <= '2026-12-10';
  insert into public.tls_staging (batch_id, work_date, emp_code, employee_id, team, sales, orders, answered)
  select b1, '2026-12-12', e.emp_code, e.id, e.team, 2000, 3, 9 from public.employees e;
  res := public.runrat_commit(b1, '2026-12-01', '2026-12-31', false);
  if res <> '{"deleted": 0, "inserted": 3, "updated": 1, "unchanged": 29}'::jsonb then raise exception 'FAIL commit1 %', res; end if;
  if (select count(*) from public.tls_daily where work_date = '2026-12-11') <> 3 then raise exception 'FAIL keep missing'; end if;
  if exists (select 1 from public.tls_staging) then raise exception 'FAIL staging not cleared'; end if;
  raise notice 'OK commit1 %', res;

  -- รอบ 2: เหมือนเดิมแต่เลือกลบแถวที่หายไปจากชีต · แถวที่ "ข้าม" (keep) ต้องไม่ถูกลบ
  insert into public.import_batches (kind, file_name, date_from, date_to) values ('runrat', 'Runrat', '2026-12-01', '2026-12-12') returning id into b2;
  insert into public.tls_staging (batch_id, work_date, emp_code, action, employee_id, team, sales, orders, answered)
  select b2, t.work_date, t.emp_code, case when t.work_date = '2026-12-12' and t.emp_code = 'ATLS_0001' then 'keep' else 'upsert' end, t.employee_id, t.team, t.sales, t.orders, t.answered
  from public.tls_daily t where t.work_date <> '2026-12-11';
  res := public.runrat_commit(b2, '2026-12-01', '2026-12-31', true);
  if (res->>'deleted')::int <> 3 or (res->>'inserted')::int <> 0 or (res->>'updated')::int <> 0 then raise exception 'FAIL commit2 %', res; end if;
  if (select count(*) from public.tls_daily where work_date = '2026-12-11') <> 0 then raise exception 'FAIL delete missing'; end if;
  if (select count(*) from public.tls_daily where work_date = '2026-12-12') <> 3 then raise exception 'FAIL keep row deleted'; end if;
  raise notice 'OK commit2 %', res;

  -- ย้อนรอบเก่าไม่ได้ ต้องย้อนรอบล่าสุดก่อน
  begin perform public.runrat_rollback(b1); raise exception 'FAIL rollback older';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
  perform public.runrat_rollback(b2);
  if (select count(*) from public.tls_daily where work_date = '2026-12-11') <> 3 then raise exception 'FAIL rollback2 restore'; end if;
  perform public.runrat_rollback(b1);
  if (select count(*) from public.tls_daily where work_date = '2026-12-12') <> 0 then raise exception 'FAIL rollback1 inserts'; end if;
  if (select sales from public.tls_daily where work_date = '2026-12-05' and emp_code = 'CTLS_0001') <> 1000 then raise exception 'FAIL rollback1 update'; end if;
  if (select count(*) from public.tls_daily) <> 33 then raise exception 'FAIL row count after rollbacks'; end if;
  raise notice 'OK rollback both rounds';

  -- ค่าคอมคิดจากยอด Runrat
  select sales, data_to into r from public.commission_report('2026-12-01') where emp_code = 'CTLS_0001';
  if r.sales <> 11000 or r.data_to <> '2026-12-11' then raise exception 'FAIL commission %', row_to_json(r); end if;
  raise notice 'OK commission from Runrat %', r.sales;
end $$;

-- 20261216: รอบนำเข้าที่ค้าง ติดสถานะ failed (ไม่ลบประวัติ) และล้างแถวพัก
reset role;
\i ../supabase/migrations/20261216_import_failed.sql
\i ../supabase/migrations/20261216_import_failed.sql
insert into public.import_batches (id, kind, file_name, status, created_at) values
  ('00000000-0000-0000-0000-0000000000f1', 'runrat', 'stuck', 'loading', now() - interval '2 hours'),
  ('00000000-0000-0000-0000-0000000000f2', 'runrat', 'fresh', 'loading', now());
insert into public.tls_staging (batch_id, action, work_date, emp_code) values ('00000000-0000-0000-0000-0000000000f1', 'upsert', '2026-12-01', 'CTLS_0001');
set role authenticated;
do $$ declare n int;
begin
  n := public.runrat_mark_failed(null, null);
  if n <> 1 then raise exception 'FAIL mark stale %', n; end if;
  if (select status from public.import_batches where id = '00000000-0000-0000-0000-0000000000f1') <> 'failed' then raise exception 'FAIL status'; end if;
  if (select status from public.import_batches where id = '00000000-0000-0000-0000-0000000000f2') <> 'loading' then raise exception 'FAIL fresh touched'; end if;
  if exists (select 1 from public.tls_staging where batch_id = '00000000-0000-0000-0000-0000000000f1') then raise exception 'FAIL staging kept'; end if;
  raise notice 'OK stale batch marked failed, history kept';
end $$;

-- 20261217: คาดการณ์สิ้นเดือน เมื่อยังไม่ลงตารางวันหยุดวันที่เหลือ
reset role;
\i ../supabase/migrations/20261217_projection.sql
set role authenticated;
do $$ declare r record;
begin
  -- CTLS_0001: ข้อมูล 1–11 ธ.ค. ทำงานทุกวัน วันละ 1000 · ยังไม่มีตารางวันที่ 12–31 (20 วัน) → คาดการณ์ 11000 + 1000 × 20
  select * into r from public.tsm_targets('2026-12-01') where emp_code = 'CTLS_0001';
  if r.work_days_left <> 20 or r.projected_sales <> 31000 then raise exception 'FAIL projection %', row_to_json(r); end if;
  raise notice 'OK projection without roster: left % projected %', r.work_days_left, r.projected_sales;
end $$;
