-- TSM ระบบแบ่งลีด · เฟส 5: หน้าตั้งค่า (schema 19)
-- ผู้ดูแลระบบ: คอลัมน์ ตัวเลือก สิทธิ์ (lead_set_field มีแล้ว) + ดูค่าที่มีอยู่จริงก่อนแปลงข้อความเป็นรายการ
-- ผู้ดูแลและซุป: วันรอ (เพิ่ม/ลบ) และกติกาการแบ่งต่อทีม (app_settings.lead_alloc_rules)

-- ค่าที่มีอยู่จริงของคอลัมน์ (ทั้งในลีดและรอบ) พร้อมจำนวน · ใช้ตอนแปลงข้อความ → รายการ
create or replace function public.lead_field_values(p_key text)
returns table (value text, n bigint)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare sc text;
begin
  if not public.has_perm('manageUsers') then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  select scope into sc from public.lead_fields where key = p_key;
  if sc is null then raise exception 'ไม่มีคอลัมน์ %', p_key; end if;
  return query
  select v, count(*) from (
    select case when sc = 'lead' then l.data ->> p_key end v from public.leads l where sc = 'lead'
    union all select r.data ->> p_key from public.lead_rounds r where sc = 'round'
    union all select l.raw ->> p_key from public.leads l) x
  where coalesce(trim(v), '') <> '' group by v order by count(*) desc, v limit 200;
end; $$;

-- ลบกติกาวันรอ (ช่องว่าง = กลับไปใช้ค่ากลางของเส้นทาง)
create or replace function public.lead_clear_cooldown(p_from text, p_to text, p_outcome text)
returns void language plpgsql security definer set search_path = public as $$
declare old jsonb;
begin
  if not public.has_perm('manageLeads') then raise exception 'ไม่มีสิทธิ์ตั้งวันรอ'; end if;
  delete from public.lead_cooldowns c where from_team = coalesce(p_from, '*') and to_team = coalesce(p_to, '*') and coalesce(outcome, '') = coalesce(p_outcome, '')
  returning to_jsonb(c) into old;
  if old is not null then
    insert into public.lead_config_log (kind, ref, before) values ('cooldown', coalesce(p_from, '*') || '→' || coalesce(p_to, '*') || ':' || coalesce(p_outcome, '*'), old);
  end if;
end; $$;

-- กติกาการแบ่งต่อทีม · p_rules: {"A": {"mode":"mix","min":300,"max":620,"deductHold":true,"returnDays":3}, ...}
create or replace function public.lead_set_alloc_rules(p_rules jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare t text; r jsonb; old jsonb;
begin
  if not public.has_perm('manageLeads') then raise exception 'ไม่มีสิทธิ์ตั้งกติกาการแบ่ง'; end if;
  for t, r in select * from jsonb_each(coalesce(p_rules, '{}')) loop
    if not exists (select 1 from public.teams where code = t) then raise exception 'ไม่พบทีม %', t; end if;
    if coalesce(r ->> 'mode', '') not in ('equal', 'cap', 'mix') then raise exception 'วิธีแบ่งของทีม % ไม่ถูกต้อง', t; end if;
    if coalesce((r ->> 'min')::int, 0) < 0 or coalesce((r ->> 'max')::int, 0) < coalesce((r ->> 'min')::int, 0) then
      raise exception 'ทีม %: สูงสุดต้องไม่น้อยกว่าขั้นต่ำ', t;
    end if;
  end loop;
  select value into old from public.app_settings where key = 'lead_alloc_rules';
  insert into public.app_settings (key, value, updated_at) values ('lead_alloc_rules', p_rules, now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
  insert into public.lead_config_log (kind, ref, before, after) values ('alloc_rules', 'lead_alloc_rules', old, p_rules);
end; $$;

insert into public.app_settings (key, value) values ('lead_alloc_rules', '{
  "A": {"mode": "mix", "min": 300, "max": 620, "deductHold": true, "returnDays": 3},
  "B": {"mode": "mix", "min": 300, "max": 620, "deductHold": true, "returnDays": 3},
  "C": {"mode": "cap", "min": 280, "max": 520, "deductHold": true, "returnDays": 7}}'::jsonb)
on conflict (key) do nothing;

grant execute on function public.lead_field_values(text), public.lead_clear_cooldown(text, text, text), public.lead_set_alloc_rules(jsonb) to authenticated;
revoke execute on function public.lead_field_values(text), public.lead_clear_cooldown(text, text, text), public.lead_set_alloc_rules(jsonb) from anon, public;

insert into public.app_settings (key, value) values ('schema_version', '19'::jsonb)
on conflict (key) do update set value = excluded.value;
notify pgrst, 'reload schema';
