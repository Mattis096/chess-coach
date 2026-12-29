// Extension complète dans un vrai Chromium, sur une fausse page servie à l'URL de chess.com.
// Le DNS est coupé : le vrai site n'est jamais contacté.
import { chromium, expect, test as base } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const EXTENSION = path('../../extension');
const HTML = readFileSync(path('./fausse-page.html'), 'utf8');
const COMPUTER = 'https://www.chess.com/play/computer';
const LIVE = 'https://www.chess.com/game/live/123456';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const FORK = '2q3k1/5ppp/8/3N4/8/8/5PPP/6K1 w - - 0 1';
const COMPLEX = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1';
const BLACK_WINS_ROOK = '6k1/5ppp/8/2n5/4R3/8/5PPP/6K1 b - - 0 1';

const test = base.extend({
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: true,
      viewport: { width: 1100, height: 720 },
      args: [
        `--disable-extensions-except=${EXTENSION}`,
        `--load-extension=${EXTENSION}`,
        '--host-resolver-rules=MAP * ~NOTFOUND',
      ],
    });
    context.requests = [];
    context.on('request', (r) => context.requests.push(r.url()));
    await context.route('https://www.chess.com/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: HTML }),
    );
    if (!context.serviceWorkers().length) await context.waitForEvent('serviceworker');
    await use(context);
    await context.close();
  },
  page: async ({ context }, use) => {
    const page = context.pages()[0] ?? (await context.newPage());
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(String(e)));
    page.on('console', (m) => m.type() === 'error' && page.errors.push(m.text()));
    await use(page);
    expect(page.errors).toEqual([]);
  },
});

const fake = (page, method, ...args) =>
  page.evaluate(([m, a]) => window.fake[m](...a), [method, args]);
const spy = (page) => page.evaluate(() => structuredClone(window.fake.spy));
/** Dans la page : la flèche et l'onglet d'ouverture. */
const host = (page) => page.locator('#chess-coach');
/** Dans le panneau latéral, ouvert par `openPanel`. */
const ui = (page, selector) => page.panel.locator(selector);
const status = (page) => ui(page, '#status');
const button = (page) => ui(page, '#next');
const hint = (page) => ui(page, '#hint');
const waiting = (page) => ui(page, '#waiting');
const drawing = (page) => page.locator('#chess-coach svg.board');

/** Coups vus à l'avance. À 10, une position riche occupe le moteur bien plus que 3 secondes. */
async function lookAhead(page, moves) {
  await ui(page, 'input[name=ahead]').fill(String(moves));
}

/**
 * Le même document que le panneau de Chrome, dans une fenêtre à part : Playwright ne pilote pas
 * le vrai panneau latéral. Son ouverture réelle a son propre test.
 */
async function openPanel(page) {
  const context = page.context();
  const [worker] = context.serviceWorkers();
  const tab = await worker.evaluate(async () => (await chrome.tabs.query({ active: true }))[0].id);
  const opened = context.waitForEvent('page');
  await worker.evaluate((id) => chrome.windows.create({
    url: `sidepanel.html?tab=${id}`, type: 'popup', width: 380, height: 760,
  }), tab);
  page.panel = await opened;
  // Largeur habituelle du panneau latéral de Chrome.
  await page.panel.setViewportSize({ width: 380, height: 760 });
  page.panel.on('pageerror', (e) => page.errors.push(String(e)));
  page.panel.on('console', (m) => m.type() === 'error' && page.errors.push(m.text()));
}

async function open(page, state = {}, ahead = 6) {
  await page.goto(COMPUTER);
  if (Object.keys(state).length) await fake(page, 'set', state);
  await expect(host(page)).toBeAttached();
  await openPanel(page);
  await expect(waiting(page)).toBeHidden();
  await lookAhead(page, ahead);
}

