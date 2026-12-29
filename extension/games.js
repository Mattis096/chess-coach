// Une partie jugée : liste des coups, courbe, résumé, statistiques et export PGN.
//
// Fonctions pures, sans DOM ni moteur ni stockage.
(() => {
  const { parseFen } = globalThis.ChessCoachPosition;
  const { convert } = globalThis.ChessCoachNotation;

  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -';
  const FAULTS = ['gaffe', 'erreur', 'imprecision'];
  const MARKS = { gaffe: '??', erreur: '?', imprecision: '?!' };
  const NAGS = { gaffe: '$4', erreur: '$2', imprecision: '$6' };
  /** Sous ce nombre de coups jugés, une moyenne ne veut rien dire. */
  const ENOUGH_MOVES = 8;

  /** Mêmes seuils que `Class::of` dans engine/src/judge.rs. */
  function classOf(loss) {
    return loss >= 0.25 ? 'gaffe' : loss >= 0.15 ? 'erreur' : loss >= 0.08 ? 'imprecision' : 'bon';
  }

  /**
   * Tous les coups, dans l'ordre. `played` : { fen, move, san, theory } ; `verdicts` : jugements
   * des coups du joueur. Un coup de l'ordinateur se lit entre deux jugements : le joueur avait
   * `after` chances avant lui, et `before` chances ensuite. Classe nulle : coup non jugé.
   */
  function timeline({ side, played, verdicts }) {
    const byPly = new Map(verdicts.map((v) => [v.ply, v]));
    return played.map(({ fen, move, san, theory }) => {
      const { ply, side: mover } = parseFen(fen);
      const mine = mover === side;
      const base = { ply, fen, move, san, mine, theory, side: mover, class: theory ? 'theorie' : null };
      if (mine) {
        const verdict = byPly.get(ply) ?? null;
        return { ...base, verdict, class: verdict?.class ?? base.class, chances: verdict?.chances ?? null };
      }
      const before = byPly.get(ply - 1)?.chances?.[1];
      const after = byPly.get(ply + 1)?.chances?.[0];
      if (theory || before === undefined || after === undefined) return { ...base, chances: null };
      // Vu par l'ordinateur : ce que le joueur gagne, il le perd.
      return { ...base, class: classOf(after - before), chances: [1 - before, 1 - after] };
    });
  }

  /** Chances de gain du joueur, position par position : { ply, chance }. Les trous restent des trous. */
  function curve({ verdicts, result, side }) {
    const points = new Map();
    for (const { ply, chances } of verdicts) {
      if (!chances) continue;
      points.set(ply, chances[0]);
      points.set(ply + 1, chances[1]);
    }
    if (result?.ply !== undefined) {
      points.set(result.ply, result.winner ? Number(result.winner === side) : 0.5);
    }
    return [...points].map(([ply, chance]) => ({ ply, chance })).sort((a, b) => a.ply - b.ply);
  }

  /** `finale` : six pièces au plus hors rois et pions. Avant le 11e coup : `ouverture`. */
  function phaseOf(fen) {
    const { board, ply } = parseFen(fen);
    const pieces = board.filter((p) => p && !'kKpP'.includes(p)).length;
    if (pieces <= 6) return 'finale';
    return ply < 22 ? 'ouverture' : 'milieu';
  }

  /** Ce qui reste dans l'index, pour l'historique et les statistiques sans relire chaque partie. */
  function summarize({ id, date, side, bot, result, opening, verdicts, solved = {} }) {
    const judged = verdicts.filter((v) => v.class && !v.failed);
    const phases = {};
    let total = 0;
    for (const v of judged) {
      const phase = (phases[phaseOf(v.fen)] ??= { moves: 0, loss: 0 });
      phase.moves++;
      phase.loss += v.loss;
      total += v.loss;
    }
    const faults = judged
      .filter((v) => FAULTS.includes(v.class))
      .map((v) => ({
        ply: v.ply, class: v.class, theme: v.theme ?? null, solved: solved[v.ply] === 'trouve',
      }));
    return {
      id, date, side, bot, result, opening, phases, faults,
      moves: judged.length,
      loss: judged.length > 0 ? total / judged.length : null,
    };
  }

  const count = (faults, name) => faults.filter((f) => f.class === name).length;

  /** Fautes fréquentes, phases et évolution. `games` : résumés, du plus récent au plus ancien. */
  function statistics(games) {
    const themes = new Map();
    const phases = {};
    for (const { faults, phases: own } of games) {
      for (const { theme } of faults) if (theme) themes.set(theme, (themes.get(theme) ?? 0) + 1);
      for (const [name, { moves, loss }] of Object.entries(own)) {
        const phase = (phases[name] ??= { moves: 0, loss: 0 });
        phase.moves += moves;
        phase.loss += loss;
      }
    }
    return {
      games: games.length,
      moves: games.reduce((sum, g) => sum + g.moves, 0),
      unsolved: games.reduce((sum, g) => sum + g.faults.filter((f) => !f.solved).length, 0),
      themes: [...themes].map(([theme, times]) => ({ theme, times })).sort((a, b) => b.times - a.times),
      phases: Object.entries(phases)
        .filter(([, { moves }]) => moves >= ENOUGH_MOVES)
        .map(([name, { moves, loss }]) => ({ name, moves, loss: loss / moves })),
      trend: games
        .filter((g) => g.moves >= ENOUGH_MOVES)
        .map((g) => ({
          id: g.id, date: g.date, loss: g.loss, blunders: count(g.faults, 'gaffe'),
        }))
        .reverse(),
    };
  }

  // --- PGN ---

  const tag = (name, value) => `[${name} "${String(value).replace(/[\\"]/g, '\\$&')}"]`;

  function resultCode(result) {
    if (!result) return '*';
    return result.winner === 1 ? '1-0' : result.winner === 2 ? '0-1' : '1/2-1/2';
  }

  /** Coups qui s'enchaînent sans trou jusqu'à la fin : un PGN ne peut pas sauter de coup. */
  function unbroken(moves) {
    let from = moves.length - 1;
    while (from > 0 && moves[from].ply === moves[from - 1].ply + 1) from--;
    return moves.slice(Math.max(from, 0));
  }

  function toPgn({ date, side, bot, result, opening }, all) {
    const moves = unbroken(all);
    const day = new Date(date);
    const two = (n) => String(n).padStart(2, '0');
    const names = side === 1 ? ['Joueur', bot] : [bot, 'Joueur'];
    const code = resultCode(result);
    const tags = [
      tag('Event', 'Partie contre l’ordinateur'),
      tag('Site', 'https://www.chess.com/play/computer'),
      tag('Date', `${day.getFullYear()}.${two(day.getMonth() + 1)}.${two(day.getDate())}`),
      tag('Round', '-'),
      tag('White', names[0]),
      tag('Black', names[1]),
      tag('Result', code),
    ];
    if (opening) tags.push(tag('ECO', opening.code), tag('Opening', opening.name));
    const first = moves[0]?.fen;
    if (first && !first.startsWith(START)) tags.push(tag('SetUp', '1'), tag('FEN', first));

    const words = [];
    let numbered = false;
    for (const { ply, san, side: mover, verdict, class: quality } of moves) {
      const number = Math.floor(ply / 2);
      if (mover === 1) words.push(`${number}.`);
      else if (!numbered) words.push(`${number}...`);
      numbered = true;
      words.push(convert(san, 'en'));
      if (NAGS[quality]) words.push(NAGS[quality]);
      if (verdict && NAGS[quality]) {
        const [before, after] = verdict.chances.map((x) => `${Math.round(100 * x)} %`);
        const text = `Mieux : ${convert(verdict.bestSan, 'en')}. Chances de gain ${before} -> ${after}`;
        words.push(...`{${text}}`.split(' '));
        numbered = false;
      }
    }
    words.push(code);
    const lines = [''];
    for (const word of words) {
      const line = lines.at(-1);
      if (line && line.length + word.length + 1 > 79) lines.push(word);
      else lines[lines.length - 1] = line ? `${line} ${word}` : word;
    }
    return `${tags.join('\n')}\n\n${lines.join('\n')}\n`;
  }

  globalThis.ChessCoachGames = Object.freeze({
    FAULTS, MARKS, classOf, timeline, curve, phaseOf, summarize, statistics, count, resultCode, toPgn,
  });
})();
