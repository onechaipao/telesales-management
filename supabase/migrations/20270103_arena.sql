-- ===== 2027-01-03 Telesale Arena: ข้ามทีม (ลีกทีม · อันดับทั้งบริษัท · ความเคลื่อนไหวรวม · ท้าดวล · ภารกิจทั้งบริษัท) =====
-- พนักงานไม่เห็นยอดขายเป็นบาทของคนอื่น (เห็นออเดอร์ / % เป้า / Conversion) · ทีมชนะประจำสัปดาห์ได้ EXP ทุกคน (ตั้งค่าได้)
-- แชท: ห้องรวมเปิดเป็นค่าเริ่มต้น · คุยส่วนตัวได้เฉพาะในทีม (+ หัวหน้า) เว้นแต่ผู้ดูแลเปิด dm_cross

create or replace function public._game_defaults(p_key text)
returns jsonb language sql immutable as $$
  select case p_key
    when 'game_rules' then '{
      "daily": {"perf_per_pct": 1, "perf_cap": 150, "conv_above_team": 20, "leads_done": 10, "callbacks_done": 10, "streak_days": 5, "streak_bonus": 50},
      "monthly": {"month_target": 500, "qa_excellent": 400, "qa_good": 200, "excellent_case": 50, "improved_topic": 100, "improved_max": 3,
                  "return_min_orders": 30, "return_lt5": 400, "return_lt10": 200, "return_high_pct": 15, "return_high": -100,
                  "sales_low_pct": 60, "sales_low": -100, "qa_low_pct": 60, "qa_low": -100},
      "instant": {"qa_risk": -100, "qa_critical": -300, "callback_late": -10},
      "ranks": [{"name": "Bronze", "levels": 5, "exp": 400}, {"name": "Silver", "levels": 5, "exp": 800}, {"name": "Gold", "levels": 5, "exp": 1200},
                {"name": "Platinum", "levels": 5, "exp": 1600}, {"name": "Diamond", "levels": 5, "exp": 2000}, {"name": "Master", "levels": 5, "exp": 2400},
                {"name": "Grandmaster", "levels": 0, "exp": 2800}],
      "kudos_per_day": 5}'::jsonb
    when 'qa_staff' then '{"show_criteria": true, "mode": "number", "min_cases": 5, "show_team_avg": true, "show_prev": true}'::jsonb
    when 'qa_advice' then '{}'::jsonb
    when 'chat' then '{
      "rooms": {"team": true, "consult": true, "dm": true, "all": true}, "dm_cross": false,
      "admin_read": {"team": false, "consult": false, "dm": false, "all": false},
      "keep_days": {"team": 180, "consult": 365, "dm": 180, "all": 180},
      "report": true, "warn_phone": true, "files": false, "hours": null}'::jsonb
    when 'missions' then public._mission_defaults()
    when 'arena' then '{"enabled": true, "cross_board": true, "cross_feed": true,
      "league": {"enabled": true, "win_points": 3, "second_points": 1, "weekly_bonus_exp": 50},
      "duels": {"enabled": true, "exp": 30, "max_days": 7, "max_open": 3,
                "metrics": ["orders", "pct_target", "conversion", "answered", "called", "lead_sold", "days_hit"]}}'::jsonb
    else '{}'::jsonb end
$$;

