#!/usr/bin/env node
// WCAG 2.1 (AA) для канона: пары «цвет — фон» из designer-1 §Токены.
// Без зависимостей: light читается из .g-root_theme_light, dark — из
// .g-root_theme_dark в frontend/src/shared/ui/tokens/tokens.css.
// [имя пары, цвет переднего плана, фон, минимум]
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS = resolve(root, "frontend/src/shared/ui/tokens/tokens.css");
const LIGHT_PAIRS = [
  ["ink/paper", "ink", "paper", 4.5],
  ["ink-2/paper", "ink-2", "paper", 4.5],
  ["on-brand/brand", "on-brand", "brand", 4.5],
  ["line-strong/surface", "line-strong", "surface", 3.0],
  ["danger/surface", "danger", "surface", 4.5],
  ["ink/sand", "ink", "sand", 4.5],
  ["brand/brand-soft", "brand", "brand-soft", 4.5],
  // Статусы DS-T07: текст Label на своей soft-подложке.
  ["success/success-soft", "success", "success-soft", 4.5],
  ["warning/warning-soft", "warning", "warning-soft", 4.5],
  ["danger/danger-soft", "danger", "danger-soft", 4.5],
  ["info/brand-soft", "brand", "brand-soft", 4.5],
];
const DARK_PAIRS = [
  ["ink/surface", "ink", "surface", 4.5],
  ["ink-2/surface", "ink-2", "surface", 4.5],
  ["line-strong/surface", "line-strong", "surface", 3.0],
  ["success/surface", "success", "surface", 4.5],
  ["warning/surface", "warning", "surface", 4.5],
  ["danger/surface", "danger", "surface", 4.5],
  ["on-brand/brand", "on-brand", "brand", 4.5],
  ["brand/brand-soft", "brand", "brand-soft", 4.5],
  ["success/success-soft", "success", "success-soft", 4.5],
  ["warning/warning-soft", "warning", "warning-soft", 4.5],
  ["danger/danger-soft", "danger", "danger-soft", 4.5],
  ["info/brand-soft", "brand", "brand-soft", 4.5],
];

const block = (css, selector) => {
  const at = css.indexOf(`${selector} {`);
  if (at < 0) return null;
  const open = css.indexOf("{", at);
  const close = css.indexOf("}", open);
  return close < 0 ? null : css.slice(open + 1, close);
};

const colors = (source) => {
  const map = new Map();
  for (const m of source.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{3,8})\s*;/g)) {
    map.set(m[1], m[2].toLowerCase());
  }
  return map;
};

const lum = (hex) => {
  const full = hex.length === 4
    ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`
    : hex;
  return [0.2126, 0.7152, 0.0722].reduce((sum, k, i) => {
    const v = parseInt(full.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return sum + k * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  }, 0);
};

const ratio = (fg, bg) => {
  const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
};

function table(title, map, pairs) {
  console.log(title);
  console.log(
    `${"пара".padEnd(24)} ${"foreground".padEnd(11)} ${"background".padEnd(11)} ${"ratio".padStart(5)} ${"минимум".padStart(7)}`,
  );
  let failed = 0;
  for (const [name, fgName, bgName, min] of pairs) {
    const fg = map.get(fgName);
    const bg = map.get(bgName);
    if (!fg || !bg) {
      console.error(`contrast: FAIL ${name}: нет --${fg ? bgName : fgName} в ${title}`);
      failed = 1;
      continue;
    }
    const value = ratio(fg, bg);
    if (value < min) failed = 1;
    console.log(
      `${name.padEnd(24)} ${fg.padEnd(11)} ${bg.padEnd(11)} ${value.toFixed(2).padStart(5)} ${(value < min ? `${min}!` : String(min)).padStart(7)}`,
    );
  }
  return failed;
}
const css = readFileSync(TOKENS, "utf8");
const light = block(css, ".g-root_theme_light"), dark = block(css, ".g-root_theme_dark");
if (!light || !dark) {
  console.error(
    `contrast: FAIL нет ${!light ? ".g-root_theme_light" : ".g-root_theme_dark"} в tokens.css`,
  );
  process.exit(1);
}
let failed = table("light", colors(light), LIGHT_PAIRS);
failed |= table("dark", colors(dark), DARK_PAIRS);
if (failed) {
  console.error("contrast: FAIL");
  process.exit(1);
}
console.log("contrast: ok");
