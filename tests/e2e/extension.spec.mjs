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
      // Sans transition : les captures et les positions sont celles de l'état final.
      reducedMotion: 'reduce',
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

const LABELS = ['Indice 1 : l’idée', 'Indice 2 : la pièce', 'Indice 3 : le coup', 'Indice 4 : pourquoi', 'Tout est affiché'];

/** Demande les indices un à un, de `from` (déjà affiché) à `to`, et attend le dernier. */
async function ask(page, to, from = 0) {
  for (let level = from; level < to; level++) {
    await expect(button(page)).toHaveText(LABELS[level], { timeout: 15000 });
    await button(page).click();
  }
  await expect(button(page)).toHaveText(LABELS[to], { timeout: 15000 });
}

async function toggleSettings(page, open) {
  if ((await ui(page, '#settings').isVisible()) !== open) await ui(page, '#open-settings').click();
}

/** Coups vus à l'avance. À 10, une position riche occupe le moteur plus d'une seconde. */
async function lookAhead(page, moves) {
  await toggleSettings(page, true);
  await ui(page, 'input[name=ahead]').fill(String(moves));
  await toggleSettings(page, false);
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
    const circle = root.querySelector('svg.board > circle');
    if (circle) return { from: under(+circle.getAttribute('cx'), +circle.getAttribute('cy')) };
    const best = root.querySelector('.arrow:not(.alternative):not(.threat)');
    if (!best) return null;
    const line = best.querySelector('polyline');
    const point = (node, i) => under(...node.getAttribute('points').split(' ').at(i).split(',').map(Number));
    return { from: point(line, 0), to: point(best.querySelector('polygon'), 0) };
  });
}

test('indices graduels : idée, pièce, coup, puis explication', async ({ page }) => {
  await open(page, { fen: FORK });
  await expect(status(page)).toHaveText('À toi de jouer.');
  await expect(hint(page)).toBeEmpty();

  await ask(page, 1);
  await expect(hint(page)).toContainText('Il y a une tactique à trouver.');
  await expect(hint(page)).not.toContainText(/cavalier|d5|e7/);
  // L'idée ne montre rien sur l'échiquier.
  await expect(drawing(page)).toBeHidden();

  await ask(page, 2, 1);
  await expect(hint(page)).toContainText('Pièce à jouer : cavalier en d5.');
  await expect(hint(page)).not.toContainText('Ce7');
  await expect.poll(() => arrowSquares(page)).toEqual({ from: 'd5' });

  await ask(page, 3, 2);
  await expect(hint(page)).toContainText('Coup conseillé : Ce7+');
  await expect.poll(() => arrowSquares(page)).toEqual({ from: 'd5', to: 'e7' });

  await ask(page, 4, 3);
  await expect(hint(page)).toContainText('Fourchette du cavalier');
  await expect(hint(page)).toContainText('Suite prévue : Ce7+');
  await expect(button(page)).toBeDisabled();
  mkdirSync(path('../captures'), { recursive: true });
  await page.screenshot({ path: path('../captures/indices-blancs.png') });
  await page.panel.screenshot({ path: path('../captures/panneau.png') });
});

/** Points du trait de la flèche, en cases depuis le coin haut gauche. */
const shaft = (page) => page.evaluate(() => document.querySelector('#chess-coach').shadowRoot
  .querySelector('.arrow:not(.alternative):not(.threat) polyline')?.getAttribute('points').split(' ').map((p) => p.split(',').map(Number)) ?? []);

