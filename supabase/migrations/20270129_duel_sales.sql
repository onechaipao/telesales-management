-- v1.33.39 เก็บ "ยอดขาย" (บาท) ไว้ในท้าดวล
-- วัดจากลีด (ค่าเริ่มต้น): ยอดรวมรายการขายในลีด (lead_sales.total) + ยอดในข้อมูลลีดที่ขายได้แต่ยังไม่บันทึกรายการ
-- วัดจาก BC: คอลัมน์ยอดขายในยอดนำเข้ารายวัน (tls_daily) รอผล 1-2 วัน
-- ข้อยกเว้นเฉพาะท้าดวล (ผู้ใช้เลือก 19 ธ.ค.): การ์ดดวล / ผลดวล / ความเคลื่อนไหวของดวลแสดงยอดเงินจริงของทั้งสองฝั่ง
--   หน้าอื่น (อันดับ, ศึกทีม, หน้าแรก ฯลฯ) ยังไม่แสดงยอดเงินของคนอื่นเหมือนเดิม
-- เพิ่ม "ยอดขาย" เข้าไปในรายการตัววัดที่บันทึกไว้แล้วครั้งเดียว (ผู้ดูแลเอาออกได้ที่ตั้งค่า Arena) · ค่าเริ่มต้นรวมยอดขายแล้ว
-- ค่าเริ่มต้นของตัววัดดวล (ตั้งค่าเป็นรายการเดียวกับหน้าตั้งค่า Arena)
create or replace function public._game_defaults(p_key text)
returns jsonb language sql immutable as $$
  select case p_key
    when 'game_rules' then '{
      "daily": {"perf_per_pct": 1, "perf_cap": 150, "conv_above_team": 20, "leads_done": 10, "callbacks_done": 10, "streak_days": 5, "streak_bonus": 50},
      "monthly": {"month_target": 500, "qa_excellent": 400, "qa_good": 200, "excellent_case": 50, "improved_topic": 100, "improved_max": 3,
                  "return_min_orders": 30, "return_lt5": 400, "return_lt10": 200, "return_high_pct": 15, "return_high": -100,
                  "sales_low_pct": 60, "sales_low": -100, "qa_low_pct": 60, "qa_low": -100},
      "instant": {"qa_risk": -100, "qa_critical": -300, "callback_late": -10},
      "ranks": [{"name": "Bronze", "levels": 5, "exp": 400}, {"name": "Silver", "levels": 5, "exp": 800}, {"name": "Gold", "levels": 5, "exp": 1200},
                {"name": "Platinum", "levels": 5, "exp": 1600}, {"name": "Diamond", "levels": 5, "exp": 2000}, {"name": "Master", "levels": 5, "exp": 2400},
                {"name": "Grandmaster", "levels": 0, "exp": 2800}],
      "kudos_per_day": 5}'::jsonb
    when 'qa_staff' then '{"show_criteria": true, "mode": "number", "min_cases": 5, "show_team_avg": true, "show_prev": true}'::jsonb
    when 'qa_advice' then '{}'::jsonb
    when 'chat' then '{
      "rooms": {"team": true, "consult": true, "dm": true, "all": true}, "dm_cross": false,
      "admin_read": {"team": false, "consult": false, "dm": false, "all": false},
      "keep_days": {"team": 180, "consult": 365, "dm": 180, "all": 180},
      "report": true, "warn_phone": true, "files": false, "hours": null}'::jsonb
    when 'missions' then public._mission_defaults()
    when 'arena' then '{"enabled": true, "cross_board": true, "cross_feed": true,
      "league": {"enabled": true, "win_points": 3, "second_points": 1, "weekly_bonus_exp": 50},
      "duels": {"enabled": true, "exp": 30, "max_days": 7, "max_open": 3,
                "metrics": ["orders", "sales", "pct_target", "conversion", "answered", "called", "lead_sold", "days_hit"],
                "propose_metrics": ["orders", "sales", "pct_target", "conversion", "answered", "called", "lead_calls", "lead_called", "lead_sold", "lead_close", "promo_orders", "days_hit", "callbacks"]}}'::jsonb
    when 'roster_check' then '{"off_worked": true, "work_absent": true, "leave_worked": true, "leave_diff": true}'::jsonb
    else '{}'::jsonb end
$$;

create or replace function public._duel_metric_ok(p_metric text, p_staff boolean) returns boolean language sql stable security definer set search_path = public as $$
  select p_metric in ('sales', 'orders', 'pct_target', 'conversion', 'answered', 'called', 'talk_hours', 'days_hit', 'callbacks',
                      'lead_called', 'lead_sold', 'lead_close', 'lead_calls', 'promo_orders')
     and coalesce(public._setting('arena') -> 'duels' -> case when p_staff then 'metrics' else 'propose_metrics' end,
                  case when p_staff then '["orders","sales","pct_target","conversion","answered","called","lead_sold","days_hit"]'::jsonb
                       else '["orders","sales","pct_target","conversion","answered","called","lead_calls","lead_called","lead_sold","lead_close","promo_orders","days_hit","callbacks"]'::jsonb end) ? p_metric
$$;
revoke all on function public._duel_metric_ok(text, boolean) from public, anon, authenticated;
notify pgrst, 'reload schema';

do $$ begin
  if not exists (select 1 from public.app_settings where key = 'arena_duel_sales_added') then
    update public.app_settings set value = jsonb_set(value, '{duels,metrics}', (value -> 'duels' -> 'metrics') || '["sales"]'::jsonb)
      where key = 'arena' and jsonb_typeof(value -> 'duels' -> 'metrics') = 'array' and not (value -> 'duels' -> 'metrics') ? 'sales';
    update public.app_settings set value = jsonb_set(value, '{duels,propose_metrics}', (value -> 'duels' -> 'propose_metrics') || '["sales"]'::jsonb)
      where key = 'arena' and jsonb_typeof(value -> 'duels' -> 'propose_metrics') = 'array' and not (value -> 'duels' -> 'propose_metrics') ? 'sales';
    insert into public.app_settings (key, value) values ('arena_duel_sales_added', 'true'::jsonb) on conflict (key) do nothing;
  end if;
end $$;
