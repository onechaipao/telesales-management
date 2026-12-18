-- v1.31.5 แก้การเลือกสินค้าใกล้เคียง/ที่เกี่ยวข้อง
-- เดิม: ใกล้เคียง = หมวดเดียวกันอย่างเดียว เรียงตามยอดขาย 30 วัน (ไม่ดูชนิดสินค้า ไม่ดูประวัติลูกค้า) · สินค้าที่ฉันขายเก่งไม่กรองหมวด/ชนิด
-- ใหม่: ให้คะแนนจาก ชนิดสินค้า (ตระกูลรหัส SKU ตัดเลขท้าย + คำแรกของชื่อ) และหมวดหมู่ · ต้องตรงอย่างน้อยหนึ่งอย่างถึงจะแนะนำ
--       ใช้ประวัติลูกค้า (ลีดทุกรอบของออเดอร์นี้ + ลีดอื่นของลูกค้าเบอร์เดียวกันถ้ามีเบอร์) ทั้งสินค้าเดิมและที่เคยซื้อจากลีด
create or replace function public._prod_family(p_sku text) returns text language sql immutable as $$
  select nullif(regexp_replace(upper(trim(coalesce(p_sku, ''))), '[-_ ./]*[0-9]+$', ''), '')
$$;
create or replace function public._prod_word(p_name text) returns text language sql immutable as $$
  select nullif(lower(split_part(regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g'), ' ', 1)), '')
$$;

drop function if exists public._prod_related(text);
create or replace function public._prod_related(p_sku text, p_name text default null, p_hist text[] default '{}')
returns jsonb language sql stable security definer set search_path = public as $$
  with base as (select coalesce((select category from public.product_stock where lower(sku) = lower(p_sku) and coalesce(category, '') <> '' limit 1), '') cat,
                       public._prod_family(p_sku) fam,
                       public._prod_word(coalesce((select name from public.product_stock where lower(sku) = lower(p_sku) limit 1), p_name)) wrd),
  hist as (select lower(h) h from unnest(coalesce(p_hist, '{}')) h where coalesce(h, '') <> ''),
  pin as (select case when lower(l.sku) = lower(p_sku) then l.related_sku else l.sku end other, l.kind, l.note from public.product_links l where lower(p_sku) in (lower(l.sku), lower(l.related_sku))),
  cand as (select s.sku, s.available, s.sales_30,
             (public._prod_family(s.sku) is not null and public._prod_family(s.sku) = base.fam) f,
             (base.cat <> '' and s.category = base.cat) c,
             (base.wrd is not null and length(base.wrd) >= 2 and public._prod_word(s.name) = base.wrd) w,
             lower(s.sku) in (select h from hist) b
           from public.product_stock s, base
           where lower(s.sku) <> lower(p_sku) and coalesce(s.in_latest, true) and s.sku not in (select other from pin)),
  sim as (select other sku, 0 ord, true pinned, note, 99 sc, false b, null::text why from pin where kind = 'similar'
          union all
          select sku, 1, false, null, (case when f then 3 else 0 end) + (case when w then 2 else 0 end) + (case when c then 2 else 0 end), b,
                 concat_ws(' · ', case when f or w then 'ชนิดเดียวกัน' end, case when c then 'หมวดเดียวกัน' end)
          from cand where f or w or c),
  sim2 as (select z.*, x from sim z cross join lateral public._prod_brief(z.sku) x
           order by z.ord, z.sc desc, z.b desc, ((x ->> 'available')::numeric > 0) desc nulls last, (x ->> 'sales_30')::numeric desc nulls last limit 6),
  -- ซื้อคู่กัน: นับจากออเดอร์ที่มีสินค้าตัวนี้ หรือสินค้าที่ลูกค้าคนนี้เคยซื้อ · ไม่เสนอของที่ลูกค้ามีอยู่แล้ว
  src as (select lower(p_sku) k union select h from hist),
  co as (select i2 ->> 'sku' sku, count(distinct s.id) n, max(i2 ->> 'name') name
         from public.lead_sales s cross join jsonb_array_elements(s.items) i cross join jsonb_array_elements(s.items) i2
         where s.deleted_at is null and lower(i ->> 'sku') in (select k from src) and lower(i2 ->> 'sku') not in (select k from src)
           and coalesce(i2 ->> 'sku', '') <> '' and not coalesce((i2 ->> 'gift')::boolean, false) group by 1),
  st as (select distinct i2 ->> 'sku' sku, p.name pname from public.promotions p cross join jsonb_array_elements(p.items) i cross join jsonb_array_elements(p.items) i2
         where p.active and p.kind = 'set' and lower(i ->> 'sku') in (select k from src) and lower(i2 ->> 'sku') not in (select k from src)),
  rel as (select other sku, 0 ord, true pinned, note, null::bigint n, null::text pname from pin where kind = 'related'
          union all select co.sku, 1, false, null, co.n, null from co where co.sku not in (select other from pin)
          union all select st.sku, 2, false, null, null, st.pname from st where st.sku not in (select other from pin) and st.sku not in (select sku from co)),
  rel2 as (select distinct on (sku) * from rel order by sku, ord),
  rel3 as (select z.*, x from rel2 z cross join lateral public._prod_brief(z.sku) x order by z.ord, z.n desc nulls last, ((x ->> 'available')::numeric > 0) desc nulls last limit 6)
  select jsonb_build_object(
    'similar', coalesce((select jsonb_agg(x || jsonb_build_object('pinned', pinned, 'note', note, 'bought_before', b,
        'why', case when pinned then 'ผู้ดูแลแนะนำ' else why || case when b then ' · ลูกค้าเคยซื้อ' else '' end end)) from sim2), '[]'::jsonb),
    'related', coalesce((select jsonb_agg(x || jsonb_build_object('pinned', pinned, 'note', note, 'name', coalesce(x ->> 'name', (select name from co where co.sku = rel3.sku)),
        'why', case when pinned then 'ผู้ดูแลแนะนำ' when n is not null then format('ลูกค้าซื้อคู่กัน %s ออเดอร์', n) else 'อยู่ในโปรเซ็ต ' || pname end)) from rel3), '[]'::jsonb))
$$;
revoke all on function public._prod_related(text, text, text[]) from public, anon, authenticated;

create or replace function public.product_related(p_sku text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_active_user() and public.my_employee() is null then raise exception 'ไม่มีสิทธิ์'; end if;
  return public._prod_related(p_sku) || jsonb_build_object('can_edit', public.has_perm('manageLeads') or public.has_perm('manageSales') or public.has_perm('manageUsers'));
end; $$;

-- เบอร์ลูกค้า (ถ้าไฟล์ลีดมีคอลัมน์เบอร์) ใช้รวมประวัติข้ามออเดอร์
create or replace function public._lead_phone(l public.leads) returns text language sql immutable as $$
  select nullif(right(regexp_replace(coalesce(l.data ->> 'tel', l.data ->> 'phone', l.raw ->> 'เบอร์โทร', l.raw ->> 'เบอร์โทรศัพท์', l.raw ->> 'โทรศัพท์',
    l.raw ->> 'เบอร์', l.raw ->> 'phone', l.raw ->> 'tel', l.raw ->> 'Phone', l.raw ->> 'Tel', ''), '\D', '', 'g'), 9), '')
$$;

create or replace function public.lead_advice(p_round uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r public.lead_rounds; l public.leads; me uuid; c jsonb; key text; t0 timestamptz := now() - interval '180 days';
  sim uuid[]; res jsonb; skus text[]; ph text; cl uuid[]; hist text[]; fam text[]; wrd text[]; cats text[];
begin
  select * into r from public.lead_rounds where id = p_round;
  if r.id is null or not (r.employee_id = public.my_employee() or public.is_active_user()) then raise exception 'ไม่มีสิทธิ์ดูลีดนี้'; end if;
  select * into l from public.leads where id = r.lead_id;
  me := coalesce(r.employee_id, public.my_employee());
  c := public._promo_ctx(p_round) - 'fields';
  -- ประวัติลูกค้า: ออเดอร์นี้ทุกรอบ + ออเดอร์อื่นที่เบอร์เดียวกัน (ถ้ามีเบอร์ในไฟล์ลีด)
  ph := public._lead_phone(l);
  if length(coalesce(ph, '')) < 9 then ph := null; end if;
  select array_agg(x.id) into cl from public.leads x where x.id = l.id or (ph is not null and public._lead_phone(x) = ph);
  select array_agg(distinct k) into hist from (
    select nullif(trim(x.data ->> 'code'), '') k from public.leads x where x.id = any(cl)
    union select i ->> 'sku' from public.lead_sales s join public.lead_rounds r5 on r5.id = s.round_id cross join jsonb_array_elements(s.items) i
      where r5.lead_id = any(cl) and s.deleted_at is null and not coalesce((i ->> 'gift')::boolean, false)) z where coalesce(k, '') <> '';
  hist := coalesce(hist, '{}');
  select array_agg(distinct public._prod_family(h)) filter (where public._prod_family(h) is not null) into fam from unnest(hist) h;
  select array_agg(distinct w) filter (where length(w) >= 2) into wrd from (
    select public._prod_word(coalesce(s.name, x.data ->> 'p')) w from public.leads x left join public.product_stock s on lower(s.sku) = lower(x.data ->> 'code') where x.id = any(cl)
    union select public._prod_word(s.name) from public.product_stock s where lower(s.sku) = any(select lower(h) from unnest(hist) h)) z;
  select array_agg(distinct s.category) filter (where coalesce(s.category, '') <> '') into cats from public.product_stock s where lower(s.sku) = any(select lower(h) from unnest(hist) h);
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
             and not coalesce((i ->> 'gift')::boolean, false) and coalesce(i ->> 'sku', '') <> ''
             and (public._prod_family(i ->> 'sku') = any(coalesce(fam, '{}')) or public._prod_word(i ->> 'name') = any(coalesce(wrd, '{}'))
                  or exists (select 1 from public.product_stock ps where lower(ps.sku) = lower(i ->> 'sku') and ps.category = any(coalesce(cats, '{}'))))
           group by 1),
  -- สินค้าที่ลูกค้าคนนี้เคยซื้อ (ออเดอร์เดิม + ที่ขายได้จากลีด)
  cust as (select x.data ->> 'code' sku, x.data ->> 'p' name, x.order_date d, 'ออเดอร์เดิม ' || x.order_no src from public.leads x where x.id = any(cl) and coalesce(x.data ->> 'code', x.data ->> 'p', '') <> ''
           union all select i ->> 'sku', i ->> 'name', s.created_at::date, 'ขายได้จากลีด' from public.lead_sales s join public.lead_rounds r5 on r5.id = s.round_id cross join jsonb_array_elements(s.items) i
           where r5.lead_id = any(cl) and s.deleted_at is null and not coalesce((i ->> 'gift')::boolean, false)),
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
    'cust', coalesce((select jsonb_agg(jsonb_build_object('sku', sku, 'name', name, 'times', n, 'last', d) order by d desc nulls last) from (
        select coalesce(sku, name) k, max(sku) sku, max(name) name, count(*) n, max(d) d from cust group by 1 order by max(d) desc nulls last limit 8) z), '[]'::jsonb),
    'cust_leads', coalesce(array_length(cl, 1), 1),
    'hours', coalesce((select jsonb_agg(jsonb_build_object('h', h, 'calls', n, 'contact_rate', round(100.0 * kc / n, 0), 'sold', sc) order by round(100.0 * kc / n, 0) desc, n desc) from (select * from hrs where n >= 3) z), '[]'::jsonb)
  ) into res;
  skus := array(select x ->> 'sku' from jsonb_array_elements(res -> 'bought') x union select x ->> 'sku' from jsonb_array_elements(res -> 'mine') x union select x ->> 'sku' from jsonb_array_elements(res -> 'cust') x union select l.data ->> 'code');
  res := res || jsonb_build_object('stock', coalesce((select jsonb_object_agg(s.sku, jsonb_build_object('status', public._stock_status(s), 'available', s.available, 'days_left', s.days_left))
      from public.product_stock s where lower(s.sku) = any(select lower(k) from unnest(skus) k)), '{}'::jsonb),
    'products', public._prod_related(coalesce(l.data ->> 'code', ''), l.data ->> 'p', hist),
    'promos', coalesce((select jsonb_agg(jsonb_build_object('name', x ->> 'name', 'match', x -> 'match')) from (
      select x from jsonb_array_elements(public.promo_for_round(p_round) -> 'promos') x where (x ->> 'fits')::boolean limit 3) z), '[]'::jsonb));
  return res;
end; $$;
grant execute on function public.lead_advice(uuid) to authenticated;
