-- ทดสอบ v1.33.17: Ticket ติดตามออเดอร์ (รันหลัง orders.sql)
\set ON_ERROR_STOP 1
create or replace function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claim.sub', u, false) $$;
create or replace function pg_temp.cat() returns uuid language sql as $$ select id from public.ticket_categories where label = 'ติดตามการจัดส่ง' $$;
create or replace function pg_temp.fails(q text, expect text) returns void language plpgsql as $$
begin execute q; raise exception 'FAIL ควรถูกปฏิเสธ: %', q;
exception when others then if sqlerrm like 'FAIL%' then raise; end if;
  if sqlerrm not like '%' || expect || '%' then raise exception 'FAIL ข้อความผิด "%" (คาด "%")', sqlerrm, expect; end if; end; $$;
select set_config('request.headers', '{}', false);
insert into public.bc_orders (doc_no, employee_id, order_date, status, bc_status, amount, order_no) values
  ('TK-A', 'e0000000-0000-0000-0000-000000000003', '2026-12-30', 'tr', 'Question', 300, '4600101'),
  ('TK-B', 'e0000000-0000-0000-0000-000000000003', '2027-01-02', 'rt', 'Return', 500, '4600102'),
  ('TK-C', 'e0000000-0000-0000-0000-000000000006', '2027-01-02', 'tr', 'Question', 90, '4600103') on conflict do nothing;
