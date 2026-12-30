import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Engine, initSync, legal, opening, replay as replayFrom, setHooks, signature, threats } from '../../extension/moteur/moteur.js';
for (const name of [
  'position', 'notation', 'journal', 'revision', 'games', 'texts', 'store', 'backup', 'pgn', 'endgames', 'trainer', 'review',
]) {
  await import(`../../extension/${name}.js`);
}

const root = new URL('../../', import.meta.url);
initSync({ module: readFileSync(new URL('extension/moteur/moteur_bg.wasm', root)) });
const replay = (moves, start = '') => replayFrom(moves, start);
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

test('progression et arrêt en cours de calcul', () => {
  const engine = new Engine(8);
  const seen = [];
  let stop = false;
  setHooks({
    stopped: () => stop,
    progress(json) {
      seen.push(JSON.parse(json));
      if (seen.length === 6) stop = true;
    },
  });
  const r = JSON.parse(engine.analyse(START, '', 40, 30_000));
  // Même format que la réponse, une profondeur après l'autre, puis arrêt sans attendre la limite.
  assert.deepEqual(seen.slice(0, 6).map((x) => x.depth), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(Object.keys(seen[0]), Object.keys(r));
  assert.ok(r.ok && r.depth >= 6 && r.depth < 40 && r.ms < 5000, JSON.stringify(r));
  // Drapeau baissé : le même moteur repart, sans avoir perdu sa table.
  stop = false;
  assert.equal(JSON.parse(engine.analyse(START, '', 8, 30_000)).depth, 8);
  setHooks({ stopped: () => false, progress() {} });
});

test('autres coups : jamais le meilleur, et aucun si le coup est forcé', () => {
  const engine = new Engine(8);
  const best = JSON.parse(engine.analyse(START, '', 8, 5000));
  const { ok, lines } = JSON.parse(engine.others(START, '', best.move, 2, 8, 5000));
  assert.ok(ok);
  assert.equal(lines.length, 2);
  assert.equal(new Set([best.move, ...lines.map((l) => l.move)]).size, 3);
  assert.ok(lines[0].chance >= lines[1].chance);
  // Roi en coin, une seule case de fuite.
  const forced = '7k/8/8/8/8/8/1r6/K7 w - - 0 1';
  const only = JSON.parse(legal(forced)).moves;
  assert.equal(only.length, 1);
  assert.deepEqual(JSON.parse(engine.others(forced, '', only[0], 2, 4, 500)).lines, []);
  assert.equal(JSON.parse(engine.others(START, '', 'e2e5', 2, 4, 500)).ok, false);
});

test('menaces', () => {
  assert.deepEqual(JSON.parse(threats('3r2k1/8/8/8/3N4/8/P7/6K1 w - - 0 1', 1)), {
    ok: true, threats: [{ move: 'd8d4', kind: 'gain' }],
  });
  assert.equal(JSON.parse(threats('x', 1)).ok, false);
});

test('coups légaux', () => {
  assert.equal(JSON.parse(legal(START)).moves.length, 20);
  const promotion = JSON.parse(legal('7k/P7/8/8/8/8/8/K7 w - - 0 1')).moves.filter((m) => m.startsWith('a7'));
  assert.deepEqual(promotion.sort(), ['a7a8b', 'a7a8n', 'a7a8q', 'a7a8r']);
  assert.equal(JSON.parse(legal('x')).ok, false);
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
  assert.equal(one.theme, 'mat-permis');
  // Position intermédiaire sautée : même coup retrouvé, et fin de partie signalée.
  const two = JSON.parse(engine.judge(before, mated, '', 300));
  assert.deepEqual([two.played, two.class, two.fin], ['g8f6', 'gaffe', 'mat']);
  assert.equal(two.next.split(' ')[0], middle.split(' ')[0]);
  assert.equal(JSON.parse(engine.judge(mated, before, '', 100)).ok, false);

  // Coup seulement proposé, pour les exercices : même jugement que s'il avait été joué.
  const tried = JSON.parse(engine.judgeMove(before, 'g8f6', '', 300));
  assert.deepEqual([tried.class, tried.playedSan, tried.next.split(' ')[0]], ['gaffe', 'Cf6', middle.split(' ')[0]]);
  assert.equal(JSON.parse(engine.judgeMove(before, 'g7g6', '', 600)).class, 'bon');
  for (const move of ['g8g5', '', 'zzzz']) assert.equal(JSON.parse(engine.judgeMove(before, move, '', 50)).ok, false);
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

  // Coups joués, y compris à travers une position manquante, et fin de partie.
  assert.deepEqual(left.played.map((m) => m.san), ['e4', 'e5', 'Cf3', 'Cc6', 'Fc4', 'Fc5', 'a4', 'h6']);
  assert.deepEqual(left.played.map((m) => m.theory), [true, true, true, true, true, true, false, false]);
  assert.equal(left.fin, null);
  const { fens } = JSON.parse(replay('f3 e5 g4 Qh4#'));
  const fool = JSON.parse(opening([fens[0], fens[2], fens[4]].join('\n')));
  assert.deepEqual([fool.fin, fool.played.map((m) => m.san)], ['mat', ['f3', 'e5', 'g4', 'Dh4#']]);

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

test('gaffe trop lointaine pour être vue tout de suite : la suite de la partie la révèle', (t) => {
  // 36… bxa4 perd par 37. Fxh6, mat en 5. En une seconde, le moteur la juge parfois « bonne ».
  // Horloge simulée, consultée tous les 1 024 nœuds : même résultat sur une machine rapide ou lente.
  let now = 0;
  t.mock.method(performance, 'now', () => (now += 0.5));
  const moves = `e4 c6 d4 d5 e5 Bf5 Nf3 e6 c4 Na6 a3 Ne7 Nc3 Nc7 h3 dxc4 Bxc4 Ned5 O-O Be7 Bd3 Bxd3
    Qxd3 O-O Ne4 h6 Bd2 a5 Qb3 Ra7 a4 Nb4 Rfc1 Ncd5 Qd1 Ra8 Qe2 Qb6 Nc5 Qc7 b3 Rad8 Ne4 b6 Rc4 Rd7
    Rac1 Qa7 Ra1 Qa6 Ne1 Qa7 Qg4 Kh8 Ng3 Rfd8 Nf3 Qb7 Nh5 Bf8 Qh4 Be7 Qg3 Bf8 Qh4 b5 Rcc1 Nd3 Rd1
    N5b4 Nf6 bxa4 Bxh6 gxf6 exf6`;
  const { fens } = JSON.parse(replay(moves.replace(/\s+/g, ' ')));
  const { parseFen } = globalThis.ChessCoachPosition;
  const journal = globalThis.ChessCoachJournal.createJournal();
  const BLACK = 2;
  const engine = new Engine(32);
  const judged = [];
  // Comme pendant la partie : chaque coup est jugé dès que la position suivante est là.
  for (const fen of fens.slice(69)) {
    journal.add(parseFen(fen));
    for (let next; (next = journal.pending(BLACK).at(-1)); ) {
      const { from, to } = next;
      const history = fens.slice(0, fens.indexOf(from.fen)).join('\n');
      const reply = JSON.parse(engine.judge(from.fen, to.fen, history, 1000));
      globalThis.ChessCoachReview.applyVerdict(journal, from, to, reply);
      judged.push(from.ply);
    }
  }
  const [, blunder, last] = journal.verdicts(BLACK);
  assert.equal(blunder.playedSan, 'bxa4');
  assert.ok(['erreur', 'gaffe'].includes(blunder.class), blunder.class);
  assert.ok(blunder.chances[1] < 0.05, JSON.stringify(blunder.chances));
  assert.equal(blunder.theme, 'mat-permis');
  assert.equal(last.class, 'bon', 'le coup suivant n’y est pour rien');
  for (const ply of judged) {
    assert.ok(judged.filter((other) => other === ply).length <= 2, `jugé plus de deux fois : ${judged}`);
  }
});

test('position choisie et Chess960 : rejeu depuis le bon départ, écrit comme l’extension le lit', () => {
  const { parseFen } = globalThis.ChessCoachPosition;
  const chosen = 'rn2kbnr/pp2pppp/1q6/2p1b3/5p2/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  assert.equal(JSON.parse(replay('Nf3', chosen)).fen, 'rn2kbnr/pp2pppp/1q6/2p1b3/5p2/5N2/PPPPPPPP/RNBQKB1R b KQkq - 1 1');

  const random = 'qbnnrkbr/pppppppp/8/8/8/8/PPPPPPPP/QBNNRKBR w HEhe - 0 1';
  const { ok, fens } = JSON.parse(replay('f3 f6 Bf2 e6 d3 d6 O-O c5', random));
  assert.ok(ok);
  for (const fen of fens) assert.equal(parseFen(fen)?.fen, fen);
  // Le roque est retrouvé entre deux positions, et noté vers la tour.
  const { played, name } = JSON.parse(opening(fens.join('\n')));
  assert.deepEqual(played.slice(-2).map((p) => [p.move, p.san]), [['f1h1', 'O-O'], ['c7c5', 'c5']]);
  assert.equal(name, null);
  assert.ok(JSON.parse(legal(fens.at(-3))).moves.includes('f1h1'));

  const engine = new Engine(8);
  const verdict = JSON.parse(engine.judge(fens.at(-3), fens.at(-2), fens.slice(0, -3).join('\n'), 200));
  assert.ok(verdict.ok && verdict.playedSan === 'O-O' && verdict.next === fens.at(-2), JSON.stringify(verdict));
});
