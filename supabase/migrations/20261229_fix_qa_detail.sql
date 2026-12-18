-- ===== 2026-12-29 แก้หน้า "คุณภาพการขาย" โหลดไม่ได้ (column reference "team" is ambiguous) =====
create or replace function public.my_qa_detail(p_month date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); m date := date_trunc('month', coalesce(p_month, public._bkk_today()))::date; tm text;
        st jsonb := public._setting('qa_staff'); v jsonb; crit jsonb; v_team jsonb; q record;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  select e.team into tm from public.employees e where e.id = me;
  select * into q from public.qam_people where employee_id = me and month = m limit 1;
  if q is null then return null; end if;
  v := q.staff_view;
  if coalesce((st ->> 'show_team_avg')::boolean, true) then
    select coalesce(jsonb_object_agg(code, a), '{}'::jsonb) into v_team from (
      select c ->> 'code' code, round(avg((c ->> 'avg')::numeric), 2) a
      from public.qam_people p join public.employees e on e.id = p.employee_id, jsonb_array_elements(coalesce(p.staff_view -> 'criteria', '[]'::jsonb)) c
      where p.month = m and e.team = tm and c ->> 'avg' is not null group by 1) z;
  end if;
  crit := case when coalesce((st ->> 'show_criteria')::boolean, true) and coalesce((v ->> 'evaluations')::int, 0) >= coalesce((st ->> 'min_cases')::int, 0)
               then coalesce(v -> 'criteria', '[]'::jsonb) else null end;
  return jsonb_build_object('month', m, 'fetched_at', q.fetched_at, 'settings', st, 'advice', public._setting('qa_advice'),
    'view', v - 'criteria' - 'team' - 'growth', 'criteria', crit, 'team_avg', v_team,
    'criteria_hidden', case when crit is null then coalesce((v ->> 'evaluations')::int, 0) end);
end; $$;

-- ===== หน้าแรกพนักงาน: ตัวเลขวันนี้จากลีด (อัปเดตทันที ยอดเบื้องต้น ยอดจริงตาม BC เข้าหลังนำเข้า) =====
create or replace function public.my_today_leads()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); t date := public._bkk_today(); r record;
begin
  if me is null then raise exception 'สำหรับบัญชีพนักงานเท่านั้น'; end if;
  select * into r from public._mission_leads(array[me], t, t, null);
  return jsonb_build_object('date', t, 'called', r.called, 'sold', r.sold, 'amt', r.amt,
    'last_tls', (select max(work_date) from public.tls_daily where employee_id = me));
end; $$;
grant execute on function public.my_today_leads() to authenticated;
