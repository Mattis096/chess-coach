import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import '../../extension/position.js';
import '../../extension/journal.js';
import '../../extension/notation.js';
import '../../extension/revision.js';
import '../../extension/texts.js';
import '../../extension/games.js';
import '../../extension/store.js';
import '../../extension/backup.js';
import '../../extension/pgn.js';
import '../../extension/endgames.js';
import '../../extension/trainer.js';
import '../../extension/review.js';

const store = globalThis.ChessCoachStore;
const { createReview, toRecord, fromRecord } = globalThis.ChessCoachReview;

/** `chrome.storage.local` en mémoire : tout y passe en JSON, comme dans Chrome. */
let kept;
beforeEach(() => {
  kept = new Map();
  globalThis.chrome = {
    storage: {
      local: {
        get: async (key) => (kept.has(key) ? { [key]: JSON.parse(kept.get(key)) } : {}),
        set: async (values) => Object.entries(values).forEach(([k, v]) => kept.set(k, JSON.stringify(v))),
        remove: async (keys) => [keys].flat().forEach((k) => kept.delete(k)),
      },
    },
  };
});

const BEFORE = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3';
const AFTER = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
const record = (id, date = Number(id)) => ({
  id, date, side: 2, bot: 'Wendy-BOT', result: null, opening: null, solved: {},
  positions: [{ ply: 7, fen: BEFORE, side: 2 }, { ply: 8, fen: AFTER, side: 1 }],
  verdicts: [{
    ply: 7, to: 8, fen: BEFORE, side: 2, class: 'gaffe', loss: 0.56, chances: [0.56, 0], theme: 'mat-permis',
    played: 'g8f6', playedSan: 'Cf6', best: 'g7g6', bestSan: 'g6', line: ['g6'], reply: ['Dxf7#'], reasons: [],
  }],
});

test('parties : enregistrer, relire, effacer', async () => {
  // Lancées ensemble : l'index ne doit perdre aucune des deux.
  await Promise.all([store.save(record('1')), store.save(record('3')), store.save(record('2'))]);
  assert.deepEqual((await store.list()).map((g) => g.id), ['3', '2', '1']);
  await store.save({ ...record('1'), solved: { 7: 'trouve' } });
  assert.equal((await store.list()).length, 3);
  assert.equal((await store.list())[2].faults[0].solved, true);

  // Aller-retour par le journal : rien ne se perd, et rien ne s'ajoute.
  const saved = await store.load('2');
  assert.deepEqual(toRecord(fromRecord(saved)), saved);

  await store.remove('2');
  assert.equal(await store.load('2'), null);
  assert.deepEqual((await store.list()).map((g) => g.id), ['3', '1']);
  kept.set('settings', '{}');
  await store.clear();
  assert.deepEqual([...kept.keys()], ['settings']);
});

test('au-delà de 200 parties, les plus anciennes partent', async () => {
  for (let i = 1; i <= 203; i++) await store.save(record(String(i)));
  assert.equal((await store.list()).length, 200);
  assert.equal(await store.load('3'), null);
  assert.ok(await store.load('4'));
  assert.equal(kept.size, 201);
});

test('exercices de l’historique : une faute trouvée sans aide ne revient pas', async () => {
  await store.save(record('1'));
  await store.save(record('2'));
  let page = null;
  const review = createReview({
    show: (next) => { page = next; },
    close() {}, progress() {}, live: () => null,
    request: async () => ({ ok: true, class: 'gaffe', playedSan: 'a6', chances: [0.5, 0], reply: ['Dxf7#'] }),
    send: async ({ type }) => (type === 'legal' ? { ok: true, moves: ['g7g6', 'a7a6'] } : { ok: false }),
    save: (game) => store.save(toRecord(game)),
  });
  const until = async (done) => {
    for (let i = 0; i < 200 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 1));
    assert.ok(done(), JSON.stringify(page));
  };

  review.act('history');
  await until(() => page?.kind === 'historique');
  assert.equal(page.stats.unsolved, 2);
  review.act('drillAll');
  await until(() => page.kind === 'exercice');
  assert.equal(page.summary, 'Exercice 1 sur 2');
  // Le panneau reçoit les coups légaux et le coup raté, jamais la réponse.
  assert.deepEqual(page.lines, [{ text: 'Tu avais joué Cf6. Trouve mieux.' }]);
  assert.deepEqual(page.arrows.map((a) => a.bad), [true]);
  review.act('attempt', { move: 'g7g6' });
  await until(() => page.state === 'trouve');

  // Second exercice : un essai raté d'abord, donc à revoir.
  review.act('nextExercise');
  await until(() => page.summary === 'Exercice 2 sur 2');
  review.act('attempt', { move: 'a7a6' });
  await until(() => page.state === 'rate');
  review.act('attempt', { move: 'g7g6' });
  await until(() => page.state === 'trouve');
  review.act('nextExercise');
  await until(() => page.kind === 'historique' && page.stats.unsolved === 1);
  assert.deepEqual((await store.list()).map((g) => g.faults[0].solved), [true, false]);
  review.act('back');
  assert.equal(page, null);
});
