\set ON_ERROR_STOP 1
create or replace function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claim.sub', u, false) $$;
create or replace function pg_temp.fails(q text, expect text) returns void language plpgsql as $$
begin execute q; raise exception 'FAIL ควรถูกปฏิเสธ: %', q;
exception when others then if sqlerrm like 'FAIL%' then raise; end if;
  if sqlerrm not like '%' || expect || '%' then raise exception 'FAIL ข้อความผิด "%" (คาด "%")', sqlerrm, expect; end if; end; $$;
create or replace function pg_temp.st(d uuid) returns text language sql as $$ select x ->> 'status' from jsonb_array_elements(public.arena_duels()) x where (x ->> 'id')::uuid = d $$;
select set_config('request.headers', '{}', false);
set role authenticated;
do $$ declare j jsonb; d1 uuid; d2 uuid; d3 uuid; d4 uuid; d5 uuid; d6 uuid; s text; begin
  -- พนักงานเสนอดวลไม่ได้ · ตัววัดเงินบาทใช้ไม่ได้
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  perform pg_temp.fails($q$select public.duel_propose('{"kind":"person","a_emp":"e0000000-0000-0000-0000-000000000003","b_emp":"e0000000-0000-0000-0000-000000000004","metric":"orders"}')$q$, 'เฉพาะผู้ดูแลและหัวหน้า');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  perform pg_temp.fails($q$select public.duel_propose('{"kind":"person","a_emp":"e0000000-0000-0000-0000-000000000003","b_emp":"e0000000-0000-0000-0000-000000000004","metric":"sales"}')$q$, 'ใช้ท้าดวลไม่ได้');
  perform pg_temp.fails($q$select public.duel_create('{"b_emp":"e0000000-0000-0000-0000-000000000004","metric":"orders"}')$q$, 'เสนอท้าดวล');
  perform pg_temp.fails($q$select public.duel_propose('{"kind":"group","members":["e0000000-0000-0000-0000-000000000003","e0000000-0000-0000-0000-000000000004"],"metric":"orders"}')$q$, 'อย่างน้อย 3 คน');
  -- 1) คนกับคน แบบรับ/ปฏิเสธได้: ต้องรับทั้งสองคน
  d1 := public.duel_propose('{"kind":"person","a_emp":"e0000000-0000-0000-0000-000000000003","b_emp":"e0000000-0000-0000-0000-000000000004","metric":"lead_calls","mode":"optional","exp":40}');
  -- 2) คนกับค่าเฉลี่ยทีม แบบบังคับ
  d2 := public.duel_propose('{"kind":"p_team","a_emp":"e0000000-0000-0000-0000-000000000003","b_team":"A","metric":"orders","mode":"mandatory"}');
  -- 3) ทีมกับค่าเฉลี่ยบริษัท (เริ่มทันที)
  d3 := public.duel_propose('{"kind":"team_co","a_team":"C","metric":"promo_orders","mode":"optional"}');
  -- 4) กลุ่ม 3 คน แบบรับได้ (คนหนึ่งปฏิเสธ ยังเหลือ 2 คน = เริ่ม)
  d4 := public.duel_propose('{"kind":"group","members":["e0000000-0000-0000-0000-000000000003","e0000000-0000-0000-0000-000000000004","e0000000-0000-0000-0000-000000000006"],"metric":"orders","mode":"optional"}');
  -- 5) ทีมกับทีม
  d5 := public.duel_propose('{"kind":"team","a_team":"A","b_team":"C","metric":"pct_target"}');
  s := pg_temp.st(d2); if s <> 'active' then raise exception 'FAIL mandatory %', s; end if;
  s := pg_temp.st(d3); if s <> 'active' then raise exception 'FAIL team_co %', s; end if;
  s := pg_temp.st(d1); if s <> 'pending' then raise exception 'FAIL optional %', s; end if;
  -- ผู้ดูแลเห็นทุกดวล + จัดการได้
  j := public.arena_duels(); if (select count(*) from jsonb_array_elements(j) x where (x ->> 'can_manage')::boolean) < 5 then raise exception 'FAIL admin list'; end if;
  -- ตั้ง "ดวลของพนักงานต้องอนุมัติ"
  perform public.game_set_setting('arena', jsonb_set(public.game_get_setting('arena'), '{duels,approve_staff}', 'true'));
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  j := public.arena_duels();
  if not (select (x ->> 'need_reply')::boolean from jsonb_array_elements(j) x where (x ->> 'id')::uuid = d1) then raise exception 'FAIL need reply'; end if;
  if exists (select 1 from jsonb_array_elements(j) x where x::text like '%฿%') then raise exception 'FAIL baht'; end if;
  perform pg_temp.fails(format('select public.duel_respond(%L, true)', d2), 'ตอบคำท้านี้ไม่ได้');   -- ดวลบังคับปฏิเสธ/รับไม่ได้
  perform public.duel_respond(d1, true);
  perform public.duel_respond(d4, false);
  d6 := public.duel_create('{"b_emp":"e0000000-0000-0000-0000-000000000006","metric":"orders"}');
  s := pg_temp.st(d6); if s <> 'review' then raise exception 'FAIL approve_staff %', s; end if;
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000004');
  perform public.duel_respond(d1, true); perform public.duel_respond(d4, true);
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000006');
  perform public.duel_respond(d4, true);
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  s := pg_temp.st(d1); if s <> 'active' then raise exception 'FAIL both accepted %', s; end if;
  s := pg_temp.st(d4); if s <> 'active' or (select jsonb_array_length(x -> 'results') from jsonb_array_elements(public.arena_duels()) x where (x ->> 'id')::uuid = d4) <> 2 then raise exception 'FAIL group %', s; end if;
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');   -- หัวหน้าอนุมัติดวลพนักงาน + ยกเลิกดวลทีม
  perform public.duel_review(d6, true);
  perform public.duel_cancel(d5);
  s := pg_temp.st(d6); if s <> 'pending' then raise exception 'FAIL review %', s; end if;
  perform set_config('t.ids', concat_ws(',', d1, d2, d3, d4), false);
