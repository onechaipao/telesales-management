\set ON_ERROR_STOP 1
-- v1.33.28 เป้ารายวัน = เป้าเดือน ÷ วันทำงานตามแผน · วันหยุด/WO เป้า 0 (ยอดเป็นโบนัส) · ลาครึ่งวัน = ครึ่งวัน · อนุมัติลาครึ่งวัน
begin;
select set_config('request.headers', '{}', true);
do $$ declare me uuid := 'e0000000-0000-0000-0000-000000000003'; m date := '2026-11-01'; tot numeric; pd numeric; v numeric; begin
  if (select relkind from pg_class where oid = 'public.daily_targets'::regclass) <> 'v' then raise exception 'FAIL daily_targets should be a view'; end if;
  delete from public.roster where employee_id = me and work_date between m and m + 29;
  delete from public.sales_targets where employee_id = me and month = m;
  insert into public.sales_targets (month, employee_id, sales) values (m, me, 30000);
  select target into pd from public.daily_targets where employee_id = me and work_date = m + 5;
  if pd <> 1000 then raise exception 'FAIL no roster: 30000/30 = 1000, got %', pd; end if;
  insert into public.roster (work_date, employee_id, shift_code, leave_code, half_leave_code) values
    (m, me, null, 'OFF', null), (m + 1, me, null, 'OFF', null), (m + 7, me, null, 'OFF', null), (m + 8, me, null, 'OFF', null),
    (m + 9, me, 'WO', null, null), (m + 10, me, 'D', null, 'SL'), (m + 11, me, null, 'SL', null);
  select sum(target) into tot from public.daily_targets where employee_id = me and work_date between m and m + 29;
  if abs(tot - 30000) > 1 then raise exception 'FAIL month sum %', tot; end if;
  select target into pd from public.daily_targets where employee_id = me and work_date = m + 5;
  if pd <> round(30000 / 24.5, 2) then raise exception 'FAIL per day (24.5 work days) %', pd; end if;
  if (select target from public.daily_targets where employee_id = me and work_date = m + 9) <> 0 then raise exception 'FAIL WO day target'; end if;
  if (select target from public.daily_targets where employee_id = me and work_date = m) <> 0 then raise exception 'FAIL OFF day target'; end if;
  if (select target from public.daily_targets where employee_id = me and work_date = m + 10) <> round(30000 / 24.5 / 2, 2) then raise exception 'FAIL half day target'; end if;
  if (select target from public.daily_targets where employee_id = me and work_date = m + 11) <> pd then raise exception 'FAIL full leave counts as a work day'; end if;
  -- แก้ตาราง: trigger คำนวณใหม่
  update public.roster set shift_code = 'D', leave_code = null where employee_id = me and work_date = m + 7;
  if (select target from public.daily_targets where employee_id = me and work_date = m + 5) <> round(30000 / 25.5, 2) then raise exception 'FAIL roster update not refreshed'; end if;
  delete from public.roster where employee_id = me and work_date = m + 8;
  if (select target from public.daily_targets where employee_id = me and work_date = m + 8) = 0 then raise exception 'FAIL roster delete not refreshed'; end if;
  update public.sales_targets set sales = 60000 where employee_id = me and month = m;
  if (select sum(target) from public.daily_targets where employee_id = me and work_date between m and m + 29) not between 59999 and 60001 then raise exception 'FAIL target change not refreshed'; end if;
  delete from public.sales_targets where employee_id = me and month = m;
  -- ไม่มีเป้าส่วนตัว: ใช้เป้าทีม (ถ้ามี) หรือไม่มีเป้าเลย
  select coalesce(sum(target), 0) into v from public.daily_targets where employee_id = me and work_date between m and m + 29;
  raise notice 'OK targets by planned work days: per day % · OFF/WO 0 · half day half · triggers refresh (after delete: %)', pd, v;
end $$;
-- ยอดวัน WO นับรวม % แต่ไม่ทำให้ streak ขาด: ทดสอบ _tsm_target_rows นับวันทำงานจาก day_targets
do $$ declare me uuid := 'e0000000-0000-0000-0000-000000000003'; m date := '2026-11-01'; r record; begin
  insert into public.sales_targets (month, employee_id, sales) values (m, me, 30000);
  select * into r from public._tsm_target_rows(m, me, null) x where x.employee_id = me;
  if r.per_day <> round(30000 / 26.5, 2) then raise exception 'FAIL _tsm_target_rows per_day %', r.per_day; end if;
  raise notice 'OK staff page per day uses work days: %', r.per_day;
end $$;
rollback;

-- ลาครึ่งวัน: ยื่น → อนุมัติ → กะเดิมอยู่ + ลาครึ่งวัน · เป้าวันนั้นครึ่งหนึ่ง
create or replace function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claim.sub', u, false) $$;
select set_config('request.headers', '{}', false);
delete from public.roster where employee_id = 'e0000000-0000-0000-0000-000000000003' and work_date between current_date + 50 and current_date + 51;
insert into public.roster (work_date, employee_id, shift_code, leave_code) values
  (current_date + 50, 'e0000000-0000-0000-0000-000000000003', 'D', null),
  (current_date + 51, 'e0000000-0000-0000-0000-000000000003', null, 'OFF');
set role authenticated;
do $$ declare rid uuid; r record; ok boolean := false; begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  if not exists (select 1 from public.my_leave_types() where code = 'SL' and allow_half) then raise exception 'FAIL SL allow_half'; end if;
  begin perform public.submit_request('leave', current_date + 51, current_date + 51, 'SL', null, null, 'x', true); exception when others then ok := sqlerrm like '%วันหยุด%'; end;
  if not ok then raise exception 'FAIL half leave on a day off should be refused'; end if;
  rid := public.submit_request('leave', current_date + 50, current_date + 50, 'SL', null, null, 'ไปหาหมอช่วงเช้า', true);
  if not (select half from public.my_requests() where id = rid) then raise exception 'FAIL my_requests half'; end if;
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  perform public.decide_request(rid, true, null);
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  select * into r from public.my_roster(current_date + 50, current_date + 50);
  if r.shift_code <> 'D' or r.half_leave_code <> 'SL' or r.half_leave_name is null then raise exception 'FAIL roster after half leave % %', r.shift_code, r.half_leave_code; end if;
  raise notice 'OK half-day leave request → roster keeps shift + half leave %', r.half_leave_name;
end $$;
reset role;
delete from public.staff_requests where employee_id = 'e0000000-0000-0000-0000-000000000003' and date_from = current_date + 50;
delete from public.roster where employee_id = 'e0000000-0000-0000-0000-000000000003' and work_date between current_date + 50 and current_date + 51;
do $$ begin
  if (select (public.game_get_setting('roster_check') ->> 'off_worked')) is null then raise exception 'FAIL roster_check setting'; end if;
  raise notice 'OK roster_check setting defaults %', public._setting('roster_check');
end $$;
do $$ begin
  if exists (select 1 from public.roles where code <> 'STAFF' and not permissions ? 'viewRosterStats') then raise exception 'FAIL viewRosterStats not seeded'; end if;
  if exists (select 1 from public.roles where code = 'STAFF' and permissions ? 'viewRosterStats') then raise exception 'FAIL viewRosterStats on STAFF'; end if;
  raise notice 'OK viewRosterStats seeded on % supervisor roles', (select count(*) from public.roles where code <> 'STAFF');
end $$;
