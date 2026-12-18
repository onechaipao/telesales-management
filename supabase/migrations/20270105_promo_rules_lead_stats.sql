-- ===== 2027-01-05 v1.31.0 โปรโมชั่นแบบมีกติกา (ใช้กับลีดไหน · เงื่อนไข · สิทธิ์ · ซ้อนโปร · จำกัดจำนวน) + แนะนำโปรตอนเปิดลีด + รายงานผลโปร
-- ===== + สถิติการจัดการลีดเชิงลึกแบบเรียลไทม์ (พนักงานดูของตัวเองเทียบทีม · หัวหน้าดูรายคน/ทั้งทีม) =====

-- ---------- 1) โปรโมชั่น: ชนิดใหม่ + กติกา ----------
-- kind: set = เซ็ตราคาเดียว · percent = ลด % · baht = ลดเป็นบาท · bxgy = ซื้อ X แถม Y · gift = ของแถม · tier = ราคาขั้นบันได (เช่น 2 ชิ้น 1,918) · promo = อื่นๆ (ข้อความ)
alter table public.promotions drop constraint if exists promotions_kind_check;
alter table public.promotions add constraint promotions_kind_check check (kind in ('set', 'promo', 'percent', 'baht', 'bxgy', 'gift', 'tier'));
alter table public.promotions add column if not exists code text;                          -- รหัสโปร (ฝ่ายบัญชี)
alter table public.promotions add column if not exists rules jsonb not null default '{}';  -- ใช้กับลีดไหนได้ (ทุกข้อที่ตั้งต้องผ่าน)
alter table public.promotions add column if not exists cond jsonb not null default '{}';   -- เงื่อนไขในออเดอร์ (ขั้นต่ำ สินค้าที่ร่วม)
alter table public.promotions add column if not exists benefit jsonb not null default '{}';-- ได้อะไร (ตามชนิด)
alter table public.promotions add column if not exists stackable boolean not null default false;  -- ใช้ร่วมกับโปรอื่นได้
alter table public.promotions add column if not exists priority int not null default 100;         -- น้อย = คิดก่อน / แนะนำก่อน
alter table public.promotions add column if not exists max_per_order int;   -- ใช้ซ้ำในออเดอร์เดียวได้กี่ชุด
alter table public.promotions add column if not exists quota int;           -- ใช้ได้ทั้งหมดกี่ออเดอร์
alter table public.promotions add column if not exists quota_per_emp int;   -- ต่อพนักงานกี่ออเดอร์

-- ออเดอร์: ใช้ได้หลายโปร + ส่วนลด + รายละเอียดสำหรับบัญชี
alter table public.lead_sales add column if not exists promo_ids uuid[] not null default '{}';
alter table public.lead_sales add column if not exists subtotal numeric;
alter table public.lead_sales add column if not exists discount numeric not null default 0;
alter table public.lead_sales add column if not exists promo_detail jsonb not null default '[]';   -- [{promo_id, name, code, discount, times}]
update public.lead_sales set promo_ids = array[promo_id] where promo_id is not null and promo_ids = '{}';
update public.lead_sales set subtotal = total where subtotal is null;
create index if not exists idx_lead_sales_emp on public.lead_sales(employee_id, created_at) where deleted_at is null;
create index if not exists idx_lead_sales_promos on public.lead_sales using gin (promo_ids);
create index if not exists idx_lead_events_round_at on public.lead_events(round_id, at);
create index if not exists idx_lead_events_upd_at on public.lead_events(at) where kind = 'update';