test('flèche en L pour un cavalier, droite pour le reste', async ({ page }) => {
  await open(page, { fen: FORK });
  await ask(page, 3);
  await expect.poll(() => arrowSquares(page)).toEqual({ from: 'd5', to: 'e7' });
  // De d5 (3,5 ; 3,5) : deux cases vers le haut, puis une vers la droite.
  const [start, corner, end] = await shaft(page);
  expect(corner).toEqual([3.5, 1.5]);
  expect(start[0]).toBe(3.5);
  expect(end[1]).toBe(1.5);

  await fake(page, 'set', { fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1' });
  await expect(hint(page)).toBeEmpty();
  await ask(page, 3);
  await expect(hint(page)).toContainText('Td8#');
  await expect.poll(async () => (await shaft(page)).length).toBe(2);
});

test('avec les noirs, échiquier retourné', async ({ page }) => {
  await open(page, { fen: BLACK_WINS_ROOK, playingAs: 2, flipped: true });
  await expect(status(page)).toHaveText('À toi de jouer.');
  await ask(page, 3);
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
  await ask(page, 3);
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

test('coup joué pendant le calcul : la flèche d’avant disparaît aussitôt', async ({ page }) => {
  await open(page, { fen: AFTER_E4, playingAs: 2, flipped: true }, 10);
  await toggleSettings(page, true);
  await ui(page, 'input[name=alwaysArrow]').check();
  await toggleSettings(page, false);
  // Le conseil arrive avant la fin du calcul : en pointillés, il est annoncé comme provisoire.
  await expect(page.locator('#chess-coach .arrow.draft')).toBeVisible();
  await expect(hint(page)).toContainText('Le conseil peut encore changer.');

  // Le joueur n'attend pas, l'ordinateur répond aussitôt, et l'échiquier continue de bouger.
  const stale = await page.evaluate(async () => {
    const root = document.querySelector('#chess-coach').shadowRoot;
    window.fake.set({ fen: 'rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2' });
    window.fake.set({ fen: 'rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2' });
    let seen = 0;
    for (let i = 0; i < 8; i++) {
      await new Promise(requestAnimationFrame);
      if (root.querySelector('.arrow')) seen++;
      document.querySelector('.piece').classList.toggle('hover');
    }
    window.agitation = setInterval(() => document.querySelector('.piece').classList.toggle('hover'), 40);
    return seen;
  });
  expect(stale).toBe(0);
  // L'agitation ne bloque pas la lecture. Pour les noirs, c5 est déjà joué : jamais e5 ni e6 d'avant.
  await expect(hint(page)).toContainText(/Coup conseillé : (d6|Cc6|e6|Cf6|g6|a6)/, { timeout: 3000 });
  await page.evaluate(() => clearInterval(window.agitation));
});

/** La pièce `selector` de la page est encadrée, et la flèche a disparu. */
async function expectFramed(page, selector) {
  const choice = page.locator('#chess-coach .choice');
  await expect(choice).toBeVisible();
  await expect(page.locator('#chess-coach .arrow')).toHaveCount(0);
  const middle = ({ x, y, width, height }) => [x + width / 2, y + height / 2];
  const [a, b] = [middle(await choice.boundingBox()), middle(await page.locator(selector).boundingBox())];
  expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(3);
}

test('promotion : la pièce à choisir est dite, et reste affichée pendant le choix', async ({ page }) => {
  await open(page, { fen: '8/2P5/8/8/6k1/8/8/K7 w - - 0 1' });
  await ask(page, 3);
  await expect(hint(page)).toContainText('Promotion : choisis la dame.');
  await expect.poll(() => arrowSquares(page)).toEqual({ from: 'c7', to: 'c8' });
  await expect(page.locator('#chess-coach .promotion')).toHaveCount(0);
  // Menu ouvert : le pion est déjà en c8 à l'écran, mais la partie n'a pas changé.
  await fake(page, 'promote', '37', '38', 'w');
  await page.waitForTimeout(900);
  await expect(hint(page)).toContainText('Promotion : choisis la dame.');
  await expectFramed(page, '.promotion-piece.wq');
  await page.screenshot({ path: path('../captures/promotion.png') });
  // Pièce choisie : le conseil est passé.
  await fake(page, 'set', { fen: '2Q5/8/8/8/6k1/8/8/K7 b - - 0 1' });
  await expect(hint(page)).toBeEmpty();
  await expect(drawing(page)).toBeHidden();
});

test('sous-promotion : la pièce indiquée n’est pas toujours la dame', async ({ page }) => {
  // g8=C+ attaque le roi et la dame.
  await open(page, { fen: '8/4k1P1/7q/8/8/P7/8/K7 w - - 0 1' });
  await ask(page, 4);
  await expect(hint(page)).toContainText('Coup conseillé : g8=C+');
  await expect(hint(page)).toContainText('Promotion : choisis le cavalier.');
  await expect(hint(page)).toContainText('Promeut le pion en cavalier plutôt qu\'en dame.');
  await fake(page, 'promote', '77', '78', 'w');
  await expectFramed(page, '.promotion-piece.wn');
  await page.screenshot({ path: path('../captures/sous-promotion.png') });
});

for (const flipped of [false, true]) {
  test(`promotion des noirs, échiquier ${flipped ? 'retourné' : 'normal'}, menu sans classes connues`, async ({ page }) => {
    await open(page, { fen: '8/8/8/8/8/7K/5kp1/8 b - - 0 1', playingAs: 2, flipped });
    await ask(page, 3);
    await expect(hint(page)).toContainText('Promotion : choisis la dame.');
    await fake(page, 'promote', '72', '71', 'b', false);
    await expectFramed(page, '[data-piece=q]');
  });
}

test('promotion : menu ouvert sur une autre case, rien n’y est encadré', async ({ page }) => {
  // c8=D est conseillé, ou cxb8=D : le menu est ouvert sur l'autre case.
  await open(page, { fen: '1n6/2P5/8/8/6k1/8/8/K7 w - - 0 1' });
  await ask(page, 3);
  await expect(hint(page)).toContainText('Promotion : choisis la dame.');
  const { to } = await arrowSquares(page);
  await fake(page, 'promote', '37', to === 'c8' ? '28' : '38', 'w');
  await page.waitForTimeout(900);
  await expect(page.locator('#chess-coach .choice')).toHaveCount(0);
  await expect(page.locator('#chess-coach .arrow:not(.alternative)')).toBeVisible();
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
  await ask(page, 2);
  await expect(hint(page)).toContainText('cavalier en d5');
});

test('un nouveau coup efface la flèche', async ({ page }) => {
  await open(page, { fen: FORK });
  await ask(page, 3);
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
  await toggleSettings(page, true);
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
  await ask(page, 3);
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
  await ask(page, 4);
  const { input, calls } = await spy(page);
  expect(input).toEqual([]);
  expect(calls).toEqual([]);
  const outside = context.requests.filter((u) => !u.startsWith('chrome-extension://') && u !== COMPUTER);
  expect(outside).toEqual([]);
});

test('la flèche laisse passer les clics vers l’échiquier', async ({ page }) => {
  await open(page, { fen: FORK });
  await ask(page, 3);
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
  await ask(page, 2);
  await expect(hint(page)).toContainText('Pièce à jouer');

  // Liste illisible : on le dit, et le conseil reste possible à la demande.
  await fake(page, 'moves', ply('???'));
  await fake(page, 'set', {});
  await expect(status(page)).toContainText('Position incertaine');
  await ask(page, 2);
  await expect(hint(page)).toContainText('Pièce à jouer');
});

test('en mode repli, un simple survol n’annule pas le calcul', async ({ page }) => {
  await open(page, { fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2' }, 10);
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
  await ask(page, 2, 1);
  await expect(hint(page)).toContainText('Pièce à jouer');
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
  await ask(page, 2);
  await expect(hint(page)).toContainText('Pièce à jouer');
  expect(await worker.evaluate(() => globalThis.seen)).toEqual([START, AFTER_E4]);
});

test('survit à l’arrêt du service worker', async ({ page, context }) => {
  await open(page, { fen: FORK });
  await ask(page, 2);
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
  await ask(page, 2);
  await expect(hint(page)).toContainText('cavalier en c5');
});

test('recrée le document hors écran après sa fermeture', async ({ page, context }) => {
  await open(page, { fen: FORK });
  await ask(page, 2);
  await expect(hint(page)).toContainText('cavalier en d5');
  const [worker] = context.serviceWorkers();
  await worker.evaluate(() => chrome.offscreen.closeDocument());
  expect(await worker.evaluate(() => chrome.offscreen.hasDocument())).toBe(false);

  await fake(page, 'set', { fen: BLACK_WINS_ROOK, playingAs: 2 });
  await expect(hint(page)).toBeEmpty();
  await ask(page, 2);
  await expect(hint(page)).toContainText('cavalier en c5');
});

// --- Alerte gaffe et bilan ---

const alert = (page) => ui(page, '#alert');
const review = (page) => ui(page, '#page');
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

  await toggleSettings(page, true);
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
  await page.waitForTimeout(300);
  await ask(page, 2);
  await expect(hint(page)).toContainText('Pièce à jouer');
  await expect(alert(page)).toContainText('Gaffe : 2. g4');
  await expect(hint(page)).toContainText('Pièce à jouer');
});

test('bilan : la pire erreur, le meilleur coup et la raison', async ({ page }) => {
  await open(page, { fen: SCHOLAR[0], playingAs: 2, flipped: true });
  await expect(status(page)).toHaveText('À toi de jouer.');
  await playThrough(page, SCHOLAR.slice(1), 2);
  await reviewButton(page).click();
  // Vue d'ensemble : l'ouverture, et qui a quitté la théorie.
  await expect(review(page)).toContainText('Ouverture : Attaque Parham (C20)', { timeout: 15000 });
  await expect(review(page)).toContainText('L’ordinateur a quitté la théorie avec 2. Dh5.');
  await expect(review(page)).toContainText('Le livre propose : Cf3');
  await expect(review(page)).toContainText('3 coups (dont 1 de théorie) : 1 gaffe');
  await expect(ui(page, '.mini .arrow')).toHaveCount(2);
  // Tous les coups des deux camps, avec leur qualité, et la courbe.
  await expect(ui(page, '#page .move')).toHaveText(['…', 'e5', 'Dh5', 'Cc6', 'Fc4', 'Cf6??', 'Dxf7#']);
  await expect(ui(page, '.chart .dot.gaffe')).toHaveCount(1);
  await expect(page.panel.getByRole('button', { name: 'Retour à la partie' })).toBeInViewport({ ratio: 1 });
  // Précision des deux camps, et la gaffe comptée du bon côté.
  await expect(ui(page, '.accuracy b')).toHaveText([/^\d+,\d$/, /^\d+,\d$/]);
  await expect(ui(page, '.count.gaffe')).toHaveText(['1', '0']);
  await page.panel.screenshot({ path: path('../captures/bilan-ouverture.png') });

  await page.panel.getByRole('button', { name: 'Faute suivante' }).click();
  await expect(review(page)).toContainText('3… Cf6 : gaffe');
  await expect(review(page)).toContainText('En cause : mat laissé à l’adversaire.');
  await expect(review(page)).toContainText('Puni par : Dxf7#');
  await expect(review(page)).toContainText(/Mieux : (g6|De7|Df6)/);
  await expect(review(page)).not.toContainText('Recherche de la raison', { timeout: 10000 });
  await expect(ui(page, '.mini > path')).toHaveCount(32);
  await expect(ui(page, '.mini .arrow')).toHaveCount(2);
  await expect(ui(page, '.mini > text')).toHaveCount(16);
  await page.panel.screenshot({ path: path('../captures/bilan.png') });
  // Dans une fenêtre de 760 px, la raison du meilleur coup se lit sans défiler.
  const reason = ui(page, '#page .lines p').filter({ hasText: /^Mieux/ }).locator('+ p');
  await expect(reason).toBeInViewport({ ratio: 1 });
  const [low, foot] = [await reason.boundingBox(), await ui(page, '.foot').boundingBox()];
  expect(low.y + low.height).toBeLessThanOrEqual(foot.y);
  await expect(page.panel.getByRole('button', { name: 'Faute suivante' })).toBeDisabled();

  // Un coup se choisit dans la liste, au clavier, ou sur la courbe.
  await ui(page, '#page .move').nth(3).click();
  await expect(ui(page, '#page .title')).toHaveText(/2… Cc6 : (meilleur|excellent|bon) coup/);
  await page.panel.keyboard.press('ArrowRight');
  await expect(ui(page, '#page .title')).toContainText('3. Fc4');
  const chart = await ui(page, '.chart').boundingBox();
  await page.panel.mouse.move(chart.x + chart.width * 0.74, chart.y + 20);
  await expect(ui(page, '.chart .tip')).toContainText('après 3… Cf6');
  await page.panel.mouse.click(chart.x + chart.width * 0.74, chart.y + 20);
  await expect(ui(page, '#page .title')).toHaveText('3… Cf6 : gaffe');

  await page.panel.getByRole('button', { name: 'Retour à la partie' }).click();
  await expect(review(page)).toBeHidden();
  await expect(reviewButton(page)).toBeEnabled();
});

const node = ([figurine, san]) =>
  `<div class="node">${figurine && `<span data-figurine="${figurine}"></span>`}${san}</div>`;
const SCHOLAR_LIST = [['', 'e4'], ['', 'e5'], ['Q', 'h5'], ['N', 'c6'], ['B', 'c4'], ['N', 'f6'], ['Q', 'xf7#']]
  .map(node).join('');

/** Partie finie, perdue par une seule gaffe, avec son bilan ouvert. */
async function openLostGame(page) {
  await page.goto(BOT);
  await fake(page, 'moves', SCHOLAR_LIST);
  await fake(page, 'set', { fen: SCHOLAR[6], playingAs: 2, flipped: true });
  await openPanel(page);
  await expect(status(page)).toHaveText('Partie terminée.');
  await reviewButton(page).click();
  await expect(review(page)).toContainText('1 gaffe', { timeout: 15000 });
}

test('bilan : retrouve les coups joués avant l’ouverture du panneau', async ({ page }) => {
  await openLostGame(page);
  await expect(review(page)).toContainText('3 coups (dont 1 de théorie) : 1 gaffe');
  await page.panel.getByRole('button', { name: 'Faute suivante' }).click();
  await expect(review(page)).toContainText('3… Cf6 : gaffe');
});

test('bilan d’une vraie partie : la raison du meilleur coup se lit sans défiler', async ({ page }) => {
  test.setTimeout(60_000);
  // Partie de l'Opéra, Morphy, 1858.
  const sans = ('e4 e5 Nf3 d6 d4 Bg4 dxe5 Bxf3 Qxf3 dxe5 Bc4 Nf6 Qb3 Qe7 Nc3 c6 Bg5 b5 Nxb5 cxb5 Bxb5+ Nbd7 '
    + 'O-O-O Rd8 Rxd7 Rxd7 Rd1 Qe6 Bxd7+ Nxd7 Qb8+ Nxb8 Rd8#').split(' ');
  await page.goto(BOT);
  await fake(page, 'moves', sans.map((s) => node(/^[NBRQK]/.test(s) ? [s[0], s.slice(1)] : ['', s])).join(''));
  await fake(page, 'set', { fen: '1n1Rkb1r/p4ppp/4q3/4p1B1/4P3/8/PPP2PPP/2K5 b k - 1 17', playingAs: 2, flipped: true });
  await openPanel(page);
  await toggleSettings(page, true);
  await ui(page, 'select[name=theme]').selectOption('sombre');
  await toggleSettings(page, false);
  await expect(status(page)).toHaveText('Partie terminée.');
  await reviewButton(page).click();
  await expect(review(page)).toContainText('Ouverture : Défense Philidor', { timeout: 40_000 });
  await expect(ui(page, '#page .move')).toHaveCount(33);
  // Morphy, l'adversaire ici, gagne par des sacrifices.
  await expect(ui(page, '.count.brillant').first()).toHaveText('0');
  await expect(ui(page, '.count.brillant').last()).toHaveText(/^[1-9]$/);
  await page.panel.screenshot({ path: path('../captures/bilan-ensemble.png') });
  await page.panel.getByRole('button', { name: 'Faute suivante' }).click();
  await expect(review(page)).not.toContainText('Recherche de la raison', { timeout: 10_000 });
  await page.panel.screenshot({ path: path('../captures/bilan-long.png') });
  await expect(ui(page, '#page [aria-current]')).toBeInViewport({ ratio: 1 });
  // Les raisons trouvées dépendent de la vitesse de la machine : on impose deux raisons de deux lignes.
  await page.panel.evaluate((reasons) => {
    const lines = document.querySelector('#page > .lines');
    for (const p of [...lines.children].slice(1, -1)) p.remove();
    for (const reason of reasons) {
      const p = lines.firstElementChild.cloneNode();
      p.textContent = reason;
      lines.insertBefore(p, lines.lastElementChild);
    }
  }, [
    'Fourchette du cavalier : attaque le roi en g8 et la dame en c8.',
    'Pare une menace de mat : sinon Dxf7#, et protège la tour en d8.',
  ]);
  const text = await ui(page, '#page > .lines p').filter({ hasNotText: /^Suite/ }).last().boundingBox();
  const foot = await ui(page, '.foot').boundingBox();
  expect(text.y + text.height).toBeLessThanOrEqual(foot.y);
});

test('export PGN', async ({ page }) => {
  await openLostGame(page);
  const [file] = await Promise.all([
    page.panel.waitForEvent('download'),
    page.panel.getByRole('button', { name: 'PGN' }).click(),
  ]);
  expect(file.suggestedFilename()).toMatch(/^\d{4}-\d\d-\d\d-Wendy-BOT\.pgn$/);
  const pgn = readFileSync(await file.path(), 'utf8');
  expect(pgn).toContain('[White "Wendy-BOT"]');
  expect(pgn).toContain('[Result "1-0"]');
  expect(pgn.replace(/\s+/g, ' ')).toMatch(/1\. e4 e5 2\. Qh5 Nc6 3\. Bc4 Nf6 \$4 \{Mieux : .*\} 4\. Qxf7# 1-0/);
});

// --- Exercices et historique ---

/** Joue un coup sur l'échiquier du panneau, par deux clics. Joueur noir : échiquier retourné. */
async function playOnPanel(page, from, to, flipped = true) {
  const box = await ui(page, '.play').boundingBox();
  for (const square of [from, to]) {
    const [file, rank] = [square.charCodeAt(0) - 97, Number(square[1]) - 1];
    const [col, row] = flipped ? [7 - file, rank] : [file, 7 - rank];
    await page.panel.mouse.click(box.x + ((col + 0.5) / 8) * box.width, box.y + ((row + 0.5) / 8) * box.height);
  }
}

test('rejouer ses erreurs : essai raté, bon coup, puis explication', async ({ page }) => {
  await openLostGame(page);
  await page.panel.getByRole('button', { name: 'Rejouer mes erreurs' }).click();
  await expect(review(page)).toContainText('Tu avais joué Cf6. Trouve mieux.');
  // La réponse n'est pas donnée d'avance.
  await expect(review(page)).not.toContainText('Mieux');
  await page.panel.screenshot({ path: path('../captures/exercice.png') });

  await playOnPanel(page, 'a7', 'a6');
  await expect(review(page)).toContainText('a6 ne suffit pas', { timeout: 10000 });
  await expect(review(page)).toContainText('Réponse : Dxf7#.');
  await playOnPanel(page, 'g7', 'g6');
  await expect(review(page)).toContainText(/g6 : (c’est le meilleur coup|bon coup aussi)\./, { timeout: 10000 });
  await expect(review(page)).toContainText('Mieux :');
  await expect(review(page)).not.toContainText('Recherche de la raison', { timeout: 10000 });
  await page.panel.getByRole('button', { name: 'Terminer' }).click();
  await expect(review(page)).toContainText('3 coups (dont 1 de théorie) : 1 gaffe');
});

test('historique : partie gardée, revue, rejouée, puis effacée', async ({ page }) => {
  await openLostGame(page);
  // Autre page, donc autre session : seul le stockage local relie les deux.
  await page.goto(COMPUTER);
  await expect(status(page)).toHaveText('À toi de jouer.');
  await ui(page, '#open-history').click();
  await expect(review(page)).toContainText('1 partie. Coups jugés : 3.');
  await expect(ui(page, '.game')).toContainText('Wendy-BOT : perdue');
  await expect(ui(page, '.game')).toContainText('Attaque Parham, avec les noirs');
  await expect(ui(page, '.bars')).toContainText('mat laissé à l’adversaire');
  await page.panel.screenshot({ path: path('../captures/historique.png') });

  await ui(page, '.game').click();
  await expect(review(page)).toContainText('3 coups (dont 1 de théorie) : 1 gaffe');
  await page.panel.getByRole('button', { name: 'Retour à l’historique' }).click();

  // Trouvée du premier coup : elle ne revient plus.
  await page.panel.getByRole('button', { name: 'Rejouer mes anciennes erreurs' }).click();
  await playOnPanel(page, 'g7', 'g6');
  await expect(review(page)).toContainText(/g6 : (c’est|bon)/, { timeout: 10000 });
  await page.panel.getByRole('button', { name: 'Terminer' }).click();
  await expect(page.panel.getByRole('button', { name: 'Rejouer mes anciennes erreurs' })).toBeDisabled();

  await page.panel.getByRole('button', { name: 'Effacer tout l’historique' }).click();
  await expect(ui(page, '.game')).toHaveCount(1);
  await page.panel.getByRole('button', { name: 'Cliquer encore pour tout effacer' }).click();
  await expect(review(page)).toContainText('Aucune partie enregistrée');
  const [worker] = page.context().serviceWorkers();
  const left = await worker.evaluate(async () => Object.keys(await chrome.storage.local.get(null)));
  expect(left.filter((key) => key.startsWith('partie'))).toEqual([]);
});

test('entraînement : ouvertures et finales', async ({ page }) => {
  await open(page);
  await ui(page, '#open-training').click();
  await expect(review(page)).toContainText('Rien à revoir');
  await expect(page.panel.getByRole('button', { name: /Revoir mes erreurs/ })).toBeDisabled();
  await page.panel.screenshot({ path: path('../captures/entrainement.png') });

  // Une ouverture, cherchée sans accent, jouée avec les noirs.
  await page.panel.getByRole('button', { name: /^Ouvertures/ }).click();
  await page.panel.getByRole('button', { name: 'Avec les noirs' }).click();
  await expect(page.panel.getByRole('button', { name: 'Avec les noirs' })).toHaveAttribute('aria-pressed', 'true');
  await page.panel.getByRole('searchbox').fill('debut du fou');
  await expect(ui(page, '.game:visible')).toHaveCount(1);
  await page.panel.screenshot({ path: path('../captures/ouvertures.png') });
  await ui(page, '.game:visible').click();
  await expect(review(page)).toContainText('Ligne 1 sur 2, avec les noirs');
  await playOnPanel(page, 'a7', 'a5');
  await expect(review(page)).toContainText('Ce n’est pas le coup du livre. Réessaie.');
  await playOnPanel(page, 'e7', 'e5');
  await expect(review(page)).toContainText('1. e4 e5 2. Fc4');
  await page.panel.getByRole('button', { name: 'Voir le coup' }).click();
  await page.panel.screenshot({ path: path('../captures/ouverture-lecon.png') });
  // Échap remonte page par page.
  await page.panel.keyboard.press('Escape');
  await expect(page.panel.getByRole('searchbox')).toHaveValue('debut du fou');
  await page.panel.getByRole('button', { name: 'Retour à l’entraînement' }).click();

  // Une finale : le moteur répond, et le coup se reprend.
  await page.panel.getByRole('button', { name: /^Finales/ }).click();
  await expect(ui(page, '.game')).toHaveCount(12);
  await page.panel.screenshot({ path: path('../captures/finales.png') });
  await page.panel.getByRole('button', { name: /règle du carré/ }).click();
  await playOnPanel(page, 'b5', 'b6', false);
  await expect(review(page)).toContainText('b6, et le moteur répond R', { timeout: 10000 });
  await page.panel.screenshot({ path: path('../captures/finale.png') });
  await page.panel.getByRole('button', { name: 'Reprendre le coup' }).click();
  await expect(review(page)).not.toContainText('le moteur répond');
  // Un temps perdu : le roi noir entre dans le carré.
  await playOnPanel(page, 'a1', 'a2', false);
  await expect(review(page)).toContainText('Le gain t’échappe : c’est certain.', { timeout: 10000 });
  await page.panel.getByRole('button', { name: 'Reprendre le coup' }).click();
  await page.panel.getByRole('button', { name: 'Voir un coup' }).click();
  await expect(review(page)).toContainText('Un bon coup : b6.', { timeout: 10000 });
  await page.panel.getByRole('button', { name: 'Retour aux finales' }).click();
  // Dame donnée : il ne reste que les rois, et l'exercice est manqué.
  await page.panel.getByRole('button', { name: /Mat avec la dame/ }).click();
  await playOnPanel(page, 'd1', 'd4', false);
  await expect(review(page)).toContainText('Il fallait gagner.', { timeout: 10000 });
  await expect(review(page)).toContainText('Pas encore acquis');
  await page.panel.getByRole('button', { name: 'Retour aux finales' }).click();
  await expect(page.panel.getByRole('button', { name: /Mat avec la dame/ })).toContainText('à revoir');
});

test('entraînement : points faibles et import', async ({ page }) => {
  await open(page);
  await page.panel.keyboard.press('t');
  await page.panel.getByRole('button', { name: /^Mes points faibles/ }).click();
  await expect(review(page)).toContainText('Pas encore assez de fautes');
  await page.panel.getByRole('button', { name: 'Retour à l’entraînement' }).click();

  // Un texte refusé reste dans le champ.
  await page.panel.getByRole('button', { name: /^Importer une partie/ }).click();
  const field = page.panel.getByRole('textbox', { name: 'Partie au format PGN' });
  await field.fill('1. e4 e5 *');
  await page.panel.getByRole('radio', { name: 'Les noirs' }).check();
  await page.panel.getByRole('button', { name: 'Faire le bilan' }).click();
  await expect(review(page)).toContainText('Cette partie n’est pas terminée.');
  await expect(field).toHaveValue('1. e4 e5 *');
  await page.panel.screenshot({ path: path('../captures/import.png') });
  await field.fill('[White "Anna"]\n1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0');
  await page.panel.getByRole('button', { name: 'Faire le bilan' }).click();
  await expect(review(page)).toContainText('1 gaffe', { timeout: 15000 });
  await expect(review(page)).toContainText('Anna');
});

test('fin de partie : chess.com change d’adresse, le panneau et le bilan restent', async ({ page }) => {
  await page.goto(BOT);
  await fake(page, 'moves', SCHOLAR_LIST);
  await fake(page, 'set', { fen: SCHOLAR[5], playingAs: 2, flipped: true });
  await openPanel(page);
  await expect(status(page)).toHaveText('Au tour de l’ordinateur.');
  await fake(page, 'set', { fen: SCHOLAR[6] });
  await fake(page, 'go', '/game/computer/3461760900');
  await expect(status(page)).toHaveText('Partie terminée.');
  // Le temps de plusieurs contrôles de l'adresse.
  await page.waitForTimeout(1500);
  await expect(waiting(page)).toBeHidden();
  await reviewButton(page).click();
  await expect(review(page)).toContainText('1 gaffe', { timeout: 15000 });
  await expect(review(page)).toContainText('Wendy-BOT');

  // Rechargée à cette adresse, la même partie est reprise, sans doublon.
  await page.reload();
  await fake(page, 'set', { fen: SCHOLAR[6], playingAs: 2, flipped: true });
  await expect(reviewButton(page)).toBeEnabled();
  await page.waitForTimeout(800);
  const [worker] = page.context().serviceWorkers();
  const games = await worker.evaluate(async () => (await chrome.storage.local.get('parties')).parties);
  expect(games.map((g) => g.bot)).toEqual(['Wendy-BOT']);
});

test('et si ? : essayer un autre coup depuis le bilan', async ({ page }) => {
  await openLostGame(page);
  await page.panel.getByRole('button', { name: 'Faute suivante' }).click();
  await expect(review(page)).not.toContainText('Recherche de la raison', { timeout: 10000 });
  await page.panel.screenshot({ path: path('../captures/bilan-coup.png') });
  await page.panel.getByRole('button', { name: 'Et si ?' }).click();
  await playOnPanel(page, 'g7', 'g6');
  await expect(review(page)).toContainText('g6, et le moteur répond', { timeout: 10000 });
  await page.panel.screenshot({ path: path('../captures/et-si.png') });
  await page.panel.getByRole('button', { name: 'Reprendre le coup' }).click();
  await playOnPanel(page, 'a7', 'a6');
  await expect(review(page)).toContainText('Fin : mat.', { timeout: 10000 });
  await page.panel.getByRole('button', { name: 'Retour au bilan' }).click();
  await expect(review(page)).toContainText('Cf6 : gaffe');
});

test('sauvegarde : fichier téléchargé, historique effacé, puis restauré', async ({ page }) => {
  await openLostGame(page);
  await ui(page, '#open-history').click();
  const downloaded = page.panel.waitForEvent('download');
  await page.panel.getByRole('button', { name: 'Sauvegarder' }).click();
  const download = await downloaded;
  expect(download.suggestedFilename()).toMatch(/^chess-coach-\d{4}-\d{2}-\d{2}\.json$/);
  const file = await download.path();
  await page.panel.getByRole('button', { name: 'Effacer tout l’historique' }).click();
  await page.panel.getByRole('button', { name: 'Cliquer encore pour tout effacer' }).click();
  await expect(review(page)).toContainText('Aucune partie enregistrée');

  const restore = async (content) => {
    const chooser = page.panel.waitForEvent('filechooser');
    await page.panel.getByRole('button', { name: 'Restaurer' }).click();
    await (await chooser).setFiles({ name: 'x.json', mimeType: 'application/json', buffer: content });
  };
  await restore(Buffer.from('{"a":1}'));
  await expect(review(page)).toContainText('pas une sauvegarde de chess-coach');
  await restore(readFileSync(file));
  await expect(review(page)).toContainText('Sauvegarde relue : 1 partie ajoutée.');
  await expect(ui(page, '.game')).toContainText('Wendy-BOT : perdue');
  await page.panel.screenshot({ path: path('../captures/sauvegarde.png') });
  await ui(page, '.game').click();
  await expect(review(page)).toContainText('3 coups (dont 1 de théorie) : 1 gaffe');
});

test('page rechargée : même partie, sans nouveau jugement ni doublon', async ({ page }) => {
  await open(page, { fen: SCHOLAR[0], playingAs: 2, flipped: true });
  await expect(status(page)).toHaveText('À toi de jouer.');
  await playThrough(page, SCHOLAR.slice(1, 6), 2);
  await expect(ui(page, '#moves .mark.gaffe')).toHaveCount(1);
  await page.waitForTimeout(600);
  await page.reload();
  // La fausse page repasse par la position de départ, avec les blancs.
  await expect(ui(page, '#next')).toHaveText(LABELS[0]);
  await fake(page, 'set', { fen: SCHOLAR[6], playingAs: 2, flipped: true });
  await expect(ui(page, '#moves .move')).toHaveText(['…', 'e5', 'Dh5', 'Cc6', 'Fc4', 'Cf6??', 'Dxf7#']);
  await page.waitForTimeout(600);
  const [worker] = page.context().serviceWorkers();
  const games = await worker.evaluate(async () => (await chrome.storage.local.get('parties')).parties);
  expect(games.map((g) => [g.moves, g.result?.fin])).toEqual([[3, 'mat']]);

  // Nouvelle partie qui commence par les mêmes coups : une autre entrée, la première est intacte.
  await playThrough(page, [START, ...SCHOLAR.slice(0, 3)], 2);
  await fake(page, 'set', { fen: 'rnbqkbnr/ppp2ppp/3p4/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR w KQkq - 0 3' });
  await expect(status(page)).toHaveText('Au tour de l’ordinateur.');
  await expect.poll(() => worker.evaluate(async () =>
    (await chrome.storage.local.get('parties')).parties.map((g) => g.result?.fin ?? null))).toEqual([null, 'mat']);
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
  await expect(ui(page, '#effort')).toContainText('moins d’une seconde');

  await lookAhead(page, 5);
  await expect(ui(page, '#ahead-text')).toHaveText('5 coups');
  await ask(page, 1);
  await expect(hint(page)).toContainText('5 coups à l’avance');
  // Autre profondeur : l'ancien conseil s'efface, le suivant la respecte.
  await lookAhead(page, 6);
  await expect(hint(page)).toBeEmpty();
  await ask(page, 1);
  await expect(hint(page)).toContainText('6 coups à l’avance');

  // Les préréglages déplacent le même curseur.
  await toggleSettings(page, true);
  await page.panel.getByRole('radio', { name: 'Rapide' }).check();
  await expect(ui(page, '#ahead-text')).toHaveText('5 coups');
  await expect(ui(page, '#pace input[value="5"]')).toBeChecked();
  await page.panel.screenshot({ path: path('../captures/reglages.png') });

  await page.reload();
  await expect(ui(page, '#ahead-text')).toHaveText('5 coups');
});

test('calcul d’avance : muet, puis indice immédiat', async ({ page, context }) => {
  await open(page, { fen: FORK });
  const [worker] = context.serviceWorkers();
  await worker.evaluate(() => {
    globalThis.asked = [];
    chrome.runtime.onMessage.addListener((m) => { globalThis.asked.push(m.type); return false; });
  });
  await fake(page, 'set', { fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1' });
  await expect.poll(() => worker.evaluate(() => globalThis.asked.filter((t) => t === 'explain').length)).toBe(1);
  await page.waitForTimeout(1500);
  // Rien ne trahit que la réponse est prête.
  await expect(hint(page)).toBeEmpty();
  await expect(drawing(page)).toBeHidden();
  await expect(ui(page, '#score')).toBeEmpty();
  await expect(ui(page, '#progress')).toBeHidden();
  await expect(status(page)).toHaveText('À toi de jouer.');

  await ask(page, 4);
  await expect(hint(page)).toContainText('Td8#');
  expect(await worker.evaluate(() => globalThis.asked.filter((t) => t === 'analyse' || t === 'explain')))
    .toEqual(['analyse', 'explain']);
});

test('« Arrêter » garde ce qui est déjà trouvé', async ({ page }) => {
  await open(page, { fen: COMPLEX }, 10);
  // Condition de l'arrêt sans tuer le moteur : mémoire partagée permise aux pages de l'extension.
  expect(await page.panel.evaluate(() => globalThis.crossOriginIsolated)).toBe(true);
  await button(page).click();
  await expect(ui(page, '#stop')).toBeVisible();
  await expect(ui(page, '#progress small')).toHaveText(/coups vus sur 10|Recherche des raisons…/);
  await ui(page, '#stop').click();
  await ask(page, 2, 1);
  await expect(hint(page)).toContainText('Pièce à jouer');
  await expect(hint(page)).toContainText(/Arrêté à \d+ coups? à l’avance sur 10\./);
  await expect(ui(page, '#stop')).toBeHidden();
  // Le même moteur continue pour la suite.
  await ask(page, 4, 2);
  await expect(hint(page)).toContainText('Suite prévue');
});

test('barre d’évaluation : en option, vue du joueur', async ({ page }) => {
  await open(page, { fen: SCHOLAR[4], playingAs: 2, flipped: true });
  await expect(ui(page, '#bar')).toBeHidden();
  await toggleSettings(page, true);
  await ui(page, 'input[name=bar]').check();
  await expect(ui(page, '#bar b')).toHaveText(/^\d+\s%$/, { timeout: 10000 });
  await toggleSettings(page, false);
  // Mat du berger laissé possible : la barre s'effondre dès que le coup est jugé.
  await fake(page, 'set', { fen: SCHOLAR[5] });
  await expect(ui(page, '#bar b')).toHaveText(/^0\s%$/, { timeout: 10000 });
  await fake(page, 'set', { fen: SCHOLAR[6] });
  await expect(status(page)).toHaveText('Partie terminée.');
  await expect(ui(page, '#bar b')).toHaveText(/^0\s%$/);
});

test('notation et thème', async ({ page }) => {
  await open(page, { fen: FORK });
  await ask(page, 3);
  await toggleSettings(page, true);
  await ui(page, 'select[name=notation]').selectOption('en');
  await expect(hint(page)).toContainText('Coup conseillé : Ne7+');
  await ui(page, 'select[name=notation]').selectOption('figurines');
  await expect(hint(page)).toContainText('♘\uFE0Ee7+');
  const color = () => page.panel.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await ui(page, 'select[name=theme]').selectOption('clair');
  await expect.poll(color).toBe('rgb(250, 248, 244)');
  await page.panel.screenshot({ path: path('../captures/theme-clair.png') });
  await ui(page, 'select[name=theme]').selectOption('sombre');
  await expect.poll(color).toBe('rgb(38, 36, 33)');
});

test('raccourcis clavier du panneau', async ({ page }) => {
  await open(page, { fen: FORK });
  await expect(button(page)).toHaveText(LABELS[0]);
  await page.panel.keyboard.press('i');
  await expect(button(page)).toHaveText(LABELS[1], { timeout: 15000 });
  await page.panel.keyboard.press('h');
  await expect(ui(page, '#page')).toContainText('Historique');
  await page.panel.keyboard.press('Escape');
  await expect(ui(page, '#page')).toBeHidden();
  await page.panel.keyboard.press('r');
  await expect(ui(page, '#settings')).toBeVisible();
  // Dans un champ, une lettre reste une lettre.
  await ui(page, 'select[name=theme]').focus();
  await page.panel.keyboard.press('i');
  await page.waitForTimeout(300);
  await page.panel.keyboard.press('Escape');
  await expect(ui(page, '#settings')).toBeHidden();
  await expect(button(page)).toHaveText(LABELS[1]);
});

// --- Aides : cinq interrupteurs ---

const aid = (page, name) => page.panel.getByRole('switch', { name });
/** Départ et arrivée de chaque flèche d'une sorte, en cases vues à l'écran. */
const arrowsOf = (page, kind) => page.evaluate((name) => [...document.querySelector('#chess-coach').shadowRoot
  .querySelectorAll(`.arrow.${name}`)].map((group) => group.querySelector('polygon').getAttribute('points').split(' ')[0]), kind);

test('les cinq interrupteurs : présents, et retenus après rechargement', async ({ page }) => {
  await open(page, { fen: COMPLEX });
  const names = [
    'Barre d’évaluation', 'Flèches de menaces', 'Flèches de suggestions', 'Commentaires sur les coups', 'Ordinateur',
  ];
  await expect(ui(page, '#aids label')).toHaveText(names);
  for (const name of names) await expect(aid(page, name)).toBeChecked({ checked: name.startsWith('Commentaires') });
  for (const name of names) await aid(page, name).check();
  await page.reload();
  await expect(status(page)).toHaveText('À toi de jouer.');
  for (const name of names) await expect(aid(page, name)).toBeChecked();
});

test('trois coups : le meilleur en trait plein, deux autres en pointillés', async ({ page }) => {
  await open(page, { fen: START });
  await ask(page, 3);
  await expect(hint(page)).toContainText('Autres bons coups : ', { timeout: 10000 });
  await expect.poll(() => arrowsOf(page, 'alternative').then((list) => list.length)).toBe(2);
  const [solid, dashed] = await page.evaluate(() => {
    const root = document.querySelector('#chess-coach').shadowRoot;
    const dashes = (selector) => [...root.querySelectorAll(`${selector} polyline`)].map((l) => l.hasAttribute('stroke-dasharray'));
    return [dashes('.arrow:not(.alternative)'), dashes('.arrow.alternative')];
  });
  expect(solid).toEqual([false]);
  expect(dashed).toEqual([true, true]);
});

test('trois coups : une gaffe n’est jamais proposée', async ({ page }) => {
  // Seule la fourchette Ce7+ gagne : tout autre coup perd contre la dame.
  await open(page, { fen: FORK });
  await ask(page, 3);
  await expect(hint(page)).toContainText('Aucun autre coup ne tient la comparaison.', { timeout: 10000 });
  expect(await arrowsOf(page, 'alternative')).toEqual([]);
});

test('menaces : prise adverse en rouge, seulement à mon tour, et effacée si on la coupe', async ({ page }) => {
  // La tour d8 attaque le cavalier d4, que rien ne défend.
  await open(page, { fen: '3r2k1/8/8/8/3N4/8/P7/6K1 w - - 0 1' });
  await expect(drawing(page)).toBeHidden();
  await aid(page, 'Flèches de menaces').check();
  // Pointe en d4 : quatrième colonne, cinquième rangée depuis le haut.
  await expect.poll(() => arrowsOf(page, 'threat')).toEqual(['3.5,4.5']);
  await fake(page, 'set', { fen: '3r2k1/8/8/8/8/5N2/P7/6K1 b - - 1 1' });
  await expect.poll(() => arrowsOf(page, 'threat')).toEqual([]);
  await fake(page, 'set', { fen: '6k1/8/8/8/3r4/5N2/P7/6K1 w - - 2 2' });
  await expect(status(page)).toHaveText('À toi de jouer.');
  await page.waitForTimeout(500);
  expect(await arrowsOf(page, 'threat')).toEqual([]);
  await fake(page, 'set', { fen: '3r2k1/8/8/8/3N4/8/P7/6K1 w - - 4 3' });
  await expect.poll(() => arrowsOf(page, 'threat')).toHaveLength(1);
  await aid(page, 'Flèches de menaces').uncheck();
  await expect(drawing(page)).toBeHidden();
});

test('ordinateur : trois lignes de calcul, puis rien une fois coupé', async ({ page }) => {
  await open(page, { fen: COMPLEX }, 7);
  await aid(page, 'Ordinateur').check();
  await expect(ui(page, '.variation')).toHaveCount(3, { timeout: 15000 });
  await expect(ui(page, '#engine .head')).toContainText('profondeur 14');
  await expect(ui(page, '.variation b').first()).toHaveText(/^[+−]?\d+,\d\d$/);
  await aid(page, 'Flèches de menaces').check();
  await aid(page, 'Flèches de suggestions').check();
  await aid(page, 'Barre d’évaluation').check();
  // Le premier calcul préfère dxe6 ; le second voit que Fxa6 est meilleur, et il passe devant.
  await expect(hint(page)).toContainText('Coup conseillé : Fxa6');
  await page.waitForTimeout(600);
  await page.screenshot({ path: path('../captures/fleches.png') });
  await page.panel.screenshot({ path: path('../captures/aides.png') });
  await aid(page, 'Ordinateur').uncheck();
  await expect(ui(page, '#engine')).toBeHidden();
});

test('commentaire après un bon coup, sans donner de meilleur coup', async ({ page }) => {
  await open(page, { fen: SCHOLAR[2], playingAs: 2, flipped: true });
  await expect(status(page)).toHaveText('À toi de jouer.');
  await fake(page, 'set', { fen: SCHOLAR[3] });
  await expect(ui(page, '#comment')).toHaveText(/^2… Cc6 : (meilleur|excellent|bon) coup$/, { timeout: 10000 });
  await expect(alert(page)).toBeHidden();
  await aid(page, 'Commentaires sur les coups').uncheck();
  await expect(ui(page, '#comment')).toBeHidden();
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
  await ask(page, 2);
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
  await ask(page, 2);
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

test('indice 4 : signale un coup de théorie', async ({ page }) => {
  await open(page, { fen: 'rnbqkbnr/pp1ppppp/2p5/8/3PP3/8/PPP2PPP/RNBQKBNR b KQkq - 0 2', playingAs: 2 });
  await ask(page, 4);
  await expect(hint(page)).toContainText('Suite prévue', { timeout: 10000 });
  const text = await hint(page).innerText();
  if (text.includes('Coup conseillé : d5')) {
    expect(text).toContain('C’est un coup de théorie : Caro-Kann, variante normale.');
  } else {
    expect(text).not.toContain('théorie');
  }
});

// --- Chess960 et positions choisies par le joueur ---

/** Départ relevé sur chess.com, en Chess960. */
const RANDOM_START = 'qbnnrkbr/pppppppp/8/8/8/8/PPPPPPPP/QBNNRKBR w HEhe - 0 1';
/** Départ relevé sur chess.com, dans une position choisie. */
const CHOSEN_START = 'rn2kbnr/pp2pppp/1q6/2p1b3/5p2/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const CHOSEN_LATER = 'rn2kbnr/pp2pppp/1q6/2p5/5p2/5N2/PBPPPPPP/RN1QKB1R b KQkq - 0 2';

test('Chess960 : conseil dès le départ', async ({ page }) => {
  await open(page, { fen: RANDOM_START, start: RANDOM_START });
  await expect(status(page)).toHaveText('À toi de jouer.');
  await ask(page, 4);
  await expect(hint(page)).toContainText('Coup conseillé');
  await expect(hint(page)).toContainText('Suite prévue');
});

test('Chess960 : roque montré du roi vers sa tour', async ({ page }) => {
  // Le roi et la tour échangent leurs cases, et c'est mat.
  const fen = '5kr1/6p1/8/4R3/8/8/8/5KR1 w G - 0 1';
  await open(page, { fen, start: fen });
  await ask(page, 3);
  await expect(hint(page)).toContainText('Coup conseillé : O-O#');
  await expect(hint(page)).toContainText('Roque avec la tour en g1.');
  await expect.poll(() => arrowSquares(page)).toEqual({ from: 'f1', to: 'g1' });
  await page.screenshot({ path: path('../captures/roque-960.png') });
});

test('position choisie : coups retrouvés depuis le vrai départ, et bilan', async ({ page }) => {
  await page.goto(COMPUTER);
  await fake(page, 'moves', [['N', 'f3'], ['B', 'xb2'], ['B', 'xb2']].map(node).join(''));
  await fake(page, 'set', { fen: CHOSEN_LATER, start: CHOSEN_START, playingAs: 2, flipped: true });
  await openPanel(page);
  await expect(status(page)).toHaveText('À toi de jouer.');
  await reviewButton(page).click();
  await expect(ui(page, '#page .move')).toHaveText(['Cf3', /^Fxb2/, 'Fxb2'], { timeout: 15000 });
});

test('autre départ : une autre partie, même si ses numéros de coups suivent', async ({ page }) => {
  await open(page, { fen: SCHOLAR[0], playingAs: 2, flipped: true });
  await playThrough(page, SCHOLAR.slice(1, 4), 2);
  await expect(reviewButton(page)).toBeEnabled();
  // Position choisie, au 20e coup : rien n'a encore été joué dans cette partie.
  const start = CHOSEN_START.replace(' w ', ' b ').replace('0 1', '0 20');
  await fake(page, 'set', { fen: start, start });
  await expect(status(page)).toHaveText('À toi de jouer.');
  await expect(reviewButton(page)).toBeDisabled();
  await fake(page, 'set', { fen: 'rn2kbnr/pp2ppp1/1q5p/2p1b3/5p2/8/PPPPPPPP/RNBQKBNR w KQkq - 0 21' });
  await expect(reviewButton(page)).toBeEnabled();
});
