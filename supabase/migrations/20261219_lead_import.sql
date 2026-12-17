-- TSM ระบบแบ่งลีด · เฟส 2: นำเข้าลีด (schema 16)
-- นำเข้าแยกจากการแบ่ง: ลีดเข้า "คลังรอแบ่ง" (pool) หรือมอบงานตามผู้ถือในไฟล์ทันที
-- ลีดที่มีในระบบแล้ว → แยกเป็นกรณี (_lead_case) ให้ซุปเลือกวิธีจัดการ · ข้อมูลที่พนักงานกรอก (ค่าของรอบที่เปิดอยู่) ไฟล์ไม่เขียนทับ

-- กรณีของออเดอร์หนึ่งเมื่อจะนำเข้าให้ทีม p_team (ผู้ถือในไฟล์ p_holder ถ้ามี)
create or replace function public._lead_case(p_order text, p_team text, p_holder uuid)
returns table (lead_id uuid, round_id uuid, lead_case text, holder uuid, available_from date)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare l uuid; r public.lead_rounds; d int;
begin
  select id into l from public.leads where order_no = p_order;
  if l is null then return query select null::uuid, null::uuid, 'new', null::uuid, null::date; return; end if;
  select * into r from public.lead_rounds where lead_rounds.lead_id = l and status <> 'closed';
  if found then
    return query select l, r.id,
      case when r.team is distinct from p_team then 'open_other_team'
           when p_holder is not null and r.employee_id is not null and r.employee_id <> p_holder then 'held_other'
           else 'open_same' end, r.employee_id, r.available_from;
    return;
  end if;
  select * into r from public.lead_rounds where lead_rounds.lead_id = l order by round_no desc limit 1;
  if not found then return query select l, null::uuid, 'reopen', null::uuid, null::date; return; end if;
  d := public.lead_cooldown_days(r.team, p_team, coalesce(r.outcome, r.data ->> 'hist'));
  if d < 0 then return query select l, r.id, 'never', null::uuid, null::date;
  elsif coalesce(r.closed_at, r.updated_at)::date + d > current_date then return query select l, r.id, 'waiting', null::uuid, coalesce(r.closed_at, r.updated_at)::date + d;
  else return query select l, r.id, 'reopen', null::uuid, null::date; end if;
end; $$;

-- ตรวจก่อนนำเข้า: p_orders และ p_holders (รหัสพนักงาน) เรียงคู่กัน
create or replace function public.lead_import_preview(p_orders text[], p_team text, p_holders text[] default null)
returns table (order_no text, lead_case text, holder_code text, available_from date)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.has_perm('manageLeads') then raise exception 'ไม่มีสิทธิ์นำเข้าลีด'; end if;
  return query
  select o.v, c.lead_case, e2.emp_code, c.available_from
  from unnest(p_orders, coalesce(p_holders, array_fill(null::text, array[cardinality(p_orders)]))) with ordinality as o(v, h, i)
  left join public.employees e on e.emp_code = o.h
  cross join lateral public._lead_case(o.v, p_team, e.id) c
  left join public.employees e2 on e2.id = c.holder
  order by o.i;
end; $$;

