-- ทดสอบ v1.31.0: กติกาโปรโมชั่น + ตรวจสิทธิ์ตอนบันทึกออเดอร์ + รายงานโปร + สถิติจัดการลีด (รันหลัง sales.sql)
\set ON_ERROR_STOP 1
create or replace function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claim.sub', u, false) $$;
create or replace function pg_temp.fails(q text, expect text) returns void language plpgsql as $$
begin execute q; raise exception 'FAIL ควรถูกปฏิเสธ: %', q;
exception when others then if sqlerrm like 'FAIL%' then raise; end if;
  if sqlerrm not like '%' || expect || '%' then raise exception 'FAIL ข้อความผิด "%" (คาด "%")', sqlerrm, expect; end if; end; $$;
select set_config('request.headers', '{}', false);
-- ลีดใหม่ในมือ ดา (ทีม C รอบ 1) สินค้าเดิม MR-HB-04-0010
insert into public.leads (id, order_no, order_date, data) values ('10000000-0000-0000-0000-0000000000f1', 'P-9001', current_date - 40, '{"code":"MR-HB-04-0010","p":"ยาหม่อง","zone":"เหนือ"}') on conflict do nothing;
insert into public.lead_rounds (id, lead_id, round_no, team, employee_id, status, assigned_at) values
  ('20000000-0000-0000-0000-0000000000f1', '10000000-0000-0000-0000-0000000000f1', 1, 'C', 'e0000000-0000-0000-0000-000000000003', 'assigned', now() - interval '3 hours') on conflict do nothing;
