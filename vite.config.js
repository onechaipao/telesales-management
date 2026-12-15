import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import pkg from "./package.json" with { type: "json" };

// เลขเวอร์ชันแสดงที่ท้ายเมนู: เวอร์ชันจาก package.json + เวลาที่ build (เวลาไทย) ใช้เช็กว่าเว็บขึ้นรุ่นล่าสุดแล้วหรือยัง
const built = new Date().toLocaleString("th-TH", { timeZone: "Asia/Bangkok", day: "numeric", month: "short", year: "2-digit", hour: "2-digit", minute: "2-digit" });

export default defineConfig({
  plugins: [react()],
  base: "./",   // relative paths: works on GitHub Pages (/repo-name/), subfolders and any static host
  define: { __APP_VERSION__: JSON.stringify(pkg.version), __APP_BUILT__: JSON.stringify(built) },
  build: {
    outDir: "dist",
  },
});
