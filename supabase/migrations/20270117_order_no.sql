-- v1.33.10 เลขออเดอร์ที่พนักงานใช้ (เลข 6-8 หลัก เลือกจากคอลัมน์ในไฟล์ BC ตามรูปแบบค่า) + External Document No.
alter table public.bc_orders add column if not exists order_no text, add column if not exists ext_doc text;

create or replace function public._bc_orders_put(p_from date, p_to date, p_teams text[], p_rows jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into public.bc_orders as o (doc_no, employee_id, order_date, status, bc_status, platform_no, amount, amt_dl, amt_tr, amt_rt, amt_cn, ret_date, reason, ship_date, order_no, ext_doc)
  select trim(j ->> 'no'), em.id, (j ->> 'd')::date, j ->> 'st', nullif(j ->> 'bs', ''), nullif(j ->> 'pf', ''),
         case when j ->> 'st' = 'cn' then coalesce((j ->> 'cn')::numeric, 0) else coalesce((j ->> 'dl')::numeric, 0) + coalesce((j ->> 'tr')::numeric, 0) + coalesce((j ->> 'rt')::numeric, 0) end,
         coalesce((j ->> 'dl')::numeric, 0), coalesce((j ->> 'tr')::numeric, 0), coalesce((j ->> 'rt')::numeric, 0), coalesce((j ->> 'cn')::numeric, 0), nullif(j ->> 'rd', '')::date,
         nullif(left(trim(j ->> 'rs'), 300), ''), nullif(j ->> 'sd', '')::date,
         nullif(left(trim(j ->> 'on'), 60), ''), nullif(left(trim(j ->> 'ex'), 100), '')
    from jsonb_array_elements(case when jsonb_typeof(p_rows) = 'array' then p_rows else '[]'::jsonb end) j
    join public.employees em on upper(em.emp_code) = upper(trim(j ->> 'emp_code'))
   where coalesce(trim(j ->> 'no'), '') <> '' and j ->> 'st' in ('dl', 'tr', 'rt', 'cn')
     and (j ->> 'd')::date between p_from and p_to and em.team = any(p_teams)
  on conflict (doc_no, employee_id) do update set order_date = excluded.order_date, status = excluded.status, bc_status = excluded.bc_status,
    platform_no = excluded.platform_no, amount = excluded.amount, amt_dl = excluded.amt_dl, amt_tr = excluded.amt_tr, amt_rt = excluded.amt_rt,
    amt_cn = excluded.amt_cn, ret_date = excluded.ret_date, reason = excluded.reason, ship_date = excluded.ship_date,
    order_no = excluded.order_no, ext_doc = excluded.ext_doc, imported_at = now();
  get diagnostics n = row_count; return n;
end; $$;
revoke all on function public._bc_orders_put(date, date, text[], jsonb) from public, anon, authenticated;


-- ผู้ดูแล: รายการออเดอร์ทุกสถานะในช่วงที่เลือก (ไม่เกิน 93 วัน) + วันที่ที่ยังไม่มีเลขออเดอร์ (นำเข้าก่อน v1.33.9)
create or replace function public.order_status_list(p_from date, p_to date, p_team text default null, p_emp uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public._lead_internal() then raise exception 'ไม่มีสิทธิ์'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 92 then raise exception 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 3 เดือน)'; end if;
  return jsonb_build_object(
    'orders', coalesce((select jsonb_agg(jsonb_build_array(o.doc_no, o.order_date, o.employee_id, o.status, o.amount, o.bc_status, o.platform_no, o.ret_date, o.reason, o.ship_date, o.order_no) order by o.order_date, o.doc_no)
        from public.bc_orders o join public.employees e on e.id = o.employee_id
       where o.order_date between p_from and p_to and (coalesce(p_team, '') = '' or e.team = p_team) and (p_emp is null or o.employee_id = p_emp)), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'emp_code', e.emp_code, 'nickname', coalesce(nullif(e.nickname, ''), e.emp_code), 'team', e.team) order by e.emp_code)
        from public.employees e where e.id in (select distinct employee_id from public.bc_orders where order_date between p_from and p_to)
          or e.id in (select distinct employee_id from public.bc_return_daily where order_date between p_from and p_to)), '[]'::jsonb),
    -- วันที่มีตัวเลขรวมแล้วแต่ยังไม่มีรายออเดอร์ (ต้องนำเข้าไฟล์วันนั้นใหม่)
    'missing', coalesce((select jsonb_agg(distinct c.order_date order by c.order_date) from public.bc_return_daily_cover c
       where c.order_date between p_from and p_to and not c.has_orders and (coalesce(p_team, '') = '' or c.team = p_team)
         and exists (select 1 from public.bc_return_daily x join public.employees e on e.id = x.employee_id where x.order_date = c.order_date and e.team = c.team)), '[]'::jsonb),
    'last_date', (select max(order_date) from public.bc_return_daily));
