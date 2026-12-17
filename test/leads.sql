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

-- ===== เฟส 2: นำเข้าลีด =====
do $$ declare res jsonb; b uuid; n int; r record; rid uuid; t text;
begin
  -- พนักงานนำเข้าไม่ได้
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  perform pg_temp.fails($q$select * from public.lead_import_preview(array['1'], 'C')$q$, 'ไม่มีสิทธิ์นำเข้า');
  perform pg_temp.fails($q$select public.lead_import_commit('{"team":"C"}', '[]')$q$, 'ไม่มีสิทธิ์นำเข้า');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');  -- ซุป
  -- ชุดแรก: ผู้ถือในไฟล์ มอบงานทันที · รหัสที่ไม่มีในระบบ → เข้าคลัง · ไฟล์ย้อนหลังที่ขายได้แล้ว → ปิดรอบ · ค่าที่ผิด → ค่าดิบ
  res := public.lead_import_commit('{"file_name":"Sup Assign.xlsx","sheet":"1-12","team":"C","direct":true}', $j$[
    {"order_no":"5000001.0","holder":"CTLS_0002","values":{"p":"เตาแก๊ส","pr":"590","od":"2026-11-02","hist":"AB ขายได้","abprod":"กระทะ"}},
    {"order_no":"5000002","holder":"CTLS_9999","values":{"p":"ยาหม่อง","hist":"ไม่ใช่ตัวเลือก"},"raw":{"fb":"x"}},
    {"order_no":"5000003","holder":"CTLS_0005","values":{"p":"ประแจ","last":"ขายได้-COD","newo":"4586552","amt":999}}]$j$);
  b := (res ->> 'batch_id')::uuid;
  if (res ->> 'imported')::int <> 3 or res -> 'counts' -> 'new' ->> 'import' <> '3' or res -> 'unknown_holders' <> '["CTLS_9999"]' then raise exception 'FAIL import1 %', res; end if;
  select l.order_date, l.data, q.status, q.data rd, e.emp_code into r from public.leads l join public.lead_rounds q on q.lead_id = l.id left join public.employees e on e.id = q.employee_id where l.order_no = '5000001';
  if r.status <> 'assigned' or r.emp_code <> 'CTLS_0002' or r.order_date <> '2026-11-02' or (r.data ->> 'pr')::numeric <> 590 or r.rd ->> 'hist' <> 'AB ขายได้' or r.data ->> 'abprod' <> 'กระทะ'
  then raise exception 'FAIL row1 %', row_to_json(r); end if;
  select l.raw, q.status into r from public.leads l join public.lead_rounds q on q.lead_id = l.id where l.order_no = '5000002';
  if r.status <> 'pool' or r.raw ->> 'hist' <> 'ไม่ใช่ตัวเลือก' or r.raw ->> 'fb' <> 'x' then raise exception 'FAIL row2 %', row_to_json(r); end if;
  if (select status from public.lead_rounds q join public.leads l on l.id = q.lead_id where l.order_no = '5000003') <> 'closed' then raise exception 'FAIL row3 closed'; end if;
  raise notice 'OK import: direct assign, unknown holder → pool, sold history closes round, bad value kept raw';

  -- พนักงานบันทึกผลลีด 5000001 แล้วซุปนำเข้าไฟล์เดิมซ้ำ (ต่อชุดเดิม) · พนักงานอ่านตารางรอบตรงๆ ไม่ได้ ซุปหารหัสรอบให้
  select q.id into rid from public.lead_rounds q join public.leads l on l.id = q.lead_id where l.order_no = '5000001';
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  perform public.lead_update_round(rid, '{"last":"ไม่รับสาย","gnote":"โทรเย็น"}');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
  select string_agg(lead_case || ':' || coalesce(holder_code, '-'), ',' order by order_no) into strict t from (select * from public.lead_import_preview(array['5000001', '5000002', '5000003', '6000000'], 'C', array['CTLS_0002', 'CTLS_0005', null, null])) p;
  if t <> 'open_same:CTLS_0002,open_same:-,waiting:-,new:-' then raise exception 'FAIL preview %', t; end if;
  res := public.lead_import_commit(jsonb_build_object('id', b, 'team', 'C', 'direct', true), $j$[
    {"order_no":"5000001","holder":"CTLS_0002","values":{"p":"เตาแก๊ส 2 หัว","gnote":"ไฟล์ทับไม่ได้"}},
    {"order_no":"5000002","holder":"CTLS_0005","values":{"p":"ยาหม่อง"}}]$j$, '{"open_same":"update_base"}');
  select l.data ->> 'p' p, q.data ->> 'gnote' g, q.outcome into r from public.leads l join public.lead_rounds q on q.lead_id = l.id and q.status <> 'closed' where l.order_no = '5000001';
  if r.p <> 'เตาแก๊ส 2 หัว' or r.g <> 'โทรเย็น' or r.outcome <> 'ไม่รับสาย' then raise exception 'FAIL staff data overwritten %', row_to_json(r); end if;
  select total, imported, summary -> 'counts' -> 'new' ->> 'import' c into r from public.lead_batches where id = b;
  if r.total <> 5 or r.imported <> 5 or r.c <> '3' then raise exception 'FAIL batch append %', row_to_json(r); end if;
  raise notice 'OK re-import: update base only, staff-entered values kept, batch totals add up';

  -- อีกคนถืออยู่: ค่าเริ่มต้นคงคนเดิม · เลือกย้าย
  res := public.lead_import_commit('{"team":"C","direct":true}', '[{"order_no":"5000001","holder":"CTLS_0005"}]');
  if res -> 'counts' -> 'held_other' ->> 'keep' <> '1' then raise exception 'FAIL keep %', res; end if;
  res := public.lead_import_commit('{"team":"C","direct":true}', '[{"order_no":"5000001","holder":"CTLS_0005"}]', '{"held_other":"move"}');
  if (select e.emp_code from public.lead_rounds q join public.leads l on l.id = q.lead_id join public.employees e on e.id = q.employee_id where l.order_no = '5000001' and q.status = 'assigned') <> 'CTLS_0005'
  then raise exception 'FAIL move holder'; end if;
  -- ขายได้เมื่อวาน (ทีม C → C ขายได้ 45 วัน) → รอครบวัน · พักไว้ หรือ นำเข้าเลย
  res := public.lead_import_commit('{"team":"C"}', '[{"order_no":"5000003"}]');
  select status, available_from into r from public.lead_rounds q join public.leads l on l.id = q.lead_id where l.order_no = '5000003' and q.status <> 'closed';
  if r.status <> 'waiting' or r.available_from <> current_date + 45 then raise exception 'FAIL waiting %', row_to_json(r); end if;
  -- เปิดอยู่ที่ทีม C → นำเข้าให้ทีม A: ปิดรอบเดิม เปิดรอบใหม่ (ประวัติครบ 3 รอบ)
  res := public.lead_import_commit('{"team":"A"}', '[{"order_no":"5000003"}]');
  select count(*), string_agg(team || ':' || status, ',' order by round_no) into n, t from public.lead_rounds q join public.leads l on l.id = q.lead_id where l.order_no = '5000003';
  if t <> 'C:closed,C:closed,A:pool' then raise exception 'FAIL move team %', t; end if;
  -- ไม่ทับ: ลีดและรอบไม่ซ้ำ
  select count(*) into n from public.leads where order_no like '500000%'; if n <> 3 then raise exception 'FAIL dup leads %', n; end if;
  raise notice 'OK cases: held by other (keep/move), waiting by cooldown, open in other team closes and reopens';
