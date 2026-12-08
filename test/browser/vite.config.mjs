import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({ root: "test/browser", plugins: [react()], build: { outDir: "/tmp/bh", emptyOutDir: true } });
