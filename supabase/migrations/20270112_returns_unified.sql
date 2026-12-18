-- v1.33.2 แก้ด่วน: ทุกหน้าที่แสดงตีกลับอ่านจากข้อมูลรายวันด้วย (เดิมอ่านแต่ตารางรายเดือน bc_returns
-- ซึ่งจะมีข้อมูลก็ต่อเมื่อนำเข้ารายวันครบทั้งเดือน เดือนที่ยังไม่จบจึงไม่ขึ้นเลย)
-- v_returns_month = ตีกลับรายเดือนรายคน: เดือน × ทีมที่เคยนำเข้ารายวัน ใช้ผลรวมรายวัน (เดือนที่ยังไม่จบ = ถึงวันที่นำเข้า)
--                    เดือนเก่าที่ไม่เคยนำเข้ารายวัน ใช้ bc_returns เดิม
-- อ่านผ่านฟังก์ชัน security definer เท่านั้น (ไม่เปิดให้ผู้ใช้อ่านตรง)
drop view if exists public.v_returns_month;  -- เปลี่ยนคอลัมน์ได้ (ติดตั้งซ้ำได้)
create view public.v_returns_month as
  with cov as (select distinct date_trunc('month', c.order_date)::date m, c.team from public.bc_return_daily_cover c)
  select date_trunc('month', x.order_date)::date as month, x.employee_id, sum(x.sold_orders)::int as orders, sum(x.returned_orders)::int as returned
    from public.bc_return_daily x group by 1, 2
  union all
  select b.month, b.employee_id, b.orders, b.returned
    from public.bc_returns b join public.employees em on em.id = b.employee_id
   where not exists (select 1 from cov where cov.m = b.month and cov.team = em.team);
revoke all on public.v_returns_month from public, anon, authenticated;

-- ให้ทุกฟังก์ชันที่แสดงตีกลับ (กระดานอันดับ, สนามแข่ง, สถิติลีด, วิเคราะห์ยอดขาย, EXP ของฉัน) อ่านจาก v_returns_month
do $$
declare f text; def text;
begin
  foreach f in array array['public.my_leaderboard(text,date)', 'public.arena_board(text,date)', 'public._lead_stats(uuid[],date,date)',
                           'public.sales_analytics(date,date,text,uuid)', 'public.my_game()', 'public.game_compute_month(date)'] loop
    if to_regprocedure(f) is null then continue; end if;
    def := pg_get_functiondef(to_regprocedure(f));
    if position('public.bc_returns' in def) > 0 then execute replace(def, 'public.bc_returns', 'public.v_returns_month'); end if;
  end loop;
end $$;

-- EXP ตีกลับ: ตัวหารจาก v_returns_month · เดือนที่นำเข้ารายวันแล้ว นับตีกลับเฉพาะที่ใบ SR ลงวันที่ก่อนวันตัดรอบ
create or replace function public._returns_settle(p_month date)
returns void language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; me date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  c date := public._returns_cutoff(p_month); mo jsonb := public._setting('game_rules') -> 'monthly'; r record; rate numeric; pts int;
begin
  delete from public.exp_ledger where kind = 'returns' and ref = to_char(m, 'YYYY-MM');
  for r in
    select v.employee_id, v.orders,
           case when exists (select 1 from public.bc_return_daily_cover cv where cv.team = em.team and cv.order_date between m and me)
                then coalesce((select sum(x.orders) from public.bc_return_dates x
                  where x.employee_id = v.employee_id and x.order_date between m and me and x.ret_date < c), 0)
                else v.returned end as returned
      from public.v_returns_month v join public.employees em on em.id = v.employee_id
     where v.month = m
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

create or replace function public.game_settle_returns()
returns int language plpgsql security definer set search_path = public as $$
declare t date := public._bkk_today(); m date; n int := 0;
begin
  perform public._game_guard();
  for m in select distinct v.month from public.v_returns_month v
           where public._returns_cutoff(v.month) <= t and not exists (select 1 from public.game_returns_settled s where s.month = v.month) order by 1 loop
    perform public._returns_settle(m); n := n + 1;
  end loop;
  return n;
end; $$;
revoke all on function public.game_settle_returns() from public, anon, authenticated;
