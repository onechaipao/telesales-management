-- v1.33.0 EXP ตีกลับ: ตัดรอบรายเดือน ไม่คิดใหม่ทุกคืน (ตกลงกับผู้ใช้ 18 ธ.ค.)
-- ยอดขายเดือน M: นับเฉพาะตีกลับที่ใบ SR ลงวันที่ (Posting Date) ไม่เกินสิ้นเดือน M+1 · ให้ EXP วันที่ 1 ของเดือน M+2
-- นำเข้าไฟล์ของเดือนนั้นช้าเมื่อไร ระบบคิดใหม่ได้ผลเท่าเดิม เพราะตีกลับหลังวันตัดรอบไม่ถูกนับ
-- ออเดอร์สถานะ Return ที่ยังไม่มีใบ SR ไม่นับใน EXP จนกว่าใบ SR จะมา · เดือนที่ไม่มีข้อมูลรายวันครบใช้ตัวเลขรายเดือนเดิม
-- เกณฑ์เดิม: ออเดอร์ตั้งแต่ return_min_orders (30) · ต่ำกว่า 5% = +400 · ต่ำกว่า 10% = +200 · เกิน 15% = -100
-- ระหว่างรอ แสดงเป็น "รอตัดรอบ" ในหน้า EXP ของพนักงาน
-- วันให้ EXP ตีกลับของยอดขายเดือน p_month = วันที่ 1 ของเดือน M+2 (นับตีกลับที่ลงวันที่ก่อนวันนี้)
create or replace function public._returns_cutoff(p_month date)
returns date language sql immutable as $$ select (date_trunc('month', p_month) + interval '2 month')::date $$;

create table if not exists public.game_returns_settled (
  month date primary key check (extract(day from month) = 1),
  settled_on date not null, settled_at timestamptz not null default now());
alter table public.game_returns_settled enable row level security;
drop policy if exists game_returns_settled_select on public.game_returns_settled;
create policy game_returns_settled_select on public.game_returns_settled for select using ((select public.is_active_user()));
grant select on public.game_returns_settled to authenticated;

-- ติดตั้งครั้งแรก: เดือนที่เลยวันตัดรอบแล้ว ถือว่าปิดแล้ว (คง EXP ตีกลับเดิมไว้) · เดือนที่ยังไม่ถึง ลบ EXP ตีกลับแบบเดิมออก รอตัดรอบ
do $$
declare t date := public._bkk_today();
begin
  if not exists (select 1 from public.game_returns_settled) then
    insert into public.game_returns_settled (month, settled_on)
    select distinct m, t from (select day m from public.exp_ledger where kind = 'returns' union select month from public.bc_returns) x
    where public._returns_cutoff(m) <= t on conflict do nothing;
    delete from public.exp_ledger where kind = 'returns' and public._returns_cutoff(day) > t;
  end if;
end $$;

-- คิด EXP ตีกลับของยอดขายเดือนเดียว (แทนที่ของเดิม) แล้วบันทึกว่าตัดรอบแล้ว · ใช้ภายในเท่านั้น
create or replace function public._returns_settle(p_month date)
returns void language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; me date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  c date := public._returns_cutoff(p_month); mo jsonb := public._setting('game_rules') -> 'monthly'; r record; rate numeric; pts int;
begin
  delete from public.exp_ledger where kind = 'returns' and ref = to_char(m, 'YYYY-MM');
  for r in
    select b.employee_id, b.orders,
           case when f.full_month then coalesce((select sum(x.orders) from public.bc_return_dates x
                  where x.employee_id = b.employee_id and x.order_date between m and me and x.ret_date < c), 0)
                else b.returned end as returned
      from public.bc_returns b join public.employees em on em.id = b.employee_id
      cross join lateral (select em.team is not null and (select count(*) from public.bc_return_daily_cover cv
                   where cv.team = em.team and cv.order_date between m and me) = extract(day from me)::int as full_month) f
     where b.month = m
  loop
    rate := case when r.orders >= (mo ->> 'return_min_orders')::int then r.returned::numeric / r.orders * 100 end;
    if rate is null then continue; end if;
    pts := case when rate < 5 then (mo ->> 'return_lt5')::int when rate < 10 then (mo ->> 'return_lt10')::int
                when rate > (mo ->> 'return_high_pct')::numeric then (mo ->> 'return_high')::int else 0 end;
    if pts <> 0 then
      insert into public.exp_ledger (employee_id, day, kind, ref, points, note)
      values (r.employee_id, c, 'returns', to_char(m, 'YYYY-MM'), pts,
              'อัตราตีกลับยอดขายเดือน ' || to_char(m, 'MM/YYYY') || ' ' || round(rate, 1) || '% (' || r.returned || '/' || r.orders || ' ออเดอร์)');
    end if;
  end loop;
  insert into public.game_returns_settled (month, settled_on) values (m, public._bkk_today())
  on conflict (month) do update set settled_on = excluded.settled_on, settled_at = now();
