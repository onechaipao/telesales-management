\set ON_ERROR_STOP 1
-- v1.33.24: ยอดวันนี้จากลีด (รวม lead_sales) ใช้ในการ์ดเป้าวันนี้ · ไต่อันดับวันนี้ · ความท้าทายรายวัน
begin;
select set_config('request.headers', '{}', true);
do $$ declare me uuid := 'e0000000-0000-0000-0000-000000000003'; t date := public._bkk_today(); rid uuid; lid uuid; j jsonb; r record; n int; begin
  select id, lead_id into rid, lid from public.lead_rounds where status <> 'closed' order by id limit 1;
  update public.lead_rounds set employee_id = me, status = 'assigned', assigned_at = coalesce(assigned_at, now()) where id = rid;
  delete from public.tls_daily where work_date in (t, t - 1);
  delete from public.roster where employee_id = me and date_trunc('month', work_date) = date_trunc('month', t);
  delete from public.sales_targets where employee_id = me and month = date_trunc('month', t)::date;
  insert into public.sales_targets (month, employee_id, sales) values (date_trunc('month', t)::date, me, 2000 * extract(day from date_trunc('month', t) + interval '1 month - 1 day'));
  insert into public.tls_daily (employee_id, emp_code, work_date, sales, orders) values (me, 'CTLS_0002', t - 1, 100, 1);
  insert into public.lead_sales (round_id, lead_id, employee_id, jst_order, pay_type, items, total, note_text)
    values (rid, lid, me, '9990001', 'ขายได้-COD', '[]', 500, 'x');
  if public._mission_value(array[me], 'sales', t, t) < 500 then raise exception 'FAIL day mission sales not from leads'; end if;
  if public._mission_value(array[me], 'pct_target', t, t) < 25 then raise exception 'FAIL day mission pct'; end if;
  if (select sold from public._mission_leads(array[me], t, t, null)) < 1 or (select amt from public._mission_leads(array[me], t, t, null)) < 500 then raise exception 'FAIL lead mission ignores form sales'; end if;
  if public._mission_value(array[me], 'sales', t - 1, t) <> 100 then raise exception 'FAIL multi-day mission should stay BC: %', public._mission_value(array[me], 'sales', t - 1, t); end if;
  perform set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-000000000003', true);
  set local role authenticated;
  j := public.my_today_leads();
  if (j ->> 'amt')::numeric < 500 or (j ->> 'sold')::int < 1 then raise exception 'FAIL my_today_leads ignores lead_sales %', j; end if;
  select * into r from public.my_leaderboard('day') x where x.is_me;
  if r.orders < 1 or r.pct_target is null or r.pct_target < 25 then raise exception 'FAIL leaderboard day from leads % %', r.orders, r.pct_target; end if;
  if r.qa_score is not null or r.return_rate is not null then raise exception 'FAIL day month-only metrics'; end if;
  select count(*) into n from public.my_leaderboard('month'); if n < 1 then raise exception 'FAIL month board empty'; end if;
  raise notice 'OK today from leads (+ day missions from leads, lead missions count form sales, multi-day stays BC): amt % orders % pct %', j ->> 'amt', r.orders, r.pct_target;
end $$;
rollback;
