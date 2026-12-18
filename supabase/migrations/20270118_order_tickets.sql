-- v1.33.17: Ticket ติดตามออเดอร์ · พนักงานติ๊กเลือกออเดอร์ของตัวเอง (1 หรือหลายรายการ) เปิด Ticket ถึงหัวหน้า
-- พร้อมหมายเหตุ + ความเร่งด่วน · หัวหน้า/ผู้ดูแล (บัญชีที่ไม่ใช่ STAFF) เห็นทุกทีม กรองตามทีมได้ ตอบกลับและเปลี่ยนสถานะได้
-- ตารางเปิด RLS ไม่มี policy: อ่าน/เขียนผ่านฟังก์ชันด้านล่างเท่านั้น · รันซ้ำได้
create table if not exists public.order_tickets (
  id uuid primary key default gen_random_uuid(),
  ref bigint generated always as identity,
  employee_id uuid not null references public.employees(id) on delete cascade,
  team text,
  urgency text not null default 'normal' check (urgency in ('normal', 'urgent', 'critical')),
  note text,
  status text not null default 'open' check (status in ('open', 'doing', 'closed')),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz,
  staff_at timestamptz not null default now(),   -- ความเคลื่อนไหวล่าสุดจากพนักงาน
  sup_at timestamptz,                            -- ความเคลื่อนไหวล่าสุดจากหัวหน้า (ตอบ / เปลี่ยนสถานะ)
  staff_seen_at timestamptz,
  sup_seen_at timestamptz);
create index if not exists order_tickets_emp on public.order_tickets (employee_id, created_at desc);
create index if not exists order_tickets_created on public.order_tickets (created_at desc);
create index if not exists order_tickets_status on public.order_tickets (status) where status <> 'closed';

create table if not exists public.order_ticket_items (
  ticket_id uuid not null references public.order_tickets(id) on delete cascade,
  doc_no text not null,
  order_no text,
  order_date date,
  status text,
  bc_status text,
  amount numeric(14,2),
  primary key (ticket_id, doc_no));
create index if not exists order_ticket_items_doc on public.order_ticket_items (doc_no);

create table if not exists public.order_ticket_msgs (
  id bigint generated always as identity primary key,
  ticket_id uuid not null references public.order_tickets(id) on delete cascade,
  author uuid default auth.uid(),
  is_staff boolean not null default false,
  body text,
  new_status text,
  created_at timestamptz not null default now());
create index if not exists order_ticket_msgs_t on public.order_ticket_msgs (ticket_id, id);

alter table public.order_tickets enable row level security;
alter table public.order_ticket_items enable row level security;
alter table public.order_ticket_msgs enable row level security;
revoke all on public.order_tickets, public.order_ticket_items, public.order_ticket_msgs from public, anon, authenticated;

-- สิทธิ์ Ticket ตั้งได้ในบทบาท (ผู้ดูแลระบบ > บทบาทและสิทธิ์) และบังคับที่ฐานข้อมูล
--   ticketView   ดู Ticket และได้รับแจ้งเตือน · ticketTeams = ทีมที่รับ (ว่าง = ทุกทีม)
--   ticketManage ตอบ เปลี่ยนสถานะ และปิด Ticket (ในทีมที่รับ)
--   ticketOpen   (บทบาทพนักงาน) เปิด Ticket จากรายการออเดอร์ของตัวเอง
--   hideMenus    เมนูที่บทบาทนี้ไม่เห็น (ว่าง = เห็นทุกเมนูตามสิทธิ์)
-- ค่าเริ่มต้นเหมือนเดิม: ทุกบทบาทฝั่งหัวหน้าดูได้ทุกทีม · บทบาทที่จัดตาราง/พนักงาน/ผู้ใช้ได้ จัดการ Ticket ได้ · พนักงานเปิด Ticket ได้
update public.roles set permissions = permissions || jsonb_build_object('ticketView', true, 'ticketTeams', '[]'::jsonb,
    'ticketManage', coalesce((permissions ->> 'manageRoster')::boolean, false) or coalesce((permissions ->> 'manageEmployees')::boolean, false)
      or coalesce((permissions ->> 'manageUsers')::boolean, false))
  where code <> 'STAFF' and not permissions ? 'ticketView';