end $$;
reset role;
update public.duels set d_from = current_date - 3, d_to = current_date - 1 where id = any(string_to_array(current_setting('t.ids'), ',')::uuid[]);
set role authenticated;
do $$ declare c int; begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  perform public.game_set_setting('arena', jsonb_set(public.game_get_setting('arena'), '{duels,approve_staff}', 'false'));
  perform public.duel_settle();
end $$;
reset role;
do $$ declare c int; begin
  select count(*) into c from public.duels where id = any(string_to_array(current_setting('t.ids'), ',')::uuid[]) and status = 'done' and winner is not null;
  if c <> 4 then raise exception 'FAIL settled %', c; end if;
  if (select jsonb_typeof(results) from public.duels where kind = 'group' and status = 'done' limit 1) <> 'array' then raise exception 'FAIL group results'; end if;
  raise notice 'OK duel propose: person/team/person-vs-team-avg/team-vs-company/group, optional vs mandatory, staff approval, cancel, settle, no baht';
end $$;
reset role;
-- v1.33.37 แหล่งข้อมูลดวล: ลีด (ค่าเริ่มต้น) / BC · ทุกความยาวใช้แหล่งเดียวกัน · BC รอข้อมูลวันสุดท้าย
do $$ declare e uuid; dl uuid; db uuid; d public.duels; v1 numeric; v2 numeric; begin
  select (x ->> 'employee_id')::uuid into e from jsonb_array_elements(public._daily_rows(current_date - 1)) x order by (x ->> 'orders')::int desc nulls last limit 1;
  -- ลีดวันเดียว = ตัวเลข "วันนี้ (จากลีด)" ของวันนั้น
  v1 := public._duel_value(array[e], 'orders', current_date - 1, current_date - 1, 'lead');
  select (x ->> 'orders')::numeric into v2 from jsonb_array_elements(public._daily_rows(current_date - 1)) x where (x ->> 'employee_id')::uuid = e;
  if v1 <> coalesce(v2, 0) then raise exception 'FAIL lead 1-day % vs daily_rows %', v1, v2; end if;
  -- ลีดหลายวัน = ผลรวมรายวันจากลีด
  select coalesce(sum((x ->> 'orders')::numeric), 0) into v2 from generate_series(current_date - 3, current_date - 1, interval '1 day') g,
    jsonb_array_elements(public._daily_rows(g::date)) x where (x ->> 'employee_id')::uuid = e;
  v1 := public._duel_value(array[e], 'orders', current_date - 3, current_date - 1, 'lead');
  if v1 <> v2 then raise exception 'FAIL lead 3-day % vs sum %', v1, v2; end if;
  if public._duel_src('conversion', 'lead') <> 'bc' or public._duel_src('lead_called', 'bc') <> 'lead' or public._duel_src('orders', null) <> 'lead' then raise exception 'FAIL src rules'; end if;
  -- ตัดสิน: ลีดจบเมื่อวาน = พร้อม · BC จบเมื่อวานแต่ข้อมูลนำเข้ายังไม่ถึง = รอ · เกิน 2 วัน = พร้อม
  insert into public.duels (kind, a_emp, b_emp, metric, d_from, d_to, status, source) values ('person', e, e, 'orders', current_date - 2, current_date - 1, 'active', 'lead') returning * into d;
  if not public._duel_ready(d) then raise exception 'FAIL lead ready'; end if;
  delete from public.tls_daily where work_date >= current_date - 1;
  insert into public.duels (kind, a_emp, b_emp, metric, d_from, d_to, status, source) values ('person', e, e, 'orders', current_date - 2, current_date - 1, 'active', 'bc') returning * into d;
  if public._duel_ready(d) then raise exception 'FAIL bc should wait for import'; end if;
  d.d_to := current_date - 3; if not public._duel_ready(d) then raise exception 'FAIL bc fallback after 2 days'; end if;
  raise notice 'OK duel source: lead = real-time sum (1 and 3 days match home "today"), BC waits for last-day import (max 2 days)';
end $$;
