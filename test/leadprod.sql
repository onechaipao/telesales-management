-- ทดสอบ v1.31.3: สินค้าขายดีจากลีด (ของฉัน/รายคน/ทีม) + คำแนะนำรายลีด (รันหลัง promo.sql)
\set ON_ERROR_STOP 1
create or replace function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claim.sub', u, false) $$;
create or replace function pg_temp.fails(q text, expect text) returns void language plpgsql as $$
begin execute q; raise exception 'FAIL ควรถูกปฏิเสธ: %', q;
exception when others then if sqlerrm like 'FAIL%' then raise; end if;
  if sqlerrm not like '%' || expect || '%' then raise exception 'FAIL ข้อความผิด "%" (คาด "%")', sqlerrm, expect; end if; end; $$;
select set_config('request.headers', '{}', false);
-- ลีดใหม่สินค้าเดิมเดียวกับ P-9001 ในมือ ดา
insert into public.leads (id, order_no, order_date, data) values ('10000000-0000-0000-0000-0000000000f2', 'P-9002', current_date - 10, '{"code":"MR-HB-04-0010","p":"ยาหม่อง"}') on conflict do nothing;
insert into public.lead_rounds (id, lead_id, round_no, team, employee_id, status, assigned_at) values
  ('20000000-0000-0000-0000-0000000000f2', '10000000-0000-0000-0000-0000000000f2', 1, 'C', 'e0000000-0000-0000-0000-000000000003', 'assigned', now() - interval '1 hour') on conflict do nothing;
set role authenticated;
do $$ declare j jsonb; begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  j := public.lead_products(null, null, current_date - 6, current_date);
  if j ->> 'scope' <> 'person' or jsonb_array_length(j -> 'mine') < 1 or (j -> 'mine' -> 0 ->> 'sales') is null then raise exception 'FAIL mine %', j -> 'mine'; end if;
  if exists (select 1 from jsonb_array_elements(j -> 'team') x where x ->> 'sales' is not null) then raise exception 'FAIL team baht leaked to staff'; end if;
  if jsonb_array_length(j -> 'offer') < 1 or (j -> 'offer' -> 0 ->> 'called')::int < 1 then raise exception 'FAIL offer %', j -> 'offer'; end if;
  -- พนักงานขอดูของคนอื่น/ทั้งทีมไม่ได้ (ได้ของตัวเองเสมอ)
  j := public.lead_products('e0000000-0000-0000-0000-000000000006', 'A', current_date - 6, current_date);
  if j ->> 'scope' <> 'person' or j ->> 'team_code' <> 'C' then raise exception 'FAIL staff scope %', j ->> 'team_code'; end if;
  -- คำแนะนำรายลีด
  j := public.lead_advice('20000000-0000-0000-0000-0000000000f2');
  if (j -> 'sim' ->> 'leads')::int < 1 or jsonb_array_length(j -> 'bought') < 1 or jsonb_array_length(j -> 'mine') < 1 then raise exception 'FAIL advice %', j; end if;
  if j::text like '%"sales"%' or j::text like '%"total"%' then raise exception 'FAIL advice baht'; end if;
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000004');
  perform pg_temp.fails($q$select public.lead_advice('20000000-0000-0000-0000-0000000000f2')$q$, 'ไม่มีสิทธิ์');
  -- หัวหน้า: รายคน (เห็นยอดทีม) + ทั้งทีม (รายคน 3 อันดับ)
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
  j := public.lead_products('e0000000-0000-0000-0000-000000000003', null, current_date - 6, current_date);
  if (j -> 'team' -> 0 ->> 'sales') is null then raise exception 'FAIL sup person team sales'; end if;
  j := public.lead_products(null, 'C', current_date - 6, current_date);
  if j ->> 'scope' <> 'team' or jsonb_array_length(j -> 'people') < 1 or jsonb_array_length(j -> 'team') < 1 then raise exception 'FAIL team %', j; end if;
  if (select jsonb_array_length(x -> 'top') from jsonb_array_elements(j -> 'people') x where x ->> 'nickname' = 'ดา') < 1 then raise exception 'FAIL people top'; end if;
  perform pg_temp.fails($q$select public.lead_products(null, 'C', current_date - 200, current_date)$q$, 'ช่วงวันที่');
  -- สินค้าใกล้เคียง/ที่เกี่ยวข้อง: ปักหมุดได้เฉพาะผู้ดูแล
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  perform pg_temp.fails($q$select public.product_link_save('MR-HB-04-0010', 'A', 'similar')$q$, 'เฉพาะผู้ดูแล');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  perform public.product_link_save('MR-HB-04-0010', 'A', 'similar', 'ใช้แทนกันได้');
  perform public.product_link_save('B', 'MR-HB-04-0010', 'related');
  j := public.product_related('MR-HB-04-0010');
  if not (j -> 'similar' -> 0 ->> 'pinned')::boolean or j -> 'related' -> 0 ->> 'sku' <> 'B' or not (j ->> 'can_edit')::boolean then raise exception 'FAIL related %', j; end if;
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  j := public.lead_advice('20000000-0000-0000-0000-0000000000f2');
  if jsonb_array_length(j -> 'products' -> 'similar') < 1 or jsonb_array_length(j -> 'products' -> 'related') < 1 then raise exception 'FAIL advice products %', j -> 'products'; end if;
  if (public.product_related('A') ->> 'can_edit')::boolean then raise exception 'FAIL staff can edit'; end if;
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  perform public.product_link_delete('MR-HB-04-0010', 'B');
  if jsonb_array_length(public.product_related('MR-HB-04-0010') -> 'related') <> 0 then raise exception 'FAIL unlink'; end if;
  raise notice 'OK lead products: mine/team/offer (no baht of others), sup person/team + people top 3, per-lead advice, similar/related products + admin pins';
end $$;
reset role;