/** Case visée par la pointe de la flèche, d'après sa position réelle à l'écran. */
async function arrowSquares(page) {
  return page.evaluate(() => {
    const root = document.querySelector('#chess-coach').shadowRoot;
    const svg = root.querySelector('svg.board');
    const rect = document.querySelector('wc-chess-board').getBoundingClientRect();
    const under = (x, y) => {
      const p = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM());
      const [col, row] = [(p.x - rect.left) / rect.width * 8, (p.y - rect.top) / rect.height * 8];
      const flipped = document.querySelector('wc-chess-board').classList.contains('flipped');
      const file = Math.floor(flipped ? 8 - col : col);
      const rank = Math.floor(flipped ? row : 8 - row);
      return 'abcdefgh'[file] + (rank + 1);
    };
    const circle = root.querySelector('circle');
    if (circle) return { from: under(+circle.getAttribute('cx'), +circle.getAttribute('cy')) };
    const line = root.querySelector('line');
    if (!line) return null;
    const [tip] = root.querySelector('polygon').getAttribute('points').split(' ');
    const [x, y] = tip.split(',').map(Number);
    return { from: under(+line.getAttribute('x1'), +line.getAttribute('y1')), to: under(x, y) };
  });
}

test('indices graduels : pièce, puis coup, puis explication', async ({ page }) => {
  await open(page, { fen: FORK });
  await expect(status(page)).toHaveText('À toi de jouer.');
  await expect(hint(page)).toBeEmpty();

  await button(page).click();
  await expect(hint(page)).toContainText('Pièce à jouer : cavalier en d5.');
  await expect(hint(page)).not.toContainText('Ce7');
  expect(await arrowSquares(page)).toEqual({ from: 'd5' });

  await button(page).click();
  await expect(hint(page)).toContainText('Coup conseillé : Ce7+');
  await expect.poll(() => arrowSquares(page)).toEqual({ from: 'd5', to: 'e7' });

  await button(page).click();
  await expect(hint(page)).toContainText('Fourchette du cavalier');
  await expect(hint(page)).toContainText('Suite prévue : Ce7+');
  await expect(button(page)).toBeDisabled();
  mkdirSync(path('../captures'), { recursive: true });
  await page.screenshot({ path: path('../captures/indices-blancs.png') });
});

test('avec les noirs, échiquier retourné', async ({ page }) => {
  await open(page, { fen: BLACK_WINS_ROOK, playingAs: 2, flipped: true });
  await expect(status(page)).toHaveText('À toi de jouer.');
  await button(page).click();
  await button(page).click();
  await expect(hint(page)).toContainText('Coup conseillé : Cxe4');
  await expect.poll(() => arrowSquares(page)).toEqual({ from: 'c5', to: 'e4' });
  await page.screenshot({ path: path('../captures/indices-noirs.png') });

  // Retourner l'échiquier en cours de route : la flèche suit.
  await fake(page, 'set', { flipped: false });
  await expect.poll(() => arrowSquares(page)).toEqual({ from: 'c5', to: 'e4' });
});

test('pas de conseil quand ce n’est pas mon tour', async ({ page }) => {
  await open(page, { fen: AFTER_E4 });
  await expect(status(page)).toHaveText('Au tour de l’ordinateur.');
  await expect(button(page)).toBeDisabled();
});

for (const url of ['/', '/play/online', '/game/live/1', '/game/daily/1', '/puzzles/rated', '/live']) {
  test(`inactif sur ${url}`, async ({ page }) => {
    await page.goto(`https://www.chess.com${url}`);
    await page.waitForTimeout(900);
    await expect(host(page)).not.toBeAttached();
    // Même sollicité directement, le script de la page refuse de répondre.
    await page.evaluate(() =>
      document.dispatchEvent(new CustomEvent('chess-coach:read', { detail: 'x' })));
    expect(await spy(page)).toEqual({ reads: 0, answers: 0, input: [], calls: [] });
  });
}

test('navigation interne vers une partie en direct : tout disparaît', async ({ page }) => {
  await open(page, { fen: FORK });
  await button(page).click();
  await button(page).click();
  await expect(drawing(page)).toBeVisible();
  await fake(page, 'go', LIVE);
  await expect(host(page)).not.toBeAttached({ timeout: 500 });
  // Le panneau se vide aussitôt : rien de l'ancienne partie ne reste lisible.
  await expect(waiting(page)).toBeVisible({ timeout: 500 });
  await expect(hint(page)).toBeEmpty();
  await expect(ui(page, '#game')).toBeHidden();

  const before = await spy(page);
  await fake(page, 'set', { fen: START });
  await page.waitForTimeout(900);
  expect(await spy(page)).toEqual(before);
  await expect(host(page)).not.toBeAttached();

  // Retour contre l'ordinateur : réactivation, sans reste de l'ancien conseil.
  await fake(page, 'go', COMPUTER);
  await expect(status(page)).toHaveText('À toi de jouer.');
  await expect(hint(page)).toBeEmpty();
});

