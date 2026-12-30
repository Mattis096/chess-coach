// Tire les PNG demandés par Chrome des logos SVG de l'extension.
// Usage : node outils/icones.mjs
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';

const icon = (name) => new URL(`../extension/icones/${name}`, import.meta.url);
/** Sous 48 pixels, la crinière et l'œil se brouillent : le petit logo n'a que la silhouette. */
const source = (size) => readFileSync(icon(size < 48 ? 'logo-petit.svg' : 'logo.svg'), 'utf8');
const browser = await chromium.launch();
for (const size of [16, 32, 48, 128]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:100vw;height:100vh}</style>${source(size)}`);
  await page.screenshot({ path: icon(`${size}.png`).pathname, omitBackground: true });
}
await browser.close();