set role authenticated;
do $$ declare rid uuid := '20000000-0000-0000-0000-0000000000f1'; j jsonb; p_old uuid; p_pct uuid; p_solo uuid; p_q uuid; c int; begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  -- เฉพาะลีดเก่า ทีม A/B → ใช้กับลีดนี้ไม่ได้
  p_old := public.promo_save('{"name":"ลีดเก่า AB","kind":"baht","benefit":{"amount":50},"rules":{"teams":["A","B"],"lead_kind":"old"}}');
  -- ลด 10% ลูกค้าเดิมซื้อ MR-HB* ทีม C โซนเหนือ ใช้ร่วมได้
  p_pct := public.promo_save('{"name":"ลูกค้ายาหม่อง","code":"HB10","kind":"percent","benefit":{"pct":10},"stackable":true,"rules":{"teams":["C"],"lead_skus":["MR-HB*"],"fields":[{"key":"zone","op":"eq","value":"เหนือ"}],"age_min":30}}');
  p_solo := public.promo_save('{"name":"แถมกระเป๋า","kind":"gift","benefit":{"gifts":[{"sku":"G-1","name":"กระเป๋า","qty":1}]}}');
  p_q := public.promo_save('{"name":"จำกัด 1","kind":"baht","benefit":{"amount":20},"stackable":true,"quota":1}');
  perform pg_temp.fails($q$select public.promo_save('{"name":"x","kind":"percent","benefit":{"pct":0}}')$q$, 'เปอร์เซ็นต์');
  perform pg_temp.fails($q$select public.promo_save('{"name":"x","kind":"gift","benefit":{}}')$q$, 'ของแถม');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  j := public.promo_for_round(rid);
  if (select (x ->> 'fits')::boolean from jsonb_array_elements(j -> 'promos') x where x ->> 'id' = p_old::text) then raise exception 'FAIL old promo fits'; end if;
  if (select x -> 'why_not' from jsonb_array_elements(j -> 'promos') x where x ->> 'id' = p_old::text)::text not like '%ทีม A, B%' then raise exception 'FAIL why %', j; end if;
  if not (select (x ->> 'fits')::boolean from jsonb_array_elements(j -> 'promos') x where x ->> 'id' = p_pct::text) then raise exception 'FAIL pct should fit %', j; end if;
  if (select (x ->> 'match')::int from jsonb_array_elements(j -> 'promos') x where x ->> 'id' = p_pct::text) <> 2 then raise exception 'FAIL match'; end if;
  -- ใช้โปรที่ไม่เข้าเงื่อนไข → ปฏิเสธ
  perform pg_temp.fails(format($q$select public.lead_sale_save('%s', '{"jst_order":"PX1","pay_type":"ขายได้-COD","promo_detail":[{"promo_id":"%s","discount":50}],"items":[{"sku":"A","name":"a","qty":1,"price":100}]}')$q$, rid, p_old), 'ใช้โปร');
  -- โปรเดี่ยว + โปรอื่น → ปฏิเสธ
  perform pg_temp.fails(format($q$select public.lead_sale_save('%s', '{"jst_order":"PX1","pay_type":"ขายได้-COD","promo_detail":[{"promo_id":"%s"},{"promo_id":"%s","discount":10}],"items":[{"sku":"A","name":"a","qty":1,"price":100}]}')$q$, rid, p_solo, p_pct), 'โปรเดียว');
  perform pg_temp.fails(format($q$select public.lead_sale_save('%s', '{"jst_order":"PX1","pay_type":"ขายได้-COD","promo_detail":[{"promo_id":"%s","discount":500}],"items":[{"sku":"A","name":"a","qty":1,"price":100}]}')$q$, rid, p_pct), 'มากกว่ายอด');
  -- 10% + ลด 20 ซ้อนกัน: ยอด 1,000 ลด 100 + 20 = 880
  j := public.lead_sale_save(rid, jsonb_build_object('jst_order', 'PX1', 'pay_type', 'ขายได้-COD', 'promo_detail', jsonb_build_array(jsonb_build_object('promo_id', p_pct, 'discount', 100), jsonb_build_object('promo_id', p_q, 'discount', 20)),
    'items', '[{"sku":"MR-HB-04-0010","name":"ยาหม่อง","qty":4,"price":250},{"sku":"G-9","name":"ถุงผ้า","qty":1,"price":0,"gift":true}]'::jsonb));
  if (j ->> 'total')::numeric <> 880 or (j ->> 'discount')::numeric <> 120 then raise exception 'FAIL total %', j; end if;
  if j ->> 'note' not like '%MR-HB-04-0010/ยาหม่อง/4/แถม/G-9/ถุงผ้า/1/โปร HB10 -฿100.00/โปร จำกัด 1 -฿20.00/จากP-9001/฿880.00' then raise exception 'FAIL note %', j ->> 'note'; end if;
  -- แก้ออเดอร์เดิม: โปรครบสิทธิ์แล้วยังแก้ได้ · ออเดอร์ใหม่ใช้ไม่ได้
  j := public.lead_sale_save(rid, jsonb_build_object('id', j ->> 'id', 'jst_order', 'PX1', 'pay_type', 'ขายได้-COD', 'promo_detail', jsonb_build_array(jsonb_build_object('promo_id', p_q, 'discount', 20)),
    'items', '[{"sku":"MR-HB-04-0010","name":"ยาหม่อง","qty":1,"price":250}]'::jsonb));
  if (j ->> 'total')::numeric <> 230 then raise exception 'FAIL edit %', j; end if;
  perform pg_temp.fails(format($q$select public.lead_sale_save('%s', '{"jst_order":"PX2","pay_type":"ขายได้-COD","promo_detail":[{"promo_id":"%s","discount":20}],"items":[{"sku":"A","name":"a","qty":1,"price":100}]}')$q$, rid, p_q), 'ครบจำนวนสิทธิ์');
  -- แบบเดิม promo_id ยังใช้ได้
  j := public.lead_sale_save(rid, jsonb_build_object('jst_order', 'PX3', 'pay_type', 'ขายได้-COD', 'promo_id', p_solo, 'items', '[{"sku":"A","name":"a","qty":1,"price":100},{"sku":"G-1","name":"กระเป๋า","qty":1,"price":0,"gift":true}]'::jsonb));
  if j ->> 'note' not like '%/แถม/G-1/กระเป๋า/1/โปร แถมกระเป๋า/จาก%' then raise exception 'FAIL gift note %', j ->> 'note'; end if;
  -- บันทึกผลการโทร 2 ครั้ง (ไม่รับสาย แล้ว ขายได้)
  perform public.lead_update_round(rid, '{"last":"ไม่รับสาย"}');
  -- สถิติของฉัน
  j := public.my_lead_stats(current_date - 6, current_date);
  if (j -> 'me' ->> 'calls')::int < 1 or (j -> 'me' ->> 'orders')::int < 2 or (j -> 'team' ->> 'n')::int < 1 then raise exception 'FAIL my stats %', j -> 'me'; end if;
  if j -> 'team' -> 'median' ? 'sales' or j -> 'team' -> 'median' ? 'aov' then raise exception 'FAIL team baht leaked'; end if;
  if jsonb_array_length(j -> 'detail' -> 'days') <> 7 or jsonb_array_length(j -> 'detail' -> 'outcomes') < 1 then raise exception 'FAIL detail %', j -> 'detail'; end if;
  if (j -> 'me' ->> 'fc_med_min') is null then raise exception 'FAIL first call %', j -> 'me'; end if;
  perform pg_temp.fails($q$select public.lead_stats_team('C', current_date - 6, current_date)$q$, 'ไม่มีสิทธิ์');
  perform pg_temp.fails($q$select public.promo_report(current_date - 6, current_date)$q$, 'ไม่มีสิทธิ์');
  perform pg_temp.fails($q$select public.my_lead_stats(current_date - 200, current_date)$q$, 'ช่วงวันที่');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
  j := public.lead_stats_team('C', current_date - 6, current_date);
  if jsonb_array_length(j -> 'rows') < 1 then raise exception 'FAIL team rows %', j; end if;
  j := public.lead_stats_person('e0000000-0000-0000-0000-000000000003', current_date - 6, current_date);
  if j -> 'person' ->> 'nickname' <> 'ดา' then raise exception 'FAIL person'; end if;
  j := public.promo_report(current_date - 6, current_date);
  select count(*) into c from jsonb_array_elements(j) x where x -> 'promo_ids' ? p_q::text;
  if c <> 1 then raise exception 'FAIL report %', c; end if;
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  if public.promo_delete(p_q) <> 'closed' then raise exception 'FAIL delete used'; end if;
  if public.promo_delete(p_old) <> 'deleted' then raise exception 'FAIL delete unused'; end if;
  raise notice 'OK promo rules/fit/why, stacking, quota, gift + discount note, report, lead stats (me vs team, no baht), team/person for sup';
end $$;
reset role;
