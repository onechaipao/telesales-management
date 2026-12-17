// ตั้งค่าที่เก็บใน app_settings ผ่าน game_get_setting / game_set_setting (กติกาเลเวล, คุณภาพการขาย, แชท)
import { useState, useEffect } from "react";
import { errText } from "./helpers";

export function useSetting(supabase, key) {
  const [v, setV] = useState(null);
  useEffect(() => { supabase.rpc("game_get_setting", { p_key: key }).then(({ data }) => setV(data || {})); }, [key]);
  return [v, setV];
}
export async function saveSetting(supabase, key, value, flash, fail) {
  const { error } = await supabase.rpc("game_set_setting", { p_key: key, p_value: value });
  if (error) fail("บันทึกไม่สำเร็จ: " + errText(error)); else flash("บันทึกแล้ว");
}
export const num = (x) => (x === "" || x == null ? 0 : Number(x));