test('quitter la page pendant le calcul : rien ne s’affiche', async ({ page }) => {
  await open(page, { fen: COMPLEX }, 10);
  await button(page).click();
  await expect(status(page)).toHaveText('Calcul en cours…');
  await fake(page, 'go', LIVE);
  await expect(host(page)).not.toBeAttached({ timeout: 500 });
  await page.waitForTimeout(3200);
  await expect(host(page)).not.toBeAttached();
});

test('position changée pendant le calcul : réponse périmée ignorée', async ({ page }) => {
  await open(page, { fen: COMPLEX }, 10);
  await button(page).click();
  await expect(status(page)).toHaveText('Calcul en cours…');
  await fake(page, 'set', { fen: AFTER_E4 });
  await expect(status(page)).toHaveText('Au tour de l’ordinateur.');
  await page.waitForTimeout(2200);
  await expect(hint(page)).toBeEmpty();
  await expect(drawing(page)).toBeHidden();
  // Le moteur reste disponible après l'annulation.
  await lookAhead(page, 6);
  await fake(page, 'set', { fen: FORK });
  await expect(status(page)).toHaveText('À toi de jouer.');
  await button(page).click();
  await expect(hint(page)).toContainText('cavalier en d5', { timeout: 6000 });
});

test('un nouveau coup efface la flèche', async ({ page }) => {
  await open(page, { fen: FORK });
  await button(page).click();
  await button(page).click();
  await expect(drawing(page)).toBeVisible();
  await fake(page, 'set', { fen: START });
  await expect(drawing(page)).toBeHidden();
  await expect(hint(page)).toBeEmpty();
});

test('flèche automatique : désactivée par défaut, puis mémorisée', async ({ page }) => {
  await open(page, { fen: FORK });
  const box = ui(page, 'input[name=alwaysArrow]');
  await expect(box).not.toBeChecked();
  await page.waitForTimeout(900);
  await expect(drawing(page)).toBeHidden();
  await box.check();
  await expect(drawing(page)).toBeVisible();
  await expect.poll(() => arrowSquares(page)).toEqual({ from: 'd5', to: 'e7' });

  await page.reload();
  await fake(page, 'set', { fen: FORK });
  await expect(box).toBeChecked();
  await expect(drawing(page)).toBeVisible();
});

test('la flèche suit l’échiquier : défilement et changement de taille', async ({ page }) => {
  await open(page, { fen: FORK });
  await button(page).click();
  await button(page).click();
  for (const change of [
    () => scrollTo(0, 130),
    () => { document.querySelector('#zone').style.width = '320px'; },
    () => { document.querySelector('#zone').style.marginLeft = '260px'; },
  ]) {
    await page.evaluate(change);
    await expect.poll(() => arrowSquares(page)).toEqual({ from: 'd5', to: 'e7' });
  }
});

test('ne touche jamais à la partie et ne fait aucune requête réseau', async ({ page, context }) => {
  await open(page, { fen: FORK });
  for (let i = 0; i < 3; i++) await button(page).click();
  await expect(button(page)).toHaveText('Tout est affiché');
  const { input, calls } = await spy(page);
  expect(input).toEqual([]);
  expect(calls).toEqual([]);
  const outside = context.requests.filter((u) => !u.startsWith('chrome-extension://') && u !== COMPUTER);
  expect(outside).toEqual([]);
});

test('la flèche laisse passer les clics vers l’échiquier', async ({ page }) => {
  await open(page, { fen: FORK });
  await button(page).click();
  await button(page).click();
  await expect(drawing(page)).toBeVisible();
  const box = await page.locator('wc-chess-board').boundingBox();
  await page.mouse.click(box.x + box.width * (4.5 / 8), box.y + box.height * (1.5 / 8));
  expect((await spy(page)).input).toContain('click');
});

test('échiquier et FEN en désaccord : aucun conseil', async ({ page }) => {
  await open(page, { fen: START });
  await expect(status(page)).toHaveText('À toi de jouer.');
  await fake(page, 'desync', '52', '54');
  await expect(status(page)).toContainText('ne correspond pas', { timeout: 5000 });
  await expect(button(page)).toBeDisabled();
});