create or replace function public.game_get_setting(p_key text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if p_key not in ('game_rules', 'qa_staff', 'qa_advice', 'chat', 'missions', 'arena') then raise exception 'ไม่รู้จักการตั้งค่า %', p_key; end if;
  if not public.is_active_user() and public.my_employee() is null then raise exception 'ไม่มีสิทธิ์'; end if;
  return public._setting(p_key);
end; $$;
create or replace function public.game_set_setting(p_key text, p_value jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm('manageUsers') then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  if p_key not in ('game_rules', 'qa_staff', 'qa_advice', 'chat', 'missions', 'arena') then raise exception 'ไม่รู้จักการตั้งค่า %', p_key; end if;
  if jsonb_typeof(p_value) <> 'object' then raise exception 'ค่าต้องเป็น object'; end if;
  insert into public.app_settings (key, value, updated_at) values (p_key, p_value, now())
    on conflict (key) do update set value = excluded.value, updated_at = now();
  insert into public.game_setting_log (key, value) values (p_key, p_value);
end; $$;

-- ผู้ที่ดู Arena ได้: พนักงาน (ทุกทีม) หรือหัวหน้า/ผู้ดูแล
create or replace function public._arena_viewer() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((public._setting('arena') ->> 'enabled')::boolean, true) and (public.my_employee() is not null or public.is_active_user())
$$;

-- รายงานรายคนของวัน (ใช้ร่วม: รายงานประจำวันของหัวหน้า + ศึกทีมสดของ Arena)
create or replace function public._daily_rows(p_date date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  return coalesce((select jsonb_agg(x order by x ->> 'team', x ->> 'emp_code') from (
    select jsonb_build_object('employee_id', e.id, 'emp_code', e.emp_code, 'nickname', e.nickname, 'team', e.team,
      'shift', ro.shift_code, 'leave', ro.leave_code, 'target', t.target,
      'held', lv.held, 'called', lv.called, 'contact', lv.contact, 'orders', lv.orders + sv.n, 'amt', lv.amt + sv.amt,
      'answered', d.answered, 'talk_hours', d.talk_hours, 'tls_sales', d.sales, 'tls_orders', d.orders) x
    from public.employees e
    join public.employee_statuses st on st.name = e.status and st.is_active
    left join public.roster ro on ro.employee_id = e.id and ro.work_date = p_date
    left join public.daily_targets t on t.employee_id = e.id and t.work_date = p_date
    left join public.tls_daily d on d.employee_id = e.id and d.work_date = p_date
    left join lateral (select count(*)::int n, coalesce(sum(s.total), 0) amt from public.lead_sales s
      where s.employee_id = e.id and s.deleted_at is null and (s.created_at at time zone 'Asia/Bangkok')::date = p_date) sv on true
    left join lateral (
      with r as (
        select rr.id, rr.outcome, rr.data,
          (select ev.detail -> 'values' ->> 'last' from public.lead_events ev where ev.round_id = rr.id and ev.kind = 'update' and ev.detail -> 'values' ? 'last'
             and (ev.at at time zone 'Asia/Bangkok')::date = p_date order by ev.at desc limit 1) last_today,
          exists (select 1 from public.lead_sales s where s.round_id = rr.id and s.deleted_at is null) has_sales
        from public.lead_rounds rr
        where rr.employee_id = e.id and rr.assigned_at is not null and (rr.assigned_at at time zone 'Asia/Bangkok')::date <= p_date
          and (rr.closed_at is null or (rr.closed_at at time zone 'Asia/Bangkok')::date >= p_date)
      ), o as (select label, flags from public.lead_field_options where field_key = 'last')
      select count(*)::int held, count(last_today)::int called,
        count(*) filter (where last_today is not null and not exists (select 1 from o where o.label = r.last_today and coalesce((o.flags ->> 'no_contact')::boolean, false)))::int contact,
        count(*) filter (where not has_sales and exists (select 1 from o where o.label = r.last_today and coalesce((o.flags ->> 'needs_order')::boolean, false)))::int orders,
        coalesce(sum(case when (r.data ->> 'amt') ~ '^-?[0-9]+(\.[0-9]+)?$' then (r.data ->> 'amt')::numeric end)
          filter (where not has_sales and exists (select 1 from o where o.label = r.last_today and coalesce((o.flags ->> 'needs_order')::boolean, false))), 0) amt
      from r) lv on true
    where e.team is not null) z), '[]'::jsonb);
end; $$;
create or replace function public.daily_report(p_date date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_active_user() then raise exception 'ไม่มีสิทธิ์ดูรายงาน'; end if;
  return public._daily_rows(p_date);
end; $$;

-- ศึกวันนี้ (สด จากลีด): % เป้าและออเดอร์รายทีม ไม่ส่งยอดบาท
create or replace function public.arena_today()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t date := public._bkk_today(); me uuid := public.my_employee();
begin
  if not public._arena_viewer() then raise exception 'ไม่มีสิทธิ์'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('team', team, 'orders', orders, 'people', people,
      'pct', case when target > 0 then round(amt / target * 100, 1) end, 'mine', team = (select e.team from public.employees e where e.id = me))
      order by case when target > 0 then amt / target end desc nulls last, orders desc) from (
    select x ->> 'team' team, sum((x ->> 'orders')::int) orders, count(*) filter (where x ->> 'leave' is null) people,
           sum((x ->> 'amt')::numeric) amt, sum(coalesce((x ->> 'target')::numeric, 0)) target
    from jsonb_array_elements(public._daily_rows(t)) x group by 1) z), '[]'::jsonb);
end; $$;

-- ลีกทีม: แต่ละวันที่มีผลงาน (นำเข้าแล้ว) ทีมที่ % เป้าสูงสุดได้แต้มชนะ อันดับ 2 ได้แต้มรอง
create or replace function public._arena_days(p_from date, p_to date)
returns table (day date, team text, pct numeric, orders int, people int, place int)
language sql stable security definer set search_path = public as $$
  with d as (
    select x.work_date as day, e.team, sum(x.sales) filter (where dt.target > 0) s, sum(dt.target) filter (where x.sales is not null) tg,
           sum(x.orders)::int orders, count(distinct e.id)::int people
    from public.tls_daily x join public.employees e on e.id = x.employee_id
    left join public.daily_targets dt on dt.employee_id = x.employee_id and dt.work_date = x.work_date
    where x.work_date between p_from and p_to and e.team is not null and x.sales is not null
    group by 1, 2)
  select day, team, round(s / nullif(tg, 0) * 100, 1), orders, people,
         rank() over (partition by day order by s / nullif(tg, 0) desc nulls last)::int
  from d
$$;

create or replace function public.arena_league(p_period text default 'week', p_date date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d date := coalesce(p_date, public._bkk_today()); f date; t date; cfg jsonb := public._setting('arena') -> 'league'; me uuid := public.my_employee();
  w int := coalesce((cfg ->> 'win_points')::int, 3); s int := coalesce((cfg ->> 'second_points')::int, 1);
begin
  if not public._arena_viewer() then raise exception 'ไม่มีสิทธิ์'; end if;
  if p_period = 'month' then f := date_trunc('month', d)::date; t := (date_trunc('month', d) + interval '1 month - 1 day')::date;
  else f := date_trunc('week', d)::date; t := f + 6; end if;
  return jsonb_build_object('from', f, 'to', t, 'win_points', w, 'second_points', s,
    'my_team', (select e.team from public.employees e where e.id = me),
    'teams', coalesce((select jsonb_agg(jsonb_build_object('team', team, 'points', points, 'wins', wins, 'pct', pct, 'orders', orders) order by points desc, pct desc nulls last) from (
      select team, sum(case place when 1 then w when 2 then s else 0 end)::int points, count(*) filter (where place = 1)::int wins,
             round(avg(pct), 1) pct, sum(orders)::int orders
      from public._arena_days(f, least(t, public._bkk_today())) group by team) z), '[]'::jsonb),
    'days', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'ranking', r) order by day) from (
      select day, jsonb_agg(jsonb_build_object('team', team, 'pct', pct, 'place', place) order by place) r from public._arena_days(f, least(t, public._bkk_today())) group by day) z), '[]'::jsonb),
    'champions', coalesce((select jsonb_agg(jsonb_build_object('week', week_start, 'team', team, 'points', points) order by week_start desc)
      from (select * from public.arena_champions order by week_start desc limit 8) c), '[]'::jsonb));
