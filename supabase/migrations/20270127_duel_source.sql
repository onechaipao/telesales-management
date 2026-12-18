-- v1.33.37 ท้าดวล: เลือกแหล่งข้อมูล "วัดจากลีด" (ค่าเริ่มต้น เรียลไทม์ ตัดสินเช้าวันถัดไป) หรือ "วัดจาก BC" (รอข้อมูลนำเข้าวันสุดท้าย 1–2 วัน)
-- ทุกความยาว (1 / 3 / 7 วัน) ใช้แหล่งเดียวกันตามที่เลือก · v1.33.38: Conversion / รับสาย / โทรออก / วันถึงเป้า วัดจากลีดได้ด้วย · เหลือ BC อย่างเดียวคือชั่วโมงคุยสาย
-- ดวลที่มีอยู่แล้ว: เดิม 1 วันนับจากลีด หลายวันนับจาก BC → คงผลแบบเดิม (ทำครั้งเดียวตอนเพิ่มคอลัมน์ รันซ้ำไม่ทับ)
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'duels' and column_name = 'source') then
    alter table public.duels add column source text not null default 'lead';
    update public.duels set source = 'bc' where (d_to > d_from and metric in ('orders', 'sales', 'pct_target'))
      or metric in ('conversion', 'answered', 'called', 'days_hit', 'talk_hours', 'basket', 'per_hour');
  end if;
end $$;
alter table public.duels drop constraint if exists duels_source_check;
alter table public.duels add constraint duels_source_check check (source in ('lead', 'bc'));

-- ค้นเหตุการณ์ของรอบลีด (ใช้ทั้งหน้าแรก "วันนี้" ภารกิจ และดวล) · เดิมไม่มีดัชนีตาม round_id
create index if not exists idx_lead_events_round on public.lead_events(round_id, at);

-- แหล่งข้อมูลจริงของตัววัด
create or replace function public._duel_src(p_metric text, p_source text) returns text language sql immutable as $$
  -- ชั่วโมงคุยสายมีเฉพาะใน BC · ลีดไม่มีฟิลด์นี้ · ตัววัดจากลีดล้วน (lead_* โทร โปร นัดโทรกลับ) BC ไม่มีข้อมูลรายลีด
  select case when p_metric in ('talk_hours', 'per_hour') then 'bc'
              when p_metric in ('orders', 'sales', 'pct_target', 'conversion', 'answered', 'called', 'days_hit', 'basket') then case when p_source = 'bc' then 'bc' else 'lead' end
              else 'lead' end
$$;

-- ออเดอร์ / ยอดขาย / เป้า จากลีดในช่วงวันที่ (ตรรกะเดียวกับ "วันนี้ (จากลีด)" บนหน้าแรก แต่คิดทั้งช่วงในครั้งเดียว เฉพาะคนที่ระบุ)
drop function if exists public._lead_range_values(uuid[], date, date);
create or replace function public._lead_range_values(p_emps uuid[], p_from date, p_to date)
returns table (orders int, amt numeric, target numeric, called int, contact int, days_hit int)
language sql stable security definer set search_path = public as $$
  with lt as (select least(p_to, public._bkk_today()) d),
  ev as (  -- ผลโทรล่าสุดของแต่ละลีดในแต่ละวัน (เหมือนตัวเลข "วันนี้ (จากลีด)")
    select distinct on (ev.round_id, (ev.at at time zone 'Asia/Bangkok')::date) ev.round_id, rr.employee_id emp,
      (ev.at at time zone 'Asia/Bangkok')::date as dy, ev.detail -> 'values' ->> 'last' lbl
    from public.lead_events ev join public.lead_rounds rr on rr.id = ev.round_id
    where rr.employee_id = any(p_emps) and ev.kind = 'update' and ev.detail -> 'values' ? 'last'
      and ev.at >= (p_from::timestamp at time zone 'Asia/Bangkok') and ev.at < (((select d from lt) + 1)::timestamp at time zone 'Asia/Bangkok')
    order by ev.round_id, (ev.at at time zone 'Asia/Bangkok')::date, ev.at desc),
  evx as (select ev.*, coalesce((o.flags ->> 'no_contact')::boolean, false) nc, coalesce((o.flags ->> 'needs_order')::boolean, false) sale
          from ev left join public.lead_field_options o on o.field_key = 'last' and o.label = ev.lbl),
  sold as (select x.emp, x.dy, count(*)::int n, coalesce(sum(case when (rr.data ->> 'amt') ~ '^-?[0-9]+(\.[0-9]+)?$' then (rr.data ->> 'amt')::numeric end), 0) amt
           from evx x join public.lead_rounds rr on rr.id = x.round_id
           where x.sale and not exists (select 1 from public.lead_sales s where s.round_id = x.round_id and s.deleted_at is null) group by 1, 2),
  fs as (select s.employee_id emp, (s.created_at at time zone 'Asia/Bangkok')::date as dy, count(*)::int n, coalesce(sum(s.total), 0) amt from public.lead_sales s
         where s.employee_id = any(p_emps) and s.deleted_at is null
           and s.created_at >= (p_from::timestamp at time zone 'Asia/Bangkok') and s.created_at < (((select d from lt) + 1)::timestamp at time zone 'Asia/Bangkok') group by 1, 2),
  dd as (select emp, dy, sum(n)::int n, sum(amt) amt from (select * from sold union all select * from fs) u group by 1, 2),
  tg as (select t.employee_id emp, t.work_date as dy, t.target from public.daily_targets t
         where t.employee_id = any(p_emps) and t.target > 0 and t.work_date between p_from and (select d from lt))
  select coalesce((select sum(n) from dd), 0)::int, coalesce((select sum(amt) from dd), 0), (select sum(target) from tg),
    (select count(*) from evx)::int, (select count(*) from evx where not nc)::int,
    (select count(*) from tg join dd using (emp, dy) where dd.amt >= tg.target)::int
