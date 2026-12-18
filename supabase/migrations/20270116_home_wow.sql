-- v1.33.9 หน้าแรกพนักงาน: ตัวเลขลีดของเมื่อวาน (ไว้เทียบกับวันนี้) + ผลศึกทีมของเมื่อวาน
-- ใช้ข้อมูลที่มีอยู่แล้วทั้งหมด (ลีด เป้า ตารางกะ) ไม่มีการนำเข้าใหม่ · เห็นเฉพาะของตัวเอง / ระดับทีม เป็น % และจำนวนออเดอร์
create or replace function public.my_today_leads()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); t date := public._bkk_today(); r record; p record;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  select * into r from public._mission_leads(array[me], t, t, null);
  select * into p from public._mission_leads(array[me], t - 1, t - 1, null);
  return jsonb_build_object('date', t, 'called', r.called, 'sold', r.sold, 'amt', r.amt,
    'prev', jsonb_build_object('date', t - 1, 'called', p.called, 'sold', p.sold, 'amt', p.amt),
    'last_tls', (select max(work_date) from public.tls_daily where employee_id = me));
end; $$;
grant execute on function public.my_today_leads() to authenticated;

-- ผลศึกของเมื่อวาน: รูปแบบเดียวกับ arena_today (ทีม ออเดอร์ คน % เป้า) คิดจากลีดของเมื่อวาน
create or replace function public.arena_yesterday()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t date := public._bkk_today() - 1; me uuid := public.my_employee();
begin
  if not public._arena_viewer() then raise exception 'ไม่มีสิทธิ์'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('team', team, 'orders', orders, 'people', people,
      'pct', case when target > 0 then round(amt / target * 100, 1) end, 'mine', team = (select e.team from public.employees e where e.id = me))
      order by case when target > 0 then amt / target end desc nulls last, orders desc) from (
    select x ->> 'team' team, sum((x ->> 'orders')::int) orders, count(*) filter (where x ->> 'leave' is null) people,
           sum((x ->> 'amt')::numeric) amt, sum(coalesce((x ->> 'target')::numeric, 0)) target
    from jsonb_array_elements(public._daily_rows(t)) x where x ->> 'team' is not null group by 1) z), '[]'::jsonb);
end; $$;
revoke all on function public.arena_yesterday() from public, anon;
grant execute on function public.arena_yesterday() to authenticated;
