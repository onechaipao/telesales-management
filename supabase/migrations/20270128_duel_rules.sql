-- v1.33.38 กติกาท้าดวลที่ทบทวนแล้ว
-- 1) ทีมกับทีม เทียบ "ค่าเฉลี่ยต่อคนที่ทำงาน" (เดิมรวมยอด ทีมคนมากได้เปรียบ)
-- 2) สมาชิกทีมล็อกตอนดวลเริ่ม (ย้ายทีม / เข้าใหม่ / ลาออกกลางดวล ไม่ทำให้ผลเปลี่ยน)
-- 3) ค่าเฉลี่ยนับเฉพาะคนที่มีข้อมูลการทำงานในช่วงดวล (คนลาทั้งช่วงไม่ดึงค่าเฉลี่ยลง)
-- 4) รับคำท้าได้ถึงวันเริ่มดวลเท่านั้น (กันการรอดูคะแนนก่อนแล้วค่อยรับ) · เลยวันเริ่มแล้วยกเลิกอัตโนมัติ
-- 5) ตรวจก่อนส่ง: ใครไม่ได้ทำงาน (หยุด / ลา) วันไหนในช่วงดวล และใครไม่มีเป้า (ตัววัด % เป้า / วันที่ถึงเป้า)
-- 6) Conversion / รับสาย / โทรออก / วันถึงเป้า วัดจากลีดได้ (ใน 20270127)
alter table public.duels add column if not exists a_members uuid[] not null default '{}';
alter table public.duels add column if not exists b_members uuid[] not null default '{}';

-- ล็อกสมาชิกทีมตอนดวลเริ่ม (ดวลระดับทีมเริ่มทันทีตอนสร้าง · คนกับค่าเฉลี่ยทีมล็อกตอนกลายเป็น active)
create or replace function public._duel_snapshot() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'active' and new.kind in ('team', 'team_co', 'p_team') then
    if cardinality(new.a_members) = 0 and new.kind in ('team', 'team_co') then new.a_members := public._duel_team(new.a_team); end if;
    if cardinality(new.b_members) = 0 then
      new.b_members := case new.kind when 'team_co' then public._duel_team('*') else public._duel_team(new.b_team) end;
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists duels_snapshot on public.duels;
create trigger duels_snapshot before insert or update of status on public.duels for each row execute function public._duel_snapshot();
-- ดวลระดับทีมที่กำลังแข่งอยู่: ล็อกสมาชิกตามทีมปัจจุบัน
update public.duels set status = status where status = 'active' and kind in ('team', 'team_co', 'p_team') and cardinality(b_members) = 0;

create or replace function public._duel_side(d public.duels, side text) returns uuid[] language sql stable security definer set search_path = public as $$
  select case when d.kind = 'person' then array[case side when 'a' then d.a_emp else d.b_emp end]
    when side = 'a' and cardinality(d.a_members) > 0 then d.a_members
    when side = 'b' and cardinality(d.b_members) > 0 then d.b_members
    when d.kind = 'team_co' and side = 'b' then public._duel_team('*')
    when side = 'a' and d.kind in ('team', 'team_co') then public._duel_team(d.a_team)
    else public._duel_team(d.b_team) end
$$;

-- มีข้อมูลการทำงานในช่วงนี้ไหม (ลีด: บันทึกผลโทรหรือขาย · BC: มีแถวยอดรายวัน)
create or replace function public._duel_worked(p_emp uuid, p_from date, p_to date, p_src text) returns boolean
language sql stable security definer set search_path = public as $$
  select case when p_src = 'bc' then exists (select 1 from public.tls_daily x where x.employee_id = p_emp and x.work_date between p_from and least(p_to, public._bkk_today()))
    else exists (select 1 from public.lead_events ev join public.lead_rounds rr on rr.id = ev.round_id where rr.employee_id = p_emp and ev.kind = 'update'
                   and ev.at >= (p_from::timestamp at time zone 'Asia/Bangkok') and ev.at < ((least(p_to, public._bkk_today()) + 1)::timestamp at time zone 'Asia/Bangkok'))
      or exists (select 1 from public.lead_sales s where s.employee_id = p_emp and s.deleted_at is null
                   and s.created_at >= (p_from::timestamp at time zone 'Asia/Bangkok') and s.created_at < ((least(p_to, public._bkk_today()) + 1)::timestamp at time zone 'Asia/Bangkok')) end
$$;

