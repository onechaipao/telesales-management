-- v1.33.0 ตีกลับรายวันจาก BC (Sales Lines) — นับตามวันที่สั่งซื้อ (Order Date) รายพนักงาน
-- หน้าเว็บอ่านไฟล์ Sales Lines ที่ Export จาก BC แล้วรวมเป็น ออเดอร์ที่ขาย / ออเดอร์ที่ตีกลับ (จำนวนและยอดเงิน) ต่อวันต่อคน แล้วส่งมาที่นี่
-- นำเข้าซ้ำช่วงวันเดิม = แทนที่ช่วงนั้น · ทุกครั้งที่นำเข้า ระบบรวมยอดรายเดือนลง bc_returns ให้ด้วย (อันดับ/EXP/กราฟรายเดือนเดิมใช้ต่อได้)
create table if not exists public.bc_return_daily (
  order_date date not null,
  employee_id uuid not null references public.employees(id) on delete cascade,
  sold_orders int not null default 0 check (sold_orders >= 0),
  sold_amount numeric(14,2) not null default 0,
  returned_orders int not null default 0 check (returned_orders >= 0),
  returned_amount numeric(14,2) not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (order_date, employee_id));
create index if not exists bc_return_daily_emp on public.bc_return_daily (employee_id, order_date);
alter table public.bc_return_daily enable row level security;
-- พนักงานเห็นเฉพาะของตัวเอง (มียอดเงิน) · หัวหน้า/ผู้ดูแลเห็นทั้งหมด
drop policy if exists bc_return_daily_select on public.bc_return_daily;
create policy bc_return_daily_select on public.bc_return_daily for select using ((select public._lead_internal()) or employee_id = (select public.my_employee()));
grant select on public.bc_return_daily to authenticated;

-- p_rows = [{"emp_code":"CTLS_0001","d":"2026-07-01","sold_orders":10,"sold_amount":12000,"returned_orders":1,"returned_amount":990}, …]
create or replace function public.returns_daily_import(p_from date, p_to date, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ok int := 0; miss text[] := '{}'; r jsonb; e uuid; d date; months date[];
begin
  if not (public.has_perm('manageSales') or public.has_perm('manageUsers')) then raise exception 'ไม่มีสิทธิ์นำเข้าข้อมูลตีกลับ'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'ช่วงวันที่ไม่ถูกต้อง'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'ไม่มีแถวข้อมูล'; end if;
  delete from public.bc_return_daily where order_date between p_from and p_to;
  for r in select * from jsonb_array_elements(p_rows) loop
    d := (r ->> 'd')::date;
    if d is null or d < p_from or d > p_to then continue; end if;
    select id into e from public.employees where upper(emp_code) = upper(trim(r ->> 'emp_code'));
    if e is null then if not (r ->> 'emp_code') = any(miss) then miss := miss || (r ->> 'emp_code'); end if; continue; end if;
    insert into public.bc_return_daily (order_date, employee_id, sold_orders, sold_amount, returned_orders, returned_amount)
    values (d, e, greatest(coalesce((r ->> 'sold_orders')::int, 0), 0), coalesce((r ->> 'sold_amount')::numeric, 0),
            greatest(coalesce((r ->> 'returned_orders')::int, 0), 0), coalesce((r ->> 'returned_amount')::numeric, 0))
    on conflict (order_date, employee_id) do update set sold_orders = public.bc_return_daily.sold_orders + excluded.sold_orders,
      sold_amount = public.bc_return_daily.sold_amount + excluded.sold_amount, returned_orders = public.bc_return_daily.returned_orders + excluded.returned_orders,
      returned_amount = public.bc_return_daily.returned_amount + excluded.returned_amount, updated_at = now(), updated_by = auth.uid();
    ok := ok + 1;
  end loop;
  -- รวมเป็นรายเดือนลง bc_returns เฉพาะเดือนที่นำเข้า (ทั้งเดือนจากข้อมูลรายวันที่มีอยู่)
  select array_agg(distinct date_trunc('month', g)::date) into months from generate_series(p_from, p_to, interval '1 day') g;
  delete from public.bc_returns b where b.month = any(months)
    and exists (select 1 from public.bc_return_daily x where date_trunc('month', x.order_date)::date = b.month);
  insert into public.bc_returns (month, employee_id, orders, returned)
  select date_trunc('month', x.order_date)::date, x.employee_id, sum(x.sold_orders), sum(x.returned_orders)
  from public.bc_return_daily x where date_trunc('month', x.order_date)::date = any(months) group by 1, 2
  on conflict (month, employee_id) do update set orders = excluded.orders, returned = excluded.returned, updated_at = now();
  return jsonb_build_object('from', p_from, 'to', p_to, 'saved', ok, 'unknown', to_jsonb(miss));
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
    'days', coalesce((select jsonb_agg(jsonb_build_object('d', x.d, 'sold', x.so, 'sold_amt', x.sa, 'ret', x.ro, 'ret_amt', x.ra) order by x.d) from (
        select order_date d, sum(sold_orders) so, sum(sold_amount) sa, sum(returned_orders) ro, sum(returned_amount) ra
        from public.bc_return_daily where employee_id = any(emps) and order_date between f and p_to group by 1) x), '[]'::jsonb),
    'people', case when staff then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('employee_id', x.employee_id, 'nickname', coalesce(nullif(e.nickname, ''), e.emp_code), 'team', e.team,
        'sold', x.so, 'sold_amt', x.sa, 'ret', x.ro, 'ret_amt', x.ra)) from (
        select employee_id, sum(sold_orders) so, sum(sold_amount) sa, sum(returned_orders) ro, sum(returned_amount) ra
        from public.bc_return_daily where employee_id = any(emps) and order_date between p_from and p_to group by 1) x join public.employees e on e.id = x.employee_id), '[]'::jsonb) end,
    -- พนักงาน: ค่ากลางอัตราตีกลับของคนในทีมเดียวกัน (เฉพาะ % ไม่มียอดเงิน)
    'team_cmp', case when not staff then null else (
        with z as (select x.employee_id, sum(x.returned_orders)::numeric / sum(x.sold_orders) rt from public.bc_return_daily x join public.employees e on e.id = x.employee_id
                   where e.team = tm and x.order_date between p_from and p_to group by 1 having sum(x.sold_orders) > 0)
        select jsonb_build_object('n', count(*), 'rate', percentile_cont(0.5) within group (order by z.rt),
          -- สัดส่วนคนในทีมที่ตีกลับมากกว่าหรือเท่ากับเรา (ยิ่งสูงยิ่งดี)
          'better_than', case when (select rt from z where employee_id = me) is null then null else avg(case when z.rt >= (select rt from z where employee_id = me) then 1.0 else 0 end) end) from z) end
  );
end; $$;
grant execute on function public.returns_daily_import(date, date, jsonb), public.returns_daily_stats(date, date, text, uuid) to authenticated;
