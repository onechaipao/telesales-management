\set ON_ERROR_STOP 1
do $$ declare e uuid; s text; uid uuid; begin
  select id into e from public.employees where emp_code is not null limit 1;
  select name into s from public.employee_statuses where not is_active limit 1;
  if s is null then insert into public.employee_statuses(name, is_active) values ('ลาออก_t', false) on conflict do nothing; s := 'ลาออก_t'; end if;
  select id into uid from public.profiles where employee_id = e;
  if uid is null then raise notice 'skip: no staff profile in fixtures'; return; end if;
  update public.profiles set active = true where id = uid;
  update public.employees set status = s where id = e;
  if (select active from public.profiles where id = uid) then raise exception 'FAIL account still active after leaving'; end if;
  if not public._force_pw() then raise exception 'FAIL force pw'; end if;
  raise notice 'OK staff accounts: closed on leaving, force pw always';
end $$;
