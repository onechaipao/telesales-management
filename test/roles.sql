\set ON_ERROR_STOP 1
set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false) \g /dev/null
-- admin invites a second supervisor
insert into public.user_invites (email, display_name, role) values ('sup2@x.com', 'ซุปคนที่ 2', 'SUP');
reset role;
-- the new person signs up (Supabase inserts into auth.users)
insert into auth.users (id, email) values ('33333333-3333-3333-3333-333333333333', 'Sup2@x.com');
-- someone signs up without an invite
insert into auth.users (id, email) values ('44444444-4444-4444-4444-444444444444', 'random@x.com');
select email, display_name, role, active, permissions->>'manageRoster' roster from public.profiles order by created_at;
select count(*) invites_left from public.user_invites;
-- supervisor 2 can edit roster, cannot manage users
set role authenticated;
select set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', false) \g /dev/null
insert into public.shift_types (code, name) values ('X1', 'test') ;
delete from public.shift_types where code = 'X1';
do $$ begin
  begin perform public.admin_set_user('33333333-3333-3333-3333-333333333333', 'ADMIN', true); raise exception 'FAIL';
  exception when raise_exception then if sqlerrm = 'FAIL' then raise; end if; raise notice 'OK sup cannot promote self: %', sqlerrm; end;
  begin insert into public.roles (code, name) values ('HACK', 'x'); raise exception 'FAIL';
  exception when insufficient_privilege then raise notice 'OK sup cannot create roles'; end;
end $$;
-- the uninvited user is inactive -> sees nothing
select set_config('request.jwt.claim.sub', '44444444-4444-4444-4444-444444444444', false) \g /dev/null
select count(*) pending_user_sees_employees from public.employees;
-- admin: new custom role, change role permissions, approve the pending user
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false) \g /dev/null
insert into public.roles (code, name, permissions) values ('TL', 'หัวหน้าทีม', '{"manageRoster": true, "managePages": true}');
select public.admin_set_user('44444444-4444-4444-4444-444444444444', 'TL', true, 'หัวหน้าทีม A');
update public.roles set permissions = permissions || '{"manageSales": true}' where code = 'TL';
select email, display_name, role, active, permissions from public.profiles where email = 'random@x.com';
do $$ begin
  begin update public.roles set permissions = permissions || '{"manageUsers": false}' where code = 'ADMIN'; raise exception 'FAIL';
  exception when raise_exception then if sqlerrm = 'FAIL' then raise; end if; raise notice 'OK cannot strip the last admin role: %', sqlerrm; end;
  begin perform public.admin_set_user('11111111-1111-1111-1111-111111111111', 'MGR', true); raise exception 'FAIL';
  exception when raise_exception then if sqlerrm = 'FAIL' then raise; end if; raise notice 'OK cannot demote the last admin: %', sqlerrm; end;
  begin delete from public.roles where code = 'TL'; raise exception 'FAIL';
  exception when foreign_key_violation then raise notice 'OK role in use cannot be deleted'; end;
end $$;
-- rename a role code: users follow
update public.roles set code = 'LEAD' where code = 'TL';
select role from public.profiles where email = 'random@x.com';
