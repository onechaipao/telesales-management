\set ON_ERROR_STOP 1
create or replace function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claim.sub', u, false) $$;
select set_config('request.headers', '{}', false);
update public.leads set data = data || '{"code": "SKU-TEST-1", "abprod": "สินค้าเสนอ"}' where id = (select lead_id from public.lead_rounds where status = 'assigned' order by id limit 1);
set role authenticated;
do $$ declare j jsonb; begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  j := public.stock_import('[{"sku":"SKU-TEST-1","name":"สินค้าทดสอบ","available":0,"on_hand":5,"image":"https://x/1.png"},{"sku":"SKU-TEST-2","name":"สินค้าเสนอ","available":3,"alert_level":5},{"sku":"SKU-TEST-3","name":"สินค้าเสนอ","available":50,"days_left":30}]', 'f.xlsx');
  if (j ->> 'rows')::int <> 3 then raise exception 'FAIL import %', j; end if;
  j := public.stock_lookup(array['SKU-TEST-1'], array['สินค้าเสนอ']);
  if j -> 'codes' -> 'SKU-TEST-1' ->> 'status' <> 'out' or j -> 'names' -> 'สินค้าเสนอ' ->> 'sku' <> 'SKU-TEST-3' then raise exception 'FAIL lookup %', j; end if;
  j := public.stock_import('[{"sku":"SKU-TEST-2","name":"สินค้าเสนอ","available":3,"alert_level":5}]', 'g.xlsx');
  if (j ->> 'not_in_file')::int < 2 then raise exception 'FAIL not_in_file %', j; end if;
  j := public.stock_overview();
  if not exists (select 1 from jsonb_array_elements(j -> 'all') x where x ->> 'sku' = 'SKU-TEST-2' and x ->> 'status' = 'low') then raise exception 'FAIL overview low'; end if;
  if not exists (select 1 from jsonb_array_elements(j -> 'in_leads') x where x ->> 'code' = 'SKU-TEST-1') then raise exception 'FAIL in_leads %', j -> 'in_leads'; end if;
  j := public.daily_report(current_date);
  if jsonb_array_length(j) = 0 or (j -> 0) ->> 'held' is null then raise exception 'FAIL daily_report %', j; end if;
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
  j := public.stock_lookup(array['SKU-TEST-1'], null);
  if j -> 'codes' -> 'SKU-TEST-1' is null then raise exception 'FAIL staff lookup'; end if;
  begin perform public.daily_report(current_date); raise exception 'FAIL staff report allowed'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
  begin perform public.stock_import('[{"sku":"x"}]'); raise exception 'FAIL staff import allowed'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
  raise notice 'OK stock import/lookup/overview + daily_report';
end $$;
reset role;
set role authenticated;
do $$ declare j jsonb; begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  j := public.daily_sales_feed(current_date);
  if jsonb_typeof(j) <> 'array' then raise exception 'FAIL feed %', j; end if;
  raise notice 'OK daily_sales_feed (% rows)', jsonb_array_length(j);
end $$;
reset role;
