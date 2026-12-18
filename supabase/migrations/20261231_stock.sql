-- ===== 2026-12-31 สต็อกสินค้า: นำเข้าไฟล์ SkuInventory (ระบบคลัง) แล้วจับคู่กับสินค้าในลีด =====
-- จับคู่: ลีดคอลัมน์ code = รหัสสินค้า (ตรงตัว) · สินค้าที่ทีม AB ขายได้ (abprod) จับคู่ด้วยชื่อสินค้าตรงตัว ถ้าหลาย SKU ใช้ตัวที่ใช้ได้มากที่สุด
-- สถานะ: หมด (ใช้ได้ <= 0) · ใกล้หมด (ใช้ได้ <= ระดับแจ้งเตือน/สต็อกปลอดภัย หรือขายได้อีกไม่ถึง N วัน ตั้งค่าได้) · พร้อมขาย
create table if not exists public.product_stock (
  sku text primary key,
  name text,
  image_url text,
  on_hand int,               -- สินค้าคงคลัง
  pending_orders int,        -- จำนวนออเดอร์ที่มีอยู่
  locked int,                -- จำนวนการล็อคสินค้า
  available int,             -- จำนวนที่ใช้ได้
  days_left numeric,         -- จำนวนวันที่สามารถขายได้
  sales_7 int, sales_30 int, sales_90 int,
  incoming int,              -- อยู่ระหว่างการจัดซื้อ
  safety_min int,            -- สต็อกความปลอดภัยน้อยสุด
  alert_level int,           -- ระดับสต็อกแจ้งเตือน
  category text,
  barcode text,
  in_latest boolean not null default true,   -- อยู่ในไฟล์ล่าสุดไหม
  updated_at timestamptz not null default now()
);
create index if not exists idx_product_stock_name on public.product_stock (lower(name));
create table if not exists public.stock_imports (
  id bigserial primary key, file_name text, rows int, at timestamptz not null default now(),
  by_user uuid default auth.uid()
);
alter table public.product_stock enable row level security;
alter table public.stock_imports enable row level security;
drop policy if exists product_stock_read on public.product_stock;
create policy product_stock_read on public.product_stock for select to authenticated using (public.is_active_user());
drop policy if exists stock_imports_read on public.stock_imports;
create policy stock_imports_read on public.stock_imports for select to authenticated using (public.is_active_user());
grant select on public.product_stock, public.stock_imports to authenticated;

create or replace function public._stock_status(s public.product_stock)
returns text language sql stable set search_path = public as $$
  select case when s.available is null then 'unknown'
              when s.available <= 0 then 'out'
              when s.available <= greatest(coalesce(s.alert_level, 0), coalesce(s.safety_min, 0))
                or (s.days_left is not null and s.days_left > 0 and s.days_left < coalesce((public._setting('stock') ->> 'low_days')::numeric, 7)) then 'low'
              else 'ok' end
$$;

create or replace function public._stock_json(s public.product_stock)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('sku', s.sku, 'name', s.name, 'image', s.image_url, 'available', s.available, 'on_hand', s.on_hand,
    'locked', s.locked, 'pending', s.pending_orders, 'days_left', s.days_left, 'sales_7', s.sales_7, 'sales_30', s.sales_30,
    'incoming', s.incoming, 'status', public._stock_status(s), 'in_latest', s.in_latest, 'updated_at', s.updated_at)
$$;

