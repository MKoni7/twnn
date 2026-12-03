// Turns the output of hero-stage.py (the folder given) into what the site serves from public/hero: the stills
// (stage-<theme>.webp, full and phone size), the baked textures (bake-*.webp) and the set model (set.glb).
// Usage: node scripts/blender/hero-stage-webp.mjs <render dir>
import { copyFile, readdir } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const dir = process.argv[2];
if (!dir) throw new Error("Pass the folder holding stage-light.png and stage-dark.png");
const out = path.join(import.meta.dirname, "..", "..", "public", "hero");
const FLOOR = 16; // the shadow catchers leave a faint tint over the whole wall: alpha up to this is cleared
const EDGE = 0.07; // and the shadows fade out over this share of each edge, so the box never shows

/** Clears the faint wall tint and fades the edges of the render's alpha. */
async function clean(file) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const ramp = (t) => Math.min(1, Math.max(0, t / EDGE));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4 + 3;
      const a = data[i];
      if (a === 255) continue;
      const fade = Math.min(ramp(x / w), ramp(1 - x / w), ramp(y / h), ramp(1 - y / h));
      data[i] = Math.round(Math.max(0, (a - FLOOR) / (255 - FLOOR)) * 255 * fade);
    }
  }
  return sharp(data, { raw: { width: w, height: h, channels: 4 } });
}

for (const theme of ["light", "dark"]) {
  const src = await (await clean(path.join(dir, `stage-${theme}.png`))).png().toBuffer();
  for (const [suffix, width] of [["", 1500], ["-sm", 800]]) {
    const file = path.join(out, `stage-${theme}${suffix}.webp`);
    const info = await sharp(src).resize(width).webp({ quality: 82, alphaQuality: 90, effort: 6 }).toFile(file);
    console.log(path.relative(process.cwd(), file), info.width, "x", info.height, Math.round(info.size / 1024), "KB");
  }
}

/**
 * Shadow planes: clears the faint tint the whole plane gets (the set blocks a little sky light everywhere) and fades
 * the sides more on the floor, whose front corners come close to the canvas edges in perspective.
 */
async function cleanShadow(file, sideFade) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4 + 3;
      const u = x / (w - 1);
      const side = Math.min(1, Math.min(u, 1 - u) / sideFade);
      data[i] = Math.round(Math.max(0, (data[i] - FLOOR) / (255 - FLOOR)) * 255 * side * side * (3 - 2 * side));
    }
  }
  return sharp(data, { raw: { width: w, height: h, channels: 4 } });
}

for (const name of (await readdir(dir)).filter((f) => f.startsWith("bake-") && f.endsWith(".png"))) {
  const file = path.join(out, name.replace(/\.png$/, ".webp"));
  const src = name.includes("_shadow") ? await cleanShadow(path.join(dir, name), name.includes("floor") ? 0.3 : 0.12) : sharp(path.join(dir, name));
  const info = await src.webp({ quality: 86, alphaQuality: 92, effort: 6 }).toFile(file);
  console.log(path.relative(process.cwd(), file), info.width, "x", info.height, Math.round(info.size / 1024), "KB");
}
await copyFile(path.join(dir, "set.glb"), path.join(out, "set.glb"));
console.log("public/hero/set.glb");
