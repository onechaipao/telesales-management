-- ทดสอบระบบแบ่งลีด เฟส 1 (รันหลังติดตั้ง schema.sql ทั้งไฟล์)
\set ON_ERROR_STOP 1
insert into public.user_invites (email, display_name, role) values
  ('admin@x.com', 'ผู้ดูแล', 'ADMIN'), ('sup@x.com', 'ซุป', 'SUP'), ('da@x.com', 'ดา', 'STAFF'), ('ann@x.com', 'แอน', 'STAFF'),
  ('mgr@x.com', 'ผู้บริหาร', 'MGR'), ('aung@x.com', 'เอื้อง', 'STAFF') on conflict do nothing;
insert into auth.users (id, email) values
  ('a0000000-0000-0000-0000-000000000001', 'admin@x.com'), ('a0000000-0000-0000-0000-000000000002', 'sup@x.com'),
  ('a0000000-0000-0000-0000-000000000003', 'da@x.com'), ('a0000000-0000-0000-0000-000000000004', 'ann@x.com'),
  ('a0000000-0000-0000-0000-000000000005', 'mgr@x.com'), ('a0000000-0000-0000-0000-000000000006', 'aung@x.com') on conflict do nothing;
insert into public.employees (id, emp_code, nickname, team, status) values
  ('e0000000-0000-0000-0000-000000000003', 'CTLS_0002', 'ดา', 'C', 'ทำงานอยู่'), ('e0000000-0000-0000-0000-000000000004', 'CTLS_0005', 'แอน', 'C', 'ทำงานอยู่'),
  ('e0000000-0000-0000-0000-000000000006', 'ATLS_0001', 'เอื้อง', 'A', 'ทำงานอยู่') on conflict do nothing;
update public.profiles p set employee_id = e.id from public.employees e
where e.emp_code = case p.email when 'da@x.com' then 'CTLS_0002' when 'ann@x.com' then 'CTLS_0005' when 'aung@x.com' then 'ATLS_0001' end;
insert into public.leads (id, order_no, order_date, data) values ('10000000-0000-0000-0000-000000000001', '4306727', '2026-11-02', '{"code":"MR-HB-04-0010","p":"ยาหม่อง"}');
insert into public.lead_rounds (id, lead_id, round_no, team, employee_id, status) values
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 1, 'C', 'e0000000-0000-0000-0000-000000000003', 'assigned');

create or replace function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claim.sub', u, false) $$;
create or replace function pg_temp.fails(q text, expect text) returns void language plpgsql as $$
begin execute q; raise exception 'FAIL ควรถูกปฏิเสธ: %', q;
exception when others then
  if sqlerrm like 'FAIL%' then raise; end if;
  if sqlerrm not like '%' || expect || '%' then raise exception 'FAIL ข้อความผิด "%" (คาด "%")', sqlerrm, expect; end if;
end; $$;