end $$;

reset role;
-- ไม่โทรซ้ำ: รอบก่อนปิดด้วยประวัติ "สั่งแล้วไม่รับ"
insert into public.leads (id, order_no) values ('10000000-0000-0000-0000-000000000009', '7000001');
insert into public.lead_rounds (lead_id, round_no, team, status, data, closed_at) values ('10000000-0000-0000-0000-000000000009', 1, 'A', 'closed', '{"hist":"สั่งแล้วไม่รับ"}', now() - interval '400 days');
set role authenticated;
do $$ declare res jsonb;
begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
  if (select lead_case from public.lead_import_preview(array['7000001'], 'C')) <> 'never' then raise exception 'FAIL never'; end if;
  res := public.lead_import_commit('{"team":"C"}', '[{"order_no":"7000001"}]');
  if res -> 'counts' -> 'never' ->> 'skip' <> '1' then raise exception 'FAIL never skip %', res; end if;
  perform public.lead_save_template('ไฟล์ทดลอง', 'C', '{"หมายเหต":"gnote"}');
  if (select count(*) from public.lead_import_templates) <> 3 then raise exception 'FAIL template'; end if;
  raise notice 'OK never re-call skipped by default, file template saved';
end $$;

-- ===== เฟส 3: แบ่งลีด =====
do $$ declare res jsonb; run uuid; rid uuid; n int; t text; rows jsonb := '[]';
begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
  -- ลีดเข้าคลังทีม C 10 ใบ: AB ขายได้ 5 (ต.ค.) · ไม่มีประวัติ 5 (พ.ย.)
  for i in 1..10 loop
    rows := rows || jsonb_build_object('order_no', (8000000 + i)::text, 'values', jsonb_build_object('p', 'สินค้า ' || i,
      'od', case when i <= 5 then '2026-10-0' || i else '2026-11-0' || (i - 5) end) || case when i <= 5 then '{"hist":"AB ขายได้"}'::jsonb else '{}'::jsonb end);
  end loop;
  res := public.lead_import_commit('{"file_name":"pool.xlsx","team":"C"}', rows);
  res := public.lead_pool_summary('C', '{}');
  if (res ->> 'ready')::int <> 11 or res -> 'by_hist' ->> 'AB ขายได้' <> '5' then raise exception 'FAIL pool all %', res; end if;  -- 10 + 5000002
  if (public.lead_pool_summary('C', '{"hist":["AB ขายได้"]}') ->> 'ready')::int <> 5
     or (public.lead_pool_summary('C', '{"od_from":"2026-11-01","od_to":"2026-11-03"}') ->> 'ready')::int <> 3
     or (public.lead_pool_summary('C', '{"hist":[""],"od_from":"2026-11-01"}') ->> 'ready')::int <> 5 then raise exception 'FAIL pool filters'; end if;
  select string_agg(emp_code || ':' || working::text || ':' || hold, ',' order by emp_code) into t from public.lead_allocation_people('C');
  if t <> 'CTLS_0002:true:0,CTLS_0005:true:1' then raise exception 'FAIL people %', t; end if;
  perform pg_temp.fails($q$select public.lead_allocate_commit('C', '{}', '[{"employee_id":"e0000000-0000-0000-0000-000000000006","n":1}]')$q$, 'ไม่ได้อยู่ทีม C');
  -- แบ่ง AB ขายได้: ดา 3 แอน 2
  res := public.lead_allocate_commit('C', '{"hist":["AB ขายได้"]}', '[{"employee_id":"e0000000-0000-0000-0000-000000000003","n":3},{"employee_id":"e0000000-0000-0000-0000-000000000004","n":2}]', 'equal');
  run := (res ->> 'run_id')::uuid;
  if (res ->> 'assigned')::int <> 5 or (res ->> 'short')::int <> 0 then raise exception 'FAIL allocate %', res; end if;
  select string_agg(e.emp_code || ':' || c, ',' order by e.emp_code) into t from (select employee_id, count(*) c from public.lead_rounds where allocation_run_id = run group by 1) x join public.employees e on e.id = x.employee_id;
  if t <> 'CTLS_0002:3,CTLS_0005:2' then raise exception 'FAIL per person %', t; end if;
  if exists (select 1 from public.lead_rounds q join public.leads l on l.id = q.lead_id where q.allocation_run_id = run and q.data ->> 'hist' <> 'AB ขายได้') then raise exception 'FAIL filter respected'; end if;
  -- ขอเกินที่มี → แจ้งขาด
  res := public.lead_allocate_commit('C', '{"hist":["AB ขายได้"]}', '[{"employee_id":"e0000000-0000-0000-0000-000000000003","n":4}]');
  if (res ->> 'assigned')::int <> 0 or (res ->> 'short')::int <> 4 then raise exception 'FAIL short %', res; end if;
  -- ดาบันทึกผล 1 ลีด แล้วซุปย้อนการแบ่ง → คืน 4 คงไว้ 1
  select q.id into rid from public.lead_rounds q join public.employees e on e.id = q.employee_id where q.allocation_run_id = run and e.emp_code = 'CTLS_0002' limit 1;
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  perform pg_temp.fails($q$select public.lead_pool_summary('C')$q$, 'ไม่มีสิทธิ์แบ่งลีด');
  perform public.lead_update_round(rid, '{"note":"โทรแล้ว ให้โทรกลับพรุ่งนี้"}');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
  res := public.lead_allocate_undo(run);
  if (res ->> 'returned')::int <> 4 or (res ->> 'kept')::int <> 1 then raise exception 'FAIL undo %', res; end if;
  if (public.lead_pool_summary('C', '{"hist":["AB ขายได้"]}') ->> 'ready')::int <> 4 then raise exception 'FAIL back to pool'; end if;
  raise notice 'OK allocate: pool filters, people hold, per-person counts, short when not enough, undo keeps worked leads';
