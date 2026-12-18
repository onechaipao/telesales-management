-- ทดสอบเลเวล/EXP · กระดานอันดับ · ฟีด · แชท (รันหลัง leads.sql, view_as.sql)
\set ON_ERROR_STOP 1
create or replace function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claim.sub', u, false) $$;
create or replace function pg_temp.fails(q text, expect text) returns void language plpgsql as $$
begin execute q; raise exception 'FAIL ควรถูกปฏิเสธ: %', q;
exception when others then
  if sqlerrm like 'FAIL%' then raise; end if;
  if sqlerrm not like '%' || expect || '%' then raise exception 'FAIL ข้อความผิด "%" (คาด "%")', sqlerrm, expect; end if;
end; $$;
select set_config('request.headers', '{}', false);
update public.employees set status = 'ทำงานอยู่' where id in ('e0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000004');
update public.profiles set active = true where email in ('da@x.com', 'ann@x.com');
-- ข้อมูลผลงาน 5 วันของดา (ถึงเป้าทุกวัน) และแอน (ครึ่งเป้า) ทีม C
insert into public.tls_daily (work_date, emp_code, employee_id, team, sales, orders, answered)
select d, 'CTLS_0002', 'e0000000-0000-0000-0000-000000000003'::uuid, 'C', 6000, 12, 40 from generate_series(current_date - 4, current_date, '1 day') d
union all select d, 'CTLS_0005', 'e0000000-0000-0000-0000-000000000004'::uuid, 'C', 2500, 5, 40 from generate_series(current_date - 4, current_date, '1 day') d
on conflict do nothing;
-- เป้ารายวัน 5,000 = เป้าเดือน ÷ วันทำงานตามแผน (ไม่มีวันหยุดในตาราง = ทุกวัน)
delete from public.roster where employee_id in ('e0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000004') and date_trunc('month', work_date) = date_trunc('month', current_date);
delete from public.sales_targets where employee_id in ('e0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000004') and month = date_trunc('month', current_date)::date;
insert into public.sales_targets (month, employee_id, sales)
select date_trunc('month', current_date)::date, e, 5000 * extract(day from date_trunc('month', current_date) + interval '1 month - 1 day')
from unnest(array['e0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000004']::uuid[]) e;
insert into public.bc_returns (month, employee_id, orders, returned) values (date_trunc('month', current_date), 'e0000000-0000-0000-0000-000000000004', 40, 8) on conflict do nothing;
set role authenticated;
do $$ declare g jsonb; n int; lb record; c int; rid uuid; rid2 uuid; mid bigint; begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');  -- ดา (พนักงาน) คำนวณเองไม่ได้
  perform pg_temp.fails($q$select public.game_nightly()$q$, 'เฉพาะผู้ดูแลระบบ');
  perform pg_temp.fails($q$select public.game_set_setting('game_rules', '{}')$q$, 'เฉพาะผู้ดูแลระบบ');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  for n in 0..4 loop perform public.game_compute_day(current_date - n); end loop;
  perform public.game_compute_month(current_date);
  perform public.game_backfill(current_date - 4);
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  g := public.my_game();
  -- ดา: perf 120×5 + conv 20×5 + streak 50 = 750 → Lv.2 Bronze
  if (g #>> '{level,exp}')::int <> 750 or (g #>> '{level,level}')::int <> 2 or g #>> '{level,rank}' <> 'Bronze' or (g ->> 'streak')::int <> 5 then raise exception 'FAIL my_game %', g #> '{level}'; end if;
  -- กระดานอันดับ: ไม่มีคอลัมน์ยอดขาย, ดาอันดับ, แอนตีกลับ 20%
  select count(*) into c from public.my_leaderboard('month');
  if c <> 2 then raise exception 'FAIL leaderboard rows %', c; end if;
  select * into lb from public.my_leaderboard('month') where emp_code = 'CTLS_0005';
  if lb.return_rate <> 20 or lb.pct_target <> 50 or lb.is_me then raise exception 'FAIL leaderboard ann %', lb; end if;
  if (select count(*) from information_schema.routines r join information_schema.parameters p on p.specific_name = r.specific_name
      where r.routine_name = 'my_leaderboard' and p.parameter_name ilike '%sales%') > 0 then raise exception 'FAIL leaderboard has sales'; end if;
  perform pg_temp.fails($q$select * from public.my_leaderboard('week')$q$, 'ช่วงเวลาไม่ถูกต้อง');
  if (select count(*) from public.my_compare(current_date - 4, current_date) where metric = 'conversion' and my_rank = 1) <> 1 then raise exception 'FAIL compare'; end if;
  -- ส่งกำลังใจ / ปรบมือ
  perform public.kudos_send('e0000000-0000-0000-0000-000000000004', 'สู้ๆ');
  perform pg_temp.fails($q$select public.kudos_send('e0000000-0000-0000-0000-000000000003', 'x')$q$, 'ตัวเองไม่ได้');
  -- ข้ามทีม: ปิด cross_feed แล้วต้องส่งไม่ได้ (ค่าเริ่มต้น Telesale Arena เปิดให้ส่งข้ามทีม)
  perform set_config('t.who', current_setting('request.jwt.claim.sub'), false);
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001'); perform public.game_set_setting('arena', '{"cross_feed": false}');
  perform pg_temp.as_user(current_setting('t.who'));
  perform pg_temp.fails($q$select public.kudos_send('e0000000-0000-0000-0000-000000000006', 'x')$q$, 'เฉพาะเพื่อนในทีม');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001'); perform public.game_set_setting('arena', '{}');
  perform pg_temp.as_user(current_setting('t.who'));
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000004');  -- แอน
  select f.id into mid from public.my_feed() f where f.kind = 'kudos' limit 1;
  if not public.feed_clap(mid) then raise exception 'FAIL clap'; end if;
  -- แชท: ห้องทีม C ของแอน = ห้องทีมของดา · ปรึกษาซุปแยกคน
  select r.id into rid from public.chat_my_rooms() r where r.kind = 'team';
  mid := public.chat_send(rid, 'สวัสดีทีม');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  if (select r.unread from public.chat_my_rooms() r where r.id = rid) <> 1 then raise exception 'FAIL unread'; end if;
  select r.id into rid2 from public.chat_my_rooms() r where r.kind = 'consult';
  perform public.chat_send(rid2, 'ขอปรึกษาเคสลูกค้า');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000004');
  perform pg_temp.fails($q$select * from public.chat_list('$q$ || rid2 || $q$')$q$, 'ไม่มีสิทธิ์อ่านห้องนี้');
  if (select count(*) from public.chat_messages where room_id = rid2) <> 0 then raise exception 'FAIL rls consult visible'; end if;
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000006');  -- เอื้อง ทีม A ไม่เห็นห้องทีม C
  if (select count(*) from public.chat_messages where room_id = rid) <> 0 then raise exception 'FAIL rls team'; end if;
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');  -- ซุป (chatSup ทุกทีม) เห็นห้องปรึกษา
  if (select count(*) from public.chat_list(rid2)) <> 1 then raise exception 'FAIL sup consult'; end if;
  -- แชทส่วนตัว: ผู้ดูแลอ่านไม่ได้ (ค่าเริ่มต้น)
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  rid := public.chat_open_dm('a0000000-0000-0000-0000-000000000004');
  mid := public.chat_send(rid, 'ส่วนตัวนะ');
  perform public.chat_report(mid);
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  perform pg_temp.fails($q$select * from public.chat_list('$q$ || rid || $q$')$q$, 'ไม่มีสิทธิ์อ่านห้องนี้');
  if (select count(*) from public.chat_reported()) <> 1 then raise exception 'FAIL reported'; end if;
  -- ปิดแชทส่วนตัว → อ่าน/ส่งไม่ได้
  perform public.game_set_setting('chat', '{"rooms": {"dm": false}}');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  perform pg_temp.fails($q$select public.chat_send('$q$ || rid || $q$', 'x')$q$, 'ไม่มีสิทธิ์ส่งข้อความ');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  perform public.game_set_setting('chat', '{}');
  raise notice 'OK game: EXP/level/streak, leaderboard without sales, kudos + clap, chat rooms + RLS + report + settings';
end $$;
reset role;
