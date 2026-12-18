-- ============================================================================
-- v1.30.1 · ดึงคะแนน QA ทีละเดือน (คิว) + ลองใหม่อัตโนมัติ + ย้อนหลังได้ 12 เดือน
-- เดิมยิงคำขอทุกเดือนพร้อมกัน QAM ประมวลผลไม่ทัน (statement timeout 57014) ได้มาเดือนเดียว
-- ============================================================================
alter table public.qam_sync_log add column if not exists tries int not null default 0;
alter table public.qam_sync_log drop constraint if exists qam_sync_log_status_check;
alter table public.qam_sync_log add constraint qam_sync_log_status_check check (status in ('QUEUED', 'PENDING', 'DONE', 'ERROR'));
alter table public.qam_sync_log alter column status set default 'QUEUED';

-- ยิงคำขอจริงของแถวในคิว
create or replace function public._qam_fire(p_id bigint)
returns bigint language plpgsql security definer set search_path = public, extensions as $$
declare c public.qam_config; l public.qam_sync_log; rid bigint;
begin
  select * into c from public.qam_config where id = 1 and enabled;
  select * into l from public.qam_sync_log where id = p_id;
  if c.id is null or l.id is null then return null; end if;
  select net.http_post(url := c.api_url || '/rest/v1/rpc/qa_api_department', body := jsonb_build_object('p_month', l.month),
    headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', c.anon_key, 'x-api-key', c.api_key), timeout_milliseconds := 60000) into rid;
  update public.qam_sync_log set status = 'PENDING', request_id = rid, requested_at = now(), tries = tries + 1 where id = p_id;
  return rid;
end; $$;

-- ส่งเดือนถัดไปในคิว เมื่อไม่มีคำขอที่กำลังรอคำตอบ (ทีละ 1 เดือน)
create or replace function public.qam_pump()
returns bigint language plpgsql security definer set search_path = public as $$
declare nxt bigint;
begin
  if not exists (select 1 from public.qam_config where id = 1 and enabled) then return null; end if;
  if exists (select 1 from public.qam_sync_log where status = 'PENDING' and requested_at > now() - interval '5 minutes') then return null; end if;
  select id into nxt from public.qam_sync_log where status = 'QUEUED' order by id limit 1 for update skip locked;
  if nxt is null then return null; end if;
  return public._qam_fire(nxt);
end; $$;

-- ขอเดือนหนึ่ง: ใส่คิว (ไม่ซ้ำกับเดือนที่รออยู่) แล้วส่งถ้าว่าง
create or replace function public.qam_request(p_month date)
returns bigint language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; lid bigint;
begin
  if not exists (select 1 from public.qam_config where id = 1 and enabled) then raise exception 'ยังไม่ได้เชื่อมกับ QAM'; end if;
  select id into lid from public.qam_sync_log where month = m and status in ('QUEUED', 'PENDING') limit 1;
  if lid is null then insert into public.qam_sync_log (month, status) values (m, 'QUEUED') returning id into lid; end if;
  perform public.qam_pump();
  return lid;
end; $$;

create or replace function public.qam_sync_months(p_months int default 12)
returns int language plpgsql security definer set search_path = public as $$
declare today date := public._bkk_today(); i int; n int := greatest(1, least(coalesce(p_months, 12), 12));
begin
  if auth.uid() is not null and not (public.has_perm('manageUsers') or public.has_perm('manageSales')) then raise exception 'ไม่มีสิทธิ์ดึงคะแนน QA'; end if;
  for i in 0 .. n - 1 loop   -- เดือนนี้ก่อน แล้วย้อนไปทีละเดือน
    perform public.qam_request((date_trunc('month', today) - make_interval(months => i))::date);
  end loop;
  return n;
end; $$;

-- เก็บคำตอบ · พังเพราะ QAM ช้า/ล่ม (5xx) ลองใหม่ได้ 3 ครั้ง · จบแล้วส่งเดือนถัดไป
create or replace function public.qam_collect()
returns int language plpgsql security definer set search_path = public, extensions as $$
declare l record; r record; j jsonb; m date; done int := 0; n int;
begin
  if auth.uid() is not null and not public.is_active_user() then raise exception 'ไม่มีสิทธิ์'; end if;
  if to_regclass('net._http_response') is null then return 0; end if;
  for l in select * from public.qam_sync_log where status = 'PENDING' order by id loop
    execute 'select status_code, content, error_msg from net._http_response where id = $1' into r using l.request_id;
    if r is null then
      if l.requested_at < now() - interval '30 minutes' then
        update public.qam_sync_log set status = 'ERROR', error = 'ไม่ได้รับคำตอบจาก QAM', finished_at = now() where id = l.id;
      end if;
      continue;
    end if;
    if r.status_code is distinct from 200 then
      if (r.status_code is null or r.status_code >= 500) and l.tries < 3 then
        update public.qam_sync_log set status = 'QUEUED', http_status = r.status_code, error = left(coalesce(r.error_msg, r.content, ''), 500) where id = l.id;
      else
        update public.qam_sync_log set status = 'ERROR', http_status = r.status_code, error = left(coalesce(r.error_msg, r.content, ''), 500), finished_at = now() where id = l.id;
      end if;
      continue;
    end if;
    j := r.content::jsonb;
    m := coalesce(to_date(j ->> 'month', 'YYYY-MM'), l.month);
    insert into public.qam_people (month, emp_code, employee_id, department, staff_view, supervisor_view, fetched_at)
    select m, e.emp_code, e.id, p ->> 'department', coalesce(p -> 'staff_view', '{}'), coalesce(p -> 'supervisor_view', '{}'), now()
    from jsonb_array_elements(coalesce(j -> 'people', '[]')) p join public.employees e on upper(e.emp_code) = upper(p ->> 'emp_code')
    on conflict (month, emp_code) do update set employee_id = excluded.employee_id, department = excluded.department,
      staff_view = excluded.staff_view, supervisor_view = excluded.supervisor_view, fetched_at = excluded.fetched_at;
    get diagnostics n = row_count;
    delete from public.qam_people q where q.month = m
      and not exists (select 1 from jsonb_array_elements(coalesce(j -> 'people', '[]')) p where upper(p ->> 'emp_code') = upper(q.emp_code));
    insert into public.qam_overview (month, department, data, fetched_at)
    select m, o.key, o.value, now() from jsonb_each(coalesce(j -> 'overview', '{}')) o
    on conflict (month, department) do update set data = excluded.data, fetched_at = excluded.fetched_at;
    update public.qam_sync_log set status = 'DONE', http_status = 200, people = n, error = null, finished_at = now() where id = l.id;
    done := done + 1;
  end loop;
  perform public.qam_pump();
  return done;
end; $$;

-- แนวโน้มรายเดือน: รวมของที่ QAM ส่งมา (6 เดือน) กับเดือนที่เก็บไว้ใน TSM (สูงสุด 12 เดือน)
create or replace function public.my_qa_detail(p_month date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.my_employee(); m date := date_trunc('month', coalesce(p_month, public._bkk_today()))::date; tm text;
        st jsonb := public._setting('qa_staff'); v jsonb; crit jsonb; v_team jsonb; q record; tr jsonb; ttr jsonb; t_score numeric; t_risk jsonb;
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
    -- คะแนนเฉลี่ยทีม และ % ของเคสที่พบพฤติกรรมเสี่ยงแต่ละแบบ (ทั้งทีม)
    select round(avg((p.staff_view ->> 'qa_score')::numeric), 4) into t_score
      from public.qam_people p join public.employees e on e.id = p.employee_id where p.month = m and e.team = tm and p.staff_view ->> 'qa_score' is not null;
    select coalesce(jsonb_object_agg(code, rate), '{}'::jsonb) into t_risk from (
      select r ->> 'code' code, round(sum((r ->> 'count')::numeric) / nullif((select sum((p2.staff_view ->> 'evaluations')::numeric)
          from public.qam_people p2 join public.employees e2 on e2.id = p2.employee_id where p2.month = m and e2.team = tm), 0), 4) rate
      from public.qam_people p join public.employees e on e.id = p.employee_id, jsonb_array_elements(coalesce(p.staff_view -> 'risky_behaviours', '[]'::jsonb)) r
      where p.month = m and e.team = tm and r ->> 'code' is not null group by 1) z where rate is not null;
  end if;
  crit := case when coalesce((st ->> 'show_criteria')::boolean, true) and coalesce((v ->> 'evaluations')::int, 0) >= coalesce((st ->> 'min_cases')::int, 0)
               then coalesce(v -> 'criteria', '[]'::jsonb) else null end;
  -- ของฉัน: เดือนที่เก็บไว้ชนะ (ข้อมูลล่าสุด) เติมด้วย trend จาก QAM
  select coalesce(jsonb_agg(jsonb_build_object('month', mon, 'qa_score', s, 'evaluations', n) order by mon), '[]'::jsonb) into tr from (
    select distinct on (mon) mon, s, n from (
      select to_char(p.month, 'YYYY-MM') mon, (p.staff_view ->> 'qa_score')::numeric s, (p.staff_view ->> 'evaluations')::int n, 0 pri
        from public.qam_people p where p.employee_id = me and p.month between (m - interval '11 months')::date and m and p.staff_view ->> 'qa_score' is not null
      union all
      select t ->> 'month', (t ->> 'qa_score')::numeric, (t ->> 'evaluations')::int, 1
        from jsonb_array_elements(coalesce(v -> 'trend', '[]'::jsonb)) t where t ->> 'qa_score' is not null
    ) x order by mon, pri) y;
  -- ทีม: trend ทีมจาก QAM ก่อน เติมเดือนที่ขาดด้วยค่าเฉลี่ยทีมเดียวกันใน TSM
  select coalesce(jsonb_agg(jsonb_build_object('month', mon, 'qa_score', s) order by mon), '[]'::jsonb) into ttr from (
    select distinct on (mon) mon, s from (
      select t ->> 'month' mon, (t ->> 'qa_score')::numeric s, 0 pri
        from jsonb_array_elements(coalesce(v -> 'team' -> 'trend', '[]'::jsonb)) t where t ->> 'qa_score' is not null
      union all
      select to_char(p.month, 'YYYY-MM'), round(avg((p.staff_view ->> 'qa_score')::numeric), 4), 1
        from public.qam_people p join public.employees e on e.id = p.employee_id
        where e.team = tm and p.month between (m - interval '11 months')::date and m and p.staff_view ->> 'qa_score' is not null group by p.month
    ) x order by mon, pri) y;
  return jsonb_build_object('month', m, 'fetched_at', q.fetched_at, 'settings', st, 'advice', public._setting('qa_advice'),
    'view', v - 'criteria' - 'team' - 'growth' - 'trend' || jsonb_build_object('trend', tr, 'team', jsonb_build_object('trend', ttr)),
    'criteria', crit, 'team_avg', v_team, 'team_score', t_score, 'team_risk', t_risk,
    'criteria_hidden', case when crit is null then coalesce((v ->> 'evaluations')::int, 0) end);
end; $$;

revoke all on function public._qam_fire(bigint), public.qam_pump() from public, anon, authenticated;
grant execute on function public.qam_sync_months(int) to authenticated;

-- เก็บคำตอบทุกนาที (เดิม 5 นาที) ให้คิวเดินเร็ว: 12 เดือนเสร็จในราว 12 นาที
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('tsm-qam-collect', '* * * * *', 'select public.qam_collect()');
  end if;
exception when others then raise notice 'ข้ามการตั้งเวลา: %', sqlerrm;
end $$;

-- ล้างคำขอเก่าที่ค้าง แล้วขอย้อนหลัง 12 เดือนใหม่ทีละเดือน
do $$ begin
  update public.qam_sync_log set status = 'ERROR', error = coalesce(error, 'ยกเลิก: เปลี่ยนเป็นคิว'), finished_at = now() where status = 'PENDING' and requested_at < now() - interval '5 minutes';
  if exists (select 1 from public.qam_config where id = 1 and enabled) then perform public.qam_sync_months(12); end if;
exception when others then raise notice 'ข้ามการดึง QA ย้อนหลัง: %', sqlerrm;
end $$;
