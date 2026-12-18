-- ทดสอบ v1.33.9: รายออเดอร์ (เลขออเดอร์ + สถานะ) สำหรับเมนูสถานะออเดอร์ของผู้ดูแล (รันหลัง retall.sql)
\set ON_ERROR_STOP 1
create or replace function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claim.sub', u, false) $$;
create or replace function pg_temp.fails(q text, expect text) returns void language plpgsql as $$
begin execute q; raise exception 'FAIL ควรถูกปฏิเสธ: %', q;
exception when others then if sqlerrm like 'FAIL%' then raise; end if;
  if sqlerrm not like '%' || expect || '%' then raise exception 'FAIL ข้อความผิด "%" (คาด "%")', sqlerrm, expect; end if; end; $$;
select set_config('request.headers', '{}', false);
do $$
declare j jsonb; rows jsonb := '[{"emp_code":"CTLS_0002","d":"2026-09-01","sold_orders":2,"sold_amount":1500,"returned_orders":1,"returned_amount":500,"pending_orders":1,"pending_amount":300,"cancelled_orders":1,"cancelled_amount":90}]';
  ords jsonb := '[{"no":"SO-1","emp_code":"CTLS_0002","d":"2026-09-01","st":"dl","bs":"Delivered","dl":1000},
    {"no":"SO-2","emp_code":"CTLS_0002","d":"2026-09-01","st":"rt","bs":"Return","rt":500,"pf":"P2","rd":"2026-09-10","rs":"ลูกค้าปฏิเสธ","sd":"2026-09-03","on":"4588142","ex":"EXT-2"},
    {"no":"SO-3","emp_code":"ctls_0002","d":"2026-09-01","st":"tr","bs":"Question","tr":300},
    {"no":"SO-4","emp_code":"CTLS_0002","d":"2026-09-01","st":"cn","bs":"Cancelled","cn":90},
    {"no":"SO-9","emp_code":"XX_9","d":"2026-09-01","st":"dl","dl":1}]';
begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  -- นำเข้าแบบเดิม (ไม่มีรายออเดอร์) = วันที่ต้องนำเข้าใหม่
  perform public.returns_daily_import('2026-09-01', '2026-09-02', rows);
  j := public.order_status_list('2026-09-01', '2026-09-30');
  if jsonb_array_length(j -> 'orders') <> 0 or not (j -> 'missing' ? '2026-09-01') then raise exception 'FAIL missing before %', j; end if;
  -- นำเข้าพร้อมรายออเดอร์ (ชุดแรก 2 ใบ + ส่งต่อ 3 ใบ)
  perform public.returns_daily_import('2026-09-01', '2026-09-02', rows, '[]', jsonb_path_query_array(ords, '$[0 to 1]'));
  perform public.bc_orders_append('2026-09-01', '2026-09-02', jsonb_path_query_array(ords, '$[2 to 4]'));
  j := public.order_status_list('2026-09-01', '2026-09-30');
  if jsonb_array_length(j -> 'orders') <> 4 or (j -> 'missing' ? '2026-09-01') then raise exception 'FAIL list %', j; end if;
  if (select string_agg(x ->> 3, ',' order by x ->> 0) from jsonb_array_elements(j -> 'orders') x) <> 'dl,rt,tr,cn' then raise exception 'FAIL status %', j -> 'orders'; end if;
  if (select (x ->> 4)::numeric from jsonb_array_elements(j -> 'orders') x where x ->> 0 = 'SO-4') <> 90 or (select x ->> 7 from jsonb_array_elements(j -> 'orders') x where x ->> 0 = 'SO-2') <> '2026-09-10' then raise exception 'FAIL amount/ret date %', j -> 'orders'; end if;
  if (select x ->> 10 from jsonb_array_elements(j -> 'orders') x where x ->> 0 = 'SO-2') <> '4588142' or (select x -> 10 from jsonb_array_elements(j -> 'orders') x where x ->> 0 = 'SO-1') <> 'null'::jsonb
     or (select ext_doc from public.bc_orders where doc_no = 'SO-2') <> 'EXT-2' then raise exception 'FAIL order_no %', j -> 'orders'; end if;
  -- ยอดเงินแยกสถานะตรงกับยอดรวมรายวัน
  if (select sum(amt_dl + amt_rt) || '/' || sum(amt_rt) || '/' || sum(amt_tr) || '/' || sum(amt_cn) from public.bc_orders where order_date = '2026-09-01')
     <> (select sold_amount || '/' || returned_amount || '/' || pending_amount || '/' || cancelled_amount from public.bc_return_daily where order_date = '2026-09-01' and employee_id = 'e0000000-0000-0000-0000-000000000003') then raise exception 'FAIL totals vs daily'; end if;
  -- นำเข้าซ้ำ = แทนที่ (ออเดอร์ที่ไม่มีในไฟล์ใหม่หายไป) · ตัวกรองคน
  perform public.returns_daily_import('2026-09-01', '2026-09-01', rows, '[]', jsonb_path_query_array(ords, '$[0 to 2]'));
  j := public.order_status_list('2026-09-01', '2026-09-30', null, 'e0000000-0000-0000-0000-000000000003');
  if jsonb_array_length(j -> 'orders') <> 3 then raise exception 'FAIL replace %', j -> 'orders'; end if;
  if jsonb_array_length((public.order_status_list('2026-09-01', '2026-09-30', 'ไม่มีทีมนี้')) -> 'orders') <> 0 then raise exception 'FAIL team filter'; end if;
  perform pg_temp.fails($q$select public.order_status_list('2026-01-01', '2026-12-31')$q$, 'ไม่เกิน 3 เดือน');
  -- พนักงานดูไม่ได้ ทั้ง RPC และตาราง
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  perform pg_temp.fails($q$select public.order_status_list('2026-09-01', '2026-09-30')$q$, 'ไม่มีสิทธิ์');
  -- พนักงาน: เฉพาะออเดอร์ของตัวเองที่ยังไม่สำเร็จ + สาเหตุ/วันที่จัดส่ง · ทีมเป็น % เท่านั้น
  j := public.my_order_status('2026-09-01', '2026-09-30');
  if jsonb_array_length(j -> 'orders') <> 2 or exists (select 1 from jsonb_array_elements(j -> 'orders') x where x ->> 2 = 'dl') then raise exception 'FAIL my orders %', j; end if;
  if (select x ->> 7 || '|' || (x ->> 8) from jsonb_array_elements(j -> 'orders') x where x ->> 0 = 'SO-2') <> 'ลูกค้าปฏิเสธ|2026-09-03' then raise exception 'FAIL reason/ship %', j -> 'orders'; end if;
  if (select x ->> 9 from jsonb_array_elements(j -> 'orders') x where x ->> 0 = 'SO-2') <> '4588142' then raise exception 'FAIL my order_no %', j -> 'orders'; end if;
  if (j -> 'me' ->> 'rt')::int < 1 or (j -> 'me' ->> 'tr')::int < 1 or (j -> 'team' is not null and (j -> 'team') ?| array['a_rt', 'a_dl', 'people']) then raise exception 'FAIL my totals/team %', j; end if;
  perform pg_temp.fails($q$select public.bc_orders_append('2026-09-01', '2026-09-02', '[]')$q$, 'ไม่มีสิทธิ์');
  raise notice 'OK order lines (+ staff own not-delivered with reason/ship date): import with/without orders (missing days), append chunks, replace, totals = daily, team/person filter, staff blocked';
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-000000000003', false);
do $$ begin perform count(*) from public.bc_orders; raise exception 'FAIL staff reads bc_orders'; exception when insufficient_privilege then raise notice 'OK bc_orders no direct read'; end $$;
reset role;
