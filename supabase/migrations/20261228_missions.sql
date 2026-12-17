-- ===== 2026-12-28 ภารกิจที่มอบหมาย (ซุป/ผู้ดูแล → รายคน หรือทั้งทีม) =====
-- สิทธิ์: permissions.assignMissions (+ missionTeams = ทีมที่มอบหมายได้ ว่าง = ทุกทีม) · manageUsers มอบหมายได้ทุกทีม
-- โหมด: each = วัดผลรายคน (มอบให้คนเดียว หลายคน หรือทั้งทีมก็ได้) · team_sum = นับยอดรวมของทีม สำเร็จแล้วได้รางวัลทุกคน
-- ตัววัดแบบสะสม (ยอดขาย ออเดอร์ ฯลฯ) สำเร็จทันทีที่ถึงเป้า · ตัววัดแบบอัตรา (% เป้า Conversion ฯลฯ) ตัดสินเมื่อหมดช่วง
-- ไม่สำเร็จไม่หัก EXP · รางวัลต่อคนต่อเดือนมีเพดาน (ตั้งค่าได้)
-- ตัววัดจากลีด (lead_*) นับรอบลีดที่พนักงานถือ: โทรแล้ว = บันทึกผลการโทรในช่วงนั้น · ขายได้ = ผลการโทรเป็นตัวเลือกที่ต้องใส่เลขออเดอร์ (ขายได้-COD / นัดจัดส่ง)
--   จำกัดเฉพาะสินค้าได้ (params.product = ชื่อหรือรหัสสินค้า) · lead_sold_pct = ขายได้ ÷ ลีดที่ถืออยู่ในช่วงนั้น

create or replace function public._mission_defaults()
returns jsonb language sql immutable as $$
  select '{"enabled": true, "max_exp": 100, "max_exp_month": 300, "default_exp": 50, "suggest_pct": 10, "lookback_days": 30,
           "metrics": ["sales", "orders", "pct_target", "conversion", "basket", "answered", "called", "talk_hours", "per_hour", "days_hit", "callbacks",
                       "lead_called", "lead_sold", "lead_amt", "lead_close", "lead_sold_pct"]}'::jsonb
$$;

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
      "rooms": {"team": true, "consult": true, "dm": true, "all": false},
      "admin_read": {"team": false, "consult": false, "dm": false, "all": false},
      "keep_days": {"team": 180, "consult": 365, "dm": 180, "all": 180},
      "report": true, "warn_phone": true, "files": false, "hours": null}'::jsonb
    when 'missions' then public._mission_defaults()
    else '{}'::jsonb end
$$;

