// Mesure dans Chromium le temps d'une analyse à chaque cran du curseur « Voir à l'avance ».
//
//   npm run build && node outils/mesurer-durees.mjs [crans, 10 par défaut] [onglets, 4 par défaut]
//
// Sert à écrire les durées affichées par `extension/sidepanel.js`. Vrai Worker de l'extension, servi
// sur localhost ; moteur neuf à chaque mesure, donc table vide : le cas le plus lent.
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname } from 'node:path';

const [crans = 10, onglets = 4] = process.argv.slice(2).map(Number);
const racine = new URL('../extension/', import.meta.url);
const TYPES = { '.js': 'text/javascript', '.wasm': 'application/wasm', '.html': 'text/html' };
const GARDE_FOU_MS = 30_000;

// Les positions du banc natif, pour ne pas en tenir une seconde liste.
const banc = readFileSync(new URL('../cli/src/bench.rs', import.meta.url), 'utf8');
const fens = [...banc.matchAll(/^ {4}"([^"]+ [wb] [^"]+)",$/gm)].map((m) => m[1]);

const serveur = createServer((demande, reponse) => {
  const chemin = new URL(demande.url, 'http://localhost').pathname.slice(1);
  if (!chemin) return reponse.setHeader('content-type', 'text/html').end('<!doctype html>');
  try {
    const contenu = readFileSync(new URL(chemin, racine));
    reponse.setHeader('content-type', TYPES[extname(chemin)] ?? 'application/octet-stream').end(contenu);
  } catch {
    reponse.writeHead(404).end();
  }
});
await new Promise((pret) => serveur.listen(0, '127.0.0.1', pret));

const navigateur = await chromium.launch({ channel: 'chromium', headless: true });
const taches = [];
// Les plus longues d'abord : aucun onglet ne finit seul sur une grosse analyse.
for (let cran = crans; cran >= 1; cran--) for (const fen of fens) taches.push({ cran, fen });
const mesures = Array.from({ length: crans + 1 }, () => []);

async function onglet() {
  const page = await navigateur.newPage();
  await page.goto(`http://127.0.0.1:${serveur.address().port}/`);
  for (let t = taches.shift(); t; t = taches.shift()) {
    const r = await page.evaluate(async ({ fen, depth, ms }) => {
      const worker = new Worker('/worker.js', { type: 'module' });
      const demander = (message) => new Promise((ok, non) => {
        // Le Worker donne aussi des nouvelles en cours de calcul : seule la réponse compte.
        worker.onmessage = ({ data }) => data.progress || ok(data);
        worker.onerror = (e) => non(new Error(e.message));
        worker.postMessage(message);
      });
      // Chargement et compilation du moteur hors mesure.
      await demander({ type: 'analyse', fen: '7k/8/8/8/8/8/8/K7 w - - 0 1', history: [], depth: 1, ms });
      const reponse = await demander({ type: 'analyse', fen, history: [], depth, ms });
      worker.terminate();
      return reponse;
    }, { fen: t.fen, depth: 2 * t.cran, ms: GARDE_FOU_MS });
    if (!r.ok) throw new Error(`${t.fen} : ${r.error}`);
    mesures[t.cran].push(r);
  }
}
await Promise.all(Array.from({ length: onglets }, onglet));
await navigateur.close();
serveur.close();

const rang = (valeurs, part) => valeurs.sort((a, b) => a - b)[Math.floor(part * (valeurs.length - 1))];
console.log(`${fens.length} positions, ${onglets} onglets en parallèle`);
console.log('coups  profondeur  médiane ms   9e décile ms   maximum ms   arrêtées à 30 s');
for (let cran = 1; cran <= crans; cran++) {
  const ms = mesures[cran].map((r) => r.ms);
  const coupees = mesures[cran].filter((r) => r.depth < 2 * cran && r.ms > 0.95 * GARDE_FOU_MS).length;
  console.log([cran, 2 * cran, rang(ms, 0.5), rang(ms, 0.9), Math.max(...ms), coupees]
    .map((v, i) => String(v).padStart([5, 12, 12, 15, 13, 12][i])).join(''));
}
const toutes = mesures.flat().filter((r) => r.ms > 200);
const total = (cle) => toutes.reduce((s, r) => s + r[cle], 0);
if (toutes.length) console.log(`vitesse : ${Math.round(total('nodes') / total('ms') * 1000)} nœuds/s`);
