-- ===== 2027-01-02 ลงออเดอร์ในลีด (หลายออเดอร์ หลายสินค้า) + โปรโมชั่น/เซ็ต + ประวัติลีดละเอียด + QA ย้อนหลัง =====

-- ---------- โปรโมชั่น (เซ็ต = จับคู่สินค้าขายด้วยกัน เป็นโปรโมชั่นแบบหนึ่ง) ----------
create table if not exists public.promotions (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null default 'set' check (kind in ('set', 'promo')),
  description text,
  price numeric,                         -- ราคาเซ็ต/โปร (ใช้อ้างอิง ไม่บังคับ)
  items jsonb not null default '[]',     -- [{sku, name, qty}]
  starts date, ends date,
  active boolean not null default true,
  created_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
alter table public.promotions enable row level security;
drop policy if exists promotions_read on public.promotions;
create policy promotions_read on public.promotions for select to authenticated using (public.is_active_user());
grant select on public.promotions to authenticated;

create or replace function public._can_manage_sales_setup() returns boolean language sql stable security definer set search_path = public as $$
  select public.has_perm('manageLeads') or public.has_perm('manageSales') or public.has_perm('manageUsers')
$$;

create or replace function public.promo_list(p_all boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t date := public._bkk_today();
begin
  if not public.is_active_user() and public.my_employee() is null then raise exception 'ไม่มีสิทธิ์'; end if;
  return coalesce((select jsonb_agg(to_jsonb(p) || jsonb_build_object('live', p.active and (p.starts is null or p.starts <= t) and (p.ends is null or p.ends >= t))
    order by p.active desc, p.kind, p.name) from public.promotions p
    where (p_all and public._can_manage_sales_setup()) or (p.active and (p.starts is null or p.starts <= t) and (p.ends is null or p.ends >= t))), '[]'::jsonb);
end; $$;

create or replace function public.promo_save(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid := nullif(p ->> 'id', '')::uuid;
begin
  if not public._can_manage_sales_setup() then raise exception 'ไม่มีสิทธิ์จัดการโปรโมชั่น'; end if;
  if length(trim(coalesce(p ->> 'name', ''))) = 0 then raise exception 'ใส่ชื่อโปรโมชั่น'; end if;
  if p ->> 'kind' = 'set' and jsonb_array_length(coalesce(p -> 'items', '[]')) < 2 then raise exception 'เซ็ตต้องมีสินค้าอย่างน้อย 2 รายการ'; end if;
  if v_id is null then
    insert into public.promotions (name, kind, description, price, items, starts, ends, active)
    values (trim(p ->> 'name'), coalesce(p ->> 'kind', 'set'), nullif(trim(coalesce(p ->> 'description', '')), ''), nullif(p ->> 'price', '')::numeric,
            coalesce(p -> 'items', '[]'), nullif(p ->> 'starts', '')::date, nullif(p ->> 'ends', '')::date, coalesce((p ->> 'active')::boolean, true))
    returning id into v_id;
  else
    update public.promotions set name = trim(p ->> 'name'), kind = coalesce(p ->> 'kind', kind), description = nullif(trim(coalesce(p ->> 'description', '')), ''),
      price = nullif(p ->> 'price', '')::numeric, items = coalesce(p -> 'items', items), starts = nullif(p ->> 'starts', '')::date, ends = nullif(p ->> 'ends', '')::date,
      active = coalesce((p ->> 'active')::boolean, active), updated_at = now() where id = v_id;
  end if;
  return v_id;
end; $$;

-- ค้นหาสินค้าจากไฟล์สต็อก (ช่องพิมพ์แล้วขึ้นรายการให้เลือก)
create or replace function public.product_search(p_q text, p_limit int default 12)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare q text := lower(trim(coalesce(p_q, '')));
begin
  if not public.is_active_user() and public.my_employee() is null then raise exception 'ไม่มีสิทธิ์'; end if;
  if length(q) < 1 then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(public._stock_json(s)) from (
    select * from public.product_stock s where s.in_latest and (lower(s.sku) like q || '%' or lower(s.name) like '%' || q || '%')
    order by (lower(s.sku) = q) desc, (lower(s.sku) like q || '%') desc, (s.available > 0) desc, s.sales_30 desc nulls last limit least(coalesce(p_limit, 12), 30)) s), '[]'::jsonb);
end; $$;

-- ---------- ออเดอร์ที่ขายได้ในลีด ----------
create table if not exists public.lead_sales (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references public.lead_rounds(id) on delete cascade,
  lead_id uuid not null references public.leads(id) on delete cascade,
  employee_id uuid references public.employees(id) on delete set null,
  jst_order text not null,            -- เลขออเดอร์จากระบบ JST (บังคับ)
  pay_type text not null,             -- ผลการโทรแบบขายได้ เช่น ขายได้-COD / ขายได้-นัดจัดส่ง
  promo_id uuid references public.promotions(id) on delete set null,
  items jsonb not null,               -- [{sku, name, qty, price}] ราคา = ราคาต่อชิ้นที่ขายจริง (พนักงานใส่เอง)
  total numeric not null,
  note_text text not null,            -- ข้อความหมายเหตุจากผู้ขาย (คัดลอกไปฝ่ายบัญชี)
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists idx_lead_sales_round on public.lead_sales(round_id) where deleted_at is null;
create index if not exists idx_lead_sales_day on public.lead_sales((created_at at time zone 'Asia/Bangkok')) where deleted_at is null;
alter table public.lead_sales enable row level security;   -- ผ่านฟังก์ชันเท่านั้น

-- ข้อความ: ขายได้-COD/CTLS_0008 ปิงปอง/[Set ชื่อ/]SKU/ชื่อ/จำนวน[/SKU/ชื่อ/จำนวน...]/จาก<เลขออเดอร์เดิม>/฿<ยอดรวม>
create or replace function public._sale_note(p_pay text, p_emp uuid, p_promo uuid, p_items jsonb, p_from text, p_total numeric)
returns text language sql stable set search_path = public as $$
  select concat_ws('/', p_pay,
    (select e.emp_code || ' ' || coalesce(e.nickname, '') from public.employees e where e.id = p_emp),
    (select 'Set ' || p.name from public.promotions p where p.id = p_promo and p.kind = 'set'),
    (select string_agg(concat_ws('/', i ->> 'sku', i ->> 'name', i ->> 'qty'), '/' order by o) from jsonb_array_elements(p_items) with ordinality x(i, o)),
    'จาก' || p_from,
    '฿' || trim(to_char(p_total, 'FM999G999G990D00')) )
$$;

create or replace function public._sale_round_check(p_round uuid)
returns public.lead_rounds language plpgsql stable security definer set search_path = public as $$
declare r public.lead_rounds;
begin
  select * into r from public.lead_rounds where id = p_round;
  if r.id is null then raise exception 'ไม่พบลีด'; end if;
  if not (r.employee_id = public.my_employee() or public.has_perm('manageLeads')) then raise exception 'ลีดนี้ไม่ได้อยู่ในมือคุณ'; end if;
  if public._view_as_target() is not null then raise exception 'โหมดดูอย่างเดียว'; end if;
  return r;
end; $$;

create or replace function public.lead_sale_save(p_round uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.lead_rounds := public._sale_round_check(p_round); v_id uuid := nullif(p ->> 'id', '')::uuid; v_items jsonb; tot numeric; note text;
  ord text := trim(coalesce(p ->> 'jst_order', '')); pay text := p ->> 'pay_type'; promo uuid := nullif(p ->> 'promo_id', '')::uuid; prev public.lead_sales; orig text;
begin
  if ord = '' then raise exception 'ใส่เลขออเดอร์จากระบบ JST'; end if;
  if not exists (select 1 from public.lead_field_options where field_key = 'last' and label = pay and coalesce((flags ->> 'needs_order')::boolean, false)) then raise exception 'เลือกประเภทการขาย (ขายได้-…)'; end if;
  if exists (select 1 from public.lead_sales where jst_order = ord and deleted_at is null and id is distinct from v_id) then raise exception 'เลขออเดอร์ JST % ถูกบันทึกไปแล้ว', ord; end if;
  select jsonb_agg(jsonb_build_object('sku', trim(i ->> 'sku'), 'name', trim(coalesce(i ->> 'name', '')), 'qty', (i ->> 'qty')::numeric, 'price', (i ->> 'price')::numeric) order by o)
    into v_items from jsonb_array_elements(coalesce(p -> 'items', '[]')) with ordinality x(i, o) where coalesce(trim(i ->> 'sku'), '') <> '';
  if v_items is null then raise exception 'เพิ่มสินค้าอย่างน้อย 1 รายการ'; end if;
  if exists (select 1 from jsonb_array_elements(v_items) i where coalesce((i ->> 'qty')::numeric, 0) <= 0) then raise exception 'จำนวนต้องมากกว่า 0'; end if;
  if exists (select 1 from jsonb_array_elements(v_items) i where (i ->> 'price') is null or (i ->> 'price')::numeric < 0) then raise exception 'ใส่ราคาที่ขายของทุกรายการ'; end if;
  tot := coalesce(nullif(p ->> 'total', '')::numeric, (select sum((i ->> 'qty')::numeric * (i ->> 'price')::numeric) from jsonb_array_elements(v_items) i));
  select l.order_no into orig from public.leads l where l.id = r.lead_id;
  note := public._sale_note(pay, coalesce(r.employee_id, public.my_employee()), promo, v_items, orig, tot);
  if v_id is null then
    insert into public.lead_sales (round_id, lead_id, employee_id, jst_order, pay_type, promo_id, items, total, note_text)
    values (r.id, r.lead_id, r.employee_id, ord, pay, promo, v_items, tot, note) returning id into v_id;
    insert into public.lead_events (lead_id, round_id, kind, detail) values (r.lead_id, r.id, 'sale_add', jsonb_build_object('sale', v_id, 'jst_order', ord, 'total', tot, 'note', note));
  else
    select * into prev from public.lead_sales where id = v_id and round_id = r.id and deleted_at is null;
    if prev.id is null then raise exception 'ไม่พบออเดอร์นี้'; end if;
    update public.lead_sales set jst_order = ord, pay_type = pay, promo_id = promo, items = v_items, total = tot, note_text = note, updated_at = now() where id = v_id;
    insert into public.lead_events (lead_id, round_id, kind, detail) values (r.lead_id, r.id, 'sale_edit',
      jsonb_build_object('sale', v_id, 'jst_order', ord, 'total', tot, 'note', note, 'before', jsonb_build_object('jst_order', prev.jst_order, 'total', prev.total, 'note', prev.note_text)));
  end if;
  perform public._sale_sync_round(r.id);
  return jsonb_build_object('id', v_id, 'note', note, 'total', tot);
end; $$;

create or replace function public.lead_sale_delete(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare s public.lead_sales; r public.lead_rounds;
begin
  select * into s from public.lead_sales where id = p_id and deleted_at is null;
  if s.id is null then raise exception 'ไม่พบออเดอร์นี้'; end if;
  r := public._sale_round_check(s.round_id);
  update public.lead_sales set deleted_at = now() where id = p_id;
  insert into public.lead_events (lead_id, round_id, kind, detail) values (s.lead_id, s.round_id, 'sale_delete', jsonb_build_object('sale', s.id, 'jst_order', s.jst_order, 'total', s.total, 'note', s.note_text));
  perform public._sale_sync_round(s.round_id);
end; $$;

-- เลขออเดอร์ใหม่ / ยอดขาย ในคอลัมน์ลีด = รวมจากออเดอร์ที่บันทึก (ให้รายงานเดิมและการตรวจ "ต้องใส่เลขออเดอร์" ยังใช้ได้)
create or replace function public._sale_sync_round(p_round uuid)
returns void language plpgsql security definer set search_path = public as $$
declare n int; ords text; tot numeric; notes text;
begin
  select count(*), string_agg(jst_order, ', ' order by created_at), sum(total), string_agg(note_text, E'\n' order by created_at) into n, ords, tot, notes
  from public.lead_sales where round_id = p_round and deleted_at is null;
  if n > 0 then
    -- ข้อความปิดการขาย/หมายเหตุ (หมายเหตุจากผู้ขาย) = ข้อความของทุกออเดอร์ บรรทัดละออเดอร์
    update public.lead_rounds set data = data || jsonb_build_object('newo', ords, 'amt', tot, 'note', notes), updated_at = now() where id = p_round;
  else
    update public.lead_rounds set data = data - 'newo' - 'amt' - 'note', updated_at = now() where id = p_round and data ? 'newo';
  end if;
end; $$;

create or replace function public.lead_sales_of(p_round uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r public.lead_rounds;
begin
  select * into r from public.lead_rounds where id = p_round;
  if r.id is null or not (r.employee_id = public.my_employee() or public.is_active_user()) then raise exception 'ไม่มีสิทธิ์ดูลีดนี้'; end if;
  return coalesce((select jsonb_agg(to_jsonb(s) - 'deleted_at' || jsonb_build_object('promo_name', (select name from public.promotions where id = s.promo_id),
      'by', (select coalesce(nullif(display_name, ''), email) from public.profiles where id = s.created_by)) order by s.created_at)
    from public.lead_sales s where s.round_id = p_round and s.deleted_at is null), '[]'::jsonb);
end; $$;

-- ประวัติลีด: ทุกการกระทำ พร้อมรายละเอียด (ผลการโทร คอลัมน์ที่แก้ ออเดอร์ที่เพิ่ม/แก้/ลบ)
drop function if exists public.my_lead_history(uuid);
create or replace function public.my_lead_history(p_round uuid)
returns table (at timestamptz, kind text, round_no int, team text, outcome text, who text, detail text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare l uuid;
begin
  select r.lead_id into l from public.lead_rounds r where r.id = p_round and (r.employee_id = public.my_employee() or public.is_active_user());
  if l is null then raise exception 'ลีดนี้ไม่ได้อยู่ในมือคุณ'; end if;
  return query
  select ev.at, ev.kind, r.round_no, r.team, ev.detail -> 'values' ->> 'last',
    coalesce(nullif(p.display_name, ''), case when ev.kind in ('release') then 'ระบบ' else '' end),
    case ev.kind
      when 'sale_add' then 'เพิ่มออเดอร์ JST ' || (ev.detail ->> 'jst_order') || ' ฿' || (ev.detail ->> 'total')
      when 'sale_edit' then 'แก้ออเดอร์ JST ' || (ev.detail ->> 'jst_order') || ' ฿' || (ev.detail ->> 'total')
      when 'sale_delete' then 'ลบออเดอร์ JST ' || (ev.detail ->> 'jst_order')
      when 'update' then (select 'แก้ ' || string_agg(coalesce(f.label, k), ', ') from jsonb_object_keys(coalesce(ev.detail -> 'values', '{}')) k left join public.lead_fields f on f.key = k)
      else null end
  from public.lead_events ev left join public.lead_rounds r on r.id = ev.round_id left join public.profiles p on p.id = ev.actor
  where ev.lead_id = l order by ev.at desc limit 80;
end; $$;

-- ---------- รายงานประจำวัน / จอทีวี: นับออเดอร์จริงจากที่บันทึก (2 ออเดอร์ = 2) ลีดเก่าที่ไม่มีออเดอร์ย่อยนับแบบเดิม ----------
create or replace function public.daily_report(p_date date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_active_user() then raise exception 'ไม่มีสิทธิ์ดูรายงาน'; end if;
  return coalesce((select jsonb_agg(x order by x ->> 'team', x ->> 'emp_code') from (
    select jsonb_build_object('employee_id', e.id, 'emp_code', e.emp_code, 'nickname', e.nickname, 'team', e.team,
      'shift', ro.shift_code, 'leave', ro.leave_code, 'target', t.target,
      'held', lv.held, 'called', lv.called, 'contact', lv.contact, 'orders', lv.orders + sv.n, 'amt', lv.amt + sv.amt,
      'answered', d.answered, 'talk_hours', d.talk_hours, 'tls_sales', d.sales, 'tls_orders', d.orders) x
    from public.employees e
    join public.employee_statuses st on st.name = e.status and st.is_active
    left join public.roster ro on ro.employee_id = e.id and ro.work_date = p_date
    left join public.daily_targets t on t.employee_id = e.id and t.work_date = p_date
    left join public.tls_daily d on d.employee_id = e.id and d.work_date = p_date
    left join lateral (select count(*)::int n, coalesce(sum(s.total), 0) amt from public.lead_sales s
      where s.employee_id = e.id and s.deleted_at is null and (s.created_at at time zone 'Asia/Bangkok')::date = p_date) sv on true
    left join lateral (
      with r as (
        select rr.id, rr.outcome, rr.data,
          (select ev.detail -> 'values' ->> 'last' from public.lead_events ev where ev.round_id = rr.id and ev.kind = 'update' and ev.detail -> 'values' ? 'last'
             and (ev.at at time zone 'Asia/Bangkok')::date = p_date order by ev.at desc limit 1) last_today,
          exists (select 1 from public.lead_sales s where s.round_id = rr.id and s.deleted_at is null) has_sales
        from public.lead_rounds rr
        where rr.employee_id = e.id and rr.assigned_at is not null and (rr.assigned_at at time zone 'Asia/Bangkok')::date <= p_date
          and (rr.closed_at is null or (rr.closed_at at time zone 'Asia/Bangkok')::date >= p_date)
      ), o as (select label, flags from public.lead_field_options where field_key = 'last')
      select count(*)::int held, count(last_today)::int called,
        count(*) filter (where last_today is not null and not exists (select 1 from o where o.label = r.last_today and coalesce((o.flags ->> 'no_contact')::boolean, false)))::int contact,
        count(*) filter (where not has_sales and exists (select 1 from o where o.label = r.last_today and coalesce((o.flags ->> 'needs_order')::boolean, false)))::int orders,
        coalesce(sum(case when (r.data ->> 'amt') ~ '^-?[0-9]+(\.[0-9]+)?$' then (r.data ->> 'amt')::numeric end)
          filter (where not has_sales and exists (select 1 from o where o.label = r.last_today and coalesce((o.flags ->> 'needs_order')::boolean, false))), 0) amt
      from r) lv on true
    where e.team is not null) z), '[]'::jsonb);
end; $$;

create or replace function public.daily_sales_feed(p_date date, p_limit int default 12)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_active_user() then raise exception 'ไม่มีสิทธิ์ดูรายงาน'; end if;
  return coalesce((select jsonb_agg(x order by (x ->> 'at') desc) from (
    select jsonb_build_object('at', s.created_at, 'nickname', e.nickname, 'emp_code', e.emp_code, 'team', e.team,
      'product', (select string_agg(i ->> 'name', ' + ') from jsonb_array_elements(s.items) i), 'outcome', s.pay_type, 'amt', s.total) x
    from public.lead_sales s join public.employees e on e.id = s.employee_id
    where s.deleted_at is null and (s.created_at at time zone 'Asia/Bangkok')::date = p_date
    order by s.created_at desc limit greatest(1, least(coalesce(p_limit, 12), 50))) z), '[]'::jsonb);
end; $$;

-- ---------- QA: ดึงย้อนหลังหลายเดือน + ทุกวันดึงเดือนนี้และเดือนก่อน ----------
create or replace function public.qam_sync_months(p_months int default 6)
returns int language plpgsql security definer set search_path = public as $$
declare today date := (now() at time zone 'Asia/Bangkok')::date; i int;
begin
  if auth.uid() is not null and not (public.has_perm('manageUsers') or public.has_perm('manageSales')) then raise exception 'ไม่มีสิทธิ์ดึงคะแนน QA'; end if;
  for i in 0 .. greatest(0, least(coalesce(p_months, 6), 12) - 1) loop
    perform public.qam_request((date_trunc('month', today) - make_interval(months => i))::date);
  end loop;
  return least(coalesce(p_months, 6), 12);
end; $$;
create or replace function public.qam_sync_now()
returns int language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not (public.has_perm('manageUsers') or public.has_perm('manageSales')) then raise exception 'ไม่มีสิทธิ์ดึงคะแนน QA'; end if;
  return public.qam_sync_months(2);
end; $$;

-- คุณภาพการขาย: ส่งแนวโน้มของทีมไปด้วย (เดิมถูกตัดทิ้ง)
create or replace function public.my_qa_detail(p_month date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); m date := date_trunc('month', coalesce(p_month, public._bkk_today()))::date; tm text;
        st jsonb := public._setting('qa_staff'); v jsonb; crit jsonb; v_team jsonb; q record;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  select e.team into tm from public.employees e where e.id = me;
  select * into q from public.qam_people where employee_id = me and month = m limit 1;
  if q is null then return null; end if;
  v := q.staff_view;
  if coalesce((st ->> 'show_team_avg')::boolean, true) then
    select coalesce(jsonb_object_agg(code, a), '{}'::jsonb) into v_team from (
      select c ->> 'code' code, round(avg((c ->> 'avg')::numeric), 2) a
      from public.qam_people p join public.employees e on e.id = p.employee_id, jsonb_array_elements(coalesce(p.staff_view -> 'criteria', '[]'::jsonb)) c
      where p.month = m and e.team = tm and c ->> 'avg' is not null group by 1) z;
  end if;
  crit := case when coalesce((st ->> 'show_criteria')::boolean, true) and coalesce((v ->> 'evaluations')::int, 0) >= coalesce((st ->> 'min_cases')::int, 0)
               then coalesce(v -> 'criteria', '[]'::jsonb) else null end;
  return jsonb_build_object('month', m, 'fetched_at', q.fetched_at, 'settings', st, 'advice', public._setting('qa_advice'),
    'view', v - 'criteria' - 'team' - 'growth' || jsonb_build_object('team', jsonb_build_object('trend', v -> 'team' -> 'trend')),
    'criteria', crit, 'team_avg', v_team,
    'criteria_hidden', case when crit is null then coalesce((v ->> 'evaluations')::int, 0) end);
end; $$;

revoke all on function public._sale_note(text, uuid, uuid, jsonb, text, numeric), public._sale_round_check(uuid), public._sale_sync_round(uuid), public._can_manage_sales_setup() from public, anon;
grant execute on function public.promo_list(boolean), public.promo_save(jsonb), public.product_search(text, int), public.lead_sale_save(uuid, jsonb),
  public.lead_sale_delete(uuid), public.lead_sales_of(uuid), public.my_lead_history(uuid), public.qam_sync_months(int) to authenticated;

-- ดึง QA ย้อนหลัง 6 เดือนครั้งแรก (ถ้าเชื่อม QAM แล้ว)
do $$ begin
  if exists (select 1 from public.qam_config where id = 1 and enabled) then perform public.qam_sync_months(6); end if;
exception when others then raise notice 'ข้ามการดึง QA ย้อนหลัง: %', sqlerrm;
end $$;
