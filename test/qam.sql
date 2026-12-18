-- ทดสอบการเชื่อม QAM (รันหลัง leads.sql ซึ่งสร้างผู้ใช้ทดสอบไว้) · จำลอง pg_net ด้วย schema net
\set ON_ERROR_STOP 1
create schema if not exists net;
create table if not exists net._http_response (id bigint primary key, status_code int, content text, error_msg text);
create table if not exists net.calls (id bigint generated always as identity primary key, url text, body jsonb, headers jsonb);
create or replace function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds int default 5000) returns bigint language sql as $$
  insert into net.calls (url, body, headers) values (url, body, headers) returning id $$;
grant usage on schema net to authenticated;
create or replace function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claim.sub', u, false) $$;
create or replace function pg_temp.fails(q text, expect text) returns void language plpgsql as $$
begin execute q; raise exception 'FAIL ควรถูกปฏิเสธ: %', q;
exception when others then
  if sqlerrm like 'FAIL%' then raise; end if;
  if sqlerrm not like '%' || expect || '%' then raise exception 'FAIL ข้อความผิด "%" (คาด "%")', sqlerrm, expect; end if;
end; $$;

set role authenticated;
do $$ declare t text; s jsonb; n int;
begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');  -- ซุป
  perform pg_temp.fails($q$select public.qam_connect('https://abc.supabase.co', 'anon', 'qam_x')$q$, 'เฉพาะผู้ดูแลระบบ');
  perform pg_temp.fails($q$select public.qam_sync_now()$q$, 'ยังไม่ได้เชื่อมกับ QAM');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');  -- ผู้ดูแล
  perform pg_temp.fails($q$select public.qam_connect('http://evil.example.com', 'anon', 'qam_x')$q$, 'ลิงก์ QAM ไม่ถูกต้อง');
  perform pg_temp.fails($q$select public.qam_connect('https://abc.supabase.co', '', 'qam_x')$q$, 'ไม่ครบ');
  t := public.qam_connect('https://abcqam.supabase.co/', 'anon-public', 'qam_secret_123');
  if t not like 'เชื่อมแล้ว%' then raise exception 'FAIL connect %', t; end if;
  s := public.qam_status();
  if not (s ->> 'connected')::boolean or s ->> 'host' <> 'abcqam' or s::text like '%qam_secret%' or s::text like '%anon-public%' then raise exception 'FAIL status %', s; end if;
  perform pg_temp.fails($q$select * from public.qam_config$q$, 'permission denied');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');  -- ซุป (manageSales) กดดึงได้
  n := public.qam_sync_now();
  if n not in (1, 2) then raise exception 'FAIL sync %', n; end if;
  raise notice 'OK QAM connect: admin only, URL checked, key never returned, sync request sent';
end $$;
reset role;
do $$ declare c record;
begin
  select * into c from net.calls order by id limit 1;
  if c.url <> 'https://abcqam.supabase.co/rest/v1/rpc/qa_api_department' or c.headers ->> 'x-api-key' <> 'qam_secret_123' or c.headers ->> 'apikey' <> 'anon-public' then raise exception 'FAIL request %', row_to_json(c); end if;
  insert into net._http_response values (c.id, 200, jsonb_build_object('month', to_char(now(), 'YYYY-MM'),
    'people', jsonb_build_array(
      jsonb_build_object('emp_code', 'ctls_0002', 'department', 'TELE', 'staff_view', jsonb_build_object('qa_score', 0.91, 'evaluations', 6, 'quality', 'GOOD'), 'supervisor_view', jsonb_build_object('risk_score', 3)),
      jsonb_build_object('emp_code', 'SCM_0001', 'department', 'SALECHAT', 'staff_view', '{"qa_score":0.8}'::jsonb, 'supervisor_view', '{}'::jsonb)),
    'overview', jsonb_build_object('TELE', jsonb_build_object('avg', 0.88)))::text, null);
  -- คำขอที่ 2 (ถ้ามี, ช่วง 3 วันแรกของเดือน): QAM ตอบผิดพลาด
  insert into net._http_response select id, 401, '{"message":"invalid api key"}', null from net.calls where id > c.id;
