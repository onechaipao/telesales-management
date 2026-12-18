-- v1.33.24: แท็บ "วันนี้" ของไต่อันดับ ใช้ยอดที่บันทึกในลีด (ออเดอร์ · % เทียบเป้ารายวัน) แทนข้อมูลนำเข้า BC ที่เข้าช้า 1 วัน
-- รายเดือนคงเดิมทุกอย่าง
create or replace function public.my_leaderboard(p_period text, p_date date default null)
returns table (nickname text, emp_code text, is_me boolean, orders bigint, pct_target numeric, conversion numeric, qa_score numeric, return_rate numeric, return_rate_amt numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee(); tm text; d date := coalesce(p_date, public._bkk_today()); f date; t date;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if p_period not in ('day', 'month') then raise exception 'ช่วงเวลาไม่ถูกต้อง'; end if;
  select team into tm from public.employees where id = me;
  if p_period = 'day' then
    -- วันนี้: ออเดอร์และ % เป้า นับจากยอดที่บันทึกในลีด (แบบเดียวกับศึกวันนี้) เพราะ BC เข้าช้า 1 วัน
    -- Conversion ยังใช้ข้อมูลนำเข้า (ลีดไม่มีจำนวนสายที่รับ) · QA/ตีกลับ เป็นรายเดือนเหมือนเดิม
    return query
    select r ->> 'nickname', r ->> 'emp_code', (r ->> 'employee_id')::uuid = me,
           (r ->> 'orders')::bigint,
           case when (r ->> 'target')::numeric > 0 then round((r ->> 'amt')::numeric / (r ->> 'target')::numeric * 100, 1) end,
           case when (r ->> 'answered')::numeric > 0 then round((r ->> 'tls_orders')::numeric / (r ->> 'answered')::numeric * 100, 1) end,
           null::numeric, null::numeric, null::numeric
    from jsonb_array_elements(public._daily_rows(d)) r
    where r ->> 'team' = tm
      and ((r ->> 'orders')::int > 0 or (r ->> 'amt')::numeric > 0 or (r ->> 'tls_orders') is not null
           or ((r ->> 'target')::numeric > 0 and r ->> 'leave' is null) or (r ->> 'employee_id')::uuid = me);
    return;
  end if;
  if false then f := d; t := d; else f := date_trunc('month', d)::date; t := least(d, (date_trunc('month', d) + interval '1 month - 1 day')::date); end if;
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
-- การ์ด "เป้าวันนี้" บนหน้าแรก + "วันนี้ (จากลีด)" + ความท้าทายถึงเป้ารายวัน: ขาย/ยอด นับแบบเดียวกับศึกวันนี้ (_daily_rows)
-- เดิมนับเฉพาะผลลีดที่ตั้งเป็นขาย ไม่รวมยอดที่บันทึกในฟอร์มขาย (lead_sales) จึงเป็น 0 ทั้งที่มีออเดอร์
create or replace function public.my_today_leads()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); t date := public._bkk_today(); r record; p record; a jsonb; b jsonb;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  select * into r from public._mission_leads(array[me], t, t, null);
  select * into p from public._mission_leads(array[me], t - 1, t - 1, null);
  select x into a from jsonb_array_elements(public._daily_rows(t)) x where (x ->> 'employee_id')::uuid = me;
  select x into b from jsonb_array_elements(public._daily_rows(t - 1)) x where (x ->> 'employee_id')::uuid = me;
  return jsonb_build_object('date', t, 'called', r.called, 'sold', coalesce((a ->> 'orders')::int, r.sold), 'amt', coalesce((a ->> 'amt')::numeric, r.amt),
    'prev', jsonb_build_object('date', t - 1, 'called', p.called, 'sold', coalesce((b ->> 'orders')::int, p.sold), 'amt', coalesce((b ->> 'amt')::numeric, p.amt)),
    'last_tls', (select max(work_date) from public.tls_daily where employee_id = me));
end; $$;
grant execute on function public.my_today_leads() to authenticated;

notify pgrst, 'reload schema';
