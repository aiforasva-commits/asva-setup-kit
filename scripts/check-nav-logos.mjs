// Checks that every Turbo-permanent site nav carries the light/dark logo pair.
//
// Why: the nav is marked data-turbo-permanent, so Turbo keeps whichever page's
// nav was loaded first for the rest of the visit. If that nav has only a single
// logo (or the light logo is the opaque white-background file), the logo stops
// following the theme on every page visited afterwards.
//
// Run with: npm run check:nav   (exits 1 on any problem)

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['node_modules', '.git', '.github', '.claude', 'functions']);
// Opaque white-background art: fine on nothing but a white page, so never use it in the nav.
const FORBIDDEN_LIGHT_LOGOS = new Set(['ASVA_Logo.png']);
const NAV_RE = /<nav\b[^>]*\bdata-turbo-permanent\b[^>]*>([\s\S]*?)<\/nav>/g;
const IMG_RE = /<img\b[^>]*>/g;

async function findHtml(dir, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) await findHtml(path.join(dir, entry.name), out);
    } else if (entry.name.endsWith('.html')) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

function lineOf(text, index) {
  return text.slice(0, index).split('\n').length;
}

const problems = [];
const files = await findHtml(ROOT);
let checked = 0;

for (const file of files) {
  const text = await readFile(file, 'utf8');
  const rel = path.relative(ROOT, file);
  for (const match of text.matchAll(NAV_RE)) {
    checked++;
    const line = lineOf(text, match.index);
    const imgs = match[1].match(IMG_RE) || [];
    const light = imgs.find((tag) => /class="[^"]*\bsitenav-logo-light\b/.test(tag));
    const dark = imgs.find((tag) => /class="[^"]*\bsitenav-logo-dark\b/.test(tag));

    if (!light) problems.push(`${rel}:${line} permanent nav has no sitenav-logo-light image`);
    if (!dark) problems.push(`${rel}:${line} permanent nav has no sitenav-logo-dark image`);
    if (light) {
      const src = (light.match(/\bsrc="([^"?]+)/) || [])[1] || '';
      if (FORBIDDEN_LIGHT_LOGOS.has(src)) {
        problems.push(`${rel}:${line} light nav logo is ${src} (opaque white background; use the transparent file)`);
      }
    }
  }
}

if (problems.length) {
  console.error(`Nav logo check failed (${problems.length} problem${problems.length === 1 ? '' : 's'}):`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`Nav logo check passed: ${checked} permanent nav(s) across ${files.length} HTML files.`);