-- ข้อมูลลีดที่ใช้ตัดสินโปร (ทีม รอบ อายุลีด สินค้าเดิม หมวด คอลัมน์ทั้งหมด พนักงาน)
create or replace function public._promo_ctx(p_round uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('team', r.team, 'round_no', r.round_no, 'lead_kind', case when r.round_no <= 1 then 'new' else 'old' end,
    'age_days', case when l.order_date is not null then public._bkk_today() - l.order_date end,
    'code', l.data ->> 'code', 'product', l.data ->> 'p', 'price', l.data ->> 'pr',
    'category', (select s.category from public.product_stock s where s.sku = l.data ->> 'code'),
    'emp_code', (select e.emp_code from public.employees e where e.id = r.employee_id),
    'employee_id', r.employee_id, 'dow', extract(dow from public._bkk_today())::int, 'order_no', l.order_no,
    'fields', l.data || r.data)
  from public.lead_rounds r join public.leads l on l.id = r.lead_id where r.id = p_round
$$;

-- จับคู่ค่า: รายการ SKU/คำ รองรับ * ท้ายคำ (ขึ้นต้นด้วย)
create or replace function public._promo_like(p_val text, p_list jsonb)
returns boolean language sql immutable as $$
  select exists (select 1 from jsonb_array_elements_text(coalesce(p_list, '[]')) x
    where lower(coalesce(p_val, '')) = lower(trim(x)) or (right(trim(x), 1) = '*' and lower(coalesce(p_val, '')) like lower(left(trim(x), -1)) || '%'))
$$;

-- เหตุผลที่โปรนี้ใช้กับลีดนี้ไม่ได้ (ว่าง = ใช้ได้) · p_pay = ประเภทการขาย (ว่างได้)
create or replace function public._promo_check(p public.promotions, c jsonb, p_pay text default null)
returns text[] language plpgsql stable security definer set search_path = public as $$
declare r jsonb := coalesce(p.rules, '{}'); why text[] := '{}'; ok boolean; t date := public._bkk_today(); f jsonb; v text; want text; n int; used int;
begin
  if not p.active then why := array_append(why, ('ปิดใช้อยู่')::text); end if;
  if p.starts is not null and p.starts > t then why := array_append(why, (('เริ่ม ' || to_char(p.starts, 'DD/MM')))::text); end if;
  if p.ends is not null and p.ends < t then why := array_append(why, ('หมดเขตแล้ว')::text); end if;
  if jsonb_array_length(coalesce(r -> 'teams', '[]')) > 0 and not (r -> 'teams') ? coalesce(c ->> 'team', '') then
    why := array_append(why, (('เฉพาะทีม ' || (select string_agg(x, ', ') from jsonb_array_elements_text(r -> 'teams') x)))::text); end if;
  if coalesce(r ->> 'lead_kind', 'any') = 'new' and (c ->> 'lead_kind') <> 'new' then why := array_append(why, ('เฉพาะลีดใหม่ (รอบแรก)')::text); end if;
  if coalesce(r ->> 'lead_kind', 'any') = 'old' and (c ->> 'lead_kind') <> 'old' then why := array_append(why, ('เฉพาะลีดเก่า (โทรซ้ำ)')::text); end if;
  if nullif(r ->> 'round_min', '') is not null and (c ->> 'round_no')::int < (r ->> 'round_min')::int then why := array_append(why, (('ตั้งแต่รอบ ' || (r ->> 'round_min')))::text); end if;
  if nullif(r ->> 'round_max', '') is not null and (c ->> 'round_no')::int > (r ->> 'round_max')::int then why := array_append(why, (('ไม่เกินรอบ ' || (r ->> 'round_max')))::text); end if;
  if nullif(r ->> 'age_min', '') is not null and coalesce((c ->> 'age_days')::int, -1) < (r ->> 'age_min')::int then why := array_append(why, (('ลีดอายุอย่างน้อย ' || (r ->> 'age_min') || ' วัน'))::text); end if;
  if nullif(r ->> 'age_max', '') is not null and coalesce((c ->> 'age_days')::int, 1000000) > (r ->> 'age_max')::int then why := array_append(why, (('ลีดอายุไม่เกิน ' || (r ->> 'age_max') || ' วัน'))::text); end if;
  if jsonb_array_length(coalesce(r -> 'lead_skus', '[]')) > 0 and not public._promo_like(c ->> 'code', r -> 'lead_skus') then why := array_append(why, ('สินค้าเดิมของลูกค้าไม่ตรง')::text); end if;
  if jsonb_array_length(coalesce(r -> 'lead_categories', '[]')) > 0 and not public._promo_like(c ->> 'category', r -> 'lead_categories') then why := array_append(why, ('หมวดสินค้าเดิมไม่ตรง')::text); end if;
  if jsonb_array_length(coalesce(r -> 'employees', '[]')) > 0 and not public._promo_like(c ->> 'emp_code', r -> 'employees') then why := array_append(why, ('เฉพาะพนักงานที่กำหนด')::text); end if;
  if jsonb_array_length(coalesce(r -> 'dows', '[]')) > 0 and not (r -> 'dows') @> to_jsonb((c ->> 'dow')::int) then why := array_append(why, ('ไม่ใช่วันที่ร่วมโปร')::text); end if;
  if p_pay is not null and p_pay <> '' and jsonb_array_length(coalesce(r -> 'pay_types', '[]')) > 0 and not (r -> 'pay_types') ? p_pay then why := array_append(why, (('เฉพาะ ' || (select string_agg(x, ', ') from jsonb_array_elements_text(r -> 'pay_types') x)))::text); end if;
  for f in select * from jsonb_array_elements(coalesce(r -> 'fields', '[]')) loop
    v := coalesce(c -> 'fields' ->> (f ->> 'key'), ''); want := coalesce(f ->> 'value', '');
    ok := case f ->> 'op'
      when 'eq' then lower(v) = lower(want)
      when 'neq' then lower(v) <> lower(want)
      when 'in' then lower(v) = any (select lower(trim(x)) from unnest(string_to_array(want, ',')) x)
      when 'contains' then position(lower(want) in lower(v)) > 0
      when 'empty' then v = ''
      when 'notempty' then v <> ''
      when 'gte' then case when v ~ '^-?[0-9.]+$' and want ~ '^-?[0-9.]+$' then v::numeric >= want::numeric else v >= want end
      when 'lte' then case when v ~ '^-?[0-9.]+$' and want ~ '^-?[0-9.]+$' then v::numeric <= want::numeric else v <> '' and v <= want end
      else true end;
    if not coalesce(ok, false) then
      why := array_append(why, (coalesce(nullif(f ->> 'label', ''), (select fl.label from public.lead_fields fl where fl.key = f ->> 'key'), f ->> 'key') || ' ไม่ตรงเงื่อนไข')::text);
    end if;
  end loop;
  if p.quota is not null then
    select count(*) into used from public.lead_sales s where s.deleted_at is null and p.id = any(s.promo_ids);
    if used >= p.quota then why := array_append(why, ('ครบจำนวนสิทธิ์แล้ว')::text); end if;
  end if;
  if p.quota_per_emp is not null and c ->> 'employee_id' is not null then
    select count(*) into used from public.lead_sales s where s.deleted_at is null and p.id = any(s.promo_ids) and s.employee_id = (c ->> 'employee_id')::uuid;
    if used >= p.quota_per_emp then why := array_append(why, ('คุณใช้ครบสิทธิ์แล้ว')::text); end if;
  end if;
  return why;
end; $$;

-- บันทึกโปร (เพิ่มฟิลด์ใหม่ทั้งหมด)
create or replace function public.promo_save(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid := nullif(p ->> 'id', '')::uuid; k text := coalesce(nullif(p ->> 'kind', ''), 'set'); b jsonb := coalesce(p -> 'benefit', '{}'); old jsonb;
begin
  if not public._can_manage_sales_setup() then raise exception 'ไม่มีสิทธิ์จัดการโปรโมชั่น'; end if;
  if length(trim(coalesce(p ->> 'name', ''))) = 0 then raise exception 'ใส่ชื่อโปรโมชั่น'; end if;
  if k = 'set' and jsonb_array_length(coalesce(p -> 'items', '[]')) < 2 then raise exception 'เซ็ตต้องมีสินค้าอย่างน้อย 2 รายการ'; end if;
  if k = 'percent' and not coalesce((b ->> 'pct')::numeric between 0.01 and 100, false) then raise exception 'ใส่เปอร์เซ็นต์ส่วนลด 0–100'; end if;
  if k = 'baht' and not coalesce((b ->> 'amount')::numeric > 0, false) then raise exception 'ใส่จำนวนเงินที่ลด'; end if;
  if k = 'bxgy' and not (coalesce((b ->> 'buy')::int, 0) >= 1 and coalesce((b ->> 'get')::int, 0) >= 1) then raise exception 'ใส่จำนวนที่ซื้อและที่แถม'; end if;
  if k = 'gift' and jsonb_array_length(coalesce(b -> 'gifts', '[]')) < 1 then raise exception 'เลือกของแถมอย่างน้อย 1 รายการ'; end if;
  if k = 'tier' and jsonb_array_length(coalesce(b -> 'tiers', '[]')) < 1 then raise exception 'ใส่ราคาขั้นบันไดอย่างน้อย 1 ขั้น'; end if;
  if nullif(p ->> 'starts', '') is not null and nullif(p ->> 'ends', '') is not null and (p ->> 'ends')::date < (p ->> 'starts')::date then raise exception 'วันสิ้นสุดต้องไม่ก่อนวันเริ่ม'; end if;
  if v_id is null then
    insert into public.promotions (name, kind, code, description, price, items, starts, ends, active, rules, cond, benefit, stackable, priority, max_per_order, quota, quota_per_emp)
    values (trim(p ->> 'name'), k, nullif(trim(coalesce(p ->> 'code', '')), ''), nullif(trim(coalesce(p ->> 'description', '')), ''), nullif(p ->> 'price', '')::numeric,
      coalesce(p -> 'items', '[]'), nullif(p ->> 'starts', '')::date, nullif(p ->> 'ends', '')::date, coalesce((p ->> 'active')::boolean, true),
      coalesce(p -> 'rules', '{}'), coalesce(p -> 'cond', '{}'), b, coalesce((p ->> 'stackable')::boolean, false), coalesce(nullif(p ->> 'priority', '')::int, 100),
      nullif(p ->> 'max_per_order', '')::int, nullif(p ->> 'quota', '')::int, nullif(p ->> 'quota_per_emp', '')::int)
    returning id into v_id;
  else
    select to_jsonb(x) into old from public.promotions x where x.id = v_id;
    if old is null then raise exception 'ไม่พบโปรโมชั่นนี้'; end if;
    update public.promotions set name = trim(p ->> 'name'), kind = k, code = nullif(trim(coalesce(p ->> 'code', '')), ''),
      description = nullif(trim(coalesce(p ->> 'description', '')), ''), price = nullif(p ->> 'price', '')::numeric, items = coalesce(p -> 'items', items),
      starts = nullif(p ->> 'starts', '')::date, ends = nullif(p ->> 'ends', '')::date, active = coalesce((p ->> 'active')::boolean, active),
      rules = coalesce(p -> 'rules', rules), cond = coalesce(p -> 'cond', cond), benefit = coalesce(p -> 'benefit', benefit),
      stackable = coalesce((p ->> 'stackable')::boolean, stackable), priority = coalesce(nullif(p ->> 'priority', '')::int, priority),
      max_per_order = nullif(p ->> 'max_per_order', '')::int, quota = nullif(p ->> 'quota', '')::int, quota_per_emp = nullif(p ->> 'quota_per_emp', '')::int,
      updated_at = now() where id = v_id;
  end if;
  insert into public.lead_config_log (kind, ref, before, after) values ('promo', v_id::text, old, p);
  return v_id;
end; $$;

-- ลบโปร (ถ้ามีออเดอร์ใช้แล้ว = ปิดใช้แทน เพื่อให้รายงานย้อนหลังยังอ่านได้)
create or replace function public.promo_delete(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
begin
  if not public._can_manage_sales_setup() then raise exception 'ไม่มีสิทธิ์จัดการโปรโมชั่น'; end if;
  if exists (select 1 from public.lead_sales s where p_id = any(s.promo_ids) or s.promo_id = p_id) then
    update public.promotions set active = false, updated_at = now() where id = p_id; return 'closed';
  end if;
  delete from public.promotions where id = p_id; return 'deleted';
end; $$;

-- รายการโปร: เพิ่มจำนวนที่ใช้ไปแล้ว
create or replace function public.promo_list(p_all boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t date := public._bkk_today();
begin
  if not public.is_active_user() and public.my_employee() is null then raise exception 'ไม่มีสิทธิ์'; end if;
  return coalesce((select jsonb_agg(to_jsonb(p) || jsonb_build_object('live', p.active and (p.starts is null or p.starts <= t) and (p.ends is null or p.ends >= t),
      'used', (select count(*) from public.lead_sales s where s.deleted_at is null and p.id = any(s.promo_ids)))
    order by p.active desc, p.priority, p.name) from public.promotions p
    where (p_all and public._can_manage_sales_setup()) or (p.active and (p.starts is null or p.starts <= t) and (p.ends is null or p.ends >= t))), '[]'::jsonb);
end; $$;

-- แนะนำโปรตอนเปิดลีด: ทุกโปรที่เปิดอยู่ + ใช้กับลีดนี้ได้ไหม (เหตุผล) + ตรงสินค้าเดิมของลูกค้าไหม + สต็อกของสินค้าในโปร
create or replace function public.promo_for_round(p_round uuid, p_pay text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r public.lead_rounds; c jsonb; t date := public._bkk_today();
begin
  select * into r from public.lead_rounds where id = p_round;
  if r.id is null or not (r.employee_id = public.my_employee() or public.is_active_user()) then raise exception 'ไม่มีสิทธิ์ดูลีดนี้'; end if;
  c := public._promo_ctx(p_round);
  return jsonb_build_object('ctx', c - 'fields', 'promos', coalesce((select jsonb_agg(x order by (x ->> 'fits')::boolean desc, (x ->> 'match')::int desc, (x ->> 'priority')::int, x ->> 'name') from (
    select to_jsonb(p) || jsonb_build_object('why_not', to_jsonb(w.why), 'fits', cardinality(w.why) = 0,
      -- ตรงสินค้าเดิม 2 · หมวดเดียวกัน 1 · ไม่เกี่ยว 0 (ใช้จัดลำดับแนะนำ)
      'match', case when exists (select 1 from jsonb_array_elements(p.items) i where lower(i ->> 'sku') = lower(coalesce(c ->> 'code', ''))) or public._promo_like(c ->> 'code', p.rules -> 'lead_skus') then 2
                    when c ->> 'category' is not null and exists (select 1 from jsonb_array_elements(p.items) i join public.product_stock s on s.sku = i ->> 'sku' where s.category = c ->> 'category') then 1 else 0 end,
      'stock', coalesce((select jsonb_agg(public._stock_json(s)) from public.product_stock s
        where s.sku in (select i ->> 'sku' from jsonb_array_elements(p.items || coalesce(p.benefit -> 'gifts', '[]')) i)), '[]'::jsonb)) x
    from public.promotions p cross join lateral (select public._promo_check(p, c, p_pay) why) w
    where p.active and (p.ends is null or p.ends >= t)) z), '[]'::jsonb));
end; $$;

-- ---------- 2) บันทึกออเดอร์: หลายโปร + ส่วนลด + ของแถม · ตรวจสิทธิ์โปรที่ฝั่งเซิร์ฟเวอร์ ----------
-- ข้อความ: ประเภท/รหัส ชื่อ/[Set ชื่อ/]SKU/ชื่อ/จำนวน.../[แถม/SKU/ชื่อ/จำนวน]/[โปร รหัสหรือชื่อ -฿ส่วนลด]/จาก<ออเดอร์เดิม>/฿ยอดสุทธิ
create or replace function public._sale_note2(p_pay text, p_emp uuid, p_detail jsonb, p_items jsonb, p_from text, p_total numeric)
returns text language sql stable set search_path = public as $$
  select concat_ws('/', p_pay,
    (select e.emp_code || ' ' || coalesce(e.nickname, '') from public.employees e where e.id = p_emp),
    (select string_agg('Set ' || p.name, '/') from public.promotions p where p.kind = 'set' and p.id in (select (d ->> 'promo_id')::uuid from jsonb_array_elements(p_detail) d)),
    (select string_agg(concat_ws('/', i ->> 'sku', i ->> 'name', i ->> 'qty'), '/' order by o) from jsonb_array_elements(p_items) with ordinality x(i, o) where not coalesce((i ->> 'gift')::boolean, false)),
    (select string_agg(concat_ws('/', 'แถม', i ->> 'sku', i ->> 'name', i ->> 'qty'), '/' order by o) from jsonb_array_elements(p_items) with ordinality x(i, o) where coalesce((i ->> 'gift')::boolean, false)),
    (select string_agg('โปร ' || coalesce(nullif(d ->> 'code', ''), d ->> 'name') || case when coalesce((d ->> 'discount')::numeric, 0) > 0 then ' -฿' || trim(to_char((d ->> 'discount')::numeric, 'FM999G999G990D00')) else '' end, '/' order by o)
       from jsonb_array_elements(p_detail) with ordinality x(d, o) where p_detail is not null and not exists (select 1 from public.promotions p where p.id = (d ->> 'promo_id')::uuid and p.kind = 'set' and coalesce((d ->> 'discount')::numeric, 0) = 0)),
    'จาก' || p_from,
    '฿' || trim(to_char(p_total, 'FM999G999G990D00')))
$$;

create or replace function public.lead_sale_save(p_round uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.lead_rounds := public._sale_round_check(p_round); v_id uuid := nullif(p ->> 'id', '')::uuid; v_items jsonb; sub numeric; disc numeric := 0; tot numeric; note text;
  ord text := trim(coalesce(p ->> 'jst_order', '')); pay text := p ->> 'pay_type'; prev public.lead_sales; orig text; c jsonb;
  ids uuid[] := '{}'; det jsonb := '[]'; d jsonb; pr public.promotions; why text[]; n_solo int := 0; n int := 0;
begin
  if ord = '' then raise exception 'ใส่เลขออเดอร์จากระบบ JST'; end if;
  if not exists (select 1 from public.lead_field_options where field_key = 'last' and label = pay and coalesce((flags ->> 'needs_order')::boolean, false)) then raise exception 'เลือกประเภทการขาย (ขายได้-…)'; end if;
  if exists (select 1 from public.lead_sales where jst_order = ord and deleted_at is null and id is distinct from v_id) then raise exception 'เลขออเดอร์ JST % ถูกบันทึกไปแล้ว', ord; end if;
  select jsonb_agg(jsonb_build_object('sku', trim(i ->> 'sku'), 'name', trim(coalesce(i ->> 'name', '')), 'qty', (i ->> 'qty')::numeric, 'price', (i ->> 'price')::numeric)
      || case when coalesce((i ->> 'gift')::boolean, false) then jsonb_build_object('gift', true, 'promo_id', i ->> 'promo_id') else '{}'::jsonb end order by o)
    into v_items from jsonb_array_elements(coalesce(p -> 'items', '[]')) with ordinality x(i, o) where coalesce(trim(i ->> 'sku'), '') <> '';
  if v_items is null or not exists (select 1 from jsonb_array_elements(v_items) i where not coalesce((i ->> 'gift')::boolean, false)) then raise exception 'เพิ่มสินค้าอย่างน้อย 1 รายการ'; end if;
  if exists (select 1 from jsonb_array_elements(v_items) i where coalesce((i ->> 'qty')::numeric, 0) <= 0) then raise exception 'จำนวนต้องมากกว่า 0'; end if;
  if exists (select 1 from jsonb_array_elements(v_items) i where (i ->> 'price') is null or (i ->> 'price')::numeric < 0) then raise exception 'ใส่ราคาที่ขายของทุกรายการ'; end if;
  sub := (select sum((i ->> 'qty')::numeric * (i ->> 'price')::numeric) from jsonb_array_elements(v_items) i);
  -- โปร: รับได้ทั้ง promo_detail (หลายโปร) และ promo_id แบบเดิม
  c := public._promo_ctx(r.id);
  for d in select * from jsonb_array_elements(coalesce(nullif(p -> 'promo_detail', 'null'::jsonb),
      case when nullif(p ->> 'promo_id', '') is not null then jsonb_build_array(jsonb_build_object('promo_id', p ->> 'promo_id', 'discount', 0)) else '[]'::jsonb end)) loop
    select * into pr from public.promotions where id = (d ->> 'promo_id')::uuid;
    if pr.id is null then raise exception 'ไม่พบโปรโมชั่นที่เลือก'; end if;
    if pr.id = any(ids) then continue; end if;
    -- แก้ออเดอร์เดิมที่ใช้โปรนี้อยู่แล้ว: ไม่นับสิทธิ์ซ้ำ
    why := public._promo_check(pr, c, pay);
    if v_id is not null and exists (select 1 from public.lead_sales s where s.id = v_id and pr.id = any(s.promo_ids)) then
      why := array(select x from unnest(why) x where x not in ('ครบจำนวนสิทธิ์แล้ว', 'คุณใช้ครบสิทธิ์แล้ว'));
    end if;
    if cardinality(why) > 0 then raise exception 'ใช้โปร "%" กับลีดนี้ไม่ได้: %', pr.name, array_to_string(why, ', '); end if;
    if coalesce((d ->> 'discount')::numeric, 0) < 0 then raise exception 'ส่วนลดติดลบไม่ได้'; end if;
    ids := ids || pr.id; n := n + 1; if not pr.stackable then n_solo := n_solo + 1; end if;
    disc := disc + coalesce((d ->> 'discount')::numeric, 0);
    det := det || jsonb_build_object('promo_id', pr.id, 'name', pr.name, 'code', pr.code, 'kind', pr.kind, 'discount', round(coalesce((d ->> 'discount')::numeric, 0), 2), 'times', coalesce((d ->> 'times')::int, 1));
  end loop;
  if n > 1 and n_solo > 0 then raise exception 'มีโปรที่ใช้ร่วมกับโปรอื่นไม่ได้ เลือกได้โปรเดียว'; end if;
  disc := round(disc, 2);
  if disc > sub then raise exception 'ส่วนลดรวมมากกว่ายอดสินค้า'; end if;
  tot := sub - disc;
  select l.order_no into orig from public.leads l where l.id = r.lead_id;
  note := public._sale_note2(pay, coalesce(r.employee_id, public.my_employee()), det, v_items, orig, tot);
  if v_id is null then
    insert into public.lead_sales (round_id, lead_id, employee_id, jst_order, pay_type, promo_id, promo_ids, promo_detail, items, subtotal, discount, total, note_text)
    values (r.id, r.lead_id, r.employee_id, ord, pay, ids[1], ids, det, v_items, sub, disc, tot, note) returning id into v_id;
    insert into public.lead_events (lead_id, round_id, kind, detail) values (r.lead_id, r.id, 'sale_add', jsonb_build_object('sale', v_id, 'jst_order', ord, 'total', tot, 'note', note));
  else
    select * into prev from public.lead_sales where id = v_id and round_id = r.id and deleted_at is null;
    if prev.id is null then raise exception 'ไม่พบออเดอร์นี้'; end if;
    update public.lead_sales set jst_order = ord, pay_type = pay, promo_id = ids[1], promo_ids = ids, promo_detail = det, items = v_items, subtotal = sub, discount = disc,
      total = tot, note_text = note, updated_at = now() where id = v_id;
    insert into public.lead_events (lead_id, round_id, kind, detail) values (r.lead_id, r.id, 'sale_edit',
      jsonb_build_object('sale', v_id, 'jst_order', ord, 'total', tot, 'note', note, 'before', jsonb_build_object('jst_order', prev.jst_order, 'total', prev.total, 'note', prev.note_text)));
  end if;
  perform public._sale_sync_round(r.id);
  return jsonb_build_object('id', v_id, 'note', note, 'total', tot, 'subtotal', sub, 'discount', disc);
end; $$;

create or replace function public.lead_sales_of(p_round uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r public.lead_rounds;
begin
  select * into r from public.lead_rounds where id = p_round;
  if r.id is null or not (r.employee_id = public.my_employee() or public.is_active_user()) then raise exception 'ไม่มีสิทธิ์ดูลีดนี้'; end if;
  return coalesce((select jsonb_agg(to_jsonb(s) - 'deleted_at' || jsonb_build_object(
      'promo_name', (select string_agg(p.name, ' + ') from public.promotions p where p.id = any(s.promo_ids)),
      'by', (select coalesce(nullif(display_name, ''), email) from public.profiles where id = s.created_by)) order by s.created_at)
    from public.lead_sales s where s.round_id = p_round and s.deleted_at is null), '[]'::jsonb);
end; $$;

-- ---------- 3) รายงานผลโปร: แถวละออเดอร์ (ทุกออเดอร์ในช่วง ใช้โปรหรือไม่ก็ได้) ให้หน้าจอจัดกลุ่มเองได้ทุกแบบ ----------
create or replace function public.promo_report(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (public._can_manage_sales_setup() or public._lead_internal()) then raise exception 'ไม่มีสิทธิ์ดูรายงานโปรโมชั่น'; end if;
  return coalesce((select jsonb_agg(x order by x ->> 'at') from (
    select jsonb_build_object('at', s.created_at, 'day', (s.created_at at time zone 'Asia/Bangkok')::date, 'jst_order', s.jst_order, 'pay_type', s.pay_type,
      'employee_id', s.employee_id, 'emp_code', e.emp_code, 'nickname', e.nickname, 'team', coalesce(r.team, e.team), 'round_no', r.round_no,
      'promo_ids', to_jsonb(s.promo_ids), 'promo_detail', s.promo_detail,
      'units', (select coalesce(sum((i ->> 'qty')::numeric), 0) from jsonb_array_elements(s.items) i where not coalesce((i ->> 'gift')::boolean, false)),
      'gift_units', (select coalesce(sum((i ->> 'qty')::numeric), 0) from jsonb_array_elements(s.items) i where coalesce((i ->> 'gift')::boolean, false)),
      'subtotal', coalesce(s.subtotal, s.total), 'discount', s.discount, 'total', s.total) x
    from public.lead_sales s left join public.employees e on e.id = s.employee_id left join public.lead_rounds r on r.id = s.round_id
    where s.deleted_at is null and (s.created_at at time zone 'Asia/Bangkok')::date between p_from and p_to
    limit 50000) z), '[]'::jsonb);
end; $$;

-- ---------- 4) สถิติการจัดการลีดเชิงลึก ----------
-- "การโทร" = บันทึกผลการโทร 1 ครั้ง (event update ที่มีค่า last) · ติดต่อได้ = ผลที่ไม่ใช่ no_contact · ขาย = ผล needs_order
create or replace function public._lead_calls(p_emps uuid[], p_from timestamptz, p_to timestamptz)
returns table (round_id uuid, employee_id uuid, at timestamptz, outcome text, contact boolean, sold boolean)
language sql stable security definer set search_path = public as $$
  select ev.round_id, r.employee_id, ev.at, ev.detail -> 'values' ->> 'last',
    not coalesce((o.flags ->> 'no_contact')::boolean, false), coalesce((o.flags ->> 'needs_order')::boolean, false)
  from public.lead_events ev join public.lead_rounds r on r.id = ev.round_id
  left join public.lead_field_options o on o.field_key = 'last' and o.label = ev.detail -> 'values' ->> 'last'
  where ev.kind = 'update' and coalesce(ev.detail -> 'values' ->> 'last', '') <> ''
    and r.employee_id = any(p_emps) and ev.at >= p_from and ev.at < p_to
$$;

-- ตัวเลขรายคน (ไม่มีรายละเอียด) · p_emps หลายคนได้ · คืน {employee_id: {...}}
create or replace function public._lead_stats(p_emps uuid[], p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t0 timestamptz := (p_from::timestamp at time zone 'Asia/Bangkok'); t1 timestamptz := ((p_to + 1)::timestamp at time zone 'Asia/Bangkok');
  today date := public._bkk_today(); tt timestamptz := (public._bkk_today()::timestamp at time zone 'Asia/Bangkok'); res jsonb;
begin
  with calls as (select * from public._lead_calls(p_emps, t0, t1)),
  gaps as (select c.employee_id, extract(epoch from c.at - lag(c.at) over (partition by c.round_id order by c.at)) / 3600.0 h from calls c),
  coh as (select r.id, r.employee_id, r.assigned_at, r.status,
      (select min(ev.at) from public.lead_events ev where ev.round_id = r.id and ev.kind = 'update' and coalesce(ev.detail -> 'values' ->> 'last', '') <> '') first_at,
      (select count(*) from public.lead_events ev where ev.round_id = r.id and ev.kind = 'update' and coalesce(ev.detail -> 'values' ->> 'last', '') <> '') n_calls,
      exists (select 1 from public.lead_events ev join public.lead_field_options o on o.field_key = 'last' and o.label = ev.detail -> 'values' ->> 'last'
        where ev.round_id = r.id and ev.kind = 'update' and not coalesce((o.flags ->> 'no_contact')::boolean, false)) contacted,
      exists (select 1 from public.lead_sales s where s.round_id = r.id and s.deleted_at is null) sold
    from public.lead_rounds r where r.employee_id = any(p_emps) and r.assigned_at >= t0 and r.assigned_at < t1),
  held as (select r.id, r.employee_id, r.assigned_at, r.data,
      exists (select 1 from public.lead_events ev where ev.round_id = r.id and ev.kind = 'update' and coalesce(ev.detail -> 'values' ->> 'last', '') <> '') touched
    from public.lead_rounds r where r.employee_id = any(p_emps) and r.status = 'assigned'),
  sales as (select s.employee_id, s.round_id, s.created_at, s.total, s.discount, cardinality(s.promo_ids) > 0 promo,
      (select coalesce(sum((i ->> 'qty')::numeric), 0) from jsonb_array_elements(s.items) i where not coalesce((i ->> 'gift')::boolean, false)) units
    from public.lead_sales s where s.deleted_at is null and s.employee_id = any(p_emps) and s.created_at >= least(t0, tt) and s.created_at < greatest(t1, tt + interval '1 day')),
  cbs as (select r.employee_id, (r.data ->> 'cb')::date cb,
      exists (select 1 from public.lead_events ev where ev.round_id = r.id and ev.kind = 'update' and coalesce(ev.detail -> 'values' ->> 'last', '') <> ''
        and (ev.at at time zone 'Asia/Bangkok')::date between (r.data ->> 'cb')::date and (r.data ->> 'cb')::date + 1) kept
    from public.lead_rounds r where r.employee_id = any(p_emps) and (r.data ->> 'cb') ~ '^\d{4}-\d{2}-\d{2}$'
      and (r.data ->> 'cb')::date between p_from and least(p_to, today - 1)),
  per as (
    select e.id emp,
      -- ตอนนี้
      (select count(*) from held h where h.employee_id = e.id) held,
      (select count(*) from held h where h.employee_id = e.id and not h.touched) untouched,
      (select count(*) from held h where h.employee_id = e.id and not h.touched and h.assigned_at < now() - interval '2 days') untouched_2d,
      (select count(*) from held h where h.employee_id = e.id and (h.data ->> 'cb') ~ '^\d{4}-\d{2}-\d{2}$' and (h.data ->> 'cb')::date = today) cb_today,
      (select count(*) from held h where h.employee_id = e.id and (h.data ->> 'cb') ~ '^\d{4}-\d{2}-\d{2}$' and (h.data ->> 'cb')::date < today) cb_overdue,
      (select round(extract(epoch from now() - min(h.assigned_at)) / 3600.0, 1) from held h where h.employee_id = e.id and not h.touched) oldest_untouched_h,
      (select count(*) from public._lead_calls(array[e.id], tt, tt + interval '1 day')) calls_today,
      (select count(*) filter (where x.contact) from public._lead_calls(array[e.id], tt, tt + interval '1 day') x) contacts_today,
      (select count(distinct x.round_id) from public._lead_calls(array[e.id], tt, tt + interval '1 day') x) leads_called_today,
      (select count(*) from sales s where s.employee_id = e.id and s.created_at >= tt) orders_today,
      (select coalesce(sum(s.total), 0) from sales s where s.employee_id = e.id and s.created_at >= tt) sales_today,
      (select max(c.at) from public._lead_calls(array[e.id], tt, tt + interval '1 day') c) last_call_at,
      -- ช่วงที่เลือก
      (select count(distinct (c.at at time zone 'Asia/Bangkok')::date) from calls c where c.employee_id = e.id) days,
      (select count(*) from calls c where c.employee_id = e.id) calls,
      (select count(distinct c.round_id) from calls c where c.employee_id = e.id) leads_called,
      (select count(*) from calls c where c.employee_id = e.id and c.contact) contacts,
      (select count(distinct c.round_id) from calls c where c.employee_id = e.id and c.contact) leads_contacted,
      (select count(*) from sales s where s.employee_id = e.id and s.created_at >= t0 and s.created_at < t1) orders,
      (select count(distinct s.round_id) from sales s where s.employee_id = e.id and s.created_at >= t0 and s.created_at < t1) leads_sold,
      (select count(*) from sales s where s.employee_id = e.id and s.created_at >= t0 and s.created_at < t1 and s.promo) promo_orders,
      (select coalesce(sum(s.units), 0) from sales s where s.employee_id = e.id and s.created_at >= t0 and s.created_at < t1) units,
      (select coalesce(sum(s.total), 0) from sales s where s.employee_id = e.id and s.created_at >= t0 and s.created_at < t1) sales,
      (select coalesce(sum(s.discount), 0) from sales s where s.employee_id = e.id and s.created_at >= t0 and s.created_at < t1) discount,
      -- กลุ่มลีดที่ได้รับในช่วงนี้ (ติดตามถึงตอนนี้)
      (select count(*) from coh where coh.employee_id = e.id) assigned,
      (select count(*) from coh where coh.employee_id = e.id and coh.first_at is not null) c_called,
      (select count(*) from coh where coh.employee_id = e.id and coh.contacted) c_contacted,
      (select count(*) from coh where coh.employee_id = e.id and coh.sold) c_sold,
      (select percentile_cont(0.5) within group (order by extract(epoch from coh.first_at - coh.assigned_at) / 60.0) from coh where coh.employee_id = e.id and coh.first_at is not null) fc_med_min,
      (select round(100.0 * count(*) filter (where coh.first_at - coh.assigned_at <= interval '1 hour') / nullif(count(*), 0), 1) from coh where coh.employee_id = e.id and coh.first_at is not null) fc_1h_pct,
      (select round(100.0 * count(*) filter (where (coh.first_at at time zone 'Asia/Bangkok')::date = (coh.assigned_at at time zone 'Asia/Bangkok')::date) / nullif(count(*), 0), 1) from coh where coh.employee_id = e.id and coh.first_at is not null) fc_sameday_pct,
      (select round(avg(coh.n_calls), 2) from coh where coh.employee_id = e.id and coh.n_calls > 0) attempts,
      (select percentile_cont(0.5) within group (order by g.h) from gaps g where g.employee_id = e.id and g.h is not null) recall_gap_h,
      (select count(*) from cbs where cbs.employee_id = e.id) cb_due,
      (select count(*) from cbs where cbs.employee_id = e.id and cbs.kept) cb_kept,
      (select round(100.0 * b.returned / nullif(b.orders, 0), 2) from public.bc_returns b where b.employee_id = e.id and b.month <= p_to order by b.month desc limit 1) return_rate
    from unnest(p_emps) e(id))
  select coalesce(jsonb_object_agg(per.emp, to_jsonb(per) - 'emp' || jsonb_build_object(
      'contact_rate', round(100.0 * per.contacts / nullif(per.calls, 0), 1),
      'conv', round(100.0 * least(per.leads_sold, per.leads_contacted) / nullif(per.leads_contacted, 0), 1),
      'close_rate', round(100.0 * per.c_sold / nullif(per.assigned, 0), 1),
      'call_cover', round(100.0 * per.c_called / nullif(per.assigned, 0), 1),
      'calls_per_day', round(per.calls::numeric / nullif(per.days, 0), 1),
      'orders_per_day', round(per.orders::numeric / nullif(per.days, 0), 2),
      'aov', round(per.sales / nullif(per.orders, 0), 0),
      'upt', round(per.units / nullif(per.orders, 0), 2),
      'promo_share', round(100.0 * per.promo_orders / nullif(per.orders, 0), 1),
      'cb_kept_pct', round(100.0 * per.cb_kept / nullif(per.cb_due, 0), 1),
      'fc_med_min', round(per.fc_med_min::numeric, 0), 'recall_gap_h', round(per.recall_gap_h::numeric, 1))), '{}'::jsonb) into res from per;
  return res;
end; $$;

-- รายละเอียดของคนเดียว: ผลการโทร รายชั่วโมง รายวัน สินค้า โปร อายุลีดในมือ เวลาโทรแรก ลีดที่ยังไม่โทร นัดเลย
create or replace function public._lead_detail(p_emp uuid, p_from date, p_to date, p_baht boolean)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t0 timestamptz := (p_from::timestamp at time zone 'Asia/Bangkok'); t1 timestamptz := ((p_to + 1)::timestamp at time zone 'Asia/Bangkok'); today date := public._bkk_today();
begin
  return (with calls as (select * from public._lead_calls(array[p_emp], t0, t1)),
  sales as (select s.* from public.lead_sales s where s.deleted_at is null and s.employee_id = p_emp and s.created_at >= t0 and s.created_at < t1)
  select jsonb_build_object(
    'outcomes', coalesce((select jsonb_agg(jsonb_build_object('label', x.outcome, 'n', x.n, 'color', o.color, 'contact', x.contact, 'sold', x.sold) order by x.n desc)
      from (select c.outcome, bool_or(c.contact) contact, bool_or(c.sold) sold, count(*) n from calls c group by c.outcome) x
      left join public.lead_field_options o on o.field_key = 'last' and o.label = x.outcome), '[]'::jsonb),
    'hours', coalesce((select jsonb_agg(jsonb_build_object('h', h, 'calls', n, 'contacts', k, 'sold', s) order by h) from (
      select extract(hour from c.at at time zone 'Asia/Bangkok')::int h, count(*) n, count(*) filter (where c.contact) k, count(*) filter (where c.sold) s from calls c group by 1) z), '[]'::jsonb),
    'days', coalesce((select jsonb_agg(jsonb_build_object('d', d, 'calls', coalesce(c.n, 0), 'contacts', coalesce(c.k, 0), 'leads', coalesce(c.l, 0), 'orders', coalesce(s.n, 0),
        'sales', case when p_baht then coalesce(s.amt, 0) end) order by d)
      from generate_series(p_from, p_to, interval '1 day') g(d0) cross join lateral (select g.d0::date d) dd
      left join (select (c.at at time zone 'Asia/Bangkok')::date d, count(*) n, count(*) filter (where c.contact) k, count(distinct c.round_id) l from calls c group by 1) c using (d)
      left join (select (s.created_at at time zone 'Asia/Bangkok')::date d, count(*) n, sum(s.total) amt from sales s group by 1) s using (d)), '[]'::jsonb),
    'products', coalesce((select jsonb_agg(jsonb_build_object('sku', sku, 'name', name, 'units', u, 'orders', o, 'sales', case when p_baht then amt end) order by u desc) from (
      select i ->> 'sku' sku, max(i ->> 'name') name, sum((i ->> 'qty')::numeric) u, count(distinct s.id) o, sum((i ->> 'qty')::numeric * (i ->> 'price')::numeric) amt
      from sales s cross join jsonb_array_elements(s.items) i where not coalesce((i ->> 'gift')::boolean, false) group by 1 order by 3 desc limit 15) z), '[]'::jsonb),
    'promos', coalesce((select jsonb_agg(jsonb_build_object('promo_id', pid, 'name', p.name, 'kind', p.kind, 'orders', o, 'sales', case when p_baht then amt end, 'discount', case when p_baht then dis end) order by o desc)
      from (select unnest(s.promo_ids) pid, count(*) o, sum(s.total) amt, sum(s.discount) dis from sales s group by 1) z join public.promotions p on p.id = z.pid), '[]'::jsonb),
    'age', (select jsonb_build_object('d0', count(*) filter (where r.assigned_at >= now() - interval '1 day'),
        'd1_3', count(*) filter (where r.assigned_at < now() - interval '1 day' and r.assigned_at >= now() - interval '3 days'),
        'd4_7', count(*) filter (where r.assigned_at < now() - interval '3 days' and r.assigned_at >= now() - interval '7 days'),
        'd8', count(*) filter (where r.assigned_at < now() - interval '7 days'))
      from public.lead_rounds r where r.employee_id = p_emp and r.status = 'assigned'),
    'first_call', (select jsonb_build_object('m30', count(*) filter (where m <= 30), 'h1', count(*) filter (where m > 30 and m <= 60), 'h4', count(*) filter (where m > 60 and m <= 240),
        'd1', count(*) filter (where m > 240 and m <= 1440), 'd1p', count(*) filter (where m > 1440), 'never', count(*) filter (where m is null))
      from (select extract(epoch from (select min(ev.at) from public.lead_events ev where ev.round_id = r.id and ev.kind = 'update' and coalesce(ev.detail -> 'values' ->> 'last', '') <> '') - r.assigned_at) / 60.0 m
        from public.lead_rounds r where r.employee_id = p_emp and r.assigned_at >= t0 and r.assigned_at < t1) f),
    'attempts', coalesce((select jsonb_agg(jsonb_build_object('n', n, 'leads', k, 'contact', kc) order by n) from (
      select least(x.n, 5) n, count(*) k, count(*) filter (where x.contacted) kc from (select c.round_id, count(*) n, bool_or(c.contact) contacted from calls c group by 1) x group by 1) z), '[]'::jsonb),
    'untouched', coalesce((select jsonb_agg(jsonb_build_object('round_id', r.id, 'order_no', l.order_no, 'product', l.data ->> 'p', 'assigned_at', r.assigned_at, 'round_no', r.round_no) order by r.assigned_at)
      from (select * from public.lead_rounds r where r.employee_id = p_emp and r.status = 'assigned'
              and not exists (select 1 from public.lead_events ev where ev.round_id = r.id and ev.kind = 'update' and coalesce(ev.detail -> 'values' ->> 'last', '') <> '')
            order by r.assigned_at limit 10) r join public.leads l on l.id = r.lead_id), '[]'::jsonb),
    'cb_overdue', coalesce((select jsonb_agg(jsonb_build_object('round_id', r.id, 'order_no', l.order_no, 'product', l.data ->> 'p', 'cb', r.data ->> 'cb', 'last', r.data ->> 'last') order by r.data ->> 'cb')
      from (select * from public.lead_rounds r where r.employee_id = p_emp and r.status = 'assigned' and (r.data ->> 'cb') ~ '^\d{4}-\d{2}-\d{2}$' and (r.data ->> 'cb')::date <= today
            order by r.data ->> 'cb' limit 10) r join public.leads l on l.id = r.lead_id), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('at', c.at, 'outcome', c.outcome, 'contact', c.contact, 'sold', c.sold, 'order_no', l.order_no, 'product', l.data ->> 'p') order by c.at desc)
      from (select * from public._lead_calls(array[p_emp], (today::timestamp at time zone 'Asia/Bangkok'), now() + interval '1 minute') order by at desc limit 12) c
      join public.lead_rounds r on r.id = c.round_id join public.leads l on l.id = r.lead_id), '[]'::jsonb)));
end; $$;

-- ค่ากลางทีม + อันดับของฉัน (ไม่มียอดเงินของคนอื่น)
create or replace function public._lead_team_cmp(p_all jsonb, p_me uuid)
returns jsonb language sql stable set search_path = public as $$
  with k(key, hi) as (values ('calls_per_day', true), ('contact_rate', true), ('conv', true), ('close_rate', true), ('call_cover', true), ('orders_per_day', true),
      ('fc_med_min', false), ('fc_1h_pct', true), ('attempts', true), ('recall_gap_h', false), ('cb_kept_pct', true), ('upt', true), ('promo_share', true),
      ('untouched', false), ('cb_overdue', false), ('calls_today', true), ('orders_today', true), ('orders', true), ('calls', true), ('return_rate', false), ('leads_called_today', true)),
  v as (select k.key, k.hi, (e.value ->> k.key)::numeric val, e.key::uuid emp from k cross join jsonb_each(p_all) e where e.value ->> k.key is not null)
  select jsonb_build_object('n', (select count(*) from jsonb_object_keys(p_all)),
    'median', coalesce((select jsonb_object_agg(key, round(m::numeric, 2)) from (select key, percentile_cont(0.5) within group (order by val) m from v group by key) z), '{}'),
    'top', coalesce((select jsonb_object_agg(key, round(m::numeric, 2)) from (select key, case when bool_and(hi) then percentile_cont(0.75) within group (order by val) else percentile_cont(0.25) within group (order by val) end m from v group by key) z), '{}'),
    'rank', coalesce((select jsonb_object_agg(a.key, (select count(*) + 1 from v b where b.key = a.key and case when a.hi then b.val > a.val else b.val < a.val end)) from v a where a.emp = p_me), '{}'),
    'ranked', coalesce((select jsonb_object_agg(key, n) from (select key, count(*) n from v group by key) z), '{}'))
$$;

-- พนักงาน: ของฉัน (ช่วงที่เลือก + ตอนนี้) เทียบทีม
create or replace function public.my_lead_stats(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); tm text; emps uuid[]; allx jsonb;
begin
  if me is null then raise exception 'สำหรับพนักงานเท่านั้น'; end if;
  if p_to < p_from or p_to - p_from > 120 then raise exception 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 120 วัน)'; end if;
  select team into tm from public.employees where id = me;
  select array_agg(e.id) into emps from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active where e.team = tm;
  emps := coalesce(emps, '{}') || me;
  allx := public._lead_stats(array(select distinct unnest(emps)), p_from, p_to);
  return jsonb_build_object('me', allx -> me::text, 'detail', public._lead_detail(me, p_from, p_to, true), 'team', public._lead_team_cmp(allx, me), 'team_code', tm, 'at', now());
end; $$;

-- หัวหน้า: รายคน (เปิดจากตาราง)
create or replace function public.lead_stats_person(p_emp uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare tm text; emps uuid[]; allx jsonb;
begin
  if not public._lead_internal() then raise exception 'ไม่มีสิทธิ์ดูสถิติลีดรายคน'; end if;
  if p_to < p_from or p_to - p_from > 120 then raise exception 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 120 วัน)'; end if;
  select team into tm from public.employees where id = p_emp;
  select array_agg(e.id) into emps from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active where e.team = tm;
  emps := coalesce(emps, '{}') || p_emp;
  allx := public._lead_stats(array(select distinct unnest(emps)), p_from, p_to);
  return jsonb_build_object('me', allx -> p_emp::text, 'detail', public._lead_detail(p_emp, p_from, p_to, true), 'team', public._lead_team_cmp(allx, p_emp), 'team_code', tm, 'at', now(),
    'person', (select jsonb_build_object('emp_code', e.emp_code, 'nickname', e.nickname, 'team', e.team) from public.employees e where e.id = p_emp));
end; $$;

-- หัวหน้า: ทั้งทีม (ตารางรายคน)
create or replace function public.lead_stats_team(p_team text, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare emps uuid[]; allx jsonb;
begin
  if not public._lead_internal() then raise exception 'ไม่มีสิทธิ์ดูสถิติลีด'; end if;
  if p_to < p_from or p_to - p_from > 120 then raise exception 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 120 วัน)'; end if;
  select array_agg(e.id) into emps from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active where (p_team is null or p_team = '' or e.team = p_team) and e.team is not null;
  if emps is null then return jsonb_build_object('rows', '[]'::jsonb, 'at', now()); end if;
  allx := public._lead_stats(emps, p_from, p_to);
  return jsonb_build_object('at', now(), 'rows', coalesce((select jsonb_agg((allx -> e.id::text) || jsonb_build_object('employee_id', e.id, 'emp_code', e.emp_code, 'nickname', e.nickname, 'team', e.team) order by e.emp_code)
    from public.employees e where e.id = any(emps)), '[]'::jsonb));
end; $$;

revoke all on function public._promo_ctx(uuid), public._promo_like(text, jsonb), public._promo_check(public.promotions, jsonb, text), public._sale_note2(text, uuid, jsonb, jsonb, text, numeric),
  public._lead_calls(uuid[], timestamptz, timestamptz), public._lead_stats(uuid[], date, date), public._lead_detail(uuid, date, date, boolean), public._lead_team_cmp(jsonb, uuid) from public, anon;
grant execute on function public.promo_save(jsonb), public.promo_delete(uuid), public.promo_list(boolean), public.promo_for_round(uuid, text), public.lead_sale_save(uuid, jsonb),
  public.lead_sales_of(uuid), public.promo_report(date, date), public.my_lead_stats(date, date), public.lead_stats_person(uuid, date, date), public.lead_stats_team(text, date, date) to authenticated;

-- สต็อกส่งหมวดสินค้าด้วย (ใช้กรองสินค้าที่ร่วมโปรตามหมวด)
create or replace function public._stock_json(s public.product_stock)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('sku', s.sku, 'name', s.name, 'image', s.image_url, 'available', s.available, 'on_hand', s.on_hand,
    'locked', s.locked, 'pending', s.pending_orders, 'days_left', s.days_left, 'sales_7', s.sales_7, 'sales_30', s.sales_30,
    'incoming', s.incoming, 'status', public._stock_status(s), 'in_latest', s.in_latest, 'updated_at', s.updated_at, 'category', s.category)
$$;
