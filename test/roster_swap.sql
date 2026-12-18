-- สลับวันหยุด: แบบสลับวันของตัวเอง (move) + ข้อความเมื่อยังไม่มีตาราง + รหัส EXOFF/WO
\set ON_ERROR_STOP 1
create or replace function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claim.sub', u, false) $$;
create or replace function pg_temp.fails(q text, expect text) returns void language plpgsql as $$
begin execute q; raise exception 'FAIL ควรถูกปฏิเสธ: %', q;
exception when others then
  if sqlerrm like 'FAIL%' then raise; end if;
  if sqlerrm not like '%' || expect || '%' then raise exception 'FAIL ข้อความผิด "%" (คาด "%")', sqlerrm, expect; end if;
end; $$;
select set_config('request.headers', '{}', false);
do $$ begin
  if not exists (select 1 from public.leave_types where code = 'EXOFF' and is_day_off) or not exists (select 1 from public.shift_types where code = 'WO') then raise exception 'FAIL codes'; end if;
end $$;
delete from public.roster where employee_id = 'e0000000-0000-0000-0000-000000000003' and work_date between current_date + 40 and current_date + 45;
insert into public.roster (work_date, employee_id, shift_code, leave_code) values
  (current_date + 40, 'e0000000-0000-0000-0000-000000000003', null, 'EXOFF'),
  (current_date + 41, 'e0000000-0000-0000-0000-000000000003', 'D', null);
set role authenticated;
do $$ declare rid uuid; a record; b record; begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  perform pg_temp.fails(format($q$select public.submit_request('move', '%s', '%s', null, null, '%s', 'x')$q$, current_date + 40, current_date + 40, current_date + 44), 'ยังไม่มีตารางวันหยุด');
  perform pg_temp.fails(format($q$select public.submit_request('move', '%s', '%s', null, null, '%s', 'x')$q$, current_date + 41, current_date + 41, current_date + 40), 'วันแรกต้องเป็นวันหยุด');
  rid := public.submit_request('move', current_date + 40, current_date + 40, null, null, current_date + 41, 'ติดธุระ');
  perform pg_temp.fails(format($q$select public.submit_request('move', '%s', '%s', null, null, '%s', 'x')$q$, current_date + 40, current_date + 40, current_date + 41), 'รออนุมัติอยู่แล้ว');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  perform public.decide_request(rid, true, null);
  perform set_config('t.rid', rid::text, false);
end $$;
reset role;
do $$ declare a record; b record; begin
  select * into a from public.roster where employee_id = 'e0000000-0000-0000-0000-000000000003' and work_date = current_date + 40;
  select * into b from public.roster where employee_id = 'e0000000-0000-0000-0000-000000000003' and work_date = current_date + 41;
  if a.shift_code is distinct from 'D' or b.leave_code is distinct from 'EXOFF' then raise exception 'FAIL move not applied % %', row_to_json(a), row_to_json(b); end if;
  if (select status from public.staff_requests where id = current_setting('t.rid')::uuid) <> 'approved' then raise exception 'FAIL status'; end if;
  raise notice 'OK roster swap: move own day off (no partner), no-roster message, EXOFF/WO codes';
end $$;
