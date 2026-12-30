import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, test } from 'node:test';
for (const name of [
  'position', 'journal', 'notation', 'revision', 'texts', 'games', 'store', 'backup', 'pgn', 'endgames', 'trainer', 'review', 'pawns',
]) await import(`../../extension/${name}.js`);
const wasm = await import('../../extension/moteur/moteur.js');
wasm.initSync({ module: readFileSync(new URL('../../extension/moteur/moteur_bg.wasm', import.meta.url)) });

const Revision = globalThis.ChessCoachRevision;
const Pgn = globalThis.ChessCoachPgn;
const Backup = globalThis.ChessCoachBackup;
const Games = globalThis.ChessCoachGames;
const store = globalThis.ChessCoachStore;
const ENDGAMES = globalThis.ChessCoachEndgames;
const { createReview, toRecord } = globalThis.ChessCoachReview;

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
const DAY = 86_400_000;
const record = (id, fields = {}) => ({
  id, date: Date.now() - DAY, side: 2, bot: 'Wendy-BOT', result: null, opening: null, solved: {},
  positions: [{ ply: 7, fen: BEFORE, side: 2 }, { ply: 8, fen: AFTER, side: 1 }],
  verdicts: [{
    ply: 7, to: 8, fen: BEFORE, side: 2, class: 'gaffe', loss: 0.56, chances: [0.56, 0], theme: 'mat-permis',
    played: 'g8f6', playedSan: 'Cf6', best: 'g7g6', bestSan: 'g6', line: ['g6'], reply: ['Dxf7#'], reasons: [],
    missedMate: null,
  }],
  ...fields,
});

/** Bilan et entraînement, avec le vrai moteur. */
function start() {
  const engine = new wasm.Engine(8);
  const state = { page: null };
  const instant = {
    step: (m) => wasm.step(m.fen, m.move ?? ''), lines: () => wasm.lines(), legal: (m) => wasm.legal(m.fen),
    replay: (m) => wasm.replay(m.moves, m.start ?? ''), opening: (m) => wasm.opening(m.fens.join('\n')),
    pawns: (m) => JSON.stringify({ ok: true, wins: globalThis.ChessCoachPawns.pawnWins(m.fen) }),
  };
  const slow = {
    analyse: (m) => engine.analyse(m.fen, m.history.join('\n'), 8, 60),
    explain: (m) => engine.explain(m.fen, m.history.join('\n'), m.move, 60),
    judge: (m) => (m.move ? engine.judgeMove(m.fen, m.move, m.history.join('\n'), 60)
      : engine.judge(m.fen, m.after, m.history.join('\n'), 60)),
  };
  const review = createReview({
    show: (page) => { state.page = page && structuredClone(page); },
    close() {}, progress() {}, live: () => null,
    send: async (m) => JSON.parse(instant[m.type](m)),
    request: async (m) => JSON.parse(slow[m.type](m)),
    save: (game) => store.save(toRecord(game)),
  });
  const until = async (done) => {
    for (let i = 0; i < 3000 && !(state.page && done(state.page)); i++) await new Promise((r) => setTimeout(r, 1));
    assert.ok(state.page && done(state.page), JSON.stringify(state.page)?.slice(0, 600));
    return state.page;
  };
  return { act: (name, m = {}) => review.act(name, { type: name, ...m }), until, state };
}
const said = (page) => page.lines.map((l) => l.text).join('\n');

test('révision : 1, 3, 7, 16 puis 35 jours, et un échec repart du début', () => {
  let now = new Date(2026, 11, 30, 22).getTime();
  let card = null;
  for (const days of Revision.DAYS) {
    card = Revision.review(card, true, now);
    assert.equal(card.due, Revision.dayAfter(now, days));
    // Avant l'heure : rien ne change.
    assert.equal(Revision.review(card, true, now), card);
    now = card.due + 1;
  }
  const failed = Revision.review(card, false, now);
  assert.deepEqual(failed, { step: 0, due: 0, misses: 1 });
  card = Revision.review(card, true, now);
  assert.equal(card.due, null);
  assert.equal(Revision.isDue(card, now + 1000 * DAY), false);
  assert.equal(Revision.delay(Revision.dayAfter(now, 1), now), 'demain');
  assert.equal(Revision.delay(Revision.dayAfter(now, 3), now), 'dans 3 jours');
});

