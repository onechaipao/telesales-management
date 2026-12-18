-- v1.33.25: ภารกิจ
-- 1) ลีดที่ขายได้ / ยอดขายจากลีด: นับยอดที่บันทึกในฟอร์มขาย (lead_sales) ด้วย แบบเดียวกับศึกวันนี้ (เดิมนับแค่ผลลีดที่ตั้งเป็นขาย)
-- 2) ภารกิจ/ดวลที่จบในวันเดียว วัดยอดขาย ออเดอร์ % เป้า จากลีดของวันนั้น (BC เข้าช้า 1 วัน) · หลายวันยังใช้ BC เหมือนเดิม
create or replace function public._mission_leads(p_emps uuid[], p_from date, p_to date, p_product text)
returns table (called int, sold int, amt numeric, held int)
language sql stable security definer set search_path = public as $$
  with r as (
    select rr.id, rr.outcome, rr.data, rr.assigned_at, rr.closed_at,
      exists (select 1 from public.lead_events ev where ev.round_id = rr.id and ev.kind = 'update' and ev.detail -> 'values' ? 'last'
              and (ev.at at time zone 'Asia/Bangkok')::date between p_from and p_to) touched,
      exists (select 1 from public.lead_events ev where ev.round_id = rr.id and ev.kind = 'update' and ev.detail -> 'values' ->> 'last' = rr.outcome
              and (ev.at at time zone 'Asia/Bangkok')::date between p_from and p_to) set_now,
      exists (select 1 from public.lead_sales s where s.round_id = rr.id and s.deleted_at is null) has_sales
    from public.lead_rounds rr join public.leads l on l.id = rr.lead_id
    where rr.employee_id = any(p_emps)
      and (rr.assigned_at is null or (rr.assigned_at at time zone 'Asia/Bangkok')::date <= p_to)
      and (rr.closed_at is null or (rr.closed_at at time zone 'Asia/Bangkok')::date >= p_from)
      and (coalesce(p_product, '') = '' or l.data ->> 'p' ilike '%' || p_product || '%' or l.data ->> 'code' = p_product)
  ), sale as (select label from public.lead_field_options where field_key = 'last' and coalesce((flags ->> 'needs_order')::boolean, false)),
  fs as (select count(*)::int n, coalesce(sum(s.total), 0) amt from public.lead_sales s join public.leads l on l.id = s.lead_id
         where s.employee_id = any(p_emps) and s.deleted_at is null and (s.created_at at time zone 'Asia/Bangkok')::date between p_from and p_to
           and (coalesce(p_product, '') = '' or l.data ->> 'p' ilike '%' || p_product || '%' or l.data ->> 'code' = p_product))
  select count(*) filter (where touched)::int,
         (count(*) filter (where set_now and not has_sales and outcome in (select label from sale)) + (select n from fs))::int,
         coalesce(sum(case when (data ->> 'amt') ~ '^-?[0-9]+(\.[0-9]+)?$' then (data ->> 'amt')::numeric end) filter (where set_now and not has_sales and outcome in (select label from sale)), 0) + (select amt from fs),
         count(*)::int
  from r
$$;

create or replace function public._mission_value(p_emps uuid[], p_metric text, p_from date, p_to date, p_params jsonb default '{}'::jsonb)
returns numeric language plpgsql stable security definer set search_path = public as $$
declare r record; v numeric; lt date := least(p_to, public._bkk_today());
begin
  if p_metric like 'lead\_%' then
    select * into r from public._mission_leads(p_emps, p_from, lt, p_params ->> 'product');
    return case p_metric when 'lead_called' then r.called when 'lead_sold' then r.sold when 'lead_amt' then r.amt
      when 'lead_close' then round(r.sold * 100.0 / nullif(r.called, 0), 1) when 'lead_sold_pct' then round(r.sold * 100.0 / nullif(r.held, 0), 1) end;
  end if;
  if p_from = p_to and p_metric in ('sales', 'orders', 'pct_target') then
    select sum((x ->> 'amt')::numeric) s, sum((x ->> 'orders')::int) o, sum((x ->> 'target')::numeric) filter (where (x ->> 'target')::numeric > 0) tg into r
    from jsonb_array_elements(public._daily_rows(p_from)) x where (x ->> 'employee_id')::uuid = any(p_emps);
    return case p_metric when 'sales' then coalesce(r.s, 0) when 'orders' then coalesce(r.o, 0) else round(r.s / nullif(r.tg, 0) * 100, 1) end;
  end if;
  if p_metric = 'callbacks' then
    select count(*) filter (where exists (select 1 from public.lead_events ev where ev.round_id = rr.id
                                            and (ev.at at time zone 'Asia/Bangkok')::date >= (rr.data ->> 'cb')::date)) * 100.0 / nullif(count(*), 0) into v
    from public.lead_rounds rr
    where rr.employee_id = any(p_emps) and coalesce(rr.data ->> 'cb', '') ~ '^\d{4}-\d{2}-\d{2}$'
      and (rr.data ->> 'cb')::date between p_from and least(p_to, public._bkk_today());
    return round(v, 1);
  end if;
  select sum(d.sales) s, sum(d.orders) o, sum(d.answered) a, sum(d.leads_called) c, sum(d.talk_hours) h,
         sum(t.target) filter (where d.sales is not null) tg, count(*) filter (where t.target > 0 and d.sales >= t.target) hit
    into r
  from public.tls_daily d left join public.daily_targets t on t.employee_id = d.employee_id and t.work_date = d.work_date and t.target > 0
  where d.employee_id = any(p_emps) and d.work_date between p_from and p_to;
  return case p_metric
    when 'sales' then coalesce(r.s, 0)
    when 'orders' then coalesce(r.o, 0)
    when 'answered' then coalesce(r.a, 0)
    when 'called' then coalesce(r.c, 0)
    when 'talk_hours' then round(coalesce(r.h, 0), 1)
    when 'days_hit' then coalesce(r.hit, 0)
    when 'pct_target' then round(r.s / nullif(r.tg, 0) * 100, 1)
    when 'conversion' then round(r.o::numeric / nullif(r.a, 0) * 100, 1)
    when 'basket' then round(r.s / nullif(r.o, 0))
    when 'per_hour' then round(r.s / nullif(r.h, 0))
    else null end;
end; $$;
revoke all on function public._mission_value(uuid[], text, date, date, jsonb), public._mission_leads(uuid[], date, date, text) from public, anon, authenticated;
notify pgrst, 'reload schema';