end; $$;
-- พนักงาน: ออเดอร์ของตัวเองที่ยังไม่สำเร็จ (อยู่ระหว่างขนส่ง · ตีกลับ · ยกเลิก) + อัตราของตัวเองเทียบค่าเฉลี่ยทีม (เฉพาะ % ไม่มีตัวเลขหรือยอดเงินของคนอื่น)
create or replace function public.my_order_status(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); tm text;
begin
  if me is null then raise exception 'ไม่มีสิทธิ์'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 92 then raise exception 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 3 เดือน)'; end if;
  select team into tm from public.employees where id = me;
  return jsonb_build_object(
    'me', (select jsonb_build_object('dl', coalesce(sum(sold_orders - returned_orders), 0), 'rt', coalesce(sum(returned_orders), 0), 'tr', coalesce(sum(pending_orders), 0), 'cn', coalesce(sum(cancelled_orders), 0),
        'a_dl', coalesce(sum(sold_amount - returned_amount), 0), 'a_rt', coalesce(sum(returned_amount), 0), 'a_tr', coalesce(sum(pending_amount), 0), 'a_cn', coalesce(sum(cancelled_amount), 0))
      from public.bc_return_daily where employee_id = me and order_date between p_from and p_to),
    -- ค่าเฉลี่ยทีม = อัตรารวมของทั้งทีม (ต้องมีอย่างน้อย 3 คนจึงแสดง)
    'team', (select case when count(distinct x.employee_id) < 3 then null else jsonb_build_object('n', count(distinct x.employee_id),
        'rt', sum(x.returned_orders)::numeric / nullif(sum(x.sold_orders), 0),
        'cn', sum(x.cancelled_orders)::numeric / nullif(sum(x.sold_orders + x.pending_orders + x.cancelled_orders), 0),
        'tr', sum(x.pending_orders)::numeric / nullif(sum(x.sold_orders + x.pending_orders + x.cancelled_orders), 0)) end
      from public.bc_return_daily x join public.employees e on e.id = x.employee_id where e.team = tm and x.order_date between p_from and p_to),
    'orders', coalesce((select jsonb_agg(jsonb_build_array(o.doc_no, o.order_date, o.status, o.amount, o.bc_status, o.platform_no, o.ret_date, o.reason, o.ship_date, o.order_no) order by o.order_date desc, o.doc_no)
        from public.bc_orders o where o.employee_id = me and o.order_date between p_from and p_to and o.status <> 'dl'), '[]'::jsonb),
    'missing', coalesce((select jsonb_agg(c.order_date order by c.order_date) from public.bc_return_daily_cover c
       where c.team = tm and c.order_date between p_from and p_to and not c.has_orders
         and exists (select 1 from public.bc_return_daily x where x.employee_id = me and x.order_date = c.order_date)), '[]'::jsonb),
    'imported_at', (select max(c.imported_at) from public.bc_return_daily_cover c where c.team = tm),
    'last_date', (select max(order_date) from public.bc_return_daily where employee_id = me));
end; $$;
grant execute on function public.my_order_status(date, date) to authenticated;
grant execute on function public.order_status_list(date, date, text, uuid) to authenticated;