$$;

drop function if exists public._duel_avg(uuid[], text, date, date);
drop function if exists public._duel_value(uuid[], text, date, date);
create or replace function public._duel_value(p_emps uuid[], p_metric text, p_from date, p_to date, p_source text default 'lead')
returns numeric language plpgsql stable security definer set search_path = public as $$
declare t0 timestamptz := (p_from::timestamp at time zone 'Asia/Bangkok'); t1 timestamptz := ((least(p_to, public._bkk_today()) + 1)::timestamp at time zone 'Asia/Bangkok');
  src text := public._duel_src(p_metric, p_source); r record;
begin
  if p_metric = 'lead_calls' then return (select count(*) from public._lead_calls(p_emps, t0, t1)); end if;
  if p_metric = 'promo_orders' then
    return (select count(*) from public.lead_sales s where s.deleted_at is null and s.employee_id = any(p_emps)
              and cardinality(s.promo_ids) > 0 and s.created_at >= t0 and s.created_at < t1);
  end if;
  if p_metric in ('orders', 'sales', 'pct_target', 'conversion', 'answered', 'called', 'days_hit', 'basket') and src = 'lead' then
    select * into r from public._lead_range_values(p_emps, p_from, p_to);
    return case p_metric when 'orders' then r.orders when 'sales' then r.amt when 'pct_target' then round(r.amt / nullif(r.target, 0) * 100, 1)
      when 'conversion' then round(r.orders * 100.0 / nullif(r.contact, 0), 1) when 'answered' then r.contact when 'called' then r.called
      when 'days_hit' then r.days_hit else round(r.amt / nullif(r.orders, 0)) end;
  end if;
  if p_metric in ('orders', 'sales', 'pct_target') then
    select sum(d.sales) s, sum(d.orders) o, sum(t.target) filter (where d.sales is not null) tg into r
    from public.tls_daily d left join public.daily_targets t on t.employee_id = d.employee_id and t.work_date = d.work_date and t.target > 0
    where d.employee_id = any(p_emps) and d.work_date between p_from and least(p_to, public._bkk_today());
    return case p_metric when 'orders' then coalesce(r.o, 0) when 'sales' then coalesce(r.s, 0) else round(r.s / nullif(r.tg, 0) * 100, 1) end;
  end if;
  return public._mission_value(p_emps, p_metric, p_from, p_to);
end; $$;

create or replace function public._duel_avg(p_emps uuid[], p_metric text, p_from date, p_to date, p_source text default 'lead')
returns numeric language sql stable security definer set search_path = public as $$
  select round(avg(v), 2) from (select public._duel_value(array[x], p_metric, p_from, p_to, p_source) v from unnest(p_emps) x) q where v is not null