test('données hostiles : rejetées, jamais interprétées', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    document.querySelector('wc-chess-board').game.getFEN = () =>
      '<img src=x onerror="window.pwned=1"> w - - 0 1';
    document.querySelector('.piece').classList.add('x');
  });
  await expect(status(page)).toHaveText('Position illisible : aucun conseil.');
  // Fausses réponses émises par la page.
  await page.evaluate(() => {
    for (const detail of ['{', '{"id":1}', 'null', '[]'])
      document.dispatchEvent(new CustomEvent('chess-coach:state', { detail }));
    document.dispatchEvent(new CustomEvent('chess-coach:state', { detail: { fen: 1 } }));
  });
  expect(await page.evaluate(() => window.pwned)).toBeUndefined();
});

test('repli : liste de coups, puis échiquier seul', async ({ page }) => {
  await open(page, { fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2', playingAs: 2, flipped: true });
  const ply = (san, figurine = '') =>
    `<div class="node"><span class="node-highlight-content">${figurine && `<span data-figurine="${figurine}"></span>`}${san} </span></div>`;
  await fake(page, 'moves', ply('e4') + ply('e5') + ply('f3', 'N'));
  await fake(page, 'withoutGame');
  await fake(page, 'set', {});
  // Coups rejoués : le trait est connu, la position est sûre.
  await expect(status(page)).toHaveText('À toi de jouer.');
  await button(page).click();
  await expect(hint(page)).toContainText('Pièce à jouer');

  // Liste illisible : on le dit, et le conseil reste possible à la demande.
  await fake(page, 'moves', ply('???'));
  await fake(page, 'set', {});
  await expect(status(page)).toContainText('Position incertaine');
  await button(page).click();
  await expect(hint(page)).toContainText('Pièce à jouer');
});

test('en mode repli, un simple survol n’annule pas le calcul', async ({ page }) => {
  await open(page, { fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2' }, 9);
  const ply = (san) => `<div class="node"><span class="node-highlight-content">${san}</span></div>`;
  await fake(page, 'moves', ply('e4') + ply('e5'));
  await fake(page, 'withoutGame');
  await fake(page, 'set', {});
  await expect(status(page)).toHaveText('À toi de jouer.');
  await page.waitForTimeout(400);
  await button(page).click();
  await expect(status(page)).toHaveText('Calcul en cours…');
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => document.querySelector('.piece').classList.toggle('hover'));
    await page.waitForTimeout(300);
  }
  await expect(hint(page)).toContainText('Pièce à jouer', { timeout: 20000 });
});

test('l’historique de la partie est transmis, malgré une animation', async ({ page, context }) => {
  await open(page);
  const [worker] = context.serviceWorkers();
  await worker.evaluate(() => chrome.runtime.onMessage.addListener((m) => {
    if (m.type === 'analyse') globalThis.seen = m.history;
    return false;
  }));
  await expect(status(page)).toHaveText('À toi de jouer.');
  await fake(page, 'set', { fen: AFTER_E4 });
  await expect(status(page)).toHaveText('Au tour de l’ordinateur.');
  // Pièces et FEN en désaccord un instant, comme pendant un déplacement animé.
  await fake(page, 'desync', '87', '86');
  await expect(status(page)).toHaveText('Lecture de la position…');
  await fake(page, 'set', { fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2' });
  await expect(status(page)).toHaveText('À toi de jouer.');
  await button(page).click();
  await expect(hint(page)).toContainText('Pièce à jouer');
  expect(await worker.evaluate(() => globalThis.seen)).toEqual([START, AFTER_E4]);
});

test('survit à l’arrêt du service worker', async ({ page, context }) => {
  await open(page, { fen: FORK });
  await button(page).click();
  await expect(hint(page)).toContainText('cavalier en d5');

  // Même effet que Chrome qui récupère la mémoire : arrêt par le protocole DevTools.
  const [worker] = context.serviceWorkers();
  const inside = await context.newPage();
  await inside.goto(new URL('manifest.json', worker.url()).href);
  const devtools = await context.newCDPSession(inside);
  const states = [];
  devtools.on('ServiceWorker.workerVersionUpdated', ({ versions }) =>
    states.push(...versions.map((v) => v.runningStatus)));
  await devtools.send('ServiceWorker.enable');
  await devtools.send('ServiceWorker.stopAllWorkers');
  await expect.poll(() => states.at(-1)).toBe('stopped');
  await inside.close();

  await fake(page, 'set', { fen: BLACK_WINS_ROOK, playingAs: 2 });
  // Le statut a le même texte avant et après : c'est l'indice effacé qui marque le changement.
  await expect(hint(page)).toBeEmpty();
  await expect(button(page)).toHaveText('Indice 1 : la pièce');
  await button(page).click();
  await expect(hint(page)).toContainText('cavalier en c5');
});

test('recrée le document hors écran après sa fermeture', async ({ page, context }) => {
  await open(page, { fen: FORK });
  await button(page).click();
  await expect(hint(page)).toContainText('cavalier en d5');
  const [worker] = context.serviceWorkers();
  await worker.evaluate(() => chrome.offscreen.closeDocument());
  expect(await worker.evaluate(() => chrome.offscreen.hasDocument())).toBe(false);

  await fake(page, 'set', { fen: BLACK_WINS_ROOK, playingAs: 2 });
  await expect(hint(page)).toBeEmpty();
  await expect(button(page)).toHaveText('Indice 1 : la pièce');
  await button(page).click();
  await expect(hint(page)).toContainText('cavalier en c5');
});

// --- Alerte gaffe et bilan ---

const alert = (page) => ui(page, '#alert');
const review = (page) => ui(page, '#review');
const reviewButton = (page) => ui(page, '#review-button');

/** Mat du berger subi par les noirs : 1. e4 e5 2. Dh5 Cc6 3. Fc4 Cf6?? 4. Dxf7#. */
const SCHOLAR = [
  'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1',
  'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2',
  'rnbqkbnr/pppp1ppp/8/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 1 2',
  'r1bqkbnr/pppp1ppp/2n5/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR w KQkq - 2 3',
  'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3',
  'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4',
  'r1bqkb1r/pppp1Qpp/2n2n2/4p3/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 0 4',
];

/** Affiche les positions une à une. Le trait alterne : le statut dit quand chacune est lue. */
async function playThrough(page, fens, side) {
  for (const fen of fens) {
    await fake(page, 'set', { fen });
    const mine = fen.includes(side === 1 ? ' w ' : ' b ');
    await expect(status(page)).toHaveText(mine ? /À toi de jouer|terminée/ : /Au tour de/);
  }
}

test('alerte après une gaffe, sans donner le bon coup', async ({ page }) => {
  await open(page, { fen: SCHOLAR[4], playingAs: 2, flipped: true });
  await expect(status(page)).toHaveText('À toi de jouer.');
  await expect(alert(page)).toBeHidden();
  await fake(page, 'set', { fen: SCHOLAR[5] });
  await expect(alert(page)).toContainText('Gaffe : 3… Cf6');
  await expect(alert(page)).toContainText('Réponse à craindre : Dxf7#.');
  await expect(alert(page)).toContainText(/Chances de gain : \d+\s% → 0\s%/);
  await expect(alert(page)).not.toContainText(/g6|De7|Df6|mieux/i);
  await page.panel.screenshot({ path: path('../captures/alerte.png') });
  // Rien n'est dessiné sur l'échiquier.
  expect(await arrowSquares(page)).toBeNull();
  await page.panel.getByRole('button', { name: 'Fermer l’alerte' }).click();
  await expect(alert(page)).toBeHidden();
});

test('ordinateur trop rapide : la gaffe est vue malgré la position sautée', async ({ page }) => {
  await open(page, { fen: SCHOLAR[4], playingAs: 2, flipped: true });
  await expect(status(page)).toHaveText('À toi de jouer.');
  await fake(page, 'set', { fen: SCHOLAR[6] });
  await expect(alert(page)).toContainText('Gaffe : 3… Cf6');
  await expect(status(page)).toHaveText('Partie terminée.');
  await expect(button(page)).toHaveText('Partie terminée');
});

test('pas d’alerte pour un bon coup, ni pour ceux de l’ordinateur, ni si elle est coupée', async ({ page }) => {
  await open(page, { fen: START });
  await expect(status(page)).toHaveText('À toi de jouer.');
  await playThrough(page, [AFTER_E4, 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2'], 1);
  await page.waitForTimeout(1500);
  await expect(alert(page)).toBeHidden();

  await ui(page, 'input[name=alert]').uncheck();
  await fake(page, 'set', { fen: SCHOLAR[3], playingAs: 2 });
  await playThrough(page, SCHOLAR.slice(3, 6), 2);
  await page.waitForTimeout(1800);
  await expect(alert(page)).toBeHidden();
  // Réactivée, elle rattrape le dernier coup.
  await ui(page, 'input[name=alert]').check();
  await expect(alert(page)).toContainText('Gaffe');
});

test('un indice demandé passe avant le jugement, qui reprend ensuite', async ({ page }) => {
  // Le joueur a les blancs : 1. f3 e5 2. g4?? et l'ordinateur répond autre chose que Dh4#.
  const before = 'rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2';
  const after = 'rnbqkbnr/ppp2ppp/3p4/4p3/6P1/5P2/PPPPP2P/RNBQKBNR w KQkq - 0 3';
  await open(page, { fen: before });
  await expect(status(page)).toHaveText('À toi de jouer.');
  await fake(page, 'set', { fen: after });
  await expect(button(page)).toHaveText('Indice 1 : la pièce');
  await page.waitForTimeout(300);
  await button(page).click();
  await expect(hint(page)).toContainText('Pièce à jouer');
  await expect(alert(page)).toContainText('Gaffe : 2. g4');
  await expect(hint(page)).toContainText('Pièce à jouer');
});

test('bilan : la pire erreur, le meilleur coup et la raison', async ({ page }) => {
  await open(page, { fen: SCHOLAR[0], playingAs: 2, flipped: true });
  await expect(status(page)).toHaveText('À toi de jouer.');
  await playThrough(page, SCHOLAR.slice(1), 2);
  await reviewButton(page).click();
  // Première page : l'ouverture, et qui a quitté la théorie.
  await expect(review(page)).toContainText('Ouverture : Attaque Parham (C20)', { timeout: 15000 });
  await expect(review(page)).toContainText('L’ordinateur a quitté la théorie avec 2. Dh5.');
  await expect(review(page)).toContainText('Le livre propose : Cf3');
  await expect(review(page)).toContainText('1 / 2');
  await expect(ui(page, '.mini line')).toHaveCount(2);
  // Page plus haute que la fenêtre : les boutons restent atteignables sans défiler.
  await expect(page.panel.getByRole('button', { name: 'Retour à la partie' })).toBeInViewport({ ratio: 1 });
  await page.panel.screenshot({ path: path('../captures/bilan-ouverture.png') });
  await page.panel.getByRole('button', { name: 'Suivante' }).click();
  await expect(review(page)).toContainText('3… Cf6 : gaffe');
  await expect(review(page)).toContainText('3 coups (dont 1 de théorie) : 1 gaffe');
  await expect(review(page)).toContainText('Puni par : Dxf7#');
  await expect(review(page)).toContainText(/Mieux : (g6|De7|Df6)/);
  await expect(review(page)).not.toContainText('Recherche de la raison', { timeout: 10000 });
  await expect(ui(page, '.mini path')).toHaveCount(32);
  await expect(ui(page, '.mini line')).toHaveCount(2);
  await page.panel.screenshot({ path: path('../captures/bilan.png') });
  await page.panel.getByRole('button', { name: 'Retour à la partie' }).click();
  await expect(review(page)).toBeHidden();
  await expect(reviewButton(page)).toBeEnabled();
});

test('bilan : retrouve les coups joués avant l’ouverture du panneau', async ({ page }) => {
  await open(page, { fen: SCHOLAR[6], playingAs: 2, flipped: true });
  const node = ([figurine, san]) =>
    `<div class="node">${figurine && `<span data-figurine="${figurine}"></span>`}${san}</div>`;
  const moves = [['', 'e4'], ['', 'e5'], ['Q', 'h5'], ['N', 'c6'], ['B', 'c4'], ['N', 'f6'], ['Q', 'xf7#']];
  await fake(page, 'moves', moves.map(node).join(''));
  await reviewButton(page).click();
  await expect(review(page)).toContainText('3 coups (dont 1 de théorie) : 1 gaffe', { timeout: 15000 });
  await page.panel.getByRole('button', { name: 'Suivante' }).click();
  await expect(review(page)).toContainText('3… Cf6 : gaffe');
});

test('alerte et bilan disparaissent hors de la page autorisée', async ({ page }) => {
  await open(page, { fen: SCHOLAR[4], playingAs: 2, flipped: true });
  await expect(status(page)).toHaveText('À toi de jouer.');
  await fake(page, 'set', { fen: SCHOLAR[5] });
  await expect(alert(page)).toContainText('Gaffe');
  await reviewButton(page).click();
  await expect(review(page)).toContainText('gaffe');
  await fake(page, 'go', '/game/live/123456');
  await expect(host(page)).not.toBeAttached();
  const { reads } = await spy(page);
  await fake(page, 'set', { fen: START });
  await page.waitForTimeout(1500);
  expect((await spy(page)).reads).toBe(reads);
  await expect(host(page)).not.toBeAttached();
});

// --- Profondeur ---

test('curseur : coups à l’avance, respectés et retenus', async ({ page }) => {
  await page.goto(COMPUTER);
  await fake(page, 'set', { fen: FORK });
  await openPanel(page);
  await expect(ui(page, '#ahead-text')).toHaveText('8 coups');
  await expect(ui(page, '#effort')).toContainText('Profondeur 16');

  await lookAhead(page, 5);
  await expect(ui(page, '#ahead-text')).toHaveText('5 coups');
  await button(page).click();
  await expect(hint(page)).toContainText('Profondeur 10');
  // Autre profondeur : l'ancien conseil s'efface, le suivant la respecte.
  await lookAhead(page, 6);
  await expect(hint(page)).toBeEmpty();
  await button(page).click();
  await expect(hint(page)).toContainText('Profondeur 12');
  await page.panel.screenshot({ path: path('../captures/panneau.png') });

  await page.reload();
  await expect(ui(page, '#ahead-text')).toHaveText('6 coups');
});

// --- Panneau latéral ---

const BOT = 'https://www.chess.com/play/computer/Wendy-BOT';

/** Ce que Chrome sait du panneau : autorisé pour cet onglet, et réellement ouvert ou non. */
const sidePanel = (page) => page.context().serviceWorkers()[0].evaluate(async () => {
  const [tab] = await chrome.tabs.query({ index: 0, windowType: 'normal' });
  const { enabled, path } = await chrome.sidePanel.getOptions({ tabId: tab.id });
  const open = await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] });
  return { enabled: Boolean(enabled && path), open: open.length, icon: await chrome.action.isEnabled(tab.id) };
});

test('le vrai panneau de Chrome s’ouvre au clic et disparaît hors liste blanche', async ({ page }) => {
  await page.goto(BOT);
  await expect(host(page)).toBeAttached();
  await expect.poll(() => sidePanel(page)).toEqual({ enabled: true, open: 0, icon: true });
  // Clic simulé par la page : ignoré.
  await page.evaluate(() => document.querySelector('#chess-coach').shadowRoot.querySelector('.open').click());
  await page.waitForTimeout(300);
  expect((await sidePanel(page)).open).toBe(0);

  await page.getByRole('button', { name: 'Ouvrir chess-coach' }).click();
  await expect.poll(async () => (await sidePanel(page)).open).toBe(1);
  await expect(page.getByRole('button', { name: 'Ouvrir chess-coach' })).toBeHidden();

  await fake(page, 'go', LIVE);
  await expect.poll(() => sidePanel(page)).toEqual({ enabled: false, open: 0, icon: false });
});

test('choisir un bot ne coupe rien, une page chargée en direct si', async ({ page }) => {
  await open(page, { fen: FORK });
  await button(page).click();
  await expect(hint(page)).toContainText('cavalier en d5');
  await fake(page, 'go', '/play/computer/Wendy-BOT');
  await page.waitForTimeout(700);
  await expect(hint(page)).toContainText('cavalier en d5');
  expect((await sidePanel(page)).enabled).toBe(true);

  // Vraie navigation dans le même onglet : le panneau ne doit pas survivre.
  await page.goto(LIVE);
  await expect(waiting(page)).toBeVisible();
  await expect.poll(() => sidePanel(page)).toEqual({ enabled: false, open: 0, icon: false });
  expect((await spy(page)).reads).toBe(0);

  // Retour contre un bot : le panneau encore ouvert se reconnecte seul.
  await page.goto(BOT);
  await expect(status(page)).toHaveText('À toi de jouer.');
});

test('panneau fermé : flèche retirée, aucun calcul, et l’onglet revient', async ({ page }) => {
  await open(page, { fen: SCHOLAR[4], playingAs: 2, flipped: true });
  await button(page).click();
  await expect(drawing(page)).toBeVisible({ timeout: 10000 });
  const [worker] = page.context().serviceWorkers();
  await page.panel.close();
  await expect(drawing(page)).toBeHidden();
  await expect(page.getByRole('button', { name: 'Ouvrir chess-coach' })).toBeVisible();

  await worker.evaluate(() => {
    globalThis.asked = [];
    chrome.runtime.onMessage.addListener((m) => { globalThis.asked.push(m.type); return false; });
  });
  await fake(page, 'set', { fen: SCHOLAR[5] });
  await page.waitForTimeout(1500);
  expect(await worker.evaluate(() => globalThis.asked)).toEqual([]);

  // Rouvert : la gaffe jouée entre-temps est rattrapée.
  await openPanel(page);
  await expect(alert(page)).toContainText('Gaffe : 3… Cf6');
});

// --- Ouvertures ---

const opening = (page) => ui(page, '#opening');
const ITALIAN = [
  'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1',
  'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2',
  'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2',
  'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3',
  'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3',
  'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4',
  'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N1P/PPPP1PP1/RNBQK2R b KQkq - 0 4',
];

test('ouverture : nom, idée, et théorie seulement à mon tour', async ({ page }) => {
  await open(page);
  await expect(status(page)).toHaveText('À toi de jouer.');
  await expect(opening(page)).toBeHidden();
  await playThrough(page, ITALIAN.slice(0, 4), 1);
  await expect(opening(page)).toContainText('Ouverture du cavalier roi, défense classique C44');
  // Fermée par défaut : aucun coup n'est montré sans le demander.
  await expect(opening(page).locator('p').first()).toBeHidden();
  await opening(page).locator('summary').click();
  await expect(opening(page).locator('p').first()).toBeVisible();
  await expect(opening(page).locator('p').first()).toContainText('Blancs :');
  await expect(opening(page)).toContainText(/Coups de théorie : .*Fc4 \(Partie italienne\)/);
  await page.panel.screenshot({ path: path('../captures/ouverture.png') });

  await playThrough(page, ITALIAN.slice(4, 5), 1);
  await expect(opening(page)).toContainText('Partie italienne C50');
  await expect(opening(page)).not.toContainText('Coups de théorie');
  await playThrough(page, ITALIAN.slice(5), 1);
  await expect(opening(page)).toContainText('Tu as quitté la théorie avec 4. h3.');
  await expect(alert(page)).toBeHidden();

  // Le choix d'ouvrir la section est retenu.
  await page.reload();
  await expect(status(page)).toHaveText('À toi de jouer.');
  await fake(page, 'set', { fen: ITALIAN[0] });
  await expect(opening(page).locator('p').first()).toBeVisible();
});

test('ouverture : joueur noir, et liste de coups en cours de partie', async ({ page }) => {
  await page.goto(COMPUTER);
  const node = (san, figurine = '') =>
    `<div class="node">${figurine && `<span data-figurine="${figurine}"></span>`}${san}</div>`;
  await fake(page, 'moves', node('e4') + node('e5') + node('f3', 'N') + node('c6', 'N') + node('a4'));
  await fake(page, 'set', {
    fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/P3P3/5N2/1PPP1PPP/RNBQKB1R b KQkq a3 0 3', playingAs: 2, flipped: true,
  });
  await openPanel(page);
  // Position hors du livre : le nom vient des coups joués avant l'arrivée de l'extension.
  await expect(opening(page)).toContainText('défense classique C44');
  await opening(page).locator('summary').click();
  await expect(opening(page).locator('p').first()).toContainText('Noirs :');
  await expect(opening(page)).toContainText('L’ordinateur a quitté la théorie avec 3. a4.');
});

test('indice 3 : signale un coup de théorie', async ({ page }) => {
  await open(page, { fen: 'rnbqkbnr/pp1ppppp/2p5/8/3PP3/8/PPP2PPP/RNBQKBNR b KQkq - 0 2', playingAs: 2 });
  for (const label of ['Indice 1 : la pièce', 'Indice 2 : le coup', 'Indice 3 : pourquoi']) {
    await expect(button(page)).toHaveText(label, { timeout: 10000 });
    await button(page).click();
  }
  await expect(hint(page)).toContainText('Suite prévue', { timeout: 10000 });
  const text = await hint(page).innerText();
  if (text.includes('Coup conseillé : d5')) {
    expect(text).toContain('C’est un coup de théorie : Caro-Kann, variante normale.');
  } else {
    expect(text).not.toContain('théorie');
  }
});
