-- สิทธิ์ดูกราฟสถิติวันหยุด / การลา ในหน้าตารางวันหยุด (ตั้งค่าได้ในบทบาท: ผู้ดูแลระบบ > บทบาทและสิทธิ์)
-- ค่าเริ่มต้น: ทุกบทบาทฝั่งหัวหน้าเห็น (ปิดรายบทบาทได้ภายหลัง) · รันซ้ำได้ ไม่ทับค่าที่ตั้งไว้แล้ว
update public.roles set permissions = permissions || '{"viewRosterStats": true}'::jsonb
  where code <> 'STAFF' and not permissions ? 'viewRosterStats';