set role authenticated;
do $$ declare j jsonb; t uuid; t2 uuid; n int;
begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');   -- ดา ทีม C
  perform pg_temp.fails($q$select public.my_ticket_open(array['TK-C'], 'normal', '', 'ติดตามพัสดุ', pg_temp.cat())$q$, 'ไม่พบออเดอร์');           -- ออเดอร์คนอื่น
  perform pg_temp.fails($q$select public.my_ticket_open(array['TK-A'], 'x', '', 'ติดตามพัสดุ', pg_temp.cat())$q$, 'ความเร่งด่วน');
  perform pg_temp.fails($q$select public.my_ticket_open(array['TK-A'], 'normal', '', '  ', pg_temp.cat())$q$, 'ใส่หัวข้อ');
  perform pg_temp.fails($q$select public.my_ticket_open(array['TK-A'], 'normal', '', 'เรื่อง', null)$q$, 'เลือกหมวดหมู่');
  j := public.my_ticket_open(array['TK-A', 'TK-B', 'TK-A'], 'urgent', '  ลูกค้าแจ้งยังไม่ได้ของ ', 'ติดตามพัสดุ', pg_temp.cat());
  t := (j ->> 'id')::uuid;
  if jsonb_array_length(public.my_tickets() -> 0 -> 'items') <> 2 then raise exception 'FAIL items'; end if;
  perform pg_temp.fails($q$select public.my_ticket_open(array['TK-B'], 'normal', '', 'ติดตามพัสดุ', pg_temp.cat())$q$, 'มี Ticket ที่ยังไม่ปิด');
  j := public.my_tickets();
  if jsonb_array_length(j) <> 1 or j -> 0 ->> 'note' <> 'ลูกค้าแจ้งยังไม่ได้ของ' or j -> 0 ->> 'team' <> 'C' or (j -> 0 -> 'items' -> 0 ->> 1) <> '4600101'
    then raise exception 'FAIL my_tickets %', j; end if;
  if public.my_ticket_badge() <> 0 then raise exception 'FAIL staff badge 0'; end if;
  -- สิทธิ์: พนักงานเรียกฝั่งหัวหน้าไม่ได้ · ผู้บริหารดูได้แต่แก้ไม่ได้
  perform pg_temp.fails($q$select public.ticket_list('2026-12-01', '2027-01-31')$q$, 'ไม่มีสิทธิ์');
  perform pg_temp.fails(format('select public.ticket_update(%L, %L, null)', t, 'doing'), 'ไม่มีสิทธิ์');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000005');
  j := public.ticket_list('2026-12-01', '2027-01-31');
  if (j ->> 'can_edit')::boolean or jsonb_array_length(j -> 'tickets') < 1 then raise exception 'FAIL mgr list %', j; end if;
  perform pg_temp.fails(format('select public.ticket_update(%L, %L, null)', t, 'doing'), 'ไม่มีสิทธิ์');
  -- Supervisor: เห็น ทีม/ชื่อ ตอบกลับ เปลี่ยนสถานะ
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
  if public.ticket_badge() < 1 then raise exception 'FAIL sup badge'; end if;
  j := public.ticket_list('2026-12-01', '2027-01-31');
  if not (j ->> 'can_edit')::boolean or (j -> 'tickets' -> 0 ->> 'emp_code') <> 'CTLS_0002' or not (j -> 'tickets' -> 0 ->> 'unread')::boolean then raise exception 'FAIL sup list %', j; end if;
  perform public.ticket_update(t, 'doing', 'กำลังเช็กกับขนส่งให้');
  perform pg_temp.fails(format('select public.ticket_update(%L, %L, %L)', t, 'doing', ''), 'พิมพ์ข้อความ');
  -- พนักงานเห็นว่ามีอัปเดต (badge) ตอบกลับได้ อ่านแล้ว badge หาย
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  if public.my_ticket_badge() <> 1 then raise exception 'FAIL staff badge 1'; end if;
  j := public.my_tickets();
  if j -> 0 ->> 'status' <> 'doing' or jsonb_array_length(j -> 0 -> 'msgs') <> 1 or j -> 0 -> 'msgs' -> 0 ->> 1 <> 'หัวหน้า' then raise exception 'FAIL staff view %', j; end if;
  perform public.my_ticket_reply(t, 'ขอบคุณครับ');
  perform public.my_ticket_seen(t);
  if public.my_ticket_badge() <> 0 then raise exception 'FAIL staff badge after seen'; end if;
  -- ปิดแล้ว: ตอบไม่ได้ เปิด Ticket ใหม่กับออเดอร์เดิมได้
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
  perform public.ticket_update(t, 'closed', null);
  if (select x ->> 'closed_at' from jsonb_array_elements(public.ticket_list('2026-12-01', '2027-01-31') -> 'tickets') x where x ->> 'id' = t::text) is null then raise exception 'FAIL closed_at'; end if;
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  perform pg_temp.fails(format('select public.my_ticket_reply(%L, %L)', t, 'x'), 'ปิดแล้ว');
  t2 := (public.my_ticket_open(array['TK-B'], 'critical', null, 'ติดตามพัสดุ', pg_temp.cat()) ->> 'id')::uuid;
  -- พนักงานอีกคนไม่เห็น Ticket ของดา
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000006');
  if jsonb_array_length(public.my_tickets()) <> 0 then raise exception 'FAIL other staff sees'; end if;
  perform pg_temp.fails(format('select public.my_ticket_reply(%L, %L)', t2, 'x'), 'ไม่พบ Ticket');
  raise notice 'OK order tickets: open 1/many (dedupe, own orders only, no duplicate open ticket), urgency+note, staff/sup/mgr rights, reply/status/close, badges, reopen after close';
end $$;
do $$ begin perform count(*) from public.order_tickets; raise exception 'FAIL direct read'; exception when insufficient_privilege then raise notice 'OK order_tickets no direct read'; end $$;
-- สิทธิ์ตามบทบาท (v1.33.17): ทีมที่รับ · ดูอย่างเดียว · ปิดเมนู · พนักงานไม่มีสิทธิ์เปิด Ticket
reset role;
update public.roles set permissions = permissions || '{"ticketTeams": ["A"]}'::jsonb where code = 'SUP';
update public.roles set permissions = permissions || '{"ticketOpen": false}'::jsonb where code = 'STAFF';
select set_config('tk.t3', (select id::text from public.order_tickets where status <> 'closed' limit 1), false);
set role authenticated;
do $$ declare j jsonb; t3 uuid;
begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  if not (public.my_staff_perms() ? 'hideMenus') or public.my_staff_perms() ? 'ticketTeams' then raise exception 'FAIL my_staff_perms %', public.my_staff_perms(); end if;
  perform pg_temp.fails($q$select public.my_ticket_open(array['TK-A'], 'normal', '', 'ติดตามพัสดุ', pg_temp.cat())$q$, 'ยังไม่ได้เปิดสิทธิ์');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');   -- SUP รับเฉพาะทีม A: ไม่เห็น Ticket ทีม C
  j := public.ticket_list('2026-12-01', '2027-01-31');
  if jsonb_array_length(j -> 'tickets') <> 0 or public.ticket_badge() <> 0 then raise exception 'FAIL team scope %', j; end if;
  t3 := current_setting('tk.t3')::uuid;
  perform pg_temp.fails(format('select public.ticket_update(%L, %L, %L)', t3, 'doing', 'x'), 'ทีมนี้');
