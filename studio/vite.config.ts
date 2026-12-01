import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { execSync } from "node:child_process";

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
  plugins: [react(), tailwindcss()],
  server: { fs: { allow: [".."] } },
  base: "./",
  define: { __STUDIO_VERSION__: JSON.stringify(version()) },
});
