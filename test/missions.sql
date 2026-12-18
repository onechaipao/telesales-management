-- ทดสอบภารกิจที่มอบหมาย (รันหลัง game.sql: ดา/แอน ทีม C มีผลงาน 5 วัน ดาออเดอร์วันละ 12 แอนวันละ 5 สายรับวันละ 40)
\set ON_ERROR_STOP 1
create or replace function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claim.sub', u, false) $$;
create or replace function pg_temp.fails(q text, expect text) returns void language plpgsql as $$
begin execute q; raise exception 'FAIL ควรถูกปฏิเสธ: %', q;
exception when others then
  if sqlerrm like 'FAIL%' then raise; end if;
  if sqlerrm not like '%' || expect || '%' then raise exception 'FAIL ข้อความผิด "%" (คาด "%")', sqlerrm, expect; end if;
end; $$;
select set_config('request.headers', '{}', false);
update public.roles set permissions = permissions || '{"assignMissions": true, "missionTeams": ["A"]}'::jsonb where code = 'SUP';
set role authenticated;
do $$ declare da uuid := 'e0000000-0000-0000-0000-000000000003'; ann uuid := 'e0000000-0000-0000-0000-000000000004'; m1 uuid; m2 uuid; m3 uuid; j jsonb; c int; begin
  -- ซุปดูแลทีม A มอบให้ดา (ทีม C) ไม่ได้ · พนักงานมอบไม่ได้
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
  perform pg_temp.fails(format($q$select public.mission_create('{"title":"x","metric":"orders","target":50,"mode":"each","employee_ids":["%s"],"d_from":"%s","d_to":"%s"}')$q$, da, current_date - 4, current_date + 2), 'ไม่มีสิทธิ์มอบหมาย');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  perform pg_temp.fails($q$select public.mission_list()$q$, 'ไม่มีสิทธิ์');
  perform pg_temp.fails(format($q$select public.mission_create('{"title":"x","metric":"orders","target":50,"mode":"each","employee_ids":["%s"],"d_from":"%s","d_to":"%s"}')$q$, da, current_date, current_date), 'ไม่มีสิทธิ์มอบหมาย');
  -- ผู้ดูแล: ตั้งเพดาน 150 ต่อเดือน, ภารกิจ EXP เกินเพดานต่อภารกิจไม่ได้
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  perform public.game_set_setting('missions', '{"max_exp_month": 150}');
  perform pg_temp.fails(format($q$select public.mission_create('{"title":"x","metric":"orders","target":50,"exp":200,"mode":"each","employee_ids":["%s"],"d_from":"%s","d_to":"%s"}')$q$, da, current_date, current_date), 'ไม่เกิน');
  perform pg_temp.fails(format($q$select public.mission_create('{"title":"x","metric":"orders","target":50,"mode":"each","employee_ids":["%s"],"d_from":"%s","d_to":"%s"}')$q$, da, current_date - 9, current_date - 5), 'ผ่านไปแล้ว');
  -- เป้าที่ระบบเสนอ: ดาเฉลี่ย 12 ออเดอร์/วัน
  j := public.mission_suggest(array[da], null, 'orders', current_date, current_date + 6);
  if (j ->> 'base')::numeric <> 72 or (j ->> 'suggest')::numeric <> 80 then raise exception 'FAIL suggest %', j; end if;
  j := public.mission_suggest(null, 'C', 'conversion', current_date, current_date + 6, 'team_sum');
  if (j ->> 'base')::numeric <> 21.3 then raise exception 'FAIL suggest conv %', j; end if;