test('fautes à revoir : les anciennes trouvailles reviennent, les acquises non', () => {
  const now = Date.now();
  const fault = (ply, fields) => ({ ply, class: 'gaffe', theme: null, solved: false, ...fields });
  const games = [{
    id: 'a', date: now - 10 * DAY, faults: [
      fault(1), fault(3, { solved: true }), fault(5, { card: { step: 2, due: now + DAY, misses: 0 } }),
      fault(7, { card: { step: 6, due: null, misses: 0 } }),
    ],
  }];
  assert.deepEqual(Games.dueFaults(games, now).map((f) => f.ply), [3, 1]);
  assert.equal(Games.nextFault(games, now), now + DAY);
});

test('points faibles : rien sans assez de fautes, la phase seulement si elle domine', () => {
  const fault = (theme, phase, name = 'gaffe') => ({ theme, phase, class: name });
  const game = (faults) => ({ faults, phases: {}, moves: 0 });
  assert.deepEqual(Games.weaknesses([game([fault('en-prise', 'milieu')])]).habits, []);
  const { habits } = Games.weaknesses([
    game([fault('en-prise', 'milieu'), fault('en-prise', 'milieu'), fault('position', 'finale', 'imprecision')]),
    game([fault('en-prise', 'milieu'), fault('en-prise', 'finale'), fault('position', 'milieu', 'imprecision'),
      fault('position', 'ouverture', 'imprecision'), fault('tactique', 'milieu')]),
  ]);
  assert.deepEqual(habits.map((h) => [h.theme, h.times, h.phase]), [
    ['en-prise', 4, { name: 'milieu', times: 3 }], ['position', 3, null],
  ]);
});

