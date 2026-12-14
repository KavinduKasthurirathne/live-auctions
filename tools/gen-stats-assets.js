#!/usr/bin/env node
/* ============================================================
   Regenerate stats/js/media-manifest.js from the image files in
   stats/assets/{tournaments,teams,players}/.

   Run this after adding or renaming an image for the Stats & Records
   section:
       node tools/gen-stats-assets.js

   Why: like the rest of the site, the stats section is static (no
   server, no build step), so it can't list a folder at runtime - the
   file list has to be committed as data.

   How names match: each file is keyed by its slugified basename, the
   same slugify() the stats engine uses for names. So
   "HC Fatal 4 2026.webp", "hc-fatal-4-2026.webp" and
   "HC_FATAL_4_2026.png" all match the tournament whose slug is
   "hc-fatal-4-2026" (the admin console shows each tournament's slug).

   Player photos and team logos normally come from the main site's
   manifest (js/asset-manifest.js -> assets-web/*.webp), so those two
   folders are only for stats-only images or overrides. Files here
   are served as they are: keep them small (WebP, about 600px).
   ============================================================ */
const fs = require("fs");
const path = require("path");
const { slugify } = require("../stats/js/engine.js");

const ROOT = path.resolve(__dirname, "..");
const BASE = path.join(ROOT, "stats", "assets");
const OUT = path.join(ROOT, "stats", "js", "media-manifest.js");
const KINDS = ["tournaments", "teams", "players"];
const IMG = /\.(webp|png|jpe?g|gif|avif|svg)$/i;
// When one name has two files, the lighter format wins.
const RANK = { ".webp": 0, ".avif": 1, ".svg": 2, ".png": 3, ".jpg": 4, ".jpeg": 5, ".gif": 6 };
const BIG = 400 * 1024;

const warnings = [];
const media = {};
KINDS.forEach(kind => {
  media[kind] = {};
  const dir = path.join(BASE, kind);
  if (!fs.existsSync(dir)) return;
  fs.readdirSync(dir).filter(f => IMG.test(f)).sort((a, b) => a.localeCompare(b)).forEach(f => {
    const key = slugify(f.replace(/\.[^.]+$/, ""));
    if (!key) return;
    const ext = path.extname(f).toLowerCase();
    const prev = media[kind][key];
    if (prev) {
      warnings.push(`${kind}: "${f}" and "${path.basename(prev)}" are the same name - using the ${RANK[ext] < RANK[path.extname(prev).toLowerCase()] ? "first" : "second"} listed`);
      if (RANK[path.extname(prev).toLowerCase()] <= RANK[ext]) return;
    }
    const size = fs.statSync(path.join(dir, f)).size;
    if (size > BIG) warnings.push(`${kind}: "${f}" is ${(size / 1024 / 1024).toFixed(1)} MB - shrink it (WebP, ~600px) so pages load fast`);
    media[kind][key] = `stats/assets/${kind}/${f}`;
  });
});

const json = JSON.stringify({ generatedAt: new Date().toISOString().slice(0, 10), ...media }, null, 2).replace(/\n/g, "\n  ");
fs.writeFileSync(OUT, `/* ============================================================
   GENERATED FILE - do not edit by hand.
   Run \`node tools/gen-stats-assets.js\` after adding or renaming an
   image in stats/assets/. Keys are slugified names; consumed by
   stats/js/store.js (merged over the main site's js/asset-manifest.js).
   ============================================================ */
window.STATS_MEDIA = ${json};
`, "utf8");

console.log("wrote stats/js/media-manifest.js");
KINDS.forEach(k => console.log(`  ${k.padEnd(12)} ${Object.keys(media[k]).length}`));
if (warnings.length) { console.log("\nwarnings:"); warnings.forEach(w => console.log("  - " + w)); }
