\set ON_ERROR_STOP 1
create or replace function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claim.sub', u, false) $$;
create or replace function pg_temp.fails(q text, expect text) returns void language plpgsql as $$
begin execute q; raise exception 'FAIL ควรถูกปฏิเสธ: %', q;
exception when others then if sqlerrm like 'FAIL%' then raise; end if;
  if sqlerrm not like '%' || expect || '%' then raise exception 'FAIL ข้อความผิด "%" (คาด "%")', sqlerrm, expect; end if; end; $$;
select set_config('request.headers', '{}', false);
-- ให้ลีดหนึ่งอยู่ในมือ ดา
select set_config('t.round', (select r.id::text from public.lead_rounds r where not exists (select 1 from public.lead_rounds o where o.lead_id = r.lead_id and o.id <> r.id and o.status <> 'closed') order by r.id limit 1), false);
update public.lead_rounds set employee_id = 'e0000000-0000-0000-0000-000000000003', status = 'assigned' where id = current_setting('t.round')::uuid;
set role authenticated;
do $$ declare rid uuid := current_setting('t.round')::uuid; j jsonb; pid uuid; s1 uuid; h record; c int; begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  pid := public.promo_save('{"name":"4","kind":"set","price":490,"items":[{"sku":"PP-HK-02-0046","name":"กระทะหินอ่อน","qty":1},{"sku":"PP-HK-02-0001","name":"กระทะเหล็กเผา","qty":1}]}');
  perform pg_temp.fails($q$select public.promo_save('{"name":"x","kind":"set","items":[{"sku":"a"}]}')$q$, 'อย่างน้อย 2');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  if jsonb_array_length(public.promo_list(false)) < 1 then raise exception 'FAIL promo_list staff'; end if;
  perform pg_temp.fails(format($q$select public.lead_sale_save('%s', '{"jst_order":"","pay_type":"ขายได้-COD","items":[{"sku":"A","name":"a","qty":1,"price":1}]}')$q$, rid), 'JST');
  perform pg_temp.fails(format($q$select public.lead_sale_save('%s', '{"jst_order":"J1","pay_type":"ขายได้-COD","items":[{"sku":"A","name":"a","qty":1}]}')$q$, rid), 'ราคา');
  j := public.lead_sale_save(rid, '{"jst_order":"4487411","pay_type":"ขายได้-COD","items":[{"sku":"MR-OE-02-0005","name":"กรรไกรตัดกิ่ง ยืดได้ 4 เมตร","qty":2,"price":299},{"sku":"MR-OE-01-0011","name":"หัวตัดกิ่งที่สูง","qty":2,"price":100}]}');
  s1 := (j ->> 'id')::uuid;
  if (j ->> 'total')::numeric <> 798 or j ->> 'note' not like 'ขายได้-COD/CTLS_0002 ดา/MR-OE-02-0005/กรรไกรตัดกิ่ง ยืดได้ 4 เมตร/2/MR-OE-01-0011/หัวตัดกิ่งที่สูง/2/จาก%/฿798.00' then raise exception 'FAIL note %', j; end if;
  j := public.lead_sale_save(rid, jsonb_build_object('jst_order', '4487412', 'pay_type', 'ขายได้-นัดจัดส่ง', 'promo_id', pid, 'items', '[{"sku":"PP-HK-02-0046","name":"กระทะหินอ่อน","qty":1,"price":245},{"sku":"PP-HK-02-0001","name":"กระทะเหล็กเผา","qty":1,"price":245}]'::jsonb));
  if j ->> 'note' not like 'ขายได้-นัดจัดส่ง/CTLS_0002 ดา/Set 4/PP-HK-02-0046/%' then raise exception 'FAIL set note %', j; end if;
  perform pg_temp.fails(format($q$select public.lead_sale_save('%s', '{"jst_order":"4487411","pay_type":"ขายได้-COD","items":[{"sku":"A","name":"a","qty":1,"price":1}]}')$q$, rid), 'ถูกบันทึกไปแล้ว');
  if jsonb_array_length(public.lead_sales_of(rid)) <> 2 then raise exception 'FAIL sales_of'; end if;
  perform public.lead_sale_delete(s1);
  if jsonb_array_length(public.lead_sales_of(rid)) <> 1 then raise exception 'FAIL delete'; end if;
  select count(*) into c from public.my_lead_history(rid) x where x.kind in ('sale_add', 'sale_delete') and x.detail like '%JST%';
  if c <> 3 then raise exception 'FAIL history %', c; end if;
  if jsonb_array_length(public.product_search('MR')) < 0 then raise exception 'x'; end if;
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  select sum((x ->> 'orders')::int) into c from jsonb_array_elements(public.daily_report(current_date)) x where x ->> 'emp_code' = 'CTLS_0002';
  if c < 1 then raise exception 'FAIL report orders %', c; end if;
  if jsonb_array_length(public.daily_sales_feed(current_date)) < 1 then raise exception 'FAIL feed'; end if;
  raise notice 'OK sales: JST required, multi-order, multi-item, set note, duplicate JST, delete, history, report';
end $$;
reset role;
do $$ begin
  if (select data ->> 'newo' from public.lead_rounds where id = current_setting('t.round')::uuid) <> '4487412' then raise exception 'FAIL round sync'; end if;
end $$;
