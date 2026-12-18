-- ทดสอบ v1.33.2: ทุกหน้าที่แสดงตีกลับเห็นข้อมูลรายวันของเดือนที่ยังไม่จบ (รันหลัง retexp.sql)
\set ON_ERROR_STOP 1
select set_config('request.headers', '{}', false);
do $$
declare m date := date_trunc('month', current_date)::date; j jsonb; old date := (date_trunc('month', current_date) - interval '5 month')::date;
begin
  perform set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-000000000001', false);
  -- เดือนเก่าที่มีแค่ข้อมูลรายเดือนแบบเดิม ต้องยังแสดง
  insert into public.bc_returns (month, employee_id, orders, returned) values (old, 'e0000000-0000-0000-0000-000000000003', 33, 3)
  on conflict (month, employee_id) do update set orders = 33, returned = 3;
  delete from public.bc_return_daily_cover where order_date between old and (old + interval '1 month - 1 day')::date;
  -- นำเข้ารายวันเดือนนี้แค่บางวัน (เดือนยังไม่จบ)
  perform public.returns_daily_import(m, m + 1,
    jsonb_build_array(jsonb_build_object('emp_code', 'CTLS_0002', 'd', m + 1, 'sold_orders', 40, 'sold_amount', 40000, 'returned_orders', 6, 'returned_amount', 5000)),
    jsonb_build_array(jsonb_build_object('emp_code', 'CTLS_0002', 'd', m + 1, 'rd', null, 'orders', 6, 'amount', 5000)));
  j := public.sales_analytics(m, current_date);
  if not exists (select 1 from jsonb_array_elements(j -> 'returns') x where (x ->> 'm')::date = m and (x ->> 'returned')::int >= 6) then raise exception 'FAIL วิเคราะห์ยอดขาย: ไม่มีตีกลับเดือนนี้ %', j -> 'returns'; end if;
  if not exists (select 1 from jsonb_array_elements(j -> 'returns_people') x where x ->> 'employee_id' = 'e0000000-0000-0000-0000-000000000003' and (x ->> 'returned')::int = 6) then raise exception 'FAIL วิเคราะห์ยอดขาย รายคน'; end if;
  j := public.sales_analytics(old, current_date);
  if not exists (select 1 from jsonb_array_elements(j -> 'returns') x where (x ->> 'm')::date = old) then raise exception 'FAIL เดือนเก่าแบบรายเดือนหาย'; end if;
  if (select return_rate from public.arena_board('month', current_date) x where emp_code = 'CTLS_0002') is distinct from 15.0 then raise exception 'FAIL สนามแข่ง: อัตราตีกลับ'; end if;
  if (public._lead_stats(array['e0000000-0000-0000-0000-000000000003'::uuid], m, current_date) ->> 'return_rate') is null
     and not jsonb_path_exists(public._lead_stats(array['e0000000-0000-0000-0000-000000000003'::uuid], m, current_date), '$.** ? (@.return_rate != null)') then raise exception 'FAIL สถิติลีด: อัตราตีกลับ'; end if;
  perform set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-000000000003', false);
  if (select return_rate from public.my_leaderboard('month', current_date) x where emp_code = 'CTLS_0002') is distinct from 15.0 then raise exception 'FAIL กระดานพนักงาน: อัตราตีกลับ'; end if;
  if not exists (select 1 from jsonb_array_elements(public.my_game() -> 'returns_pending') x where (x ->> 'month')::date = m and (x ->> 'returned')::int = 6) then raise exception 'FAIL EXP รอตัดรอบเดือนนี้'; end if;
  if (public.returns_daily_stats(m, current_date, null, null) -> 'days') = '[]'::jsonb then raise exception 'FAIL ตีกลับรายวัน'; end if;
  begin perform 1 from public.v_returns_month limit 1; exception when others then null; end;
  if has_table_privilege('authenticated', 'public.v_returns_month', 'select') then raise exception 'FAIL v_returns_month เปิดให้อ่านตรง'; end if;
  raise notice 'OK returns everywhere: partial month daily shows in sales analytics/team+people, arena, leaderboard, lead stats, EXP pending, daily; old monthly kept';
end $$;
