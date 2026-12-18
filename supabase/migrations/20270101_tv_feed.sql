-- ===== 2027-01-01 จอทีวี (รายงานประจำวัน): ขายล่าสุดของวันนั้น =====
create or replace function public.daily_sales_feed(p_date date, p_limit int default 12)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_active_user() then raise exception 'ไม่มีสิทธิ์ดูรายงาน'; end if;
  return coalesce((select jsonb_agg(x) from (
    select jsonb_build_object('at', ev.at, 'nickname', e.nickname, 'emp_code', e.emp_code, 'team', e.team, 'product', l.data ->> 'p',
      'outcome', ev.detail -> 'values' ->> 'last',
      'amt', case when (coalesce(ev.detail -> 'values' ->> 'amt', r.data ->> 'amt')) ~ '^-?[0-9]+(\.[0-9]+)?$' then coalesce(ev.detail -> 'values' ->> 'amt', r.data ->> 'amt')::numeric end) x
    from public.lead_events ev
    join public.lead_rounds r on r.id = ev.round_id
    join public.leads l on l.id = r.lead_id
    join public.employees e on e.id = r.employee_id
    where ev.kind = 'update' and (ev.at at time zone 'Asia/Bangkok')::date = p_date
      and ev.detail -> 'values' ->> 'last' in (select label from public.lead_field_options where field_key = 'last' and coalesce((flags ->> 'needs_order')::boolean, false))
    order by ev.at desc limit greatest(1, least(coalesce(p_limit, 12), 50))) z), '[]'::jsonb);
end; $$;
grant execute on function public.daily_sales_feed(date, int) to authenticated;
