import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Engine, initSync, opening, replay, signature } from '../../extension/moteur/moteur.js';

const root = new URL('../../', import.meta.url);
initSync({ module: readFileSync(new URL('extension/moteur/moteur_bg.wasm', root)) });
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

test('même arbre de recherche en WASM et en natif', () => {
  const out = execFileSync(fileURLToPath(new URL('target/release/chess-coach', root)), ['bench', '9'], { encoding: 'utf8' });
  const rows = [...out.matchAll(/^\s*(\d+) nœuds\s+\S+\s+-?\d+\s+(.+)$/gm)];
  assert.equal(rows.length, 16);
  const start = performance.now();
  let total = 0;
  for (const [, nodes, fen] of rows) {
    assert.equal(signature(fen, 9), Number(nodes), fen);
    total += Number(nodes);
  }
  const ms = performance.now() - start;
  console.log(`WASM : ${total} nœuds en ${ms.toFixed(0)} ms, ${((total / ms) * 1000).toFixed(0)} nœuds/s`);
});

test('analyse', () => {
  const engine = new Engine(8);
  const r = JSON.parse(engine.analyse('2q3k1/5ppp/8/3N4/8/8/5PPP/6K1 w - - 0 1', '', 12, 5000));
  assert.equal(r.ok, true);
  assert.equal(r.move, 'd5e7');
  assert.equal(r.san, 'Ce7+');
  assert.ok(r.score.cp > 200 && r.depth > 5 && r.line.length > 1);
  assert.equal(r.depth, 12);

  // Le temps n'est qu'un garde-fou : atteint, il rend une profondeur plus faible et le dit.
  const cut = JSON.parse(engine.analyse(START, '', 40, 200));
  assert.ok(cut.ok && cut.depth < 40 && cut.ms >= 190 && cut.ms < 600, JSON.stringify(cut));
  // Même profondeur, moteur neuf : même réponse.
  const again = () => {
    const { move, score, nodes } = JSON.parse(new Engine(8).analyse(START, '', 9, 30000));
    return { move, score, nodes };
  };
  assert.deepEqual(again(), again());

  const e = JSON.parse(engine.explain('2q3k1/5ppp/8/3N4/8/8/5PPP/6K1 w - - 0 1', '', r.move, 400));
  assert.ok(e.reasons.some((x) => x.kind === 'fourchette'), JSON.stringify(e));

  assert.deepEqual(JSON.parse(engine.analyse('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', '', 8, 100)), { ok: true, fin: 'pat' });
  assert.deepEqual(JSON.parse(engine.analyse('7k/6Q1/6K1/8/8/8/8/8 b - - 0 1', '', 8, 100)), { ok: true, fin: 'mat' });
});

test('entrées invalides : une erreur, jamais un plantage', () => {
  const engine = new Engine(1);
  for (const fen of ['', 'x', '8/8/8/8/8/8/8/8 w - - 0 1', '4k3/8/8/8/8/8/8/4K2Q b - - 0 1 1',
    '3Kk3/8/8/8/8/8/8/8 w - - 0 1', 'é'.repeat(50), 'QQQQQQQQ/QQQQQQQQ/QQQQQQQQ/8/8/8/8/K1k5 w - - 0 1']) {
    assert.equal(JSON.parse(engine.analyse(fen, 'n’importe quoi\n\n', 8, 50)).ok, false, fen);
  }
  for (const move of ['e2e5', '', 'zzzz', 'e7e5'])
    assert.equal(JSON.parse(engine.explain(START, '', move, 50)).ok, false, move);
  assert.equal(JSON.parse(engine.analyse(START, '', 8, NaN)).ok, true);
});

test('répétitions prises en compte grâce à l’historique', () => {
  // Tour de plus pour les blancs. Rejouer Ta1 donnerait la même position pour la 3e fois.
  const engine = new Engine(8);
  const fen = '7k/8/8/8/8/8/R7/K7 w - - 8 20';
  const seen = ['7k/8/8/8/8/8/R7/K7 w - - 0 16', '7k/8/8/8/8/8/R7/K7 w - - 4 18'];
  const r = JSON.parse(engine.analyse(fen, seen.join('\n'), 40, 150));
  assert.ok(r.ok && (r.score.cp > 300 || r.score.mate > 0), 'les blancs varient et gagnent');
});

test('rejeu d’une liste de coups', () => {
  const ok = JSON.parse(replay('e4 e5 Nf3 Nc6 Bb5 a6 O-O'));
  assert.equal(ok.fen, 'r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQ1RK1 b kq - 1 4');
  assert.equal(JSON.parse(replay('e4 e5 O-O')).ok, false);
});

test('jugement d’un coup joué', () => {
  const engine = new Engine(8);
  const before = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3';
  const middle = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
  const mated = 'r1bqkb1r/pppp1Qpp/2n2n2/4p3/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 0 4';
  const one = JSON.parse(engine.judge(before, middle, '', 300));
  assert.equal(one.class, 'gaffe');
  assert.deepEqual([one.playedSan, one.reply[0], one.after, one.fin], ['Cf6', 'Dxf7#', { mate: -1 }, null]);
  assert.ok(one.chances[0] > 0.35 && one.chances[1] < 0.01);
  // Position intermédiaire sautée : même coup retrouvé, et fin de partie signalée.
  const two = JSON.parse(engine.judge(before, mated, '', 300));
  assert.deepEqual([two.played, two.class, two.fin], ['g8f6', 'gaffe', 'mat']);
  assert.equal(two.next.split(' ')[0], middle.split(' ')[0]);
  assert.equal(JSON.parse(engine.judge(mated, before, '', 100)).ok, false);
});

test('livre d’ouvertures', () => {
  const after = (moves) => JSON.parse(opening(JSON.parse(replay(moves)).fens.join('\n')));
  const italian = after('e4 e5 Nf3 Nc6 Bc4');
  assert.deepEqual([italian.name, italian.code, italian.inBook, italian.exit], ['Partie italienne', 'C50', true, null]);
  assert.ok(italian.moves.some((m) => m.san === 'Fc5' && m.name === 'Giuoco Piano' && m.move === 'f8c5'));
  assert.match(italian.idea, /^Blancs : .* Noirs : /);

  const left = after('e4 e5 Nf3 Nc6 Bc4 Bc5 a4 h6');
  assert.deepEqual([left.name, left.inBook, left.moves], ['Giuoco Piano', false, []]);
  assert.equal(left.exit.playedSan, 'a4');
  assert.ok(left.exit.moves.some((m) => m.san === 'c3'));

  // Rien d'inventé sans position connue.
  const none = JSON.parse(opening('n’importe quoi'));
  assert.deepEqual([none.ok, none.name, none.inBook, none.moves, none.exit], [true, null, false, [], null]);
});

test('un coup de théorie n’est jamais une faute', () => {
  const [start, afterE4] = JSON.parse(replay('e4')).fens;
  const v = JSON.parse(new Engine(1).judge(start, afterE4, '', 1000));
  assert.deepEqual([v.class, v.loss, v.playedSan], ['theorie', 0, 'e4']);
  assert.equal(v.next, afterE4);
});
