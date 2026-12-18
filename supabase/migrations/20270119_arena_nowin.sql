-- v1.33.23 ศึกวันนี้: วันที่ไม่มีทีมไหนทำยอดได้ (ทุกทีม 0% หรือไม่มีข้อมูล) ไม่มีผู้ชนะ และไม่ได้แต้มลีก
-- เดิม rank() ให้ทุกทีมที่เสมอกันที่ 0 เป็นอันดับ 1 ทำให้ได้แต้มชนะกันหมด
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
         case when coalesce(s / nullif(tg, 0), 0) > 0 then rank() over (partition by day order by s / nullif(tg, 0) desc nulls last)::int end
  from d
$$;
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
    continue when champ.team is null or coalesce(champ.pts, 0) = 0;  -- ทั้งสัปดาห์ไม่มีทีมได้แต้ม = ไม่มีแชมป์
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
revoke all on function public._arena_days(date, date) from public, anon, authenticated;
notify pgrst, 'reload schema';
