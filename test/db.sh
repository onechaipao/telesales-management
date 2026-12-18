#!/usr/bin/env bash
# ทดสอบฐานข้อมูล: ติดตั้ง schema ใหม่ทั้งหมด + ทดสอบ migration บนฐานที่มีข้อมูลแบบระบบจริง
# ใช้ตัวแปร PSQL ได้ (ค่าเริ่มต้น: psql ของ postgres ในเครื่อง)
set -euo pipefail
cd "$(dirname "$0")"
PSQL=${PSQL:-"sudo -u postgres env PGTZ=Asia/Bangkok psql"}  # วันที่ในเทสต์ = วันที่ไทย เหมือนระบบจริง
P="$PSQL -q -v ON_ERROR_STOP=1"
$P -c "drop database if exists tsm_test" -c "create database tsm_test" >/dev/null 2>&1
DB="$P -d tsm_test"
$DB -f auth_stub.sql >/dev/null 2>&1
# ฐานที่ติดตั้งจากเวอร์ชันก่อน migration (ตัดส่วน migrations ท้ายไฟล์ออก) แล้วค่อยรัน migration
sed '/^-- ===== migrations/,$d' ../supabase/schema.sql > /tmp/schema_base.sql
$DB -f /tmp/schema_base.sql >/dev/null 2>&1
out=$($DB -f tsm_core.sql 2>&1) || { echo "$out" | grep -E "FAIL|ERROR"; exit 1; }
echo "$out" | grep -E "OK"
# ติดตั้งใหม่ทั้งไฟล์ (รวม migration) ต้องผ่าน และรันซ้ำได้
$P -c "drop database tsm_test" -c "create database tsm_test" >/dev/null 2>&1
$DB -f auth_stub.sql >/dev/null 2>&1
$DB -f ../supabase/schema.sql >/dev/null 2>&1 && $DB -f ../supabase/schema.sql >/dev/null 2>&1 && echo "OK fresh install + rerun"
out=$($DB -f leads.sql 2>&1) || { echo "$out" | grep -E "FAIL|ERROR"; exit 1; }
echo "$out" | grep -E "OK"
out=$($DB -f qam.sql 2>&1) || { echo "$out" | grep -E "FAIL|ERROR"; exit 1; }
echo "$out" | grep -E "OK"
out=$($DB -f staff_accounts.sql 2>&1) || { echo "$out" | grep -E "FAIL|ERROR"; exit 1; }
echo "$out" | grep -E "OK|skip"
out=$($DB -f view_as.sql 2>&1) || { echo "$out" | grep -E "FAIL|ERROR"; exit 1; }
echo "$out" | grep -E "OK"
out=$($DB -f game.sql 2>&1) || { echo "$out" | grep -E "FAIL|ERROR"; exit 1; }
echo "$out" | grep -E "OK"
out=$($DB -f missions.sql 2>&1) || { echo "$out" | grep -E "FAIL|ERROR"; exit 1; }
echo "$out" | grep -E "OK"
out=$($DB -f roster_swap.sql 2>&1) || { echo "$out" | grep -E "FAIL|ERROR"; exit 1; }
echo "$out" | grep -E "OK"
out=$($DB -f stock.sql 2>&1) || { echo "$out" | grep -E "FAIL|ERROR"; exit 1; }
echo "$out" | grep -E "OK"
out=$($DB -f sales.sql 2>&1) || { echo "$out" | grep -E "FAIL|ERROR"; exit 1; }
echo "$out" | grep -E "OK"
out=$($DB -f arena.sql 2>&1) || { echo "$out" | grep -E "FAIL|ERROR"; exit 1; }
out2=$($DB -f arena_nowin.sql 2>&1) || { echo "$out2" | grep -E "FAIL|ERROR"; exit 1; }; echo "$out2" | grep -E "OK"
out3=$($DB -f today_leads.sql 2>&1) || { echo "$out3" | grep -E "FAIL|ERROR"; exit 1; }; echo "$out3" | grep -E "OK"
out4=$($DB -f targets_wd.sql 2>&1) || { echo "$out4" | grep -E "FAIL|ERROR"; exit 1; }; echo "$out4" | grep -E "OK"
echo "$out" | grep -E "OK"
out=$($DB -f promo.sql 2>&1) || { echo "$out" | grep -E "FAIL|ERROR"; exit 1; }
echo "$out" | grep -E "OK"
out=$($DB -f duel.sql 2>&1) || { echo "$out" | grep -E "FAIL|ERROR"; exit 1; }
echo "$out" | grep -E "OK"
out=$($DB -f leadprod.sql 2>&1) || { echo "$out" | grep -E "FAIL|ERROR"; exit 1; }
echo "$out" | grep -E "OK"
out=$($DB -f salesan.sql 2>&1) || { echo "$out" | grep -E "FAIL|ERROR"; exit 1; }
echo "$out" | grep -E "OK"
out=$($DB -f retdaily.sql 2>&1) || { echo "$out" | grep -E "FAIL|ERROR"; exit 1; }
echo "$out" | grep -E "OK"
out=$($DB -f retexp.sql 2>&1) || { echo "$out" | grep -E "FAIL|ERROR"; exit 1; }
echo "$out" | grep -E "OK"
out=$($DB -f retall.sql 2>&1) || { echo "$out" | grep -E "FAIL|ERROR"; exit 1; }
echo "$out" | grep -E "OK"
out=$($DB -f orders.sql 2>&1) || { echo "$out" | grep -E "FAIL|ERROR"; exit 1; }
echo "$out" | grep -E "OK"
out=$($DB -f homewow.sql 2>&1) || { echo "$out" | grep -E "FAIL|ERROR"; exit 1; }
echo "$out" | grep -E "OK"
out=$($DB -f tickets.sql 2>&1) || { echo "$out" | grep -E "FAIL|ERROR"; exit 1; }
echo "$out" | grep -E "OK"