-- การตั้งค่า: เพิ่มคีย์ missions
create or replace function public.game_get_setting(p_key text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if p_key not in ('game_rules', 'qa_staff', 'qa_advice', 'chat', 'missions') then raise exception 'ไม่รู้จักการตั้งค่า %', p_key; end if;
  if not public.is_active_user() and public.my_employee() is null then raise exception 'ไม่มีสิทธิ์'; end if;
  return public._setting(p_key);
end; $$;

create or replace function public.game_set_setting(p_key text, p_value jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm('manageUsers') then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  if p_key not in ('game_rules', 'qa_staff', 'qa_advice', 'chat', 'missions') then raise exception 'ไม่รู้จักการตั้งค่า %', p_key; end if;
  if jsonb_typeof(p_value) <> 'object' then raise exception 'ค่าต้องเป็น object'; end if;
  insert into public.app_settings (key, value, updated_at) values (p_key, p_value, now())
    on conflict (key) do update set value = excluded.value, updated_at = now();
  insert into public.game_setting_log (key, value) values (p_key, p_value);
end; $$;

create table if not exists public.missions (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  note text,
  metric text not null,
  target numeric not null check (target > 0),
  compare text not null default '>=' check (compare in ('>=', '<=')),
  d_from date not null,
  d_to date not null,
  mode text not null check (mode in ('each', 'team_sum')),
  params jsonb not null default '{}'::jsonb,
  team text,
  exp int not null default 0 check (exp >= 0),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  settled_at timestamptz,
  check (d_to >= d_from)
);
alter table public.missions add column if not exists params jsonb not null default '{}'::jsonb;
alter table public.missions add column if not exists group_id uuid;   -- ภารกิจรายวัน: 1 แถวต่อวัน ใช้ group_id เดียวกัน
create index if not exists idx_missions_group on public.missions(group_id) where group_id is not null;
create table if not exists public.mission_members (
  mission_id uuid not null references public.missions(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  value numeric,
  done boolean not null default false,
  settled_at timestamptz,
  seen_at timestamptz,
  primary key (mission_id, employee_id)
);
create index if not exists idx_mission_members_emp on public.mission_members(employee_id);
alter table public.missions enable row level security;
alter table public.mission_members enable row level security;
-- อ่าน/เขียนผ่านฟังก์ชันเท่านั้น
drop policy if exists missions_none on public.missions;
drop policy if exists mission_members_none on public.mission_members;

-- ตัววัดแบบสะสม (ถึงเป้าแล้วสำเร็จได้ทันที)
create or replace function public._mission_is_sum(p_metric text)
returns boolean language sql immutable as $$ select p_metric in ('sales', 'orders', 'answered', 'called', 'talk_hours', 'days_hit', 'lead_called', 'lead_sold', 'lead_amt') $$;

-- ตัวเลขจากลีดของกลุ่มพนักงานในช่วงวัน (กรองสินค้าได้)
create or replace function public._mission_leads(p_emps uuid[], p_from date, p_to date, p_product text)
returns table (called int, sold int, amt numeric, held int)
language sql stable security definer set search_path = public as $$
  with r as (
    select rr.id, rr.outcome, rr.data, rr.assigned_at, rr.closed_at,
      exists (select 1 from public.lead_events ev where ev.round_id = rr.id and ev.kind = 'update' and ev.detail -> 'values' ? 'last'
              and (ev.at at time zone 'Asia/Bangkok')::date between p_from and p_to) touched,
      exists (select 1 from public.lead_events ev where ev.round_id = rr.id and ev.kind = 'update' and ev.detail -> 'values' ->> 'last' = rr.outcome
              and (ev.at at time zone 'Asia/Bangkok')::date between p_from and p_to) set_now
    from public.lead_rounds rr join public.leads l on l.id = rr.lead_id
    where rr.employee_id = any(p_emps)
      and (rr.assigned_at is null or (rr.assigned_at at time zone 'Asia/Bangkok')::date <= p_to)
      and (rr.closed_at is null or (rr.closed_at at time zone 'Asia/Bangkok')::date >= p_from)
      and (coalesce(p_product, '') = '' or l.data ->> 'p' ilike '%' || p_product || '%' or l.data ->> 'code' = p_product)
  ), sale as (select label from public.lead_field_options where field_key = 'last' and coalesce((flags ->> 'needs_order')::boolean, false))
  select count(*) filter (where touched)::int,
         count(*) filter (where set_now and outcome in (select label from sale))::int,
         coalesce(sum(case when (data ->> 'amt') ~ '^-?[0-9]+(\.[0-9]+)?$' then (data ->> 'amt')::numeric end) filter (where set_now and outcome in (select label from sale)), 0),
         count(*)::int
  from r
$$;

-- ค่าของตัววัด สำหรับกลุ่มพนักงานในช่วงวัน (กลุ่ม 1 คน = รายคน)
create or replace function public._mission_value(p_emps uuid[], p_metric text, p_from date, p_to date, p_params jsonb default '{}'::jsonb)
returns numeric language plpgsql stable security definer set search_path = public as $$
declare r record; v numeric; lt date := least(p_to, public._bkk_today());
begin
  if p_metric like 'lead\_%' then
    select * into r from public._mission_leads(p_emps, p_from, lt, p_params ->> 'product');
    return case p_metric when 'lead_called' then r.called when 'lead_sold' then r.sold when 'lead_amt' then r.amt
      when 'lead_close' then round(r.sold * 100.0 / nullif(r.called, 0), 1) when 'lead_sold_pct' then round(r.sold * 100.0 / nullif(r.held, 0), 1) end;
  end if;
  if p_metric = 'callbacks' then
    select count(*) filter (where exists (select 1 from public.lead_events ev where ev.round_id = rr.id
                                            and (ev.at at time zone 'Asia/Bangkok')::date >= (rr.data ->> 'cb')::date)) * 100.0 / nullif(count(*), 0) into v
    from public.lead_rounds rr
    where rr.employee_id = any(p_emps) and coalesce(rr.data ->> 'cb', '') ~ '^\d{4}-\d{2}-\d{2}$'
      and (rr.data ->> 'cb')::date between p_from and least(p_to, public._bkk_today());
    return round(v, 1);
  end if;
  select sum(d.sales) s, sum(d.orders) o, sum(d.answered) a, sum(d.leads_called) c, sum(d.talk_hours) h,
         sum(t.target) filter (where d.sales is not null) tg, count(*) filter (where t.target > 0 and d.sales >= t.target) hit
    into r
  from public.tls_daily d left join public.daily_targets t on t.employee_id = d.employee_id and t.work_date = d.work_date and t.target > 0
  where d.employee_id = any(p_emps) and d.work_date between p_from and p_to;
  return case p_metric
    when 'sales' then coalesce(r.s, 0)
    when 'orders' then coalesce(r.o, 0)
    when 'answered' then coalesce(r.a, 0)
    when 'called' then coalesce(r.c, 0)
    when 'talk_hours' then round(coalesce(r.h, 0), 1)
    when 'days_hit' then coalesce(r.hit, 0)
    when 'pct_target' then round(r.s / nullif(r.tg, 0) * 100, 1)
    when 'conversion' then round(r.o::numeric / nullif(r.a, 0) * 100, 1)
    when 'basket' then round(r.s / nullif(r.o, 0))
    when 'per_hour' then round(r.s / nullif(r.h, 0))
    else null end;
end; $$;

-- ผู้ใช้ปัจจุบันมอบหมายภารกิจให้ทีมนี้ได้ไหม
create or replace function public._mission_can(p_team text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select p.active and p.role <> 'STAFF' and (
      coalesce((p.permissions ->> 'manageUsers')::boolean, false)
      or (coalesce((p.permissions ->> 'assignMissions')::boolean, false)
          and (jsonb_typeof(p.permissions -> 'missionTeams') is distinct from 'array' or jsonb_array_length(p.permissions -> 'missionTeams') = 0
               or (p.permissions -> 'missionTeams') ? coalesce(p_team, ''))))
    from public.profiles p where p.id = auth.uid()), false)
$$;

-- ค่าย้อนหลังและเป้าที่ระบบเสนอ: ตัววัดสะสม = เฉลี่ยต่อวันทำงาน × จำนวนวันของภารกิจ · ตัววัดอัตรา = ค่าช่วงย้อนหลัง
create or replace function public.mission_suggest(p_emps uuid[], p_team text, p_metric text, p_from date, p_to date, p_mode text default 'each', p_params jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s jsonb := public._setting('missions'); t date := public._bkk_today(); lb int := (s ->> 'lookback_days')::int;
  emps uuid[]; base numeric; days int; workdays numeric; people int; out_v numeric;
begin
  if not public._mission_can(p_team) and not exists (select 1 from public.employees e where e.id = any(coalesce(p_emps, '{}'))
     and public._mission_can(e.team)) then raise exception 'ไม่มีสิทธิ์มอบหมายภารกิจ'; end if;
  emps := coalesce(nullif(p_emps, '{}'), (select array_agg(e.id) from public.employees e where e.team = p_team and exists (select 1 from public.employee_statuses st where st.name = e.status and st.is_active)));
  if emps is null then return jsonb_build_object('base', null, 'suggest', null); end if;
  people := case when p_mode = 'team_sum' then 1 else array_length(emps, 1) end;
  base := public._mission_value(emps, p_metric, t - lb, t - 1, coalesce(p_params, '{}'::jsonb));
  if public._mission_is_sum(p_metric) then
    select count(distinct work_date)::numeric into workdays from public.tls_daily where employee_id = any(emps) and work_date between t - lb and t - 1;
    days := (p_to - p_from) + 1;
    -- ฐานต่อคน (each) หรือของทั้งกลุ่ม (team_sum) ต่อวัน × จำนวนวัน (คิดวันทำงานราว 6 ใน 7 วัน)
    out_v := base / nullif(workdays, 0) / people * greatest(1, round(days * 6.0 / 7));
  else
    out_v := base;
  end if;
  return jsonb_build_object('base', round(out_v, 1), 'lookback_days', lb,
    'suggest', case when out_v is null then null when p_metric in ('pct_target', 'conversion', 'callbacks', 'lead_close', 'lead_sold_pct')
                    then least(round(out_v * (1 + (s ->> 'suggest_pct')::numeric / 100), 1), case when p_metric in ('callbacks', 'lead_close', 'lead_sold_pct') then 100 else 999 end)
                    else ceil(out_v * (1 + (s ->> 'suggest_pct')::numeric / 100)) end);
end; $$;

-- สินค้าในลีดที่ทีม/คนเหล่านี้ถืออยู่ (ช่วยเลือกตอนมอบภารกิจขายสินค้า)
create or replace function public.mission_products(p_emps uuid[], p_team text)
returns table (product text, code text, held int, open int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public._mission_can(p_team) and not exists (select 1 from public.employees e where e.id = any(coalesce(p_emps, '{}')) and public._mission_can(e.team))
  then raise exception 'ไม่มีสิทธิ์มอบหมายภารกิจ'; end if;
  return query select l.data ->> 'p', max(l.data ->> 'code'), count(*)::int, count(*) filter (where rr.status = 'assigned')::int
  from public.lead_rounds rr join public.leads l on l.id = rr.lead_id join public.employees e on e.id = rr.employee_id
  where coalesce(l.data ->> 'p', '') <> '' and rr.status in ('assigned', 'closed') and rr.assigned_at > now() - interval '60 days'
    and (case when coalesce(array_length(p_emps, 1), 0) > 0 then rr.employee_id = any(p_emps) else e.team = p_team end)
  group by 1 order by 4 desc, 3 desc limit 200;
end; $$;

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
    select array_agg(e.id) into emps from public.employees e where e.team = v_team and exists (select 1 from public.employee_statuses st where st.name = e.status and st.is_active);
  else
    select array_agg(x::uuid) into emps from jsonb_array_elements_text(coalesce(p -> 'employee_ids', '[]')) x;
    if emps is null and v_team is not null then
      if not public._mission_can(v_team) then raise exception 'ไม่มีสิทธิ์มอบหมายให้ทีม %', v_team; end if;
      select array_agg(e.id) into emps from public.employees e where e.team = v_team and exists (select 1 from public.employee_statuses st where st.name = e.status and st.is_active);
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

create or replace function public.mission_cancel(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare m record;
begin
  select * into m from public.missions where id = p_id;
  if not found then raise exception 'ไม่พบภารกิจ'; end if;
  if not (case when m.team is not null then public._mission_can(m.team) else not exists (select 1 from public.mission_members mm join public.employees e on e.id = mm.employee_id
          where mm.mission_id = p_id and not public._mission_can(e.team)) end) then raise exception 'ไม่มีสิทธิ์ยกเลิกภารกิจนี้'; end if;
  -- ยกเลิกได้ ส่วน EXP ที่ได้ไปแล้ว (สำเร็จก่อนยกเลิก) ยังอยู่
  update public.missions set cancelled_at = now() where id = p_id and cancelled_at is null;
end; $$;

-- ตัดสินผล: ตัววัดสะสมสำเร็จทันทีที่ถึงเป้า · ที่เหลือตัดสินเมื่อหมดช่วง · ให้ EXP ไม่เกินเพดานต่อเดือน
create or replace function public.mission_settle()
returns int language plpgsql security definer set search_path = public as $$
declare s jsonb := public._setting('missions'); t date := public._bkk_today(); m record; mm record; v numeric; ok boolean; n int := 0;
  cap int := (s ->> 'max_exp_month')::int; used int; pts int; emps uuid[];
begin
  perform public._game_guard();
  for m in select * from public.missions where cancelled_at is null and settled_at is null and d_from <= t loop
    if m.mode = 'team_sum' then
      select array_agg(employee_id) into emps from public.mission_members where mission_id = m.id;
      v := public._mission_value(emps, m.metric, m.d_from, m.d_to, m.params);
      update public.mission_members set value = v where mission_id = m.id;
    end if;
    for mm in select * from public.mission_members where mission_id = m.id and settled_at is null loop
      if m.mode = 'each' then
        v := public._mission_value(array[mm.employee_id], m.metric, m.d_from, m.d_to, m.params);
        update public.mission_members set value = v where mission_id = m.id and employee_id = mm.employee_id;
      end if;
      ok := v is not null and case m.compare when '>=' then v >= m.target else v <= m.target end;
      if (ok and m.compare = '>=' and public._mission_is_sum(m.metric)) or m.d_to < t then
        update public.mission_members set done = ok, settled_at = now() where mission_id = m.id and employee_id = mm.employee_id;
        if ok and m.exp > 0 then
          select coalesce(sum(points), 0) into used from public.exp_ledger
          where employee_id = mm.employee_id and kind = 'mission' and day >= date_trunc('month', least(m.d_to, t))::date and day < (date_trunc('month', least(m.d_to, t)) + interval '1 month')::date;
          pts := greatest(0, least(m.exp, cap - used));
          if pts > 0 then
            insert into public.exp_ledger (employee_id, day, kind, ref, points, note)
            values (mm.employee_id, least(m.d_to, t), 'mission', m.id::text, pts, 'ภารกิจ: ' || m.title)
            on conflict (employee_id, kind, day, ref) do nothing;
          end if;
        end if;
        n := n + 1;
      end if;
    end loop;
    if not exists (select 1 from public.mission_members where mission_id = m.id and settled_at is null) then
      update public.missions set settled_at = now() where id = m.id;
      if m.mode = 'team_sum' and exists (select 1 from public.mission_members where mission_id = m.id and done) then
        insert into public.team_feed (team, kind, body) values (m.team, 'mission_team', jsonb_build_object('title', m.title));
      end if;
    end if;
  end loop;
  return n;
end; $$;

-- งานประจำคืน: เพิ่มการตัดสินภารกิจ (ก่อนปรับเลเวล)
create or replace function public.game_nightly()
returns jsonb language plpgsql security definer set search_path = public as $$
declare t date := public._bkk_today(); d date; n int := 0; ms int;
begin
  perform public._game_guard();
  perform public.game_compute_leads(t);
  for d in select generate_series(t - 7, t, interval '1 day')::date loop
    n := n + public.game_compute_day(d); perform public._game_team_targets(d);
  end loop;
  perform public.game_compute_month(date_trunc('month', t)::date);
  perform public.game_compute_month((date_trunc('month', t) - interval '1 month')::date);
  ms := public.mission_settle();
  return jsonb_build_object('days', n, 'missions', ms, 'people', public._game_sync_levels());
end; $$;

-- แสดงผลภารกิจ (ค่าปัจจุบันคำนวณสด ไม่ต้องรอคืน)
create or replace function public._mission_json(m public.missions, p_emp uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare emps uuid[]; members jsonb; v numeric; t date := public._bkk_today();
begin
  select array_agg(employee_id) into emps from public.mission_members where mission_id = m.id;
  if m.mode = 'team_sum' then v := public._mission_value(emps, m.metric, m.d_from, m.d_to, m.params); end if;
  select jsonb_agg(jsonb_build_object('employee_id', e.id, 'nickname', e.nickname, 'emp_code', e.emp_code, 'team', e.team,
           'value', case when m.mode = 'team_sum' then v when mm.settled_at is not null then mm.value
                         else public._mission_value(array[mm.employee_id], m.metric, m.d_from, m.d_to, m.params) end,
           'done', mm.done, 'settled', mm.settled_at is not null, 'is_me', e.id = p_emp) order by e.emp_code)
    into members
  from public.mission_members mm join public.employees e on e.id = mm.employee_id
  where mm.mission_id = m.id and (p_emp is null or m.mode = 'team_sum' or mm.employee_id = p_emp);
  return jsonb_build_object('id', m.id, 'title', m.title, 'note', m.note, 'metric', m.metric, 'target', m.target, 'compare', m.compare,
    'd_from', m.d_from, 'd_to', m.d_to, 'group_id', m.group_id, 'mode', m.mode, 'team', m.team, 'exp', m.exp, 'params', m.params, 'created_at', m.created_at,
    'by', (select coalesce(nullif(pr.display_name, ''), pr.email) from public.profiles pr where pr.id = m.created_by),
    'status', case when m.cancelled_at is not null then 'cancelled' when m.settled_at is not null then 'ended' when m.d_from > t then 'upcoming' else 'active' end,
    'team_value', v, 'members', coalesce(members, '[]'::jsonb),
    -- ภารกิจทีม: พนักงานไม่เห็นยอดของเพื่อนแต่ละคน
    'people', jsonb_array_length(coalesce(members, '[]'::jsonb)));
end; $$;

create or replace function public.mission_list(p_status text default 'active')
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t date := public._bkk_today();
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.active and p.role <> 'STAFF'
                 and (coalesce((p.permissions ->> 'manageUsers')::boolean, false) or coalesce((p.permissions ->> 'assignMissions')::boolean, false)))
  then raise exception 'ไม่มีสิทธิ์ดูภารกิจ'; end if;
  return coalesce((select jsonb_agg(public._mission_json(m) order by m.d_to desc, m.created_at desc) from public.missions m
    where (case p_status when 'active' then m.cancelled_at is null and m.settled_at is null
                         when 'ended' then m.cancelled_at is not null or m.settled_at is not null else true end)
      and (p_status <> 'ended' or m.d_to >= t - 120)
      and (case when m.team is not null then public._mission_can(m.team) else not exists (select 1 from public.mission_members mm join public.employees e on e.id = mm.employee_id
           where mm.mission_id = m.id and not public._mission_can(e.team)) end)), '[]'::jsonb);
end; $$;

-- ภารกิจของฉัน: ที่กำลังทำ + ที่จบใน 14 วันล่าสุด (ภารกิจทีม: เห็นเฉพาะยอดรวม)
create or replace function public.my_missions()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); t date := public._bkk_today(); r jsonb;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  select jsonb_agg(x order by (x ->> 'status') = 'active' desc, x ->> 'd_to') into r from (
    select public._mission_json(m, me) - 'members' || jsonb_build_object('me', (select j from jsonb_array_elements(public._mission_json(m, me) -> 'members') j
             where (j ->> 'is_me')::boolean), 'new', (select mm.seen_at is null from public.mission_members mm where mm.mission_id = m.id and mm.employee_id = me)) x
    from public.missions m join public.mission_members mm on mm.mission_id = m.id and mm.employee_id = me
    where m.cancelled_at is null and m.d_from <= t + 7 and m.d_to >= t - 14
      and (m.group_id is null or m.d_from between t - 1 and t)) s;
  return coalesce(r, '[]'::jsonb);
end; $$;

create or replace function public.my_missions_seen()
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null or public._view_as_target() is not null then return; end if;
  update public.mission_members set seen_at = now() where employee_id = me and seen_at is null;
end; $$;

revoke all on function public._mission_value(uuid[], text, date, date, jsonb), public._mission_leads(uuid[], date, date, text) from public, anon, authenticated;
revoke all on function public._mission_json(public.missions, uuid) from public, anon, authenticated;
revoke all on function public.mission_settle() from public, anon;
grant execute on function public.mission_suggest(uuid[], text, text, date, date, text, jsonb), public.mission_products(uuid[], text), public.mission_create(jsonb), public.mission_cancel(uuid),
  public.mission_list(text), public.my_missions(), public.my_missions_seen(), public.mission_settle() to authenticated;

-- สิทธิ์ใหม่ในบทบาท: assignMissions · ผู้ดูแลระบบและซุปได้เป็นค่าเริ่มต้น
update public.roles set permissions = permissions || '{"assignMissions": true}'::jsonb where code in ('ADMIN', 'SUP') and not permissions ? 'assignMissions';
update public.roles set permissions = permissions || '{"assignMissions": false}'::jsonb where not permissions ? 'assignMissions';
