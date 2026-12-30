// Pages qui remplacent le jeu dans le panneau : bilan d'une partie, exercices, historique.
//
// Ce module décide quoi montrer et demande ce qu'il lui manque ; il ne lit jamais la page.
(() => {
  const { parseFen, castlingOntoRook } = globalThis.ChessCoachPosition;
  const { createJournal, worst, moveNumber } = globalThis.ChessCoachJournal;
  const Games = globalThis.ChessCoachGames;
  const Texts = globalThis.ChessCoachTexts;
  const store = globalThis.ChessCoachStore;

  /** Temps pour juger un coup, et pour chercher les raisons du meilleur. */
  const JUDGE_MS = 1000;
  const EXPLAIN_MS = 1000;
  /** Exercices d'une même série tirée de l'historique. */
  const SERIES = 10;

  const squareIndex = (name) => (Number(name[1]) - 1) * 8 + name.charCodeAt(0) - 97;
  /** Une promotion se fait toujours sur la dernière rangée : la 8 pour les blancs. */
  const arrowOf = (uci, bad = false) => ({
    from: squareIndex(uci.slice(0, 2)), to: squareIndex(uci.slice(2, 4)), bad,
    promotion: uci[4] && (uci[3] === '8' ? uci[4].toUpperCase() : uci[4]),
  });

  /** Partie à montrer, à partir de ce qui a été enregistré. */
  function fromRecord(record) {
    const journal = createJournal();
    for (const { ply, fen, side } of record.positions) journal.fill({ ply, fen, side });
    for (const verdict of record.verdicts) journal.setVerdict(verdict.ply, verdict.to, verdict);
    return { ...record, journal, solved: record.solved ?? {} };
  }

  function toRecord(game) {
    const { id, date, side, bot, result, opening, solved, journal } = game;
    return {
      id, date, side, bot, result, opening, solved,
      positions: journal.before(Infinity),
      verdicts: journal.verdicts(side),
    };
  }

  /**
   * `host` : { show(page), close(), progress(text), request(message), send(message), save(game),
   * live(id) }, où `live` rend la partie en cours si elle porte ce numéro, sinon `null`.
   * `request` passe par la file des recherches, `send` par les réponses instantanées ; les deux
   * renvoient `null` si la page n'est plus autorisée.
   */
  function createReview(host) {
    /** Change à chaque nouvelle page : une réponse attendue par l'ancienne est abandonnée. */
    let token = 0;
    let page = null;
    /** Partie affichée par le bilan : { game, moves, report, index }. */
    let current = null;
    /** Série en cours : { items, step, back, state }. */
    let series = null;
    let fromHistory = false;

    const watch = () => {
      const mine = ++token;
      return () => mine !== token;
    };

    function show(next) {
      page = next;
      host.show(next);
    }

    function close() {
      token++;
      current = series = null;
      fromHistory = false;
      if (page) show(null);
      host.close();
    }

    const historyBefore = (game, ply) => game.journal.before(ply).map((old) => old.fen);

    // --- Bilan ---

    /** Juge ce qui ne l'est pas encore, puis affiche. */
    async function open(game) {
      const stale = watch();
      const refused = new Set();
      for (;;) {
        const waiting = game.journal.pending(game.side);
        if (waiting.length === 0) break;
        const text = waiting.length > 1 ? `Bilan : encore ${waiting.length} coups…` : 'Bilan : dernier coup…';
        host.progress(text);
        if (fromHistory) show({ kind: 'attente', text, back: 'Retour à l’historique' });
        const { from, to } = waiting.at(-1);
        const reply = await host.request({
          type: 'judge', fen: from.fen, after: to.fen, history: historyBefore(game, from.ply), ms: JUDGE_MS,
        });
        if (stale() || !reply) return;
        // Interrompu une fois : on recommence. Deux fois de suite : on passe.
        if (reply.cancelled && !refused.has(from.ply)) {
          refused.add(from.ply);
          continue;
        }
        applyVerdict(game.journal, from, to, reply);
      }
      const report = await host.send({ type: 'opening', fens: historyBefore(game, Infinity) });
      if (stale() || !report) return;
      if (report.ok && report.name) game.opening = { name: report.name, code: report.code };
      host.save(game);
      current = { game, report, index: null, moves: [] };
      refresh();
      select(null);
    }

    /** Relit les jugements : ceux d'une partie en cours ont pu être complétés. */
    function refresh() {
      const { game, report } = current;
      const verdicts = game.journal.verdicts(game.side);
      current.verdicts = verdicts;
      current.moves = report.ok ? Games.timeline({
        side: game.side, played: report.played, verdicts, result: game.result,
      }) : [];
      current.curve = Games.curve({ verdicts, result: game.result, side: game.side });
    }

    const faultsOf = () => current.moves.filter((m) => m.mine && Games.FAULTS.includes(m.class));

    function summary(verdicts) {
      const count = (name) => verdicts.filter((v) => v.class === name).length;
      const book = count('theorie') > 0 ? ` (dont ${count('theorie')} de théorie)` : '';
      const faults = [['gaffe', 'gaffe'], ['erreur', 'erreur'], ['imprecision', 'imprécision']]
        .filter(([name]) => count(name) > 0)
        .map(([name, word]) => Texts.plural(count(name), word));
      return `${Texts.plural(verdicts.length, 'coup')}${book} : ${faults.join(', ') || 'aucune faute'}`;
    }

    /** Affiche le coup numéro `index`, ou la vue d'ensemble si `index` est nul. */
    function select(index) {
      const { game, moves, verdicts, curve } = current;
      const stale = watch();
      current.index = index;
      const faults = faultsOf();
      const base = {
        kind: 'bilan',
        summary: verdicts.length > 0 ? summary(verdicts) : 'Rien à juger',
        flipped: game.side === 2,
        moves: moves.map(({ ply, san, side, mine, class: name, quality }) => ({
          ply, san, side, mine, class: name, quality,
        })),
        curve,
        index,
        faults: faults.length,
        nextFault: faults.some((m) => index === null || m.ply > moves[index].ply),
        pgn: moves.length > 0 ? Games.toPgn(game, moves) : null,
        file: `${new Date(game.date).toISOString().slice(0, 10)}-${game.bot}.pgn`.replace(/[^\w.-]+/g, '-'),
        back: fromHistory ? 'Retour à l’historique' : 'Retour à la partie',
      };
      const detail = index === null ? overview() : moveDetail(moves[index]);
      show({ ...base, ...detail });
      const move = moves[index];
      if (move?.verdict && needsReasons(move)) explainBest(game, move.verdict, stale, () => {
        show({ ...base, ...moveDetail(move) });
      });
    }

    const needsReasons = ({ class: quality, verdict }) => Games.FAULTS.includes(quality) && !verdict.reasons;

    /** Ouverture, et endroit où la partie a quitté le livre. */
    function overview() {
      const { game, report, moves, verdicts } = current;
      if (verdicts.length === 0) {
        return {
          title: moves.length > 0
            ? 'Aucun de tes coups n’a pu être jugé.'
            : 'Je n’ai pas vu tes coups, et la liste de la page est illisible.',
        };
      }
      const players = [
        { name: 'Toi', side: game.side, ...Games.report(moves, true) },
        { name: game.bot, side: 3 - game.side, ...Games.report(moves, false) },
      ];
      const lines = [];
      if (faultsOf().length === 0) lines.push({ text: 'Aucune faute relevée sur ces coups.' });
      if (!report.ok || (!report.name && !report.exit)) return { players, title: 'Ouverture inconnue', lines };
      const title = report.name ? `Ouverture : ${report.name} (${report.code})` : 'Ouverture : hors du livre';
      const plans = report.name ? Texts.plans(report, game.side) : [];
      const { exit } = report;
      if (!exit) {
        lines.push({ text: 'Toute la partie est restée dans la théorie.' });
        return { players, title, lines: [...lines, ...plans] };
      }
      const { board, ply, side } = parseFen(exit.fen);
      lines.push({ text: `${Texts.whoLeft(exit, game.side)}.` });
      if (exit.moves.length === 0) return { players, title, lines: [...lines, ...plans] };
      lines.push({ text: `Le livre propose : ${Texts.theoryList(exit.moves)}.` });
      const verdict = game.journal.verdict(ply);
      if (side === game.side && verdict?.class === 'bon') {
        lines.push({ minor: true, text: `Ton coup reste bon : chances de gain ${Texts.chances(verdict.chances)}.` });
      }
      return {
        players,
        title,
        board,
        arrows: [arrowOf(exit.played, true), arrowOf(exit.moves[0].move)],
        better: 'théorie',
        lines: [...lines, ...plans],
      };
    }

    function moveDetail(move) {
      const { board } = parseFen(move.fen);
      const name = Texts.QUALITY_NAMES[move.quality];
      const head = `${moveNumber(move.ply)} ${move.san}`;
      const title = name ? `${head} : ${name}` : head;
      const fault = Games.FAULTS.includes(move.class);
      /** À côté de l'échiquier, puis dessous. */
      const [aside, lines] = [[], []];
      if (move.chances) {
        const whose = move.mine ? 'Chances de gain' : 'Chances de l’ordinateur';
        aside.push({ text: `${whose} : ${Texts.chances(move.chances)}` });
      }
      const landing = castlingOntoRook(board, move.move)?.king ?? squareIndex(move.move.slice(2, 4));
      const badge = move.quality && { square: landing, quality: move.quality };
      const page = { title, board, arrows: [arrowOf(move.move, fault)], badge, quality: move.quality, aside, lines };
      if (move.class === 'theorie') lines.push({ text: 'Coup de théorie.' });
      else if (!move.class) lines.push({ minor: true, text: 'Coup non jugé.' });
      const v = move.verdict;
      if (!v?.bestSan) return page;
      if (!fault) {
        if (v.best !== v.played) lines.push({ minor: true, text: `Le moteur jouait ${v.bestSan}.` });
        return page;
      }
      page.arrows.push(arrowOf(v.best));
      if (v.theme) aside.push({ text: `En cause : ${Texts.THEME_NAMES[v.theme]}.` });
      if (v.reply.length > 0) aside.push({ text: `Puni par : ${v.reply.slice(0, 4).join(' ')}` });
      if (v.missedMate) aside.push({ text: `Mat en ${v.missedMate} manqué.` });
      lines.push(...bestLines(v));
      return page;
    }

    /** Le meilleur coup, ses raisons si elles sont connues, et la suite calculée. */
    function bestLines(v) {
      const lines = [{ text: `Mieux : ${v.bestSan}` }];
      for (const reason of v.reasons ?? []) lines.push({ text: reason.text });
      if (!v.reasons) lines.push({ minor: true, text: 'Recherche de la raison…' });
      lines.push({ minor: true, text: `Suite : ${v.line.slice(0, 6).join(' ')}` });
      return lines;
    }

    /** Cherche les raisons du meilleur coup, puis appelle `render` si la page n'a pas changé. */
    async function explainBest(game, v, stale, render) {
      const reply = await host.request({
        type: 'explain', fen: v.fen, history: historyBefore(game, v.ply), move: v.best, ms: EXPLAIN_MS,
      });
      if (!reply) return;
      if (reply.ok) {
        v.reasons = reply.reasons;
        // Gardées avec la partie : pas de second calcul en y revenant.
        const { ply, to } = v;
        game.journal.setVerdict(ply, to, { ...game.journal.verdict(ply), reasons: reply.reasons });
        host.save(game);
      }
      if (stale()) return;
      const missing = !v.reasons;
      v.reasons ??= [];
      render();
      // Pas de réponse : on réessaiera au prochain affichage.
      if (missing) delete v.reasons;
    }

    // --- Exercices : retrouver le bon coup ---

    /** `items` : { game, verdict }. */
    function drill(items, back) {
      if (items.length === 0) return;
      series = { items, back, step: 0, solved: 0 };
      exercise(0);
    }

    async function exercise(step) {
      const stale = watch();
      const { game, verdict } = series.items[step];
      Object.assign(series, { step, state: 'cherche', tries: 0, clue: false, last: null });
      const reply = await host.send({ type: 'legal', fen: verdict.fen });
      if (stale() || !reply) return;
      series.legal = reply.ok ? reply.moves : [];
      series.game = game;
      series.verdict = verdict;
      showExercise();
    }

    function showExercise() {
      const { verdict: v, game, step, items, state, last, clue } = series;
      const { board } = parseFen(v.fen);
      const lines = [];
      const arrows = [];
      const done = state === 'trouve' || state === 'vu';
      if (!done) {
        lines.push({ text: `Tu avais joué ${v.playedSan}. Trouve mieux.` });
        arrows.push(arrowOf(v.played, true));
        if (clue) lines.push({ text: `Pièce à jouer : celle en ${v.best.slice(0, 2)}.` });
      }
      if (state === 'verifie') lines.push({ minor: true, text: 'Vérification du coup…' });
      if (state === 'rate' && last) lines.push(last);
      if (state === 'trouve') lines.push({ text: last.text });
      if (done) {
        arrows.push(arrowOf(v.best));
        lines.push(...bestLines(v));
      }
      show({
        kind: 'exercice',
        title: `${moveNumber(v.ply)} À toi de jouer, avec les ${game.side === 1 ? 'blancs' : 'noirs'}`,
        summary: `Exercice ${step + 1} sur ${items.length}`,
        board,
        flipped: game.side === 2,
        arrows,
        moves: state === 'verifie' || done ? [] : series.legal,
        lines,
        state,
        clue,
        last: step === items.length - 1,
        back: series.back.label,
      });
    }

    /** Le joueur propose un coup. Un autre bon coup que celui du moteur est accepté. */
    async function attempt(uci) {
      if (!series || !['cherche', 'rate'].includes(series.state) || !series.legal.includes(uci)) return;
      const stale = watch();
      const { verdict: v, game } = series;
      if (uci === v.best) return solved(`${v.bestSan} : c’est le meilleur coup.`);
      series.state = 'verifie';
      showExercise();
      const reply = await host.request({
        type: 'judge', move: uci, fen: v.fen, history: historyBefore(game, v.ply), ms: JUDGE_MS,
      });
      if (stale() || !reply) return;
      if (reply.ok && ['bon', 'theorie'].includes(reply.class)) {
        return solved(`${reply.playedSan} : bon coup aussi.`);
      }
      series.state = 'rate';
      series.tries++;
      if (!reply.ok) {
        series.last = { minor: true, text: 'Coup non vérifié, réessaie.' };
      } else {
        const answer = reply.reply.length > 0 ? ` Réponse : ${reply.reply[0]}.` : '';
        series.last = {
          text: `${reply.playedSan} ne suffit pas : chances de gain ${Texts.chances(reply.chances)}.${answer}`,
        };
      }
      showExercise();
    }

    function solved(text) {
      series.last = { text };
      // Trouvé après un indice ou un essai raté : il reviendra dans une autre série.
      finishExercise('trouve', series.tries === 0 && !series.clue ? 'trouve' : 'aide');
    }

    function finishExercise(state, mark) {
      const stale = watch();
      const { game, verdict } = series;
      series.state = state;
      game.solved[verdict.ply] = mark;
      host.save(game);
      showExercise();
      if (!verdict.reasons) explainBest(game, verdict, stale, showExercise);
    }

    const itemsOf = (game, verdicts) => verdicts.map((verdict) => ({ game, verdict }));

    // --- Historique ---

    async function history() {
      const stale = watch();
      current = series = null;
      fromHistory = true;
      const games = await store.list();
      if (stale()) return;
      show({
        kind: 'historique',
        games: games.map(({ id, date, side, bot, result, opening, moves, loss, faults }) => ({
          id, date, side, bot, moves, loss,
          opening: opening?.name ?? null,
          outcome: !result ? 'inachevée' : !result.winner ? 'nulle' : result.winner === side ? 'gagnée' : 'perdue',
          blunders: Games.count(faults, 'gaffe'),
          mistakes: Games.count(faults, 'erreur'),
        })),
        stats: Games.statistics(games),
        back: 'Retour à la partie',
      });
    }

    /** Partie enregistrée, ou celle en cours si c'est elle : il ne doit y en avoir qu'une copie. */
    async function gameOf(id) {
      const live = host.live(id);
      if (live) return live;
      const record = await store.load(id);
      return record && fromRecord(record);
    }

    async function openGame(id) {
      const stale = watch();
      const game = await gameOf(id);
      if (stale()) return;
      if (game) open(game);
      else history();
    }

    /** Fautes pas encore trouvées sans aide, des parties les plus récentes aux plus anciennes. */
    async function drillAll() {
      const stale = watch();
      const items = [];
      for (const { id, faults } of await store.list()) {
        if (items.length >= SERIES) break;
        const waiting = new Set(faults.filter((f) => !f.solved).map((f) => f.ply));
        if (waiting.size === 0) continue;
        const game = await gameOf(id);
        if (stale()) return;
        if (!game) continue;
        items.push(...itemsOf(game, game.journal.verdicts(game.side).filter((v) => waiting.has(v.ply))));
      }
      if (!stale()) drill(items.slice(0, SERIES), { label: 'Retour à l’historique', go: history });
    }

    function backToReview() {
      series = null;
      refresh();
      select(null);
    }

    function back() {
      if (series) return series.back.go();
      if (page && page.kind !== 'historique' && fromHistory) return history();
      close();
    }

    const actions = {
      history,
      openGame: ({ id }) => openGame(id),
      removeGame: async ({ id }) => {
        await store.remove(id);
        if (page?.kind === 'historique') history();
      },
      clearGames: async () => {
        await store.clear();
        if (page?.kind === 'historique') history();
      },
      drillAll,
      back,
      select: ({ index }) => {
        if (current && !series && (index === null || current.moves[index])) select(index);
      },
      fault: () => {
        if (!current || series) return;
        const { index, moves } = current;
        const next = faultsOf().find((m) => index === null || m.ply > moves[index].ply);
        if (next) select(moves.indexOf(next));
      },
      drill: () => {
        if (!current || series) return;
        // Les plus graves d'abord.
        const items = itemsOf(current.game, worst(current.verdicts, Infinity));
        drill(items, { label: 'Retour au bilan', go: backToReview });
      },
      attempt: ({ move }) => attempt(move),
      clue: () => {
        if (!series || !['cherche', 'rate'].includes(series.state)) return;
        series.clue = true;
        showExercise();
      },
      reveal: () => {
        if (series && ['cherche', 'rate'].includes(series.state)) finishExercise('vu', 'vu');
      },
      nextExercise: () => {
        if (!series) return;
        if (series.step + 1 < series.items.length) exercise(series.step + 1);
        else series.back.go();
      },
    };

    return {
      open,
      close,
      isOpen: () => page !== null,
      /** `false` si l'action ne concerne pas ces pages. */
      act(name, message) {
        if (!Object.hasOwn(actions, name)) return false;
        actions[name](message);
        return true;
      },
    };
  }

  /**
   * Range un jugement dans le journal, et la position intermédiaire qu'il a permis de retrouver.
   * Un coup jugé une seconde fois est marqué `checked` ; si le moteur n'a pas pu répondre, le
   * premier jugement reste.
   */
  function applyVerdict(journal, from, to, reply) {
    if (reply.ok && to.ply === from.ply + 2) {
      const middle = parseFen(reply.next);
      if (middle) journal.fill(middle);
    }
    const known = journal.verdict(from.ply);
    const verdict = reply.ok ? reply : known ?? { failed: true };
    journal.setVerdict(from.ply, to.ply, known ? { ...verdict, checked: true } : verdict);
  }

  globalThis.ChessCoachReview = Object.freeze({ createReview, applyVerdict, toRecord, fromRecord, JUDGE_MS });
})();
