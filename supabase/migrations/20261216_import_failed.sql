-- TSM: รอบนำเข้าที่ค้าง/ล้มเหลว ไม่ลบทิ้ง (เก็บประวัติทั้งหมด) แต่ติดสถานะ 'failed' และล้างแถวพักที่ไม่ใช้แล้ว
-- รอบที่ค้าง 'loading' เกิน 30 นาที = ไม่เคยยืนยัน จึงไม่ได้เปลี่ยนข้อมูลใน tls_daily
alter table public.import_batches drop constraint if exists import_batches_status_check;
alter table public.import_batches add constraint import_batches_status_check check (status in ('loading', 'done', 'rolled_back', 'failed'));

create or replace function public.runrat_mark_failed(p_batch uuid default null, p_note text default null)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.has_perm('manageSales') then raise exception 'ไม่มีสิทธิ์นำเข้าข้อมูล'; end if;
  with b as (
    update public.import_batches
       set status = 'failed', stats = coalesce(stats, '{}'::jsonb) || jsonb_build_object('note', coalesce(p_note, 'ค้างไม่เสร็จ ไม่มีการเปลี่ยนข้อมูล'))
     where kind = 'runrat' and status = 'loading'
       and (id = p_batch or (p_batch is null and created_at < now() - interval '30 minutes'))
    returning id)
  select count(*) into n from b;
  delete from public.tls_staging s using public.import_batches b where s.batch_id = b.id and b.status = 'failed';
  return n;
end $$;
revoke all on function public.runrat_mark_failed(uuid, text) from public;
grant execute on function public.runrat_mark_failed(uuid, text) to authenticated;

insert into public.app_settings (key, value) values ('schema_version', '13'::jsonb)
on conflict (key) do update set value = excluded.value;
notify pgrst, 'reload schema';
