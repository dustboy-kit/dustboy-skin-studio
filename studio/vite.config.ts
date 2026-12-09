import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { execSync } from "node:child_process";
import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import type { Plugin } from "vite";

// Dev server only: the Studio reads ../designs, ../dist (engine.skin.wasm), ../skins and ../wakewords at
// the site root (as on Pages). Without this the dev server answers those with index.html, and the Gallery
// says "Unexpected token '<'" (Nat, 2026-12-08).
function skinFolders(): Plugin {
  const up = resolve(__dirname, "..");
  const types: Record<string, string> = { ".json": "application/json", ".wasm": "application/wasm", ".png": "image/png", ".ttf": "font/ttf", ".bin": "application/octet-stream" };
  return {
    name: "skin-folders",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = decodeURIComponent((req.url || "").split("?")[0]);
        const m = /^\/(designs|dist|skins|wakewords)\/(.+)$/.exec(path);
        if (!m || m[2].includes("..")) return next();
        const f = join(up, m[1], m[2]);
        if (!existsSync(f) || !statSync(f).isFile()) { res.statusCode = 404; res.end("not found"); return; }
        res.setHeader("Content-Type", types[extname(f)] || "application/octet-stream");
        res.setHeader("Cache-Control", "no-store");
        createReadStream(f).pipe(res);
      });
    },
  };
}

// The build's CalVer (the fleet's /calver scheme): v{yy}.{m}.{d} in Asia/Bangkok, the build minute as HMM
// (H*100+M), and the commit. Shown in the footer (src/Version.tsx).
function version() {
  const now = new Date();
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", year: "2-digit", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23" })
    .formatToParts(now).map((x) => [x.type, x.value]));
  let sha = "";
  try { sha = execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { /* not a checkout */ }
  return { calver: `v${p.year}.${Number(p.month)}.${Number(p.day)}`, hmm: String(Number(p.hour) * 100 + Number(p.minute)), sha, iso: now.toISOString() };
}

// The Studio fetches the engine and starter designs from the skin folder (../dist, ../designs).
export default defineConfig({
  plugins: [react(), tailwindcss(), skinFolders()],
  server: { fs: { allow: [".."] } },
  base: "./",
  define: { __STUDIO_VERSION__: JSON.stringify(version()) },
});