-- นำเข้า: ทั้งไฟล์คือภาพล่าสุดของคลัง · SKU ที่ไม่อยู่ในไฟล์ถูกทำเครื่องหมายว่าไม่อยู่ในไฟล์ล่าสุด (ไม่ลบ)
create or replace function public.stock_import(p_rows jsonb, p_file text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n int; ins int; t timestamptz := clock_timestamp();
begin
  if not (public.has_perm('manageLeads') or public.has_perm('manageSales') or public.has_perm('manageUsers')) then raise exception 'ไม่มีสิทธิ์นำเข้าสต็อก'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'ไม่มีแถวข้อมูล'; end if;
  select count(*) into ins from jsonb_array_elements(p_rows) r where not exists (select 1 from public.product_stock s where s.sku = trim(r ->> 'sku'));
  insert into public.product_stock as s (sku, name, image_url, on_hand, pending_orders, locked, available, days_left, sales_7, sales_30, sales_90, incoming, safety_min, alert_level, category, barcode, in_latest, updated_at)
  select distinct on (trim(r ->> 'sku')) trim(r ->> 'sku'), nullif(trim(r ->> 'name'), ''), nullif(trim(r ->> 'image'), ''),
    (r ->> 'on_hand')::int, (r ->> 'pending')::int, (r ->> 'locked')::int, (r ->> 'available')::int, (r ->> 'days_left')::numeric,
    (r ->> 'sales_7')::int, (r ->> 'sales_30')::int, (r ->> 'sales_90')::int, (r ->> 'incoming')::int, (r ->> 'safety_min')::int, (r ->> 'alert_level')::int,
    nullif(trim(r ->> 'category'), ''), nullif(trim(r ->> 'barcode'), ''), true, t
  from jsonb_array_elements(p_rows) r where coalesce(trim(r ->> 'sku'), '') <> ''
  on conflict (sku) do update set name = excluded.name, image_url = coalesce(excluded.image_url, s.image_url), on_hand = excluded.on_hand,
    pending_orders = excluded.pending_orders, locked = excluded.locked, available = excluded.available, days_left = excluded.days_left,
    sales_7 = excluded.sales_7, sales_30 = excluded.sales_30, sales_90 = excluded.sales_90, incoming = excluded.incoming,
    safety_min = excluded.safety_min, alert_level = excluded.alert_level, category = excluded.category, barcode = excluded.barcode, in_latest = true, updated_at = t;
  get diagnostics n = row_count;
  update public.product_stock set in_latest = false where updated_at < t and in_latest;
  insert into public.stock_imports (file_name, rows) values (p_file, n);
  return jsonb_build_object('rows', n, 'new', ins, 'not_in_file', (select count(*) from public.product_stock where not in_latest));
end; $$;

-- สต็อกของสินค้าตามรหัส/ชื่อ (ใช้ทั้งหน้าลีดของพนักงานและของหัวหน้า)
create or replace function public.stock_lookup(p_codes text[], p_names text[] default '{}')
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_active_user() and public.my_employee() is null then raise exception 'ไม่มีสิทธิ์'; end if;
  return jsonb_build_object(
    'codes', coalesce((select jsonb_object_agg(s.sku, public._stock_json(s)) from public.product_stock s where s.sku = any(coalesce(p_codes, '{}'))), '{}'::jsonb),
    'names', coalesce((select jsonb_object_agg(nm, j) from (
      select distinct on (lower(trim(s.name))) lower(trim(s.name)) nm, public._stock_json(s) j from public.product_stock s
      where lower(trim(s.name)) = any(select lower(trim(x)) from unnest(coalesce(p_names, '{}')) x)
      order by lower(trim(s.name)), s.in_latest desc, s.available desc nulls last) z), '{}'::jsonb),
    'updated_at', (select max(at) from public.stock_imports));
end; $$;

-- หน้าสถานะสต็อก: สินค้าที่อยู่ในลีด (เปิดอยู่) พร้อมจำนวนลีด + สต็อกทั้งหมด
create or replace function public.stock_overview()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if not public.is_active_user() and me is null then raise exception 'ไม่มีสิทธิ์'; end if;
  return jsonb_build_object(
    'updated_at', (select max(at) from public.stock_imports),
    'file', (select file_name from public.stock_imports order by id desc limit 1),
    'in_leads', coalesce((select jsonb_agg(jsonb_build_object('code', g.code, 'product', g.product, 'open_leads', g.open_leads, 'mine', g.mine, 'sold_30', g.sold_30,
        'stock', (select public._stock_json(s) from public.product_stock s where s.sku = g.code)) order by g.open_leads desc) from (
      select l.data ->> 'code' code, max(l.data ->> 'p') product,
        count(*) filter (where r.status = 'assigned' or r.id is null)::int open_leads,
        count(*) filter (where r.status = 'assigned' and r.employee_id = me)::int mine,
        count(*) filter (where r.outcome in (select label from public.lead_field_options where field_key = 'last' and coalesce((flags ->> 'needs_order')::boolean, false))
                           and r.closed_at > now() - interval '30 days')::int sold_30
      from public.leads l left join public.lead_rounds r on r.lead_id = l.id
      where coalesce(l.data ->> 'code', '') <> '' and (me is null or r.employee_id = me or public.is_active_user())
      group by 1) g where g.open_leads > 0 or g.sold_30 > 0), '[]'::jsonb),
    'all', coalesce((select jsonb_agg(public._stock_json(s) order by s.in_latest desc, s.available desc nulls last) from public.product_stock s), '[]'::jsonb));
end; $$;

revoke all on function public._stock_json(public.product_stock), public._stock_status(public.product_stock) from public, anon;
grant execute on function public.stock_import(jsonb, text), public.stock_lookup(text[], text[]), public.stock_overview() to authenticated;

-- ===== รายงานประจำวัน (Daily Report) แบบชีตเดิม: ข้อมูลจากลีด + เป้า + ตารางวันหยุด + Telesale performance =====
-- ลีดที่ถือ = รอบลีดที่อยู่ในมือ ณ วันนั้น · โทรแล้ว = มีการบันทึกผลวันนั้น · ติดต่อได้ = ผลที่ไม่ใช่ "ติดต่อไม่ได้" (ไม่รับสาย/ไม่มีสัญญาณ)
-- ออเดอร์/ยอด = ลีดที่บันทึกผลเป็นขายได้ในวันนั้น (ยอดจากลีด ไม่ใช่ยอด BC)
create or replace function public.daily_report(p_date date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_active_user() then raise exception 'ไม่มีสิทธิ์ดูรายงาน'; end if;
  return coalesce((select jsonb_agg(x order by x ->> 'team', x ->> 'emp_code') from (
    select jsonb_build_object('employee_id', e.id, 'emp_code', e.emp_code, 'nickname', e.nickname, 'team', e.team,
      'shift', ro.shift_code, 'leave', ro.leave_code, 'target', t.target,
      'held', lv.held, 'called', lv.called, 'contact', lv.contact, 'orders', lv.orders, 'amt', lv.amt,
      'answered', d.answered, 'talk_hours', d.talk_hours, 'tls_sales', d.sales, 'tls_orders', d.orders) x
    from public.employees e
    join public.employee_statuses st on st.name = e.status and st.is_active
    left join public.roster ro on ro.employee_id = e.id and ro.work_date = p_date
    left join public.daily_targets t on t.employee_id = e.id and t.work_date = p_date
    left join public.tls_daily d on d.employee_id = e.id and d.work_date = p_date
    left join lateral (
      with r as (
        select rr.id, rr.outcome, rr.data,
          (select ev.detail -> 'values' ->> 'last' from public.lead_events ev where ev.round_id = rr.id and ev.kind = 'update' and ev.detail -> 'values' ? 'last'
             and (ev.at at time zone 'Asia/Bangkok')::date = p_date order by ev.at desc limit 1) last_today
        from public.lead_rounds rr
        where rr.employee_id = e.id and rr.assigned_at is not null and (rr.assigned_at at time zone 'Asia/Bangkok')::date <= p_date
          and (rr.closed_at is null or (rr.closed_at at time zone 'Asia/Bangkok')::date >= p_date)
      ), o as (select label, flags from public.lead_field_options where field_key = 'last')
      select count(*)::int held, count(last_today)::int called,
        count(*) filter (where last_today is not null and not exists (select 1 from o where o.label = r.last_today and coalesce((o.flags ->> 'no_contact')::boolean, false)))::int contact,
        count(*) filter (where exists (select 1 from o where o.label = r.last_today and coalesce((o.flags ->> 'needs_order')::boolean, false)))::int orders,
        coalesce(sum(case when (r.data ->> 'amt') ~ '^-?[0-9]+(\.[0-9]+)?$' then (r.data ->> 'amt')::numeric end)
          filter (where exists (select 1 from o where o.label = r.last_today and coalesce((o.flags ->> 'needs_order')::boolean, false))), 0) amt
      from r) lv on true
    where e.team is not null) z), '[]'::jsonb);
end; $$;
grant execute on function public.daily_report(date) to authenticated;
