-- ทดสอบ v1.33.0: ตีกลับรายวันจาก BC (รันหลัง salesan.sql)
\set ON_ERROR_STOP 1
create or replace function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claim.sub', u, false) $$;
create or replace function pg_temp.fails(q text, expect text) returns void language plpgsql as $$
begin execute q; raise exception 'FAIL ควรถูกปฏิเสธ: %', q;
exception when others then if sqlerrm like 'FAIL%' then raise; end if;
  if sqlerrm not like '%' || expect || '%' then raise exception 'FAIL ข้อความผิด "%" (คาด "%")', sqlerrm, expect; end if; end; $$;
select set_config('request.headers', '{}', false);
do $$
declare j jsonb; rows jsonb := '[{"emp_code":"CTLS_0002","d":"2026-07-01","sold_orders":10,"sold_amount":10000,"returned_orders":2,"returned_amount":1800},
  {"emp_code":"ctls_0002","d":"2026-07-02","sold_orders":8,"sold_amount":9000,"returned_orders":0,"returned_amount":0},
  {"emp_code":"CTLS_0005","d":"2026-07-01","sold_orders":5,"sold_amount":4000,"returned_orders":1,"returned_amount":700,"pending_orders":2,"pending_amount":300,"cancelled_orders":1,"cancelled_amount":50},
  {"emp_code":"XX_9","d":"2026-07-01","sold_orders":1,"sold_amount":1,"returned_orders":0,"returned_amount":0},
  {"emp_code":"CTLS_0005","d":"2026-08-01","sold_orders":99,"sold_amount":1,"returned_orders":0,"returned_amount":0}]';
begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  perform pg_temp.fails(format('select public.returns_daily_import(%L, %L, %L)', '2026-07-01', '2026-07-31', rows), 'ไม่มีสิทธิ์');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  j := public.returns_daily_import('2026-07-01', '2026-07-31', rows);
  if (j ->> 'saved')::int <> 3 or j -> 'unknown' <> '["XX_9"]' then raise exception 'FAIL import %', j; end if;
  if (select orders || '/' || returned from public.bc_returns where month = '2026-07-01' and employee_id = 'e0000000-0000-0000-0000-000000000003') <> '18/2' then raise exception 'FAIL monthly sync'; end if;
  -- นำเข้าซ้ำ = แทนที่ช่วงนั้น
  j := public.returns_daily_import('2026-07-01', '2026-07-01', '[{"emp_code":"CTLS_0002","d":"2026-07-01","sold_orders":4,"sold_amount":4000,"returned_orders":1,"returned_amount":900}]');
  if (select sold_orders from public.bc_return_daily where order_date = '2026-07-01' and employee_id = 'e0000000-0000-0000-0000-000000000003') <> 4 then raise exception 'FAIL replace'; end if;
  -- แทนที่เฉพาะทีมที่อยู่ในไฟล์ (ทีม C) · ทีม A วันเดียวกันต้องยังอยู่
  if not exists (select 1 from public.bc_return_daily where order_date = '2026-07-01' and employee_id = 'e0000000-0000-0000-0000-000000000004') then raise exception 'FAIL other team wiped'; end if;
  if j -> 'teams' <> '["C"]' then raise exception 'FAIL teams %', j; end if;
  if (select orders from public.bc_returns where month = '2026-07-01' and employee_id = 'e0000000-0000-0000-0000-000000000003') <> 12 then raise exception 'FAIL resync'; end if;
  -- นำเข้าไม่ครบเดือน: ข้อมูลรายเดือนเดิมต้องไม่ถูกทับ
  insert into public.bc_returns (month, employee_id, orders, returned) values ('2026-08-01', 'e0000000-0000-0000-0000-000000000003', 300, 21)
    on conflict (month, employee_id) do update set orders = 300, returned = 21;
  j := public.returns_daily_import('2026-08-01', '2026-08-07', '[{"emp_code":"CTLS_0002","d":"2026-08-03","sold_orders":7,"sold_amount":7000,"returned_orders":1,"returned_amount":500}]');
  if j -> 'months_synced' <> '[]' or (select orders from public.bc_returns where month = '2026-08-01' and employee_id = 'e0000000-0000-0000-0000-000000000003') <> 300 then raise exception 'FAIL partial month overwrote monthly %', j; end if;
  perform public.returns_daily_import('2026-07-01', '2026-07-31', rows);
  j := public.returns_daily_stats('2026-07-01', '2026-07-31');
  if j ->> 'scope' <> 'team' or jsonb_array_length(j -> 'people') < 2 or (select sum((x ->> 'ret')::int) from jsonb_array_elements(j -> 'days') x) <> 3 then raise exception 'FAIL admin stats %', j; end if;
  if (select sum((x ->> 'pend')::int) from jsonb_array_elements(j -> 'days') x) <> 2 or (select sum((x ->> 'canc_amt')::numeric) from jsonb_array_elements(j -> 'days') x) <> 50 then raise exception 'FAIL pending/cancelled %', j -> 'days'; end if;
  if jsonb_array_length(j -> 'matrix') <> 3 or (j -> 'people' -> 0 ->> 'emp_code') is null then raise exception 'FAIL matrix %', j -> 'matrix'; end if;
  if (select (x ->> 'co')::int || '/' || (x ->> 'ca')::numeric::int || '/' || (x ->> 'po')::int from jsonb_array_elements(j -> 'matrix') x where (x ->> 'co')::int > 0) <> '1/50/2' then raise exception 'FAIL matrix status %', j -> 'matrix'; end if;
  if (select sum((x ->> 'canc')::int) from jsonb_array_elements(j -> 'people') x) <> 1 or (select sum((x ->> 'canc_amt')::numeric) from jsonb_array_elements(j -> 'people') x) <> 50 then raise exception 'FAIL people canc %', j -> 'people'; end if;
  -- วันที่มีแต่ยกเลิก ต้องอยู่ในตาราง (สถานะออเดอร์)
  perform public.returns_daily_import('2026-07-05', '2026-07-05', '[{"emp_code":"CTLS_0002","d":"2026-07-05","sold_orders":0,"sold_amount":0,"returned_orders":0,"returned_amount":0,"cancelled_orders":2,"cancelled_amount":900}]');
  j := public.returns_daily_stats('2026-07-01', '2026-07-31');
  if not exists (select 1 from jsonb_array_elements(j -> 'matrix') x where x ->> 'd' = '2026-07-05' and (x ->> 'co')::int = 2) then raise exception 'FAIL cancel-only day %', j -> 'matrix'; end if;
  -- พนักงาน: ของตัวเองเท่านั้น ไม่มียอดเงินคนอื่น
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  j := public.returns_daily_stats('2026-07-01', '2026-07-31', null, 'e0000000-0000-0000-0000-000000000004');
  if j ->> 'scope' <> 'me' or jsonb_array_length(j -> 'people') <> 0 or jsonb_array_length(j -> 'matrix') <> 0 or (select sum((x ->> 'sold')::int) from jsonb_array_elements(j -> 'days') x) <> 18 then raise exception 'FAIL staff stats %', j; end if;
  if (j -> 'team_cmp') ? 'sold_amt' or (j -> 'team_cmp') ? 'rate_amt' is not true or (j -> 'team_cmp' ->> 'n') is null then raise exception 'FAIL team_cmp %', j -> 'team_cmp'; end if;
  raise notice 'OK returns daily: import/replace by team/monthly sync only full months, matrix admin only, staff own only, team rate no baht';
end $$;
