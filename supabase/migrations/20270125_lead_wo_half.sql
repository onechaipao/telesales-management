-- แบ่งลีดวัน WO / ลาครึ่งวัน + คาดการณ์ยอดนับวันทำงานแบบถ่วงน้ำหนัก
-- lead_allocation_people: เพิ่ม day_kind (work · wo · half · off · none) และรหัสลาครึ่งวัน ให้หน้าแบ่งลีดติดป้ายและลดส่วนแบ่งคนลาครึ่งวัน
drop function if exists public.lead_allocation_people(text, date);
create function public.lead_allocation_people(p_team text, p_date date default current_date)
returns table (employee_id uuid, emp_code text, nickname text, working boolean, day_status text, hold int, cap numeric, score numeric, day_kind text, half_code text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.has_perm('manageLeads') then raise exception 'ไม่มีสิทธิ์แบ่งลีด'; end if;
  return query
  with emps as (
    select e.id, e.emp_code, e.nickname from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active where e.team = p_team),
  perf as (
    select d.employee_id eid, avg(d.leads_called) filter (where d.leads_called > 0) cap, sum(d.sales) / nullif(sum(d.leads_called), 0) yld
    from public.tls_daily d where d.work_date between p_date - 28 and p_date - 1 and d.employee_id in (select id from emps) group by 1)
  select e.id, e.emp_code, e.nickname,
    case when ro.id is null then true else ro.shift_code is not null end,
    coalesce(ro.shift_code, lt.name, 'ยังไม่ลงตาราง'),
    (select count(*)::int from public.lead_rounds r where r.employee_id = e.id and r.status = 'assigned'),
    round(coalesce(p.cap, 0), 1),
    round(case when p.yld is null then 50 else 100 * percent_rank() over (partition by p.yld is null order by p.yld) end::numeric, 1),
    case when ro.id is null then 'none' when ro.shift_code is null then 'off' when ro.shift_code = 'WO' then 'wo'
         when ro.half_leave_code is not null then 'half' else 'work' end,
    ro.half_leave_code
  from emps e left join perf p on p.eid = e.id
  left join public.roster ro on ro.employee_id = e.id and ro.work_date = p_date
  left join public.leave_types lt on lt.code = ro.leave_code
  order by e.emp_code;
end; $$;
grant execute on function public.lead_allocation_people(text, date) to authenticated;
revoke execute on function public.lead_allocation_people(text, date) from anon, public;

-- ค่าเริ่มต้น: ลาครึ่งวันได้ลีด 50% ของส่วนแบ่ง (ตั้งต่อทีมได้ในตั้งค่าการแบ่งลีด)
update public.app_settings set value = (select jsonb_object_agg(k, case when v ? 'halfShare' then v else v || '{"halfShare": 50}' end) from jsonb_each(value) x(k, v))
where key = 'lead_alloc_rules' and jsonb_typeof(value) = 'object' and value <> '{}'::jsonb;

create or replace function public._tsm_target_rows(p_month date, p_emp uuid default null, p_team text default null)
returns table (employee_id uuid, emp_code text, nickname text, team text, target_month numeric, target_source text, days_in_month int,
  per_day numeric, data_to date, days_elapsed int, sales_to_date numeric, target_to_date numeric, work_days_left int, projected_sales numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare m0 date := date_trunc('month', p_month)::date; m1 date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date; last_d date; dim int;
begin
  dim := extract(day from m1)::int;
  select max(x.work_date) into last_d from public.tls_daily x where x.work_date between m0 and m1;
  return query
  with emps as (
    select e.id, e.emp_code, e.nickname, e.team from public.employees e
    join public.employee_statuses st on st.name = e.status and st.is_active
    where (p_emp is null or e.id = p_emp) and (p_team is null or e.team = p_team)),
  s as (select x.employee_id eid, sum(coalesce(x.sales, 0)) sales, count(*) filter (where x.sales is not null) d
        from public.tls_daily x where x.work_date between m0 and coalesce(last_d, m0 - 1) and x.employee_id in (select id from emps) group by 1),
  -- วันที่เหลือ: ลงตารางแล้ว = นับตามตาราง (กะ/WO = 1 วัน · ลาครึ่งวัน = 0.5 · ลา/หยุด = 0)
  --             ยังไม่ลงตาราง = คิดตามสัดส่วนวันทำงานจริงของคนนั้นในเดือนนี้ (วันทำงาน ÷ วันที่ผ่านไป)
  r as (select ro.employee_id eid, sum(case when ro.shift_code is null then 0 when ro.half_leave_code is not null then 0.5 else 1 end) n, count(*) known from public.roster ro
        where ro.work_date > coalesce(last_d, m0 - 1) and ro.work_date <= m1 and ro.employee_id in (select id from emps) group by 1),
  t as (select tr.employee_id eid, tr.target_sales, tr.source from public._target_rows(m0, p_emp, p_team) tr),
  dt as (select x.employee_id eid, sum(x.weight) filter (where x.weight > 0) n, sum(x.target) filter (where x.work_date <= coalesce(last_d, m0 - 1)) to_date
         from public.daily_targets x where x.work_date between m0 and m1 and x.employee_id in (select id from emps) group by 1)
  select e.id, e.emp_code, e.nickname, e.team, t.target_sales, t.source, dim,
    round(t.target_sales / nullif(dt.n, 0), 2), last_d, coalesce(last_d - m0 + 1, 0)::int, coalesce(s.sales, 0),
    coalesce(dt.to_date, 0), round(w.left_days)::int,
    round(coalesce(s.sales, 0) + case when coalesce(s.d, 0) > 0 then s.sales / s.d * w.left_days else 0 end, 2)
  from emps e left join t on t.eid = e.id left join s on s.eid = e.id left join r on r.eid = e.id left join dt on dt.eid = e.id
  cross join lateral (select coalesce(r.n, 0)
      + greatest(0, (m1 - coalesce(last_d, m0 - 1)) - coalesce(r.known, 0))
        * case when coalesce(last_d - m0 + 1, 0) > 0 then coalesce(s.d, 0)::numeric / (last_d - m0 + 1) else 1 end as left_days) w
  order by e.team, e.emp_code;
end; $$;

notify pgrst, 'reload schema';
