-- ===== v1.31.2: เสนอท้าดวล (ผู้ดูแล/หัวหน้าเป็นผู้จัดคู่ ไม่ได้เป็นผู้เล่น) =====
-- คู่ดวล 5 แบบ: person คนกับคน · team ทีมกับทีม · p_team คนกับค่าเฉลี่ยทีม · team_co ทีม(เฉลี่ย)กับค่าเฉลี่ยบริษัท · group หลายคนแข่งกัน
-- โหมด: challenge = พนักงานท้ากันเอง (เดิม) · optional = ผู้ดูแลเสนอ ผู้ถูกเชิญกดรับ/ปฏิเสธได้ · mandatory = ผู้ดูแลตั้งเป็นดวลบังคับ เริ่มทันที
-- ตัววัดไม่มีหน่วยเงินบาท (พนักงานไม่เห็นยอดเงินของคนอื่น) · ตัววัดใหม่: lead_calls (จำนวนครั้งที่โทร), promo_orders (ออเดอร์ที่ใช้โปร)

alter table public.duels drop constraint if exists duels_kind_check;
alter table public.duels add constraint duels_kind_check check (kind in ('person', 'team', 'p_team', 'team_co', 'group'));
alter table public.duels drop constraint if exists duels_status_check;
alter table public.duels add constraint duels_status_check check (status in ('review', 'pending', 'active', 'declined', 'cancelled', 'done'));
alter table public.duels add column if not exists mode text not null default 'challenge';
alter table public.duels add column if not exists proposed boolean not null default false;
alter table public.duels add column if not exists members uuid[] not null default '{}';
alter table public.duels add column if not exists accepts jsonb not null default '{}'::jsonb;
alter table public.duels add column if not exists results jsonb;
alter table public.duels drop constraint if exists duels_mode_check;
alter table public.duels add constraint duels_mode_check check (mode in ('challenge', 'optional', 'mandatory'));

-- พนักงานที่ทำงานอยู่ของทีม ('*' = ทุกทีม)
create or replace function public._duel_team(p_team text) returns uuid[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(e.id), '{}') from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active
  where e.team is not null and (p_team = '*' or e.team = p_team)
$$;

-- ค่าของกลุ่มคน (รวมกัน) ตามตัววัด
drop function if exists public._duel_avg(uuid[], text, date, date, text);  -- รุ่น 5 ตัว (20270127) ทำให้เรียกแบบ 4 ตัวกำกวมตอนรันซ้ำ
drop function if exists public._duel_value(uuid[], text, date, date, text);
create or replace function public._duel_value(p_emps uuid[], p_metric text, p_from date, p_to date)
returns numeric language plpgsql stable security definer set search_path = public as $$
declare t0 timestamptz := (p_from::timestamp at time zone 'Asia/Bangkok'); t1 timestamptz := ((least(p_to, public._bkk_today()) + 1)::timestamp at time zone 'Asia/Bangkok');
begin
  if p_metric = 'lead_calls' then return (select count(*) from public._lead_calls(p_emps, t0, t1)); end if;
  if p_metric = 'promo_orders' then
    return (select count(*) from public.lead_sales s where s.deleted_at is null and s.employee_id = any(p_emps)
              and cardinality(s.promo_ids) > 0 and s.created_at >= t0 and s.created_at < t1);
  end if;
  return public._mission_value(p_emps, p_metric, p_from, p_to);
end; $$;

-- ค่าเฉลี่ยต่อคน (นับเฉพาะคนที่มีค่า)
create or replace function public._duel_avg(p_emps uuid[], p_metric text, p_from date, p_to date)
returns numeric language sql stable security definer set search_path = public as $$
  select round(avg(v), 2) from (select public._duel_value(array[x], p_metric, p_from, p_to) v from unnest(p_emps) x) q where v is not null
$$;

-- คำนวณผลดวล: {a, b} หรือ {results: [{id, name, team, value}]} สำหรับแบบกลุ่ม
create or replace function public._duel_eval(d public.duels)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if d.kind = 'group' then
    return jsonb_build_object('results', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.nickname, 'team', e.team,
        'value', public._duel_value(array[e.id], d.metric, d.d_from, d.d_to)) order by e.nickname)
      from public.employees e where e.id = any(d.members)), '[]'::jsonb));
  end if;
  return jsonb_build_object(
    'a', case d.kind when 'person' then public._duel_value(array[d.a_emp], d.metric, d.d_from, d.d_to)
                     when 'p_team' then public._duel_value(array[d.a_emp], d.metric, d.d_from, d.d_to)
                     when 'team' then public._duel_value(public._duel_side(d, 'a'), d.metric, d.d_from, d.d_to)
                     when 'team_co' then public._duel_avg(public._duel_team(d.a_team), d.metric, d.d_from, d.d_to) end,
    'b', case d.kind when 'person' then public._duel_value(array[d.b_emp], d.metric, d.d_from, d.d_to)
                     when 'p_team' then public._duel_avg(array_remove(public._duel_team(d.b_team), d.a_emp), d.metric, d.d_from, d.d_to)
                     when 'team' then public._duel_value(public._duel_side(d, 'b'), d.metric, d.d_from, d.d_to)
                     when 'team_co' then public._duel_avg(public._duel_team('*'), d.metric, d.d_from, d.d_to) end);