end $$;

reset role;
update public.lead_rounds set status = 'waiting', available_from = current_date - 1
where id = (select q.id from public.lead_rounds q join public.leads l on l.id = q.lead_id where l.order_no = '8000006');
set role authenticated;
do $$ declare res jsonb;
begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
  res := public.lead_pool_summary('C', '{"hist":[""],"od_from":"2026-11-01"}');
  if (res ->> 'ready')::int <> 5 or (res ->> 'waiting')::int <> 0 then raise exception 'FAIL release %', res; end if;
  if not exists (select 1 from public.lead_events where kind = 'release') then raise exception 'FAIL release event'; end if;
  raise notice 'OK waiting leads past their date return to the pool';
end $$;

-- ===== เฟส 4: ลีดของฉัน =====
do $$ declare res jsonb; rid uuid; t text; n int; v jsonb;
begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');  -- ดา ทีม C
  select string_agg(key || ':' || access, ',' order by sort_order) into t from public.my_lead_fields() where key in ('o', 'pr', 'last', 'cb', 'hist', 'ost', 'emp', 'age');
  if t <> 'o:view,pr:view,last:edit,cb:edit,hist:view,age:view' then raise exception 'FAIL my fields %', t; end if;
  if (select jsonb_array_length(options) from public.my_lead_fields() where key = 'last') <> 7 then raise exception 'FAIL options'; end if;
  select count(*), min(round_id::text)::uuid, min(vals::text)::jsonb into n, rid, v from public.my_leads('open');
  if n <> 1 or v ->> 'hist' <> 'AB ขายได้' or v ->> 'note' is null or (v ->> 'age')::int < 30 or v ? 'ost' or v ? 'emp' then raise exception 'FAIL my open % %', n, v; end if;
  if (select count(*) from public.my_leads('done')) <> 1 then raise exception 'FAIL my done'; end if;
  perform pg_temp.fails(format($q$select public.lead_update_round(%L, '{"last":"นัดติดต่อกลับ"}')$q$, rid), 'ต้องใส่วันนัดโทรกลับ');
  res := public.lead_update_round(rid, jsonb_build_object('last', 'นัดติดต่อกลับ', 'cb', current_date + 1));
  if res -> 'round' ->> 'status' <> 'assigned' or (res -> 'round' -> 'data' ->> 'cb')::date <> current_date + 1 then raise exception 'FAIL callback %', res; end if;
  if (select count(*) from public.my_lead_history(rid)) < 3 then raise exception 'FAIL history'; end if;
  if (select outcome from public.my_lead_history(rid) limit 1) <> 'นัดติดต่อกลับ' then raise exception 'FAIL history outcome'; end if;
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000004');  -- แอน ดูของดาไม่ได้
  perform pg_temp.fails(format($q$select * from public.my_lead_history(%L)$q$, rid), 'ไม่ได้อยู่ในมือคุณ');
  if exists (select 1 from public.my_leads('open') where round_id = rid) then raise exception 'FAIL other staff sees lead'; end if;
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000005');  -- ผู้บริหาร
  perform pg_temp.fails($q$select * from public.my_leads()$q$, 'เฉพาะพนักงาน');
  raise notice 'OK my leads: visible columns only, open/done views, callback needs a date, history only for own lead';
