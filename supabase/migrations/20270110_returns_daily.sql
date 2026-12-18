-- v1.33.0 ตีกลับรายวันจาก BC (Sales Lines) — นับตามวันที่สั่งซื้อ (Order Date) รายพนักงาน
-- หน้าเว็บอ่านไฟล์ Sales Lines (view "TSM ตีกลับรายวัน") แล้วรวมต่อ Order Date ต่อรหัสพนักงาน (จาก Dim Salesperson Name ก่อน "/")
-- กติกา (ตกลงกับผู้ใช้ 18 ธ.ค. ตรวจกับข้อมูลจริง 1 ธ.ค.): นับเฉพาะ Document Type = Order (ตัดเอกสาร Return Order/SR ที่ซ้ำกับออเดอร์ตีกลับ)
--   นับเลขเอกสารไม่ซ้ำ + รวม Amount Including VAT ตาม Order Management Status: Delivered = ส่งสำเร็จ · Return = ตีกลับ · Cancelled = ยกเลิก (ไม่นับ) · Question = รอสรุป (ไม่อยู่ในตัวหาร)
--   sold = Delivered + Return (ตัวหาร) · % ตีกลับ = Return ÷ (Delivered + Return) ทั้งแบบจำนวนออเดอร์และยอดเงิน
-- นำเข้าซ้ำช่วงวันเดิม = แทนที่ช่วงนั้นเฉพาะทีมที่อยู่ในไฟล์ · รวมเป็นรายเดือน (bc_returns ที่ EXP, อันดับ, สถิติลีด ใช้) เฉพาะเดือนที่นำเข้ารายวันครบทุกวัน
create table if not exists public.bc_return_daily (
  order_date date not null,
  employee_id uuid not null references public.employees(id) on delete cascade,
  sold_orders int not null default 0 check (sold_orders >= 0),
  sold_amount numeric(14,2) not null default 0,
  returned_orders int not null default 0 check (returned_orders >= 0),
  returned_amount numeric(14,2) not null default 0,
  pending_orders int not null default 0 check (pending_orders >= 0),
  pending_amount numeric(14,2) not null default 0,
  cancelled_orders int not null default 0 check (cancelled_orders >= 0),
  cancelled_amount numeric(14,2) not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (order_date, employee_id));
alter table public.bc_return_daily add column if not exists pending_orders int not null default 0, add column if not exists pending_amount numeric(14,2) not null default 0,
  add column if not exists cancelled_orders int not null default 0, add column if not exists cancelled_amount numeric(14,2) not null default 0;
create index if not exists bc_return_daily_emp on public.bc_return_daily (employee_id, order_date);
alter table public.bc_return_daily enable row level security;
-- พนักงานเห็นเฉพาะของตัวเอง (มียอดเงิน) · หัวหน้า/ผู้ดูแลเห็นทั้งหมด
drop policy if exists bc_return_daily_select on public.bc_return_daily;
create policy bc_return_daily_select on public.bc_return_daily for select using ((select public._lead_internal()) or employee_id = (select public.my_employee()));
grant select on public.bc_return_daily to authenticated;

-- วันที่ตีกลับต่อออเดอร์ตีกลับ = Posting Date ของใบ SR (จับคู่ด้วย Platform Order No.) · ret_date ว่าง = ยังไม่มีใบ SR
-- ใช้คิด EXP ตีกลับ: นับเฉพาะตีกลับที่ลงวันที่ก่อนวันตัดรอบ จึงนำเข้าช้าได้ผลเท่าเดิม
create table if not exists public.bc_return_dates (
  id bigserial primary key,
  order_date date not null,
  employee_id uuid not null references public.employees(id) on delete cascade,
  ret_date date,
  orders int not null default 0 check (orders >= 0),
  amount numeric(14,2) not null default 0);
create index if not exists bc_return_dates_emp on public.bc_return_dates (employee_id, order_date);
alter table public.bc_return_dates enable row level security;
drop policy if exists bc_return_dates_select on public.bc_return_dates;
create policy bc_return_dates_select on public.bc_return_dates for select using ((select public._lead_internal()) or employee_id = (select public.my_employee()));
grant select on public.bc_return_dates to authenticated;

