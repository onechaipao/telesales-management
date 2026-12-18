-- แอปพนักงานชุดใหญ่ (v1.23.0): เลเวลอาชีพ / ยศการขาย / EXP · กระดานอันดับ · ปฏิทิน · คุณภาพการขาย
-- · ตีกลับจาก BC · ฟีดทีม + ปรบมือ · แชท (ห้องทีม / ปรึกษาซุป / ส่วนตัว / รวม)
-- กติกาตามเอกสาร "TSM ระบบเลเวลอาชีพและยศการขาย (EXP)" · ตัวเลขทุกตัวแก้ได้ที่ app_settings (หน้า เกมและแชท)
-- รันซ้ำได้
begin;

-- ---------------------------------------------------------------------------
-- ตั้งค่า (ค่าเริ่มต้นอยู่ในฟังก์ชัน · ที่ผู้ดูแลแก้เก็บใน app_settings ทับเฉพาะคีย์ที่แก้)
-- ---------------------------------------------------------------------------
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
    else '{}'::jsonb end
$$;

create or replace function public._jsonb_deep_merge(a jsonb, b jsonb)
returns jsonb language sql immutable as $$
  select case when jsonb_typeof(a) = 'object' and jsonb_typeof(b) = 'object' then
    (select jsonb_object_agg(k, case when a ? k and b ? k then public._jsonb_deep_merge(a -> k, b -> k) when b ? k then b -> k else a -> k end)
     from (select jsonb_object_keys(a) k union select jsonb_object_keys(b)) ks)
  else coalesce(b, a) end
$$;

