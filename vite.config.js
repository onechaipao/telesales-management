import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  base: "./",   // relative paths: works on GitHub Pages (/repo-name/), subfolders and any static host
  build: {
    outDir: "dist",
  },
});