$$;

-- ตัดสินได้เมื่อข้อมูลครบ: ลีด = หลังจบวันสุดท้าย · BC = เมื่อนำเข้าข้อมูลถึงวันสุดท้ายแล้ว หรือเลยมา 2 วัน (กันค้างถ้าไม่มีการนำเข้า)
create or replace function public._duel_ready(d public.duels) returns boolean language sql stable security definer set search_path = public as $$
  select d.d_to < public._bkk_today() and (public._duel_src(d.metric, d.source) = 'lead'
    or exists (select 1 from public.tls_daily x where x.work_date >= d.d_to) or public._bkk_today() - d.d_to > 2)
$$;

create or replace function public._duel_eval(d public.duels)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if d.kind = 'group' then
    return jsonb_build_object('results', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.nickname, 'team', e.team,
        'value', public._duel_value(array[e.id], d.metric, d.d_from, d.d_to, d.source)) order by e.nickname)
      from public.employees e where e.id = any(d.members)), '[]'::jsonb));
  end if;
  return jsonb_build_object(
    'a', case d.kind when 'person' then public._duel_value(array[d.a_emp], d.metric, d.d_from, d.d_to, d.source)
                     when 'p_team' then public._duel_value(array[d.a_emp], d.metric, d.d_from, d.d_to, d.source)
                     when 'team' then public._duel_value(public._duel_side(d, 'a'), d.metric, d.d_from, d.d_to, d.source)
                     when 'team_co' then public._duel_avg(public._duel_team(d.a_team), d.metric, d.d_from, d.d_to, d.source) end,
    'b', case d.kind when 'person' then public._duel_value(array[d.b_emp], d.metric, d.d_from, d.d_to, d.source)
                     when 'p_team' then public._duel_avg(array_remove(public._duel_team(d.b_team), d.a_emp), d.metric, d.d_from, d.d_to, d.source)
                     when 'team' then public._duel_value(public._duel_side(d, 'b'), d.metric, d.d_from, d.d_to, d.source)
                     when 'team_co' then public._duel_avg(public._duel_team('*'), d.metric, d.d_from, d.d_to, d.source) end);
end; $$;

create or replace function public.duel_settle()
returns int language plpgsql security definer set search_path = public as $$
declare d public.duels; ev jsonb; a numeric; b numeric; w text; n int := 0; t date := public._bkk_today(); win uuid[]; top numeric; wname text;
begin
  perform public._game_guard();
  update public.duels set status = 'cancelled' where status in ('pending', 'review') and d_to < t;
  for d in select * from public.duels where status = 'active' and d_to < t and public._duel_ready(duels.*) loop
    ev := public._duel_eval(d); win := '{}'; a := null; b := null; wname := null;
    if d.kind = 'group' then
      select max((r ->> 'value')::numeric) into top from jsonb_array_elements(ev -> 'results') r;
      win := array(select (r ->> 'id')::uuid from jsonb_array_elements(ev -> 'results') r where top is not null and (r ->> 'value')::numeric = top);
      if cardinality(win) = 1 then w := win[1]::text; wname := (select nickname from public.employees where id = win[1]); else w := 'tie'; win := '{}'; end if;
      update public.duels set results = (select jsonb_agg(r order by (r ->> 'value')::numeric desc nulls last) from jsonb_array_elements(ev -> 'results') r),
        winner = w, status = 'done', settled_at = now() where id = d.id;
    else
      a := (ev ->> 'a')::numeric; b := (ev ->> 'b')::numeric;
      w := case when coalesce(a, 0) = coalesce(b, 0) then 'tie' when coalesce(a, 0) > coalesce(b, 0) then 'a' else 'b' end;
      update public.duels set a_value = a, b_value = b, winner = w, status = 'done', settled_at = now() where id = d.id;
      win := case when w = 'a' and d.kind in ('person', 'p_team') then array[d.a_emp] when w = 'b' and d.kind = 'person' then array[d.b_emp]
                  when w in ('a', 'b') and d.kind = 'team' then public._duel_side(d, w) when w = 'a' and d.kind = 'team_co' then public._duel_team(d.a_team) else '{}' end;
      wname := case w when 'a' then coalesce((select nickname from public.employees where id = d.a_emp), 'ทีม ' || d.a_team)
                      when 'b' then case d.kind when 'p_team' then 'ค่าเฉลี่ยทีม ' || d.b_team when 'team_co' then 'ค่าเฉลี่ยบริษัท' else coalesce((select nickname from public.employees where id = d.b_emp), 'ทีม ' || d.b_team) end end;
    end if;
    if cardinality(win) > 0 and d.exp > 0 then
      insert into public.exp_ledger (employee_id, day, kind, ref, points, note)
      select x, d.d_to, 'duel', d.id::text, d.exp, 'ชนะดวล' from unnest(win) x
      on conflict (employee_id, kind, day, ref) do nothing;
    end if;
    insert into public.team_feed (team, employee_id, kind, body)
    values ('*', case when cardinality(win) = 1 then win[1] end, 'duel_won',
            jsonb_build_object('duel', d.id, 'winner', case when d.kind = 'group' and w <> 'tie' then 'g' else w end, 'metric', d.metric, 'a_value', a, 'b_value', b,
              'title', public._duel_title(d), 'wname', wname,
              'a', coalesce((select nickname from public.employees where id = d.a_emp), 'ทีม ' || d.a_team), 'b', coalesce((select nickname from public.employees where id = d.b_emp), 'ทีม ' || d.b_team)));
    n := n + 1;
  end loop;
  return n;
