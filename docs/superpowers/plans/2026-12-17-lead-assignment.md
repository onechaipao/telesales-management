# ระบบแบ่งลีด Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** นำเข้า แบ่ง ติดตาม และบันทึกผลลีด JST ใน TSM แทนไฟล์ Sup Assign
**Architecture:** Postgres (Supabase) เก็บ leads + lead_rounds + lead_events (append-only) + ทะเบียนคอลัมน์ lead_fields ที่มีสิทธิ์ต่อบทบาท; การเขียนทั้งหมดผ่าน RPC security definer; หน้าบ้าน React แยก logic บริสุทธิ์ไว้ใน src/lib (ทดสอบด้วย node)
**Tech Stack:** React/Vite, Supabase (Postgres, RLS), xlsx, node test (.test.mjs), psql test (test/db.sh)
**Spec:** docs/superpowers/specs/2026-12-17-lead-assignment-design.md

## Global Constraints
- ห้าม service_role key ในโค้ดหน้าบ้าน · ทุกการเขียนผ่าน RPC ที่ตรวจ `lead_field_access`
- ไม่ลบประวัติ: `lead_events` revoke update/delete
- เลขออเดอร์: ตัด `.0` ท้าย, trim, เก็บเป็น text
- schema_version 15 · migration `supabase/migrations/20261218_leads.sql` และต่อท้าย schema.sql
- ทุกเฟส: bump version, test ผ่าน, commit + push main, zip พร้อม config.js จริง

## Review Focus
1. ไฟล์มีหัวคอลัมน์เป็นตัวเลข (K="0") → จับคู่จากค่าวันที่ (เฟส 2 test)
2. พนักงานเรียก RPC แก้คอลัมน์ที่ "ดูอย่างเดียว"/"ซ่อน" ตรงๆ → ต้องถูกปฏิเสธ (เฟส 1 test)
3. นำเข้าไฟล์เดิมซ้ำ → ไม่สร้างลีด/รอบซ้ำ ข้อมูลพนักงานไม่ถูกทับ (เฟส 2 test)
4. แบ่งเมื่อทุกคนชนเพดาน → แจ้งเหลือ N ลีด ไม่วนไม่สิ้นสุด (เฟส 3 test)
5. ผู้ดูแลตั้งตัวเองเป็น "ซ่อน" หรือคอลัมน์คำนวณเป็น "แก้ได้" → ฐานข้อมูลปฏิเสธ (เฟส 1 test)

---

### Task 1 (เฟส 1): ตาราง สิทธิ์ และ RPC พื้นฐาน
**Files:** Create `supabase/migrations/20261218_leads.sql`, `test/leads.sql` · Modify `supabase/schema.sql`, `test/db.sh`
**Produces:**
- tables `lead_fields(key pk, label, kind, scope 'lead'|'round', core, calc, perms jsonb, aliases text[], sort_order, archived_at)`, `lead_field_options(field_key, label, color, synonyms text[], flags jsonb, sort_order, archived_at)`, `lead_batches`, `leads(order_no unique, data jsonb, raw jsonb, order_date)`, `lead_rounds(lead_id, round_no, team, employee_id, status pool|waiting|assigned|closed, available_from, data jsonb)`, `lead_events`, `lead_cooldowns(from_team, to_team, outcome, days)`, `allocation_runs`, `lead_import_templates`
- `lead_audience() → text` (รหัสบทบาท หรือ `team:<ทีม>` ของพนักงาน)
- `lead_field_access(p_key text) → text` ('hide'|'view'|'edit')
- `lead_update_round(p_round uuid, p_values jsonb) → jsonb` (แก้เฉพาะคีย์ที่ edit · พนักงานแก้ได้เฉพาะรอบของตัวเอง · บันทึก event)
- `lead_set_field(p_field jsonb) → void` (ผู้ดูแลเท่านั้น · บังคับ ADMIN≠hide, calc≠edit, core ห้าม archive)
- `lead_cooldown_days(p_from text, p_to text, p_outcome text) → int|null`
- [x] test: พนักงานทีม C แก้ `last` ได้, แก้ `hist` เมื่อ perms=view → error, แก้รอบของคนอื่น → error, update lead_events → error, lead_set_field ADMIN hide → error, calc edit → error, cooldown fallback ค่ากลาง
- [x] implement → `bash test/db.sh` ผ่าน → commit + push

### Task 2 (เฟส 2): นำเข้าลีด
**Files:** Create `src/lib/leadImport.js`, `test/leadImport.test.mjs`, `src/screens/LeadImport.jsx` · Modify migration (+`lead_import_commit`)
**Produces:** `mapHeaders(headers, sampleRows, fields) → [{col, header, key|null, by:'alias'|'value'|null}]`, `normalizeOrderNo(v) → string`, `classifyRows(rows, mapping, fields) → {rows, unknown:[{key,value,n}], dupInFile}`, RPC `lead_import_preview(p_orders text[], p_team text) → [{order_no, case, round_id, holder}]`, `lead_import_commit(p_batch jsonb, p_rows jsonb, p_actions jsonb) → jsonb`
- [x] test ด้วย assign.xlsx จริง: 735 ลีด, K จับคู่เป็น od จากค่า, "Lead Team A&B ไม่ได้โทร"→"ไม่เคยโทร", นำเข้าซ้ำไม่สร้างใหม่
- [x] commit + push (v1.15.0)

### Task 3 (เฟส 3): แบ่งลีด
**Files:** Create `src/lib/allocate.js`, `test/allocate.test.mjs`, `src/screens/LeadAllocate.jsx` · migration (+`lead_pool_summary`, `lead_allocate_commit`)
**Produces:** `allocate({total, people:[{id, hold, score, cap}], mode, min, max, locks}) → [{id, base, perf, total, why}]` (อัลกอริทึมจากต้นแบบ L1: clamp + เกลี่ยตามน้ำหนัก ≤8 รอบ + ปัดเศษใส่คนมากสุด)
- [x] test: ผลรวม = total ทุกโหมด, ล็อกคงค่า, ทุกคนชนเพดาน → เหลือ > 0
- [x] commit + push (v1.16.0)

### Task 4 (เฟส 4): ลีดของฉัน
**Files:** Create `src/screens/StaffLeads.jsx` · migration (+`my_leads()`, `my_lead_fields()`)
- [x] คอลัมน์ตามสิทธิ์ ซ่อน/ดู/แก้ · ป๊อปอัปบันทึกผล ก่อน/ถัดไป · commit + push (v1.17.0)

### Task 5 (เฟส 5): ตั้งค่า
**Files:** Create `src/screens/LeadFields.jsx`, `src/screens/LeadRules.jsx`
- [x] ผู้ดูแล: คอลัมน์+ตัวเลือก+สิทธิ์ (แปลงข้อความ→รายการ จับคู่ค่าเดิม) · ซุป: วันรอ กติกา · commit + push (v1.18.0)

### Task 6 (เฟส 6): ติดตาม รายการ ส่งออก คืนอัตโนมัติ
- [x] L2, L3, ส่งออก 13 คอลัมน์, pg_cron คืนลีด, ยกเลิกชุดนำเข้า · commit + push (v1.19.0)