end; $$;

-- ชื่อคู่ดวลสำหรับแสดง
create or replace function public._duel_title(d public.duels) returns text language sql stable security definer set search_path = public as $$
  select case d.kind
    when 'person' then (select nickname from public.employees where id = d.a_emp) || ' ปะทะ ' || (select nickname from public.employees where id = d.b_emp)
    when 'team' then 'ทีม ' || d.a_team || ' ปะทะ ทีม ' || d.b_team
    when 'p_team' then (select nickname from public.employees where id = d.a_emp) || ' ปะทะ ค่าเฉลี่ยทีม ' || d.b_team
    when 'team_co' then 'ทีม ' || d.a_team || ' (เฉลี่ยต่อคน) ปะทะ ค่าเฉลี่ยทั้งบริษัท'
    else 'ดวลกลุ่ม ' || cardinality(d.members) || ' คน' end
$$;

-- ผู้ที่ต้องกดรับ (เฉพาะดวลที่ผู้ดูแลเสนอแบบรับ/ปฏิเสธได้)
create or replace function public._duel_invitees(d public.duels) returns uuid[] language sql stable as $$
  select case when not d.proposed or d.mode <> 'optional' then '{}'::uuid[]
    when d.kind = 'person' then array[d.a_emp, d.b_emp] when d.kind = 'p_team' then array[d.a_emp]
    when d.kind = 'group' then d.members else '{}'::uuid[] end
$$;

-- ผู้ดูแล/หัวหน้าเสนอท้าดวล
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
  insert into public.duels (kind, a_emp, b_emp, a_team, b_team, members, metric, d_from, d_to, note, status, exp, mode, proposed)
  values (k, case when k in ('person', 'p_team') then ae end, case when k = 'person' then be end,
          case when k in ('team', 'team_co') then at end, case when k in ('team', 'p_team', 'team_co') then bt end,
          case when k = 'group' then mem else '{}' end, m, f, t, left(nullif(trim(coalesce(p ->> 'note', '')), ''), 160), st,
          greatest(0, least(1000, coalesce(nullif(p ->> 'exp', '')::int, (cfg ->> 'exp')::int, 30))),
          case when k in ('team', 'team_co') then 'mandatory' else md end, true)
  returning * into d;
  insert into public.team_feed (team, kind, body)
  values ('*', 'duel_new', jsonb_build_object('duel', d.id, 'proposed', true, 'kind', k, 'metric', m, 'title', public._duel_title(d), 'mode', d.mode));
  return d.id;
end; $$;

-- พนักงานท้ากันเอง (เดิม) · ผู้ดูแล/หัวหน้าไม่เป็นผู้เล่น · ถ้าเปิด "ดวลของพนักงานต้องอนุมัติ" จะรอผู้ดูแลอนุมัติก่อนส่งถึงคู่ดวล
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
  insert into public.duels (kind, a_emp, b_emp, metric, d_from, d_to, note, exp, status)
  values ('person', me, (p ->> 'b_emp')::uuid, m, f, t, left(nullif(trim(coalesce(p ->> 'note', '')), ''), 120), coalesce((cfg ->> 'exp')::int, 30),
          case when coalesce((cfg ->> 'approve_staff')::boolean, false) then 'review' else 'pending' end) returning id into v_id;
  if not coalesce((cfg ->> 'approve_staff')::boolean, false) then
    insert into public.team_feed (team, employee_id, kind, body) select e.team, me, 'duel_new', jsonb_build_object('duel', v_id, 'to', p ->> 'b_emp', 'metric', m) from public.employees e where e.id = me;
  end if;
  return v_id;
end; $$;

-- ผู้ดูแลอนุมัติ/ไม่อนุมัติดวลที่พนักงานท้ากัน
create or replace function public.duel_review(p_id uuid, p_ok boolean)
returns void language plpgsql security definer set search_path = public as $$
declare d public.duels;
begin
  if not (public.has_perm('manageUsers') or public.has_perm('assignMissions')) then raise exception 'ไม่มีสิทธิ์'; end if;
  update public.duels set status = case when p_ok then 'pending' else 'declined' end where id = p_id and status = 'review' returning * into d;
  if not found then raise exception 'ดวลนี้ไม่ได้รออนุมัติ'; end if;
  if p_ok then
    insert into public.team_feed (team, employee_id, kind, body) select e.team, d.a_emp, 'duel_new', jsonb_build_object('duel', d.id, 'to', d.b_emp, 'metric', d.metric) from public.employees e where e.id = d.a_emp;
  end if;