end; $$;

create or replace function public.arena_duels()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); my_team text := (select team from public.employees where id = public.my_employee());
  mgr boolean := public.has_perm('manageUsers') or public.has_perm('assignMissions');
begin
  if not public._arena_viewer() then raise exception 'ไม่มีสิทธิ์'; end if;
  return coalesce((select jsonb_agg(x.j order by (x.status in ('review', 'pending', 'active')) desc, x.created_at desc) from (
    select d.status, d.created_at, jsonb_build_object('id', d.id, 'kind', d.kind, 'mode', d.mode, 'proposed', d.proposed, 'metric', d.metric, 'd_from', d.d_from, 'd_to', d.d_to,
      'note', d.note, 'status', d.status, 'source', d.source, 'judging', d.status = 'active' and d.d_to < public._bkk_today(),
      'bc_last', case when d.source = 'bc' then (select max(x.work_date) from public.tls_daily x) end, 'exp', d.exp, 'title', public._duel_title(d),
      'a_name', case d.kind when 'team' then 'ทีม ' || d.a_team when 'team_co' then 'ทีม ' || d.a_team || ' (เฉลี่ย)' else ea.nickname end,
      'a_team', coalesce(ea.team, d.a_team),
      'b_name', case d.kind when 'team' then 'ทีม ' || d.b_team when 'team_co' then 'ค่าเฉลี่ยบริษัท' when 'p_team' then 'ค่าเฉลี่ยทีม ' || d.b_team else eb.nickname end,
      'b_team', case when d.kind = 'team_co' then null else coalesce(eb.team, d.b_team) end,
      'a_value', case when d.status = 'done' then d.a_value when d.status = 'active' and d.d_from <= public._bkk_today() and d.kind <> 'group' then (ev ->> 'a')::numeric end,
      'b_value', case when d.status = 'done' then d.b_value when d.status = 'active' and d.d_from <= public._bkk_today() and d.kind <> 'group' then (ev ->> 'b')::numeric end,
      'results', case when d.kind <> 'group' then null when d.status = 'done' then d.results
        else (select jsonb_agg(r || jsonb_build_object('value', case when d.status = 'active' and d.d_from <= public._bkk_today() then r -> 'value' end,
                     'answer', d.accepts -> (r ->> 'id'))) from jsonb_array_elements(ev -> 'results') r) end,
      'invited', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'name', e.nickname, 'answer', d.accepts -> e.id::text)), '[]'::jsonb)
                  from public.employees e where e.id = any(public._duel_invitees(d))),
      'need_reply', d.status = 'pending' and me is not null and me = any(public._duel_invitees(d)) and not d.accepts ? me::text,
      'can_manage', mgr,
      'winner', d.winner,
      'me', case when d.a_emp = me then 'a' when d.b_emp = me then 'b' when me = any(d.members) then 'g'
        when d.kind in ('team', 'team_co') and my_team = d.a_team then 'a'
        when d.kind in ('team', 'p_team') and my_team = d.b_team then 'b' end,
      'created_at', d.created_at) j
    from public.duels d left join public.employees ea on ea.id = d.a_emp left join public.employees eb on eb.id = d.b_emp
      cross join lateral (select case when d.status = 'active' and d.d_from <= public._bkk_today() or (d.kind = 'group' and d.status <> 'done') then public._duel_eval(d) end ev) e2
    where (d.status in ('pending', 'active') or (d.status = 'done' and d.settled_at > now() - interval '14 days')
           or (d.status = 'review' and (mgr or d.a_emp = me)))) x), '[]'::jsonb);