-- ค่าจากไฟล์ → jsonb ของคอลัมน์ scope ที่กำหนด · ค่าที่ไม่ผ่านการตรวจย้ายไปเก็บเป็นค่าดิบ (ไม่ทำให้ทั้งไฟล์ล้ม)
create or replace function public._lead_file_values(p_values jsonb, p_scope text, inout raw jsonb, out vals jsonb)
language plpgsql stable security definer set search_path = public as $$
declare k text; v jsonb; f public.lead_fields;
begin
  vals := '{}';
  for k, v in select * from jsonb_each(coalesce(p_values, '{}')) loop
    select * into f from public.lead_fields where key = k and archived_at is null and scope = p_scope and key not in ('o', 'emp') and not calc;
    if not found then continue; end if;
    begin
      vals := vals || jsonb_build_object(k, public._lead_check_value(f, v));
    exception when others then
      raw := raw || jsonb_build_object(k, v #>> '{}');
    end;
  end loop;
end; $$;

-- นำเข้า · p_batch: {id?, file_name, sheet, team, direct} (ส่ง id เดิมเพื่อนำเข้าต่อเป็นชุด)
-- p_rows: [{order_no, holder (รหัสพนักงาน), values: {key: ค่า}, raw: {key: ค่าดิบ}}] · p_actions: {กรณี: วิธี} ตาม CASES ใน src/lib/leadImport.js
create or replace function public.lead_import_commit(p_batch jsonb, p_rows jsonb, p_actions jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare b public.lead_batches; team text := p_batch ->> 'team'; direct boolean := coalesce((p_batch ->> 'direct')::boolean, false);
  x jsonb; c record; act text; emp uuid; lid uuid; rid uuid; lv record; rv record; fraw jsonb; st text; rno int;
  counts jsonb := '{}'; n_done int := 0; n_skip int := 0; unknown_holders text[] := '{}'; closes boolean; avail date;
  acts constant jsonb := '{"new":"import","open_same":"skip","held_other":"keep","open_other_team":"move","reopen":"reopen","waiting":"wait","never":"skip"}';
begin
  if not public.has_perm('manageLeads') then raise exception 'ไม่มีสิทธิ์นำเข้าลีด'; end if;
  if not exists (select 1 from public.teams where code = team) then raise exception 'ไม่พบทีม %', team; end if;
  if p_batch ? 'id' then
    select * into b from public.lead_batches where id = (p_batch ->> 'id')::uuid for update;
    if not found then raise exception 'ไม่พบชุดนำเข้า'; end if;
  else
    insert into public.lead_batches (file_name, sheet, team, summary) values (coalesce(p_batch ->> 'file_name', '-'), p_batch ->> 'sheet', team,
      jsonb_build_object('direct', direct, 'actions', p_actions)) returning * into b;
  end if;

  for x in select * from jsonb_array_elements(coalesce(p_rows, '[]')) loop
    emp := null;
    if coalesce(x ->> 'holder', '') <> '' then
      select id into emp from public.employees where emp_code = x ->> 'holder';
      if emp is null and not (x ->> 'holder' = any(unknown_holders)) then unknown_holders := unknown_holders || (x ->> 'holder'); end if;
    end if;
    select * into c from public._lead_case(public._norm_order(x ->> 'order_no'), team, emp);
    act := coalesce(p_actions ->> c.lead_case, acts ->> c.lead_case);
    counts := jsonb_set(counts, array[c.lead_case], coalesce(counts -> c.lead_case, '{}') || jsonb_build_object(act, coalesce((counts -> c.lead_case ->> act)::int, 0) + 1));
    if act in ('skip', 'keep') then n_skip := n_skip + 1; continue; end if;

    fraw := coalesce(x -> 'raw', '{}');
    select * into lv from public._lead_file_values(x -> 'values', 'lead', fraw); fraw := lv.raw;
    select * into rv from public._lead_file_values(x -> 'values', 'round', fraw); fraw := rv.raw;

    -- ลีด: ใหม่ → สร้าง · มีแล้ว → เติม/อัปเดตข้อมูลตั้งต้น (scope lead) ค่าดิบรวมกับของเดิม
    if c.lead_id is null then
      insert into public.leads (order_no, order_date, data, raw, first_batch_id)
      values (public._norm_order(x ->> 'order_no'), (lv.vals ->> 'od')::date, lv.vals, fraw, b.id) returning id into lid;
    else
      lid := c.lead_id;
      update public.leads set data = data || lv.vals, raw = leads.raw || fraw, order_date = coalesce((lv.vals ->> 'od')::date, order_date), updated_at = now() where id = lid;
    end if;

    if act = 'update_base' then
      insert into public.lead_events (lead_id, round_id, kind, detail) values (lid, c.round_id, 'import', jsonb_build_object('batch', b.id, 'case', c.lead_case, 'action', act));
      n_done := n_done + 1; continue;
    elsif act = 'pool' then
      update public.lead_rounds set status = 'pool', employee_id = null, assigned_at = null, updated_at = now() where id = c.round_id;
      insert into public.lead_events (lead_id, round_id, kind, detail) values (lid, c.round_id, 'unassign', jsonb_build_object('batch', b.id, 'from', c.holder));
      n_done := n_done + 1; continue;
    elsif act = 'move' and c.lead_case = 'held_other' then
      update public.lead_rounds set employee_id = emp, status = 'assigned', assigned_at = now(), updated_at = now() where id = c.round_id;
      insert into public.lead_events (lead_id, round_id, kind, detail) values (lid, c.round_id, 'move', jsonb_build_object('batch', b.id, 'from', c.holder, 'to', emp));
      n_done := n_done + 1; continue;
    elsif act = 'move' then  -- ยังเปิดอยู่ที่ทีมอื่น: ปิดรอบเดิมว่าย้ายทีม
      update public.lead_rounds set status = 'closed', closed_at = now(), updated_at = now(), data = data || '{"_closed_by":"ย้ายทีม"}' where id = c.round_id;
      insert into public.lead_events (lead_id, round_id, kind, detail) values (lid, c.round_id, 'close', jsonb_build_object('batch', b.id, 'reason', 'ย้ายไปทีม ' || team));
    end if;

    -- รอบใหม่: พักไว้ (ยังไม่ครบวันรอ) · มอบตามผู้ถือในไฟล์ · หรือเข้าคลังรอแบ่ง · ผลการโทรที่ปิดลีดในไฟล์ → ปิดรอบ (ไฟล์ย้อนหลัง)
    select coalesce(max(round_no), 0) + 1 into rno from public.lead_rounds where lead_id = lid;
    select coalesce((o.flags ->> 'close')::boolean, false) into closes from public.lead_field_options o where o.field_key = 'last' and o.label = rv.vals ->> 'last';
    avail := case when act = 'wait' then c.available_from end;
    st := case when coalesce(closes, false) then 'closed' when act = 'wait' then 'waiting' when direct and emp is not null then 'assigned' else 'pool' end;
    insert into public.lead_rounds (lead_id, round_no, team, employee_id, status, available_from, outcome, data, batch_id, assigned_at, closed_at)
    values (lid, rno, team, case when st in ('assigned', 'closed') and direct then emp end, st, avail, rv.vals ->> 'last', rv.vals, b.id,
      case when st = 'assigned' then now() end, case when st = 'closed' then now() end)
    returning id into rid;
    insert into public.lead_events (lead_id, round_id, kind, detail)
    values (lid, rid, 'import', jsonb_build_object('batch', b.id, 'case', c.lead_case, 'action', act, 'status', st, 'holder', emp));
    n_done := n_done + 1;
  end loop;

  update public.lead_batches set total = total + jsonb_array_length(coalesce(p_rows, '[]')), imported = imported + n_done, skipped = lead_batches.skipped + n_skip,
    summary = summary || jsonb_build_object('counts', public._jsonb_add_counts(summary -> 'counts', counts),
      'unknown_holders', coalesce(summary -> 'unknown_holders', '[]') || to_jsonb(unknown_holders))
  where id = b.id returning * into b;
  return jsonb_build_object('batch_id', b.id, 'imported', n_done, 'skipped', n_skip, 'counts', counts, 'unknown_holders', to_jsonb(unknown_holders));
end; $$;

create or replace function public._norm_order(v text) returns text language sql immutable as $$
  select regexp_replace(regexp_replace(coalesce(v, ''), '\s+', '', 'g'), '\.0+$', '');
$$;

-- รวมยอดนับ {กรณี: {วิธี: n}} ของชุดที่นำเข้าเป็นหลายครั้ง
create or replace function public._jsonb_add_counts(a jsonb, b jsonb) returns jsonb language sql immutable as $$
  select coalesce(jsonb_object_agg(c, v), '{}') from (
    select c, jsonb_object_agg(k, n) v from (
      select c, k, sum(n::int) n from (
        select c.key c, x.key k, x.value::text n from jsonb_each(coalesce(a, '{}')) c, jsonb_each_text(c.value) x
        union all select c.key, x.key, x.value::text from jsonb_each(coalesce(b, '{}')) c, jsonb_each_text(c.value) x) s
      group by c, k) t group by c) u;
$$;

-- จำรูปแบบไฟล์ (การจับคู่หัวคอลัมน์) · ซุปและผู้ดูแล
create or replace function public.lead_save_template(p_name text, p_team text, p_mapping jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm('manageLeads') then raise exception 'ไม่มีสิทธิ์'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'ตั้งชื่อรูปแบบไฟล์ก่อน'; end if;
  insert into public.lead_import_templates (name, team, mapping) values (trim(p_name), p_team, coalesce(p_mapping, '{}'))
  on conflict (name) do update set team = excluded.team, mapping = excluded.mapping;
  insert into public.lead_config_log (kind, ref, after) values ('template', trim(p_name), jsonb_build_object('team', p_team, 'mapping', p_mapping));
end; $$;

insert into public.lead_import_templates (name, team, mapping) values
  ('ไฟล์ซุปเตรียมจาก JST (Sup Assign)', 'C', '{"หมายเหตุจากผู้ขาย": "abprod"}'),
  ('ลีดทีม A/B (สด)', 'A', '{}')
on conflict (name) do nothing;

revoke all on function public._lead_case(text, text, uuid), public._lead_file_values(jsonb, text, jsonb), public._norm_order(text), public._jsonb_add_counts(jsonb, jsonb) from public, authenticated, anon;
grant execute on function public.lead_import_preview(text[], text, text[]), public.lead_import_commit(jsonb, jsonb, jsonb), public.lead_save_template(text, text, jsonb) to authenticated;
revoke execute on function public.lead_import_preview(text[], text, text[]), public.lead_import_commit(jsonb, jsonb, jsonb), public.lead_save_template(text, text, jsonb) from anon, public;

insert into public.app_settings (key, value) values ('schema_version', '16'::jsonb)
on conflict (key) do update set value = excluded.value;
notify pgrst, 'reload schema';