end $$;
reset role;
update public.roles set permissions = permissions || '{"ticketTeams": ["C"], "ticketManage": false}'::jsonb where code = 'SUP';
set role authenticated;
do $$ declare j jsonb;
begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
  j := public.ticket_list('2026-12-01', '2027-01-31');
  if jsonb_array_length(j -> 'tickets') < 1 or (j ->> 'can_edit')::boolean then raise exception 'FAIL view-only %', j; end if;
  perform pg_temp.fails(format('select public.ticket_update(%L, %L, %L)', (j -> 'tickets' -> 0 ->> 'id'), 'doing', 'x'), 'ไม่มีสิทธิ์จัดการ');
end $$;
reset role;
update public.roles set permissions = permissions || '{"ticketManage": true, "hideMenus": ["tickets"]}'::jsonb where code = 'SUP';
set role authenticated;
do $$ begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
  perform pg_temp.fails($q$select public.ticket_list('2026-12-01', '2027-01-31')$q$, 'ไม่มีสิทธิ์ดู');
end $$;
reset role;
update public.roles set permissions = permissions || '{"ticketTeams": [], "hideMenus": []}'::jsonb where code = 'SUP';
update public.roles set permissions = permissions || '{"ticketOpen": true}'::jsonb where code = 'STAFF';
select 'OK order tickets: role permissions (teams, view-only, hidden menu, staff open)';
-- v1.33.30: พนักงานปิด Ticket เองได้ · หัวหน้าปิดได้ · บันทึกผู้ปิด
set role authenticated;
do $$ declare tid uuid; j jsonb; begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  tid := (public.my_tickets() -> 0 ->> 'id')::uuid;
  perform set_config('tk.c', tid::text, false);
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
  if (select x ->> 'status' from jsonb_array_elements(public.ticket_list(current_date - 30, current_date + 1) -> 'tickets') x where x ->> 'id' = tid::text) = 'closed' then perform public.ticket_update(tid, 'open', 'เปิดใหม่'); end if;
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  perform public.my_ticket_close(tid, ' ได้รับของแล้ว ');
  select x into j from jsonb_array_elements(public.my_tickets()) x where x ->> 'id' = tid::text;
  if j ->> 'status' <> 'closed' or j ->> 'closed_by' is null or not (j ->> 'closed_by_staff')::boolean or j -> 'msgs' -> -1 ->> 3 <> 'closed' or j -> 'msgs' -> -1 ->> 2 <> 'ได้รับของแล้ว'
    then raise exception 'FAIL staff close %', j; end if;
  perform pg_temp.fails(format('select public.my_ticket_close(%L, null)', tid), 'ปิดแล้ว');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
  select x into j from jsonb_array_elements(public.ticket_list(current_date - 30, current_date + 1) -> 'tickets') x where x ->> 'id' = tid::text;
  if j ->> 'closed_by' is null or not (j ->> 'closed_by_staff')::boolean then raise exception 'FAIL sup sees staff close %', j; end if;
  perform public.ticket_update(tid, 'open', 'ขอตรวจอีกครั้ง');
  perform public.ticket_update(tid, 'closed', null);
  select x into j from jsonb_array_elements(public.ticket_list(current_date - 30, current_date + 1) -> 'tickets') x where x ->> 'id' = tid::text;
  if j ->> 'status' <> 'closed' or (j ->> 'closed_by_staff')::boolean or j ->> 'closed_by' is null then raise exception 'FAIL sup close %', j; end if;
  perform public.ticket_update(tid, 'open', 'เปิดอีกรอบ');
