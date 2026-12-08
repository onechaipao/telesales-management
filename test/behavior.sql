\set ON_ERROR_STOP 1
\set bc `cat bc_rows.json`
\set pdr `cat pd_rows.json`
create table if not exists public.tmp_payload (name text primary key, data jsonb);
insert into public.tmp_payload values ('bc', :'bc'::jsonb), ('pd', :'pdr'::jsonb) on conflict (name) do update set data = excluded.data;
grant select on public.tmp_payload to authenticated;
insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111', 'sup@x.com'), ('22222222-2222-2222-2222-222222222222', 'exec@x.com') on conflict do nothing;
select email, permissions from public.profiles order by email;

-- ===== as viewer (executive)
set role authenticated;
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);
select count(*) as viewer_sees_shift_types from public.shift_types;
do $$ begin
  begin insert into public.employees (emp_code) values ('X_1'); raise exception 'FAIL viewer insert allowed';
  exception when insufficient_privilege then raise notice 'OK viewer cannot insert employees'; end;
  begin perform public.import_begin('bc_sales', 'x', array['2026-11-01'::date]); raise exception 'FAIL viewer import allowed';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'OK viewer cannot import: %', sqlerrm; end;
  begin perform public.admin_set_profile('22222222-2222-2222-2222-222222222222', '{"manageUsers":true}', true); raise exception 'FAIL self-promote';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'OK viewer cannot self-promote'; end;
end $$;
select count(*) as viewer_audit_rows from public.audit_log;

-- ===== as supervisor (first user = admin)
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
\timing on
do $$ declare b uuid; n int; res jsonb; dates date[]; ch jsonb; i int; total int;
begin
  select array_agg(distinct (r->>'work_date')::date) into dates from jsonb_array_elements((select data from public.tmp_payload where name='bc')) r;
  b := public.import_begin('bc_sales', 'BC_export.csv', dates);
  total := jsonb_array_length((select data from public.tmp_payload where name='bc'));
  i := 0;
  while i < total loop
    select jsonb_agg(x) into ch from (select x from jsonb_array_elements((select data from public.tmp_payload where name='bc')) with ordinality t(x, o) where o > i and o <= i + 2000) s;
    n := public.import_rows(b, 'sales_bc', ch); i := i + 2000;
  end loop;
  res := public.import_finish(b);
  raise notice 'BC import result %', res;
end $$;
-- create employees from BC codes (what the app's "create missing employees" does)
insert into public.employees (emp_code, first_name, last_name, nickname, team)
select distinct on (code) code, split_part(name, ' ', 1), split_part(name, ' ', 2), nick, case when code like 'SCM%' then 'SCM' else left(code, 1) end
from (select btrim(split_part(raw_salesperson, '/', 1)) code,
             btrim(regexp_replace(split_part(raw_salesperson, '/', 2), '\s*\(.*\)\s*$', '')) name,
             substring(raw_salesperson from '\(([^)]*)\)\s*$') nick
      from public.sales_bc) s;
select count(*) employees, (select count(*) from public.sales_bc where employee_id is null) bc_rows_unlinked_emp from public.employees;
do $$ declare b uuid; res jsonb; dates date[];
begin
  select array_agg(distinct (r->>'work_date')::date) into dates from jsonb_array_elements((select data from public.tmp_payload where name='pd')) r;
  b := public.import_begin('page_report', 'Facebook_page_sale_report.xlsx', dates);
  perform public.import_rows(b, 'page_daily', (select data from public.tmp_payload where name='pd'));
  res := public.import_finish(b);
  raise notice 'FB import result %', res;
end $$;
-- create pages from every unmatched Facebook page name + BC shop name
insert into public.pages (name, jst_name)
select distinct on (public.norm_name(raw_page_name)) raw_page_name, jst_shop from public.page_daily where page_id is null
on conflict (name) do nothing;
insert into public.pages (name)
select distinct on (public.norm_name(raw_shop)) raw_shop from public.sales_bc where page_id is null
  and not exists (select 1 from public.page_aliases a where a.alias_norm = public.norm_name(raw_shop))
on conflict (name) do nothing;
select (select count(*) from public.pages) pages, (select count(*) from public.page_aliases) aliases,
       (select count(*) from public.sales_bc where page_id is null) bc_unlinked, (select count(*) from public.page_daily where page_id is null) fb_unlinked;
-- totals reconcile with source
select sum(sales) bc_total from public.sales_bc;
select sum(leads) fb_leads, sum(orders) fb_orders, sum(sales) fb_sales from public.page_daily;

-- re-import one BC day replaces rather than duplicates
do $$ declare b uuid; begin
  b := public.import_begin('bc_sales', 'BC_day1_again.csv', array['2026-11-01'::date]);
  perform public.import_rows(b, 'sales_bc', (select jsonb_agg(r) from jsonb_array_elements((select data from public.tmp_payload where name='bc')) r where r->>'work_date' = '2026-11-01'));
  raise notice 'reimport %', public.import_finish(b);
end $$;
select count(*) bc_rows_after_reimport, sum(sales) from public.sales_bc;
select kind, file_name, row_count, date_from, date_to from public.import_batches order by created_at;

-- roster + assignments for SCM team on 2026-11-10 using BC actual (simulate plan)
insert into public.roster (work_date, employee_id, shift_code)
select d::date, e.id, case when e.emp_code in ('SCM_0003') then 'A15' else 'M08' end
from public.employees e, generate_series('2026-11-01'::date, '2026-11-15', '1 day') d where e.team = 'SCM'
on conflict (work_date, employee_id) do nothing;
update public.roster set shift_code = null, leave_code = 'OFF' where work_date = '2026-11-12' and employee_id = (select id from public.employees where emp_code='SCM_0004');
do $$ begin
  begin insert into public.roster (work_date, employee_id, shift_code, leave_code) values ('2026-11-20', (select id from public.employees limit 1), 'M08', 'OFF'); raise exception 'FAIL both';
  exception when check_violation then raise notice 'OK roster cannot be both shift and leave'; end;
end $$;
insert into public.page_assignments (work_date, page_id, employee_id, shift_code)
select distinct s.work_date, s.page_id, s.employee_id, r.shift_code from public.sales_bc s
join public.employees e on e.id = s.employee_id and e.team = 'SCM'
left join public.roster r on r.employee_id = s.employee_id and r.work_date = s.work_date
where s.work_date = '2026-11-10' and s.page_id is not null;
select public.copy_assignments('2026-11-10', '2026-11-11') copied_to_11;
select public.copy_assignments('2026-11-10', '2026-11-12') copied_to_12_pim_off;
select emp_code, nickname, work_days, off_days, assigned_page_days, est_leads, sales, sales_on_plan, sales_off_plan
from public.report_employees('2026-11-01', '2026-11-15', 'SCM');
select * from public.report_daily('2026-11-09', '2026-11-12', 'SCM');
select page_name, leads, fb_sales, bc_sales, admins from public.report_pages('2026-11-01', '2026-11-15') limit 3;
select count(*) page_load_rows, max(avg_leads) from public.page_load('2026-11-16', 7);
select assigned, count(*), sum(sales) from public.plan_vs_actual('2026-11-10', '2026-11-11', null) group by 1;
select kind, count(*) from public.unmatched_names() group by 1;
reset role;
select action, table_name, count(*) from public.audit_log group by 1, 2 order by 2, 1;