create or replace function public._duel_avg(p_emps uuid[], p_metric text, p_from date, p_to date, p_source text default 'lead')
returns numeric language sql stable security definer set search_path = public as $$
  select round(avg(v), 2) from (select public._duel_value(array[x], p_metric, p_from, p_to, p_source) v from unnest(p_emps) x
    where public._duel_worked(x, p_from, p_to, public._duel_src(p_metric, p_source))) q where v is not null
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
                     when 'team' then public._duel_avg(public._duel_side(d, 'a'), d.metric, d.d_from, d.d_to, d.source)
                     when 'team_co' then public._duel_avg(public._duel_side(d, 'a'), d.metric, d.d_from, d.d_to, d.source) end,
    'b', case d.kind when 'person' then public._duel_value(array[d.b_emp], d.metric, d.d_from, d.d_to, d.source)
                     when 'p_team' then public._duel_avg(array_remove(public._duel_side(d, 'b'), d.a_emp), d.metric, d.d_from, d.d_to, d.source)
                     when 'team' then public._duel_avg(public._duel_side(d, 'b'), d.metric, d.d_from, d.d_to, d.source)
                     when 'team_co' then public._duel_avg(public._duel_side(d, 'b'), d.metric, d.d_from, d.d_to, d.source) end);
end; $$;

create or replace function public.duel_settle()
returns int language plpgsql security definer set search_path = public as $$
declare d public.duels; ev jsonb; a numeric; b numeric; w text; n int := 0; t date := public._bkk_today(); win uuid[]; top numeric; wname text;
begin
  perform public._game_guard();
  -- ดวลกลุ่มที่ตอบไม่ครบเมื่อพ้นวันเริ่ม: เริ่มกับคนที่รับแล้ว (อย่างน้อย 2 คน)
  update public.duels x set members = q.yes, status = 'active'
    from (select g.id, array(select k::uuid from jsonb_each_text(g.accepts) j(k, v) where v::boolean) yes from public.duels g
          where g.kind = 'group' and g.status = 'pending' and g.d_from < t) q
    where x.id = q.id and cardinality(q.yes) >= 2;
  -- ยังไม่มีใครตอบ/ยังไม่อนุมัติเมื่อพ้นวันเริ่ม = ยกเลิก (รับคำท้าได้ถึงสิ้นวันเริ่มดวลเท่านั้น)
  update public.duels set status = 'cancelled' where status in ('pending', 'review') and d_from < t;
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
                  when w in ('a', 'b') and d.kind = 'team' then public._duel_side(d, w) when w = 'a' and d.kind = 'team_co' then public._duel_side(d, 'a') else '{}' end;
      wname := case w when 'a' then coalesce((select nickname from public.employees where id = d.a_emp), 'ทีม ' || d.a_team)
                      when 'b' then case d.kind when 'p_team' then 'ค่าเฉลี่ยทีม ' || d.b_team when 'team_co' then 'ค่าเฉลี่ยบริษัท' else coalesce((select nickname from public.employees where id = d.b_emp), 'ทีม ' || d.b_team) end end;
    end if;
    if cardinality(win) > 0 and d.exp > 0 then
      insert into public.exp_ledger (employee_id, day, kind, ref, points, note)
      select x, d.d_to, 'duel', d.id::text, d.exp, 'ชนะดวล' from unnest(win) x
      where d.kind not in ('team', 'team_co') or public._duel_worked(x, d.d_from, d.d_to, d.source)  -- EXP ทีมให้เฉพาะคนที่ได้ทำงานในช่วงดวล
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
  mgr boolean := public.has_perm('manageDuels');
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
      'need_reply', d.status = 'pending' and d.d_from >= public._bkk_today() and me is not null and me = any(public._duel_invitees(d)) and not d.accepts ? me::text,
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

create or replace function public.duel_respond(p_id uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); d public.duels; inv uuid[]; yes uuid[];
begin
  if public._view_as_target() is not null then raise exception 'โหมดดูอย่างเดียว'; end if;
  select * into d from public.duels where id = p_id for update;
  if p_accept and d.status = 'pending' and d.d_from < public._bkk_today() then raise exception 'หมดเวลารับคำท้านี้แล้ว (ดวลเริ่มตั้งแต่ %)', to_char(d.d_from, 'DD/MM'); end if;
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


-- ===== สิทธิ์ตั้งได้ตามบทบาท =====
-- manageDuels (บทบาทฝั่งหัวหน้า) เสนอ / อนุมัติ / ยกเลิกดวล · ค่าเริ่มต้น = บทบาทที่มอบหมายภารกิจหรือจัดการผู้ใช้ได้ (เหมือนเดิม)
-- duelCreate (บทบาทพนักงาน) ท้าดวลเพื่อนเอง · ค่าเริ่มต้น = เปิด
update public.roles set permissions = permissions || jsonb_build_object('manageDuels',
    coalesce((permissions ->> 'assignMissions')::boolean, false) or coalesce((permissions ->> 'manageUsers')::boolean, false))
  where code <> 'STAFF' and not permissions ? 'manageDuels';
update public.roles set permissions = permissions || '{"duelCreate": true}'::jsonb where code = 'STAFF' and not permissions ? 'duelCreate';