-- วันที่นำเข้าแล้ว (ต่อทีม) ใช้ตัดสินว่าเดือนไหนข้อมูลรายวันครบทั้งเดือน จึงรวมเป็นรายเดือนแทนข้อมูลรายเดือนเดิม
create table if not exists public.bc_return_daily_cover (
  order_date date not null, team text not null, imported_at timestamptz not null default now(), imported_by uuid default auth.uid(),
  primary key (order_date, team));
alter table public.bc_return_daily_cover enable row level security;
drop policy if exists bc_return_daily_cover_select on public.bc_return_daily_cover;
create policy bc_return_daily_cover_select on public.bc_return_daily_cover for select using ((select public._lead_internal()));
grant select on public.bc_return_daily_cover to authenticated;

-- p_rows = [{"emp_code":"CTLS_0001","d":"2026-07-01","sold_orders":10,"sold_amount":12000,"returned_orders":1,"returned_amount":990,"pending_orders":0,"pending_amount":0,"cancelled_orders":0,"cancelled_amount":0}, …]
-- แทนที่เฉพาะช่วงวันที่ p_from..p_to ของทีมที่มีพนักงานอยู่ในไฟล์ (ทีมอื่นไม่ถูกแตะ) · รหัสที่ไม่มีใน TSM ข้ามและแจ้งกลับ
-- รวมเป็นรายเดือน (bc_returns) เฉพาะเดือนที่นำเข้ารายวันครบทุกวันของทีมนั้น เดือนที่ยังไม่ครบใช้ข้อมูลรายเดือนเดิมต่อ
drop function if exists public.returns_daily_import(date, date, jsonb);
create or replace function public.returns_daily_import(p_from date, p_to date, p_rows jsonb, p_dates jsonb default '[]'::jsonb)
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
  on conflict (order_date, team) do update set imported_at = now(), imported_by = auth.uid();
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

-- สถิติตีกลับรายวัน: ช่วงที่เลือก (เริ่มต้นเดือนของ p_from เพื่อคิดสะสมเดือน) · พนักงาน = ของตัวเอง + ค่ากลางทีมเป็น % (ไม่มียอดเงินคนอื่น)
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
        'sold', x.so, 'sold_amt', x.sa, 'ret', x.ro, 'ret_amt', x.ra, 'pend', x.po, 'pend_amt', x.pa)) from (
        select employee_id, sum(sold_orders) so, sum(sold_amount) sa, sum(returned_orders) ro, sum(returned_amount) ra, sum(pending_orders) po, sum(pending_amount) pa
        from public.bc_return_daily where employee_id = any(emps) and order_date between p_from and p_to group by 1) x join public.employees e on e.id = x.employee_id), '[]'::jsonb) end,
    -- ผู้ดูแล: ตารางพนักงาน × วันที่สั่งซื้อ (ตารางสี)
    'matrix', case when staff then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('e', x.employee_id, 'd', x.order_date, 'so', x.sold_orders, 'sa', x.sold_amount, 'ro', x.returned_orders, 'ra', x.returned_amount) order by x.order_date)
        from public.bc_return_daily x where x.employee_id = any(emps) and x.order_date between p_from and p_to and (x.sold_orders > 0 or x.returned_orders > 0)), '[]'::jsonb) end,
    -- พนักงาน: ค่ากลางอัตราตีกลับของคนในทีมเดียวกัน (เฉพาะ % ไม่มียอดเงิน)
    'team_cmp', case when not staff then null else (
        with z as (select x.employee_id, sum(x.returned_orders)::numeric / sum(x.sold_orders) rt, sum(x.returned_amount) / nullif(sum(x.sold_amount), 0) rta from public.bc_return_daily x join public.employees e on e.id = x.employee_id
                   where e.team = tm and x.order_date between p_from and p_to group by 1 having sum(x.sold_orders) > 0)
        select jsonb_build_object('n', count(*), 'rate', percentile_cont(0.5) within group (order by z.rt), 'rate_amt', percentile_cont(0.5) within group (order by z.rta),
          -- สัดส่วนคนในทีมที่ตีกลับมากกว่าหรือเท่ากับเรา (ยิ่งสูงยิ่งดี)
          'better_than', case when (select rt from z where employee_id = me) is null then null else avg(case when z.rt >= (select rt from z where employee_id = me) then 1.0 else 0 end) end) from z) end
  );
end; $$;
grant execute on function public.returns_daily_import(date, date, jsonb, jsonb), public.returns_daily_stats(date, date, text, uuid) to authenticated;