update public.roles set permissions = permissions || '{"ticketOpen": true}'::jsonb where code = 'STAFF' and not permissions ? 'ticketOpen';
update public.roles set permissions = permissions || '{"hideMenus": []}'::jsonb where not permissions ? 'hideMenus';

drop function if exists public._ticket_mgr();
-- p_team = ทีมของ Ticket · p_any = ถามแค่ว่าเข้าถึง Ticket ได้บ้างไหม (ไม่ดูทีม)
create or replace function public._ticket_can(p_team text, p_manage boolean, p_any boolean default false) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select p.active and p.role <> 'STAFF'
    and coalesce((p.permissions ->> 'ticketView')::boolean, false)
    and (not p_manage or coalesce((p.permissions ->> 'ticketManage')::boolean, false))
    and not coalesce(p.permissions -> 'hideMenus' ? 'tickets', false)
    and (p_any or jsonb_array_length(coalesce(p.permissions -> 'ticketTeams', '[]'::jsonb)) = 0
         or (p_team is not null and p.permissions -> 'ticketTeams' ? p_team))
    from public.profiles p where p.id = auth.uid()), false);
$$;
revoke all on function public._ticket_can(text, boolean, boolean) from public, anon, authenticated;

-- สิทธิ์ของบัญชีพนักงานที่กำลังใช้แอปพนักงาน (มุมมองพนักงานของหัวหน้า = สิทธิ์ของพนักงานคนนั้น)
create or replace function public.my_staff_perms() returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select p.permissions from public.profiles p where p.employee_id = public.my_employee() and p.role = 'STAFF' order by p.active desc limit 1),
    (select permissions from public.roles where code = 'STAFF'), '{}'::jsonb)
    - 'viewAsTeams' - 'chatTeams' - 'missionTeams' - 'ticketTeams';
$$;
revoke all on function public.my_staff_perms() from public, anon;
grant execute on function public.my_staff_perms() to authenticated;

-- ข้อมูล Ticket หนึ่งใบเป็น jsonb (ใช้ทั้งฝั่งพนักงานและหัวหน้า) · p_staff = มุมมองพนักงาน (ไม่ส่งชื่อผู้ใช้ฝั่งหัวหน้า)
create or replace function public._ticket_json(t public.order_tickets, p_staff boolean) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', t.id, 'ref', t.ref, 'urgency', t.urgency, 'note', t.note, 'status', t.status, 'team', t.team,
    'created_at', t.created_at, 'updated_at', t.updated_at, 'closed_at', t.closed_at,
    'unread', case when p_staff then t.sup_at is not null and t.sup_at > coalesce(t.staff_seen_at, '-infinity'::timestamptz)
                   else t.staff_at > coalesce(t.sup_seen_at, '-infinity'::timestamptz) end,
    'items', coalesce((select jsonb_agg(jsonb_build_array(i.doc_no, i.order_no, i.order_date, i.status, i.amount, i.bc_status) order by i.order_date, i.doc_no)
      from public.order_ticket_items i where i.ticket_id = t.id), '[]'::jsonb),
    'msgs', coalesce((select jsonb_agg(jsonb_build_array(m.is_staff,
        case when m.is_staff then coalesce(e.nickname, e.emp_code) when p_staff then 'หัวหน้า' else coalesce(nullif(p.display_name, ''), p.email, 'หัวหน้า') end,
        m.body, m.new_status, m.created_at) order by m.id)
      from public.order_ticket_msgs m left join public.profiles p on p.id = m.author left join public.employees e on e.id = t.employee_id
      where m.ticket_id = t.id), '[]'::jsonb));
