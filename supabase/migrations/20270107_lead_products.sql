-- v1.31.3 สินค้าขายดีในวิเคราะห์เชิงลึกจากลีด (พนักงาน + หัวหน้า รายคน/ทีม)
-- พนักงานเห็นยอดเงินของตัวเองเท่านั้น · ของทีมเป็นชิ้น/ออเดอร์ ไม่มียอดเงินของคนอื่น

-- สินค้าที่ขายได้จากลีด ของกลุ่มคน: ชิ้น ออเดอร์ ใช้โปร เทียบช่วงก่อนหน้า (ยาวเท่ากัน) คนขาย คนขายมากสุด
create or replace function public._lead_prod(p_emps uuid[], p_from date, p_to date, p_baht boolean)
returns jsonb language sql stable security definer set search_path = public as $$
  with b as (select (p_from::timestamp at time zone 'Asia/Bangkok') t0, ((p_to + 1)::timestamp at time zone 'Asia/Bangkok') t1,
                    ((p_from - (p_to - p_from + 1))::timestamp at time zone 'Asia/Bangkok') p0),
  it as (select s.id, s.employee_id, s.created_at >= b.t0 cur, cardinality(s.promo_ids) > 0 promo,
                i ->> 'sku' sku, i ->> 'name' name, coalesce((i ->> 'qty')::numeric, 0) qty, coalesce((i ->> 'qty')::numeric, 0) * coalesce((i ->> 'price')::numeric, 0) amt
         from b, public.lead_sales s cross join jsonb_array_elements(s.items) i
         where s.deleted_at is null and s.employee_id = any(p_emps) and s.created_at >= b.p0 and s.created_at < b.t1
           and not coalesce((i ->> 'gift')::boolean, false) and coalesce(i ->> 'sku', '') <> ''),
  per as (select sku, employee_id, sum(qty) u from it where cur group by 1, 2),
  topp as (select distinct on (sku) sku, employee_id, u from per order by sku, u desc),
  agg as (select sku, max(name) filter (where cur) name, sum(qty) filter (where cur) units, count(distinct id) filter (where cur) orders,
                 sum(amt) filter (where cur) amt, count(distinct id) filter (where cur and promo) promo_orders, coalesce(sum(qty) filter (where not cur), 0) prev_units,
                 count(distinct employee_id) filter (where cur) sellers
          from it group by sku having sum(qty) filter (where cur) > 0),
  tot as (select coalesce(sum(units), 0) u from agg)
  select coalesce(jsonb_agg(jsonb_build_object('sku', a.sku, 'name', a.name, 'units', a.units, 'orders', a.orders, 'promo_orders', a.promo_orders,
      'share', round(100.0 * a.units / nullif(tot.u, 0), 1), 'prev_units', a.prev_units, 'sellers', a.sellers,
      'top_name', (select e.nickname from public.employees e where e.id = tp.employee_id), 'top_units', tp.u,
      'sales', case when p_baht then round(a.amt, 0) end) order by a.units desc, a.orders desc), '[]'::jsonb)
  from (select * from agg order by units desc, orders desc limit 40) a cross join tot left join topp tp on tp.sku = a.sku
$$;