end $$;
reset role;
update public.roles set permissions = permissions || '{"missionTeams": ["C"]}'::jsonb where code = 'SUP';
set role authenticated;
do $$ declare da uuid := 'e0000000-0000-0000-0000-000000000003'; ann uuid := 'e0000000-0000-0000-0000-000000000004'; m1 uuid; m2 uuid; m3 uuid; j jsonb; c int; begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
  -- รายคน: ดาออเดอร์ 50 (ทำได้ 60 แล้ว = สำเร็จทันที) · ทั้งทีมรายคน: ออเดอร์ 40 (ดาสำเร็จ แอน 25 ยังไม่) · ทีมรวม Conversion 25% (ได้ 21.3%)
  m1 := public.mission_create(jsonb_build_object('title', 'ปิด 50 ออเดอร์', 'metric', 'orders', 'target', 50, 'exp', 80, 'mode', 'each', 'employee_ids', jsonb_build_array(da), 'd_from', current_date - 4, 'd_to', current_date + 2));
  m2 := public.mission_create(jsonb_build_object('title', 'ทั้งทีม 40 ออเดอร์', 'metric', 'orders', 'target', 40, 'exp', 100, 'mode', 'each', 'team', 'C', 'd_from', current_date - 4, 'd_to', current_date + 2));
  m3 := public.mission_create(jsonb_build_object('title', 'ทีม Conversion 25%', 'metric', 'conversion', 'target', 25, 'exp', 50, 'mode', 'team_sum', 'team', 'C', 'd_from', current_date - 4, 'd_to', current_date));
  select jsonb_array_length(x -> 'members') into c from jsonb_array_elements(public.mission_list('active')) x where (x ->> 'id')::uuid = m2;
  if c <> 2 then raise exception 'FAIL team each members %', c; end if;
  j := public.mission_list('active');
  if jsonb_array_length(j) <> 3 then raise exception 'FAIL list %', jsonb_array_length(j); end if;
  -- พนักงานเห็นภารกิจของตัวเอง (ใหม่) · ภารกิจทีมรวมเห็นแค่ยอดรวม
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000004');
  j := public.my_missions();
  if jsonb_array_length(j) <> 2 then raise exception 'FAIL ann missions %', j; end if;
  if (select count(*) from jsonb_array_elements(j) x where x ? 'members') > 0 then raise exception 'FAIL ann sees members'; end if;
  if (select (x ->> 'team_value')::numeric from jsonb_array_elements(j) x where x ->> 'mode' = 'team_sum') <> 21.3 then raise exception 'FAIL team value'; end if;
  if not (select bool_and((x ->> 'new')::boolean) from jsonb_array_elements(j) x) then raise exception 'FAIL new flag'; end if;
  perform public.my_missions_seen();
  if (select bool_or((x ->> 'new')::boolean) from jsonb_array_elements(public.my_missions()) x) then raise exception 'FAIL seen'; end if;
  -- ตัดสินผล: ดาได้ 80 + 70 (ติดเพดาน 150) · แอนยังไม่สำเร็จ · ภารกิจทีมยังไม่จบช่วง
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  perform public.game_nightly();
  select coalesce(sum(points), 0) into c from public.exp_ledger where employee_id = da and kind = 'mission';
  if c <> 150 then raise exception 'FAIL da mission exp %', c; end if;
  select count(*) into c from public.exp_ledger where employee_id = ann and kind = 'mission';
  if c <> 0 then raise exception 'FAIL ann exp %', c; end if;
  if (select x ->> 'status' from jsonb_array_elements(public.mission_list('all')) x where (x ->> 'id')::uuid = m1) <> 'ended' then raise exception 'FAIL m1 settled'; end if;
  perform public.game_nightly();  -- รันซ้ำไม่ให้ซ้ำ
  select coalesce(sum(points), 0) into c from public.exp_ledger where employee_id = da and kind = 'mission';
  if c <> 150 then raise exception 'FAIL rerun %', c; end if;
  -- ภารกิจรายวัน 3 วัน → 3 แถวกลุ่มเดียวกัน · พนักงานเห็นแค่ของวันนี้
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
  m1 := public.mission_create(jsonb_build_object('title', 'วันละ 10 ออเดอร์', 'metric', 'orders', 'target', 10, 'exp', 10, 'mode', 'each', 'repeat', 'daily',
          'employee_ids', jsonb_build_array(da), 'd_from', current_date, 'd_to', current_date + 2));
  select count(*) into c from jsonb_array_elements(public.mission_list('active')) x where x ->> 'title' = 'วันละ 10 ออเดอร์' and x ->> 'group_id' is not null;
  if c <> 3 then raise exception 'FAIL daily rows %', c; end if;
  perform pg_temp.fails(format($q$select public.mission_create('{"title":"x","metric":"orders","target":5,"mode":"each","repeat":"daily","employee_ids":["%s"],"d_from":"%s","d_to":"%s"}')$q$, da, current_date, current_date + 40), 'ไม่เกิน 31 วัน');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  select count(*) into c from jsonb_array_elements(public.my_missions()) x where x ->> 'title' = 'วันละ 10 ออเดอร์';
  if c <> 1 then raise exception 'FAIL staff daily view %', c; end if;
  -- ยกเลิกได้ · ซุปทีม C ยกเลิก m2
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
  perform public.mission_cancel(m2);
  if exists (select 1 from jsonb_array_elements(public.mission_list('active')) x where (x ->> 'id')::uuid = m2)
     or (select x ->> 'status' from jsonb_array_elements(public.mission_list('ended')) x where (x ->> 'id')::uuid = m2) <> 'cancelled' then raise exception 'FAIL cancel'; end if;
  perform set_config('t.m3', m3::text, false);
