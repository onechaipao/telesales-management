-- v1.33.28 เป้ารายวันแหล่งเดียว (แบบ 3 ที่วันเลือก 18 ธ.ค.) + ลาครึ่งวัน + เทียบตารางตอนนำเข้า Runrat
-- เป้ารายวัน = เป้าเดือน × น้ำหนักวัน ÷ ผลรวมน้ำหนักวันทำงานตามแผนของเดือน
--   น้ำหนัก: วันหยุดในตาราง (OFF / PH / EXOFF ฯลฯ ที่ตั้งเป็นวันหยุด) และวัน WO = 0 · ลาครึ่งวัน = 0.5 · วันอื่น (รวมวันลาเต็มวัน) = 1
--   ยอดวัน WO เป็นโบนัส: นับรวมยอดเดือนและ % เทียบเป้า ไม่ทำให้ถึงเป้าติดกันขาด
-- เก็บผลไว้ในตาราง day_targets (คำนวณใหม่อัตโนมัติเมื่อแก้ตารางวันทำงาน เป้าเดือน หรือข้อมูลพนักงาน + ทุกคืน)
-- ชื่อ daily_targets เดิม (เลิกใช้ 15 ธ.ค.) เปลี่ยนเป็น daily_targets_old · ชื่อ daily_targets กลายเป็นวิวอ่านจาก day_targets
--   ทุกฟังก์ชันที่เคยอ่าน daily_targets จึงใช้เป้าชุดเดียวกับหน้าพนักงานทันที

do $$ begin
  if exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'daily_targets' and c.relkind = 'r') then
    alter table public.daily_targets rename to daily_targets_old;
    comment on table public.daily_targets_old is 'ประวัติเป้ารายวันเดิม (เลิกใช้ 2026-12-15) — ไม่มีส่วนไหนอ่านแล้ว';
  end if;
end $$;

-- ลาครึ่งวัน: วันที่มีกะ + ลาครึ่งวัน (ประเภทลาที่เปิดให้ลาครึ่งวันได้ ตั้งในข้อมูลหลัก)
alter table public.leave_types add column if not exists allow_half boolean not null default false;
alter table public.roster add column if not exists half_leave_code text references public.leave_types(code) on update cascade on delete restrict;
alter table public.staff_requests add column if not exists half boolean not null default false;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'roster_half_needs_shift') then
    alter table public.roster add constraint roster_half_needs_shift check (half_leave_code is null or shift_code is not null);
  end if;
  if not exists (select 1 from public.leave_types where allow_half) then
    update public.leave_types set allow_half = true where code in ('SL', 'BL', 'VAC');
  end if;
end $$;

create table if not exists public.day_targets (
  employee_id uuid not null references public.employees(id) on delete cascade,
  work_date date not null,
  weight numeric(3,2) not null,
  target numeric(14,2) not null,
  primary key (employee_id, work_date)
);
create index if not exists idx_day_targets_date on public.day_targets(work_date);
alter table public.day_targets enable row level security;
revoke all on public.day_targets from public, anon, authenticated;
comment on table public.day_targets is 'เป้ารายวัน (คำนวณอัตโนมัติ) = เป้าเดือน × น้ำหนักวัน ÷ ผลรวมน้ำหนัก · วันหยุด/WO น้ำหนัก 0 · ลาครึ่งวัน 0.5';