-- ตัววัดที่ใช้ดวลได้ (ไม่มีตัววัดที่เป็นเงินบาท เพราะพนักงานห้ามเห็นยอดเงินของคนอื่น)
create or replace function public._duel_metric_ok(p_metric text, p_staff boolean) returns boolean language sql stable security definer set search_path = public as $$
  select p_metric in ('orders', 'pct_target', 'conversion', 'answered', 'called', 'talk_hours', 'days_hit', 'callbacks',
                      'lead_called', 'lead_sold', 'lead_close', 'lead_calls', 'promo_orders')
     and coalesce(public._setting('arena') -> 'duels' -> case when p_staff then 'metrics' else 'propose_metrics' end,
                  case when p_staff then '["orders","pct_target","conversion","answered","called","lead_sold","days_hit"]'::jsonb
                       else '["orders","pct_target","conversion","answered","called","lead_calls","lead_called","lead_sold","lead_close","promo_orders","days_hit","callbacks"]'::jsonb end) ? p_metric
$$;

create or replace function public.duel_create(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); cfg jsonb := public._setting('arena') -> 'duels'; v_id uuid; k text := coalesce(p ->> 'kind', 'person');
  f date := coalesce(nullif(p ->> 'd_from', '')::date, public._bkk_today()); t date := coalesce(nullif(p ->> 'd_to', '')::date, public._bkk_today()); m text := p ->> 'metric';
begin
  if not public._arena_viewer() or not coalesce((cfg ->> 'enabled')::boolean, true) then raise exception 'ปิดการท้าดวลอยู่'; end if;
  if k <> 'person' then return public.duel_propose(p || jsonb_build_object('mode', 'mandatory')); end if;
  if public.has_perm('manageDuels') then raise exception 'ผู้ดูแลและหัวหน้าใช้ "เสนอท้าดวล" เพื่อจัดคู่ให้พนักงานแทน'; end if;
  if me is null then raise exception 'ท้าดวลรายคนได้เฉพาะบัญชีพนักงาน'; end if;
  if public._view_as_target() is not null then raise exception 'โหมดดูอย่างเดียว'; end if;
  if not coalesce((public.my_staff_perms() ->> 'duelCreate')::boolean, true) then raise exception 'บทบาทของคุณยังไม่ได้เปิดสิทธิ์ท้าดวล'; end if;
  if not public._duel_metric_ok(m, true) then raise exception 'ตัววัดนี้ใช้ท้าดวลไม่ได้'; end if;
  if f < public._bkk_today() or t < f or t - f + 1 > coalesce((cfg ->> 'max_days')::int, 7) then raise exception 'ช่วงวันไม่ถูกต้อง (ไม่เกิน % วัน เริ่มวันนี้หรือหลังจากนี้)', coalesce((cfg ->> 'max_days')::int, 7); end if;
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
  ok_emp uuid[] := public._duel_team('*'); d public.duels; st text; mx int := coalesce((cfg ->> 'propose_max_days')::int, 62);
begin
  if not public.has_perm('manageDuels') then raise exception 'บทบาทของคุณยังไม่ได้เปิดสิทธิ์เสนอท้าดวล'; end if;
  if not coalesce((cfg ->> 'enabled')::boolean, true) then raise exception 'ปิดการท้าดวลอยู่'; end if;
  if m is null or not public._duel_metric_ok(m, false) then raise exception 'ตัววัดนี้ใช้เสนอท้าดวลไม่ได้ (ตั้งได้ที่ตั้งค่า Arena)'; end if;
  if md not in ('optional', 'mandatory') then raise exception 'เลือกว่าให้รับ/ปฏิเสธได้ หรือเป็นดวลบังคับ'; end if;
  if k in ('team', 'team_co') then md := 'mandatory'; end if;
  if t < f or t - f + 1 > mx then raise exception 'ช่วงวันไม่ถูกต้อง (ไม่เกิน % วัน)', mx; end if;
  -- ดวลที่ต้องรอตอบรับ ต้องเริ่มวันนี้หรือหลังจากนี้ (รับได้ถึงสิ้นวันเริ่ม) · ดวลบังคับย้อนหลังได้ไม่เกิน 31 วัน
  if md = 'optional' and f < public._bkk_today() then raise exception 'ดวลที่ให้รับ/ปฏิเสธได้ ต้องเริ่มวันนี้หรือหลังจากนี้'; end if;
  if f < public._bkk_today() - 31 then raise exception 'เริ่มย้อนหลังได้ไม่เกิน 31 วัน'; end if;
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
  st := case when md = 'mandatory' then 'active' else 'pending' end;
  insert into public.duels (kind, a_emp, b_emp, a_team, b_team, members, metric, d_from, d_to, note, status, exp, mode, proposed, source)
  values (k, case when k in ('person', 'p_team') then ae end, case when k = 'person' then be end,
          case when k in ('team', 'team_co') then at end, case when k in ('team', 'p_team', 'team_co') then bt end,
          case when k = 'group' then mem else '{}' end, m, f, t, left(nullif(trim(coalesce(p ->> 'note', '')), ''), 160), st,
          greatest(0, least(1000, coalesce(nullif(p ->> 'exp', '')::int, (cfg ->> 'exp')::int, 30))), md, true, public._duel_src(m, p ->> 'source'))
  returning * into d;
  insert into public.team_feed (team, kind, body)
  values ('*', 'duel_new', jsonb_build_object('duel', d.id, 'proposed', true, 'kind', k, 'metric', m, 'title', public._duel_title(d), 'mode', d.mode));
  return d.id;