set role authenticated;
do $$ declare res jsonb; n int;
begin
  -- พนักงานทีม C (ดา) · สิทธิ์ตามตาราง
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  if public.lead_audience() <> 'team:C' then raise exception 'FAIL audience %', public.lead_audience(); end if;
  if public.lead_field_access('last') <> 'edit' or public.lead_field_access('pr') <> 'view' or public.lead_field_access('ost') <> 'hide'
     or public.lead_field_access('age') <> 'view' then raise exception 'FAIL access'; end if;
  -- ผลที่ยังไม่ปิดลีด
  res := public.lead_update_round('20000000-0000-0000-0000-000000000001', '{"last":"ไม่รับสาย","gnote":"โทรช่วงเย็น"}');
  if res -> 'round' ->> 'status' <> 'assigned' or res -> 'round' ->> 'outcome' <> 'ไม่รับสาย' then raise exception 'FAIL noans %', res; end if;
  perform pg_temp.fails($q$select public.lead_update_round('20000000-0000-0000-0000-000000000001', '{"pr":500}')$q$, 'ไม่มีสิทธิ์แก้ ราคา');
  perform pg_temp.fails($q$select public.lead_update_round('20000000-0000-0000-0000-000000000001', '{"ost":"รอจัดส่ง"}')$q$, 'ไม่มีสิทธิ์แก้');
  perform pg_temp.fails($q$select public.lead_update_round('20000000-0000-0000-0000-000000000001', '{"last":"ขายได้ไหม"}')$q$, 'ไม่มีในตัวเลือก');
  perform pg_temp.fails($q$select public.lead_update_round('20000000-0000-0000-0000-000000000001', '{"amt":"เจ็ดร้อย"}')$q$, 'ต้องเป็นตัวเลข');
  perform pg_temp.fails($q$select public.lead_update_round('20000000-0000-0000-0000-000000000001', '{"emp":"x"}')$q$, 'แก้จากที่นี่ไม่ได้');
  perform pg_temp.fails($q$select public.lead_update_round('20000000-0000-0000-0000-000000000001', '{"last":"ขายได้-COD"}')$q$, 'ต้องใส่ New Order และยอดขาย');
  -- ขายได้ครบข้อมูล → ปิดลีด · เลขออเดอร์ตัด .0
  res := public.lead_update_round('20000000-0000-0000-0000-000000000001', '{"last":"ขายได้-COD","newo":"4584201.0","amt":"790"}');
  if res -> 'round' ->> 'status' <> 'closed' or res -> 'round' -> 'data' ->> 'newo' <> '4584201' or (res -> 'round' -> 'data' ->> 'amt')::numeric <> 790
     or res -> 'round' -> 'data' ->> 'gnote' <> 'โทรช่วงเย็น' then raise exception 'FAIL sale %', res; end if;
  perform pg_temp.fails($q$select public.lead_update_round('20000000-0000-0000-0000-000000000001', '{"note":"x"}')$q$, 'ไม่ได้อยู่ในมือคุณ');
  -- พนักงานคนอื่น / ทีมอื่น
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000004');
  perform pg_temp.fails($q$select public.lead_update_round('20000000-0000-0000-0000-000000000001', '{"note":"x"}')$q$, 'ไม่ได้อยู่ในมือคุณ');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000006');
  if public.lead_field_access('ost') <> 'edit' or public.lead_field_access('hist') <> 'hide' then raise exception 'FAIL team A access'; end if;
  -- พนักงานอ่านตารางลีดตรงๆ ไม่ได้ · ภายในอ่านได้
  select count(*) into n from public.leads; if n <> 0 then raise exception 'FAIL staff reads leads'; end if;
  perform pg_temp.fails($q$insert into public.leads (order_no) values ('1')$q$, 'permission denied');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000005');
  select count(*) into n from public.leads; if n <> 1 then raise exception 'FAIL mgr reads leads %', n; end if;
  if public.lead_field_access('last') <> 'view' then raise exception 'FAIL mgr view'; end if;
  perform pg_temp.fails($q$update public.lead_rounds set status = 'pool'$q$, 'permission denied');
  raise notice 'OK leads: staff edit only own round + editable columns, values validated, sale closes round';
end $$;

-- ประวัติแก้หรือลบไม่ได้ (แม้เป็นเจ้าของฐานข้อมูล)
reset role;
do $$ declare n int;
begin
  select count(*) into n from public.lead_events; if n <> 2 then raise exception 'FAIL events %', n; end if;
  perform pg_temp.fails('delete from public.lead_events', 'แก้หรือลบไม่ได้');
  perform pg_temp.fails('update public.lead_events set kind = ''x''', 'แก้หรือลบไม่ได้');
  raise notice 'OK lead_events append-only (% rows)', n;
end $$;

