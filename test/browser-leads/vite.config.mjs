import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({ root: "test/browser-leads", plugins: [react()], build: { outDir: "/tmp/bl", emptyOutDir: true } });
