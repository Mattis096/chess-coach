import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../../extension/journal.js';

const { createJournal, worst, moveNumber } = globalThis.ChessCoachJournal;
const entry = (ply, name = `p${ply}`) => ({ ply, fen: name, side: (ply % 2) + 1 });

test('une partie normale', () => {
  const j = createJournal();
  for (const ply of [2, 3, 4, 5, 6]) assert.equal(j.add(entry(ply)), true);
  assert.deepEqual(j.before(5).map((e) => e.ply), [2, 3, 4]);
  // Blancs (1) : ils jouent en 2, 4 et 6 ; le coup joué en 6 n'a pas encore de suite.
  assert.deepEqual(j.pending(1).map((p) => [p.from.ply, p.to.ply]), [[2, 3], [4, 5]]);
  assert.deepEqual(j.pending(2).map((p) => [p.from.ply, p.to.ply]), [[3, 4], [5, 6]]);
});

test('réponse de l’ordinateur trop rapide : position intermédiaire manquante', () => {
  const j = createJournal();
  for (const ply of [2, 4, 8]) j.add(entry(ply));
  assert.deepEqual(j.pending(1).map((p) => [p.from.ply, p.to.ply]), [[2, 4]]);
});

test('parcourir l’historique ne perd rien', () => {
  const j = createJournal();
  for (const ply of [2, 3, 4, 5]) j.add(entry(ply));
  j.setVerdict(4, 5, { class: 'gaffe', loss: 0.5 });
  for (const ply of [3, 2, 4, 5]) assert.equal(j.add(entry(ply)), false);
  assert.equal(j.verdict(4).class, 'gaffe');
  assert.equal(j.verdicts(1).length, 1);
});

test('case en passant écrite différemment : même position', () => {
  const j = createJournal();
  const fen = (ep) => `rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq ${ep} 0 1`;
  j.add({ ply: 3, side: 2, fen: fen('-') });
  j.add(entry(4));
  assert.equal(j.add({ ply: 3, side: 2, fen: fen('e3') }), false);
  assert.equal(j.last(), 4);
});

test('coup repris, puis nouvelle partie', () => {
  const j = createJournal();
  for (const ply of [2, 3, 4, 5, 6]) j.add(entry(ply));
  j.setVerdict(2, 3, { class: 'bon', loss: 0 });
  j.setVerdict(4, 5, { class: 'gaffe', loss: 0.5 });
  // Le joueur reprend son coup et en joue un autre.
  assert.equal(j.add(entry(4)), false);
  assert.equal(j.add(entry(5, 'autre')), true);
  assert.equal(j.get(6), null);
  assert.equal(j.verdict(4), null, 'le coup repris n’est plus jugé');
  assert.equal(j.verdict(2).class, 'bon');
  assert.deepEqual(j.pending(1).map((p) => [p.from.ply, p.to.fen]), [[4, 'autre']]);
  // Autre partie depuis une position différente.
  j.add(entry(2, 'nouvelle'));
  assert.equal(j.verdicts(1).length, 0);
  assert.deepEqual(j.before(99).map((e) => e.fen), ['nouvelle']);
});

test('combler un trou garde la suite et les jugements', () => {
  const j = createJournal();
  for (const ply of [2, 4, 5]) j.add(entry(ply));
  j.setVerdict(4, 5, { class: 'bon', loss: 0 });
  j.fill(entry(3));
  j.fill(entry(4, 'ignorée'));
  assert.deepEqual(j.before(9).map((e) => e.fen), ['p2', 'p3', 'p4', 'p5']);
  assert.equal(j.verdict(4).class, 'bon');
});

test('jugement contredit par la suite : à revoir, une seule fois', () => {
  const j = createJournal();
  for (const ply of [2, 3, 4, 5, 6, 7]) j.add(entry(ply));
  const plies = () => j.pending(1).map((p) => [p.from.ply, p.to.ply]);
  j.setVerdict(2, 3, { class: 'bon', chances: [0.55, 0.5] });
  // La réponse adverse ne change presque rien, puis elle améliore la position : rien à revoir.
  j.setVerdict(4, 5, { class: 'bon', chances: [0.45, 0.4] });
  j.setVerdict(6, 7, { class: 'bon', chances: [0.9, 0.9] });
  assert.deepEqual(plies(), []);
  // Après la réponse, il restait bien moins que prévu : le coup 4 était pire que jugé.
  j.setVerdict(6, 7, { class: 'bon', chances: [0.1, 0.1] });
  assert.deepEqual(plies(), [[4, 5]]);
  j.setVerdict(4, 5, { class: 'bon', chances: [0.45, 0.4], checked: true });
  assert.deepEqual(plies(), [], 'pas de boucle si le second jugement ne change rien');
  // Coup de théorie ou jugement impossible : pas de chances, pas de comparaison.
  j.setVerdict(4, 5, { class: 'theorie' });
  j.setVerdict(6, 7, { failed: true });
  assert.deepEqual(plies(), []);
});

test('classement des erreurs', () => {
  const list = [
    { ply: 2, class: 'bon', loss: 0.01 },
    { ply: 4, class: 'erreur', loss: 0.16 },
    { ply: 6, class: 'gaffe', loss: 0.6 },
    { ply: 8, class: 'imprecision', loss: 0.09 },
    { ply: 10, class: 'gaffe', loss: 0.4 },
  ];
  assert.deepEqual(worst(list, 3).map((v) => v.ply), [6, 10, 4]);
  assert.deepEqual(worst([list[0]], 3), []);
  assert.equal(moveNumber(2), '1.');
  assert.equal(moveNumber(3), '1…');
  assert.equal(moveNumber(25), '12…');
});