end; $$;

-- ผู้ดูแลยกเลิกดวลที่ยังไม่จบ
create or replace function public.duel_cancel(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (public.has_perm('manageUsers') or public.has_perm('assignMissions')) then raise exception 'ไม่มีสิทธิ์'; end if;
  update public.duels set status = 'cancelled' where id = p_id and status in ('review', 'pending', 'active');
  if not found then raise exception 'ยกเลิกดวลนี้ไม่ได้'; end if;
end; $$;

-- ตอบคำท้า: ดวลระหว่างพนักงาน (เดิม) และดวลที่ผู้ดูแลเสนอแบบรับ/ปฏิเสธได้
create or replace function public.duel_respond(p_id uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); d public.duels; inv uuid[]; yes uuid[];
begin
  if public._view_as_target() is not null then raise exception 'โหมดดูอย่างเดียว'; end if;
  select * into d from public.duels where id = p_id for update;
  if d.proposed then
    inv := public._duel_invitees(d);
    if d.status <> 'pending' or me is null or not me = any(inv) then raise exception 'ตอบคำท้านี้ไม่ได้'; end if;
    d.accepts := d.accepts || jsonb_build_object(me::text, p_accept);
    yes := array(select x from unnest(inv) x where (d.accepts ->> x::text)::boolean);
    if d.kind = 'group' then
      if not exists (select 1 from unnest(inv) x where not d.accepts ? x::text) then
        update public.duels set accepts = d.accepts, members = yes, status = case when cardinality(yes) >= 2 then 'active' else 'declined' end where id = p_id;
      else update public.duels set accepts = d.accepts where id = p_id; end if;
    elsif not p_accept then update public.duels set accepts = d.accepts, status = 'declined' where id = p_id;
    else update public.duels set accepts = d.accepts, status = case when cardinality(yes) = cardinality(inv) then 'active' else 'pending' end where id = p_id;
    end if;
    return;
  end if;
  update public.duels set status = case when p_accept then 'active' else 'declined' end where id = p_id and b_emp = me and status = 'pending';
  if not found then
    update public.duels set status = 'cancelled' where id = p_id and a_emp = me and status in ('pending', 'review') and not p_accept;
    if not found then raise exception 'ตอบคำท้านี้ไม่ได้'; end if;
  end if;
end; $$;

create or replace function public.arena_duels()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); my_team text := (select team from public.employees where id = public.my_employee());
  mgr boolean := public.has_perm('manageUsers') or public.has_perm('assignMissions');
begin
  if not public._arena_viewer() then raise exception 'ไม่มีสิทธิ์'; end if;
  return coalesce((select jsonb_agg(x.j order by (x.status in ('review', 'pending', 'active')) desc, x.created_at desc) from (
    select d.status, d.created_at, jsonb_build_object('id', d.id, 'kind', d.kind, 'mode', d.mode, 'proposed', d.proposed, 'metric', d.metric, 'd_from', d.d_from, 'd_to', d.d_to,
      'note', d.note, 'status', d.status, 'exp', d.exp, 'title', public._duel_title(d),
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

-- ตัดสินดวล · ผู้ชนะได้ EXP: คน = คนนั้น · ทีม/ทีมเทียบบริษัท = ทุกคนในทีม · ถ้าค่าเฉลี่ยเป็นฝ่ายชนะ ไม่มีใครได้ · กลุ่ม = คนที่ได้อันดับ 1 คนเดียว
create or replace function public.duel_settle()
returns int language plpgsql security definer set search_path = public as $$
declare d public.duels; ev jsonb; a numeric; b numeric; w text; n int := 0; t date := public._bkk_today(); win uuid[]; top numeric; wname text;
begin
  perform public._game_guard();
  update public.duels set status = 'cancelled' where status in ('pending', 'review') and d_to < t;
  for d in select * from public.duels where status = 'active' and d_to < t loop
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

revoke all on function public._duel_team(text), public._duel_value(uuid[], text, date, date), public._duel_avg(uuid[], text, date, date),
  public._duel_eval(public.duels), public._duel_title(public.duels), public._duel_invitees(public.duels) from public, anon, authenticated;
grant execute on function public.duel_propose(jsonb), public.duel_review(uuid, boolean), public.duel_cancel(uuid), public.duel_create(jsonb),
  public.duel_respond(uuid, boolean), public.arena_duels() to authenticated;
