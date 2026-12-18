-- ทดสอบ v1.33.9 หน้าแรกพนักงาน: ตัวเลขลีดเมื่อวาน + ผลศึกเมื่อวาน (ไม่มียอดเงินของคนอื่น)
\set ON_ERROR_STOP 1
select set_config('request.headers', '{}', false);
set role authenticated;
select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-000000000003', false);
do $$
declare j jsonb; a jsonb;
begin
  j := public.my_today_leads();
  if not (j ? 'prev' and j -> 'prev' ? 'called' and j -> 'prev' ? 'amt' and (j -> 'prev' ->> 'date')::date = (j ->> 'date')::date - 1) then raise exception 'FAIL my_today_leads prev %', j; end if;
  a := public.arena_yesterday();
  if jsonb_typeof(a) <> 'array' then raise exception 'FAIL arena_yesterday %', a; end if;
  if exists (select 1 from jsonb_array_elements(a) x where x ? 'amt' or x ? 'target' or x ->> 'team' is null) then raise exception 'FAIL arena_yesterday leaks baht %', a; end if;
  raise notice 'OK home: my_today_leads prev (yesterday), arena_yesterday teams pct only (no baht)';
end $$;
reset role;