end $$;
reset role;
update public.missions set d_from = current_date - 5, d_to = current_date - 1 where id = current_setting('t.m3')::uuid;
set role authenticated;
do $$ declare c int; begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  perform public.mission_settle();
  if (select x ->> 'status' <> 'ended' or x -> 'members' @> '[{"done": true}]' from jsonb_array_elements(public.mission_list('all')) x where x ->> 'id' = current_setting('t.m3'))
    then raise exception 'FAIL team mission should end failed'; end if;
  raise notice 'OK missions: permission + team scope, suggest, each/team/team_sum, instant success, month cap, no double pay, cancel, staff sees team total only';
end $$;
reset role;
-- ตัววัดจากลีด: เทียบกับการนับตรงจากตาราง (ข้อมูลลีดจาก leads.sql)
do $$ declare e uuid; called int; sold int; v jsonb; p text; begin
  select rr.employee_id, l.data ->> 'p' into e, p from public.lead_rounds rr join public.leads l on l.id = rr.lead_id
  where rr.outcome in ('ขายได้-COD', 'ขายได้-นัดจัดส่ง') and rr.employee_id is not null limit 1;
  if e is null then raise notice 'skip lead metrics: no sold lead in fixtures'; return; end if;
  select count(distinct ev.round_id) into called from public.lead_events ev join public.lead_rounds rr on rr.id = ev.round_id
  where rr.employee_id = e and ev.kind = 'update' and ev.detail -> 'values' ? 'last' and (ev.at at time zone 'Asia/Bangkok')::date between current_date - 30 and current_date;
  select count(*) into sold from public.lead_rounds rr where rr.employee_id = e and rr.outcome in ('ขายได้-COD', 'ขายได้-นัดจัดส่ง')
    and exists (select 1 from public.lead_events ev where ev.round_id = rr.id and ev.detail -> 'values' ->> 'last' = rr.outcome);
  if public._mission_value(array[e], 'lead_called', current_date - 30, current_date) <> called then raise exception 'FAIL lead_called'; end if;
  if public._mission_value(array[e], 'lead_sold', current_date - 30, current_date) <> sold then raise exception 'FAIL lead_sold'; end if;
  if public._mission_value(array[e], 'lead_close', current_date - 30, current_date) <> round(sold * 100.0 / nullif(called, 0), 1) then raise exception 'FAIL lead_close'; end if;
  if public._mission_value(array[e], 'lead_sold', current_date - 30, current_date, jsonb_build_object('product', 'ไม่มีสินค้านี้แน่นอน')) <> 0 then raise exception 'FAIL product filter'; end if;
  if p is not null and public._mission_value(array[e], 'lead_sold', current_date - 30, current_date, jsonb_build_object('product', p)) < 1 then raise exception 'FAIL product match'; end if;
  raise notice 'OK mission lead metrics: called %, sold %, product filter', called, sold;
end $$;
-- หน้าคุณภาพการขาย: my_qa_detail ต้องรันได้ (เคยพัง: column "team" ambiguous)
insert into public.qam_people (emp_code, employee_id, month, staff_view, fetched_at)
values ('CTLS_TEST', 'e0000000-0000-0000-0000-000000000003', date_trunc('month', current_date)::date,
        '{"evaluations": 26, "qa_score": 0.52, "criteria": [{"code": "C1", "avg": 2.54}], "team": {"staff": 30}}', now())
on conflict do nothing;
set role authenticated;
do $$ declare j jsonb; begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  j := public.my_qa_detail(null);
  if j is null or j -> 'criteria' -> 0 ->> 'code' <> 'C1' or (j -> 'team_avg' ->> 'C1')::numeric <> 2.54 then raise exception 'FAIL my_qa_detail %', j; end if;
  j := public.my_today_leads();
  if j ->> 'date' is null or (j ->> 'called') is null then raise exception 'FAIL my_today_leads %', j; end if;
  raise notice 'OK my_qa_detail + my_today_leads';
end $$;
reset role;
