-- บัญชีพนักงาน (v1.21.0): จัดการที่หน้าพนักงาน
--  1) สร้างหรือรีเซ็ตรหัสแล้ว ต้องเปลี่ยนรหัสตอนเข้าครั้งแรกเสมอ (ไม่ต้องติ๊กตั้งค่าแล้ว)
--  2) พนักงานเปลี่ยนเป็นสถานะที่ไม่ได้ทำงาน (เช่น ลาออก) → ปิดบัญชีเข้าระบบให้เอง (เปิดกลับต้องกดเอง)
-- รันซ้ำได้
begin;

create or replace function public._force_pw()
returns boolean language sql stable as $$ select true $$;

create or replace function public._employee_close_account()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status
     and not coalesce((select is_active from public.employee_statuses where name = new.status), false) then
    update public.profiles set active = false where employee_id = new.id and active;
  end if;
  return new;
end; $$;
revoke all on function public._employee_close_account() from public, anon, authenticated;

drop trigger if exists trg_employee_close_account on public.employees;
create trigger trg_employee_close_account after update of status on public.employees
  for each row execute function public._employee_close_account();

-- คนที่ไม่ได้ทำงานอยู่แล้วแต่บัญชียังเปิด → ปิดตอนนี้
update public.profiles p set active = false from public.employees e
where p.employee_id = e.id and p.active
  and not coalesce((select is_active from public.employee_statuses s where s.name = e.status), false);

commit;
