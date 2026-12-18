\set ON_ERROR_STOP 1
create or replace function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claim.sub', u, false) $$;
create or replace function pg_temp.fails(q text, expect text) returns void language plpgsql as $$
begin execute q; raise exception 'FAIL ควรถูกปฏิเสธ: %', q;
exception when others then if sqlerrm like 'FAIL%' then raise; end if;
  if sqlerrm not like '%' || expect || '%' then raise exception 'FAIL ข้อความผิด "%" (คาด "%")', sqlerrm, expect; end if; end; $$;
select set_config('request.headers', '{}', false);
-- ทีม A 1 คน (แอนย้ายไปทีม A เพื่อทดสอบข้ามทีม) ผลงานสัปดาห์ก่อน
update public.employees set team = 'A' where id = 'e0000000-0000-0000-0000-000000000004';
set role authenticated;
do $$ declare j jsonb; did uuid; c int; begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000003');   -- ดา ทีม C
  j := public.arena_today(); if jsonb_typeof(j) <> 'array' then raise exception 'FAIL today'; end if;
  if exists (select 1 from jsonb_array_elements(j) x where x ? 'amt') then raise exception 'FAIL baht leaked'; end if;
  j := public.arena_league('week'); if j -> 'teams' is null then raise exception 'FAIL league'; end if;
  select count(distinct team) into c from public.arena_board('month') b; if c < 2 then raise exception 'FAIL board cross team %', c; end if;
  perform count(*) from public.arena_feed();
  perform public.kudos_send('e0000000-0000-0000-0000-000000000004', 'สู้ๆ ข้ามทีม');
  perform pg_temp.fails($q$select public.duel_create('{"b_emp":"e0000000-0000-0000-0000-000000000004","metric":"sales"}')$q$, 'ใช้ท้าดวลไม่ได้');
  did := public.duel_create('{"b_emp":"e0000000-0000-0000-0000-000000000004","metric":"orders"}');
  perform pg_temp.fails($q$select public.duel_create('{"kind":"team","a_team":"A","b_team":"C","metric":"orders"}')$q$, 'เฉพาะผู้ดูแลและหัวหน้า');
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000004');   -- แอน รับคำท้า
  perform public.duel_respond(did, true);
  j := public.arena_duels(); if (select x ->> 'status' from jsonb_array_elements(j) x where (x ->> 'id')::uuid = did) <> 'active' then raise exception 'FAIL duel active %', j; end if;
  perform set_config('t.duel', did::text, false);
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  perform public.duel_create('{"kind":"team","a_team":"A","b_team":"C","metric":"orders"}');
  perform public.mission_create(jsonb_build_object('title', 'ทั้งบริษัท 50 ออเดอร์', 'metric', 'orders', 'target', 50, 'mode', 'team_sum', 'team', '*', 'd_from', current_date, 'd_to', current_date));
end $$;
reset role;
update public.duels set d_from = current_date - 5, d_to = current_date - 1 where id = current_setting('t.duel')::uuid;
set role authenticated;
do $$ declare c int; w text; begin
  perform pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  perform public.game_nightly();
  select winner into w from jsonb_to_recordset(public.arena_duels()) as x(id uuid, winner text) where id = current_setting('t.duel')::uuid;
  if w is null then raise exception 'FAIL duel not settled'; end if;
  select count(*) into c from jsonb_array_elements(public.mission_list('active')) x where x ->> 'team' = '*' and jsonb_array_length(x -> 'members') >= 2;
  if c <> 1 then raise exception 'FAIL company mission %', c; end if;
  raise notice 'OK arena: cross-team board/feed/kudos, no baht, duel create/accept/settle (winner %), team duel by sup only, company mission', w;
end $$;
reset role;