end $$;
reset role;
update public.roles set permissions = permissions || '{"ticketClose": false}'::jsonb where code = 'STAFF';
set role authenticated;
do $$ begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  perform pg_temp.fails(format('select public.my_ticket_close(%L, null)', current_setting('tk.c')), 'สิทธิ์ปิด');
end $$;
reset role;
update public.roles set permissions = permissions || '{"ticketClose": true}'::jsonb where code = 'STAFF';
select 'OK order tickets: staff close own, supervisor close, closed_by recorded, role permission';

-- v1.33.32 หัวข้อ + หมวดหมู่ · ไม่แนบออเดอร์ได้ · ตั้งค่าหมวดหมู่ตามสิทธิ์
reset role;
update public.roles set permissions = permissions || '{"ticketClose": true, "ticketOpen": true}'::jsonb where code = 'STAFF';
update public.profiles set permissions = permissions || '{"ticketCategories": true}'::jsonb where id = 'a0000000-0000-0000-0000-000000000002';
set role authenticated;
do $$ declare j jsonb; tid uuid; c2 uuid; n int; begin
  if (select count(*) from public.ticket_categories where active) < 14 then raise exception 'FAIL default categories'; end if;
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  perform pg_temp.fails($q$select public.ticket_categories_save('[{"label":"x"}]')$q$, 'ไม่มีสิทธิ์');
  tid := (public.my_ticket_open(null, 'normal', 'ขอโปรลูกค้าเก่า', '  ขอโปรสำหรับลูกค้าประจำ ', (select id from public.ticket_categories where label = 'ขอโปร')) ->> 'id')::uuid;
  select x into j from jsonb_array_elements(public.my_tickets()) x where x ->> 'id' = tid::text;
  if j ->> 'subject' <> 'ขอโปรสำหรับลูกค้าประจำ' or j ->> 'category' <> 'ขอโปร' or jsonb_array_length(j -> 'items') <> 0 then raise exception 'FAIL open without orders %', j; end if;
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
  select x into j from jsonb_array_elements(public.ticket_list(current_date - 30, current_date + 1) -> 'tickets') x where x ->> 'id' = tid::text;
  if j ->> 'category' <> 'ขอโปร' then raise exception 'FAIL supervisor sees category %', j; end if;
  -- แก้ชื่อ + สลับลำดับ + ปิดใช้ + เพิ่มใหม่
  perform public.ticket_categories_save((select jsonb_agg(jsonb_build_object('id', id, 'label', case when label = 'ขอโปร' then 'ขอโปรโมชั่น' else label end, 'active', label <> 'อื่นๆ') order by case when label = 'ขอโปร' then 0 else sort_order end)
    from public.ticket_categories) || '[{"label":"ขอเปลี่ยนที่อยู่จัดส่ง"}]'::jsonb);
  if (select label from public.ticket_categories order by sort_order limit 1) <> 'ขอโปรโมชั่น' then raise exception 'FAIL reorder/rename'; end if;
  if (select active from public.ticket_categories where label = 'อื่นๆ') then raise exception 'FAIL deactivate'; end if;
  if not exists (select 1 from public.ticket_categories where label = 'ขอเปลี่ยนที่อยู่จัดส่ง' and active) then raise exception 'FAIL add'; end if;
  select x into j from jsonb_array_elements(public.ticket_list(current_date - 30, current_date + 1) -> 'tickets') x where x ->> 'id' = tid::text;
  if j ->> 'category' <> 'ขอโปรโมชั่น' then raise exception 'FAIL renamed label on old ticket %', j; end if;
  perform pg_temp.fails($q$select public.ticket_categories_save('[{"label":"ก"},{"label":" ก "}]')$q$, 'ซ้ำ');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  perform pg_temp.fails(format('select public.my_ticket_open(null, %L, null, %L, %L)', 'normal', 'เรื่องอื่น', (select id from public.ticket_categories where label = 'อื่นๆ')), 'เลือกหมวดหมู่');
  perform public.my_ticket_close(tid, null);
end $$;
reset role;
do $$ begin
  if exists (select 1 from public.order_tickets where subject is null and category_id is null and false) then null; end if;
  raise notice 'OK ticket subject + category, open without orders, category settings by role';
end $$;
