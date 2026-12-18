\set ON_ERROR_STOP 1
-- วันที่ทุกทีมได้ 0% ต้องไม่มีอันดับ 1 (ไม่ได้แต้มลีก) · วันที่มีทีมทำยอดได้ ยังจัดอันดับตามเดิม
begin;
do $$ declare d0 date := '2026-12-17'; d1 date := '2026-12-16'; n int; w text; begin
  delete from public.tls_daily where work_date in (d0, d1);
  -- เป้ารายวัน 5,000: เป้าเดือน ธ.ค. = 5,000 × 31 วัน และไม่มีวันหยุดในตาราง
  delete from public.roster where work_date between '2026-12-01' and '2026-12-31' and employee_id in (select id from public.employees where team is not null);
  delete from public.sales_targets where month = '2026-12-01' and employee_id in (select id from public.employees where team is not null);
  insert into public.sales_targets (month, employee_id, sales) select '2026-12-01', e.id, 5000 * 31 from public.employees e where e.team is not null;
  insert into public.tls_daily (employee_id, emp_code, work_date, sales, orders) select e.id, e.emp_code, d0, 0, 0 from public.employees e where e.team is not null;
  insert into public.tls_daily (employee_id, emp_code, work_date, sales, orders) select e.id, e.emp_code, d1, case when e.team = 'C' then 4000 else 1000 end, 2 from public.employees e where e.team is not null;
  select count(*) into n from public._arena_days(d0, d0) where place is not null;
  if n <> 0 then raise exception 'FAIL all-zero day still ranked (% teams)', n; end if;
  select team into w from public._arena_days(d1, d1) where place = 1;
  if w is distinct from 'C' then raise exception 'FAIL winner on normal day = %', w; end if;
  select count(*) into n from public._arena_days(d1, d1) where place is null;
  if n <> 0 then raise exception 'FAIL normal day lost places'; end if;
  raise notice 'OK arena no-winner day';
end $$;
rollback;
