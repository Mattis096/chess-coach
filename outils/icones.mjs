// Dessine les icônes de l'extension : le cavalier du bilan, sur fond orange.
// Usage : node outils/icones.mjs
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';

const draw = readFileSync(new URL('../extension/draw.js', import.meta.url), 'utf8');
const base = /const BASE = '([^']+)'/.exec(draw)[1];
const knight = /\bn: `([^`]+)`/.exec(draw)[1].replace('${BASE}', base);
const browser = await chromium.launch();
for (const size of [16, 32, 48, 128]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>body{margin:0}svg{display:block}</style>
    <svg width="${size}" height="${size}" viewBox="0 0 40 40"><rect width="40" height="40" rx="8"
    fill="#e8912d"/><path transform="translate(-4 -5) scale(1.2)" d="${knight}" fill="#1d1b19"/></svg>`);
  await page.screenshot({
    path: new URL(`../extension/icones/${size}.png`, import.meta.url).pathname, omitBackground: true,
  });
}
await browser.close();
