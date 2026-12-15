-- TSM: คาดการณ์สิ้นเดือนเดิมนับเฉพาะวันที่ลงตารางวันหยุดแล้ว ถ้ายังไม่ลงตารางวันที่เหลือ คาดการณ์จะเท่ายอดปัจจุบัน
-- แก้: วันที่ยังไม่ลงตาราง คิดตามสัดส่วนวันทำงานจริงของคนนั้นในเดือนนี้ · วันทำงาน = วันที่มีแถวยอด (รวมยอด 0)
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
  -- วันที่เหลือ: ลงตารางแล้ว = นับตามตาราง (กะ = ทำงาน · ลา/หยุด = ไม่ทำงาน)
  --             ยังไม่ลงตาราง = คิดตามสัดส่วนวันทำงานจริงของคนนั้นในเดือนนี้ (วันทำงาน ÷ วันที่ผ่านไป)
  r as (select ro.employee_id eid, count(*) filter (where ro.shift_code is not null) n, count(*) known from public.roster ro
        where ro.work_date > coalesce(last_d, m0 - 1) and ro.work_date <= m1 and ro.employee_id in (select id from emps) group by 1),
  t as (select tr.employee_id eid, tr.target_sales, tr.source from public._target_rows(m0, p_emp, p_team) tr)
  select e.id, e.emp_code, e.nickname, e.team, t.target_sales, t.source, dim,
    round(t.target_sales / dim, 2), last_d, coalesce(last_d - m0 + 1, 0)::int, coalesce(s.sales, 0),
    round(t.target_sales / dim * coalesce(last_d - m0 + 1, 0), 2), round(w.left_days)::int,
    round(coalesce(s.sales, 0) + case when coalesce(s.d, 0) > 0 then s.sales / s.d * w.left_days else 0 end, 2)
  from emps e left join t on t.eid = e.id left join s on s.eid = e.id left join r on r.eid = e.id
  cross join lateral (select coalesce(r.n, 0)
      + greatest(0, (m1 - coalesce(last_d, m0 - 1)) - coalesce(r.known, 0))
        * case when coalesce(last_d - m0 + 1, 0) > 0 then coalesce(s.d, 0)::numeric / (last_d - m0 + 1) else 1 end as left_days) w
  order by e.team, e.emp_code;
end; $$;
revoke all on function public._tsm_target_rows(date, uuid, text) from public, authenticated, anon;

insert into public.app_settings (key, value) values ('schema_version', '14'::jsonb)
on conflict (key) do update set value = excluded.value;
notify pgrst, 'reload schema';