end; $$;
revoke all on function public._returns_settle(date) from public, anon, authenticated;

-- ให้ EXP ตีกลับของเดือนที่ถึงวันตัดรอบแล้วและยังไม่เคยให้ (เรียกจากงานประจำคืน)
create or replace function public.game_settle_returns()
returns int language plpgsql security definer set search_path = public as $$
declare t date := public._bkk_today(); m date; n int := 0;
begin
  perform public._game_guard();
  for m in select distinct b.month from public.bc_returns b
           where public._returns_cutoff(b.month) <= t and not exists (select 1 from public.game_returns_settled s where s.month = b.month) order by 1 loop
    perform public._returns_settle(m); n := n + 1;
  end loop;
  return n;
end; $$;
revoke all on function public.game_settle_returns() from public, anon, authenticated;

create or replace function public.game_compute_month(p_month date)
returns int language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; me date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
        ended boolean := (date_trunc('month', p_month) + interval '1 month')::date <= public._bkk_today();
        g jsonb := public._setting('game_rules'); mo jsonb := g -> 'monthly'; ins jsonb := g -> 'instant'; r record; n int := 0; v jsonb; rate numeric; tgt numeric; pts int;
begin
  perform public._game_guard();
  delete from public.exp_ledger where day = m and kind in ('month_target', 'sales_low', 'qa_quality', 'qa_excellent', 'qa_improved', 'qa_low', 'qa_risk', 'qa_critical');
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
    -- ตีกลับ: ไม่คิดที่นี่แล้ว ดู game_settle_returns (ตัดรอบสิ้นเดือนถัดไป ให้ครั้งเดียว)
    n := n + 1;
  end loop;
  return n;
end; $$;

create or replace function public.game_backfill(p_from date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t date := public._bkk_today(); d date; m date;
begin
  if not public.has_perm('manageUsers') then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  if p_from < t - 400 then raise exception 'ย้อนได้ไม่เกิน 400 วัน'; end if;
  for d in select generate_series(p_from, t, interval '1 day')::date loop perform public.game_compute_day(d); end loop;
  for m in select generate_series(date_trunc('month', p_from), date_trunc('month', t), interval '1 month')::date loop perform public.game_compute_month(m); end loop;
  perform public.game_settle_returns();
  return jsonb_build_object('people', public._game_sync_levels());
end; $$;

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
  perform public.game_settle_returns();
  ms := public.mission_settle();
  ds := public.duel_settle();
  lg := public.arena_settle_weeks();
  return jsonb_build_object('days', n, 'missions', ms, 'duels', ds, 'league_weeks', lg, 'people', public._game_sync_levels());
end; $$;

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
    -- ตีกลับที่ยังไม่ตัดรอบ: เดือนขายที่ยังไม่ถึงวันให้ EXP (วันที่ 1 ของเดือนที่ถัดไปอีก 2 เดือน)
    'returns_pending', (select coalesce(jsonb_agg(jsonb_build_object('month', b.month, 'settle_on', public._returns_cutoff(b.month),
        'orders', b.orders, 'returned', b.returned, 'rate', round(b.returned::numeric / nullif(b.orders, 0) * 100, 1)) order by b.month), '[]'::jsonb)
        from public.bc_returns b where b.employee_id = me and public._returns_cutoff(b.month) > t
          and not exists (select 1 from public.game_returns_settled s where s.month = b.month)),
    'ledger', (select coalesce(jsonb_agg(jsonb_build_object('day', l.day, 'kind', l.kind, 'points', l.points, 'note', l.note) order by l.day desc, l.id desc), '[]'::jsonb)
               from (select * from public.exp_ledger where employee_id = me order by day desc, id desc limit 40) l));
end; $$;