create or replace function public._setting(p_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  select public._jsonb_deep_merge(public._game_defaults(p_key), coalesce((select value from public.app_settings where key = p_key), '{}'::jsonb))
$$;

create or replace function public.game_get_setting(p_key text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if p_key not in ('game_rules', 'qa_staff', 'qa_advice', 'chat') then raise exception 'ไม่รู้จักการตั้งค่า %', p_key; end if;
  if not public.is_active_user() and public.my_employee() is null then raise exception 'ไม่มีสิทธิ์'; end if;
  return public._setting(p_key);
end; $$;

create table if not exists public.game_setting_log (
  id bigserial primary key, at timestamptz not null default now(), actor uuid default auth.uid(), key text not null, value jsonb not null);
alter table public.game_setting_log enable row level security;
drop policy if exists game_setting_log_select on public.game_setting_log;
create policy game_setting_log_select on public.game_setting_log for select using ((select public.has_perm('manageUsers')));
grant select on public.game_setting_log to authenticated;

create or replace function public.game_set_setting(p_key text, p_value jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm('manageUsers') then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  if p_key not in ('game_rules', 'qa_staff', 'qa_advice', 'chat') then raise exception 'ไม่รู้จักการตั้งค่า %', p_key; end if;
  if jsonb_typeof(p_value) <> 'object' then raise exception 'ค่าต้องเป็น object'; end if;
  insert into public.app_settings (key, value, updated_at) values (p_key, p_value, now())
    on conflict (key) do update set value = excluded.value, updated_at = now();
  insert into public.game_setting_log (key, value) values (p_key, p_value);
end; $$;

-- ---------------------------------------------------------------------------
-- EXP: สมุดบัญชีแต้ม (คำนวณซ้ำได้ ทับรายการเดิมของวัน/เดือนนั้น) · สถานะเลเวล · ฟีดทีม
-- ---------------------------------------------------------------------------
create table if not exists public.exp_ledger (
  id bigserial primary key,
  employee_id uuid not null references public.employees(id) on delete cascade,
  day date not null,                 -- วันของรายการ (รายเดือน = วันแรกของเดือน)
  kind text not null,
  ref text not null default '',
  points int not null,
  note text,
  created_at timestamptz not null default now(),
  unique (employee_id, kind, day, ref)
);
create index if not exists idx_exp_ledger_emp on public.exp_ledger(employee_id, day desc);
alter table public.exp_ledger enable row level security;
drop policy if exists exp_ledger_select on public.exp_ledger;
create policy exp_ledger_select on public.exp_ledger for select using ((select public.is_active_user()));
grant select on public.exp_ledger to authenticated;

create table if not exists public.game_state (
  employee_id uuid primary key references public.employees(id) on delete cascade,
  exp int not null default 0, level int not null default 1, rank text not null default 'Bronze', updated_at timestamptz not null default now());
alter table public.game_state enable row level security;
drop policy if exists game_state_select on public.game_state;
create policy game_state_select on public.game_state for select using ((select public.is_active_user()));
grant select on public.game_state to authenticated;

create table if not exists public.team_feed (
  id bigserial primary key,
  team text,
  employee_id uuid references public.employees(id) on delete cascade,
  kind text not null,                -- level_up | rank_up | kudos | team_target
  body jsonb not null default '{}'::jsonb,
  at timestamptz not null default now());
create index if not exists idx_team_feed_team on public.team_feed(team, at desc);
alter table public.team_feed enable row level security;
drop policy if exists team_feed_select on public.team_feed;
create policy team_feed_select on public.team_feed for select using ((select public.is_active_user()));
grant select on public.team_feed to authenticated;

create table if not exists public.feed_claps (
  feed_id bigint not null references public.team_feed(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  at timestamptz not null default now(),
  primary key (feed_id, employee_id));
alter table public.feed_claps enable row level security;

-- ระดับจาก EXP สะสม · ค่าที่ต้องใช้ขึ้นเลเวล L = EXP ต่อเลเวลของยศที่เลเวล L อยู่ (Lv.1 เริ่มที่ 0)
create or replace function public._rank_of_level(p_level int, p_rules jsonb)
returns jsonb language plpgsql immutable as $$
declare r jsonb; acc int := 0; n int;
begin
  for r in select * from jsonb_array_elements(p_rules -> 'ranks') loop
    n := coalesce((r ->> 'levels')::int, 0);
    if n = 0 or p_level <= acc + n then return r || jsonb_build_object('start_level', acc + 1); end if;
    acc := acc + n;
  end loop;
  return r || jsonb_build_object('start_level', acc + 1);
end; $$;

create or replace function public._level_of(p_exp int, p_rules jsonb)
returns jsonb language plpgsql immutable as $$
declare lvl int := 1; floor_exp int := 0; step int; cur jsonb;
begin
  loop
    step := (public._rank_of_level(lvl + 1, p_rules) ->> 'exp')::int;
    exit when p_exp < floor_exp + step or lvl >= 999;
    floor_exp := floor_exp + step; lvl := lvl + 1;
  end loop;
  cur := public._rank_of_level(lvl, p_rules);
  return jsonb_build_object('level', lvl, 'rank', cur ->> 'name', 'rank_start_level', (cur ->> 'start_level')::int,
                            'floor', floor_exp, 'next', floor_exp + step, 'exp', p_exp);
end; $$;

-- ปรับสถานะเลเวลทุกคนตาม EXP สะสม · ขึ้นเลเวล/ยศ → ลงฟีดทีม
create or replace function public._game_sync_levels()
returns int language plpgsql security definer set search_path = public as $$
declare rules jsonb := public._setting('game_rules'); r record; lv jsonb; n int := 0;
begin
  for r in select e.id, e.team, coalesce(sum(l.points), 0)::int as total, s.level as old_level, s.rank as old_rank
           from public.employees e
           left join public.exp_ledger l on l.employee_id = e.id
           left join public.game_state s on s.employee_id = e.id
           where exists (select 1 from public.exp_ledger x where x.employee_id = e.id) or s.employee_id is not null
           group by e.id, e.team, s.level, s.rank loop
    lv := public._level_of(greatest(r.total, 0), rules);
    insert into public.game_state (employee_id, exp, level, rank, updated_at) values (r.id, greatest(r.total, 0), (lv ->> 'level')::int, lv ->> 'rank', now())
      on conflict (employee_id) do update set exp = excluded.exp, level = excluded.level, rank = excluded.rank, updated_at = now();
    if r.old_level is not null and (lv ->> 'level')::int > r.old_level then
      insert into public.team_feed (team, employee_id, kind, body) values (r.team, r.id,
        case when lv ->> 'rank' <> r.old_rank then 'rank_up' else 'level_up' end,
        jsonb_build_object('level', (lv ->> 'level')::int, 'rank', lv ->> 'rank'));
    end if;
    n := n + 1;
  end loop;
  return n;
end; $$;

create or replace function public._game_guard()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.has_perm('manageUsers') then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
end; $$;

-- EXP รายวันจากผลงาน (ยอดเทียบเป้า, Conversion เทียบทีม, ถึงเป้าติดกัน) · คำนวณซ้ำได้
create or replace function public.game_compute_day(p_day date)
returns int language plpgsql security definer set search_path = public as $$
declare rules jsonb := public._setting('game_rules') -> 'daily'; r record; streak int; h record; n int := 0;
begin
  perform public._game_guard();
  delete from public.exp_ledger where day = p_day and kind in ('perf', 'conv', 'streak');
  for r in
    with t as (select d.employee_id e, e.team, d.sales, d.orders, d.answered from public.tls_daily d join public.employees e on e.id = d.employee_id
               where d.work_date = p_day and d.employee_id is not null),
    tm as (select team, sum(orders)::numeric / nullif(sum(answered), 0) c from t group by team)
    select t.*, tm.c team_conv, dt.target from t left join tm on tm.team = t.team
    left join public.daily_targets dt on dt.work_date = p_day and dt.employee_id = t.e and dt.target > 0 loop
    if r.target is not null and r.sales is not null then
      insert into public.exp_ledger (employee_id, day, kind, points, note)
      values (r.e, p_day, 'perf', least(round(r.sales / r.target * 100 * (rules ->> 'perf_per_pct')::numeric), (rules ->> 'perf_cap')::int)::int,
              'ยอดขาย ' || round(r.sales / r.target * 100) || '% ของเป้าวันนี้');
      n := n + 1;
      if r.sales >= r.target then
        streak := 0;
        for h in select d.sales >= x.target hit from public.tls_daily d join public.daily_targets x on x.employee_id = d.employee_id and x.work_date = d.work_date and x.target > 0
                 where d.employee_id = r.e and d.work_date <= p_day and d.sales is not null order by d.work_date desc loop
          exit when not h.hit; streak := streak + 1;
        end loop;
        if streak > 0 and streak % (rules ->> 'streak_days')::int = 0 then
          insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.e, p_day, 'streak', (rules ->> 'streak_bonus')::int, 'ถึงเป้าติดกัน ' || streak || ' วัน');
        end if;
      end if;
    end if;
    if coalesce(r.answered, 0) > 0 and r.team_conv is not null and r.orders::numeric / r.answered > r.team_conv then
      insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.e, p_day, 'conv', (rules ->> 'conv_above_team')::int,
        'Conversion ' || round(r.orders::numeric / r.answered * 100, 1) || '% สูงกว่าค่าเฉลี่ยทีม ' || round(r.team_conv * 100, 1) || '%');
    end if;
  end loop;
  return n;
end; $$;

-- EXP จากวินัยลีด (คิดเฉพาะวันนี้ ตอนปิดวัน): บันทึกลีดครบ, โทรกลับตามนัดครบ, นัดเลยกำหนด
create or replace function public.game_compute_leads(p_day date default null)
returns int language plpgsql security definer set search_path = public as $$
declare d date := coalesce(p_day, public._bkk_today()); rules jsonb := public._setting('game_rules'); r record; n int := 0;
begin
  perform public._game_guard();
  delete from public.exp_ledger where day = d and kind in ('leads_done', 'cb_done');
  for r in select rr.employee_id e,
                  count(*) filter (where rr.outcome is null and rr.assigned_at < d::timestamp at time zone 'Asia/Bangkok') pending,
                  bool_or(exists (select 1 from public.lead_events ev where ev.round_id = rr.id and (ev.at at time zone 'Asia/Bangkok')::date = d)) touched,
                  count(*) filter (where rr.data ->> 'cb' = d::text) cb_due,
                  count(*) filter (where rr.data ->> 'cb' = d::text and exists (select 1 from public.lead_events ev where ev.round_id = rr.id and (ev.at at time zone 'Asia/Bangkok')::date >= d)) cb_ok
           from public.lead_rounds rr where rr.status = 'assigned' and rr.employee_id is not null group by 1 loop
    if r.touched and r.pending = 0 then
      insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.e, d, 'leads_done', (rules #>> '{daily,leads_done}')::int, 'บันทึกผลลีดในมือครบ'); n := n + 1;
    end if;
    if r.cb_due > 0 and r.cb_ok = r.cb_due then
      insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.e, d, 'cb_done', (rules #>> '{daily,callbacks_done}')::int, 'โทรกลับตามนัดครบ ' || r.cb_due || ' ราย'); n := n + 1;
    end if;
  end loop;
  -- นัดโทรกลับเลยกำหนด (ครั้งเดียวต่อใบต่อวันนัด)
  insert into public.exp_ledger (employee_id, day, kind, ref, points, note)
  select rr.employee_id, (rr.data ->> 'cb')::date, 'callback_late', rr.id::text || ':' || (rr.data ->> 'cb'), (rules #>> '{instant,callback_late}')::int,
         'นัดโทรกลับลีด ' || coalesce(l.order_no, '') || ' เลยกำหนด'
  from public.lead_rounds rr join public.leads l on l.id = rr.lead_id
  where rr.status = 'assigned' and rr.employee_id is not null and coalesce(rr.data ->> 'cb', '') ~ '^\d{4}-\d{2}-\d{2}$' and (rr.data ->> 'cb')::date < d
    and not exists (select 1 from public.lead_events ev where ev.round_id = rr.id and (ev.at at time zone 'Asia/Bangkok')::date >= (rr.data ->> 'cb')::date)
  on conflict (employee_id, kind, day, ref) do nothing;
  return n;
end; $$;

-- ---------------------------------------------------------------------------
-- ตีกลับรายเดือนจาก BC (นับตามจำนวนออเดอร์ ตามนิยามของ BC-Return-Rate)
-- ---------------------------------------------------------------------------
create table if not exists public.bc_returns (
  month date not null check (extract(day from month) = 1),
  employee_id uuid not null references public.employees(id) on delete cascade,
  orders int not null check (orders >= 0),
  returned int not null check (returned >= 0),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (month, employee_id));
alter table public.bc_returns enable row level security;
drop policy if exists bc_returns_select on public.bc_returns;
create policy bc_returns_select on public.bc_returns for select using ((select public.is_active_user()));
grant select on public.bc_returns to authenticated;

-- p_rows = [{"emp_code": "CTLS_0001", "orders": 120, "returned": 9}, …] · แทนที่ข้อมูลของเดือนนั้น
create or replace function public.returns_import(p_month date, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; ok int := 0; miss text[] := '{}'; r jsonb; e uuid;
begin
  if not (public.has_perm('manageSales') or public.has_perm('manageUsers')) then raise exception 'ไม่มีสิทธิ์นำเข้าข้อมูลตีกลับ'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'ไม่มีแถวข้อมูล'; end if;
  delete from public.bc_returns where month = m;
  for r in select * from jsonb_array_elements(p_rows) loop
    select id into e from public.employees where upper(emp_code) = upper(trim(r ->> 'emp_code'));
    if e is null then miss := miss || (r ->> 'emp_code'); continue; end if;
    insert into public.bc_returns (month, employee_id, orders, returned) values (m, e, greatest((r ->> 'orders')::int, 0), greatest((r ->> 'returned')::int, 0))
      on conflict (month, employee_id) do update set orders = public.bc_returns.orders + excluded.orders, returned = public.bc_returns.returned + excluded.returned, updated_at = now();
    ok := ok + 1;
  end loop;
  return jsonb_build_object('month', m, 'saved', ok, 'unknown', to_jsonb(miss));
end; $$;

-- EXP รายเดือน: เป้าเดือน, คุณภาพ QA, เคส Excellent, หัวข้อดีขึ้น, ตีกลับ, ยอดต่ำ, QA ต่ำ, เคส Risk / Critical
-- เป้าเดือนและยอดต่ำคิดเมื่อเดือนจบแล้ว · ส่วน QA/ตีกลับคิดจากข้อมูลล่าสุดของเดือนนั้น (คำนวณซ้ำได้)
create or replace function public.game_compute_month(p_month date)
returns int language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; me date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
        ended boolean := (date_trunc('month', p_month) + interval '1 month')::date <= public._bkk_today();
        g jsonb := public._setting('game_rules'); mo jsonb := g -> 'monthly'; ins jsonb := g -> 'instant'; r record; n int := 0; v jsonb; rate numeric; tgt numeric; pts int;
begin
  perform public._game_guard();
  delete from public.exp_ledger where day = m and kind in ('month_target', 'sales_low', 'qa_quality', 'qa_excellent', 'qa_improved', 'qa_low', 'qa_risk', 'qa_critical', 'returns');
  for r in select e.id from public.employees e
           where exists (select 1 from public.tls_daily d where d.employee_id = e.id and d.work_date between m and me)
              or exists (select 1 from public.qam_people q where q.employee_id = e.id and q.month = m)
              or exists (select 1 from public.bc_returns b where b.employee_id = e.id and b.month = m) loop
    -- เป้าเดือน
    if ended then
      select coalesce((select t.sales from public.sales_targets t where t.month = m and t.employee_id = r.id limit 1),
                      (select nullif(sum(x.target), 0) from public.daily_targets x where x.employee_id = r.id and x.work_date between m and me)) into tgt;
      if tgt > 0 then
        select coalesce(sum(d.sales), 0) into rate from public.tls_daily d where d.employee_id = r.id and d.work_date between m and me;
        if rate >= tgt then
          insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.id, m, 'month_target', (mo ->> 'month_target')::int, 'ถึงเป้าทั้งเดือน');
        elsif rate < tgt * (mo ->> 'sales_low_pct')::numeric / 100 then
          insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.id, m, 'sales_low', (mo ->> 'sales_low')::int,
            'ยอดทั้งเดือน ' || round(rate / tgt * 100) || '% ของเป้า (ต่ำกว่า ' || (mo ->> 'sales_low_pct') || '%)');
        end if;
      end if;
    end if;
    -- QA จาก QAM
    select q.staff_view into v from public.qam_people q where q.employee_id = r.id and q.month = m limit 1;
    if v is not null and coalesce((v ->> 'evaluations')::int, 0) > 0 then
      if (v #>> '{behaviour_mix,risk_case}')::int > 0 then
        insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.id, m, 'qa_risk', (ins ->> 'qa_risk')::int * (v #>> '{behaviour_mix,risk_case}')::int,
          'เคส QA ระดับ Risk ' || (v #>> '{behaviour_mix,risk_case}') || ' เคส');
      end if;
      if (v #>> '{behaviour_mix,critical_error}')::int > 0 then
        insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.id, m, 'qa_critical', (ins ->> 'qa_critical')::int * (v #>> '{behaviour_mix,critical_error}')::int,
          'เคส QA ระดับ Critical ' || (v #>> '{behaviour_mix,critical_error}') || ' เคส');
      end if;
      if (v #>> '{behaviour_mix,excellent}')::int > 0 then
        insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.id, m, 'qa_excellent', (mo ->> 'excellent_case')::int * (v #>> '{behaviour_mix,excellent}')::int,
          'เคส QA ระดับ Excellent ' || (v #>> '{behaviour_mix,excellent}') || ' เคส');
      end if;
      if ended then
        pts := case v ->> 'quality' when 'EXCELLENT' then (mo ->> 'qa_excellent')::int when 'GOOD' then (mo ->> 'qa_good')::int else 0 end;
        if pts <> 0 then
          insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.id, m, 'qa_quality', pts, 'คุณภาพการขายทั้งเดือนระดับ ' || case v ->> 'quality' when 'EXCELLENT' then 'ดีเยี่ยม' else 'ดี' end);
        end if;
        if jsonb_typeof(v -> 'improved') = 'array' and jsonb_array_length(v -> 'improved') > 0 then
          insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.id, m, 'qa_improved',
            (mo ->> 'improved_topic')::int * least(jsonb_array_length(v -> 'improved'), (mo ->> 'improved_max')::int),
            'หัวข้อ QA ดีขึ้นจากเดือนก่อน ' || least(jsonb_array_length(v -> 'improved'), (mo ->> 'improved_max')::int) || ' หัวข้อ');
        end if;
        if (v ->> 'qa_score')::numeric * 100 < (mo ->> 'qa_low_pct')::numeric then
          insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.id, m, 'qa_low', (mo ->> 'qa_low')::int,
            'คะแนน QA ทั้งเดือน ' || round((v ->> 'qa_score')::numeric * 100, 1) || '% (ต่ำกว่า ' || (mo ->> 'qa_low_pct') || '%)');
        end if;
      end if;
    end if;
    -- ตีกลับ
    select case when b.orders >= (mo ->> 'return_min_orders')::int then b.returned::numeric / b.orders * 100 end into rate
      from public.bc_returns b where b.employee_id = r.id and b.month = m;
    if rate is not null then
      pts := case when rate < 5 then (mo ->> 'return_lt5')::int when rate < 10 then (mo ->> 'return_lt10')::int
                  when rate > (mo ->> 'return_high_pct')::numeric then (mo ->> 'return_high')::int else 0 end;
      if pts <> 0 then
        insert into public.exp_ledger (employee_id, day, kind, points, note) values (r.id, m, 'returns', pts, 'อัตราตีกลับ ' || round(rate, 1) || '%');
      end if;
    end if;
    n := n + 1;
  end loop;
  return n;
end; $$;

-- ฟีด: ทีมถึงเป้ารวมของวัน (ครั้งเดียวต่อทีมต่อวัน)
create or replace function public._game_team_targets(p_day date)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.team_feed (team, kind, body)
  select x.team, 'team_target', jsonb_build_object('day', p_day, 'pct', round(x.s / x.t * 100))
  from (select e.team, sum(d.sales) s, sum(t.target) t from public.tls_daily d join public.employees e on e.id = d.employee_id
        join public.daily_targets t on t.employee_id = d.employee_id and t.work_date = d.work_date
        where d.work_date = p_day group by e.team) x
  where x.t > 0 and x.s >= x.t
    and not exists (select 1 from public.team_feed f where f.team = x.team and f.kind = 'team_target' and f.body ->> 'day' = p_day::text);
end; $$;

-- งานประจำคืน: ลีดวันนี้, ผลงาน 7 วันล่าสุด, เดือนนี้และเดือนก่อน, แล้วปรับเลเวล
create or replace function public.game_nightly()
returns jsonb language plpgsql security definer set search_path = public as $$
declare t date := public._bkk_today(); d date; n int := 0;
begin
  perform public._game_guard();
  perform public.game_compute_leads(t);
  for d in select generate_series(t - 7, t, interval '1 day')::date loop
    n := n + public.game_compute_day(d); perform public._game_team_targets(d);
  end loop;
  perform public.game_compute_month(date_trunc('month', t)::date);
  perform public.game_compute_month((date_trunc('month', t) - interval '1 month')::date);
  return jsonb_build_object('days', n, 'people', public._game_sync_levels());
end; $$;

-- คำนวณย้อนหลัง (ผู้ดูแล) · ลีด/นัดโทรกลับคิดย้อนไม่ได้ ข้ามไป
create or replace function public.game_backfill(p_from date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t date := public._bkk_today(); d date; m date;
begin
  if not public.has_perm('manageUsers') then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  if p_from < t - 400 then raise exception 'ย้อนได้ไม่เกิน 400 วัน'; end if;
  for d in select generate_series(p_from, t, interval '1 day')::date loop perform public.game_compute_day(d); end loop;
  for m in select generate_series(date_trunc('month', p_from), date_trunc('month', t), interval '1 month')::date loop perform public.game_compute_month(m); end loop;
  return jsonb_build_object('people', public._game_sync_levels());
end; $$;

-- ข้อมูลเกมของฉัน
create or replace function public.my_game()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); rules jsonb := public._setting('game_rules'); total int; t date := public._bkk_today(); streak int := 0; h record;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  select greatest(coalesce(sum(points), 0), 0)::int into total from public.exp_ledger where employee_id = me;
  for h in select d.sales >= x.target hit from public.tls_daily d join public.daily_targets x on x.employee_id = d.employee_id and x.work_date = d.work_date and x.target > 0
           where d.employee_id = me and d.work_date <= t and d.sales is not null order by d.work_date desc loop
    exit when not h.hit; streak := streak + 1;
  end loop;
  return jsonb_build_object(
    'level', public._level_of(total, rules),
    'ranks', rules -> 'ranks',
    'streak', streak,
    'month_gain', (select coalesce(sum(points), 0) from public.exp_ledger where employee_id = me and day >= date_trunc('month', t)::date),
    'week_gain', (select coalesce(sum(points), 0) from public.exp_ledger where employee_id = me and day > t - 7),
    'prev_week_gain', (select coalesce(sum(points), 0) from public.exp_ledger where employee_id = me and day > t - 14 and day <= t - 7),
    'today_gain', (select coalesce(sum(points), 0) from public.exp_ledger where employee_id = me and day = t),
    'ledger', (select coalesce(jsonb_agg(jsonb_build_object('day', l.day, 'kind', l.kind, 'points', l.points, 'note', l.note) order by l.day desc, l.id desc), '[]'::jsonb)
               from (select * from public.exp_ledger where employee_id = me order by day desc, id desc limit 40) l));
end; $$;

-- ---------------------------------------------------------------------------
-- กระดานอันดับในทีม: ชื่อทุกคน · ไม่มียอดขาย (Gross Sales) และไม่มีเลเวล/ยศ
-- p_period = 'day' | 'month' · QA และตีกลับมีเฉพาะรายเดือน
-- ---------------------------------------------------------------------------
drop function if exists public.my_leaderboard(text, date);  -- v1.33.3 เปลี่ยนคอลัมน์ผลลัพธ์ (ติดตั้งซ้ำได้)
create or replace function public.my_leaderboard(p_period text, p_date date default null)
returns table (nickname text, emp_code text, is_me boolean, orders bigint, pct_target numeric, conversion numeric, qa_score numeric, return_rate numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee(); tm text; d date := coalesce(p_date, public._bkk_today()); f date; t date;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if p_period not in ('day', 'month') then raise exception 'ช่วงเวลาไม่ถูกต้อง'; end if;
  select team into tm from public.employees where id = me;
  if p_period = 'day' then f := d; t := d; else f := date_trunc('month', d)::date; t := least(d, (date_trunc('month', d) + interval '1 month - 1 day')::date); end if;
  return query
  select e.nickname, e.emp_code, e.id = me,
         sum(x.orders)::bigint,
         case when sum(dt.target) filter (where x.sales is not null) > 0
              then round(sum(x.sales) filter (where dt.target is not null) / sum(dt.target) filter (where x.sales is not null) * 100, 1) end,
         case when sum(x.answered) > 0 then round(sum(x.orders)::numeric / sum(x.answered) * 100, 1) end,
         case when p_period = 'month' then (select round((q.staff_view ->> 'qa_score')::numeric * 100, 1) from public.qam_people q
                                            where q.employee_id = e.id and q.month = f and coalesce((q.staff_view ->> 'evaluations')::int, 0) > 0 limit 1) end,
         case when p_period = 'month' then (select round(b.returned::numeric / nullif(b.orders, 0) * 100, 1) from public.bc_returns b where b.employee_id = e.id and b.month = f) end
  from public.employees e
  join public.employee_statuses s on s.name = e.status and s.is_active
  left join public.tls_daily x on x.employee_id = e.id and x.work_date between f and t
  left join public.daily_targets dt on dt.employee_id = e.id and dt.work_date = x.work_date and dt.target > 0
  where e.team = tm
  group by e.id, e.nickname, e.emp_code
  having count(x.work_date) > 0 or e.id = me;
end; $$;

-- เทียบตัวเองกับค่ากลางของทีม (ไม่มียอดขายของคนอื่น) สำหรับหน้าวิเคราะห์เชิงลึก
create or replace function public.my_compare(p_from date, p_to date)
returns table (metric text, mine numeric, team_median numeric, my_rank int, people int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee(); tm text;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if p_to < p_from or p_to - p_from > 92 then raise exception 'เลือกช่วงได้ไม่เกิน 3 เดือน'; end if;
  select team into tm from public.employees where id = me;
  return query
  with p as (
    select d.employee_id e, count(*) filter (where d.orders is not null) days, sum(d.orders) o, sum(d.answered) a, sum(d.sales) s, sum(d.talk_hours) h, sum(d.leads_called) lc
    from public.tls_daily d join public.employees e on e.id = d.employee_id where e.team = tm and d.work_date between p_from and p_to group by 1),
  v as (
    select e, 'orders_per_day' k, o::numeric / nullif(days, 0) val from p union all
    select e, 'conversion', o::numeric / nullif(a, 0) * 100 from p union all
    select e, 'basket', s / nullif(o, 0) from p union all
    select e, 'answered_per_day', a::numeric / nullif(days, 0) from p union all
    select e, 'talk_hours_per_day', h / nullif(days, 0) from p union all
    select e, 'calls_per_day', lc::numeric / nullif(days, 0) from p),
  r as (select v.*, rank() over (partition by k order by val desc nulls last) rk, count(*) filter (where val is not null) over (partition by k) cnt from v)
  select r.k, round(r.val, 2), round((select percentile_cont(0.5) within group (order by val) from v x where x.k = r.k and x.val is not null)::numeric, 2), r.rk::int, r.cnt::int
  from r where r.e = me;
end; $$;

-- นัดโทรกลับของฉัน (ปฏิทิน)
create or replace function public.my_callbacks(p_from date, p_to date)
returns table (round_id uuid, order_no text, cb date, product text, done boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee();
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  return query select rr.id, l.order_no, (rr.data ->> 'cb')::date, coalesce(l.data ->> 'p', ''),
    exists (select 1 from public.lead_events ev where ev.round_id = rr.id and (ev.at at time zone 'Asia/Bangkok')::date >= (rr.data ->> 'cb')::date)
  from public.lead_rounds rr join public.leads l on l.id = rr.lead_id
  where rr.employee_id = me and rr.status = 'assigned' and coalesce(rr.data ->> 'cb', '') ~ '^\d{4}-\d{2}-\d{2}$'
    and (rr.data ->> 'cb')::date between p_from and p_to;
end; $$;

-- คุณภาพการขาย: staff_view ตามการตั้งค่า + ค่าเฉลี่ยทีมรายหัวข้อ + คำแนะนำ
create or replace function public.my_qa_detail(p_month date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); m date := date_trunc('month', coalesce(p_month, public._bkk_today()))::date; tm text;
        st jsonb := public._setting('qa_staff'); v jsonb; crit jsonb; v_team jsonb; q record;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  select e.team into tm from public.employees e where e.id = me;
  select * into q from public.qam_people where employee_id = me and month = m limit 1;
  if q is null then return null; end if;
  v := q.staff_view;
  if coalesce((st ->> 'show_team_avg')::boolean, true) then
    select coalesce(jsonb_object_agg(code, a), '{}'::jsonb) into v_team from (
      select c ->> 'code' code, round(avg((c ->> 'avg')::numeric), 2) a
      from public.qam_people p join public.employees e on e.id = p.employee_id, jsonb_array_elements(coalesce(p.staff_view -> 'criteria', '[]'::jsonb)) c
      where p.month = m and e.team = tm and c ->> 'avg' is not null group by 1) z;
  end if;
  crit := case when coalesce((st ->> 'show_criteria')::boolean, true) and coalesce((v ->> 'evaluations')::int, 0) >= coalesce((st ->> 'min_cases')::int, 0)
               then coalesce(v -> 'criteria', '[]'::jsonb) else null end;
  return jsonb_build_object('month', m, 'fetched_at', q.fetched_at, 'settings', st, 'advice', public._setting('qa_advice'),
    'view', v - 'criteria' - 'team' - 'growth', 'criteria', crit, 'team_avg', v_team,
    'criteria_hidden', case when crit is null then coalesce((v ->> 'evaluations')::int, 0) end);
end; $$;

-- ---------------------------------------------------------------------------
-- ฟีดทีม + ปรบมือ + ส่งกำลังใจ
-- ---------------------------------------------------------------------------
create or replace function public.my_feed()
returns table (id bigint, kind text, at timestamptz, nickname text, emp_code text, body jsonb, claps int, clapped boolean, mine boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee(); tm text;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  select team into tm from public.employees where id = me;
  return query select f.id, f.kind, f.at, e.nickname, e.emp_code,
    f.body || case when f.kind = 'kudos' then jsonb_build_object('to_nickname', (select x.nickname from public.employees x where x.id = (f.body ->> 'to')::uuid)) else '{}'::jsonb end,
    (select count(*)::int from public.feed_claps c where c.feed_id = f.id), exists (select 1 from public.feed_claps c where c.feed_id = f.id and c.employee_id = me), f.employee_id = me
  from public.team_feed f left join public.employees e on e.id = f.employee_id
  where f.team = tm and f.at > now() - interval '30 days' order by f.at desc limit 50;
end; $$;

create or replace function public.feed_clap(p_id bigint)
returns boolean language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if not exists (select 1 from public.team_feed f join public.employees e on e.id = me where f.id = p_id and f.team = e.team) then raise exception 'ไม่พบรายการ'; end if;
  if exists (select 1 from public.feed_claps where feed_id = p_id and employee_id = me) then
    delete from public.feed_claps where feed_id = p_id and employee_id = me; return false;
  end if;
  insert into public.feed_claps (feed_id, employee_id) values (p_id, me); return true;
end; $$;

create or replace function public.kudos_send(p_to uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); tm text; lim int := coalesce((public._setting('game_rules') ->> 'kudos_per_day')::int, 5);
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if p_to = me then raise exception 'ส่งกำลังใจให้ตัวเองไม่ได้'; end if;
  select team into tm from public.employees where id = me;
  if not exists (select 1 from public.employees where id = p_to and team = tm) then raise exception 'ส่งได้เฉพาะเพื่อนในทีม'; end if;
  if (select count(*) from public.team_feed where employee_id = me and kind = 'kudos' and (at at time zone 'Asia/Bangkok')::date = public._bkk_today()) >= lim then
    raise exception 'วันนี้ส่งกำลังใจครบ % ครั้งแล้ว', lim;
  end if;
  insert into public.team_feed (team, employee_id, kind, body) values (tm, me, 'kudos', jsonb_build_object('to', p_to, 'note', left(trim(coalesce(p_note, '')), 140)));
end; $$;

-- เพื่อนในทีม (ส่งกำลังใจ / แชท)
create or replace function public.my_teammates()
returns table (employee_id uuid, nickname text, emp_code text, profile_id uuid)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee(); tm text;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  select team into tm from public.employees where id = me;
  return query select e.id, e.nickname, e.emp_code, (select p.id from public.profiles p where p.employee_id = e.id and p.active limit 1)
  from public.employees e join public.employee_statuses s on s.name = e.status and s.is_active
  where e.team = tm and e.id <> me order by e.emp_code;
end; $$;

-- ---------------------------------------------------------------------------
-- แชท
-- ---------------------------------------------------------------------------
create table if not exists public.chat_rooms (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('team', 'consult', 'dm', 'all')),
  team text,
  owner_employee uuid references public.employees(id) on delete cascade,   -- consult
  a uuid references public.profiles(id) on delete cascade,                 -- dm
  b uuid references public.profiles(id) on delete cascade,
  last_at timestamptz,
  created_at timestamptz not null default now());
create unique index if not exists uq_chat_team on public.chat_rooms(team) where kind = 'team';
create unique index if not exists uq_chat_consult on public.chat_rooms(owner_employee) where kind = 'consult';
create unique index if not exists uq_chat_dm on public.chat_rooms(a, b) where kind = 'dm';
create unique index if not exists uq_chat_all on public.chat_rooms(kind) where kind = 'all';

create table if not exists public.chat_messages (
  id bigserial primary key,
  room_id uuid not null references public.chat_rooms(id) on delete cascade,
  sender uuid references public.profiles(id) on delete set null,
  body text not null check (length(body) between 1 and 2000),
  created_at timestamptz not null default now(),
  reported_at timestamptz,
  reported_by uuid);
create index if not exists idx_chat_messages_room on public.chat_messages(room_id, id desc);

create table if not exists public.chat_reads (
  room_id uuid not null references public.chat_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  last_id bigint not null default 0,
  primary key (room_id, user_id));

-- ทีมที่ผู้ใช้ภายในดูแลในแชท (permissions.chatSup + chatTeams ว่าง = ทุกทีม)
create or replace function public._chat_sup_of(p_team text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select p.active and p.role <> 'STAFF' and coalesce((p.permissions ->> 'chatSup')::boolean, false)
    and (jsonb_typeof(p.permissions -> 'chatTeams') is distinct from 'array' or jsonb_array_length(p.permissions -> 'chatTeams') = 0
         or (p.permissions -> 'chatTeams') ? coalesce(p_team, ''))
    from public.profiles p where p.id = auth.uid()), false)
$$;

create or replace function public.chat_can_read(p_room uuid)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare r public.chat_rooms; st jsonb := public._setting('chat'); p record; myteam text;
begin
  select * into r from public.chat_rooms where id = p_room;
  if r.id is null then return false; end if;
  select id, active, role, employee_id into p from public.profiles where id = auth.uid();
  if not found or not p.active then return false; end if;
  if not coalesce((st #>> array['rooms', r.kind])::boolean, false) then return false; end if;
  if p.role = 'STAFF' then select team into myteam from public.employees where id = p.employee_id; end if;
  if coalesce((st #>> array['admin_read', r.kind])::boolean, false) and p.role <> 'STAFF' and public.has_perm('manageUsers') then return true; end if;
  return case r.kind
    when 'all' then true
    when 'team' then (p.role = 'STAFF' and myteam = r.team) or public._chat_sup_of(r.team)
    when 'consult' then (p.role = 'STAFF' and p.employee_id = r.owner_employee)
                        or public._chat_sup_of((select team from public.employees where id = r.owner_employee))
    when 'dm' then p.id in (r.a, r.b)
    else false end;
end; $$;

alter table public.chat_rooms enable row level security;
alter table public.chat_messages enable row level security;
alter table public.chat_reads enable row level security;
drop policy if exists chat_rooms_select on public.chat_rooms;
create policy chat_rooms_select on public.chat_rooms for select using ((select public.chat_can_read(id)));
drop policy if exists chat_messages_select on public.chat_messages;
create policy chat_messages_select on public.chat_messages for select using ((select public.chat_can_read(room_id)));
grant select on public.chat_rooms, public.chat_messages to authenticated;

-- ห้องที่ฉันเข้าได้ (สร้างห้องทีม / ห้องปรึกษาซุปของตัวเองให้อัตโนมัติ)
create or replace function public.chat_my_rooms()
returns table (id uuid, kind text, title text, subtitle text, last_at timestamptz, unread int, readers text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare st jsonb := public._setting('chat'); p record; myteam text; t record;
begin
  select pr.id, pr.active, pr.role, pr.employee_id into p from public.profiles pr where pr.id = auth.uid();
  if not found or not p.active then raise exception 'ไม่มีสิทธิ์'; end if;
  if p.role = 'STAFF' then
    select e.team into myteam from public.employees e where e.id = p.employee_id;
    if (st #>> '{rooms,team}')::boolean and myteam is not null then insert into public.chat_rooms (kind, team) values ('team', myteam) on conflict do nothing; end if;
    if (st #>> '{rooms,consult}')::boolean then insert into public.chat_rooms (kind, owner_employee) values ('consult', p.employee_id) on conflict do nothing; end if;
  else
    for t in select code from public.teams loop
      if (st #>> '{rooms,team}')::boolean and public._chat_sup_of(t.code) then insert into public.chat_rooms (kind, team) values ('team', t.code) on conflict do nothing; end if;
    end loop;
  end if;
  if (st #>> '{rooms,all}')::boolean then insert into public.chat_rooms (kind) values ('all') on conflict do nothing; end if;
  return query
  select r.id, r.kind,
    case r.kind when 'team' then 'ห้องทีม ' || coalesce(tt.name, r.team) when 'all' then 'ห้องรวมทุกทีม'
      when 'consult' then case when p.role = 'STAFF' then 'ปรึกษาซุป' else 'ปรึกษา: ' || coalesce(oe.nickname, '') || ' (' || coalesce(oe.emp_code, '') || ')' end
      else coalesce((select coalesce(e2.nickname, x.display_name) from public.profiles x left join public.employees e2 on e2.id = x.employee_id
                     where x.id = case when r.a = p.id then r.b else r.a end), 'แชทส่วนตัว') end,
    (select left(m.body, 60) from public.chat_messages m where m.room_id = r.id order by m.id desc limit 1),
    r.last_at,
    (select count(*)::int from public.chat_messages m where m.room_id = r.id and m.sender is distinct from p.id
       and m.id > coalesce((select cr.last_id from public.chat_reads cr where cr.room_id = r.id and cr.user_id = p.id), 0)),
    case r.kind when 'team' then 'สมาชิกทีม + ซุปของทีม' when 'consult' then 'คุณ + ซุปของทีม' when 'dm' then 'เฉพาะ 2 คน' else 'ทุกคน' end
      || case when coalesce((st #>> array['admin_read', r.kind])::boolean, false) then ' · ผู้ดูแลระบบอ่านได้' else '' end
  from public.chat_rooms r left join public.teams tt on tt.code = r.team left join public.employees oe on oe.id = r.owner_employee
  where public.chat_can_read(r.id)
  order by case r.kind when 'consult' then case when p.role = 'STAFF' then 0 else 3 end when 'team' then 1 when 'all' then 2 else 4 end, r.last_at desc nulls last;
end; $$;

-- คนที่แชทส่วนตัวได้ (ผู้ใช้ที่ใช้งานอยู่)
create or replace function public.chat_people()
returns table (profile_id uuid, name text, sub text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not coalesce((public._setting('chat') #>> '{rooms,dm}')::boolean, false) then return; end if;
  if not exists (select 1 from public.profiles where id = auth.uid() and active) then raise exception 'ไม่มีสิทธิ์'; end if;
  return query select p.id, coalesce(e.nickname, p.display_name), coalesce(e.emp_code || ' · ทีม ' || coalesce(e.team, '-'), 'หัวหน้า / ผู้ดูแล')
  from public.profiles p left join public.employees e on e.id = p.employee_id
  where p.active and p.id <> auth.uid() order by (p.role = 'STAFF'), 2;
end; $$;

create or replace function public.chat_open_dm(p_profile uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare x uuid := least(auth.uid(), p_profile); y uuid := greatest(auth.uid(), p_profile); rid uuid;
begin
  if not coalesce((public._setting('chat') #>> '{rooms,dm}')::boolean, false) then raise exception 'ปิดแชทส่วนตัวอยู่'; end if;
  if p_profile = auth.uid() or not exists (select 1 from public.profiles where id = p_profile and active) then raise exception 'ไม่พบผู้ใช้'; end if;
  if not exists (select 1 from public.profiles where id = auth.uid() and active) then raise exception 'ไม่มีสิทธิ์'; end if;
  insert into public.chat_rooms (kind, a, b) values ('dm', x, y) on conflict do nothing;
  select id into rid from public.chat_rooms where kind = 'dm' and a = x and b = y;
  return rid;
end; $$;

create or replace function public.chat_list(p_room uuid, p_before bigint default null)
returns table (id bigint, sender_name text, mine boolean, body text, created_at timestamptz, reported boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.chat_can_read(p_room) then raise exception 'ไม่มีสิทธิ์อ่านห้องนี้'; end if;
  return query select * from (
    select m.id, coalesce(e.nickname, p.display_name, '—'), m.sender = auth.uid(), m.body, m.created_at, m.reported_at is not null
    from public.chat_messages m left join public.profiles p on p.id = m.sender left join public.employees e on e.id = p.employee_id
    where m.room_id = p_room and (p_before is null or m.id < p_before) order by m.id desc limit 60) z order by z.id;
end; $$;

create or replace function public.chat_send(p_room uuid, p_body text)
returns bigint language plpgsql security definer set search_path = public as $$
declare st jsonb := public._setting('chat'); b text := trim(coalesce(p_body, '')); nid bigint; h jsonb := st -> 'hours'; now_t time := (now() at time zone 'Asia/Bangkok')::time;
begin
  if not public.chat_can_read(p_room) then raise exception 'ไม่มีสิทธิ์ส่งข้อความในห้องนี้'; end if;
  if b = '' then raise exception 'พิมพ์ข้อความก่อน'; end if;
  if length(b) > 2000 then raise exception 'ข้อความยาวเกิน 2,000 ตัวอักษร'; end if;
  if jsonb_typeof(h) = 'object' and (h ->> 'from') is not null and (h ->> 'to') is not null
     and not (now_t between (h ->> 'from')::time and (h ->> 'to')::time) then
    raise exception 'แชทได้เฉพาะ % – % น.', h ->> 'from', h ->> 'to';
  end if;
  insert into public.chat_messages (room_id, sender, body) values (p_room, auth.uid(), b) returning id into nid;
  update public.chat_rooms set last_at = now() where id = p_room;
  insert into public.chat_reads (room_id, user_id, last_id) values (p_room, auth.uid(), nid)
    on conflict (room_id, user_id) do update set last_id = greatest(public.chat_reads.last_id, excluded.last_id);
  return nid;
end; $$;

create or replace function public.chat_mark_read(p_room uuid, p_last bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.chat_can_read(p_room) then return; end if;
  insert into public.chat_reads (room_id, user_id, last_id) values (p_room, auth.uid(), p_last)
    on conflict (room_id, user_id) do update set last_id = greatest(public.chat_reads.last_id, excluded.last_id);
end; $$;

create or replace function public.chat_unread_total()
returns int language sql stable security definer set search_path = public as $$
  select coalesce(sum((select count(*) from public.chat_messages m where m.room_id = r.id and m.sender is distinct from auth.uid()
     and m.id > coalesce((select cr.last_id from public.chat_reads cr where cr.room_id = r.id and cr.user_id = auth.uid()), 0))), 0)::int
  from public.chat_rooms r where public.chat_can_read(r.id)
$$;

create or replace function public.chat_report(p_msg bigint)
returns void language plpgsql security definer set search_path = public as $$
declare rid uuid;
begin
  if not coalesce((public._setting('chat') ->> 'report')::boolean, true) then raise exception 'ปิดการรายงานข้อความอยู่'; end if;
  select room_id into rid from public.chat_messages where id = p_msg;
  if rid is null or not public.chat_can_read(rid) then raise exception 'ไม่พบข้อความ'; end if;
  update public.chat_messages set reported_at = now(), reported_by = auth.uid() where id = p_msg and reported_at is null;
end; $$;

-- ผู้ดูแลเห็นเฉพาะข้อความที่ถูกรายงาน
create or replace function public.chat_reported()
returns table (id bigint, room_kind text, sender_name text, body text, created_at timestamptz, reported_at timestamptz, reporter text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.has_perm('manageUsers') then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  return query select m.id, r.kind, coalesce(e.nickname, p.display_name), m.body, m.created_at, m.reported_at,
    (select coalesce(e2.nickname, p2.display_name) from public.profiles p2 left join public.employees e2 on e2.id = p2.employee_id where p2.id = m.reported_by)
  from public.chat_messages m join public.chat_rooms r on r.id = m.room_id left join public.profiles p on p.id = m.sender left join public.employees e on e.id = p.employee_id
  where m.reported_at is not null order by m.reported_at desc limit 200;
end; $$;

create or replace function public.chat_purge()
returns int language plpgsql security definer set search_path = public as $$
declare st jsonb := public._setting('chat'); n int;
begin
  delete from public.chat_messages m using public.chat_rooms r
  where r.id = m.room_id and m.reported_at is null
    and m.created_at < now() - make_interval(days => coalesce((st #>> array['keep_days', r.kind])::int, 180));
  get diagnostics n = row_count; return n;
end; $$;

-- แจ้งข้อความใหม่แบบทันที (Supabase Realtime) ถ้ามี publication
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'chat_messages') then
    alter publication supabase_realtime add table public.chat_messages;
  end if;
exception when others then raise notice 'เปิดแจ้งเตือนแชททันทีไม่ได้ (%): ใช้การโหลดซ้ำแทน', sqlerrm;
end $$;

-- ตั้งเวลา: คำนวณ EXP ทุกคืน 23:50 (16:50 UTC) · ลบข้อความเก่าทุกคืน 03:10 (20:10 UTC)
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname in ('tsm-game-nightly', 'tsm-chat-purge');
    perform cron.schedule('tsm-game-nightly', '50 16 * * *', 'select public.game_nightly()');
    perform cron.schedule('tsm-chat-purge', '10 20 * * *', 'select public.chat_purge()');
  end if;
exception when others then raise notice 'ตั้งเวลาไม่ได้ (%): ใช้ปุ่ม "คำนวณ EXP ตอนนี้" แทน', sqlerrm;
end $$;

-- สิทธิ์ใหม่ในบทบาท: chatSup (ตอบแชทพนักงาน) · ผู้ดูแลระบบและซุปได้เป็นค่าเริ่มต้น
update public.roles set permissions = permissions || '{"chatSup": true}'::jsonb where code in ('ADMIN', 'SUP') and not permissions ? 'chatSup';
update public.roles set permissions = permissions || '{"chatSup": false}'::jsonb where not permissions ? 'chatSup';

-- สิทธิ์เรียกฟังก์ชัน
revoke all on function public._game_defaults(text), public._jsonb_deep_merge(jsonb, jsonb), public._setting(text), public._level_of(int, jsonb), public._rank_of_level(int, jsonb),
  public._game_sync_levels(), public._game_guard(), public._game_team_targets(date), public._chat_sup_of(text), public.chat_purge() from public, anon, authenticated;
revoke all on function public.game_get_setting(text), public.game_set_setting(text, jsonb), public.game_compute_day(date), public.game_compute_leads(date),
  public.game_compute_month(date), public.game_nightly(), public.game_backfill(date), public.returns_import(date, jsonb), public.my_game(),
  public.my_leaderboard(text, date), public.my_compare(date, date), public.my_callbacks(date, date), public.my_qa_detail(date), public.my_feed(),
  public.feed_clap(bigint), public.kudos_send(uuid, text), public.my_teammates(), public.chat_can_read(uuid), public.chat_my_rooms(), public.chat_people(),
  public.chat_open_dm(uuid), public.chat_list(uuid, bigint), public.chat_send(uuid, text), public.chat_mark_read(uuid, bigint), public.chat_unread_total(),
  public.chat_report(bigint), public.chat_reported() from public, anon;
grant execute on function public.game_get_setting(text), public.game_set_setting(text, jsonb), public.game_compute_day(date), public.game_compute_leads(date),
  public.game_compute_month(date), public.game_nightly(), public.game_backfill(date), public.returns_import(date, jsonb), public.my_game(),
  public.my_leaderboard(text, date), public.my_compare(date, date), public.my_callbacks(date, date), public.my_qa_detail(date), public.my_feed(),
  public.feed_clap(bigint), public.kudos_send(uuid, text), public.my_teammates(), public.chat_can_read(uuid), public.chat_my_rooms(), public.chat_people(),
  public.chat_open_dm(uuid), public.chat_list(uuid, bigint), public.chat_send(uuid, text), public.chat_mark_read(uuid, bigint), public.chat_unread_total(),
  public.chat_report(bigint), public.chat_reported() to authenticated;

commit;
notify pgrst, 'reload schema';