test('PGN : commentaires, variantes, numéros collés, annotations', () => {
  const read = Pgn.parsePgn(`[White "Moi \\"le\\" fort"]\n[Date "2026.12.24"]\n[Result "1-0"]\n
    1.e4 {[%clk 0:10:00]} e5 2. Qh5!? (2. Nf3 Nc6 (2... d6)) 2... Nc6 $1 3. Bc4 Nf6?? ; oups\n 4. Qxf7# 1-0\n\n[White "X"]\n1. d4 *`);
  assert.equal(read.tags.White, 'Moi "le" fort');
  assert.deepEqual(read.moves, ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6', 'Qxf7#']);
  assert.equal(read.code, '1-0');
  assert.equal(read.more, true);
  assert.equal(new Date(Pgn.dateOf(read.tags)).getDate(), 24);
  assert.deepEqual(Pgn.parsePgn('1. e4 e5 2. Nf3 Nf6 3. Bc4 Bc5 4. 0-0 O-O 1/2-1/2').moves.slice(-2), ['0-0', 'O-O']);
  assert.equal(Pgn.isOver(Pgn.parsePgn('1. e4 e5 *')), false);
  assert.throws(() => Pgn.parsePgn('bonjour'), /illisible/);
  assert.throws(() => Pgn.parsePgn('  '), /Colle/);
  assert.equal(Pgn.dateOf({ Date: '????.??.??' }), null);
});

test('sauvegarde : aller-retour complet, sans écraser ce qui est là', async () => {
  const card = { step: 2, due: 5, misses: 1 };
  await store.save(record('1', { cards: { 7: card }, solved: { 7: 'aide' } }));
  await store.save(record('2', { imported: true, result: { winner: 1 }, opening: { name: 'Française', code: 'C00' } }));
  await store.saveCard('ouverture:1:e2e4e7e5', card);
  await store.saveCard('finale:dame', card);
  const { games, cards } = await store.everything();
  const text = Backup.pack(games, cards, 1);

  kept.clear();
  await store.save(record('1', { bot: 'Autre' }));
  const read = Backup.unpack(text);
  assert.deepEqual(read, { games, cards, refused: 0 });
  assert.deepEqual(await store.restore(read.games, read.cards), { added: 1, known: 1, dropped: 0 });
  assert.equal((await store.load('1')).bot, 'Autre');
  assert.deepEqual(await store.load('2'), games.find((g) => g.id === '2'));
  assert.deepEqual(await store.cards(), cards);
});

test('sauvegarde : fichier étranger ou abîmé', () => {
  assert.throws(() => Backup.unpack('{'), /pas une sauvegarde/);
  assert.throws(() => Backup.unpack('{"games":[]}'), /pas une sauvegarde/);
  const bad = [
    record('../x'), record('1', { side: 3 }), record('2', { positions: [{ ply: 7, fen: 'x', side: 2 }] }), null,
    record('3', { verdicts: [{ ...record('3').verdicts[0], best: '<img>' }] }), record('4', { extra: 'x' }),
  ];
  const { games, cards, refused } = Backup.unpack(Backup.pack(bad, { 'autre:1': {}, 'finale:tour': { step: -1 } }, 1));
  assert.equal(refused, 5);
  assert.deepEqual(games.map((g) => [g.id, 'extra' in g]), [['4', false]]);
  assert.deepEqual(cards, {});
});

test('résumés d’une version plus ancienne : la phase est retrouvée', async () => {
  await store.save(record('1'));
  const index = await store.list();
  delete index[0].faults[0].phase;
  kept.set('parties', JSON.stringify(index));
  await store.upgrade();
  assert.equal((await store.list())[0].faults[0].phase, 'ouverture');
});

test('finales : positions valides, et trait au joueur', () => {
  for (const { id, fen, goal, tip } of ENDGAMES) {
    const reply = JSON.parse(wasm.step(fen, ''));
    assert.ok(reply.ok && reply.fin === null && reply.moves.length > 0, id);
    assert.equal(globalThis.ChessCoachPosition.parseFen(fen).fen, fen, id);
    assert.ok(['gain', 'nulle'].includes(goal) && tip.length > 20, id);
  }
});

test('roi et pion contre roi : table exacte, et objectifs des finales confirmés', () => {
  const { pawnWins, table } = globalThis.ChessCoachPawns;
  // Total connu des positions gagnées, pion sur les colonnes a à d, trait compris.
  let wins = 0;
  table().forEach((won, i) => { if (won && ((i >> 1) & 7) < 4) wins++; });
  assert.equal(wins, 111282);
  for (const { id, fen, goal } of ENDGAMES) {
    const won = pawnWins(fen);
    if (won !== null) assert.equal(won, goal === 'gain', id);
  }
  // Mêmes positions, couleurs inversées.
  assert.equal(pawnWins('8/8/8/8/4p3/4k3/8/4K3 b - - 0 1'), true);
  assert.equal(pawnWins('8/8/8/3KP3/8/3k4/8/8 w - - 0 1'), true);
  assert.equal(pawnWins(ENDGAMES[0].fen), null);
});

test('finale : une faute que le moteur ne voit pas est signalée', async () => {
  const { act, until } = start();
  act('endgames');
  await until((p) => p.kind === 'finales');
  act('endgame', { id: 'cases-cles' });
  await until((p) => p.kind === 'lecon' && p.moves.length > 0);
  act('attempt', { move: 'e2e3' });
  await until((p) => /Le gain t’échappe : c’est certain/.test(said(p)));
  act('lesson', { action: 'undo' });
  await until((p) => p.moves.includes('e2e3'));
  act('lesson', { action: 'hint' });
  const page = await until((p) => /Un bon coup/.test(said(p)));
  assert.doesNotMatch(said(page), /Un bon coup : e3/);
});

test('ouvertures : un autre coup du livre n’est pas une erreur, une ligne sue est notée', async () => {
  const { act, until } = start();
  act('training');
  await until((p) => p.kind === 'entrainement');
  act('openings', { side: 2 });
  const { openings } = await until((p) => p.kind === 'ouvertures');
  assert.ok(openings.length > 150);
  act('learn', { name: 'Début du fou' });
  // 1. e4 e5 2. Fc4 : la ligne joue Cf6 au deuxième coup.
  let page = await until((p) => p.kind === 'lecon' && p.moves.length > 0);
  assert.equal(page.flipped, true);
  act('attempt', { move: 'c7c5' });
  page = await until((p) => /aussi dans le livre/.test(said(p)));
  act('attempt', { move: 'e7e5' });
  await until((p) => /Fc4/.test(said(p)));
  const line = JSON.parse(wasm.lines()).lines.find((l) => l.name === 'Début du fou');
  for (let i = 3; i < line.moves.length; i += 2) {
    const file = 'abcdefgh'.indexOf(line.moves[i - 1][2]);
    await until((p) => p.arrows[0]?.to === (Number(line.moves[i - 1][3]) - 1) * 8 + file);
    act('attempt', { move: line.moves[i] });
  }
  page = await until((p) => /Ligne connue/.test(said(p)));
  assert.match(said(page), /À revoir demain/);
  const [[id, card]] = Object.entries(await store.cards());
  assert.equal(id, `ouverture:2:${line.moves.join('')}`);
  assert.deepEqual([card.step, card.misses], [1, 0]);

  // Deux erreurs : la réponse est montrée, et la ligne sera à revoir.
  act('lesson', { action: 'next' });
  await until((p) => /^Ligne 2/.test(p.summary) && p.moves.includes('a7a6'));
  act('attempt', { move: 'a7a5' });
  await until((p) => /Réessaie/.test(said(p)));
  act('attempt', { move: 'h7h5' });
  page = await until((p) => /Voici le coup/.test(said(p)));
  assert.deepEqual([page.arrows[0].from, page.arrows[0].to], [52, 36]);
  act('back');
  await until((p) => p.kind === 'ouvertures' && p.openings.some((o) => o.name === 'Début du fou' && o.known === 1));
});

test('finale : mat réussi sans aide', async () => {
  const { act, until } = start();
  act('endgames');
  await until((p) => p.kind === 'finales');
  act('endgame', { id: 'deux-tours' });
  const engine = new wasm.Engine(8);
  let page = await until((p) => p.kind === 'lecon' && p.moves.length > 0);
  let fen = ENDGAMES[0].fen;
  const trail = [];
  // Le moteur joue aussi pour le joueur, d'après les coups annoncés.
  for (let i = 0; i < 30 && page.state !== 'trouve'; i++) {
    const best = JSON.parse(engine.analyse(fen, trail.join('\n'), 12, 100)).move;
    act('attempt', { move: best });
    page = await until((p) => p.state === 'trouve' || (p.moves.length > 0 && !/Le moteur joue/.test(said(p))));
    if (page.state === 'trouve') break;
    const middle = JSON.parse(wasm.step(fen, best)).fen;
    const { from, to } = page.arrows[0];
    const name = (s) => 'abcdefgh'[s % 8] + (Math.floor(s / 8) + 1);
    trail.push(fen, middle);
    ({ fen } = JSON.parse(wasm.step(middle, name(from) + name(to))));
  }
  assert.match(said(page), /mat\. Objectif atteint/);
  assert.equal((await store.cards())['finale:deux-tours'].step, 1);
});

test('import : partie finie jugée et gardée une seule fois, partie en cours refusée', async () => {
  const { act, until } = start();
  act('importPage');
  await until((p) => p.kind === 'import');
  act('importGame', { text: '1. e4 e5 *', side: 1 });
  await until((p) => /pas terminée/.test(p.error));
  act('importGame', { text: '1. e4 e5 2. Ke3 1-0', side: 1 });
  await until((p) => /Coup impossible : « Ke3 », au demi-coup 3/.test(p.error));
  const text = '[White "Anna"]\n[Black "Moi"]\n[Date "2026.12.24"]\n1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0';
  for (let i = 0; i < 2; i++) {
    act('importGame', { text, side: 2 });
    const page = await until((p) => p.kind === 'bilan');
    assert.match(page.summary, /1 gaffe/);
    assert.equal(page.players[1].name, 'Anna');
    assert.match(page.pgn, /\[Event "\?"\]/);
    act('back');
    await until((p) => p.kind === 'historique');
    act('importPage');
    await until((p) => p.kind === 'import');
  }
  const games = await store.list();
  assert.deepEqual(games.map((g) => [g.bot, g.imported, g.result.winner]), [['Anna', true, 1]]);
});

test('et si ? : le moteur répond, on reprend, et on revient au même coup', async () => {
  const { act, until } = start();
  await store.save(record('1'));
  act('history');
  await until((p) => p.kind === 'historique');
  act('openGame', { id: '1' });
  await until((p) => p.kind === 'bilan');
  act('select', { index: 0 });
  assert.equal((await until((p) => p.index === 0)).explore, true);
  act('explore');
  let page = await until((p) => p.kind === 'lecon' && p.moves.length > 0);
  assert.equal(page.buttons[0].disabled, true);
  act('attempt', { move: 'g7g6' });
  page = await until((p) => /le moteur répond/.test(said(p)));
  assert.match(said(page), /^g6, et le moteur répond D/);
  assert.match(said(page), /chances de gain : 56\u00a0% → \d+/);
  act('lesson', { action: 'undo' });
  await until((p) => p.kind === 'lecon' && p.lines.length === 0 && p.moves.includes('g7g6'));
  act('attempt', { move: 'a7a6' });
  // Dxf7 mat : la partie d'essai s'arrête là.
  page = await until((p) => /Fin : mat/.test(said(p)));
  assert.deepEqual(page.moves, []);
  act('back');
  page = await until((p) => p.kind === 'bilan');
  assert.equal(page.index, 0);
  act('back');
  await until((p) => p.kind === 'historique');
});
