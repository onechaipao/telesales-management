-- ทดสอบดูในมุมมองพนักงาน (รันหลัง leads.sql) · จำลอง header ด้วย request.headers
\set ON_ERROR_STOP 1
create or replace function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claim.sub', u, false) $$;
create or replace function pg_temp.view_as(e text) returns void language sql as $$ select set_config('request.headers', case when e is null then '{}' else json_build_object('x-view-as', e)::text end, false) $$;
create or replace function pg_temp.fails(q text, expect text) returns void language plpgsql as $$
begin execute q; raise exception 'FAIL ควรถูกปฏิเสธ: %', q;
exception when others then
  if sqlerrm like 'FAIL%' then raise; end if;
  if sqlerrm not like '%' || expect || '%' then raise exception 'FAIL ข้อความผิด "%" (คาด "%")', sqlerrm, expect; end if;
end; $$;
do $$ declare da uuid; ann uuid; begin
  select employee_id into da from public.profiles where id = 'a0000000-0000-0000-0000-000000000003';
  select employee_id into ann from public.profiles where id = 'a0000000-0000-0000-0000-000000000006'; -- เอื้อง ทีม A
  perform set_config('t.da', da::text, false); perform set_config('t.ann', ann::text, false);
  -- ซุป: ดูได้เฉพาะทีมของดา
  update public.roles set permissions = permissions || jsonb_build_object('viewAsStaff', true, 'viewAsTeams', jsonb_build_array((select team from public.employees where id = da)))
  where code = 'SUP';
end $$;
set role authenticated;
do $$ declare da uuid := current_setting('t.da')::uuid; ann uuid := current_setting('t.ann')::uuid; me uuid; aud text; begin
  -- ผู้ดูแล ไม่ส่ง header = ไม่ใช่พนักงาน
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001'); perform pg_temp.view_as(null);
  if public.my_employee() is not null then raise exception 'FAIL admin without header'; end if;
  -- ผู้ดูแล ดูแทนดา (ธุรกรรม read only แบบที่ PostgREST ทำกับฟังก์ชัน stable)
  perform pg_temp.view_as(da::text);
  set transaction read only;
  me := public.my_employee();
  if me is distinct from da then raise exception 'FAIL view as da: %', me; end if;
  aud := public.lead_audience();
  if aud not like 'team:%' then raise exception 'FAIL audience %', aud; end if;
  if (select must_change_password from public.my_info()) then raise exception 'FAIL my_info forced'; end if;
  perform count(*) from public.my_leads('all');
end $$;
do $$ declare da uuid := current_setting('t.da')::uuid; begin
  -- ธุรกรรมที่แก้ข้อมูลได้ = ถูกปฏิเสธ
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001'); perform pg_temp.view_as(da::text);
  perform pg_temp.fails($q$select public.my_employee()$q$, 'ดูได้อย่างเดียว');
  perform pg_temp.fails($q$select public.lead_update_round(gen_random_uuid(), '{}'::jsonb)$q$, 'ดูได้อย่างเดียว');
  -- พนักงานส่ง header มาเอง = ไม่มีสิทธิ์
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000004');
  perform pg_temp.fails($q$select public.my_employee()$q$, 'ไม่มีสิทธิ์ดูในมุมมองพนักงาน');
  -- ผู้บริหาร (ไม่มีสิทธิ์) = ไม่ได้
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000005');
  perform pg_temp.fails($q$select public.view_as_start('$q$ || da || $q$')$q$, 'ไม่มีสิทธิ์ดูในมุมมองพนักงาน');
  -- ซุป ดูดาได้ และบันทึกการดูไว้
  perform pg_temp.view_as(null); perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
  perform public.view_as_start(da);
end $$;
do $$ declare ann uuid := current_setting('t.ann')::uuid; da uuid := current_setting('t.da')::uuid; begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
  perform pg_temp.fails($q$select public.view_as_start('$q$ || ann || $q$')$q$, 'ไม่มีสิทธิ์ดูพนักงานทีม A');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  if (select count(*) from public.view_as_log where employee_id = da) <> 1 then raise exception 'FAIL log'; end if;
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
  perform pg_temp.fails($q$select 1/count(*) from public.view_as_log$q$, 'division by zero'); -- ซุปไม่เห็นบันทึก
  raise notice 'OK view as staff: read only, permission + team scope, staff cannot spoof, logged';
end $$;
reset role;