end $$;
set role authenticated;
do $$ declare n int; j jsonb;
begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000005');  -- ผู้บริหาร: เก็บคำตอบและดูได้
  n := public.qam_collect();
  if (select count(*) from public.qam_people) <> 1 or (select emp_code from public.qam_people) <> 'CTLS_0002' then raise exception 'FAIL people (only TSM employees kept)'; end if;
  if (select (data ->> 'avg')::numeric from public.qam_overview where department = 'TELE') <> 0.88 then raise exception 'FAIL overview'; end if;
  if (select status from public.qam_sync_log order by id limit 1) <> 'DONE' then raise exception 'FAIL log done'; end if;
  if exists (select 1 from public.qam_sync_log where status = 'ERROR' and http_status <> 401) then raise exception 'FAIL error log'; end if;
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');  -- ดา
  j := public.my_qa();
  if (j -> 'staff_view' ->> 'qa_score')::numeric <> 0.91 or j ? 'supervisor_view' then raise exception 'FAIL my_qa %', j; end if;
  if (select count(*) from public.qam_people) <> 0 then raise exception 'FAIL staff reads all QA'; end if;
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000004');  -- แอน: ยังไม่มีผล
  if public.my_qa() is not null then raise exception 'FAIL my_qa other'; end if;
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  perform public.qam_disconnect();
  if (public.qam_status() ->> 'connected')::boolean then raise exception 'FAIL disconnect'; end if;
  raise notice 'OK QAM collect: only TSM employees kept, overview, errors logged, staff sees own staff_view only, disconnect';
end $$;

-- คิว: ส่งทีละเดือน · 5xx ลองใหม่ไม่เกิน 3 ครั้ง · แนวโน้มรวมเดือนที่เก็บไว้
reset role;
delete from public.qam_sync_log;
set role authenticated;
do $$ declare c0 bigint; c bigint; i int;
begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  perform public.qam_connect('https://abcqam.supabase.co/', 'anon-public', 'qam_secret_123');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
  if public.qam_sync_months(3) <> 3 then raise exception 'FAIL months'; end if;
  perform public.qam_sync_months(3);  -- กดซ้ำไม่เพิ่มคิว
  if (select count(*) from public.qam_sync_log) <> 3 then raise exception 'FAIL dedupe %', (select count(*) from public.qam_sync_log); end if;
  if (select count(*) from public.qam_sync_log where status = 'PENDING') <> 1 then raise exception 'FAIL one in flight'; end if;
  perform pg_temp.fails($q$select public.qam_pump()$q$, 'permission denied');
  raise notice 'OK QAM queue: one month at a time, no duplicates';
end $$;
reset role;
do $$ declare l record; k int := 0;
begin
  -- เดือนแรก: QAM timeout 3 ครั้ง → ERROR แล้วไปเดือนต่อไป · เดือนอื่นตอบสำเร็จ
  loop
    select * into l from public.qam_sync_log where status = 'PENDING' order by id limit 1;
    exit when l is null; k := k + 1; if k > 10 then raise exception 'FAIL loop'; end if;
    if l.month = date_trunc('month', (now() at time zone 'Asia/Bangkok')::date)::date then
      insert into net._http_response values (l.request_id, 500, '{"code":"57014","message":"canceling statement due to statement timeout"}', null);
    else
      insert into net._http_response values (l.request_id, 200, jsonb_build_object('month', to_char(l.month, 'YYYY-MM'), 'people', jsonb_build_array(
        jsonb_build_object('emp_code', 'CTLS_0002', 'department', 'TELE', 'staff_view', jsonb_build_object('qa_score', 0.7 + extract(month from l.month) / 100.0, 'evaluations', 4))))::text, null);
    end if;
    perform public.qam_collect();
  end loop;
  if (select tries from public.qam_sync_log where month = date_trunc('month', (now() at time zone 'Asia/Bangkok')::date)::date) <> 3
     or (select status from public.qam_sync_log where month = date_trunc('month', (now() at time zone 'Asia/Bangkok')::date)::date) <> 'ERROR' then raise exception 'FAIL retry cap'; end if;
  if (select count(*) from public.qam_sync_log where status = 'DONE') <> 2 then raise exception 'FAIL others done'; end if;
  raise notice 'OK QAM retry: 3 tries then next month';
end $$;
set role authenticated;
do $$ declare j jsonb;
begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');  -- ดา (CTLS_0002)
  j := public.my_qa_detail((date_trunc('month', (now() at time zone 'Asia/Bangkok')::date) - interval '1 month')::date);
  if jsonb_array_length(j -> 'view' -> 'trend') < 2 then raise exception 'FAIL trend from stored months %', j -> 'view' -> 'trend'; end if;
  raise notice 'OK QA trend built from stored months';
end $$;
reset role;