end; $$;

create or replace function public.duel_create(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); cfg jsonb := public._setting('arena') -> 'duels'; v_id uuid; k text := coalesce(p ->> 'kind', 'person');
  f date := coalesce(nullif(p ->> 'd_from', '')::date, public._bkk_today()); t date := coalesce(nullif(p ->> 'd_to', '')::date, public._bkk_today()); m text := p ->> 'metric';
begin
  if not public._arena_viewer() or not coalesce((cfg ->> 'enabled')::boolean, true) then raise exception 'ปิดการท้าดวลอยู่'; end if;
  if k <> 'person' then return public.duel_propose(p || jsonb_build_object('mode', 'mandatory')); end if;
  if not (cfg -> 'metrics') ? m then raise exception 'ตัววัดนี้ใช้ท้าดวลไม่ได้'; end if;
  if f < public._bkk_today() or t < f or t - f + 1 > coalesce((cfg ->> 'max_days')::int, 7) then raise exception 'ช่วงวันไม่ถูกต้อง (ไม่เกิน % วัน เริ่มวันนี้หรือหลังจากนี้)', coalesce((cfg ->> 'max_days')::int, 7); end if;
  if public.has_perm('manageUsers') or public.has_perm('assignMissions') then raise exception 'ผู้ดูแลและหัวหน้าใช้ "เสนอท้าดวล" เพื่อจัดคู่ให้พนักงานแทน'; end if;
  if me is null then raise exception 'ท้าดวลรายคนได้เฉพาะบัญชีพนักงาน'; end if;
  if public._view_as_target() is not null then raise exception 'โหมดดูอย่างเดียว'; end if;
  if (p ->> 'b_emp')::uuid = me or not exists (select 1 from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active where e.id = (p ->> 'b_emp')::uuid and e.team is not null) then raise exception 'เลือกคู่ดวล'; end if;
  if (select count(*) from public.duels where status in ('review', 'pending', 'active') and kind = 'person' and not proposed and (a_emp = me or b_emp = me)) >= coalesce((cfg ->> 'max_open')::int, 3) then
    raise exception 'มีดวลที่ยังไม่จบครบ % รายการแล้ว', coalesce((cfg ->> 'max_open')::int, 3); end if;
  insert into public.duels (kind, a_emp, b_emp, metric, d_from, d_to, note, exp, status, source)
  values ('person', me, (p ->> 'b_emp')::uuid, m, f, t, left(nullif(trim(coalesce(p ->> 'note', '')), ''), 120), coalesce((cfg ->> 'exp')::int, 30),
          case when coalesce((cfg ->> 'approve_staff')::boolean, false) then 'review' else 'pending' end, public._duel_src(m, p ->> 'source')) returning id into v_id;
  if not coalesce((cfg ->> 'approve_staff')::boolean, false) then
    insert into public.team_feed (team, employee_id, kind, body) select e.team, me, 'duel_new', jsonb_build_object('duel', v_id, 'to', p ->> 'b_emp', 'metric', m) from public.employees e where e.id = me;
  end if;
  return v_id;
end; $$;

