-- ปิด Ticket: พนักงานปิด Ticket ของตัวเองได้ (สิทธิ์ ticketClose ในบทบาทพนักงาน) · หัวหน้าปิดได้ด้วยปุ่มปิด (ใช้ ticket_update เดิม)
-- บันทึกว่าใครปิด เมื่อไร และขึ้นในประวัติข้อความ · รันซ้ำได้
alter table public.order_tickets add column if not exists closed_by uuid;
alter table public.order_tickets add column if not exists closed_by_staff boolean;
update public.roles set permissions = permissions || '{"ticketClose": true}'::jsonb where code = 'STAFF' and not permissions ? 'ticketClose';

create or replace function public._ticket_json(t public.order_tickets, p_staff boolean) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', t.id, 'ref', t.ref, 'urgency', t.urgency, 'note', t.note, 'status', t.status, 'team', t.team,
    'created_at', t.created_at, 'updated_at', t.updated_at, 'closed_at', t.closed_at,
    'closed_by', case when t.status <> 'closed' then null
      when t.closed_by_staff then (select coalesce(e.nickname, e.emp_code) from public.employees e where e.id = t.employee_id)
      when p_staff then 'หัวหน้า'
      else (select coalesce(nullif(p.display_name, ''), p.email, 'หัวหน้า') from public.profiles p where p.id = t.closed_by) end,
    'closed_by_staff', t.status = 'closed' and coalesce(t.closed_by_staff, false),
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

create or replace function public.my_ticket_close(p_id uuid, p_body text default null)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); st text; b text := nullif(trim(coalesce(p_body, '')), '');
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if not coalesce((public.my_staff_perms() ->> 'ticketClose')::boolean, true) then raise exception 'บทบาทของคุณยังไม่ได้เปิดสิทธิ์ปิด Ticket'; end if;
  select status into st from public.order_tickets where id = p_id and employee_id = me for update;
  if not found then raise exception 'ไม่พบ Ticket'; end if;
  if st = 'closed' then raise exception 'Ticket นี้ปิดแล้ว'; end if;
  insert into public.order_ticket_msgs (ticket_id, is_staff, body, new_status) values (p_id, true, left(b, 2000), 'closed');
  update public.order_tickets set status = 'closed', closed_at = now(), closed_by = auth.uid(), closed_by_staff = true,
    staff_at = now(), updated_at = now(), staff_seen_at = now() where id = p_id;
end; $$;
revoke all on function public.my_ticket_close(uuid, text) from public, anon;
grant execute on function public.my_ticket_close(uuid, text) to authenticated;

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
    closed_at = case when ns = 'closed' then now() when ns is not null then null else closed_at end,
    closed_by = case when ns = 'closed' then auth.uid() when ns is not null then null else closed_by end,
    closed_by_staff = case when ns = 'closed' then false when ns is not null then null else closed_by_staff end
  where id = p_id;
end; $$;
notify pgrst, 'reload schema';