end $$;

-- ===== เฟส 5: ตั้งค่า =====
do $$ declare t text;
begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');  -- ผู้ดูแล
  select string_agg(value || ':' || n, ',') into t from public.lead_field_values('p') where value in ('เตาแก๊ส 2 หัว', 'สินค้า 1');
  if t is null or t not like '%สินค้า 1:1%' then raise exception 'FAIL field values %', t; end if;
  if not exists (select 1 from public.lead_field_values('hist') where value = 'ไม่ใช่ตัวเลือก') then raise exception 'FAIL raw values included'; end if;
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');  -- ซุป
  perform pg_temp.fails($q$select * from public.lead_field_values('p')$q$, 'เฉพาะผู้ดูแลระบบ');
  perform public.lead_set_cooldown('A', 'B', 'ไม่รับสาย', 2);
  if public.lead_cooldown_days('A', 'B', 'ไม่รับสาย') <> 2 then raise exception 'FAIL set route'; end if;
  perform public.lead_clear_cooldown('A', 'B', 'ไม่รับสาย');
  if public.lead_cooldown_days('A', 'B', 'ไม่รับสาย') <> 0 then raise exception 'FAIL clear route'; end if;
  perform public.lead_set_alloc_rules('{"C":{"mode":"equal","min":100,"max":400,"deductHold":false,"returnDays":5}}');
  if (select value -> 'C' ->> 'mode' from public.app_settings where key = 'lead_alloc_rules') <> 'equal' then raise exception 'FAIL rules'; end if;
  perform pg_temp.fails($q$select public.lead_set_alloc_rules('{"C":{"mode":"equal","min":500,"max":400}}')$q$, 'ไม่น้อยกว่าขั้นต่ำ');
  perform pg_temp.fails($q$select public.lead_set_alloc_rules('{"Z":{"mode":"equal"}}')$q$, 'ไม่พบทีม');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000005');  -- ผู้บริหาร
  perform pg_temp.fails($q$select public.lead_set_alloc_rules('{}')$q$, 'ไม่มีสิทธิ์');
  raise notice 'OK settings: existing values for list conversion (admin), wait-day add/clear and allocation rules (sup), guards';
