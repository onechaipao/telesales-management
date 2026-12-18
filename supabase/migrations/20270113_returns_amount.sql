-- v1.33.3 อัตราตีกลับ 2 แบบ: % ตามออเดอร์ และ % ตามยอดเงิน (บาท)
-- ยอดเงินมีเฉพาะเดือนที่นำเข้ารายวัน (bc_return_daily) · เดือนเก่าที่มีแต่ข้อมูลรายเดือนไม่มียอดเงิน = null (แสดง "—")
-- รวมหลายคน/หลายเดือน: % ยอดเงินคิดจากส่วนที่มียอดเงิน (sum ข้าม null) ถ้าไม่มีเลย = null
-- EXP ตีกลับยังคิดจากจำนวนออเดอร์เหมือนเดิม
drop view if exists public.v_returns_month;  -- เปลี่ยนคอลัมน์ได้ (ติดตั้งซ้ำได้)
create view public.v_returns_month as
  with cov as (select distinct date_trunc('month', c.order_date)::date m, c.team from public.bc_return_daily_cover c)
  select date_trunc('month', x.order_date)::date as month, x.employee_id, sum(x.sold_orders)::int as orders, sum(x.returned_orders)::int as returned,
         sum(x.sold_amount)::numeric as sold_amount, sum(x.returned_amount)::numeric as returned_amount
    from public.bc_return_daily x group by 1, 2
  union all
  select b.month, b.employee_id, b.orders, b.returned, null::numeric, null::numeric
    from public.bc_returns b join public.employees em on em.id = b.employee_id
   where not exists (select 1 from cov where cov.m = b.month and cov.team = em.team);
revoke all on public.v_returns_month from public, anon, authenticated;

-- กระดานอันดับทีม / สนามแข่ง: เพิ่มคอลัมน์ return_rate_amt (เป็นอัตราส่วน ไม่เปิดยอดเงินของคนอื่น)
drop function if exists public.my_leaderboard(text, date);
create or replace function public.my_leaderboard(p_period text, p_date date default null)
returns table (nickname text, emp_code text, is_me boolean, orders bigint, pct_target numeric, conversion numeric, qa_score numeric, return_rate numeric, return_rate_amt numeric)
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
         case when p_period = 'month' then (select round(sum(b.returned)::numeric / nullif(sum(b.orders), 0) * 100, 1) from public.v_returns_month b where b.employee_id = e.id and b.month = f) end,
         case when p_period = 'month' then (select round(sum(b.returned_amount) / nullif(sum(b.sold_amount), 0) * 100, 1) from public.v_returns_month b
                                            where b.employee_id = e.id and b.month = f) end
  from public.employees e
  join public.employee_statuses s on s.name = e.status and s.is_active
  left join public.tls_daily x on x.employee_id = e.id and x.work_date between f and t
  left join public.daily_targets dt on dt.employee_id = e.id and dt.work_date = x.work_date and dt.target > 0
  where e.team = tm
  group by e.id, e.nickname, e.emp_code
  having count(x.work_date) > 0 or e.id = me;
end; $$;
revoke all on function public.my_leaderboard(text, date) from public, anon;
grant execute on function public.my_leaderboard(text, date) to authenticated;

drop function if exists public.arena_board(text, date);
create or replace function public.arena_board(p_period text default 'month', p_date date default null)
returns table (nickname text, emp_code text, team text, is_me boolean, orders bigint, pct_target numeric, conversion numeric, qa_score numeric, return_rate numeric, return_rate_amt numeric, level int, rank text)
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
         case when p_period = 'month' then (select round(sum(b.returned)::numeric / nullif(sum(b.orders), 0) * 100, 1) from public.v_returns_month b where b.employee_id = e.id and b.month = f) end,
         case when p_period = 'month' then (select round(sum(b.returned_amount) / nullif(sum(b.sold_amount), 0) * 100, 1) from public.v_returns_month b
                                            where b.employee_id = e.id and b.month = f) end,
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
grant execute on function public.arena_board(text, date) to authenticated;

-- สถิติลีด + วิเคราะห์ยอดขาย: เพิ่มยอดเงินตีกลับ (แก้ในข้อความฟังก์ชันเดิม ถ้าหาจุดไม่เจอให้หยุดทั้งไฟล์)
do $$
declare def text;
  a1 text := $q$from public.v_returns_month b where b.employee_id = e.id and b.month <= p_to order by b.month desc limit 1) return_rate$q$;
  b1 text := a1 || $q$,
      (select round(100.0 * b.returned_amount / nullif(b.sold_amount, 0), 2) from public.v_returns_month b where b.employee_id = e.id and b.month <= p_to order by b.month desc limit 1) return_rate_amt$q$;
  a2 text := $q$jsonb_build_object('m', z.m, 'orders', z.o, 'returned', z.r)$q$;
  b2 text := $q$jsonb_build_object('m', z.m, 'orders', z.o, 'returned', z.r, 'sold_amount', z.sa, 'returned_amount', z.ra)$q$;
  a3 text := $q$select b.month m, sum(b.orders) o, sum(b.returned) r from public.v_returns_month b$q$;
  b3 text := $q$select b.month m, sum(b.orders) o, sum(b.returned) r,
          sum(b.sold_amount) sa, sum(b.returned_amount) ra from public.v_returns_month b$q$;
  a4 text := $q$jsonb_build_object('employee_id', b.employee_id, 'orders', b.o, 'returned', b.r)$q$;
  b4 text := $q$jsonb_build_object('employee_id', b.employee_id, 'orders', b.o, 'returned', b.r, 'sold_amount', b.sa, 'returned_amount', b.ra)$q$;
  a5 text := $q$select employee_id, sum(orders) o, sum(returned) r from public.v_returns_month where$q$;
  b5 text := $q$select employee_id, sum(orders) o, sum(returned) r,
          sum(sold_amount) sa, sum(returned_amount) ra from public.v_returns_month where$q$;
begin
  def := pg_get_functiondef('public._lead_stats(uuid[],date,date)'::regprocedure);
  if position('return_rate_amt' in def) = 0 then
    if position(a1 in def) = 0 then raise exception '_lead_stats: ไม่พบจุดอัตราตีกลับ'; end if;
    execute replace(def, a1, b1);
  end if;
  def := pg_get_functiondef('public.sales_analytics(date,date,text,uuid)'::regprocedure);
  if position('returned_amount' in def) = 0 then
    if position(a2 in def) = 0 or position(a3 in def) = 0 or position(a4 in def) = 0 or position(a5 in def) = 0 then raise exception 'sales_analytics: ไม่พบจุดตีกลับ'; end if;
    execute replace(replace(replace(replace(def, a2, b2), a3, b3), a4, b4), a5, b5);
  end if;
  -- ค่ากลางทีม/อันดับในทีมของหน้าวิเคราะห์ลีด: เพิ่ม % ตีกลับตามยอดเงิน (ยิ่งต่ำยิ่งดี)
  def := pg_get_functiondef('public._lead_team_cmp(jsonb,uuid)'::regprocedure);
  if position('return_rate_amt' in def) = 0 then
    if position($q$('return_rate', false)$q$ in def) = 0 then raise exception '_lead_team_cmp: ไม่พบจุดอัตราตีกลับ'; end if;
    execute replace(def, $q$('return_rate', false)$q$, $q$('return_rate', false), ('return_rate_amt', false)$q$);
  end if;
end $$;