-- คำนวณเป้ารายวันของเดือน (ทุกคน หรือคนเดียว)
create or replace function public._refresh_day_targets(p_month date, p_emp uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare m0 date := date_trunc('month', p_month)::date; m1 date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
begin
  delete from public.day_targets where work_date between m0 and m1 and (p_emp is null or employee_id = p_emp);
  insert into public.day_targets (employee_id, work_date, weight, target)
  select z.employee_id, z.d, z.w, coalesce(round(z.target_sales * z.w / nullif(sum(z.w) over (partition by z.employee_id), 0), 2), 0)
  from (
    select tr.employee_id, d::date d, tr.target_sales,
      case when ro.shift_code = 'WO' or coalesce(lt.is_day_off, false) then 0 when ro.half_leave_code is not null then 0.5 else 1 end::numeric w
    from public._target_rows(m0, p_emp, null) tr
    cross join generate_series(m0, m1, interval '1 day') d
    left join public.roster ro on ro.employee_id = tr.employee_id and ro.work_date = d::date
    left join public.leave_types lt on lt.code = ro.leave_code
    where tr.target_sales > 0
  ) z;
end; $$;
revoke all on function public._refresh_day_targets(date, uuid) from public, anon, authenticated;

create or replace function public._dt_roster_trg() returns trigger language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in
    select distinct employee_id, date_trunc('month', work_date)::date m from (
      select employee_id, work_date from newrows union all select employee_id, work_date from oldrows) x
  loop perform public._refresh_day_targets(r.m, r.employee_id); end loop;
  return null;
end; $$;
create or replace function public._dt_roster_ins() returns trigger language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select distinct employee_id, date_trunc('month', work_date)::date m from newrows loop perform public._refresh_day_targets(r.m, r.employee_id); end loop;
  return null;
end; $$;
create or replace function public._dt_roster_del() returns trigger language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select distinct employee_id, date_trunc('month', work_date)::date m from oldrows loop perform public._refresh_day_targets(r.m, r.employee_id); end loop;
  return null;
end; $$;
drop trigger if exists day_targets_ins on public.roster;
drop trigger if exists day_targets_upd on public.roster;
drop trigger if exists day_targets_del on public.roster;
create trigger day_targets_ins after insert on public.roster referencing new table as newrows for each statement execute function public._dt_roster_ins();
create trigger day_targets_upd after update on public.roster referencing new table as newrows old table as oldrows for each statement execute function public._dt_roster_trg();
create trigger day_targets_del after delete on public.roster referencing old table as oldrows for each statement execute function public._dt_roster_del();

-- เป้าเดือนเปลี่ยน: คำนวณเดือนนั้นถึงเดือนหน้า (เป้าทีมใช้ต่อไปเดือนถัดไปจนกว่าจะตั้งใหม่)
create or replace function public._dt_target_trg() returns trigger language plpgsql security definer set search_path = public as $$
declare m date; m_from date := least(coalesce(new.month, old.month), coalesce(old.month, new.month)); m_to date := (date_trunc('month', public._bkk_today()) + interval '1 month')::date;
begin
  for m in select generate_series(greatest(m_from, (m_to - interval '24 month')::date), greatest(m_from, m_to), interval '1 month')::date loop
    perform public._refresh_day_targets(m, case when coalesce(new.team, old.team) is null then coalesce(new.employee_id, old.employee_id) end);
  end loop;
  return null;
end; $$;
drop trigger if exists day_targets_trg on public.sales_targets;
create trigger day_targets_trg after insert or update or delete on public.sales_targets for each row execute function public._dt_target_trg();

-- พนักงานเปลี่ยนสถานะ/ทีม: คำนวณเดือนก่อน เดือนนี้ เดือนหน้า
create or replace function public._dt_emp_trg() returns trigger language plpgsql security definer set search_path = public as $$
declare t date := date_trunc('month', public._bkk_today())::date;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status and new.team is not distinct from old.team then return null; end if;
  perform public._refresh_day_targets((t - interval '1 month')::date, new.id);
  perform public._refresh_day_targets(t, new.id);
  perform public._refresh_day_targets((t + interval '1 month')::date, new.id);
  return null;
end; $$;
drop trigger if exists day_targets_emp on public.employees;
create trigger day_targets_emp after insert or update of status, team on public.employees for each row execute function public._dt_emp_trg();

create or replace view public.daily_targets as
  select t.work_date, t.employee_id, t.target, 'auto'::text as source, t.weight from public.day_targets t;
comment on view public.daily_targets is 'เป้ารายวัน (อ่านจาก day_targets) · วันหยุดและวัน WO เป้า 0';
revoke all on public.daily_targets from public, anon, authenticated;

-- คำนวณครั้งแรก: ทุกเดือนที่มีเป้า (ย้อนหลังไม่เกิน 12 เดือน) ถึงเดือนหน้า
do $$ declare m date; begin
  for m in select generate_series(greatest(date_trunc('month', coalesce((select min(month) from public.sales_targets), public._bkk_today())), date_trunc('month', public._bkk_today()) - interval '12 month'),
                                  date_trunc('month', public._bkk_today()) + interval '1 month', interval '1 month')::date loop
    perform public._refresh_day_targets(m);
  end loop;
end $$;

-- ===== ลาครึ่งวัน: ยื่นคำขอ / อนุมัติ / ดูในปฏิทิน =====
drop function if exists public.my_leave_types();
create function public.my_leave_types()
returns table (code text, name text, color text, is_day_off boolean, allow_half boolean)
language sql stable security definer set search_path = public as $$
  select code, name, color, is_day_off, allow_half from public.leave_types where public.my_employee() is not null and active and requestable order by sort_order, code;
$$;

drop function if exists public.my_roster(date, date);
create function public.my_roster(p_from date, p_to date)
returns table (work_date date, shift_code text, shift_name text, start_time time, end_time time, work_mode text, leave_code text, leave_name text, note text, half_leave_code text, half_leave_name text)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  return query select r.work_date, r.shift_code, st.name, st.start_time, st.end_time, r.work_mode, r.leave_code, lt.name, r.note, r.half_leave_code, hl.name
  from public.roster r left join public.shift_types st on st.code = r.shift_code left join public.leave_types lt on lt.code = r.leave_code
    left join public.leave_types hl on hl.code = r.half_leave_code
  where r.employee_id = me and r.work_date between p_from and p_to order by 1;
end; $$;

-- ยื่นลา: p_half = ลาครึ่งวัน (วันเดียว · ประเภทลาที่เปิดให้ลาครึ่งวัน · วันนั้นต้องเป็นวันทำงาน)
drop function if exists public.submit_request(text, date, date, text, uuid, date, text);
create or replace function public.submit_request(p_kind text, p_from date, p_to date, p_leave_code text, p_with uuid, p_with_date date, p_reason text, p_half boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); rid uuid; mine text; theirs text; w text[] := '{}'; blk boolean; d date;
begin
  select mode = 'block' into blk from public.dayoff_rules where id = 1;
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if p_from is null or p_from < current_date - 31 then raise exception 'วันที่ไม่ถูกต้อง'; end if;
  if p_kind = 'leave' and coalesce(p_half, false) then
    if p_to is distinct from p_from then raise exception 'ลาครึ่งวันได้ครั้งละ 1 วัน'; end if;
    if not exists (select 1 from public.leave_types where code = p_leave_code and allow_half) then raise exception 'ประเภทลานี้ลาครึ่งวันไม่ได้'; end if;
    if exists (select 1 from public.roster where employee_id = me and work_date = p_from and shift_code is null) then raise exception 'วันนั้นเป็นวันหยุดหรือวันลาอยู่แล้ว'; end if;
    insert into public.staff_requests (employee_id, kind, date_from, date_to, leave_code, reason, half)
    values (me, 'leave', p_from, p_from, p_leave_code, nullif(trim(p_reason), ''), true) returning id into rid;
    return rid;
  end if;
  if p_kind = 'leave' then
    if p_to is null or p_to < p_from or p_to - p_from > 31 then raise exception 'ช่วงวันลาไม่ถูกต้อง (ไม่เกิน 31 วัน)'; end if;
    if not exists (select 1 from public.leave_types where code = p_leave_code) then raise exception 'ไม่รู้จักประเภทการลา'; end if;
    w := public._rule_issues(me, array(select generate_series(p_from, p_to, interval '1 day')::date), p_leave_code);
    if coalesce(blk, false) and cardinality(w) > 0 then raise exception 'ผิดกติกาวันหยุด: %', array_to_string(w, ' · '); end if;
    insert into public.staff_requests (employee_id, kind, date_from, date_to, leave_code, reason, rule_warnings)
    values (me, 'leave', p_from, p_to, p_leave_code, nullif(trim(p_reason), ''), nullif(w, '{}')) returning id into rid;
    return rid;
  end if;
  if p_kind not in ('swap', 'dayoff', 'move') then raise exception 'ประเภทคำขอไม่ถูกต้อง'; end if;
  if p_from < current_date then raise exception 'ขอสลับได้เฉพาะวันนี้หรือวันข้างหน้า'; end if;
  for d in select unnest(array[p_from, coalesce(p_with_date, p_from)]) loop
    if not exists (select 1 from public.roster where employee_id = me and work_date = d) then
      raise exception 'ยังไม่มีตารางวันหยุดของคุณวันที่ % — ให้หัวหน้านำเข้าหรือจัดตารางเดือนนั้นก่อน', to_char(d, 'DD/MM/YYYY'); end if;
  end loop;
  if p_kind = 'move' then
    if p_with_date is null or p_with_date = p_from or p_with_date < current_date then raise exception 'เลือกวันที่จะหยุดแทน'; end if;
    if public._works(me, p_from) then raise exception 'วันแรกต้องเป็นวันหยุดของคุณ (วันที่จะมาทำงานแทน)'; end if;
    if not public._works(me, p_with_date) then raise exception 'วันที่จะหยุดแทนต้องเป็นวันทำงานของคุณ'; end if;
    if exists (select 1 from public.staff_requests where status = 'pending' and employee_id = me and kind in ('dayoff', 'move')
               and (date_from in (p_from, p_with_date) or swap_date in (p_from, p_with_date))) then raise exception 'มีคำขอเกี่ยวกับวันนี้ที่ยังรออนุมัติอยู่แล้ว'; end if;
    w := public._rule_issues(me, array[p_with_date], coalesce((select leave_code from public.roster where employee_id = me and work_date = p_from), 'OFF'), array[p_from], false);
    if coalesce(blk, false) and cardinality(w) > 0 then raise exception 'ผิดกติกาวันหยุด: %', array_to_string(w, ' · '); end if;
    insert into public.staff_requests (employee_id, kind, date_from, date_to, swap_date, reason, rule_warnings)
    values (me, 'move', p_from, p_from, p_with_date, nullif(trim(p_reason), ''), nullif(w, '{}')) returning id into rid;
    return rid;
  end if;
  if p_with is null or p_with = me or not exists (select 1 from public.my_team_names() t where t.employee_id = p_with) then raise exception 'เลือกเพื่อนในทีมที่จะสลับด้วย'; end if;
  if exists (select 1 from public.staff_requests where status = 'pending' and kind in ('swap', 'dayoff') and employee_id = me and swap_with = p_with
             and (date_from in (p_from, coalesce(p_with_date, p_from)) or swap_date in (p_from, coalesce(p_with_date, p_from)))) then
    raise exception 'มีคำขอสลับกับคนนี้ในวันนี้ที่ยังรออยู่แล้ว';
  end if;
  if not exists (select 1 from public.roster where employee_id = p_with and work_date = p_from)
     or (p_kind = 'dayoff' and not exists (select 1 from public.roster where employee_id = p_with and work_date = p_with_date)) then
    raise exception 'ยังไม่มีตารางวันหยุดของเพื่อนในวันที่เลือก — ให้หัวหน้าจัดตารางก่อน'; end if;
  if p_kind = 'swap' then
    select coalesce(shift_code, leave_code) into mine from public.roster where employee_id = me and work_date = p_from;
    select coalesce(shift_code, leave_code) into theirs from public.roster where employee_id = p_with and work_date = p_from;
    if not public._works(me, p_from) then raise exception 'วันนั้นคุณไม่มีกะ — ถ้าอยากสลับวันหยุด ให้เลือก "สลับวันหยุด"'; end if;
    if not public._works(p_with, p_from) then raise exception 'วันนั้นเพื่อนไม่ได้เข้ากะ'; end if;
    if mine = theirs then raise exception 'วันนั้นทั้งสองคนอยู่กะเดียวกันแล้ว'; end if;
    insert into public.staff_requests (employee_id, kind, date_from, date_to, swap_with, swap_date, reason, partner_status)
    values (me, 'swap', p_from, p_from, p_with, p_from, nullif(trim(p_reason), ''), 'pending') returning id into rid;
  else
    if p_with_date is null or p_with_date = p_from or p_with_date < current_date then raise exception 'เลือกวันที่จะหยุดแทน'; end if;
    if public._works(me, p_from) then raise exception 'วันแรกต้องเป็นวันหยุดของคุณ'; end if;
    if not public._works(me, p_with_date) then raise exception 'วันที่จะหยุดแทนต้องเป็นวันที่คุณมีกะ'; end if;
    if not public._works(p_with, p_from) or public._works(p_with, p_with_date) then raise exception 'เพื่อนต้องเข้ากะในวันหยุดของคุณ และหยุดในวันที่คุณจะหยุดแทน'; end if;
    w := public._rule_issues(me, array[p_with_date], 'OFF', array[p_from], false)
      || public._rule_issues(p_with, array[p_from], 'OFF', array[p_with_date], false);
    if coalesce(blk, false) and cardinality(w) > 0 then raise exception 'ผิดกติกาวันหยุด: %', array_to_string(w, ' · '); end if;
    insert into public.staff_requests (employee_id, kind, date_from, date_to, swap_with, swap_date, reason, partner_status, rule_warnings)
    values (me, 'dayoff', p_from, p_from, p_with, p_with_date, nullif(trim(p_reason), ''), 'pending', nullif(w, '{}')) returning id into rid;
  end if;
  return rid;
end; $$;

-- อนุมัติ: ลาครึ่งวัน = คงกะเดิม (ไม่มีกะ = วันทำงาน D) + ใส่ประเภทลาครึ่งวัน · สลับ/ลาเต็มวัน ย้ายข้อมูลลาครึ่งวันไปด้วย
create or replace function public.decide_request(p_id uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r public.staff_requests%rowtype; d date; before jsonb := '[]'::jsonb; a public.roster%rowtype; b public.roster%rowtype;
  who text := (select email from public.profiles where id = auth.uid());
begin
  if not public.has_perm('manageRoster') then raise exception 'permission denied: ต้องมีสิทธิ์จัดกะ'; end if;
  select * into r from public.staff_requests where id = p_id for update;
  if r.id is null or r.status <> 'pending' then raise exception 'คำขอนี้ไม่ได้อยู่ในสถานะรออนุมัติ'; end if;
  if not p_approve then
    update public.staff_requests set status = 'rejected', decided_by = who, decided_at = now(), decision_note = nullif(trim(p_note), '') where id = p_id;
    return;
  end if;
  if r.kind = 'leave' and r.half then
    select * into a from public.roster where employee_id = r.employee_id and work_date = r.date_from;
    if a.id is not null and a.shift_code is null then raise exception 'วันนั้นเป็นวันหยุดหรือวันลาอยู่แล้ว ลาครึ่งวันไม่ได้'; end if;
    before := jsonb_build_array(jsonb_build_object('employee_id', r.employee_id, 'work_date', r.date_from, 'shift_code', a.shift_code, 'leave_code', a.leave_code, 'work_mode', a.work_mode, 'half_leave_code', a.half_leave_code));
    insert into public.roster (work_date, employee_id, shift_code, leave_code, half_leave_code, note, updated_at)
    values (r.date_from, r.employee_id, coalesce(a.shift_code, 'D'), null, r.leave_code, 'อนุมัติลาครึ่งวัน', now())
    on conflict (work_date, employee_id) do update set half_leave_code = excluded.half_leave_code, note = excluded.note, updated_at = now();
    update public.staff_requests set status = 'approved', decided_by = who, decided_at = now(), decision_note = nullif(trim(p_note), ''), applied = before where id = p_id;
    return;
  end if;
  if r.kind = 'move' then
    select * into a from public.roster where employee_id = r.employee_id and work_date = r.date_from;
    select * into b from public.roster where employee_id = r.employee_id and work_date = r.swap_date;
    if a.id is null or b.id is null then raise exception 'ไม่พบตารางวันหยุดของวันที่ขอ'; end if;
    before := jsonb_build_array(
      jsonb_build_object('employee_id', r.employee_id, 'work_date', r.date_from, 'shift_code', a.shift_code, 'leave_code', a.leave_code, 'work_mode', a.work_mode, 'half_leave_code', a.half_leave_code),
      jsonb_build_object('employee_id', r.employee_id, 'work_date', r.swap_date, 'shift_code', b.shift_code, 'leave_code', b.leave_code, 'work_mode', b.work_mode, 'half_leave_code', b.half_leave_code));
    update public.roster set shift_code = b.shift_code, leave_code = b.leave_code, work_mode = b.work_mode, half_leave_code = b.half_leave_code, note = 'สลับวันหยุด (อนุมัติคำขอ)', updated_at = now() where id = a.id;
    update public.roster set shift_code = a.shift_code, leave_code = a.leave_code, work_mode = a.work_mode, half_leave_code = a.half_leave_code, note = 'สลับวันหยุด (อนุมัติคำขอ)', updated_at = now() where id = b.id;
    update public.staff_requests set status = 'approved', decided_by = who, decided_at = now(), decision_note = nullif(trim(p_note), ''), applied = before where id = p_id;
    return;
  end if;
  if r.kind in ('swap', 'dayoff') and coalesce(r.partner_status, 'pending') <> 'accepted' then
    raise exception 'ยังอนุมัติไม่ได้ — เพื่อนที่ถูกขอสลับยังไม่ได้กดตกลง';
  end if;
  if r.kind = 'leave' then
    for d in select generate_series(r.date_from, r.date_to, interval '1 day')::date loop
      select * into a from public.roster where employee_id = r.employee_id and work_date = d;
      before := before || jsonb_build_array(jsonb_build_object('employee_id', r.employee_id, 'work_date', d, 'shift_code', a.shift_code, 'leave_code', a.leave_code, 'work_mode', a.work_mode, 'half_leave_code', a.half_leave_code));
      insert into public.roster (work_date, employee_id, shift_code, leave_code, work_mode, note, updated_at)
      values (d, r.employee_id, null, r.leave_code, null, 'อนุมัติคำขอลา', now())
      on conflict (work_date, employee_id) do update set shift_code = null, leave_code = excluded.leave_code, half_leave_code = null, work_mode = null, note = excluded.note, updated_at = now();
    end loop;
  else
    for d in select distinct x from unnest(array[r.date_from, r.swap_date]) x loop
      a := null; b := null;
      select * into a from public.roster where employee_id = r.employee_id and work_date = d;
      select * into b from public.roster where employee_id = r.swap_with and work_date = d;
      before := before || jsonb_build_array(
        jsonb_build_object('employee_id', r.employee_id, 'work_date', d, 'shift_code', a.shift_code, 'leave_code', a.leave_code, 'work_mode', a.work_mode, 'half_leave_code', a.half_leave_code),
        jsonb_build_object('employee_id', r.swap_with, 'work_date', d, 'shift_code', b.shift_code, 'leave_code', b.leave_code, 'work_mode', b.work_mode, 'half_leave_code', b.half_leave_code));
      delete from public.roster where work_date = d and employee_id in (r.employee_id, r.swap_with);
      if b.id is not null then
        insert into public.roster (work_date, employee_id, shift_code, leave_code, work_mode, half_leave_code, note)
        values (d, r.employee_id, b.shift_code, b.leave_code, b.work_mode, b.half_leave_code, case when r.kind = 'swap' then 'สลับกะ (อนุมัติคำขอ)' else 'สลับวันหยุด (อนุมัติคำขอ)' end);
      end if;
      if a.id is not null then
        insert into public.roster (work_date, employee_id, shift_code, leave_code, work_mode, half_leave_code, note)
        values (d, r.swap_with, a.shift_code, a.leave_code, a.work_mode, a.half_leave_code, case when r.kind = 'swap' then 'สลับกะ (อนุมัติคำขอ)' else 'สลับวันหยุด (อนุมัติคำขอ)' end);
      end if;
      update public.page_assignments pa set employee_id = case when pa.employee_id = r.employee_id then r.swap_with else r.employee_id end,
        note = coalesce(pa.note || ' · ', '') || 'ย้ายตามการสลับ'
      where pa.work_date = d and pa.employee_id in (r.employee_id, r.swap_with)
        and not exists (select 1 from public.page_assignments o where o.work_date = d and o.page_id = pa.page_id and o.employee_id <> pa.employee_id and o.employee_id in (r.employee_id, r.swap_with));
    end loop;
  end if;
  update public.staff_requests set status = 'approved', decided_by = who, decided_at = now(), decision_note = nullif(trim(p_note), ''), applied = before where id = p_id;
end; $$;

drop function if exists public.my_requests();
create or replace function public.my_requests()
returns table (id uuid, kind text, date_from date, date_to date, leave_code text, leave_name text, swap_with_name text, swap_date date,
  reason text, status text, decided_at timestamptz, decision_note text, created_at timestamptz, partner_status text, partner_note text, half boolean)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  return query select r.id, r.kind, r.date_from, r.date_to, r.leave_code, lt.name, w.nickname, r.swap_date, r.reason, r.status,
    r.decided_at, r.decision_note, r.created_at, r.partner_status, r.partner_note, r.half
  from public.staff_requests r left join public.leave_types lt on lt.code = r.leave_code left join public.employees w on w.id = r.swap_with
  where r.employee_id = me order by r.created_at desc limit 100;
end; $$;

-- กราฟผู้ดูแล + แอปพนักงาน: อ่านจากวิวเดียวกัน (วันหยุด/WO ไม่มีแถว)
create or replace function public.tsm_daily_targets(p_from date, p_to date)
returns table (work_date date, employee_id uuid, target numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_perm('manageCommission') and not public.has_perm('manageSales') and not public.has_perm('manageRoster') then raise exception 'permission denied'; end if;
  if p_to < p_from or p_to - p_from > 62 then raise exception 'ช่วงวันที่ยาวเกินไป'; end if;
  return query select t.work_date, t.employee_id, t.target::numeric from public.daily_targets t where t.work_date between p_from and p_to and t.target > 0;
end; $$;

create or replace function public.my_daily_targets(p_from date, p_to date)
returns table (work_date date, target numeric)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if p_to < p_from or p_to - p_from > 62 then raise exception 'ช่วงวันที่ยาวเกินไป'; end if;
  return query select t.work_date, t.target::numeric from public.daily_targets t where t.employee_id = me and t.work_date between p_from and p_to and t.target > 0 order by 1;
end; $$;

-- เป้าถึงวันล่าสุด = ผลรวมเป้าของวันทำงานจนถึงวันที่มีข้อมูล · per_day = เป้าต่อวันทำงาน
create or replace function public._tsm_target_rows(p_month date, p_emp uuid default null, p_team text default null)
returns table (employee_id uuid, emp_code text, nickname text, team text, target_month numeric, target_source text, days_in_month int,
  per_day numeric, data_to date, days_elapsed int, sales_to_date numeric, target_to_date numeric, work_days_left int, projected_sales numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare m0 date := date_trunc('month', p_month)::date; m1 date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date; last_d date; dim int;
begin
  dim := extract(day from m1)::int;
  select max(x.work_date) into last_d from public.tls_daily x where x.work_date between m0 and m1;
  return query
  with emps as (
    select e.id, e.emp_code, e.nickname, e.team from public.employees e
    join public.employee_statuses st on st.name = e.status and st.is_active
    where (p_emp is null or e.id = p_emp) and (p_team is null or e.team = p_team)),
  s as (select x.employee_id eid, sum(coalesce(x.sales, 0)) sales, count(*) filter (where x.sales is not null) d
        from public.tls_daily x where x.work_date between m0 and coalesce(last_d, m0 - 1) and x.employee_id in (select id from emps) group by 1),
  -- วันที่เหลือ: ลงตารางแล้ว = นับตามตาราง (กะ = ทำงาน · ลา/หยุด = ไม่ทำงาน)
  --             ยังไม่ลงตาราง = คิดตามสัดส่วนวันทำงานจริงของคนนั้นในเดือนนี้ (วันทำงาน ÷ วันที่ผ่านไป)
  r as (select ro.employee_id eid, count(*) filter (where ro.shift_code is not null) n, count(*) known from public.roster ro
        where ro.work_date > coalesce(last_d, m0 - 1) and ro.work_date <= m1 and ro.employee_id in (select id from emps) group by 1),
  t as (select tr.employee_id eid, tr.target_sales, tr.source from public._target_rows(m0, p_emp, p_team) tr),
  dt as (select x.employee_id eid, sum(x.weight) filter (where x.weight > 0) n, sum(x.target) filter (where x.work_date <= coalesce(last_d, m0 - 1)) to_date
         from public.daily_targets x where x.work_date between m0 and m1 and x.employee_id in (select id from emps) group by 1)
  select e.id, e.emp_code, e.nickname, e.team, t.target_sales, t.source, dim,
    round(t.target_sales / nullif(dt.n, 0), 2), last_d, coalesce(last_d - m0 + 1, 0)::int, coalesce(s.sales, 0),
    coalesce(dt.to_date, 0), round(w.left_days)::int,
    round(coalesce(s.sales, 0) + case when coalesce(s.d, 0) > 0 then s.sales / s.d * w.left_days else 0 end, 2)
  from emps e left join t on t.eid = e.id left join s on s.eid = e.id left join r on r.eid = e.id left join dt on dt.eid = e.id
  cross join lateral (select coalesce(r.n, 0)
      + greatest(0, (m1 - coalesce(last_d, m0 - 1)) - coalesce(r.known, 0))
        * case when coalesce(last_d - m0 + 1, 0) > 0 then coalesce(s.d, 0)::numeric / (last_d - m0 + 1) else 1 end as left_days) w
  order by e.team, e.emp_code;
end; $$;

-- % เทียบเป้า: ยอดทั้งหมดของเดือนที่มีเป้า (รวมวัน WO) ÷ เป้าของวันที่มีข้อมูล
create or replace function public.arena_board(p_period text default 'month', p_date date default null)
returns table (nickname text, emp_code text, team text, is_me boolean, orders bigint, pct_target numeric, conversion numeric, qa_score numeric, return_rate numeric, return_rate_amt numeric, level int, rank text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee(); d date := coalesce(p_date, public._bkk_today()); f date; t date;
begin
  if not public._arena_viewer() or not coalesce((public._setting('arena') ->> 'cross_board')::boolean, true) then raise exception 'ปิดอันดับทั้งบริษัทอยู่'; end if;
  if p_period not in ('day', 'week', 'month') then raise exception 'ช่วงเวลาไม่ถูกต้อง'; end if;
  if p_period = 'day' then f := d; t := d; elsif p_period = 'week' then f := date_trunc('week', d)::date; t := least(d, f + 6);
  else f := date_trunc('month', d)::date; t := least(d, (date_trunc('month', d) + interval '1 month - 1 day')::date); end if;
  return query
  select e.nickname, e.emp_code, e.team, e.id = me,
         sum(x.orders)::bigint,
         case when sum(dt.target) filter (where x.sales is not null) > 0
              then round(sum(x.sales) filter (where dt.employee_id is not null) / sum(dt.target) filter (where x.sales is not null) * 100, 1) end,
         case when sum(x.answered) > 0 then round(sum(x.orders)::numeric / sum(x.answered) * 100, 1) end,
         case when p_period = 'month' then (select round((q.staff_view ->> 'qa_score')::numeric * 100, 1) from public.qam_people q
                                            where q.employee_id = e.id and q.month = f and coalesce((q.staff_view ->> 'evaluations')::int, 0) > 0 limit 1) end,
         case when p_period = 'month' then (select round(sum(b.returned)::numeric / nullif(sum(b.orders), 0) * 100, 1) from public.v_returns_month b where b.employee_id = e.id and b.month = f) end,
         case when p_period = 'month' then (select round(sum(b.returned_amount) / nullif(sum(b.sold_amount), 0) * 100, 1) from public.v_returns_month b
                                            where b.employee_id = e.id and b.month = f) end,
         gs.level, public._rank_of_level(gs.level, public._setting('game_rules')) ->> 'rank'
  from public.employees e
  join public.employee_statuses s on s.name = e.status and s.is_active
  left join public.game_state gs on gs.employee_id = e.id
  left join public.tls_daily x on x.employee_id = e.id and x.work_date between f and t
  left join public.daily_targets dt on dt.employee_id = e.id and dt.work_date = x.work_date
  where e.team is not null
  group by e.id, e.nickname, e.emp_code, e.team, gs.level
  having count(x.work_date) > 0 or e.id = me;
end; $$;

create or replace function public.my_leaderboard(p_period text, p_date date default null)
returns table (nickname text, emp_code text, is_me boolean, orders bigint, pct_target numeric, conversion numeric, qa_score numeric, return_rate numeric, return_rate_amt numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee(); tm text; d date := coalesce(p_date, public._bkk_today()); f date; t date;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if p_period not in ('day', 'month') then raise exception 'ช่วงเวลาไม่ถูกต้อง'; end if;
  select team into tm from public.employees where id = me;
  if p_period = 'day' then
    -- วันนี้: ออเดอร์และ % เป้า นับจากยอดที่บันทึกในลีด (แบบเดียวกับศึกวันนี้) เพราะ BC เข้าช้า 1 วัน
    -- Conversion ยังใช้ข้อมูลนำเข้า (ลีดไม่มีจำนวนสายที่รับ) · QA/ตีกลับ เป็นรายเดือนเหมือนเดิม
    return query
    select r ->> 'nickname', r ->> 'emp_code', (r ->> 'employee_id')::uuid = me,
           (r ->> 'orders')::bigint,
           case when (r ->> 'target')::numeric > 0 then round((r ->> 'amt')::numeric / (r ->> 'target')::numeric * 100, 1) end,
           case when (r ->> 'answered')::numeric > 0 then round((r ->> 'tls_orders')::numeric / (r ->> 'answered')::numeric * 100, 1) end,
           null::numeric, null::numeric, null::numeric
    from jsonb_array_elements(public._daily_rows(d)) r
    where r ->> 'team' = tm
      and ((r ->> 'orders')::int > 0 or (r ->> 'amt')::numeric > 0 or (r ->> 'tls_orders') is not null
           or ((r ->> 'target')::numeric > 0 and r ->> 'leave' is null) or (r ->> 'employee_id')::uuid = me);
    return;
  end if;
  if false then f := d; t := d; else f := date_trunc('month', d)::date; t := least(d, (date_trunc('month', d) + interval '1 month - 1 day')::date); end if;
  return query
  select e.nickname, e.emp_code, e.id = me,
         sum(x.orders)::bigint,
         case when sum(dt.target) filter (where x.sales is not null) > 0
              then round(sum(x.sales) filter (where dt.employee_id is not null) / sum(dt.target) filter (where x.sales is not null) * 100, 1) end,
         case when sum(x.answered) > 0 then round(sum(x.orders)::numeric / sum(x.answered) * 100, 1) end,
         case when p_period = 'month' then (select round((q.staff_view ->> 'qa_score')::numeric * 100, 1) from public.qam_people q
                                            where q.employee_id = e.id and q.month = f and coalesce((q.staff_view ->> 'evaluations')::int, 0) > 0 limit 1) end,
         case when p_period = 'month' then (select round(sum(b.returned)::numeric / nullif(sum(b.orders), 0) * 100, 1) from public.v_returns_month b where b.employee_id = e.id and b.month = f) end,
         case when p_period = 'month' then (select round(sum(b.returned_amount) / nullif(sum(b.sold_amount), 0) * 100, 1) from public.v_returns_month b
                                            where b.employee_id = e.id and b.month = f) end
  from public.employees e
  join public.employee_statuses s on s.name = e.status and s.is_active
  left join public.tls_daily x on x.employee_id = e.id and x.work_date between f and t
  left join public.daily_targets dt on dt.employee_id = e.id and dt.work_date = x.work_date
  where e.team = tm
  group by e.id, e.nickname, e.emp_code
  having count(x.work_date) > 0 or e.id = me;
end; $$;

-- ศึกทีม/ลีก: ยอดวัน WO นับรวมยอดทีม (เป้า 0)
create or replace function public._arena_days(p_from date, p_to date)
returns table (day date, team text, pct numeric, orders int, people int, place int)
language sql stable security definer set search_path = public as $$
  with d as (
    select x.work_date as day, e.team, sum(x.sales) filter (where dt.employee_id is not null) s, sum(dt.target) filter (where x.sales is not null) tg,
           sum(x.orders)::int orders, count(distinct e.id)::int people
    from public.tls_daily x join public.employees e on e.id = x.employee_id
    left join public.daily_targets dt on dt.employee_id = x.employee_id and dt.work_date = x.work_date
    where x.work_date between p_from and p_to and e.team is not null and x.sales is not null
    group by 1, 2)
  select day, team, round(s / nullif(tg, 0) * 100, 1), orders, people,
         case when coalesce(s / nullif(tg, 0), 0) > 0 then rank() over (partition by day order by s / nullif(tg, 0) desc nulls last)::int end
  from d
$$;
create or replace function public.arena_settle_weeks()
returns int language plpgsql security definer set search_path = public as $$
declare cfg jsonb := public._setting('arena') -> 'league'; wk date; champ record; n int := 0; bonus int := coalesce((cfg ->> 'weekly_bonus_exp')::int, 0);
  w int := coalesce((cfg ->> 'win_points')::int, 3); s int := coalesce((cfg ->> 'second_points')::int, 1);
begin
  perform public._game_guard();
  if not coalesce((cfg ->> 'enabled')::boolean, true) then return 0; end if;
  for wk in select generate_series(date_trunc('week', public._bkk_today())::date - 28, date_trunc('week', public._bkk_today())::date - 7, interval '7 days')::date loop
    continue when exists (select 1 from public.arena_champions where week_start = wk);
    select team, sum(case place when 1 then w when 2 then s else 0 end)::int pts, avg(pct) ap into champ
    from public._arena_days(wk, wk + 6) group by team order by 2 desc, 3 desc nulls last limit 1;
    continue when champ.team is null or coalesce(champ.pts, 0) = 0;  -- ทั้งสัปดาห์ไม่มีทีมได้แต้ม = ไม่มีแชมป์
    insert into public.arena_champions (week_start, team, points) values (wk, champ.team, champ.pts);
    if bonus > 0 then
      insert into public.exp_ledger (employee_id, day, kind, ref, points, note)
      select e.id, wk + 6, 'league', wk::text, bonus, 'ทีม ' || champ.team || ' แชมป์ประจำสัปดาห์'
      from public.employees e join public.employee_statuses st on st.name = e.status and st.is_active where e.team = champ.team
      on conflict (employee_id, kind, day, ref) do nothing;
    end if;
    insert into public.team_feed (team, kind, body) values ('*', 'league_champion', jsonb_build_object('team', champ.team, 'week', wk, 'points', champ.pts));
    n := n + 1;
  end loop;
  return n;
end; $$;

-- ทุกคืน: คำนวณเป้ารายวันเดือนนี้/เดือนหน้าใหม่ (ขึ้นเดือนใหม่ หรือพนักงานเข้า-ออก)
create or replace function public.game_nightly()
returns jsonb language plpgsql security definer set search_path = public as $$
declare t date := public._bkk_today(); d date; n int := 0; ms int; ds int; lg int;
begin
  perform public._game_guard();
  perform public._refresh_day_targets(t); perform public._refresh_day_targets((date_trunc('month', t) + interval '1 month')::date);
  perform public.game_compute_leads(t);
  for d in select generate_series(t - 7, t, interval '1 day')::date loop
    n := n + public.game_compute_day(d); perform public._game_team_targets(d);
  end loop;
  perform public.game_compute_month(date_trunc('month', t)::date);
  perform public.game_compute_month((date_trunc('month', t) - interval '1 month')::date);
  perform public.game_settle_returns();
  ms := public.mission_settle();
  ds := public.duel_settle();
  lg := public.arena_settle_weeks();
  return jsonb_build_object('days', n, 'missions', ms, 'duels', ds, 'league_weeks', lg, 'people', public._game_sync_levels());
end; $$;

-- ตั้งค่า: เทียบตารางวันทำงานตอนนำเข้า Runrat (ผู้ดูแลเปิด/ปิดแต่ละแบบได้)
create or replace function public._game_defaults(p_key text)
returns jsonb language sql immutable as $$
  select case p_key
    when 'game_rules' then '{
      "daily": {"perf_per_pct": 1, "perf_cap": 150, "conv_above_team": 20, "leads_done": 10, "callbacks_done": 10, "streak_days": 5, "streak_bonus": 50},
      "monthly": {"month_target": 500, "qa_excellent": 400, "qa_good": 200, "excellent_case": 50, "improved_topic": 100, "improved_max": 3,
                  "return_min_orders": 30, "return_lt5": 400, "return_lt10": 200, "return_high_pct": 15, "return_high": -100,
                  "sales_low_pct": 60, "sales_low": -100, "qa_low_pct": 60, "qa_low": -100},
      "instant": {"qa_risk": -100, "qa_critical": -300, "callback_late": -10},
      "ranks": [{"name": "Bronze", "levels": 5, "exp": 400}, {"name": "Silver", "levels": 5, "exp": 800}, {"name": "Gold", "levels": 5, "exp": 1200},
                {"name": "Platinum", "levels": 5, "exp": 1600}, {"name": "Diamond", "levels": 5, "exp": 2000}, {"name": "Master", "levels": 5, "exp": 2400},
                {"name": "Grandmaster", "levels": 0, "exp": 2800}],
      "kudos_per_day": 5}'::jsonb
    when 'qa_staff' then '{"show_criteria": true, "mode": "number", "min_cases": 5, "show_team_avg": true, "show_prev": true}'::jsonb
    when 'qa_advice' then '{}'::jsonb
    when 'chat' then '{
      "rooms": {"team": true, "consult": true, "dm": true, "all": true}, "dm_cross": false,
      "admin_read": {"team": false, "consult": false, "dm": false, "all": false},
      "keep_days": {"team": 180, "consult": 365, "dm": 180, "all": 180},
      "report": true, "warn_phone": true, "files": false, "hours": null}'::jsonb
    when 'missions' then public._mission_defaults()
    when 'arena' then '{"enabled": true, "cross_board": true, "cross_feed": true,
      "league": {"enabled": true, "win_points": 3, "second_points": 1, "weekly_bonus_exp": 50},
      "duels": {"enabled": true, "exp": 30, "max_days": 7, "max_open": 3,
                "metrics": ["orders", "pct_target", "conversion", "answered", "called", "lead_sold", "days_hit"]}}'::jsonb
    when 'roster_check' then '{"off_worked": true, "work_absent": true, "leave_worked": true, "leave_diff": true}'::jsonb
    else '{}'::jsonb end
$$;
create or replace function public.game_get_setting(p_key text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if p_key not in ('game_rules', 'qa_staff', 'qa_advice', 'chat', 'missions', 'arena', 'roster_check') then raise exception 'ไม่รู้จักการตั้งค่า %', p_key; end if;
  if not public.is_active_user() and public.my_employee() is null then raise exception 'ไม่มีสิทธิ์'; end if;
  return public._setting(p_key);
end; $$;
create or replace function public.game_set_setting(p_key text, p_value jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm('manageUsers') then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  if p_key not in ('game_rules', 'qa_staff', 'qa_advice', 'chat', 'missions', 'arena', 'roster_check') then raise exception 'ไม่รู้จักการตั้งค่า %', p_key; end if;
  if jsonb_typeof(p_value) <> 'object' then raise exception 'ค่าต้องเป็น object'; end if;
  insert into public.app_settings (key, value, updated_at) values (p_key, p_value, now())
    on conflict (key) do update set value = excluded.value, updated_at = now();
  insert into public.game_setting_log (key, value) values (p_key, p_value);
end; $$;
