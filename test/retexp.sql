-- ทดสอบ v1.33.0: EXP ตีกลับให้ครั้งเดียวต่อเดือน ณ วันตัดรอบ (รันหลัง retdaily.sql)
\set ON_ERROR_STOP 1
create or replace function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claim.sub', u, false) $$;
select set_config('request.headers', '{}', false);
do $$
declare old date := (date_trunc('month', current_date) - interval '3 month')::date;
        cur date := date_trunc('month', current_date)::date; n int; p int; j jsonb; i int;
begin
  perform set_config('request.jwt.claim.sub', '', false);
  delete from public.bc_returns where month in (old, cur) and employee_id = 'e0000000-0000-0000-0000-000000000003';
  insert into public.bc_returns (month, employee_id, orders, returned) values
    (old, 'e0000000-0000-0000-0000-000000000003', 50, 1),
    (cur, 'e0000000-0000-0000-0000-000000000003', 50, 1);
  delete from public.game_returns_settled where month = old;
  delete from public.exp_ledger where kind = 'returns' and employee_id = 'e0000000-0000-0000-0000-000000000003';
  -- คำนวณรายวันต้องไม่สร้าง EXP ตีกลับอีกแล้ว
  perform public.game_compute_month(cur);
  if exists (select 1 from public.exp_ledger where kind = 'returns' and ref = to_char(cur, 'YYYY-MM')) then
    raise exception 'FAIL compute_month ยังให้ EXP ตีกลับ'; end if;
  n := public.game_settle_returns();
  if n < 1 then raise exception 'FAIL ไม่ตัดรอบเดือนเก่า'; end if;
  select points into p from public.exp_ledger where kind = 'returns' and ref = to_char(old, 'YYYY-MM')
    and employee_id = 'e0000000-0000-0000-0000-000000000003';
  if p is distinct from 400 then raise exception 'FAIL EXP เดือนเก่า % (คาด 400)', p; end if;
  if exists (select 1 from public.game_returns_settled where month = cur) then raise exception 'FAIL เดือนนี้ถูกตัดรอบแล้ว'; end if;
  -- เรียกซ้ำต้องไม่เปลี่ยนแปลง แม้ตัวเลขเดือนเก่าเปลี่ยน
  update public.bc_returns set returned = 20 where month = old and employee_id = 'e0000000-0000-0000-0000-000000000003';
  if public.game_settle_returns() <> 0 then raise exception 'FAIL ตัดรอบซ้ำ'; end if;
  select points into p from public.exp_ledger where kind = 'returns' and ref = to_char(old, 'YYYY-MM')
    and employee_id = 'e0000000-0000-0000-0000-000000000003';
  if p <> 400 then raise exception 'FAIL EXP เดือนที่ตัดรอบแล้วเปลี่ยน %', p; end if;
  -- พนักงานเห็นเดือนนี้เป็น "รอตัดรอบ"
  perform set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-000000000003', false);
  j := public.my_game() -> 'returns_pending';
  if not exists (select 1 from jsonb_array_elements(j) x where (x ->> 'month')::date = cur
                 and (x ->> 'settle_on')::date = public._returns_cutoff(cur)) then
    raise exception 'FAIL ไม่เห็นเดือนรอตัดรอบ %', j; end if;
  -- นำเข้ารายวันเต็มเดือนเก่า: นับเฉพาะตีกลับที่ใบ SR ลงวันที่ก่อนวันตัดรอบ (2 จาก 4) = 4% = +400 · นำเข้าซ้ำได้ผลเท่าเดิม
  perform set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-000000000001', false);
  for i in 1..2 loop
    j := public.returns_daily_import(old, (old + interval '1 month - 1 day')::date,
      jsonb_build_array(jsonb_build_object('emp_code', 'CTLS_0002', 'd', old + 3, 'sold_orders', 50, 'sold_amount', 50000, 'returned_orders', 4, 'returned_amount', 4000)),
      jsonb_build_array(jsonb_build_object('emp_code', 'CTLS_0002', 'd', old + 3, 'rd', old + 12, 'orders', 1, 'amount', 1000),
                        jsonb_build_object('emp_code', 'CTLS_0002', 'd', old + 3, 'rd', (old + interval '2 month - 1 day')::date, 'orders', 1, 'amount', 1000),
                        jsonb_build_object('emp_code', 'CTLS_0002', 'd', old + 3, 'rd', (old + interval '2 month')::date, 'orders', 1, 'amount', 1000),
                        jsonb_build_object('emp_code', 'CTLS_0002', 'd', old + 3, 'rd', null, 'orders', 1, 'amount', 1000)));
    select points into p from public.exp_ledger where kind = 'returns' and ref = to_char(old, 'YYYY-MM')
      and employee_id = 'e0000000-0000-0000-0000-000000000003';
    if p is distinct from 400 then raise exception 'FAIL EXP จากวันที่ใบ SR รอบ % = % (คาด 400)', i, p; end if;
  end loop;
  if (select returned from public.bc_returns where month = old and employee_id = 'e0000000-0000-0000-0000-000000000003') <> 4 then
    raise exception 'FAIL รายเดือนต้องนับตีกลับทั้งหมด 4'; end if;
  raise notice 'OK returns EXP: settles once at cut-off (%), by SR return date, re-import same result, compute_month no longer awards, pending shown', public._returns_cutoff(cur);
end $$;