-- ลีดแยกตามสินค้าเดิมของลูกค้า: โทร คุยได้ ขายได้ (ใช้ดูว่าลีดสินค้าไหนปิดง่าย/ยาก)
create or replace function public._lead_offer(p_emps uuid[], p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = public as $$
  with c as (select c.round_id, bool_or(c.contact) k, bool_or(c.sold) s
             from public._lead_calls(p_emps, (p_from::timestamp at time zone 'Asia/Bangkok'), ((p_to + 1)::timestamp at time zone 'Asia/Bangkok')) c group by 1),
  x as (select coalesce(nullif(trim(l.data ->> 'p'), ''), 'ไม่ระบุ') p, count(*) called, count(*) filter (where c.k) contacted, count(*) filter (where c.s) sold
        from c join public.lead_rounds r on r.id = c.round_id join public.leads l on l.id = r.lead_id group by 1)
  select coalesce(jsonb_agg(jsonb_build_object('product', p, 'called', called, 'contacted', contacted, 'sold', sold,
      'conv', round(100.0 * sold / nullif(called, 0), 1), 'contact_rate', round(100.0 * contacted / nullif(called, 0), 1)) order by called desc), '[]'::jsonb)
  from (select * from x order by called desc limit 25) z
$$;

-- รายคน: สินค้าที่ขายมากสุด 3 อันดับ (สำหรับหัวหน้า)
create or replace function public._lead_prod_people(p_emps uuid[], p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = public as $$
  with it as (select s.id, s.employee_id, i ->> 'sku' sku, max(i ->> 'name') over (partition by i ->> 'sku') name, coalesce((i ->> 'qty')::numeric, 0) qty,
                     coalesce((i ->> 'qty')::numeric, 0) * coalesce((i ->> 'price')::numeric, 0) amt
              from public.lead_sales s cross join jsonb_array_elements(s.items) i
              where s.deleted_at is null and s.employee_id = any(p_emps) and not coalesce((i ->> 'gift')::boolean, false) and coalesce(i ->> 'sku', '') <> ''
                and s.created_at >= (p_from::timestamp at time zone 'Asia/Bangkok') and s.created_at < ((p_to + 1)::timestamp at time zone 'Asia/Bangkok')),
  ps as (select employee_id, sku, max(name) name, sum(qty) u, row_number() over (partition by employee_id order by sum(qty) desc, sku) rn from it group by 1, 2)
  select coalesce(jsonb_agg(jsonb_build_object('employee_id', e.id, 'emp_code', e.emp_code, 'nickname', e.nickname, 'team', e.team,
      'units', (select sum(qty) from it where it.employee_id = e.id), 'orders', (select count(distinct id) from it where it.employee_id = e.id),
      'sales', (select round(sum(amt), 0) from it where it.employee_id = e.id), 'products', (select count(*) from ps where ps.employee_id = e.id),
      'top', coalesce((select jsonb_agg(jsonb_build_object('sku', sku, 'name', name, 'units', u) order by rn) from ps where ps.employee_id = e.id and rn <= 3), '[]'::jsonb)) order by e.emp_code), '[]'::jsonb)
  from public.employees e where e.id = any(p_emps)
$$;

-- p_emp ว่าง + พนักงาน = ของฉัน · p_emp + หัวหน้า = รายคน · p_emp ว่าง + หัวหน้า = ทั้งทีม (p_team ว่าง = ทุกทีม)
create or replace function public.lead_products(p_emp uuid, p_team text, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare who uuid; tm text; emps uuid[]; staff boolean := not public._lead_internal();
begin
  if p_to < p_from or p_to - p_from > 120 then raise exception 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 120 วัน)'; end if;
  if staff then
    who := public.my_employee();
    if who is null then raise exception 'ไม่มีสิทธิ์ดูสินค้าขายดี'; end if;
  else who := p_emp;
  end if;
  if who is null then
    select array_agg(e.id) into emps from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active
      where (coalesce(p_team, '') = '' or e.team = p_team) and e.team is not null;
    emps := coalesce(emps, '{}');
    return jsonb_build_object('scope', 'team', 'at', now(), 'team', public._lead_prod(emps, p_from, p_to, true),
      'team_offer', public._lead_offer(emps, p_from, p_to), 'people', public._lead_prod_people(emps, p_from, p_to));
  end if;
  select team into tm from public.employees where id = who;
  select array_agg(e.id) into emps from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active where e.team = tm;
  emps := array(select distinct unnest(coalesce(emps, '{}') || who));
  return jsonb_build_object('scope', 'person', 'at', now(), 'team_code', tm, 'team_n', cardinality(emps),
    'mine', public._lead_prod(array[who], p_from, p_to, true), 'team', public._lead_prod(emps, p_from, p_to, not staff),
    'offer', public._lead_offer(array[who], p_from, p_to), 'team_offer', public._lead_offer(emps, p_from, p_to));
end; $$;

revoke all on function public._lead_prod(uuid[], date, date, boolean), public._lead_offer(uuid[], date, date), public._lead_prod_people(uuid[], date, date) from public, anon, authenticated;
grant execute on function public.lead_products(uuid, text, date, date) to authenticated;

-- สินค้าใกล้เคียง (ทดแทนกันได้) / สินค้าที่เกี่ยวข้อง (ขายคู่กัน) · ผู้ดูแลปักหมุดเพิ่มเองได้เมื่อข้อมูลยังน้อย
create table if not exists public.product_links (
  sku text not null, related_sku text not null,
  kind text not null check (kind in ('similar', 'related')),
  note text, created_at timestamptz not null default now(), created_by uuid default auth.uid(),
  primary key (sku, related_sku), check (sku <> related_sku)
);
alter table public.product_links enable row level security;   -- ผ่านฟังก์ชันเท่านั้น

create or replace function public._prod_brief(p_sku text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('sku', p_sku, 'name', s.name, 'image', s.image_url, 'category', s.category, 'available', s.available,
    'days_left', s.days_left, 'sales_30', s.sales_30, 'status', case when s.sku is null then null else public._stock_status(s) end)
  from (select p_sku k) k left join public.product_stock s on s.sku = p_sku
$$;

-- ใกล้เคียง = ปักหมุด + หมวดเดียวกัน (พร้อมขายก่อน ขายดี 30 วันก่อน) · เกี่ยวข้อง = ปักหมุด + ซื้อในออเดอร์เดียวกัน + อยู่ในโปรเซ็ตเดียวกัน
create or replace function public._prod_related(p_sku text)
returns jsonb language sql stable security definer set search_path = public as $$
  with pin as (select case when l.sku = p_sku then l.related_sku else l.sku end other, l.kind, l.note from public.product_links l where p_sku in (l.sku, l.related_sku)),
  cat as (select category from public.product_stock where sku = p_sku and coalesce(category, '') <> ''),
  sim as (select other sku, 0 ord, true pinned, note, null::int n from pin where kind = 'similar'
          union all
          select s.sku, 1, false, null, null from public.product_stock s, cat
          where s.category = cat.category and s.sku <> p_sku and s.sku not in (select other from pin)
            and coalesce(s.in_latest, true)),
  sim2 as (select z.*, b from sim z cross join lateral public._prod_brief(z.sku) b
           order by z.ord, ((b ->> 'available')::numeric > 0) desc nulls last, (b ->> 'sales_30')::numeric desc nulls last limit 6),
  co as (select i2 ->> 'sku' sku, count(distinct s.id) n, max(i2 ->> 'name') name
         from public.lead_sales s cross join jsonb_array_elements(s.items) i cross join jsonb_array_elements(s.items) i2
         where s.deleted_at is null and lower(i ->> 'sku') = lower(p_sku) and lower(i2 ->> 'sku') <> lower(p_sku)
           and coalesce(i2 ->> 'sku', '') <> '' and not coalesce((i2 ->> 'gift')::boolean, false) group by 1),
  st as (select distinct i2 ->> 'sku' sku, p.name pname from public.promotions p cross join jsonb_array_elements(p.items) i cross join jsonb_array_elements(p.items) i2
         where p.active and p.kind = 'set' and lower(i ->> 'sku') = lower(p_sku) and lower(i2 ->> 'sku') <> lower(p_sku)),
  rel as (select other sku, 0 ord, true pinned, note, null::bigint n, null::text pname from pin where kind = 'related'
          union all select co.sku, 1, false, null, co.n, null from co where co.sku not in (select other from pin)
          union all select st.sku, 2, false, null, null, st.pname from st where st.sku not in (select other from pin) and st.sku not in (select sku from co)),
  rel2 as (select distinct on (sku) * from rel order by sku, ord),
  rel3 as (select z.*, b from rel2 z cross join lateral public._prod_brief(z.sku) b order by z.ord, z.n desc nulls last, ((b ->> 'available')::numeric > 0) desc nulls last limit 6)
  select jsonb_build_object(
    'similar', coalesce((select jsonb_agg(b || jsonb_build_object('pinned', pinned, 'note', note, 'why', case when pinned then 'ผู้ดูแลแนะนำ' else 'หมวดเดียวกัน' end)) from sim2), '[]'::jsonb),
    'related', coalesce((select jsonb_agg(b || jsonb_build_object('pinned', pinned, 'note', note, 'name', coalesce(b ->> 'name', (select name from co where co.sku = rel3.sku)),
        'why', case when pinned then 'ผู้ดูแลแนะนำ' when n is not null then format('ลูกค้าซื้อคู่กัน %s ออเดอร์', n) else 'อยู่ในโปรเซ็ต ' || pname end)) from rel3), '[]'::jsonb))
$$;

create or replace function public.product_related(p_sku text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_active_user() and public.my_employee() is null then raise exception 'ไม่มีสิทธิ์'; end if;
  return public._prod_related(p_sku) || jsonb_build_object('can_edit', public.has_perm('manageLeads') or public.has_perm('manageSales') or public.has_perm('manageUsers'));
end; $$;

create or replace function public.product_link_save(p_sku text, p_related text, p_kind text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare a text := trim(p_sku); b text := trim(p_related);
begin
  if not (public.has_perm('manageLeads') or public.has_perm('manageSales') or public.has_perm('manageUsers')) then raise exception 'เฉพาะผู้ดูแลลีด/ยอดขาย'; end if;
  if coalesce(a, '') = '' or coalesce(b, '') = '' or lower(a) = lower(b) then raise exception 'เลือกสินค้า 2 รายการที่ต่างกัน'; end if;
  if p_kind not in ('similar', 'related') then raise exception 'เลือกว่าใกล้เคียงหรือขายคู่กัน'; end if;
  delete from public.product_links where (sku = b and related_sku = a);
  insert into public.product_links (sku, related_sku, kind, note) values (a, b, p_kind, nullif(trim(coalesce(p_note, '')), ''))
    on conflict (sku, related_sku) do update set kind = excluded.kind, note = excluded.note;
end; $$;

create or replace function public.product_link_delete(p_sku text, p_related text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (public.has_perm('manageLeads') or public.has_perm('manageSales') or public.has_perm('manageUsers')) then raise exception 'เฉพาะผู้ดูแลลีด/ยอดขาย'; end if;
  delete from public.product_links where (sku = p_sku and related_sku = p_related) or (sku = p_related and related_sku = p_sku);
end; $$;

revoke all on function public._prod_brief(text), public._prod_related(text) from public, anon, authenticated;
grant execute on function public.product_related(text), public.product_link_save(text, text, text, text), public.product_link_delete(text, text) to authenticated;

-- คำแนะนำรายลีด (ในหน้าจัดการลีด): ข้อมูลจริงทั้งหมด ไม่มียอดเงินของคนอื่น
-- ลูกค้าคนนี้ (รอบก่อน ๆ + สิ่งที่เคยซื้อจากลีด) · ลีดสินค้าเดียวกัน 180 วัน (ปิดได้กี่ % ซื้ออะไร ชั่วโมงที่คุยได้) · สินค้าที่ฉันขายดี · สต็อก · โปรที่เข้าเงื่อนไข
create or replace function public.lead_advice(p_round uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r public.lead_rounds; l public.leads; me uuid; c jsonb; key text; t0 timestamptz := now() - interval '180 days';
  sim uuid[]; res jsonb; skus text[];
begin
  select * into r from public.lead_rounds where id = p_round;
  if r.id is null or not (r.employee_id = public.my_employee() or public.is_active_user()) then raise exception 'ไม่มีสิทธิ์ดูลีดนี้'; end if;
  select * into l from public.leads where id = r.lead_id;
  me := coalesce(r.employee_id, public.my_employee());
  c := public._promo_ctx(p_round) - 'fields';
  key := lower(coalesce(nullif(trim(l.data ->> 'code'), ''), nullif(trim(l.data ->> 'p'), ''), ''));
  -- ลีดแบบเดียวกัน = รหัสสินค้าเดิม (หรือชื่อสินค้า) เดียวกัน ที่มีการโทรใน 180 วัน (ไม่รวมลีดนี้)
  select array_agg(x.id) into sim from (
    select r2.id from public.lead_rounds r2 join public.leads l2 on l2.id = r2.lead_id
    where key <> '' and l2.id <> l.id and lower(coalesce(nullif(trim(l2.data ->> 'code'), ''), nullif(trim(l2.data ->> 'p'), ''), '')) = key
      and exists (select 1 from public.lead_events ev where ev.round_id = r2.id and ev.kind = 'update' and ev.at >= t0)
    order by r2.updated_at desc limit 3000) x;
  sim := coalesce(sim, '{}');
  with calls as (select ev.round_id, ev.at, not coalesce((o.flags ->> 'no_contact')::boolean, false) k, coalesce((o.flags ->> 'needs_order')::boolean, false) s
                 from public.lead_events ev left join public.lead_field_options o on o.field_key = 'last' and o.label = ev.detail -> 'values' ->> 'last'
                 where ev.round_id = any(sim) and ev.kind = 'update' and coalesce(ev.detail -> 'values' ->> 'last', '') <> '' and ev.at >= t0),
  sales as (select s.* from public.lead_sales s where s.deleted_at is null and s.round_id = any(sim)),
  bought as (select i ->> 'sku' sku, max(i ->> 'name') name, count(distinct s.id) orders, sum(coalesce((i ->> 'qty')::numeric, 0)) units
             from sales s cross join jsonb_array_elements(s.items) i where not coalesce((i ->> 'gift')::boolean, false) and coalesce(i ->> 'sku', '') <> '' group by 1),
  mine as (select i ->> 'sku' sku, max(i ->> 'name') name, count(distinct s.id) orders, sum(coalesce((i ->> 'qty')::numeric, 0)) units
           from public.lead_sales s cross join jsonb_array_elements(s.items) i
           where s.deleted_at is null and s.employee_id = me and s.created_at >= now() - interval '60 days'
             and not coalesce((i ->> 'gift')::boolean, false) and coalesce(i ->> 'sku', '') <> '' group by 1),
  hrs as (select extract(hour from at at time zone 'Asia/Bangkok')::int h, count(*) n, count(*) filter (where k) kc, count(*) filter (where s) sc from calls group by 1)
  select jsonb_build_object(
    'ctx', c, 'age_days', c -> 'age_days', 'abprod', l.data ->> 'abprod', 'hist', r.data ->> 'hist',
    -- ลีดนี้: โทรไปแล้วกี่ครั้งในรอบนี้ + ผลล่าสุด + รอบก่อน ๆ ของลูกค้าคนนี้
    'this_calls', (select count(*) from public.lead_events ev where ev.round_id = r.id and ev.kind = 'update' and coalesce(ev.detail -> 'values' ->> 'last', '') <> ''),
    'past', coalesce((select jsonb_agg(jsonb_build_object('round_no', r3.round_no, 'team', r3.team, 'outcome', coalesce(r3.outcome, r3.data ->> 'last'),
        'bought', (select jsonb_agg(distinct i ->> 'name') from public.lead_sales s cross join jsonb_array_elements(s.items) i where s.round_id = r3.id and s.deleted_at is null and not coalesce((i ->> 'gift')::boolean, false)))
        order by r3.round_no) from public.lead_rounds r3 where r3.lead_id = l.id and r3.id <> r.id and r3.round_no < r.round_no), '[]'::jsonb),
    'sim', jsonb_build_object('leads', (select count(distinct round_id) from calls), 'contacted', (select count(distinct round_id) from calls where k),
       'sold', (select count(distinct round_id) from calls where s),
       'my_leads', (select count(distinct c2.round_id) from calls c2 join public.lead_rounds r4 on r4.id = c2.round_id where r4.employee_id = me),
       'my_sold', (select count(distinct c2.round_id) from calls c2 join public.lead_rounds r4 on r4.id = c2.round_id where r4.employee_id = me and c2.s),
       'avg_calls_to_sell', (select round(avg(n), 1) from (select count(*) n from calls where round_id in (select round_id from calls where s) group by round_id) z)),
    'bought', coalesce((select jsonb_agg(jsonb_build_object('sku', sku, 'name', name, 'orders', orders, 'units', units) order by orders desc, units desc) from (select * from bought order by orders desc, units desc limit 5) z), '[]'::jsonb),
    'mine', coalesce((select jsonb_agg(jsonb_build_object('sku', sku, 'name', name, 'orders', orders, 'units', units) order by orders desc, units desc) from (select * from mine order by orders desc, units desc limit 5) z), '[]'::jsonb),
    'hours', coalesce((select jsonb_agg(jsonb_build_object('h', h, 'calls', n, 'contact_rate', round(100.0 * kc / n, 0), 'sold', sc) order by round(100.0 * kc / n, 0) desc, n desc) from (select * from hrs where n >= 3) z), '[]'::jsonb)
  ) into res;
  skus := array(select x ->> 'sku' from jsonb_array_elements(res -> 'bought') x union select x ->> 'sku' from jsonb_array_elements(res -> 'mine') x union select l.data ->> 'code');
  res := res || jsonb_build_object('stock', coalesce((select jsonb_object_agg(s.sku, jsonb_build_object('status', public._stock_status(s), 'available', s.available, 'days_left', s.days_left))
      from public.product_stock s where s.sku = any(skus)), '{}'::jsonb),
    'products', public._prod_related(coalesce(l.data ->> 'code', '')),
    'promos', coalesce((select jsonb_agg(jsonb_build_object('name', x ->> 'name', 'match', x -> 'match')) from (
      select x from jsonb_array_elements(public.promo_for_round(p_round) -> 'promos') x where (x ->> 'fits')::boolean limit 3) z), '[]'::jsonb));
  return res;
end; $$;
grant execute on function public.lead_advice(uuid) to authenticated;