end; $$;

create table if not exists public.arena_champions (
  week_start date primary key, team text not null, points int not null, settled_at timestamptz not null default now());
alter table public.arena_champions enable row level security;

-- ปิดสัปดาห์ (ทุกคืน: สัปดาห์ที่จบแล้วและยังไม่ได้ปิด ย้อน 4 สัปดาห์) · ทีมแชมป์ได้ EXP ทุกคน + ข่าวในความเคลื่อนไหวรวม
create or replace function public.arena_settle_weeks()
returns int language plpgsql security definer set search_path = public as $$
declare cfg jsonb := public._setting('arena') -> 'league'; wk date; champ record; n int := 0; bonus int := coalesce((cfg ->> 'weekly_bonus_exp')::int, 0);
  w int := coalesce((cfg ->> 'win_points')::int, 3); s int := coalesce((cfg ->> 'second_points')::int, 1);
begin
  perform public._game_guard();
  if not coalesce((cfg ->> 'enabled')::boolean, true) then return 0; end if;
  for wk in select generate_series(date_trunc('week', public._bkk_today())::date - 28, date_trunc('week', public._bkk_today())::date - 7, interval '7 days')::date loop
    continue when exists (select 1 from public.arena_champions where week_start = wk);
    select team, sum(case place when 1 then w when 2 then s else 0 end)::int pts, avg(pct) ap into champ
    from public._arena_days(wk, wk + 6) group by team order by 2 desc, 3 desc nulls last limit 1;
    continue when champ.team is null;
    insert into public.arena_champions (week_start, team, points) values (wk, champ.team, champ.pts);
    if bonus > 0 then
      insert into public.exp_ledger (employee_id, day, kind, ref, points, note)
      select e.id, wk + 6, 'league', wk::text, bonus, 'ทีม ' || champ.team || ' แชมป์ประจำสัปดาห์'
      from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active where e.team = champ.team
      on conflict (employee_id, kind, day, ref) do nothing;
    end if;
    insert into public.team_feed (team, kind, body) values ('*', 'league_champion', jsonb_build_object('team', champ.team, 'week', wk, 'points', champ.pts));
    n := n + 1;
  end loop;
  return n;
end; $$;

