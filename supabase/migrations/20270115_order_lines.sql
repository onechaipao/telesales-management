-- v1.33.9 สถานะออเดอร์รายออเดอร์ (เมนู "สถานะออเดอร์" ของผู้ดูแล): เก็บเลขออเดอร์ทุกใบจากไฟล์ Sales Lines เดิม
-- ไม่เปลี่ยนตัวเลขรวมรายวัน (bc_return_daily) · ตารางนี้ใช้ดูรายออเดอร์และ Export เท่านั้น · พนักงานอ่านไม่ได้
-- สถานะ: dl จัดส่งสำเร็จ (Delivered) · tr อยู่ระหว่างขนส่ง (Question) · rt ตีกลับ (Return) · cn ยกเลิก (Cancelled)
-- ยอดเงินแยกตามสถานะของแต่ละบรรทัด (ตรงกับยอดรวมรายวัน) · amount = ยอดของออเดอร์ (ไม่รวมบรรทัดที่ยกเลิก ยกเว้นออเดอร์ที่ยกเลิกทั้งใบ)
create table if not exists public.bc_orders (
  doc_no text not null,
  employee_id uuid not null references public.employees(id) on delete cascade,
  order_date date not null,
  status text not null check (status in ('dl', 'tr', 'rt', 'cn')),
  bc_status text,
  platform_no text,
  amount numeric(14,2) not null default 0,
  amt_dl numeric(14,2) not null default 0,
  amt_tr numeric(14,2) not null default 0,
  amt_rt numeric(14,2) not null default 0,
  amt_cn numeric(14,2) not null default 0,
  ret_date date,
  reason text,
  ship_date date,
  imported_at timestamptz not null default now(),
  primary key (doc_no, employee_id));
-- สาเหตุ/หมายเหตุ และวันที่จัดส่ง: เก็บเมื่อไฟล์ BC มีคอลัมน์นั้น (ไม่มี = ว่าง ไม่เดา)
alter table public.bc_orders add column if not exists reason text, add column if not exists ship_date date;
create index if not exists bc_orders_date on public.bc_orders (order_date, employee_id);
alter table public.bc_orders enable row level security;
-- อ่านผ่าน order_status_list (ผู้ดูแลเท่านั้น) · ไม่เปิดให้อ่านตารางตรง
drop policy if exists bc_orders_select on public.bc_orders;
revoke all on public.bc_orders from anon, authenticated;
-- วันที่ × ทีม ที่นำเข้าพร้อมรายออเดอร์แล้ว (วันที่นำเข้าก่อน v1.33.9 = false ต้องนำเข้าใหม่จึงจะเห็นเลขออเดอร์)
alter table public.bc_return_daily_cover add column if not exists has_orders boolean not null default false;

