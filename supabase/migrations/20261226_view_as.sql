-- ดูในมุมมองพนักงาน (v1.22.0)
-- ผู้ใช้ภายในที่บทบาทมีสิทธิ์ viewAsStaff ส่ง header "x-view-as: <employee id>" มากับคำขอ
-- ทุกฟังก์ชันของแอปพนักงานที่ใช้ my_employee() จะตอบเป็นข้อมูลของพนักงานคนนั้น
-- ดูได้อย่างเดียว: คำขอที่แก้ข้อมูล (ฟังก์ชัน volatile = ธุรกรรม read-write) ถูกปฏิเสธในฐานข้อมูล
-- ขอบเขต: permissions.viewAsTeams = รายการรหัสทีมที่ดูได้ (ว่าง/ไม่มี = ทุกทีม)
-- รันซ้ำได้
begin;

create table if not exists public.view_as_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  viewer uuid not null,
  employee_id uuid not null references public.employees(id) on delete cascade
);
alter table public.view_as_log enable row level security;
drop policy if exists view_as_log_select on public.view_as_log;
create policy view_as_log_select on public.view_as_log for select using ((select public.has_perm('manageUsers')));
grant select on public.view_as_log to authenticated;

-- ตรวจว่าผู้ใช้ปัจจุบันดูมุมมองของพนักงานคนนี้ได้ไหม (ไม่ได้ = raise)
create or replace function public._view_as_check(p_emp uuid)
returns void language plpgsql stable security definer set search_path = public as $$
declare p record; t text;
begin
  select role, active, permissions into p from public.profiles where id = auth.uid();
  if not found or not p.active or p.role = 'STAFF' or not coalesce((p.permissions ->> 'viewAsStaff')::boolean, false) then
    raise exception 'ไม่มีสิทธิ์ดูในมุมมองพนักงาน';
  end if;
  select team into t from public.employees where id = p_emp;
  if not found then raise exception 'ไม่พบพนักงาน'; end if;
  if jsonb_typeof(p.permissions -> 'viewAsTeams') = 'array' and jsonb_array_length(p.permissions -> 'viewAsTeams') > 0
     and not (p.permissions -> 'viewAsTeams') ? coalesce(t, '') then
    raise exception 'ไม่มีสิทธิ์ดูพนักงานทีม %', coalesce(t, '-');
  end if;
end; $$;

-- พนักงานที่กำลังดูแทน (null = ไม่ได้ดูแทน)
create or replace function public._view_as_target()
returns uuid language plpgsql stable security definer set search_path = public as $$
declare h text; e uuid;
begin
  h := nullif(trim(coalesce(current_setting('request.headers', true)::json ->> 'x-view-as', '')), '');
  if h is null then return null; end if;
  begin e := h::uuid; exception when others then raise exception 'x-view-as ไม่ถูกต้อง'; end;
  perform public._view_as_check(e);
  if current_setting('transaction_read_only') <> 'on' then
    raise exception 'กำลังดูในมุมมองพนักงาน: ดูได้อย่างเดียว แก้ไขข้อมูลไม่ได้';
  end if;
  return e;
end; $$;

create or replace function public.my_employee()
returns uuid language plpgsql stable security definer set search_path = public as $$
begin
  return coalesce(public._view_as_target(),
    (select employee_id from public.profiles where id = auth.uid() and active and role = 'STAFF'));
end; $$;

create or replace function public.lead_audience()
returns text language plpgsql stable security definer set search_path = public as $$
declare p record; v uuid := public._view_as_target();
begin
  if v is not null then return (select 'team:' || e.team from public.employees e where e.id = v and e.team is not null); end if;
  select role, active, employee_id into p from public.profiles where id = auth.uid();
  if not found or not p.active then return null; end if;
  if p.role = 'STAFF' then
    return (select 'team:' || e.team from public.employees e where e.id = p.employee_id and e.team is not null);
  end if;
  return p.role;
end; $$;

create or replace function public.my_info()
returns table (employee_id uuid, emp_code text, nickname text, full_name text, team text, team_name text, must_change_password boolean)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); viewing boolean := public._view_as_target() is not null;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  return query select e.id, e.emp_code, e.nickname, trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')), e.team, t.name,
    case when viewing then false else (select p.must_change_password from public.profiles p where p.id = auth.uid()) end
  from public.employees e left join public.teams t on t.code = e.team where e.id = me;
end; $$;

-- เริ่มดู: ตรวจสิทธิ์ + เก็บบันทึกว่าใครดูใคร
create or replace function public.view_as_start(p_emp uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._view_as_check(p_emp);
  insert into public.view_as_log (viewer, employee_id) values (auth.uid(), p_emp);
end; $$;

revoke all on function public._view_as_check(uuid), public._view_as_target() from public, anon, authenticated;
revoke all on function public.view_as_start(uuid) from public, anon;
grant execute on function public.view_as_start(uuid) to authenticated;

-- ผู้ดูแลระบบได้สิทธิ์นี้เป็นค่าเริ่มต้น (ทุกทีม) · บทบาทอื่นตั้งเองที่ "บทบาทและสิทธิ์"
update public.roles set permissions = permissions || '{"viewAsStaff": true}'::jsonb where code = 'ADMIN' and not permissions ? 'viewAsStaff';
update public.roles set permissions = permissions || '{"viewAsStaff": false}'::jsonb where code <> 'ADMIN' and not permissions ? 'viewAsStaff';

commit;
notify pgrst, 'reload schema';