-- อันดับทั้งบริษัท (รายวัน / สัปดาห์ / เดือน) ไม่มียอดบาท
drop function if exists public.arena_board(text, date);  -- v1.33.3 เปลี่ยนคอลัมน์ผลลัพธ์ (ติดตั้งซ้ำได้)
create or replace function public.arena_board(p_period text default 'month', p_date date default null)
returns table (nickname text, emp_code text, team text, is_me boolean, orders bigint, pct_target numeric, conversion numeric, qa_score numeric, return_rate numeric, level int, rank text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee(); d date := coalesce(p_date, public._bkk_today()); f date; t date;
begin
  if not public._arena_viewer() or not coalesce((public._setting('arena') ->> 'cross_board')::boolean, true) then raise exception 'ปิดอันดับทั้งบริษัทอยู่'; end if;
  if p_period not in ('day', 'week', 'month') then raise exception 'ช่วงเวลาไม่ถูกต้อง'; end if;
  if p_period = 'day' then f := d; t := d; elsif p_period = 'week' then f := date_trunc('week', d)::date; t := least(d, f + 6);
  else f := date_trunc('month', d)::date; t := least(d, (date_trunc('month', d) + interval '1 month - 1 day')::date); end if;
  return query
  select e.nickname, e.emp_code, e.team, e.id = me,
         sum(x.orders)::bigint,
         case when sum(dt.target) filter (where x.sales is not null) > 0
              then round(sum(x.sales) filter (where dt.target is not null) / sum(dt.target) filter (where x.sales is not null) * 100, 1) end,
         case when sum(x.answered) > 0 then round(sum(x.orders)::numeric / sum(x.answered) * 100, 1) end,
         case when p_period = 'month' then (select round((q.staff_view ->> 'qa_score')::numeric * 100, 1) from public.qam_people q
                                            where q.employee_id = e.id and q.month = f and coalesce((q.staff_view ->> 'evaluations')::int, 0) > 0 limit 1) end,
         case when p_period = 'month' then (select round(b.returned::numeric / nullif(b.orders, 0) * 100, 1) from public.bc_returns b where b.employee_id = e.id and b.month = f) end,
         gs.level, public._rank_of_level(gs.level, public._setting('game_rules')) ->> 'rank'
  from public.employees e
  join public.employee_statuses s on s.name = e.status and s.is_active
  left join public.game_state gs on gs.employee_id = e.id
  left join public.tls_daily x on x.employee_id = e.id and x.work_date between f and t
  left join public.daily_targets dt on dt.employee_id = e.id and dt.work_date = x.work_date and dt.target > 0
  where e.team is not null
  group by e.id, e.nickname, e.emp_code, e.team, gs.level
  having count(x.work_date) > 0 or e.id = me;
end; $$;

-- ความเคลื่อนไหวรวมทุกทีม (+ ข่าวรวมของบริษัท team = '*')
create or replace function public.arena_feed()
returns table (id bigint, kind text, at timestamptz, team text, nickname text, emp_code text, body jsonb, claps int, clapped boolean, mine boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee();
begin
  if not public._arena_viewer() or not coalesce((public._setting('arena') ->> 'cross_feed')::boolean, true) then raise exception 'ปิดความเคลื่อนไหวรวมอยู่'; end if;
  return query select f.id, f.kind, f.at, coalesce(e.team, f.team), e.nickname, e.emp_code,
    f.body || case when f.kind = 'kudos' then jsonb_build_object('to_nickname', x.nickname, 'to_team', x.team) else '{}'::jsonb end,
    (select count(*)::int from public.feed_claps c where c.feed_id = f.id), exists (select 1 from public.feed_claps c where c.feed_id = f.id and c.employee_id = me), f.employee_id = me
  from public.team_feed f left join public.employees e on e.id = f.employee_id left join public.employees x on f.kind = 'kudos' and x.id = (f.body ->> 'to')::uuid
  where f.at > now() - interval '14 days' order by f.at desc limit 80;
end; $$;

-- ปรบมือ / ส่งกำลังใจ ข้ามทีมได้เมื่อเปิด cross_feed
create or replace function public.feed_clap(p_id bigint)
returns boolean language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); v_cross boolean := coalesce((public._setting('arena') ->> 'cross_feed')::boolean, true);
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if not exists (select 1 from public.team_feed f join public.employees e on e.id = me where f.id = p_id and (v_cross or f.team = e.team)) then raise exception 'ไม่พบรายการ'; end if;
  if exists (select 1 from public.feed_claps where feed_id = p_id and employee_id = me) then
    delete from public.feed_claps where feed_id = p_id and employee_id = me; return false;
  end if;
  insert into public.feed_claps (feed_id, employee_id) values (p_id, me); return true;
end; $$;
create or replace function public.kudos_send(p_to uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); tm text; lim int := coalesce((public._setting('game_rules') ->> 'kudos_per_day')::int, 5);
  v_cross boolean := coalesce((public._setting('arena') ->> 'cross_feed')::boolean, true);
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if p_to = me then raise exception 'ส่งกำลังใจให้ตัวเองไม่ได้'; end if;
  select team into tm from public.employees where id = me;
  if not exists (select 1 from public.employees x join public.employee_statuses st on st.name = x.status and st.is_active where x.id = p_to and (v_cross or x.team = tm)) then raise exception 'ส่งได้เฉพาะเพื่อนในทีม'; end if;
  if (select count(*) from public.team_feed where employee_id = me and kind = 'kudos' and (at at time zone 'Asia/Bangkok')::date = public._bkk_today()) >= lim then
    raise exception 'วันนี้ส่งกำลังใจครบ % ครั้งแล้ว', lim;
  end if;
  insert into public.team_feed (team, employee_id, kind, body) values (tm, me, 'kudos', jsonb_build_object('to', p_to, 'note', left(trim(coalesce(p_note, '')), 140)));
end; $$;
-- รายชื่อสำหรับส่งกำลังใจ / ท้าดวล: ทุกทีม (เมื่อเปิดข้ามทีม)
create or replace function public.arena_people()
returns table (employee_id uuid, nickname text, emp_code text, team text, level int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee();
begin
  if not public._arena_viewer() then raise exception 'ไม่มีสิทธิ์'; end if;
  return query select e.id, e.nickname, e.emp_code, e.team, gs.level from public.employees e
  join public.employee_statuses s on s.name = e.status and s.is_active left join public.game_state gs on gs.employee_id = e.id
  where e.team is not null and e.id is distinct from me order by e.team, e.emp_code;
end; $$;

-- แชทส่วนตัว: ในทีม + หัวหน้า เว้นแต่เปิด dm_cross
create or replace function public.chat_people()
returns table (profile_id uuid, name text, sub text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_cross boolean := coalesce((public._setting('chat') ->> 'dm_cross')::boolean, false); myteam text := (select e.team from public.employees e where e.id = public.my_employee());
begin
  if not coalesce((public._setting('chat') #>> '{rooms,dm}')::boolean, false) then return; end if;
  if not exists (select 1 from public.profiles where id = auth.uid() and active) then raise exception 'ไม่มีสิทธิ์'; end if;
  return query select p.id, coalesce(e.nickname, p.display_name), coalesce(e.emp_code || ' · ทีม ' || coalesce(e.team, '-'), 'หัวหน้า / ผู้ดูแล')
  from public.profiles p left join public.employees e on e.id = p.employee_id
  where p.active and p.id <> auth.uid() and (v_cross or myteam is null or p.role <> 'STAFF' or e.team = myteam) order by (p.role = 'STAFF'), 2;
end; $$;
create or replace function public.chat_open_dm(p_profile uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare x uuid := least(auth.uid(), p_profile); y uuid := greatest(auth.uid(), p_profile); rid uuid;
  v_cross boolean := coalesce((public._setting('chat') ->> 'dm_cross')::boolean, false); myteam text := (select e.team from public.employees e where e.id = public.my_employee());
begin
  if not coalesce((public._setting('chat') #>> '{rooms,dm}')::boolean, false) then raise exception 'ปิดแชทส่วนตัวอยู่'; end if;
  if p_profile = auth.uid() or not exists (select 1 from public.profiles where id = p_profile and active) then raise exception 'ไม่พบผู้ใช้'; end if;
  if not exists (select 1 from public.profiles where id = auth.uid() and active) then raise exception 'ไม่มีสิทธิ์'; end if;
  if not v_cross and myteam is not null and exists (select 1 from public.profiles p join public.employees e on e.id = p.employee_id where p.id = p_profile and p.role = 'STAFF' and e.team is distinct from myteam) then
    raise exception 'คุยส่วนตัวได้เฉพาะเพื่อนในทีม · คุยข้ามทีมใช้ห้องรวม'; end if;
  insert into public.chat_rooms (kind, a, b) values ('dm', x, y) on conflict do nothing;
  select id into rid from public.chat_rooms where kind = 'dm' and a = x and b = y;
  return rid;
end; $$;

-- ---------- ท้าดวล ----------
create table if not exists public.duels (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('person', 'team')),
  a_emp uuid references public.employees(id) on delete cascade, b_emp uuid references public.employees(id) on delete cascade,
  a_team text, b_team text,
  metric text not null, d_from date not null, d_to date not null, note text,
  status text not null default 'pending' check (status in ('pending', 'active', 'declined', 'cancelled', 'done')),
  a_value numeric, b_value numeric, winner text,       -- 'a' | 'b' | 'tie'
  exp int not null default 0, created_by uuid default auth.uid(), created_at timestamptz not null default now(), settled_at timestamptz,
  check (d_to >= d_from));
alter table public.duels enable row level security;

create or replace function public._duel_side(d public.duels, side text) returns uuid[] language sql stable security definer set search_path = public as $$
  select case when d.kind = 'person' then array[case side when 'a' then d.a_emp else d.b_emp end]
    else (select array_agg(e.id) from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active
          where e.team = case side when 'a' then d.a_team else d.b_team end) end
$$;

create or replace function public.duel_create(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); cfg jsonb := public._setting('arena') -> 'duels'; v_id uuid; k text := coalesce(p ->> 'kind', 'person');
  f date := coalesce(nullif(p ->> 'd_from', '')::date, public._bkk_today()); t date := coalesce(nullif(p ->> 'd_to', '')::date, public._bkk_today()); m text := p ->> 'metric';
begin
  if not public._arena_viewer() or not coalesce((cfg ->> 'enabled')::boolean, true) then raise exception 'ปิดการท้าดวลอยู่'; end if;
  if not (cfg -> 'metrics') ? m then raise exception 'ตัววัดนี้ใช้ท้าดวลไม่ได้'; end if;
  if f < public._bkk_today() or t < f or t - f + 1 > coalesce((cfg ->> 'max_days')::int, 7) then raise exception 'ช่วงวันไม่ถูกต้อง (ไม่เกิน % วัน เริ่มวันนี้หรือหลังจากนี้)', coalesce((cfg ->> 'max_days')::int, 7); end if;
  if k = 'person' then
    if me is null then raise exception 'ท้าดวลรายคนได้เฉพาะบัญชีพนักงาน'; end if;
    if public._view_as_target() is not null then raise exception 'โหมดดูอย่างเดียว'; end if;
    if (p ->> 'b_emp')::uuid = me or not exists (select 1 from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active where e.id = (p ->> 'b_emp')::uuid and e.team is not null) then raise exception 'เลือกคู่ดวล'; end if;
    if (select count(*) from public.duels where status in ('pending', 'active') and kind = 'person' and (a_emp = me or b_emp = me)) >= coalesce((cfg ->> 'max_open')::int, 3) then
      raise exception 'มีดวลที่ยังไม่จบครบ % รายการแล้ว', coalesce((cfg ->> 'max_open')::int, 3); end if;
    insert into public.duels (kind, a_emp, b_emp, metric, d_from, d_to, note, exp)
    values ('person', me, (p ->> 'b_emp')::uuid, m, f, t, left(nullif(trim(coalesce(p ->> 'note', '')), ''), 120), coalesce((cfg ->> 'exp')::int, 30)) returning id into v_id;
    insert into public.team_feed (team, employee_id, kind, body) select e.team, me, 'duel_new', jsonb_build_object('duel', v_id, 'to', p ->> 'b_emp', 'metric', m) from public.employees e where e.id = me;
  else
    if not (public.has_perm('manageUsers') or public.has_perm('assignMissions')) then raise exception 'ทีมท้าทีมตั้งได้เฉพาะหัวหน้า'; end if;
    if coalesce(p ->> 'a_team', '') = '' or coalesce(p ->> 'b_team', '') = '' or p ->> 'a_team' = p ->> 'b_team' then raise exception 'เลือก 2 ทีมที่ต่างกัน'; end if;
    insert into public.duels (kind, a_team, b_team, metric, d_from, d_to, note, status, exp)
    values ('team', p ->> 'a_team', p ->> 'b_team', m, f, t, left(nullif(trim(coalesce(p ->> 'note', '')), ''), 120), 'active', coalesce(nullif(p ->> 'exp', '')::int, (cfg ->> 'exp')::int, 30)) returning id into v_id;
    insert into public.team_feed (team, kind, body) values ('*', 'duel_new', jsonb_build_object('duel', v_id, 'a_team', p ->> 'a_team', 'b_team', p ->> 'b_team', 'metric', m));
  end if;
  return v_id;
end; $$;

create or replace function public.duel_respond(p_id uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if public._view_as_target() is not null then raise exception 'โหมดดูอย่างเดียว'; end if;
  update public.duels set status = case when p_accept then 'active' else 'declined' end where id = p_id and b_emp = me and status = 'pending';
  if not found then
    update public.duels set status = 'cancelled' where id = p_id and a_emp = me and status = 'pending' and not p_accept;
    if not found then raise exception 'ตอบคำท้านี้ไม่ได้'; end if;
  end if;
end; $$;

create or replace function public.arena_duels()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if not public._arena_viewer() then raise exception 'ไม่มีสิทธิ์'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'metric', d.metric, 'd_from', d.d_from, 'd_to', d.d_to, 'note', d.note, 'status', d.status, 'exp', d.exp,
      'a_name', coalesce(ea.nickname, 'ทีม ' || d.a_team), 'a_team', coalesce(ea.team, d.a_team), 'b_name', coalesce(eb.nickname, 'ทีม ' || d.b_team), 'b_team', coalesce(eb.team, d.b_team),
      'a_value', case when d.status = 'done' then d.a_value when d.status = 'active' and d.d_from <= public._bkk_today() then public._mission_value(public._duel_side(d, 'a'), d.metric, d.d_from, d.d_to) end,
      'b_value', case when d.status = 'done' then d.b_value when d.status = 'active' and d.d_from <= public._bkk_today() then public._mission_value(public._duel_side(d, 'b'), d.metric, d.d_from, d.d_to) end,
      'winner', d.winner, 'me', case when d.a_emp = me then 'a' when d.b_emp = me then 'b'
        when d.kind = 'team' and ea.id is null and (select team from public.employees where id = me) = d.a_team then 'a'
        when d.kind = 'team' and (select team from public.employees where id = me) = d.b_team then 'b' end,
      'created_at', d.created_at) order by (d.status in ('pending', 'active')) desc, d.created_at desc)
    from public.duels d left join public.employees ea on ea.id = d.a_emp left join public.employees eb on eb.id = d.b_emp
    where d.status in ('pending', 'active') or (d.status = 'done' and d.settled_at > now() - interval '14 days')), '[]'::jsonb);
end; $$;

-- ตัดสินดวลที่จบช่วงแล้ว · ผู้ชนะได้ EXP (ทีม = ทุกคนในทีม) · เสมอไม่มีใครได้ · ดวลที่ไม่มีใครรับภายในวันเริ่ม = ยกเลิก
create or replace function public.duel_settle()
returns int language plpgsql security definer set search_path = public as $$
declare d public.duels; a numeric; b numeric; w text; n int := 0; t date := public._bkk_today(); lower_better boolean;
begin
  perform public._game_guard();
  update public.duels set status = 'cancelled' where status = 'pending' and d_to < t;
  for d in select * from public.duels where status = 'active' and d_to < t loop
    a := public._mission_value(public._duel_side(d, 'a'), d.metric, d.d_from, d.d_to);
    b := public._mission_value(public._duel_side(d, 'b'), d.metric, d.d_from, d.d_to);
    w := case when coalesce(a, 0) = coalesce(b, 0) then 'tie' when coalesce(a, 0) > coalesce(b, 0) then 'a' else 'b' end;
    update public.duels set a_value = a, b_value = b, winner = w, status = 'done', settled_at = now() where id = d.id;
    if w <> 'tie' and d.exp > 0 then
      insert into public.exp_ledger (employee_id, day, kind, ref, points, note)
      select x, d.d_to, 'duel', d.id::text, d.exp, 'ชนะดวล' from unnest(public._duel_side(d, w)) x
      on conflict (employee_id, kind, day, ref) do nothing;
    end if;
    insert into public.team_feed (team, employee_id, kind, body)
    values ('*', case when d.kind = 'person' then case w when 'a' then d.a_emp when 'b' then d.b_emp end end, 'duel_won',
            jsonb_build_object('duel', d.id, 'winner', w, 'metric', d.metric, 'a_value', a, 'b_value', b,
              'a', coalesce((select nickname from public.employees where id = d.a_emp), 'ทีม ' || d.a_team), 'b', coalesce((select nickname from public.employees where id = d.b_emp), 'ทีม ' || d.b_team)));
    n := n + 1;
  end loop;
  return n;
end; $$;

-- ภารกิจทั้งบริษัท: team = '*' (ทุกทีมรวมกัน) ใช้ได้เฉพาะคนที่มอบหมายได้ทุกทีม
create or replace function public.mission_create(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare s jsonb := public._setting('missions'); v_id uuid; one uuid; d date; grp uuid := gen_random_uuid(); emps uuid[]; m text := p ->> 'metric'; mode text := coalesce(p ->> 'mode', 'each');
  ex int := coalesce((p ->> 'exp')::int, (s ->> 'default_exp')::int); v_team text := nullif(p ->> 'team', ''); bad text;
begin
  if not coalesce((s ->> 'enabled')::boolean, true) then raise exception 'ปิดการใช้ภารกิจอยู่'; end if;
  if not (s -> 'metrics') ? m then raise exception 'ตัววัดนี้ไม่ได้เปิดใช้'; end if;
  if coalesce((p ->> 'target')::numeric, 0) <= 0 then raise exception 'ใส่เป้าให้มากกว่า 0'; end if;
  if (p ->> 'd_to')::date < (p ->> 'd_from')::date then raise exception 'วันสิ้นสุดต้องไม่ก่อนวันเริ่ม'; end if;
  if (p ->> 'd_to')::date < public._bkk_today() then raise exception 'ช่วงวันของภารกิจผ่านไปแล้ว'; end if;
  if (p ->> 'd_to')::date - (p ->> 'd_from')::date > 92 then raise exception 'ภารกิจยาวได้ไม่เกิน 3 เดือน'; end if;
  if p ->> 'repeat' = 'daily' and (p ->> 'd_to')::date - greatest((p ->> 'd_from')::date, public._bkk_today()) > 30 then raise exception 'ภารกิจรายวันตั้งได้ไม่เกิน 31 วัน'; end if;
  if ex < 0 or ex > (s ->> 'max_exp')::int then raise exception 'EXP ต่อภารกิจได้ไม่เกิน %', s ->> 'max_exp'; end if;
  if length(trim(coalesce(p ->> 'title', ''))) = 0 then raise exception 'ใส่ชื่อภารกิจ'; end if;
  if mode = 'team_sum' then
    if v_team is null then raise exception 'ภารกิจทีมต้องเลือกทีม'; end if;
    if not public._mission_can(v_team) then raise exception 'ไม่มีสิทธิ์มอบหมายให้ทีม %', v_team; end if;
    select array_agg(e.id) into emps from public.employees e where (e.team = v_team or (v_team = '*' and e.team is not null)) and exists (select 1 from public.employee_statuses st where st.name = e.status and st.is_active);
  else
    select array_agg(x::uuid) into emps from jsonb_array_elements_text(coalesce(p -> 'employee_ids', '[]')) x;
    if emps is null and v_team is not null then
      if not public._mission_can(v_team) then raise exception 'ไม่มีสิทธิ์มอบหมายให้ทีม %', v_team; end if;
      select array_agg(e.id) into emps from public.employees e where (e.team = v_team or (v_team = '*' and e.team is not null)) and exists (select 1 from public.employee_statuses st where st.name = e.status and st.is_active);
    end if;
    select string_agg(distinct coalesce(e.team, '-'), ', ') into bad from public.employees e where e.id = any(emps) and not public._mission_can(e.team);
    if bad is not null then raise exception 'ไม่มีสิทธิ์มอบหมายให้ทีม %', bad; end if;
  end if;
  if emps is null then raise exception 'ยังไม่ได้เลือกพนักงาน'; end if;
  for d in select generate_series(case when p ->> 'repeat' = 'daily' then greatest((p ->> 'd_from')::date, public._bkk_today()) else (p ->> 'd_from')::date end,
                                  case when p ->> 'repeat' = 'daily' then (p ->> 'd_to')::date else (p ->> 'd_from')::date end, interval '1 day')::date loop
    insert into public.missions (title, note, metric, target, compare, d_from, d_to, mode, team, exp, params, group_id, created_by)
    values (trim(p ->> 'title'), nullif(trim(coalesce(p ->> 'note', '')), ''), m, (p ->> 'target')::numeric, coalesce(p ->> 'compare', '>='),
            case when p ->> 'repeat' = 'daily' then d else (p ->> 'd_from')::date end, case when p ->> 'repeat' = 'daily' then d else (p ->> 'd_to')::date end,
            mode, v_team, ex,
            case when m like 'lead\_%' and nullif(trim(coalesce(p #>> '{params,product}', '')), '') is not null
                 then jsonb_build_object('product', trim(p #>> '{params,product}')) else '{}'::jsonb end,
            case when p ->> 'repeat' = 'daily' then grp end, auth.uid())
    returning missions.id into one;
    v_id := coalesce(v_id, one);
    insert into public.mission_members (mission_id, employee_id) select one, unnest(emps) on conflict do nothing;
  end loop;
  return v_id;
end; $$;

-- งานประจำคืน: + ดวล + ปิดลีกประจำสัปดาห์ (ก่อนปรับเลเวล)
create or replace function public.game_nightly()
returns jsonb language plpgsql security definer set search_path = public as $$
declare t date := public._bkk_today(); d date; n int := 0; ms int; ds int; lg int;
begin
  perform public._game_guard();
  perform public.game_compute_leads(t);
  for d in select generate_series(t - 7, t, interval '1 day')::date loop
    n := n + public.game_compute_day(d); perform public._game_team_targets(d);
  end loop;
  perform public.game_compute_month(date_trunc('month', t)::date);
  perform public.game_compute_month((date_trunc('month', t) - interval '1 month')::date);
  ms := public.mission_settle();
  ds := public.duel_settle();
  lg := public.arena_settle_weeks();
  return jsonb_build_object('days', n, 'missions', ms, 'duels', ds, 'league_weeks', lg, 'people', public._game_sync_levels());
end; $$;

revoke all on function public._daily_rows(date), public._arena_days(date, date), public._duel_side(public.duels, text), public._arena_viewer() from public, anon, authenticated;
revoke all on function public.duel_settle(), public.arena_settle_weeks() from public, anon;
grant execute on function public.arena_today(), public.arena_league(text, date), public.arena_board(text, date), public.arena_feed(), public.arena_people(),
  public.duel_create(jsonb), public.duel_respond(uuid, boolean), public.arena_duels(), public.duel_settle(), public.arena_settle_weeks() to authenticated;
