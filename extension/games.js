// Une partie jugée : liste des coups, courbe, résumé, statistiques et export PGN.
//
// Fonctions pures, sans DOM ni moteur ni stockage.
(() => {
  const { parseFen } = globalThis.ChessCoachPosition;
  const { convert } = globalThis.ChessCoachNotation;
  const { isDue, faultCard } = globalThis.ChessCoachRevision;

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
  function timeline({ side, played, verdicts, result = null }) {
    const byPly = new Map(verdicts.map((v) => [v.ply, v]));
    /** Chances du joueur une fois la partie finie par le coup joué à `ply`. */
    const ending = (ply) => {
      if (result?.ply !== ply + 1) return undefined;
      return result.winner ? Number(result.winner === side) : 0.5;
    };
    return played.map(({ fen, move, san, theory, sacrifice = false }) => {
      const { ply, side: mover } = parseFen(fen);
      const mine = mover === side;
      const base = { ply, fen, move, san, mine, theory, side: mover, class: theory ? 'theorie' : null };
      const rated = (entry, facts) => ({ ...entry, quality: qualityOf({ ...entry, sacrifice, ...facts }) });
      if (mine) {
        const verdict = byPly.get(ply) ?? null;
        const entry = { ...base, verdict, class: verdict?.class ?? base.class, chances: verdict?.chances ?? null };
        return rated(entry, { theme: verdict?.theme, best: Boolean(verdict?.best) && verdict.best === verdict.played });
      }
      const previous = byPly.get(ply - 1);
      const before = previous?.chances?.[1];
      const after = byPly.get(ply + 1)?.chances?.[0] ?? ending(ply);
      if (theory || before === undefined || after === undefined) return rated({ ...base, chances: null });
      // Vu par l'ordinateur : ce que le joueur gagne, il le perd. Son meilleur coup est la réponse
      // que le moteur attendait en jugeant le coup du joueur.
      const entry = { ...base, class: classOf(after - before), chances: [1 - before, 1 - after] };
      return rated(entry, { best: previous.reply?.[0] === san });
    });
  }

  // --- Qualité fine, précision et comparaison des deux camps, pour le bilan ---

  /** De la meilleure à la pire. */
  const QUALITIES = [
    'brillant', 'meilleur', 'excellent', 'bon', 'theorie', 'imprecision', 'erreur', 'manque', 'gaffe',
  ];
  /** Perte de chances sous laquelle un coup est excellent, sans être le meilleur du calcul. */
  const EXCELLENT = 0.02;
  const MISSED = ['gain-manque', 'mat-manque'];

  /**
   * Précise la classe d'un coup. `brillant` : une pièce sacrifiée, sans perdre l'avantage, dans un
   * coup au moins excellent. `manque` : la faute est d'avoir laissé passer un gain ou un mat.
   */
  function qualityOf({ class: name, chances, best = false, sacrifice = false, theme = null }) {
    if (FAULTS.includes(name)) return MISSED.includes(theme) ? 'manque' : name;
    if (name !== 'bon') return name ?? null;
    const loss = chances ? chances[0] - chances[1] : Infinity;
    if (!best && loss >= EXCELLENT) return 'bon';
    if (sacrifice && chances?.[1] >= 0.5) return 'brillant';
    return best ? 'meilleur' : 'excellent';
  }

  /**
   * Précision d'un coup, de 0 à 100, d'après les chances perdues. Courbe publiée par Lichess ;
   * celle de chess.com est secrète, les deux nombres ne sont donc pas comparables au point près.
   */
  function accuracyOf([before, after]) {
    const lost = 100 * Math.max(0, before - after);
    return Math.min(100, Math.max(0, 103.1668 * Math.exp(-0.04354 * lost) - 3.1669));
  }

  const mean = (list) => (list.length > 0 ? list.reduce((a, b) => a + b, 0) / list.length : null);

  /** Pastille d'une phase, d'après la précision moyenne. */
  const GRADES = [[92, 'meilleur'], [84, 'excellent'], [74, 'bon'], [62, 'imprecision'], [48, 'erreur'], [0, 'gaffe']];
  const gradeOf = (accuracy) => GRADES.find(([least]) => accuracy >= least)[1];

  /** Précision, nombre de coups par qualité et note de chaque phase, pour un camp de `timeline`. */
  function report(moves, mine) {
    const own = moves.filter((m) => m.mine === mine);
    const scores = (list) => list.filter((m) => m.chances).map((m) => accuracyOf(m.chances));
    const counts = Object.fromEntries(QUALITIES.map((q) => [q, own.filter((m) => m.quality === q).length]));
    const phases = Object.fromEntries(['ouverture', 'milieu', 'finale'].map((phase) => {
      const inside = own.filter((m) => phaseOf(m.fen) === phase);
      const accuracy = mean(scores(inside));
      if (accuracy !== null) return [phase, gradeOf(accuracy)];
      return [phase, inside.some((m) => m.quality === 'theorie') ? 'theorie' : null];
    }));
    return { accuracy: mean(scores(own)), counts, phases };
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
  function summarize({ id, date, side, bot, result, opening, verdicts, solved = {}, cards = {}, imported = false }) {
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
        phase: phaseOf(v.fen), card: cards[v.ply] ?? null,
      }));
    return {
      id, date, side, bot, result, opening, phases, faults, ...(imported && { imported }),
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

  /** Fautes à revoir maintenant : d'abord celles déjà travaillées, puis les nouvelles, récentes d'abord. */
  function dueFaults(games, now) {
    return games
      .flatMap(({ id, date, faults }) => faults.map((f) => ({ ...f, id, date, card: faultCard(f, date) })))
      .filter((f) => isDue(f.card, now))
      .sort((a, b) => Number(!a.card) - Number(!b.card) || (a.card?.due ?? 0) - (b.card?.due ?? 0) || b.date - a.date);
  }

  /** Prochaine révision prévue après `now`, ou nul. */
  function nextFault(games, now) {
    const later = games
      .flatMap(({ date, faults }) => faults.map((f) => faultCard(f, date)?.due))
      .filter((due) => due > now);
    return later.length > 0 ? Math.min(...later) : null;
  }

  const WEIGHTS = { gaffe: 3, erreur: 2, imprecision: 1 };
  /** Sous ce nombre de fautes, une habitude ne se distingue pas du hasard. */
  const ENOUGH_FAULTS = 5;
  const ENOUGH_ALIKE = 3;

  /**
   * Les trois habitudes qui coûtent le plus. La phase n'est citée que si elle réunit au moins trois
   * de ces fautes et plus de la moitié. `phase` : celle où un coup perd nettement plus qu'ailleurs.
   */
  function weaknesses(games) {
    const faults = games.flatMap((g) => g.faults).filter((f) => f.theme);
    if (faults.length < ENOUGH_FAULTS) return { faults: faults.length, habits: [], phase: null };
    const habits = [...new Set(faults.map((f) => f.theme))].map((theme) => {
      const alike = faults.filter((f) => f.theme === theme);
      const phases = ['ouverture', 'milieu', 'finale']
        .map((name) => ({ name, times: alike.filter((f) => f.phase === name).length }))
        .sort((a, b) => b.times - a.times);
      const [{ name, times }] = phases;
      return {
        theme,
        times: alike.length,
        weight: alike.reduce((sum, f) => sum + WEIGHTS[f.class], 0),
        phase: times >= ENOUGH_ALIKE && times > alike.length / 2 ? { name, times } : null,
      };
    }).filter((h) => h.times >= ENOUGH_ALIKE).sort((a, b) => b.weight - a.weight).slice(0, 3);
    const phases = statistics(games).phases.sort((a, b) => b.loss - a.loss);
    const clear = phases.length > 1 && phases[0].loss >= 1.3 * phases[1].loss;
    return { faults: faults.length, habits, phase: clear ? phases[0] : null };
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

  function toPgn({ date, side, bot, result, opening, imported = false }, all) {
    const moves = unbroken(all);
    const day = new Date(date);
    const two = (n) => String(n).padStart(2, '0');
    const names = side === 1 ? ['Joueur', bot] : [bot, 'Joueur'];
    const code = resultCode(result);
    const tags = [
      tag('Event', imported ? '?' : 'Partie contre l’ordinateur'),
      tag('Site', imported ? '?' : 'https://www.chess.com/play/computer'),
      tag('Date', `${day.getFullYear()}.${two(day.getMonth() + 1)}.${two(day.getDate())}`),
      tag('Round', '-'),
      tag('White', names[0]),
      tag('Black', names[1]),
      tag('Result', code),
    ];
    if (opening) tags.push(tag('ECO', opening.code), tag('Opening', opening.name));
    const first = moves[0]?.fen;
    if (first && !first.startsWith(START)) {
      // Colonnes des tours au lieu de `KQkq` : sans la variante, un logiciel refuserait le roque.
      if (/[a-h]/i.test(first.split(' ')[2])) tags.push(tag('Variant', 'Chess960'));
      tags.push(tag('SetUp', '1'), tag('FEN', first));
    }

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
    FAULTS, MARKS, QUALITIES, classOf, qualityOf, accuracyOf, report, timeline, curve, phaseOf, summarize, statistics, count, resultCode, toPgn,
    dueFaults, nextFault, weaknesses,
  });
})();
