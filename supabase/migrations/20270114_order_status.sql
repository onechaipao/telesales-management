-- v1.33.6 สถานะออเดอร์ 4 สถานะ + ยกเลิก: เพิ่มยอดอยู่ระหว่างขนส่ง/ยกเลิก ในตารางรายคนและรายคน×วัน (ไม่แตะ EXP)
create or replace function public.returns_daily_stats(p_from date, p_to date, p_team text default null, p_emp uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); staff boolean := not public._lead_internal(); emps uuid[]; f date := date_trunc('month', p_from)::date; tm text;
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then raise exception 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 1 ปี)'; end if;
  if staff then
    if me is null then raise exception 'ไม่มีสิทธิ์'; end if;
    emps := array[me];
  elsif p_emp is not null then emps := array[p_emp];
  else select array_agg(e.id) into emps from public.employees e
       where (exists (select 1 from public.bc_return_daily x where x.employee_id = e.id and x.order_date between f and p_to)
              or exists (select 1 from public.tls_daily t where t.employee_id = e.id and t.work_date between p_from and p_to))
         and (coalesce(p_team, '') = '' or e.team = p_team or e.id in (select t.employee_id from public.tls_daily t where t.team = p_team and t.work_date between p_from and p_to));
  end if;
  emps := coalesce(emps, '{}');
  select team into tm from public.employees where id = me;
  return jsonb_build_object(
    'scope', case when staff then 'me' when p_emp is not null then 'person' else 'team' end,
    'last_date', (select max(order_date) from public.bc_return_daily),
    'days', coalesce((select jsonb_agg(jsonb_build_object('d', x.d, 'sold', x.so, 'sold_amt', x.sa, 'ret', x.ro, 'ret_amt', x.ra, 'pend', x.po, 'pend_amt', x.pa, 'canc', x.co, 'canc_amt', x.ca) order by x.d) from (
        select order_date d, sum(sold_orders) so, sum(sold_amount) sa, sum(returned_orders) ro, sum(returned_amount) ra,
               sum(pending_orders) po, sum(pending_amount) pa, sum(cancelled_orders) co, sum(cancelled_amount) ca
        from public.bc_return_daily where employee_id = any(emps) and order_date between f and p_to group by 1) x), '[]'::jsonb),
    'people', case when staff then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('employee_id', x.employee_id, 'nickname', coalesce(nullif(e.nickname, ''), e.emp_code), 'emp_code', e.emp_code, 'team', e.team,
        'sold', x.so, 'sold_amt', x.sa, 'ret', x.ro, 'ret_amt', x.ra, 'pend', x.po, 'pend_amt', x.pa, 'canc', x.co, 'canc_amt', x.ca)) from (
        select employee_id, sum(sold_orders) so, sum(sold_amount) sa, sum(returned_orders) ro, sum(returned_amount) ra, sum(pending_orders) po, sum(pending_amount) pa, sum(cancelled_orders) co, sum(cancelled_amount) ca
        from public.bc_return_daily where employee_id = any(emps) and order_date between p_from and p_to group by 1) x join public.employees e on e.id = x.employee_id), '[]'::jsonb) end,
    -- ผู้ดูแล: ตารางพนักงาน × วันที่สั่งซื้อ (ตารางสี)
    'matrix', case when staff then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('e', x.employee_id, 'd', x.order_date, 'so', x.sold_orders, 'sa', x.sold_amount, 'ro', x.returned_orders, 'ra', x.returned_amount, 'po', x.pending_orders, 'pa', x.pending_amount, 'co', x.cancelled_orders, 'ca', x.cancelled_amount) order by x.order_date)
        from public.bc_return_daily x where x.employee_id = any(emps) and x.order_date between p_from and p_to and (x.sold_orders > 0 or x.returned_orders > 0 or x.pending_orders > 0 or x.cancelled_orders > 0)), '[]'::jsonb) end,
    -- พนักงาน: ค่ากลางอัตราตีกลับของคนในทีมเดียวกัน (เฉพาะ % ไม่มียอดเงิน)
    'team_cmp', case when not staff then null else (
        with z as (select x.employee_id, sum(x.returned_orders)::numeric / sum(x.sold_orders) rt, sum(x.returned_amount) / nullif(sum(x.sold_amount), 0) rta from public.bc_return_daily x join public.employees e on e.id = x.employee_id
                   where e.team = tm and x.order_date between p_from and p_to group by 1 having sum(x.sold_orders) > 0)
        select jsonb_build_object('n', count(*), 'rate', percentile_cont(0.5) within group (order by z.rt), 'rate_amt', percentile_cont(0.5) within group (order by z.rta),
          -- สัดส่วนคนในทีมที่ตีกลับมากกว่าหรือเท่ากับเรา (ยิ่งสูงยิ่งดี)
          'better_than', case when (select rt from z where employee_id = me) is null then null else avg(case when z.rt >= (select rt from z where employee_id = me) then 1.0 else 0 end) end) from z) end
  );
end; $$;
grant execute on function public.returns_daily_stats(date, date, text, uuid) to authenticated;
