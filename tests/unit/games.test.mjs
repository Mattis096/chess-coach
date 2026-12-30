import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import '../../extension/position.js';
import '../../extension/journal.js';
import '../../extension/notation.js';
import '../../extension/revision.js';
import '../../extension/texts.js';
import '../../extension/games.js';

const Games = globalThis.ChessCoachGames;
const Texts = globalThis.ChessCoachTexts;

const E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const PLAYED = [
  ['rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'e2e4', 'e4', true],
  [E4, 'e7e5', 'e5', true],
  ['rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', 'd1h5', 'Dh5', false],
  ['rnbqkbnr/pppp1ppp/8/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 1 2', 'b8c6', 'Cc6', false],
  ['r1bqkbnr/pppp1ppp/2n5/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR w KQkq - 2 3', 'f1c4', 'Fc4', false],
  ['r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3', 'g8f6', 'Cf6', false],
  ['r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4', 'h5f7', 'Dxf7#', false],
].map(([fen, move, san, theory]) => ({ fen, move, san, theory }));

const verdict = (index, fields) => {
  const { ply, side } = globalThis.ChessCoachPosition.parseFen(PLAYED[index].fen);
  return { ply, side, fen: PLAYED[index].fen, played: PLAYED[index].move, playedSan: PLAYED[index].san, ...fields };
};
const VERDICTS = [
  verdict(1, { class: 'theorie', loss: 0 }),
  verdict(3, { class: 'bon', loss: 0.01, chances: [0.55, 0.54], best: 'b8c6', bestSan: 'Cc6' }),
  verdict(5, { class: 'gaffe', loss: 0.56, chances: [0.56, 0], best: 'g7g6', bestSan: 'g6', theme: 'mat-permis' }),
];
const RESULT = { fin: 'mat', ply: 9, winner: 1 };
const GAME = {
  id: '1', date: Date.UTC(2026, 11, 29, 12), side: 2, bot: 'Wendy-BOT', result: RESULT,
  opening: { code: 'C20', name: 'Attaque "Parham"' }, verdicts: VERDICTS,
};

test('liste des coups : qualité du joueur et de l’ordinateur', () => {
  const moves = Games.timeline({ side: 2, played: PLAYED, verdicts: VERDICTS });
  assert.deepEqual(moves.map((m) => m.class), ['theorie', 'theorie', null, 'bon', 'bon', 'gaffe', null]);
  assert.deepEqual(moves.map((m) => m.ply), [2, 3, 4, 5, 6, 7, 8]);
  // 3. Fc4 fait passer le joueur de 54 à 56 % : l'ordinateur perd ces deux points.
  assert.deepEqual(moves[4].chances.map((x) => x.toFixed(2)), ['0.46', '0.44']);
});

test('qualité fine : meilleur, brillant, occasion manquée', () => {
  const good = { class: 'bon', chances: [0.7, 0.69] };
  assert.equal(Games.qualityOf(good), 'excellent');
  assert.equal(Games.qualityOf({ ...good, best: true }), 'meilleur');
  assert.equal(Games.qualityOf({ ...good, best: true, sacrifice: true }), 'brillant');
  // Sacrifier en restant perdu n'a rien de brillant.
  assert.equal(Games.qualityOf({ class: 'bon', chances: [0.2, 0.2], best: true, sacrifice: true }), 'meilleur');
  assert.equal(Games.qualityOf({ class: 'bon', chances: [0.7, 0.65] }), 'bon');
  assert.equal(Games.qualityOf({ class: 'erreur', chances: [0.9, 0.7], theme: 'gain-manque' }), 'manque');
  assert.equal(Games.qualityOf({ class: 'gaffe', chances: [0.9, 0.1], theme: 'en-prise' }), 'gaffe');
  assert.equal(Games.qualityOf({ class: 'theorie' }), 'theorie');
  assert.equal(Games.qualityOf({ class: null }), null);
  for (const quality of Games.QUALITIES) assert.ok(Texts.QUALITY_NAMES[quality], quality);
});

test('précision : 100 sans perte, décroissante, et comparée camp par camp', () => {
  assert.ok(Games.accuracyOf([0.5, 0.5]) > 99.9);
  assert.ok(Games.accuracyOf([0.5, 0.6]) <= 100);
  assert.ok(Games.accuracyOf([0.9, 0.8]) > Games.accuracyOf([0.9, 0.5]));
  assert.ok(Games.accuracyOf([1, 0]) < 1);
  const moves = Games.timeline({ side: 2, played: PLAYED, verdicts: VERDICTS, result: RESULT });
  // Le mat final est jugé grâce au résultat de la partie.
  assert.deepEqual(moves.at(-1).chances, [1, 1]);
  const [mine, other] = [Games.report(moves, true), Games.report(moves, false)];
  assert.equal(mine.counts.gaffe, 1);
  assert.equal(other.counts.gaffe, 0);
  assert.ok(other.accuracy > mine.accuracy);
  assert.equal(mine.phases.finale, null);
  assert.equal(Games.report([], true).accuracy, null);
});

test('courbe : les coups de théorie laissent un trou, le mat ferme la partie', () => {
  const curve = Games.curve({ verdicts: VERDICTS, result: RESULT, side: 2 });
  assert.deepEqual(curve, [
    { ply: 5, chance: 0.55 }, { ply: 6, chance: 0.54 }, { ply: 7, chance: 0.56 },
    { ply: 8, chance: 0 }, { ply: 9, chance: 0 },
  ]);
  assert.equal(Games.curve({ verdicts: [], result: { ply: 9, winner: null }, side: 1 })[0].chance, 0.5);
});

test('les seuils sont ceux du moteur', () => {
  const rust = readFileSync(new URL('../../engine/src/judge.rs', import.meta.url), 'utf8');
  const limits = [...rust.matchAll(/l if l >= ([\d.]+) => Class::(\w+)/g)].map((m) => [Number(m[1]), m[2]]);
  const names = { Blunder: 'gaffe', Mistake: 'erreur', Inaccuracy: 'imprecision' };
  assert.equal(limits.length, 3);
  for (const [limit, name] of limits) {
    assert.equal(Games.classOf(limit), names[name]);
    assert.notEqual(Games.classOf(limit - 0.001), names[name]);
  }
  assert.equal(Games.classOf(-0.2), 'bon');
});

test('résumé et statistiques', () => {
  const one = Games.summarize(GAME);
  assert.equal(one.moves, 3);
  assert.ok(Math.abs(one.loss - 0.19) < 1e-9);
  assert.deepEqual(one.faults, [{ ply: 7, class: 'gaffe', theme: 'mat-permis', solved: false, phase: 'ouverture', card: null }]);
  assert.deepEqual(Object.keys(one.phases), ['ouverture']);
  assert.equal(Games.summarize({ ...GAME, solved: { 7: 'trouve' } }).faults[0].solved, true);
  // Trouvé avec de l'aide : à revoir.
  assert.equal(Games.summarize({ ...GAME, solved: { 7: 'aide' } }).faults[0].solved, false);

  const many = [{ ...one, id: '3', moves: 20, loss: 0.02 }, { ...one, id: '2', moves: 10, loss: 0.05 }, one];
  const stats = Games.statistics(many);
  assert.deepEqual([stats.games, stats.moves, stats.unsolved], [3, 33, 3]);
  assert.deepEqual(stats.themes, [{ theme: 'mat-permis', times: 3 }]);
  // De la plus ancienne à la plus récente, sans la partie de trois coups.
  assert.deepEqual(stats.trend.map((g) => g.id), ['2', '3']);
  assert.deepEqual(Games.statistics([]).trend, []);
});

test('phases de la partie', () => {
  assert.equal(Games.phaseOf(PLAYED[0].fen), 'ouverture');
  assert.equal(Games.phaseOf('r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 14'), 'milieu');
  assert.equal(Games.phaseOf('8/5k2/8/3KPp2/5P2/8/8/8 w - - 0 60'), 'finale');
});

test('export PGN', () => {
  const moves = Games.timeline({ side: 2, played: PLAYED, verdicts: VERDICTS });
  const pgn = Games.toPgn(GAME, moves);
  assert.match(pgn, /\[White "Wendy-BOT"\]\n\[Black "Joueur"\]\n\[Result "1-0"\]/);
  assert.ok(pgn.includes('[Opening "Attaque \\"Parham\\""]'));
  assert.ok(!pgn.includes('[FEN'));
  const text = pgn.split('\n\n')[1].replace(/\s+/g, ' ').trim();
  assert.equal(
    text,
    '1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 $4 {Mieux : g6. Chances de gain 56 % -> 0 %} 4. Qxf7# 1-0',
  );
  assert.ok(pgn.split('\n').every((line) => line.length < 80));

  // Des coups manquent au milieu : la partie commence après le trou, avec sa position.
  const holed = Games.toPgn({ ...GAME, result: null }, moves.filter((m) => m.ply !== 4));
  assert.ok(holed.includes(`[FEN "${PLAYED[3].fen}"]`) && holed.includes('[SetUp "1"]'));
  assert.match(holed, /\n\n2\.\.\. Nc6 3\. Bc4 Nf6/);
  assert.ok(holed.trimEnd().endsWith('*'));
  assert.ok(Games.toPgn({ ...GAME, result: null }, []).endsWith('*\n'));
});

test('premier indice : la nature de la position, sans pièce ni case', () => {
  const idea = (kinds, score = { cp: 40 }, other = { cp: 30 }) => Texts.idea({
    reasons: kinds.map((kind) => ({ kind, text: '' })), score, alternative: { san: 'e4', score: other },
  });
  assert.match(idea(['echec', 'fourchette']), /tactique/);
  assert.match(idea(['prise']), /matériel/);
  assert.match(idea(['parade']), /menace/);
  assert.match(idea(['mat'], { mate: 3 }), /mat forcé/);
  assert.match(idea(['mat'], { mate: -2 }), /inévitable/);
  assert.match(idea([]), /plusieurs coups se valent/);
  assert.match(idea([], { cp: 200 }), /un coup se détache/);
  assert.match(Texts.idea({ reasons: [], score: { cp: 0 }, alternative: null }), /un coup se détache/);
});

test('chaque motif du moteur a son texte', () => {
  const judge = readFileSync(new URL('../../engine/src/judge.rs', import.meta.url), 'utf8');
  const themes = [...judge.matchAll(/Theme::\w+ => "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(themes.sort(), Object.keys(Texts.THEME_NAMES).sort());
});

test('export PGN d’une partie de Chess960', () => {
  const fen = 'qbnnrkbr/pppppppp/8/8/8/8/PPPPPPPP/QBNNRKBR w HEhe - 0 1';
  const moves = Games.timeline({ side: 1, played: [{ fen, move: 'f2f3', san: 'f3', theory: false }], verdicts: [] });
  const pgn = Games.toPgn({ ...GAME, opening: null, result: null }, moves);
  assert.ok(pgn.includes(`[Variant "Chess960"]\n[SetUp "1"]\n[FEN "${fen}"]`));
});
