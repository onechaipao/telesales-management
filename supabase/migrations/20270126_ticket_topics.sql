-- Ticket: หัวข้อ + หมวดหมู่ปัญหา (บังคับ) · แนบออเดอร์ไม่บังคับ · หมวดหมู่เพิ่ม/แก้/ปิดใช้/เรียงได้ในตั้งค่า (สิทธิ์ ticketCategories)
create table if not exists public.ticket_categories (
  id uuid primary key default gen_random_uuid(),
  label text not null unique check (length(trim(label)) between 1 and 80),
  sort_order int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.ticket_categories enable row level security;
drop policy if exists ticket_categories_read on public.ticket_categories;
create policy ticket_categories_read on public.ticket_categories for select to authenticated using (true);
grant select on public.ticket_categories to authenticated;

insert into public.ticket_categories (label, sort_order) values
  ('ติดตามการจัดส่ง', 1), ('ปรึกษาเรื่องลูกค้า', 2), ('แก้ไขออเดอร์', 3), ('ยกเลิกคำสั่งซื้อ', 4), ('ขอคำแนะนำ', 5),
  ('ขอรายละเอียดสินค้า', 6), ('ขอโปร', 7), ('ขอเข้าโค้ชชิ่ง', 8), ('ตรวจสอบการชำระเงิน / ยอดโอน', 9),
  ('เปลี่ยน / คืนสินค้า / เคลม', 10), ('เช็คสต็อกสินค้า', 11), ('ขอเอกสาร / ใบกำกับภาษี', 12), ('ปัญหาระบบ / ลีด', 13), ('อื่นๆ', 99)
on conflict (label) do nothing;

alter table public.order_tickets add column if not exists subject text;
alter table public.order_tickets add column if not exists category_id uuid references public.ticket_categories(id) on delete set null;

-- สิทธิ์ตั้งค่าหมวดหมู่: ให้บทบาทที่จัดการ Ticket ได้อยู่แล้ว
update public.roles set permissions = permissions || '{"ticketCategories": true}'::jsonb
where code <> 'STAFF' and coalesce((permissions ->> 'ticketManage')::boolean, false) and not permissions ? 'ticketCategories';

-- บันทึกหมวดหมู่ทั้งชุดตามลำดับ · p_rows: [{id?, label, active}] · ไม่ลบ (ปิดใช้แทน เพื่อให้ Ticket เก่ายังแสดงหมวดเดิม)
create or replace function public.ticket_categories_save(p_rows jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare r jsonb; i int := 0; lb text;
begin
  if not public.has_perm('ticketCategories') then raise exception 'ไม่มีสิทธิ์ตั้งค่าหมวดหมู่ Ticket'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'ข้อมูลหมวดหมู่ไม่ถูกต้อง'; end if;
  if not exists (select 1 from jsonb_array_elements(p_rows) x where coalesce((x ->> 'active')::boolean, true)) then raise exception 'ต้องเปิดใช้อย่างน้อย 1 หมวดหมู่'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    i := i + 1; lb := trim(coalesce(r ->> 'label', ''));
    if lb = '' then raise exception 'ชื่อหมวดหมู่ลำดับที่ % ว่าง', i; end if;
    if length(lb) > 80 then raise exception 'ชื่อหมวดหมู่ "%" ยาวเกิน 80 ตัวอักษร', left(lb, 20); end if;
    if exists (select 1 from jsonb_array_elements(p_rows) x where lower(trim(x ->> 'label')) = lower(lb) and x is distinct from r) then raise exception 'ชื่อหมวดหมู่ "%" ซ้ำ', lb; end if;
  end loop;
  -- เลี่ยงชื่อชนกันระหว่างเปลี่ยนชื่อสลับกัน
  update public.ticket_categories c set label = c.id::text where c.id in (select (x ->> 'id')::uuid from jsonb_array_elements(p_rows) x where nullif(x ->> 'id', '') is not null);
  i := 0;
  for r in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    if nullif(r ->> 'id', '') is not null then
      update public.ticket_categories set label = trim(r ->> 'label'), active = coalesce((r ->> 'active')::boolean, true), sort_order = i, updated_at = now() where id = (r ->> 'id')::uuid;
      if not found then raise exception 'ไม่พบหมวดหมู่ที่แก้ไข'; end if;
    else
      insert into public.ticket_categories (label, active, sort_order) values (trim(r ->> 'label'), coalesce((r ->> 'active')::boolean, true), i);
    end if;
  end loop;
end; $$;
revoke all on function public.ticket_categories_save(jsonb) from public, anon;
grant execute on function public.ticket_categories_save(jsonb) to authenticated;

create or replace function public._ticket_json(t public.order_tickets, p_staff boolean) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', t.id, 'ref', t.ref, 'subject', t.subject, 'category_id', t.category_id,
    'category', (select c.label from public.ticket_categories c where c.id = t.category_id), 'urgency', t.urgency, 'note', t.note, 'status', t.status, 'team', t.team,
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

-- เปิด Ticket: หัวข้อ + หมวดหมู่ (บังคับ) · ออเดอร์ 0–100 รายการ
drop function if exists public.my_ticket_open(text[], text, text);
create or replace function public.my_ticket_open(p_docs text[], p_urgency text, p_note text, p_subject text default null, p_category uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_employee(); docs text[]; tid uuid; r bigint; bad text; subj text := nullif(trim(coalesce(p_subject, '')), '');
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  if not coalesce((public.my_staff_perms() ->> 'ticketOpen')::boolean, true) or coalesce(public.my_staff_perms() -> 'hideMenus' ? 'orders', false)
    then raise exception 'บทบาทของคุณยังไม่ได้เปิดสิทธิ์เปิด Ticket'; end if;
  if subj is null then raise exception 'ใส่หัวข้อ Ticket'; end if;
  if length(subj) > 150 then raise exception 'หัวข้อยาวเกิน 150 ตัวอักษร'; end if;
  if p_category is null or not exists (select 1 from public.ticket_categories where id = p_category and active) then raise exception 'เลือกหมวดหมู่ปัญหา'; end if;
  if p_urgency is null or p_urgency not in ('normal', 'urgent', 'critical') then raise exception 'เลือกระดับความเร่งด่วน'; end if;
  select array_agg(distinct d) into docs from unnest(coalesce(p_docs, '{}'::text[])) d where nullif(trim(d), '') is not null;
  docs := coalesce(docs, '{}'::text[]);
  if cardinality(docs) > 100 then raise exception 'เปิดได้ครั้งละไม่เกิน 100 ออเดอร์'; end if;
  if length(coalesce(p_note, '')) > 2000 then raise exception 'หมายเหตุยาวเกิน 2,000 ตัวอักษร'; end if;
  select d into bad from unnest(docs) d where not exists (select 1 from public.bc_orders o where o.doc_no = d and o.employee_id = me) limit 1;
  if bad is not null then raise exception 'ไม่พบออเดอร์ % ในรายการของคุณ', bad; end if;
  select coalesce(o.order_no, i.doc_no) into bad from public.order_ticket_items i join public.order_tickets t on t.id = i.ticket_id
    left join public.bc_orders o on o.doc_no = i.doc_no and o.employee_id = me
    where t.employee_id = me and t.status <> 'closed' and i.doc_no = any(docs) limit 1;
  if bad is not null then raise exception 'ออเดอร์ % มี Ticket ที่ยังไม่ปิดอยู่แล้ว', bad; end if;
  insert into public.order_tickets (employee_id, team, urgency, note, subject, category_id)
    values (me, (select team from public.employees where id = me), p_urgency, nullif(left(trim(coalesce(p_note, '')), 2000), ''), subj, p_category)
    returning id, ref into tid, r;
  insert into public.order_ticket_items (ticket_id, doc_no, order_no, order_date, status, bc_status, amount)
    select tid, o.doc_no, o.order_no, o.order_date, o.status, o.bc_status, o.amount from public.bc_orders o where o.employee_id = me and o.doc_no = any(docs);
  return jsonb_build_object('id', tid, 'ref', r);
end; $$;
revoke all on function public.my_ticket_open(text[], text, text, text, uuid) from public, anon;
grant execute on function public.my_ticket_open(text[], text, text, text, uuid) to authenticated;
notify pgrst, 'reload schema';