create or replace function public.duel_propose(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare cfg jsonb := public._setting('arena') -> 'duels'; k text := coalesce(p ->> 'kind', 'person'); m text := p ->> 'metric';
  md text := coalesce(nullif(p ->> 'mode', ''), 'optional');
  f date := coalesce(nullif(p ->> 'd_from', '')::date, public._bkk_today()); t date := coalesce(nullif(p ->> 'd_to', '')::date, public._bkk_today());
  ae uuid := nullif(p ->> 'a_emp', '')::uuid; be uuid := nullif(p ->> 'b_emp', '')::uuid; at text := nullif(p ->> 'a_team', ''); bt text := nullif(p ->> 'b_team', '');
  mem uuid[] := coalesce((select array_agg(distinct x::uuid) from jsonb_array_elements_text(coalesce(p -> 'members', '[]'::jsonb)) x), '{}');
  ok_emp uuid[] := public._duel_team('*'); v_id uuid; d public.duels; st text;
begin
  if not (public.has_perm('manageUsers') or public.has_perm('assignMissions')) then raise exception 'เสนอท้าดวลได้เฉพาะผู้ดูแลและหัวหน้า'; end if;
  if not coalesce((cfg ->> 'enabled')::boolean, true) then raise exception 'ปิดการท้าดวลอยู่'; end if;
  if m is null or m not in ('orders', 'pct_target', 'conversion', 'answered', 'called', 'lead_calls', 'lead_called', 'lead_sold', 'lead_close', 'promo_orders', 'days_hit', 'callbacks') then
    raise exception 'ตัววัดนี้ใช้ท้าดวลไม่ได้'; end if;
  if md not in ('optional', 'mandatory') then raise exception 'เลือกว่าให้รับ/ปฏิเสธได้ หรือเป็นดวลบังคับ'; end if;
  if t < f or f < public._bkk_today() - 31 or t - f + 1 > 62 then raise exception 'ช่วงวันไม่ถูกต้อง (ไม่เกิน 62 วัน)'; end if;
  if k = 'person' then
    if ae is null or be is null or ae = be or not (ae = any(ok_emp) and be = any(ok_emp)) then raise exception 'เลือกพนักงาน 2 คนที่ต่างกัน'; end if;
  elsif k = 'team' then
    if at is null or bt is null or at = bt or cardinality(public._duel_team(at)) = 0 or cardinality(public._duel_team(bt)) = 0 then raise exception 'เลือก 2 ทีมที่ต่างกัน'; end if;
  elsif k = 'p_team' then
    if ae is null or not ae = any(ok_emp) then raise exception 'เลือกพนักงาน'; end if;
    bt := coalesce(bt, (select team from public.employees where id = ae));
    if cardinality(array_remove(public._duel_team(bt), ae)) = 0 then raise exception 'ทีมที่เทียบต้องมีคนอื่นอย่างน้อย 1 คน'; end if;
  elsif k = 'team_co' then
    if at is null or cardinality(public._duel_team(at)) = 0 then raise exception 'เลือกทีม'; end if;
    bt := '*';
  elsif k = 'group' then
    if cardinality(mem) < 3 or exists (select 1 from unnest(mem) x where not x = any(ok_emp)) then raise exception 'ดวลกลุ่มต้องเลือกพนักงานอย่างน้อย 3 คน'; end if;
  else raise exception 'รูปแบบคู่ดวลไม่ถูกต้อง'; end if;
  st := case when md = 'mandatory' or k in ('team', 'team_co') then 'active' else 'pending' end;
  insert into public.duels (kind, a_emp, b_emp, a_team, b_team, members, metric, d_from, d_to, note, status, exp, mode, proposed, source)
  values (k, case when k in ('person', 'p_team') then ae end, case when k = 'person' then be end,
          case when k in ('team', 'team_co') then at end, case when k in ('team', 'p_team', 'team_co') then bt end,
          case when k = 'group' then mem else '{}' end, m, f, t, left(nullif(trim(coalesce(p ->> 'note', '')), ''), 160), st,
          greatest(0, least(1000, coalesce(nullif(p ->> 'exp', '')::int, (cfg ->> 'exp')::int, 30))),
          case when k in ('team', 'team_co') then 'mandatory' else md end, true, public._duel_src(m, p ->> 'source'))
  returning * into d;
  insert into public.team_feed (team, kind, body)
  values ('*', 'duel_new', jsonb_build_object('duel', d.id, 'proposed', true, 'kind', k, 'metric', m, 'title', public._duel_title(d), 'mode', d.mode));
  return d.id;
end; $$;

revoke all on function public._duel_value(uuid[], text, date, date, text), public._duel_avg(uuid[], text, date, date, text), public._duel_ready(public.duels),
  public._lead_range_values(uuid[], date, date) from public, anon, authenticated;
notify pgrst, 'reload schema';