create or replace function public._bc_orders_put(p_from date, p_to date, p_teams text[], p_rows jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into public.bc_orders as o (doc_no, employee_id, order_date, status, bc_status, platform_no, amount, amt_dl, amt_tr, amt_rt, amt_cn, ret_date, reason, ship_date)
  select trim(j ->> 'no'), em.id, (j ->> 'd')::date, j ->> 'st', nullif(j ->> 'bs', ''), nullif(j ->> 'pf', ''),
         case when j ->> 'st' = 'cn' then coalesce((j ->> 'cn')::numeric, 0) else coalesce((j ->> 'dl')::numeric, 0) + coalesce((j ->> 'tr')::numeric, 0) + coalesce((j ->> 'rt')::numeric, 0) end,
         coalesce((j ->> 'dl')::numeric, 0), coalesce((j ->> 'tr')::numeric, 0), coalesce((j ->> 'rt')::numeric, 0), coalesce((j ->> 'cn')::numeric, 0), nullif(j ->> 'rd', '')::date,
         nullif(left(trim(j ->> 'rs'), 300), ''), nullif(j ->> 'sd', '')::date
    from jsonb_array_elements(case when jsonb_typeof(p_rows) = 'array' then p_rows else '[]'::jsonb end) j
    join public.employees em on upper(em.emp_code) = upper(trim(j ->> 'emp_code'))
   where coalesce(trim(j ->> 'no'), '') <> '' and j ->> 'st' in ('dl', 'tr', 'rt', 'cn')
     and (j ->> 'd')::date between p_from and p_to and em.team = any(p_teams)
  on conflict (doc_no, employee_id) do update set order_date = excluded.order_date, status = excluded.status, bc_status = excluded.bc_status,
    platform_no = excluded.platform_no, amount = excluded.amount, amt_dl = excluded.amt_dl, amt_tr = excluded.amt_tr, amt_rt = excluded.amt_rt,
    amt_cn = excluded.amt_cn, ret_date = excluded.ret_date, reason = excluded.reason, ship_date = excluded.ship_date, imported_at = now();
  get diagnostics n = row_count; return n;
end; $$;
revoke all on function public._bc_orders_put(date, date, text[], jsonb) from public, anon, authenticated;

drop function if exists public.returns_daily_import(date, date, jsonb, jsonb);
create or replace function public.returns_daily_import(p_from date, p_to date, p_rows jsonb, p_dates jsonb default '[]'::jsonb, p_orders jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ok int := 0; miss text[] := '{}'; r jsonb; e uuid; d date; teams text[]; months date[]; synced date[] := '{}'; mo date; tm text;
begin
  if not (public.has_perm('manageSales') or public.has_perm('manageUsers')) then raise exception 'ไม่มีสิทธิ์นำเข้าข้อมูลตีกลับ'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'ช่วงวันที่ไม่ถูกต้อง'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'ไม่มีแถวข้อมูล'; end if;
  select array_agg(distinct x.team) into teams from public.employees x
   where x.team is not null and upper(x.emp_code) in (select upper(trim(j ->> 'emp_code')) from jsonb_array_elements(p_rows) j);
  if teams is null then raise exception 'ไม่พบรหัสพนักงานในไฟล์ที่ตรงกับระบบ TSM'; end if;
  delete from public.bc_return_daily x using public.employees em
   where em.id = x.employee_id and x.order_date between p_from and p_to and em.team = any(teams);
  delete from public.bc_return_dates x using public.employees em
   where em.id = x.employee_id and x.order_date between p_from and p_to and em.team = any(teams);
  -- รายออเดอร์ (เลขออเดอร์ · สถานะ): แทนที่ช่วงเดียวกัน เฉพาะทีมในไฟล์ · ไฟล์ที่ไม่ส่งรายออเดอร์มา (null) ไม่แตะของเดิม
  if jsonb_typeof(p_orders) = 'array' then
    delete from public.bc_orders x using public.employees em
     where em.id = x.employee_id and x.order_date between p_from and p_to and em.team = any(teams);
    perform public._bc_orders_put(p_from, p_to, teams, p_orders);
  end if;
  insert into public.bc_return_dates (order_date, employee_id, ret_date, orders, amount)
  select (j ->> 'd')::date, em.id, nullif(j ->> 'rd', '')::date, greatest(coalesce((j ->> 'orders')::int, 0), 0), coalesce((j ->> 'amount')::numeric, 0)
    from jsonb_array_elements(case when jsonb_typeof(p_dates) = 'array' then p_dates else '[]'::jsonb end) j
    join public.employees em on upper(em.emp_code) = upper(trim(j ->> 'emp_code'))
   where (j ->> 'd')::date between p_from and p_to and em.team = any(teams);
  for r in select * from jsonb_array_elements(p_rows) loop
    d := (r ->> 'd')::date;
    if d is null or d < p_from or d > p_to then continue; end if;
    select id into e from public.employees where upper(emp_code) = upper(trim(r ->> 'emp_code'));
    if e is null then if not (r ->> 'emp_code') = any(miss) then miss := miss || (r ->> 'emp_code'); end if; continue; end if;
    insert into public.bc_return_daily (order_date, employee_id, sold_orders, sold_amount, returned_orders, returned_amount, pending_orders, pending_amount, cancelled_orders, cancelled_amount)
    values (d, e, greatest(coalesce((r ->> 'sold_orders')::int, 0), 0), coalesce((r ->> 'sold_amount')::numeric, 0),
            greatest(coalesce((r ->> 'returned_orders')::int, 0), 0), coalesce((r ->> 'returned_amount')::numeric, 0),
            greatest(coalesce((r ->> 'pending_orders')::int, 0), 0), coalesce((r ->> 'pending_amount')::numeric, 0),
            greatest(coalesce((r ->> 'cancelled_orders')::int, 0), 0), coalesce((r ->> 'cancelled_amount')::numeric, 0))
    on conflict (order_date, employee_id) do update set sold_orders = public.bc_return_daily.sold_orders + excluded.sold_orders,
      sold_amount = public.bc_return_daily.sold_amount + excluded.sold_amount, returned_orders = public.bc_return_daily.returned_orders + excluded.returned_orders,
      returned_amount = public.bc_return_daily.returned_amount + excluded.returned_amount,
      pending_orders = public.bc_return_daily.pending_orders + excluded.pending_orders, pending_amount = public.bc_return_daily.pending_amount + excluded.pending_amount,
      cancelled_orders = public.bc_return_daily.cancelled_orders + excluded.cancelled_orders, cancelled_amount = public.bc_return_daily.cancelled_amount + excluded.cancelled_amount, updated_at = now(), updated_by = auth.uid();
    ok := ok + 1;
  end loop;
  insert into public.bc_return_daily_cover (order_date, team)
  select g::date, t from generate_series(p_from, p_to, interval '1 day') g, unnest(teams) t
  on conflict (order_date, team) do update set imported_at = now(), imported_by = auth.uid(),
    has_orders = case when jsonb_typeof(p_orders) = 'array' then true else public.bc_return_daily_cover.has_orders end;
  if jsonb_typeof(p_orders) = 'array' then
    update public.bc_return_daily_cover set has_orders = true where order_date between p_from and p_to and team = any(teams);
  end if;
  -- รวมเป็นรายเดือนเฉพาะทีม × เดือนที่ข้อมูลรายวันครบทุกวัน
  select array_agg(distinct date_trunc('month', g)::date) into months from generate_series(p_from, p_to, interval '1 day') g;
  foreach mo in array months loop
    foreach tm in array teams loop
      if (select count(*) from public.bc_return_daily_cover c where c.team = tm and c.order_date between mo and (mo + interval '1 month - 1 day')::date)
         = extract(day from (mo + interval '1 month - 1 day'))::int then
        delete from public.bc_returns b using public.employees em where em.id = b.employee_id and b.month = mo and em.team = tm;
        insert into public.bc_returns (month, employee_id, orders, returned)
        select mo, x.employee_id, sum(x.sold_orders), sum(x.returned_orders) from public.bc_return_daily x join public.employees em on em.id = x.employee_id
         where em.team = tm and x.order_date between mo and (mo + interval '1 month - 1 day')::date group by x.employee_id
        on conflict (month, employee_id) do update set orders = excluded.orders, returned = excluded.returned, updated_at = now();
        synced := synced || mo;
      end if;
    end loop;
  end loop;
  -- เดือนที่เลยวันตัดรอบแล้ว: คิด EXP ตีกลับใหม่จากไฟล์นี้ (ยึดวันที่ตีกลับ ผลเท่าเดิมไม่ว่านำเข้าวันไหน)
  foreach mo in array months loop
    if public._returns_cutoff(mo) <= public._bkk_today() then perform public._returns_settle(mo); end if;
  end loop;
  perform public._game_sync_levels();
  return jsonb_build_object('from', p_from, 'to', p_to, 'saved', ok, 'unknown', to_jsonb(miss), 'teams', to_jsonb(teams),
    'months_synced', (select coalesce(jsonb_agg(distinct m), '[]'::jsonb) from unnest(synced) m));
end; $$;

-- ส่งรายออเดอร์ที่เหลือเป็นชุด (ไฟล์ใหญ่) หลัง returns_daily_import ชุดแรก · ทีมต้องอยู่ในช่วงที่เพิ่งนำเข้า
create or replace function public.bc_orders_append(p_from date, p_to date, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare teams text[]; n int;
begin
  if not (public.has_perm('manageSales') or public.has_perm('manageUsers')) then raise exception 'ไม่มีสิทธิ์นำเข้าข้อมูลตีกลับ'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'ช่วงวันที่ไม่ถูกต้อง'; end if;
  select array_agg(distinct x.team) into teams from public.employees x
   where x.team is not null and upper(x.emp_code) in (select upper(trim(j ->> 'emp_code')) from jsonb_array_elements(p_rows) j);
  n := public._bc_orders_put(p_from, p_to, coalesce(teams, '{}'), p_rows);
  return jsonb_build_object('saved', n);
end; $$;

-- ผู้ดูแล: รายการออเดอร์ทุกสถานะในช่วงที่เลือก (ไม่เกิน 93 วัน) + วันที่ที่ยังไม่มีเลขออเดอร์ (นำเข้าก่อน v1.33.9)
create or replace function public.order_status_list(p_from date, p_to date, p_team text default null, p_emp uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public._lead_internal() then raise exception 'ไม่มีสิทธิ์'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 92 then raise exception 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 3 เดือน)'; end if;
  return jsonb_build_object(
    'orders', coalesce((select jsonb_agg(jsonb_build_array(o.doc_no, o.order_date, o.employee_id, o.status, o.amount, o.bc_status, o.platform_no, o.ret_date, o.reason, o.ship_date) order by o.order_date, o.doc_no)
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
    'orders', coalesce((select jsonb_agg(jsonb_build_array(o.doc_no, o.order_date, o.status, o.amount, o.bc_status, o.platform_no, o.ret_date, o.reason, o.ship_date) order by o.order_date desc, o.doc_no)
        from public.bc_orders o where o.employee_id = me and o.order_date between p_from and p_to and o.status <> 'dl'), '[]'::jsonb),
    'missing', coalesce((select jsonb_agg(c.order_date order by c.order_date) from public.bc_return_daily_cover c
       where c.team = tm and c.order_date between p_from and p_to and not c.has_orders
         and exists (select 1 from public.bc_return_daily x where x.employee_id = me and x.order_date = c.order_date)), '[]'::jsonb),
    'imported_at', (select max(c.imported_at) from public.bc_return_daily_cover c where c.team = tm),
    'last_date', (select max(order_date) from public.bc_return_daily where employee_id = me));
end; $$;
grant execute on function public.my_order_status(date, date) to authenticated;
grant execute on function public.returns_daily_import(date, date, jsonb, jsonb, jsonb), public.bc_orders_append(date, date, jsonb), public.order_status_list(date, date, text, uuid) to authenticated;