$$;
revoke all on function public._ticket_json(public.order_tickets, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------- ฝั่งพนักงาน
create or replace function public.my_ticket_open(p_docs text[], p_urgency text, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); docs text[]; tid uuid; r bigint; bad text;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if not coalesce((public.my_staff_perms() ->> 'ticketOpen')::boolean, true) or coalesce(public.my_staff_perms() -> 'hideMenus' ? 'orders', false)
    then raise exception 'บทบาทของคุณยังไม่ได้เปิดสิทธิ์เปิด Ticket'; end if;
  if p_urgency is null or p_urgency not in ('normal', 'urgent', 'critical') then raise exception 'เลือกระดับความเร่งด่วน'; end if;
  select array_agg(distinct d) into docs from unnest(p_docs) d where nullif(trim(d), '') is not null;
  if docs is null or cardinality(docs) = 0 then raise exception 'เลือกออเดอร์อย่างน้อย 1 รายการ'; end if;
  if cardinality(docs) > 100 then raise exception 'เปิดได้ครั้งละไม่เกิน 100 ออเดอร์'; end if;
  if length(coalesce(p_note, '')) > 2000 then raise exception 'หมายเหตุยาวเกิน 2,000 ตัวอักษร'; end if;
  select d into bad from unnest(docs) d where not exists (select 1 from public.bc_orders o where o.doc_no = d and o.employee_id = me) limit 1;
  if bad is not null then raise exception 'ไม่พบออเดอร์ % ในรายการของคุณ', bad; end if;
  select coalesce(o.order_no, i.doc_no) into bad from public.order_ticket_items i join public.order_tickets t on t.id = i.ticket_id
    left join public.bc_orders o on o.doc_no = i.doc_no and o.employee_id = me
    where t.employee_id = me and t.status <> 'closed' and i.doc_no = any(docs) limit 1;
  if bad is not null then raise exception 'ออเดอร์ % มี Ticket ที่ยังไม่ปิดอยู่แล้ว', bad; end if;
  insert into public.order_tickets (employee_id, team, urgency, note)
    values (me, (select team from public.employees where id = me), p_urgency, nullif(left(trim(coalesce(p_note, '')), 2000), ''))
    returning id, ref into tid, r;
  insert into public.order_ticket_items (ticket_id, doc_no, order_no, order_date, status, bc_status, amount)
    select tid, o.doc_no, o.order_no, o.order_date, o.status, o.bc_status, o.amount from public.bc_orders o where o.employee_id = me and o.doc_no = any(docs);
  return jsonb_build_object('id', tid, 'ref', r);
end; $$;

create or replace function public.my_tickets()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  return coalesce((select jsonb_agg(public._ticket_json(t, true) order by (t.status = 'closed'), t.created_at desc)
    from (select * from public.order_tickets where employee_id = me and (status <> 'closed' or created_at > now() - interval '400 days')
          order by created_at desc limit 200) t), '[]'::jsonb);
end; $$;

create or replace function public.my_ticket_badge()
returns int language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then return 0; end if;
  return (select count(*) from public.order_tickets where employee_id = me and sup_at is not null and sup_at > coalesce(staff_seen_at, '-infinity'::timestamptz));
end; $$;

create or replace function public.my_ticket_reply(p_id uuid, p_body text)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); st text;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if nullif(trim(coalesce(p_body, '')), '') is null then raise exception 'พิมพ์ข้อความก่อนส่ง'; end if;
  select status into st from public.order_tickets where id = p_id and employee_id = me for update;
  if not found then raise exception 'ไม่พบ Ticket'; end if;
  if st = 'closed' then raise exception 'Ticket นี้ปิดแล้ว · เปิด Ticket ใหม่ได้จากรายการออเดอร์'; end if;
  insert into public.order_ticket_msgs (ticket_id, is_staff, body) values (p_id, true, left(trim(p_body), 2000));
  update public.order_tickets set staff_at = now(), updated_at = now(), staff_seen_at = now() where id = p_id;
end; $$;

