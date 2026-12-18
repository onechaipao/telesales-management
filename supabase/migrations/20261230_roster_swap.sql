-- ===== 2026-12-30 ตารางวันหยุดจาก Excel ของหัวหน้า + สลับวันหยุด 2 แบบ =====
-- รหัสใหม่: EXOFF = วันหยุดเพิ่ม (นับเป็นวันหยุด ไม่ใช่วันลา) · WO = ทำงานในวันหยุด (Work on day Off: นับเป็นวันทำงาน)
-- คำขอแบบใหม่ 'move' = สลับวันของตัวเอง (ไม่ต้องมีเพื่อน รอหัวหน้าอนุมัติ) · 'dayoff' = สลับวันหยุดกับเพื่อน (เหมือนเดิม)
-- ทุกแบบต้องมีตารางของวันที่เกี่ยวข้องก่อน ไม่งั้นแจ้งให้หัวหน้าจัดตาราง (เดิมขึ้นข้อความไม่ชัด)
insert into public.leave_types (code, name, color, is_day_off, paid, sort_order) values ('EXOFF', 'วันหยุดเพิ่ม', '#B4BCC8', true, true, 2)
on conflict (code) do nothing;
insert into public.shift_types (code, name, start_time, end_time, color, sort_order) values ('WO', 'ทำงานในวันหยุด', null, null, '#F2C94C', 2)
on conflict (code) do nothing;
alter table public.staff_requests drop constraint if exists staff_requests_kind_check;
alter table public.staff_requests add constraint staff_requests_kind_check check (kind in ('leave', 'swap', 'dayoff', 'move'));

create or replace function public.submit_request(p_kind text, p_from date, p_to date, p_leave_code text, p_with uuid, p_with_date date, p_reason text)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); rid uuid; mine text; theirs text; w text[] := '{}'; blk boolean; d date;
begin
  select mode = 'block' into blk from public.dayoff_rules where id = 1;
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if p_from is null or p_from < current_date - 31 then raise exception 'วันที่ไม่ถูกต้อง'; end if;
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
  -- ต้องมีตารางวันหยุดของวันที่เกี่ยวข้องก่อน (หัวหน้านำเข้า/จัดตาราง)
  for d in select unnest(array[p_from, coalesce(p_with_date, p_from)]) loop
    if not exists (select 1 from public.roster where employee_id = me and work_date = d) then
      raise exception 'ยังไม่มีตารางวันหยุดของคุณวันที่ % — ให้หัวหน้านำเข้าหรือจัดตารางเดือนนั้นก่อน', to_char(d, 'DD/MM/YYYY'); end if;
  end loop;
  if p_kind = 'move' then
    -- สลับวันของตัวเอง: มาทำงานวัน p_from (เดิมเป็นวันหยุด) แล้วหยุดวัน p_with_date (เดิมเป็นวันทำงาน) ไม่ต้องมีเพื่อน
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
  if p_from < current_date then raise exception 'ขอสลับได้เฉพาะวันนี้หรือวันข้างหน้า'; end if;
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
    -- p_from = my day off that I want to work instead (the mate works it), p_with_date = my work day I want off (the mate is off)
    if p_with_date is null or p_with_date = p_from or p_with_date < current_date then raise exception 'เลือกวันที่จะหยุดแทน'; end if;
    if public._works(me, p_from) then raise exception 'วันแรกต้องเป็นวันหยุดของคุณ'; end if;
    if not public._works(me, p_with_date) then raise exception 'วันที่จะหยุดแทนต้องเป็นวันที่คุณมีกะ'; end if;
    if not public._works(p_with, p_from) or public._works(p_with, p_with_date) then raise exception 'เพื่อนต้องเข้ากะในวันหยุดของคุณ และหยุดในวันที่คุณจะหยุดแทน'; end if;
    -- ฉันหยุดวัน p_with_date แทน p_from / เพื่อนหยุดวัน p_from แทน p_with_date (ในทีมเดียวกัน จำนวนคนหยุดต่อวันจึงไม่เปลี่ยน)
    w := public._rule_issues(me, array[p_with_date], 'OFF', array[p_from], false)
      || public._rule_issues(p_with, array[p_from], 'OFF', array[p_with_date], false);
    if coalesce(blk, false) and cardinality(w) > 0 then raise exception 'ผิดกติกาวันหยุด: %', array_to_string(w, ' · '); end if;
    insert into public.staff_requests (employee_id, kind, date_from, date_to, swap_with, swap_date, reason, partner_status, rule_warnings)
    values (me, 'dayoff', p_from, p_from, p_with, p_with_date, nullif(trim(p_reason), ''), 'pending', nullif(w, '{}')) returning id into rid;
  end if;
  return rid;
