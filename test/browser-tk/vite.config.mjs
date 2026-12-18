import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({ root: "test/browser-tk", plugins: [react()], build: { outDir: "/tmp/btk", emptyOutDir: true } });