set role authenticated;
do $$ declare n int;
begin
  -- ผู้ดูแล: ตั้งสิทธิ์ ประวัติลีด → ทีม C ดูอย่างเดียว
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  perform public.lead_set_field('{"key":"hist","perms":{"ADMIN":"edit","SUP":"edit","MGR":"view","team:C":"view"}}');
  perform pg_temp.fails($q$select public.lead_set_field('{"key":"hist","perms":{"ADMIN":"hide"}}')$q$, 'ซ่อนคอลัมน์จากตัวเอง');
  perform pg_temp.fails($q$select public.lead_set_field('{"key":"age","perms":{"ADMIN":"edit"}}')$q$, 'ระบบคำนวณเอง');
  perform pg_temp.fails($q$select public.lead_set_field('{"key":"last","archived":true}')$q$, 'ลบไม่ได้');
  perform pg_temp.fails($q$select public.lead_set_field('{"key":"last","kind":"text"}')$q$, 'เปลี่ยนชนิดไม่ได้');
  -- เพิ่มคอลัมน์ใหม่ + ตัวเลือก · เก็บเข้าคลัง แล้วกู้คืน
  perform public.lead_set_field('{"key":"channel","label":"ช่องทางเดิม","kind":"list","options":[{"label":"Facebook","color":"#3E7CB1"},{"label":"LINE","synonyms":["ไลน์"]}]}');
  select count(*) into n from public.lead_field_options where field_key = 'channel'; if n <> 2 then raise exception 'FAIL options %', n; end if;
  perform public.lead_set_field('{"key":"channel","archived":true}');
  if (select archived_at from public.lead_fields where key = 'channel') is null then raise exception 'FAIL archive'; end if;
  perform public.lead_set_field('{"key":"channel","archived":false,"label":"ช่องทางที่ซื้อ"}');
  if (select label || coalesce(archived_at::text, '') from public.lead_fields where key = 'channel') <> 'ช่องทางที่ซื้อ' then raise exception 'FAIL restore'; end if;
  perform public.lead_set_cooldown('*', 'C', 'ไม่รับสาย', 5);
  -- ซุป: ตั้งวันรอได้ ตั้งคอลัมน์ไม่ได้
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
  perform pg_temp.fails($q$select public.lead_set_field('{"key":"hist","perms":{"ADMIN":"edit"}}')$q$, 'เฉพาะผู้ดูแลระบบ');
  perform public.lead_set_cooldown('C', 'C', null, 21);
  perform pg_temp.fails($q$select public.lead_set_cooldown('C', 'C', null, -1)$q$, 'ไม่ติดลบ');
  -- ผู้บริหาร: ตั้งวันรอไม่ได้
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000005');
  perform pg_temp.fails($q$select public.lead_set_cooldown('C', 'C', null, 1)$q$, 'ไม่มีสิทธิ์');
  -- วันรอ: ตรงผล > ค่ากลางเส้นทาง > ไม่มีกติกา = 0 · ไม่โทรซ้ำ = -1
  if public.lead_cooldown_days('A', 'C', 'ไม่รับสาย') <> 5 or public.lead_cooldown_days('A', 'C', 'อะไรก็ได้') <> 7
     or public.lead_cooldown_days('C', 'C', 'ขายได้-COD') <> 45 or public.lead_cooldown_days('C', 'C', 'อื่น') <> 21
     or public.lead_cooldown_days('C', 'C', 'สั่งแล้วไม่รับ') <> -1 or public.lead_cooldown_days('C', 'A', 'ไม่รับสาย') <> 0
  then raise exception 'FAIL cooldown'; end if;
  -- สิทธิ์ใหม่มีผลทันที
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  if public.lead_field_access('hist') <> 'view' or public.lead_field_access('channel') <> 'hide' then raise exception 'FAIL perms applied'; end if;
  select count(*) into n from public.lead_config_log; if n <> 0 then raise exception 'FAIL staff reads config log'; end if;
  raise notice 'OK lead settings: admin-only columns/permissions with guards, sup sets wait days, wait-day lookup order';
end $$;