end; $$;

create or replace function public.duel_review(p_id uuid, p_ok boolean)
returns void language plpgsql security definer set search_path = public as $$
declare d public.duels;
begin
  if not public.has_perm('manageDuels') then raise exception 'ไม่มีสิทธิ์'; end if;
  select * into d from public.duels where id = p_id and status = 'review' for update;
  if not found then raise exception 'ดวลนี้ไม่ได้รออนุมัติ'; end if;
  if p_ok and d.d_from < public._bkk_today() then raise exception 'เลยวันเริ่มดวลแล้ว อนุมัติไม่ได้ ให้พนักงานท้าใหม่'; end if;
  update public.duels set status = case when p_ok then 'pending' else 'declined' end where id = p_id;
  if p_ok then
    insert into public.team_feed (team, employee_id, kind, body) select e.team, d.a_emp, 'duel_new', jsonb_build_object('duel', d.id, 'to', d.b_emp, 'metric', d.metric) from public.employees e where e.id = d.a_emp;
  end if;
end; $$;

-- ยกเลิก: ก่อนเริ่มได้เสมอ · ระหว่างแข่งได้จนถึงวันสุดท้าย · หลังวันสุดท้าย (รอผลตัดสิน) ยกเลิกไม่ได้ เพื่อไม่ให้ยกเลิกหลังรู้ผล
create or replace function public.duel_cancel(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm('manageDuels') then raise exception 'ไม่มีสิทธิ์'; end if;
  update public.duels set status = 'cancelled' where id = p_id and (status in ('review', 'pending') or (status = 'active' and d_to >= public._bkk_today()));
  if not found then raise exception 'ยกเลิกดวลนี้ไม่ได้ (จบช่วงดวลแล้ว รอผลตัดสิน)'; end if;
end; $$;
revoke all on function public._duel_metric_ok(text, boolean) from public, anon, authenticated;

-- ตรวจก่อนส่งคำท้า: ใครไม่ได้ทำงานวันไหน (บอกแค่วันที่ ไม่บอกประเภทการลา) · ใครไม่มีเป้าในช่วงนี้
create or replace function public.duel_check(p jsonb) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare f date := nullif(p ->> 'd_from', '')::date; t date := nullif(p ->> 'd_to', '')::date; m text := p ->> 'metric'; k text := coalesce(p ->> 'kind', 'person');
  emps uuid[];
begin
  if not public._arena_viewer() then raise exception 'ไม่มีสิทธิ์'; end if;
  if f is null or t is null or t < f or t - f > 62 then return '[]'::jsonb; end if;
  emps := case when k in ('person', 'p_team') then array_remove(array[nullif(p ->> 'a_emp', '')::uuid, coalesce(nullif(p ->> 'b_emp', '')::uuid, public.my_employee())], null)
               when k = 'group' then coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(p -> 'members', '[]'::jsonb)) x), '{}')
               else '{}' end;
  if k = 'person' and p ->> 'a_emp' is null then emps := array_remove(array[public.my_employee(), nullif(p ->> 'b_emp', '')::uuid], null); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('name', e.nickname, 'off', off.days, 'no_target', nt.none) order by e.nickname)
    from public.employees e
    cross join lateral (select coalesce(jsonb_agg(ro.work_date order by ro.work_date), '[]'::jsonb) days from public.roster ro
                        where ro.employee_id = e.id and ro.work_date between f and t and ro.shift_code is null) off
    cross join lateral (select m in ('pct_target', 'days_hit') and not exists (select 1 from public.daily_targets x where x.employee_id = e.id and x.work_date between f and t and x.target > 0) none) nt
    where e.id = any(emps) and (jsonb_array_length(off.days) > 0 or nt.none)), '[]'::jsonb);
end; $$;
revoke all on function public.duel_check(jsonb) from public, anon;
grant execute on function public.duel_check(jsonb) to authenticated;
revoke all on function public._duel_worked(uuid, date, date, text), public._duel_snapshot() from public, anon, authenticated;
notify pgrst, 'reload schema';
