import { build } from "esbuild";
import path from "path";
await build({
  entryPoints: ["test/e2e.jsx"], bundle: true, platform: "node", format: "esm", outfile: "test/.e2e.mjs",
  jsx: "automatic", external: ["jsdom"], logLevel: "error",
  banner: { js: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);" },
  define: { "process.env.NODE_ENV": '"development"' },
  plugins: [{ name: "mock", setup(b) {
    b.onResolve({ filter: /supabaseClient$/ }, () => ({ path: path.resolve("test/mock-supabase.js") }));
    b.onResolve({ filter: /mock-supabase\.js$/ }, () => ({ path: path.resolve("test/mock-supabase.js") }));
    b.onResolve({ filter: /(^|\/)pdfRender(\.js)?$/ }, () => ({ path: path.resolve("test/mock-pdf.js") }));
  } }],
});
