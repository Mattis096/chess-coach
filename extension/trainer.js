// S'entraîner hors de la partie : menu, « Et si ? », ouvertures, finales, faiblesses, import PGN.
//
// Comme review.js, ce module décide quoi montrer et ne lit jamais la page. Les trois exercices sur
// échiquier partagent une même page, « lecon ».
(() => {
  const { parseFen } = globalThis.ChessCoachPosition;
  const { createJournal, moveNumber } = globalThis.ChessCoachJournal;
  const Games = globalThis.ChessCoachGames;
  const Texts = globalThis.ChessCoachTexts;
  const Revision = globalThis.ChessCoachRevision;
  const Pgn = globalThis.ChessCoachPgn;
  const Backup = globalThis.ChessCoachBackup;
  const ENDGAMES = globalThis.ChessCoachEndgames;
  const store = globalThis.ChessCoachStore;

  /** Réponse du moteur dans « Et si ? », puis dans une finale. Profondeur en demi-coups. */
  const REPLY_MS = 1000;
  const DUEL_MS = 400;
  const DEPTH = 24;
  /** Lignes d'ouverture dans une même série, dont celles jamais vues. */
  const LINES = 10;
  const NEW_LINES = 5;
  /** Erreurs sur un même coup d'ouverture avant de montrer la réponse. */
  const TRIES = 2;
  /** Nulle tenue pendant ce nombre de coups : l'exercice est réussi. */
  const HOLD = 20;
  /** Score, en centipions, sous lequel un gain ou une nulle n'est plus en vue. */
  const WINNING = 80;
  const HOLDING = -250;

  /**
   * `host` : { show(page), watch(), send(message), request(message), save(game), openGame(id),
   * drill(faults, back), close(), arrowOf(uci, bad) }. Voir review.js.
   */
  function createTrainer(host) {
    const { show, watch, send, request, arrowOf } = host;
    /** Page affichée ici : { back }, avec ce que font ses boutons. Nul : une autre page, ou le jeu. */
    let active = null;
    /** Lignes du livre, demandées une seule fois. */
    let book = null;
    /** Camp travaillé dans les ouvertures. */
    let side = 1;

    const enter = (page) => {
      active = page;
    };
    const step = (fen, move) => send({ type: 'step', fen, move });
    const sideName = (playing) => (playing === 1 ? 'blancs' : 'noirs');

    // --- Menu ---

    async function menu() {
      const stale = watch();
      enter({ back: host.close });
      const [games, cards] = await Promise.all([store.list(), store.cards()]);
      if (stale()) return;
      const now = Date.now();
      const due = Games.dueFaults(games, now).length;
      const next = Games.nextFault(games, now);
      const lines = Object.entries(cards).filter(([id, card]) => id.startsWith('ouverture:') && Revision.isDue(card, now));
      const done = ENDGAMES.filter(({ id }) => cards[`finale:${id}`]?.step > 0).length;
      show({
        kind: 'entrainement',
        back: 'Retour à la partie',
        items: [
          {
            action: 'drillAll', name: 'Revoir mes erreurs', disabled: due === 0, count: due,
            text: due > 0 ? `${Texts.plural(due, 'erreur')} à revoir`
              : next ? `Prochaine révision ${Revision.delay(next, now)}` : 'Rien à revoir : fais le bilan d’une partie',
          },
          {
            action: 'openings', name: 'Ouvertures', count: lines.length,
            text: lines.length > 0 ? `${Texts.plural(lines.length, 'ligne')} à revoir` : 'Apprendre les lignes du livre',
          },
          { action: 'endgames', name: 'Finales', text: `${done} réussies sur ${ENDGAMES.length}` },
          { action: 'weaknesses', name: 'Mes points faibles', text: 'Ce qui te coûte le plus, et comment le corriger' },
          { action: 'importPage', name: 'Importer une partie', text: 'Bilan d’une partie terminée, au format PGN' },
        ],
      });
    }

    // --- Points faibles ---

    async function weaknesses() {
      const stale = watch();
      enter({ back: menu });
      await store.upgrade();
      const games = await store.list();
      if (stale()) return;
      const { faults, habits, phase } = Games.weaknesses(games);
      show({
        kind: 'faiblesses',
        back: 'Retour à l’entraînement',
        summary: habits.length > 0
          ? `D’après ${Texts.plural(faults, 'faute')} dans ${Texts.plural(games.length, 'partie')}.`
          : 'Pas encore assez de fautes du même genre pour en tirer une habitude. Fais le bilan de quelques parties.',
        phase: phase && `C’est ${Texts.IN_PHASE[phase.name]} que tes coups perdent le plus.`,
        habits: habits.map(({ theme, times, phase: where }) => ({
          theme,
          title: Texts.HABITS[theme][0] + (where ? `, surtout ${Texts.IN_PHASE[where.name]}` : ''),
          text: `${times} fautes sur ${faults}${where ? `, dont ${where.times} ${Texts.IN_PHASE[where.name]}` : ''}.`,
          advice: Texts.HABITS[theme][1],
        })),
      });
    }

    /** Toutes les fautes de ce genre, même celles que la révision ne demande pas encore. */
    async function drillTheme({ theme }) {
      const stale = watch();
      const games = await store.list();
      if (stale()) return;
      const now = Date.now();
      const faults = games
        .flatMap(({ id, date, faults: own }) => own.map((f) => ({ ...f, id, date })))
        .filter((f) => f.theme === theme);
      const due = (f) => Number(!Revision.isDue(Revision.faultCard(f, f.date), now));
      faults.sort((a, b) => due(a) - due(b) || b.date - a.date);
      host.drill(faults, { label: 'Retour aux points faibles', go: weaknesses });
    }

    // --- Import d'une partie ---

    function importPage(error = null) {
      watch();
      enter({ back: menu });
      show({ kind: 'import', back: 'Retour à l’entraînement', error });
    }

    async function importGame({ text, side: playing }) {
      if (playing !== 1 && playing !== 2) return;
      const stale = watch();
      let read;
      try {
        read = Pgn.parsePgn(text);
      } catch (error) {
        return importPage(error.message);
      }
      const { tags, moves, code } = read;
      if (!Pgn.isOver(read)) return importPage('Cette partie n’est pas terminée. Seules les parties finies s’analysent.');
      const start = tags.FEN ?? '';
      const reply = await send({ type: 'replay', moves: moves.join(' '), start });
      if (stale() || !reply) return;
      if (!reply.ok) {
        const at = /^coup (\d+)/.exec(reply.error)?.[1];
        return importPage(at ? `Coup impossible : « ${moves[at - 1]} », au demi-coup ${at}.` : 'Position de départ illisible.');
      }
      const positions = reply.fens.map(parseFen);
      if (positions.some((p) => !p)) return importPage('Position illisible dans cette partie.');
      const id = Pgn.idOf(moves, playing, start);
      if (!(await store.load(id))) {
        const journal = createJournal();
        for (const { ply, fen, side: mover } of positions) journal.fill({ ply, fen, side: mover });
        const last = positions.at(-1);
        const mate = moves.at(-1).endsWith('#');
        const winner = mate ? 3 - last.side : Pgn.RESULTS[code];
        const bot = (playing === 1 ? tags.Black : tags.White)?.slice(0, 80);
        // Sans mat, la fin (abandon, temps) ne dit rien de la valeur du dernier coup : pas de `ply`.
        const result = mate ? { fin: 'mat', ply: last.ply, winner } : { winner };
        await host.save({
          id, side: playing, bot: bot && bot !== '?' ? bot : 'Adversaire', date: Pgn.dateOf(tags) ?? Date.now(),
          result, opening: null, solved: {}, imported: true, journal,
        });
      }
      if (!stale()) host.openGame(id);
    }

    // --- Sauvegarde ---

    /** Renvoie la phrase à afficher. */
    async function restore({ text }) {
      try {
        const { games, cards, refused } = Backup.unpack(text);
        const { added, known, dropped } = await store.restore(games, cards);
        const parts = [`${Texts.plural(added, 'partie')} ajoutée${added > 1 ? 's' : ''}`];
        if (known > 0) parts.push(`${known} déjà là`);
        if (refused > 0) parts.push(`${refused} illisible${refused > 1 ? 's' : ''}`);
        if (dropped > 0) parts.push(`${dropped} trop ancienne${dropped > 1 ? 's' : ''} laissée${dropped > 1 ? 's' : ''} de côté`);
        return `Sauvegarde relue : ${parts.join(', ')}.`;
      } catch (error) {
        return /quota/i.test(error.message) ? 'Pas assez de place : rien n’a été ajouté.' : error.message;
      }
    }

    // --- Duel contre le moteur, commun à « Et si ? » et aux finales ---

    /**
     * Joue `uci`, puis la réponse du moteur. Renvoie `null` si la page a changé, sinon
     * { mine, answer?, next?, error? } : positions après chaque coup, et analyse de la réponse.
     */
    async function exchange(fen, uci, history, ms, stale) {
      const mine = await step(fen, uci);
      if (stale() || !mine) return null;
      if (!mine.ok || mine.fin) return { mine, error: !mine.ok };
      const message = { type: 'analyse', fen: mine.fen, history: [...history, fen], depth: DEPTH, ms };
      let answer = await request(message);
      // Remplacé par un calcul de la partie : une seconde chance.
      if (!stale() && answer?.cancelled) answer = await request(message);
      if (stale() || !answer) return null;
      if (!answer.ok || !answer.move) return { mine, error: true };
      const next = await step(mine.fen, answer.move);
      if (stale() || !next) return null;
      return { mine, answer, next, error: !next.ok };
    }

    const ENDS = { mat: 'mat', pat: 'pat, partie nulle', nulle: 'partie nulle' };

    // --- Et si ? ---

    /** `from` : { fen, history, side, chance }, position où c'est au joueur. */
    async function explore(from, back) {
      const stale = watch();
      const first = await step(from.fen);
      if (stale() || !first?.ok) return;
      /** Un échange par entrée : `middle`, position après ton coup, puis `fen`, après la réponse. */
      const rounds = [{ fen: from.fen, moves: first.moves, chance: from.chance ?? null, lines: [], arrows: [] }];
      let busy = false;
      let note = null;

      function render() {
        const now = rounds.at(-1);
        const { board, ply } = parseFen(now.fen);
        show({
          kind: 'lecon',
          title: `${moveNumber(ply)} Et si tu jouais autre chose ?`,
          summary: 'Joue un coup : le moteur répond.',
          board, flipped: from.side === 2, arrows: now.arrows,
          moves: busy ? [] : now.moves,
          lines: busy ? [{ minor: true, text: 'Le moteur cherche sa réponse…' }] : [...(note ? [note] : []), ...now.lines],
          buttons: [{ action: 'undo', text: 'Reprendre le coup', disabled: busy || rounds.length === 1 }],
          back: 'Retour au bilan',
        });
      }

      async function play(uci) {
        const now = rounds.at(-1);
        if (busy || !now.moves.includes(uci)) return;
        const mineStale = watch();
        busy = true;
        note = null;
        render();
        const history = [...from.history, ...trail(rounds).slice(0, -1)];
        const done = await exchange(now.fen, uci, history, REPLY_MS, mineStale);
        if (!done) return;
        busy = false;
        if (done.error) {
          note = { minor: true, text: 'Le moteur n’a pas pu répondre, réessaie.' };
          return render();
        }
        const { mine, answer, next } = done;
        if (mine.fin) {
          rounds.push({ fen: mine.fen, moves: [], chance: null, arrows: [arrowOf(uci)], lines: [{ strong: true, text: `${mine.san} : ${ENDS[mine.fin]}.` }] });
          return render();
        }
        const chance = 1 - answer.chance;
        const lines = [
          { strong: true, text: `${mine.san}, et le moteur répond ${answer.san}` },
          {
            text: now.chance === null ? `Tes chances de gain : ${Texts.percent(chance)}`
              : `Tes chances de gain : ${Texts.chances([now.chance, chance])}`,
          },
        ];
        if (next.fin) lines.push({ text: `Fin : ${ENDS[next.fin]}.` });
        else if (answer.line.length > 1) lines.push({ minor: true, text: `Suite attendue : ${answer.line.slice(1, 6).join(' ')}` });
        rounds.push({ middle: mine.fen, fen: next.fen, moves: next.fin ? [] : next.moves, chance, lines, arrows: [arrowOf(answer.move, true)] });
        render();
      }

      enter({
        back,
        play,
        undo() {
          if (busy || rounds.length === 1) return;
          rounds.pop();
          note = null;
          render();
        },
      });
      render();
    }

    // --- Ouvertures ---

    const lineId = (line) => `ouverture:${side}:${line.moves.join('')}`;
    /** Une ligne ne s'apprend que si le joueur a au moins un coup à y trouver. */
    const ownLines = () => book.filter((l) => l.moves.length >= side);

    async function openings({ side: chosen } = {}) {
      const stale = watch();
      enter({ back: menu });
      if (chosen === 1 || chosen === 2) side = chosen;
      if (!book) {
        const reply = await send({ type: 'lines' });
        if (stale() || !reply?.ok) return;
        book = reply.lines;
      }
      const cards = await store.cards();
      if (stale()) return;
      const now = Date.now();
      const groups = new Map();
      for (const line of ownLines()) {
        const group = groups.get(line.name) ?? { name: line.name, code: line.code, lines: 0, known: 0, due: 0 };
        const card = cards[lineId(line)];
        group.lines++;
        if (card && Revision.isDue(card, now)) group.due++;
        else if (card) group.known++;
        groups.set(line.name, group);
      }
      const list = [...groups.values()];
      const due = list.reduce((sum, g) => sum + g.due, 0);
      show({
        kind: 'ouvertures', back: 'Retour à l’entraînement', side, openings: list,
        start: due > 0 ? `Réviser ${Texts.plural(due, 'ligne')}` : 'Apprendre de nouvelles lignes',
      });
    }

    /** `name` : toutes les lignes de cette ouverture. Sinon : celles à revoir, puis des nouvelles. */
    async function learn({ name = null }) {
      if (!book) return;
      const stale = watch();
      const cards = await store.cards();
      if (stale()) return;
      const now = Date.now();
      const all = ownLines().map((line) => ({ line, card: cards[lineId(line)] }));
      // Les plus ratées d'abord.
      const due = all.filter(({ card }) => card && Revision.isDue(card, now)).sort((a, b) => b.card.misses - a.card.misses);
      const chosen = name !== null ? all.filter(({ line }) => line.name === name)
        : [...due, ...all.filter(({ card }) => !card).slice(0, NEW_LINES)].slice(0, LINES);
      if (chosen.length > 0) lesson(chosen, 0);
    }

    async function lesson(items, rank) {
      const stale = watch();
      const { line } = items[rank];
      const playing = side;
      const state = { ply: 0, fen: null, legal: [], sans: [], tries: 0, clean: true, reveal: false, note: null, last: null, card: undefined };
      const over = () => state.ply >= line.moves.length;
      const title = `${line.name} (${line.code})`;

      function render() {
        const { board } = parseFen(state.fen);
        const lines = [];
        const text = state.sans.map((san, i) => (i % 2 === 0 ? `${i / 2 + 1}. ${san}` : san)).join(' ');
        if (state.note) lines.push(state.note);
        if (over()) {
          lines.push(...Texts.plans({ idea: line.idea, doubtful: false }, playing));
          lines.push({ minor: true, text: Revision.announce(state.card, Date.now()) });
        }
        if (text) lines.push({ minor: true, text });
        const arrows = [];
        if (state.reveal && !over()) arrows.push(arrowOf(line.moves[state.ply]));
        else if (state.last) arrows.push(arrowOf(state.last, true));
        const last = rank === items.length - 1;
        show({
          kind: 'lecon', title,
          summary: `Ligne ${rank + 1} sur ${items.length}, avec les ${sideName(playing)}`,
          board, flipped: playing === 2, arrows, moves: over() ? [] : state.legal, lines,
          state: over() && state.clean ? 'trouve' : '',
          buttons: over()
            ? [{ action: 'next', text: last ? 'Terminer' : 'Ligne suivante', primary: true }]
            : [{ action: 'hint', text: 'Voir le coup', disabled: state.reveal }],
          back: 'Retour aux ouvertures',
        });
      }

      /** Joue un coup de la ligne, puis ceux de l'adversaire. `false` si la page a changé. */
      async function advance(first) {
        for (let mine = first; !over() && (mine || state.ply % 2 !== playing - 1); mine = false) {
          const uci = line.moves[state.ply];
          const reply = await step(state.fen, uci);
          if (stale() || !reply?.ok) return false;
          Object.assign(state, { fen: reply.fen, legal: reply.moves, ply: state.ply + 1, last: mine ? null : uci });
          state.sans.push(reply.san);
        }
        return true;
      }

      let busy = true;
      enter({
        back: openings,
        async play(uci) {
          if (busy || over() || !state.legal.includes(uci)) return;
          if (uci !== line.moves[state.ply]) {
            const before = line.moves.slice(0, state.ply).join('');
            const known = book.some((l) => l.moves.join('').startsWith(before + uci));
            if (known) state.note = { text: 'Ce coup est aussi dans le livre, mais cette ligne en joue un autre.' };
            else {
              state.clean = false;
              state.tries++;
              state.reveal ||= state.tries >= TRIES;
              state.note = { text: state.reveal ? 'Voici le coup du livre : joue-le.' : 'Ce n’est pas le coup du livre. Réessaie.' };
            }
            return render();
          }
          busy = true;
          Object.assign(state, { tries: 0, reveal: false, note: null });
          if (!(await advance(true))) return;
          busy = false;
          if (over()) {
            const id = lineId(line);
            state.card = Revision.review((await store.cards())[id], state.clean, Date.now());
            await store.saveCard(id, state.card).catch(() => {});
            if (stale()) return;
            state.note = { text: state.clean ? 'Ligne connue, sans faute.' : 'Ligne terminée, avec des erreurs.' };
          }
          render();
        },
        hint() {
          if (busy || over()) return;
          state.clean = false;
          state.reveal = true;
          render();
        },
        next() {
          if (!over() || busy) return;
          if (rank + 1 < items.length) lesson(items, rank + 1);
          else openings();
        },
      });
      const start = await step(START);
      if (stale() || !start?.ok) return;
      Object.assign(state, { fen: start.fen, legal: start.moves });
      if (!(await advance(false))) return;
      busy = false;
      render();
    }

    // --- Finales ---

    async function endgames() {
      const stale = watch();
      enter({ back: menu });
      const cards = await store.cards();
      if (stale()) return;
      const now = Date.now();
      show({
        kind: 'finales', back: 'Retour à l’entraînement',
        endgames: ENDGAMES.map(({ id, name, goal }) => {
          const card = cards[`finale:${id}`];
          const status = !card ? 'jamais essayée' : Revision.isDue(card, now) ? 'à revoir' : 'réussie';
          return { id, name, text: `${goal === 'gain' ? 'À gagner' : 'Nulle à tenir'}, ${status}`, done: status === 'réussie' };
        }),
      });
    }

    async function endgame({ id }) {
      const lessonOf = ENDGAMES.find((e) => e.id === id);
      if (!lessonOf) return;
      const stale = watch();
      const { name, goal, until = 'mat', fen, tip } = lessonOf;
      const first = await step(fen);
      if (stale() || !first?.ok) return;
      const player = parseFen(fen).side;
      const own = (piece) => (player === 1 ? piece.toUpperCase() : piece);
      const foe = (piece) => (player === 1 ? piece : piece.toUpperCase());
      const count = (at, pieces) => parseFen(at).board.filter((p) => p && pieces.includes(p)).length;
      const majors = count(fen, [own('q'), own('r')]);
      const rounds = [{ fen, moves: first.moves, arrows: [], lines: [] }];
      /** Positions traversées, les deux camps compris, pour voir une répétition. */
      const seen = () => trail(rounds).map(keyOf);
      let [busy, clean, note, hint, end] = [false, true, null, null, null];
      let card;

      function render() {
        const now = rounds.at(-1);
        const { board } = parseFen(now.fen);
        const lines = [];
        if (note) lines.push(note);
        if (busy) lines.push({ minor: true, text: 'Le moteur joue…' });
        else lines.push(...now.lines);
        if (end) lines.push({ minor: true, text: Revision.announce(card, Date.now()) });
        lines.push({ minor: true, text: tip });
        const undo = { action: 'undo', text: 'Reprendre le coup', disabled: busy || rounds.length === 1 };
        const again = { action: 'again', text: end?.won ? 'Rejouer' : 'Recommencer', primary: Boolean(end), disabled: busy };
        show({
          kind: 'lecon', title: name,
          summary: goal === 'gain' ? `À toi de gagner, avec les ${sideName(player)}.` : `Tiens la nulle, avec les ${sideName(player)}.`,
          board, flipped: player === 2, arrows: hint ? [arrowOf(hint)] : now.arrows,
          moves: busy || end ? [] : now.moves, lines, state: end?.won ? 'trouve' : '',
          buttons: end ? (end.won ? [again] : [undo, again])
            : [undo, { action: 'hint', text: 'Voir un coup', disabled: busy || hint !== null }],
          back: 'Retour aux finales',
        });
      }

      async function finish(won, text) {
        end = { won };
        note = { text };
        const key = `finale:${id}`;
        card = Revision.review((await store.cards())[key], won && clean, Date.now());
        // Un échec compte une fois : reprendre le coup ensuite ne l'efface pas.
        clean = false;
        await store.saveCard(key, card).catch(() => {});
      }

      /** Dit si l'échange qui vient d'avoir lieu termine l'exercice : [réussi, phrase], sinon `null`. */
      function outcome({ mine, answer, next }) {
        const draw = (why) => [goal === 'nulle', goal === 'nulle' ? `Nulle : ${why}. Objectif atteint.` : `Nulle : ${why}. Il fallait gagner.`];
        const names = { pat: 'pat', nulle: 'plus personne ne peut gagner' };
        if (mine.fin === 'mat') return [true, `${mine.san} : mat. Objectif atteint.`];
        if (mine.fin) return draw(names[mine.fin]);
        if (next.fin === 'mat') return [false, `${answer.san} : tu es mat.`];
        if (next.fin) return draw(names[next.fin]);
        const keys = seen();
        if (keys.filter((k) => k === keys.at(-1)).length >= 3) return draw('même position trois fois');
        if (goal === 'gain') {
          if (until === 'promotion' && count(next.fen, [own('q'), own('r')]) > majors) return [true, 'Le pion est promu et la pièce tient. Objectif atteint.'];
          if (until === 'pion' && count(next.fen, [foe('p'), foe('q'), foe('r')]) === 0 && count(next.fen, [own('q')]) > 0) return [true, 'Le pion est tombé. Objectif atteint.'];
          return null;
        }
        const promoted = answer.move.length === 5 && !next.moves.some((m) => m.slice(2, 4) === answer.move.slice(2, 4));
        if (promoted) return [false, `${answer.san} : le pion est promu.`];
        if (rounds.length > HOLD) return [true, `Nulle tenue pendant ${HOLD} coups. Objectif atteint.`];
        return null;
      }

      async function play(uci) {
        const now = rounds.at(-1);
        if (busy || end || !now.moves.includes(uci)) return;
        const mineStale = watch();
        [busy, note, hint] = [true, null, null];
        render();
        const done = await exchange(now.fen, uci, trail(rounds).slice(0, -1), DUEL_MS, mineStale);
        if (!done) return;
        if (done.error) {
          busy = false;
          note = { minor: true, text: 'Le moteur n’a pas pu répondre, réessaie.' };
          return render();
        }
        const { mine, answer, next } = done;
        rounds.push({
          middle: next && mine.fen, fen: next?.fen ?? mine.fen, moves: next?.moves ?? [],
          arrows: [answer ? arrowOf(answer.move, true) : arrowOf(uci)],
          lines: answer ? [{ text: `${mine.san}, et le moteur répond ${answer.san}.` }] : [],
        });
        const result = outcome(done);
        if (result) {
          await finish(...result);
          if (mineStale()) return;
        } else {
          const exact = await spoils(mine.fen);
          if (mineStale()) return;
          if (exact ?? lost(answer.score)) {
            clean = false;
            const missed = goal === 'gain' ? 'Le gain t’échappe' : 'La nulle t’échappe';
            note = { text: `${missed} : ${exact === null ? 'le moteur ne le voit plus' : 'c’est certain'}. Reprends le coup.` };
          }
        }
        busy = false;
        render();
      }

      /** L'objectif est-il perdu à coup sûr ? `null` si la table ne connaît pas cette finale. */
      async function spoils(at) {
        const reply = await send({ type: 'pawns', fen: at });
        if (typeof reply?.wins !== 'boolean') return null;
        return goal === 'gain' ? !reply.wins : reply.wins;
      }

      /** Le coup du moteur, ou le premier qui garde l'objectif si la table dit que le sien le perd. */
      async function sound({ move, san }) {
        const { fen: at, moves } = rounds.at(-1);
        for (const uci of [move, ...moves.filter((m) => m !== move)]) {
          const after = await step(at, uci);
          if (!after?.ok) break;
          if (!(await spoils(after.fen))) return { move: uci, san: after.san };
        }
        // Tout est déjà perdu : le coup du moteur vaut les autres.
        return { move, san };
      }

      /** `score` : vu par l'adversaire. */
      function lost({ cp, mate }) {
        if (mate !== undefined) return mate > 0;
        return -cp < (goal === 'gain' ? WINNING : HOLDING);
      }

      enter({
        back: endgames,
        play,
        undo() {
          if (busy || rounds.length === 1) return;
          rounds.pop();
          clean = false;
          [note, hint, end] = [null, null, null];
          render();
        },
        again: () => {
          if (!busy) endgame({ id });
        },
        async hint() {
          if (busy || end || hint) return;
          const mineStale = watch();
          clean = false;
          busy = true;
          note = { minor: true, text: 'Recherche d’un bon coup…' };
          const history = trail(rounds).slice(0, -1);
          const reply = await request({ type: 'analyse', fen: rounds.at(-1).fen, history, depth: DEPTH, ms: DUEL_MS });
          if (mineStale()) return;
          const good = reply?.move ? await sound(reply) : null;
          if (mineStale()) return;
          busy = false;
          hint = good?.move ?? null;
          note = hint ? { text: `Un bon coup : ${good.san}.` } : { minor: true, text: 'Le moteur n’a pas pu répondre, réessaie.' };
          render();
        },
      });
      render();
    }

    return {
      menu,
      explore,
      restore,
      isActive: () => active !== null,
      leave: () => enter(null),
      back: () => active.back(),
      /** Coup joué sur l'échiquier de la leçon. */
      play: (uci) => active?.play?.(uci),
      actions: {
        training: () => menu(),
        weaknesses: () => weaknesses(),
        drillTheme,
        importPage: () => importPage(),
        importGame,
        openings,
        learn,
        endgames: () => endgames(),
        endgame,
        lesson: ({ action }) => {
          if (['undo', 'hint', 'next', 'again'].includes(action)) active?.[action]?.();
        },
      },
    };
  }

  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  /** Toutes les positions traversées, dans l'ordre. */
  const trail = (rounds) => rounds.flatMap((r) => (r.middle ? [r.middle, r.fen] : [r.fen]));
  /** Même position pour la règle de répétition. */
  const keyOf = (fen) => fen.split(' ').slice(0, 4).join(' ');

  globalThis.ChessCoachTrainer = Object.freeze({ createTrainer });
})();
