-- ทดสอบ v1.32.0: วิเคราะห์ยอดขายจากชีต (รันหลัง leadprod.sql)
\set ON_ERROR_STOP 1
create or replace function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claim.sub', u, false) $$;
create or replace function pg_temp.fails(q text, expect text) returns void language plpgsql as $$
begin execute q; raise exception 'FAIL ควรถูกปฏิเสธ: %', q;
exception when others then if sqlerrm like 'FAIL%' then raise; end if;
  if sqlerrm not like '%' || expect || '%' then raise exception 'FAIL ข้อความผิด "%" (คาด "%")', sqlerrm, expect; end if; end; $$;
select set_config('request.headers', '{}', false);
insert into public.tls_daily (work_date, emp_code, employee_id, team, sales, orders, answered, leads_called, contactable, talk_hours)
select current_date - 40 - g, e.emp_code, e.id, e.team, 1000 + g * 100 + (case when e.id = 'e0000000-0000-0000-0000-000000000003' then 500 else 0 end), 3 + g % 3, 20, 40, 25, 2.5
from generate_series(0, 9) g cross join public.employees e where e.id in ('e0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000004')
on conflict (work_date, emp_code) do nothing;
insert into public.roster (work_date, employee_id, leave_code) values (current_date - 45, 'e0000000-0000-0000-0000-000000000003', 'SL'), (current_date - 44, 'e0000000-0000-0000-0000-000000000004', 'PH')
  on conflict do nothing;
insert into public.bc_returns (month, employee_id, orders, returned) values (date_trunc('month', current_date - 40)::date, 'e0000000-0000-0000-0000-000000000003', 50, 4)
  on conflict do nothing;
do $$
declare j jsonb;
begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  j := public.sales_analytics(current_date - 50, current_date - 40, 'A', 'e0000000-0000-0000-0000-000000000004');
  if j ->> 'scope' <> 'me' or (j ->> 'people_n')::int <> 1 then raise exception 'FAIL staff forced own %', j ->> 'scope'; end if;
  if exists (select 1 from jsonb_array_elements(j -> 'cells') c where c ->> 'e' <> 'e0000000-0000-0000-0000-000000000003') then raise exception 'FAIL staff sees others'; end if;
  if jsonb_array_length(j -> 'people') <> 0 or jsonb_array_length(j -> 'returns_people') <> 0 then raise exception 'FAIL staff people'; end if;
  if (j -> 'team_cmp') ? 'sales' or (j -> 'team_cmp' ->> 'n') is null then raise exception 'FAIL team_cmp %', j -> 'team_cmp'; end if;
  if (select sum((x ->> 'leave')::int) from jsonb_array_elements(j -> 'days') x) <> 1 then raise exception 'FAIL leave'; end if;
  if (j -> 'returns' -> 0 ->> 'returned')::int <> 4 then raise exception 'FAIL returns %', j -> 'returns'; end if;
  if jsonb_array_length(j -> 'days') <> 11 then raise exception 'FAIL days'; end if;
  perform pg_temp.fails($q$select public.sales_analytics(current_date - 500, current_date)$q$, 'ช่วงวันที่');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
  j := public.sales_analytics(current_date - 50, current_date - 40, null, null);
  if j ->> 'scope' <> 'team' or (j ->> 'people_n')::int < 2 or jsonb_array_length(j -> 'people') < 2 then raise exception 'FAIL team %', j ->> 'people_n'; end if;
  if not (select bool_or((x ->> 'ph')::boolean) from jsonb_array_elements(j -> 'days') x) then raise exception 'FAIL ph'; end if;
  j := public.sales_analytics(current_date - 50, current_date - 40, null, 'e0000000-0000-0000-0000-000000000004');
  if j ->> 'scope' <> 'person' or (j ->> 'people_n')::int <> 1 then raise exception 'FAIL person'; end if;
  raise notice 'OK sales analytics: staff own only (no baht of others), team/person for sup, leave/PH by day, returns, commission';
end $$;
