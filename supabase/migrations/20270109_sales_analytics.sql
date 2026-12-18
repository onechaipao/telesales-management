-- v1.32.0 วิเคราะห์ยอดขายจากชีต (Runrat / tls_daily) เชิงสถิติ
-- รายวัน (ยอด ออเดอร์ โทร ติดต่อได้ รับสาย ชั่วโมงคุย คนทำงาน คนลา วันหยุด) + รายคน + ตีกลับรายเดือน (bc_returns) + ค่าคอมประมาณการ (_commission_rows)
-- พนักงาน: เห็นของตัวเองเท่านั้น · เทียบทีมเป็นค่ากลางออเดอร์/อัตรา และอันดับเปอร์เซ็นไทล์ ไม่มียอดเงินของคนอื่น
create or replace function public.sales_analytics(p_from date, p_to date, p_team text default null, p_emp uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); staff boolean := not public._lead_internal(); emps uuid[]; res jsonb; m date; months date[];
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then raise exception 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 1 ปี)'; end if;
  if staff then
    if me is null then raise exception 'ไม่มีสิทธิ์'; end if;
    emps := array[me];
  elsif p_emp is not null then emps := array[p_emp];
  else select array_agg(e.id) into emps from public.employees e
       where exists (select 1 from public.tls_daily t where t.employee_id = e.id and t.work_date between p_from and p_to)
         and (coalesce(p_team, '') = '' or e.id in (select t.employee_id from public.tls_daily t where t.team = p_team and t.work_date between p_from and p_to));
  end if;
  emps := coalesce(emps, '{}');
  select array_agg(distinct date_trunc('month', d)::date order by date_trunc('month', d)::date) into months from generate_series(p_from, p_to, interval '1 day') d;

  with t as (select * from public.tls_daily where employee_id = any(emps) and work_date between p_from and p_to),
  ro as (select r.work_date, r.employee_id, r.leave_code, lt.is_day_off from public.roster r left join public.leave_types lt on lt.code = r.leave_code
         where r.employee_id = any(emps) and r.work_date between p_from and p_to and r.leave_code is not null),
  days as (select d::date d from generate_series(p_from, p_to, interval '1 day') d),
  dd as (select x.d,
           coalesce(sum(t.sales), 0) sales, coalesce(sum(t.orders), 0) orders, coalesce(sum(t.leads_called), 0) calls, coalesce(sum(t.contactable), 0) contact,
           coalesce(sum(t.answered), 0) answered, round(coalesce(sum(t.talk_hours), 0), 2) talk,
           count(t.id) filter (where coalesce(t.orders, 0) > 0 or coalesce(t.leads_called, 0) > 0 or coalesce(t.sales, 0) > 0) people
         from days x left join t on t.work_date = x.d group by x.d),
  rd as (select work_date d, count(*) filter (where not coalesce(is_day_off, false)) leave, count(*) filter (where is_day_off and leave_code <> 'PH') off,
           bool_or(leave_code = 'PH') ph from ro group by 1)
  select jsonb_build_object(
    'scope', case when staff then 'me' when p_emp is not null then 'person' else 'team' end,
    'people_n', cardinality(emps),
    'days', coalesce((select jsonb_agg(jsonb_build_object('d', dd.d, 'sales', dd.sales, 'orders', dd.orders, 'calls', dd.calls, 'contact', dd.contact,
        'answered', dd.answered, 'talk', dd.talk, 'people', dd.people, 'leave', coalesce(rd.leave, 0), 'off', coalesce(rd.off, 0), 'ph', coalesce(rd.ph, false)) order by dd.d)
      from dd left join rd on rd.d = dd.d), '[]'::jsonb),
    -- รายคน x รายวัน (ใช้คำนวณความผันผวน การกระจาย และอันดับ) · พนักงานได้เฉพาะของตัวเอง
    'cells', coalesce((select jsonb_agg(jsonb_build_object('e', t.employee_id, 'd', t.work_date, 's', t.sales, 'o', t.orders, 'c', t.leads_called, 'k', t.contactable, 'a', t.answered, 'h', t.talk_hours))
      from t where coalesce(t.orders, 0) > 0 or coalesce(t.leads_called, 0) > 0 or coalesce(t.sales, 0) > 0), '[]'::jsonb),
    'people', case when staff then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('employee_id', e.id, 'emp_code', e.emp_code, 'nickname', coalesce(nullif(e.nickname, ''), e.emp_code), 'team', e.team,
        'leave_days', (select count(*) from ro where ro.employee_id = e.id and not coalesce(ro.is_day_off, false)))) from public.employees e where e.id = any(emps)), '[]'::jsonb) end,
    'returns', coalesce((select jsonb_agg(jsonb_build_object('m', z.m, 'orders', z.o, 'returned', z.r) order by z.m) from (
        select b.month m, sum(b.orders) o, sum(b.returned) r from public.bc_returns b
        where b.employee_id = any(emps) and b.month between (date_trunc('month', p_to) - interval '11 months')::date and p_to group by 1) z), '[]'::jsonb),
    'returns_people', case when staff then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('employee_id', b.employee_id, 'orders', b.o, 'returned', b.r)) from (
        select employee_id, sum(orders) o, sum(returned) r from public.bc_returns where employee_id = any(emps) and month between date_trunc('month', p_from)::date and p_to group by 1) b), '[]'::jsonb) end
  ) into res;

  -- ค่าคอมประมาณการรายเดือน (ตามแผนที่ตั้งไว้ในหน้าค่าคอมมิชชั่น)
  res := res || jsonb_build_object('commission', coalesce((select jsonb_agg(x order by x ->> 'm') from (
      select jsonb_build_object('m', mm, 'plans', count(c.plan_id), 'people', count(*), 'sales', sum(c.sales), 'projected_sales', sum(c.projected_sales),
        'commission', sum(c.commission), 'projected_commission', sum(c.projected_commission),
        'next_tier', case when cardinality(emps) = 1 then max(c.next_tier) end, 'next_tier_commission', case when cardinality(emps) = 1 then max(c.next_tier_commission) end,
        'remaining_shifts', case when cardinality(emps) = 1 then max(c.remaining_shifts) end) x
      from unnest(coalesce(months, '{}')) mm cross join lateral public._commission_rows(mm, null, null) c
      where c.employee_id = any(emps) group by mm) z), '[]'::jsonb),
    'commission_people', case when staff then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('employee_id', c.employee_id, 'plan', c.plan_name, 'projected_commission', c.projected_commission))
      from public._commission_rows(p_to, null, null) c where c.employee_id = any(emps)), '[]'::jsonb) end,
    'has_plans', exists (select 1 from public.commission_plans where active));

  -- พนักงาน: เทียบทีม (ไม่มีบาท) ค่ากลางต่อคนต่อวัน + อันดับเปอร์เซ็นไทล์ยอดขายของฉัน
  if staff then
    res := res || jsonb_build_object('team_cmp', (
      with tm as (select t.* from public.tls_daily t join public.employees e on e.id = t.employee_id
                  where e.team = (select team from public.employees where id = me) and t.work_date between p_from and p_to
                    and (coalesce(t.orders, 0) > 0 or coalesce(t.leads_called, 0) > 0)),
      per as (select employee_id, sum(sales) s, avg(orders) o, avg(leads_called) c, sum(orders)::numeric / nullif(sum(answered), 0) conv,
                stddev_samp(sales) / nullif(avg(sales), 0) cv from tm group by 1)
      select jsonb_build_object('n', count(*),
        'orders_day', round((percentile_cont(0.5) within group (order by o))::numeric, 2), 'calls_day', round((percentile_cont(0.5) within group (order by c))::numeric, 1),
        'conv', round((percentile_cont(0.5) within group (order by conv))::numeric, 4), 'cv', round((percentile_cont(0.5) within group (order by cv))::numeric, 3),
        'my_pct', round(100.0 * (select count(*) from per p2 where p2.s < (select s from per where employee_id = me)) / nullif(count(*) - 1, 0)))
      from per));
  end if;
  return res;
end; $$;
grant execute on function public.sales_analytics(date, date, text, uuid) to authenticated;