end; $$;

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
  if r.kind = 'move' then
    -- สลับวันของตัวเอง: แลกค่าของ 2 วันในตารางของคนเดียวกัน
    select * into a from public.roster where employee_id = r.employee_id and work_date = r.date_from;
    select * into b from public.roster where employee_id = r.employee_id and work_date = r.swap_date;
    if a.id is null or b.id is null then raise exception 'ไม่พบตารางวันหยุดของวันที่ขอ'; end if;
    before := jsonb_build_array(
      jsonb_build_object('employee_id', r.employee_id, 'work_date', r.date_from, 'shift_code', a.shift_code, 'leave_code', a.leave_code, 'work_mode', a.work_mode),
      jsonb_build_object('employee_id', r.employee_id, 'work_date', r.swap_date, 'shift_code', b.shift_code, 'leave_code', b.leave_code, 'work_mode', b.work_mode));
    update public.roster set shift_code = b.shift_code, leave_code = b.leave_code, work_mode = b.work_mode, note = 'สลับวันหยุด (อนุมัติคำขอ)', updated_at = now() where id = a.id;
    update public.roster set shift_code = a.shift_code, leave_code = a.leave_code, work_mode = a.work_mode, note = 'สลับวันหยุด (อนุมัติคำขอ)', updated_at = now() where id = b.id;
    update public.staff_requests set status = 'approved', decided_by = who, decided_at = now(), decision_note = nullif(trim(p_note), ''), applied = before where id = p_id;
    return;
  end if;
  if r.kind in ('swap', 'dayoff') and coalesce(r.partner_status, 'pending') <> 'accepted' then
    raise exception 'ยังอนุมัติไม่ได้ — เพื่อนที่ถูกขอสลับยังไม่ได้กดตกลง';
  end if;
  if r.kind = 'leave' then
    for d in select generate_series(r.date_from, r.date_to, interval '1 day')::date loop
      select * into a from public.roster where employee_id = r.employee_id and work_date = d;
      before := before || jsonb_build_array(jsonb_build_object('employee_id', r.employee_id, 'work_date', d, 'shift_code', a.shift_code, 'leave_code', a.leave_code, 'work_mode', a.work_mode));
      insert into public.roster (work_date, employee_id, shift_code, leave_code, work_mode, note, updated_at)
      values (d, r.employee_id, null, r.leave_code, null, 'อนุมัติคำขอลา', now())
      on conflict (work_date, employee_id) do update set shift_code = null, leave_code = excluded.leave_code, work_mode = null, note = excluded.note, updated_at = now();
    end loop;
  else
    -- exchange the two people's roster rows on each day involved (one day for a shift swap, two for a day-off swap)
    for d in select distinct x from unnest(array[r.date_from, r.swap_date]) x loop
      a := null; b := null;
      select * into a from public.roster where employee_id = r.employee_id and work_date = d;
      select * into b from public.roster where employee_id = r.swap_with and work_date = d;
      before := before || jsonb_build_array(
        jsonb_build_object('employee_id', r.employee_id, 'work_date', d, 'shift_code', a.shift_code, 'leave_code', a.leave_code, 'work_mode', a.work_mode),
        jsonb_build_object('employee_id', r.swap_with, 'work_date', d, 'shift_code', b.shift_code, 'leave_code', b.leave_code, 'work_mode', b.work_mode));
      delete from public.roster where work_date = d and employee_id in (r.employee_id, r.swap_with);
      if b.id is not null then
        insert into public.roster (work_date, employee_id, shift_code, leave_code, work_mode, note)
        values (d, r.employee_id, b.shift_code, b.leave_code, b.work_mode, case when r.kind = 'swap' then 'สลับกะ (อนุมัติคำขอ)' else 'สลับวันหยุด (อนุมัติคำขอ)' end);
      end if;
      if a.id is not null then
        insert into public.roster (work_date, employee_id, shift_code, leave_code, work_mode, note)
        values (d, r.swap_with, a.shift_code, a.leave_code, a.work_mode, case when r.kind = 'swap' then 'สลับกะ (อนุมัติคำขอ)' else 'สลับวันหยุด (อนุมัติคำขอ)' end);
      end if;
      -- the pages each person looked after that day move with the shift (pages both already share stay as they are)
      update public.page_assignments pa set employee_id = case when pa.employee_id = r.employee_id then r.swap_with else r.employee_id end,
        note = coalesce(pa.note || ' · ', '') || 'ย้ายตามการสลับ'
      where pa.work_date = d and pa.employee_id in (r.employee_id, r.swap_with)
        and not exists (select 1 from public.page_assignments o where o.work_date = d and o.page_id = pa.page_id and o.employee_id <> pa.employee_id and o.employee_id in (r.employee_id, r.swap_with));
    end loop;
  end if;
  update public.staff_requests set status = 'approved', decided_by = who, decided_at = now(), decision_note = nullif(trim(p_note), ''), applied = before where id = p_id;
end; $$;