end $$;

-- ===== เฟส 6: ติดตาม รายการ คืนอัตโนมัติ ยกเลิกชุดนำเข้า =====
reset role;
-- ลีดที่มอบให้แอนเมื่อ 10 วันก่อนและยังไม่มีผล → ควรถูกคืน (ทีม C ตั้งคืน 5 วันในเฟส 5)
update public.lead_rounds set status = 'assigned', employee_id = 'e0000000-0000-0000-0000-000000000004', assigned_at = now() - interval '10 days'
where id = (select q.id from public.lead_rounds q join public.leads l on l.id = q.lead_id where l.order_no = '8000007');
set role authenticated;
do $$ declare res jsonb; t text; n int; b uuid; lid uuid;
begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  perform pg_temp.fails($q$select * from public.lead_track('C')$q$, 'ไม่มีสิทธิ์');
  perform pg_temp.fails($q$select public.lead_list('{}')$q$, 'ไม่มีสิทธิ์');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000005');  -- ผู้บริหารดูได้
  select string_agg(emp_code || ':' || hold || ':' || stale || ':' || cb_due, ',' order by emp_code) into t from public.lead_track('C');
  if t <> 'CTLS_0002:1:0:0,CTLS_0005:2:1:0' then raise exception 'FAIL track %', t; end if;
  res := public.lead_list('{"team":"C","status":"pool"}');
  if (res ->> 'total')::int <> (select count(*) from (select distinct on (lead_id) * from public.lead_rounds order by lead_id, round_no desc) x where team = 'C' and status = 'pool') then raise exception 'FAIL list pool %', res ->> 'total'; end if;
  res := public.lead_list('{"q":"800000"}', 3, 0);
  if (res ->> 'total')::int <> 9 or jsonb_array_length(res -> 'rows') <> 3 or res -> 'rows' -> 0 ->> 'order_no' <> '8000001' then raise exception 'FAIL list page %', res; end if;
  lid := (res -> 'rows' -> 0 ->> 'lead_id')::uuid;
  if (select count(*) from public.lead_history(lid)) < 1 then raise exception 'FAIL history'; end if;
  perform pg_temp.fails($q$select public.lead_auto_return_now()$q$, 'ไม่มีสิทธิ์');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');  -- ซุป
  n := public.lead_auto_return_now();
  if n <> 1 then raise exception 'FAIL auto return %', n; end if;
  if (select status from public.lead_rounds q join public.leads l on l.id = q.lead_id where l.order_no = '8000007' and q.status <> 'closed') <> 'pool' then raise exception 'FAIL returned to pool'; end if;
  -- ยกเลิกชุดนำเข้า: ชุดใหม่ที่ยังไม่มีใครแตะ → ได้ · ชุดที่ถูกแบ่ง/บันทึกแล้ว → ไม่ได้
  res := public.lead_import_commit('{"file_name":"ผิดไฟล์.xlsx","team":"B"}', '[{"order_no":"9900001"},{"order_no":"9900002"},{"order_no":"8000001"}]', '{"open_other_team":"skip"}');
  b := (res ->> 'batch_id')::uuid;
  perform pg_temp.fails(format('select public.lead_batch_cancel(%L)', b), 'เฉพาะผู้ดูแลระบบ');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  res := public.lead_batch_cancel(b);
  if (res ->> 'rounds')::int <> 2 or (res ->> 'leads')::int <> 2 then raise exception 'FAIL cancel %', res; end if;  -- 8000001 อยู่ทีม C เปิดอยู่ → ข้าม ไม่ได้สร้างรอบในชุดนี้
  if exists (select 1 from public.leads where order_no in ('9900001', '9900002')) or not exists (select 1 from public.leads where order_no = '8000001') then raise exception 'FAIL cancel leads'; end if;
  perform pg_temp.fails(format('select public.lead_batch_cancel(%L)', (select id from public.lead_batches where file_name = 'pool.xlsx')), 'ยกเลิกไม่ได้');
  if (select count(*) from public.lead_config_log where kind = 'batch_cancel') <> 1 then raise exception 'FAIL cancel log'; end if;
  raise notice 'OK track per person, lead list with filters/paging, history, auto return, batch cancel only when untouched';
end $$;
reset role;
do $$ begin
  perform pg_temp.fails('delete from public.lead_events', 'แก้หรือลบไม่ได้');
  raise notice 'OK history still append-only after batch cancel';
end $$;
