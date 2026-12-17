-- TSM ระบบแบ่งลีด · เฟส 4: ลีดของฉัน (พนักงาน) (schema 18)
-- พนักงานเห็นเฉพาะลีดในมือตัวเอง และเฉพาะคอลัมน์ที่สิทธิ์ไม่ใช่ "ซ่อน" · บันทึกผลผ่าน lead_update_round (ตรวจสิทธิ์ทุกคอลัมน์)

-- วันนัดโทรกลับ: ผลการโทรที่ติดธง callback ต้องมีวันนัด
insert into public.lead_fields (key, label, kind, scope, core, calc, perms, aliases, sort_order) values
 ('cb', 'วันนัดโทรกลับ', 'date', 'round', true, false, '{"ADMIN":"edit","SUP":"edit","MGR":"view","team:A":"edit","team:B":"edit","team:C":"edit"}', '{วันนัด,นัดโทรกลับ}', 65)
on conflict (key) do nothing;

create or replace function public.lead_update_round(p_round uuid, p_values jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare aud text := public.lead_audience(); r public.lead_rounds; l public.leads; f public.lead_fields; k text; v jsonb;
  lead_new jsonb; round_new jsonb; opt record; merged jsonb; closes boolean := false;
begin
  if aud is null then raise exception 'ไม่มีสิทธิ์'; end if;
  select * into r from public.lead_rounds where id = p_round for update;
  if not found then raise exception 'ไม่พบลีด'; end if;
  if aud like 'team:%' and (r.employee_id is distinct from public.my_employee() or r.status <> 'assigned') then
    raise exception 'ลีดนี้ไม่ได้อยู่ในมือคุณ';
  end if;
  select * into l from public.leads where id = r.lead_id for update;
  lead_new := l.data; round_new := r.data;
  for k, v in select * from jsonb_each(coalesce(p_values, '{}'::jsonb)) loop
    if k in ('o', 'emp') then raise exception 'คอลัมน์ % แก้จากที่นี่ไม่ได้', k; end if;
    select * into f from public.lead_fields where key = k;
    if not found then raise exception 'ไม่มีคอลัมน์ %', k; end if;
    if public._lead_access(f, aud) <> 'edit' then raise exception 'ไม่มีสิทธิ์แก้ %', f.label; end if;
    v := public._lead_check_value(f, v);
    if f.scope = 'lead' then lead_new := jsonb_set(lead_new, array[k], v); else round_new := jsonb_set(round_new, array[k], v); end if;
  end loop;
  -- ผลการโทรที่ปิดลีด / ต้องมีเลขออเดอร์ใหม่และยอดขาย
  merged := lead_new || round_new;
  select o.* into opt from public.lead_field_options o where o.field_key = 'last' and o.label = merged ->> 'last';
  if found then closes := coalesce((opt.flags ->> 'close')::boolean, false); end if;
  if found and coalesce((opt.flags ->> 'callback')::boolean, false) and coalesce(merged ->> 'cb', '') = '' then
    raise exception '"%" ต้องใส่วันนัดโทรกลับ', opt.label;
  end if;
  if found and coalesce((opt.flags ->> 'needs_order')::boolean, false)
     and (coalesce(merged ->> 'newo', '') = '' or coalesce(merged ->> 'amt', '') = '') then
    raise exception '"%" ต้องใส่ New Order และยอดขาย', opt.label;
  end if;
  update public.leads set data = lead_new, order_date = coalesce((lead_new ->> 'od')::date, order_date), updated_at = now() where id = l.id;
  update public.lead_rounds set data = round_new, outcome = round_new ->> 'last', updated_at = now(),
    status = case when closes then 'closed' else status end,
    closed_at = case when closes then coalesce(closed_at, now()) else closed_at end
  where id = r.id returning * into r;
  insert into public.lead_events (lead_id, round_id, kind, detail)
  values (l.id, r.id, 'update', jsonb_build_object('values', p_values, 'status', r.status));
  return jsonb_build_object('round', to_jsonb(r), 'lead', lead_new);
end; $$;

-- คอลัมน์ที่ผู้ใช้คนนี้เห็น (ไม่รวมที่ซ่อน) พร้อมสิทธิ์และตัวเลือก
create or replace function public.my_lead_fields()
returns table (key text, label text, kind text, access text, sort_order int, options jsonb)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare aud text := public.lead_audience();
begin
  if aud is null then raise exception 'ไม่มีสิทธิ์'; end if;
  return query
  select f.key, f.label, f.kind, public._lead_access(f, aud), f.sort_order,
    coalesce((select jsonb_agg(jsonb_build_object('label', o.label, 'color', o.color, 'flags', o.flags) order by o.sort_order)
              from public.lead_field_options o where o.field_key = f.key and o.archived_at is null), '[]')
  from public.lead_fields f
  where public._lead_access(f, aud) <> 'hide' and f.key <> 'emp'
  order by f.sort_order;
end; $$;

-- ลีดในมือ (open) หรือที่ปิดแล้วใน 30 วัน (done) · ค่าเฉพาะคอลัมน์ที่เห็น · od = วันที่ออเดอร์เดิม · age = อายุลีด (วัน)
create or replace function public.my_leads(p_view text default 'open')
returns table (round_id uuid, order_no text, round_no int, status text, assigned_at timestamptz, closed_at timestamptz, updated_at timestamptz, vals jsonb)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := public.my_employee(); aud text := public.lead_audience(); vis text[];
begin
  if me is null then raise exception 'เฉพาะพนักงาน'; end if;
  select array_agg(f.key) into vis from public.lead_fields f where public._lead_access(f, aud) <> 'hide';
  return query
  select r.id, l.order_no, r.round_no, r.status, r.assigned_at, r.closed_at, r.updated_at,
    (select coalesce(jsonb_object_agg(e.key, e.value), '{}') from jsonb_each(
       l.data || r.data || jsonb_build_object('od', l.order_date, 'age', current_date - l.order_date)) e
     where e.key = any(vis) and e.value <> 'null'::jsonb)
  from public.lead_rounds r join public.leads l on l.id = r.lead_id
  where r.employee_id = me
    and case when p_view = 'done' then r.status = 'closed' and r.closed_at > now() - interval '30 days' else r.status = 'assigned' end
  order by r.assigned_at desc nulls last, l.order_no;
end; $$;

-- ประวัติของลีด (ทุกรอบ ทุกทีม) สำหรับลีดในมือตัวเอง · แสดงเฉพาะเหตุการณ์และผลการโทร ไม่แสดงค่าคอลัมน์ที่ซ่อน
create or replace function public.my_lead_history(p_round uuid)
returns table (at timestamptz, kind text, round_no int, team text, outcome text, who text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare l uuid;
begin
  select r.lead_id into l from public.lead_rounds r where r.id = p_round and r.employee_id = public.my_employee();
  if l is null then raise exception 'ลีดนี้ไม่ได้อยู่ในมือคุณ'; end if;
  return query
  select ev.at, ev.kind, r.round_no, r.team, ev.detail -> 'values' ->> 'last',
    coalesce(nullif(p.display_name, ''), case when ev.kind in ('release') then 'ระบบ' else '' end)
  from public.lead_events ev left join public.lead_rounds r on r.id = ev.round_id left join public.profiles p on p.id = ev.actor
  where ev.lead_id = l order by ev.at desc limit 50;
end; $$;

grant execute on function public.my_lead_fields(), public.my_leads(text), public.my_lead_history(uuid) to authenticated;
revoke execute on function public.my_lead_fields(), public.my_leads(text), public.my_lead_history(uuid) from anon, public;

insert into public.app_settings (key, value) values ('schema_version', '18'::jsonb)
on conflict (key) do update set value = excluded.value;
notify pgrst, 'reload schema';
