import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({ root: "test/browser-deep", plugins: [react()], build: { outDir: "/tmp/bd", emptyOutDir: true } });