create or replace function public.my_ticket_seen(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee();
begin
  if me is null then return; end if;
  update public.order_tickets set staff_seen_at = now() where id = p_id and employee_id = me;
end; $$;

-- ---------------------------------------------------------------- ฝั่งหัวหน้า / ผู้ดูแล
-- Ticket ที่ยังไม่ปิดทั้งหมด + Ticket ที่เปิดในช่วงวันที่เลือก (ไม่เกิน 366 วัน)
create or replace function public.ticket_list(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public._ticket_can(null, false, true) then raise exception 'ไม่มีสิทธิ์ดู Ticket'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then raise exception 'เลือกช่วงวันที่ไม่เกิน 1 ปี'; end if;
  return jsonb_build_object('can_edit', public._ticket_can(null, true, true), 'tickets', coalesce((
    select jsonb_agg(public._ticket_json(t, false) || jsonb_build_object('emp_id', e.id, 'emp_code', e.emp_code, 'nickname', e.nickname)
      order by t.created_at desc)
    from public.order_tickets t join public.employees e on e.id = t.employee_id
    where public._ticket_can(t.team, false) and (t.status <> 'closed' or (t.created_at >= p_from::timestamptz - interval '7 hours' and t.created_at < (p_to + 1)::timestamptz - interval '7 hours'))), '[]'::jsonb));
end; $$;

create or replace function public.ticket_badge()
returns int language plpgsql stable security definer set search_path = public as $$
begin
  if not public._ticket_can(null, false, true) then return 0; end if;
  return (select count(*) from public.order_tickets where public._ticket_can(team, false)
    and (status = 'open' or (status <> 'closed' and staff_at > coalesce(sup_seen_at, '-infinity'::timestamptz))));
end; $$;

create or replace function public.ticket_update(p_id uuid, p_status text, p_body text)
returns void language plpgsql security definer set search_path = public as $$
declare st text; tm text; ns text := nullif(p_status, ''); b text := nullif(trim(coalesce(p_body, '')), '');
begin
  if not public._ticket_can(null, true, true) then raise exception 'ไม่มีสิทธิ์จัดการ Ticket'; end if;
  if ns is not null and ns not in ('open', 'doing', 'closed') then raise exception 'สถานะไม่ถูกต้อง'; end if;
  select status, team into st, tm from public.order_tickets where id = p_id for update;
  if not found then raise exception 'ไม่พบ Ticket'; end if;
  if not public._ticket_can(tm, true) then raise exception 'ไม่มีสิทธิ์จัดการ Ticket ของทีมนี้'; end if;
  if ns = st then ns := null; end if;
  if ns is null and b is null then raise exception 'พิมพ์ข้อความหรือเปลี่ยนสถานะก่อนบันทึก'; end if;
  insert into public.order_ticket_msgs (ticket_id, is_staff, body, new_status) values (p_id, false, left(b, 2000), ns);
  update public.order_tickets set status = coalesce(ns, status), updated_at = now(), sup_at = now(), sup_seen_at = now(),
    closed_at = case when ns = 'closed' then now() when ns is not null then null else closed_at end where id = p_id;
end; $$;

create or replace function public.ticket_seen(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public._ticket_can(null, false, true) then return; end if;
  update public.order_tickets set sup_seen_at = now() where id = p_id and public._ticket_can(team, false);
end; $$;

revoke all on function public.my_ticket_open(text[], text, text), public.my_tickets(), public.my_ticket_badge(), public.my_ticket_reply(uuid, text),
  public.my_ticket_seen(uuid), public.ticket_list(date, date), public.ticket_badge(), public.ticket_update(uuid, text, text), public.ticket_seen(uuid) from public, anon;
grant execute on function public.my_ticket_open(text[], text, text), public.my_tickets(), public.my_ticket_badge(), public.my_ticket_reply(uuid, text),
  public.my_ticket_seen(uuid), public.ticket_list(date, date), public.ticket_badge(), public.ticket_update(uuid, text, text), public.ticket_seen(uuid) to authenticated;
notify pgrst, 'reload schema';
