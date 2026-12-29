// Content script isolé : suit l'URL et la position, demande les analyses, pilote l'affichage.
//
// Hors liste blanche, il ne fait qu'une chose : comparer l'URL. Il ne lit rien de la page.
(() => {
  const { isAllowed } = globalThis.ChessCoachWhitelist;
  const Position = globalThis.ChessCoachPosition;
  const { createJournal, worst, moveNumber } = globalThis.ChessCoachJournal;
  const { createPanel } = globalThis.ChessCoachPanel;

  const URL_CHECK_MS = 250;
  /** Laisse finir l'animation d'un coup avant de lire la position. */
  const SETTLE_MS = 200;
  const PAGE_TIMEOUT_MS = 400;
  /** Relectures tant que les pièces affichées ne correspondent pas au FEN. */
  const MISMATCH_RETRIES = 6;
  /** Garde-fou : au-delà, l'analyse s'arrête et annonce la profondeur vraiment atteinte. */
  const MAX_ANALYSE_MS = 30_000;
  /** Temps pour chercher les raisons d'un coup déjà trouvé. */
  const EXPLAIN_MS = 2000;
  /** Temps pour juger un coup déjà joué, en arrière-plan. */
  const JUDGE_MS = 1000;
  const REVIEW_COUNT = 3;
  /** Coups de théorie affichés au plus : les premiers sont les plus représentés du livre. */
  const THEORY_COUNT = 5;
  const DEFAULTS = {
    ahead: 8, alwaysArrow: false, alert: true, opening: false,
  };
  const PIECES = { p: 'pion', n: 'cavalier', b: 'fou', r: 'tour', q: 'dame', k: 'roi' };

  const settings = { ...DEFAULTS };
  /** Tout ce qui n'existe que sur une page autorisée. `null` ailleurs. */
  let session = null;
  /** Numéro de la dernière analyse demandée. Toute réponse plus ancienne est périmée. */
  let sequence = 0;
  let pageRequests = 0;
  let dead = false;

  const allowed = () => isAllowed(location.href);

  // --- Cycle de vie ---

  function checkUrl() {
    if (dead) return;
    if (!allowed()) {
      deactivate();
    } else if (!session) {
      activate();
    } else {
      bindBoard();
    }
  }

  function activate() {
    session = {
      panel: createPanel(settings, {
        open: onPanelOpen,
        close: onPanelClose,
        openPanel: () => notify({ type: 'open-panel' }),
        hint: nextHint,
        review: openReview,
        closeReview,
        go: (step) => session?.goTo?.(step),
        settings: changeSettings,
      }),
      board: null,
      observer: null,
      timer: 0,
      frame: 0,
      retries: 0,
      /** Position affichée : { fen, board, ply, uncertain } ou null. */
      current: null,
      playingAs: null,
      myTurn: false,
      journal: createJournal(),
      /** Un jugement est en cours d'exécution dans le moteur. */
      judging: false,
      /** FEN d'une position finale (mat, pat), apprise en jugeant le dernier coup. */
      finished: null,
      /** Réponse du livre d'ouvertures pour la position affichée. */
      opening: null,
      /** Demi-coup dont parle l'alerte affichée. */
      alertPly: null,
      /** `null`, 'analyse' pendant le calcul du bilan, puis 'ouvert'. */
      review: null,
      /** Dernière liste de coups rejouée : { moves, fen }. Évite de déranger le moteur. */
      replayed: null,
      level: 0,
      result: null,
      busy: false,
    };
    notify({ type: 'panel', enabled: true });
    session.panel.setStatus('Recherche de l’échiquier…');
    session.panel.setButton('Indice', false);
    showReviewButton();
    bindBoard();
  }

  /** Message sans réponse au service worker. */
  function notify(message) {
    // Extension rechargée : ce script est orphelin, `sendMessage` lèverait une erreur.
    if (!chrome.runtime?.id) return;
    chrome.runtime.sendMessage({ ...message, target: 'service-worker', url: location.href })
      .catch(() => {});
  }

  function onPanelOpen() {
    if (session.current && !session.current.uncertain) readOpening();
    judgeNext();
    scheduleRefresh();
  }

  /** Panneau fermé : plus aucun calcul ni dessin. Seul le journal de la partie continue. */
  function onPanelClose() {
    if (!session) return;
    if (session.busy || session.judging) cancelSearch();
    resetAdvice();
    closeReview();
    if (session.current) showTurn();
  }

  function deactivate() {
    if (!session) return;
    const old = session;
    session = null;
    sequence++;
    if (old.busy || old.judging) cancelSearch();
    clearTimeout(old.timer);
    cancelAnimationFrame(old.frame);
    old.observer?.disconnect();
    old.panel.remove();
    notify({ type: 'panel', enabled: false });
  }

  /** L'extension a été rechargée ou retirée : ce script orphelin s'arrête proprement. */
  function die() {
    dead = true;
    clearInterval(urlTimer);
    deactivate();
  }

  /** Suit l'échiquier, y compris quand la page le remplace par un autre. */
  function bindBoard() {
    if (session.board?.isConnected) return;
    session.observer?.disconnect();
    session.board = document.querySelector('wc-chess-board');
    if (!session.board) {
      if (session.current) {
        setPosition(null);
        session.panel.setStatus('Recherche de l’échiquier…');
      }
      return;
    }
    session.observer = new MutationObserver(() => {
      session.retries = 0;
      scheduleRefresh();
    });
    session.observer.observe(session.board, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class'],
    });
    scheduleRefresh();
  }

  function scheduleRefresh() {
    if (!session) return;
    clearTimeout(session.timer);
    session.timer = setTimeout(refresh, SETTLE_MS);
  }

  // --- Lecture de la position ---

  /** Interroge le monde MAIN. `null` s'il ne répond pas. */
  function askPage() {
    return new Promise((resolve) => {
      const id = `lecture-${++pageRequests}`;
      const finish = (value) => {
        clearTimeout(timer);
        document.removeEventListener('chess-coach:state', onState);
        resolve(value);
      };
      const onState = (event) => {
        try {
          const state = JSON.parse(event.detail);
          if (state?.id === id) finish(state);
        } catch {
          // Réponse mal formée : la page peut émettre n'importe quoi, on l'ignore.
        }
      };
      const timer = setTimeout(() => finish(null), PAGE_TIMEOUT_MS);
      document.addEventListener('chess-coach:state', onState);
      document.dispatchEvent(new CustomEvent('chess-coach:read', { detail: id }));
    });
  }

  function readPieces(board) {
    const pieces = [];
    for (const element of board.querySelectorAll('.piece')) {
      const parsed = Position.parsePieceClass(element.className);
      if (parsed) pieces.push({ ...parsed, element });
    }
    return pieces;
  }

  /**
   * Position courante, de la source la plus sûre à la moins sûre :
   * FEN du jeu, coups rejoués, puis échiquier seul (incertain).
   * Renvoie { position, playingAs } ou { problem, retry }.
   */
  async function readPosition() {
    const state = await askPage();
    if (!session?.board || !allowed()) return { problem: '' };
    const shown = Position.boardFromPieces(readPieces(session.board));
    const side = state?.playingAs;
    const playingAs = side === 1 || side === 2 ? side : null;

    if (state?.fen) {
      const parsed = Position.parseFen(state.fen);
      if (!parsed) return { problem: 'Position illisible : aucun conseil.' };
      if (!Position.sameBoard(parsed.board, shown)) {
        return { problem: 'L’échiquier affiché ne correspond pas à la position lue.', retry: true };
      }
      if (state.turn !== null && state.turn !== parsed.side) {
        return { problem: 'Trait incohérent : aucun conseil.', retry: true };
      }
      if (!playingAs) return { problem: 'Camp inconnu : aucun conseil.' };
      return { position: { ...parsed, uncertain: false }, playingAs };
    }

    if (!shown) return { problem: 'Position illisible : aucun conseil.', retry: true };
    const guessedSide = playingAs ?? (flipped() === null ? null : flipped() ? 2 : 1);
    if (!guessedSide) return { problem: 'Camp inconnu : aucun conseil.' };

    const list = document.querySelector('wc-simple-move-list, wc-move-list');
    const moves = list && Position.readMoveList(list);
    if (moves) {
      const mine = session;
      const text = moves.join(' ');
      if (mine.replayed?.moves !== text) {
        const reply = await send({ type: 'replay', moves: text });
        if (session !== mine) return { problem: '' };
        // Une panne passagère ne doit pas être retenue comme une liste illisible.
        if (!reply.ok && reply.cancelled) return { problem: '', retry: true };
        mine.replayed = { moves: text, fen: reply.ok ? reply.fen : null };
      }
      const parsed = Position.parseFen(mine.replayed.fen);
      if (parsed && Position.sameBoard(parsed.board, shown)) {
        return { position: { ...parsed, uncertain: false }, playingAs: guessedSide };
      }
    }
    // Trait inconnu : on suppose que c'est à l'utilisateur, puisqu'il demande un indice.
    const parsed = Position.parseFen(Position.guessFen(shown, guessedSide));
    if (!parsed) return { problem: 'Position illisible : aucun conseil.', retry: true };
    return { position: { ...parsed, uncertain: true }, playingAs: guessedSide };
  }

  async function refresh() {
    if (!session) return;
    if (!allowed()) return deactivate();
    const mine = session;
    const { position, playingAs, problem, retry } = await readPosition();
    if (session !== mine || !allowed()) return checkUrl();

    if (!position) {
      setPosition(null);
      if (retry && mine.retries++ < MISMATCH_RETRIES) {
        mine.panel.setStatus('Lecture de la position…');
        return scheduleRefresh();
      }
      return mine.panel.setStatus(problem, true);
    }
    mine.retries = 0;
    mine.playingAs = playingAs;
    if (position.fen !== mine.current?.fen) setPosition(position);
    showTurn();
    // Jamais de flèche automatique sur une position devinée.
    const automatic = settings.alwaysArrow && !position.uncertain && mine.panel.isOpen();
    if (automatic && mine.myTurn && !mine.busy && !mine.result) reveal(2);
    else if (automatic && mine.result?.move && mine.level < 2) reveal(2);
  }

  /** Nouvelle position : tout conseil précédent est périmé. */
  function setPosition(position) {
    if (session.busy) cancelSearch();
    session.current = position;
    resetAdvice();
    if (!position) session.myTurn = false;
    session.opening = null;
    // Sans position lisible, l'historique reste : ce n'est souvent qu'une animation en cours.
    if (position?.uncertain) {
      session.journal.clear();
      session.panel.setAlert(null);
      // Sans historique sûr, un nom d'ouverture serait deviné.
      session.panel.setOpening(null);
    } else if (position) {
      readOpening();
      const fresh = session.journal.add(position);
      // Coup repris ou nouvelle partie : l'alerte parlait d'un coup qui n'existe plus.
      if (fresh && !session.journal.verdict(session.alertPly)) session.panel.setAlert(null);
      judgeNext();
    }
    showReviewButton();
    if (!position) session.panel.setButton('Indice', false);
  }

  /** Efface le conseil affiché et rend périmée toute réponse encore attendue. */
  function resetAdvice() {
    sequence++;
    session.level = 0;
    session.result = null;
    session.busy = false;
    session.panel.setHint([]);
    session.panel.setScore('');
    stopDrawing();
  }

  function showTurn() {
    const { current, playingAs, panel, busy } = session;
    session.myTurn = current.side === playingAs;
    if (busy) return;
    if (session.finished === current.fen) {
      panel.setStatus('Partie terminée.');
    } else if (current.uncertain) {
      panel.setStatus('Position incertaine (lue à l’écran) : trait et roques supposés.', true);
    } else {
      panel.setStatus(session.myTurn ? 'À toi de jouer.' : 'Au tour de l’ordinateur.');
    }
    showButton();
  }

  function showButton() {
    const { level, busy, myTurn, result, panel, current } = session;
    if (result?.fin || session.finished === current?.fen) return panel.setButton('Partie terminée', false);
    if (busy) return panel.setButton('Calcul en cours…', false);
    const labels = ['Indice 1 : la pièce', 'Indice 2 : le coup', 'Indice 3 : pourquoi', 'Tout est affiché'];
    panel.setButton(labels[level], myTurn && level < 3);
  }

  // --- Analyse ---

  /** Passe par le service worker. Une seconde tentative s'il a été tué entre-temps. */
  async function send(message) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!allowed()) return { ok: false, error: 'page non autorisée' };
      try {
        const reply = await chrome.runtime.sendMessage({
          ...message,
          target: 'service-worker',
          url: location.href,
        });
        if (reply) return reply;
      } catch (error) {
        if (!chrome.runtime?.id) {
          die();
          return { ok: false, error: 'extension rechargée' };
        }
        if (attempt === 1) return { ok: false, error: String(error?.message ?? error) };
      }
    }
    return { ok: false, error: 'moteur injoignable' };
  }

  /**
   * Demande au moteur puis vérifie que la réponse concerne toujours ce qui est à l'écran.
   * Renvoie `null` si elle est périmée.
   */
  async function ask(message) {
    const mine = session;
    const { fen, ply } = mine.current;
    const id = ++sequence;
    mine.busy = true;
    mine.panel.setStatus('Calcul en cours…');
    showButton();
    const history = historyBefore(ply);
    const reply = await send({ ...message, id, fen, history });
    const fresh = () => session === mine && sequence === id && mine.current?.fen === fen;
    // La page a pu changer sans que l'observateur ait encore réagi : relit avant d'afficher.
    const latest = fresh() && allowed() ? (await askPage())?.fen : null;
    if (!allowed()) {
      checkUrl();
      return null;
    }
    if (!fresh()) return null;
    mine.busy = false;
    // Un jugement a pu être interrompu par cette demande, prioritaire.
    setTimeout(judgeNext, 0);
    if (latest && latest !== fen) {
      setPosition(null);
      scheduleRefresh();
      return null;
    }
    if (!reply.ok) {
      showTurn();
      mine.panel.setStatus(`Analyse impossible : ${reply.error}.`, true);
      return null;
    }
    return reply;
  }

  function historyBefore(ply) {
    return session.journal.before(ply).map((old) => old.fen);
  }

  /** Arrête le calcul en cours. Sans contrôle d'URL : on peut justement avoir quitté la page. */
  function cancelSearch() {
    notify({ type: 'cancel' });
  }

  function nextHint() {
    if (!session?.current || !session.myTurn || session.busy || session.level >= 3) return;
    reveal(session.level + 1);
  }

  async function reveal(level) {
    const mine = session;
    if (!mine.result) {
      const wanted = 2 * settings.ahead;
      const reply = await ask({
        type: 'analyse', depth: wanted, ms: MAX_ANALYSE_MS,
      });
      if (!reply) return;
      mine.result = { ...reply, wanted };
      if (reply.fin) {
        mine.panel.setStatus(reply.fin === 'mat' ? 'Échec et mat.' : 'Pat : partie nulle.');
        return showButton();
      }
    }
    if (level === 3 && !mine.result.reasons) {
      const reply = await ask({ type: 'explain', move: mine.result.move, ms: EXPLAIN_MS });
      if (!reply) return;
      mine.result.reasons = reply.reasons;
      mine.result.alternative = reply.alternative;
      mine.result.line = reply.line;
    }
    mine.level = level;
    showTurn();
    showHint();
    startDrawing();
  }

  function showHint() {
    const { result, level, current, panel, opening } = session;
    const from = result.move.slice(0, 2);
    const piece = PIECES[current.board[squareIndex(from)]?.toLowerCase()];
    panel.setScore(formatScore(result.score));
    const lines = [];
    if (level === 1) lines.push({ text: `Pièce à jouer : ${piece} en ${from}.` });
    if (level >= 2) lines.push({ text: `Coup conseillé : ${result.san}` });
    if (level === 3) {
      for (const reason of result.reasons) lines.push({ text: reason.text });
      const theory = opening?.moves.find((t) => t.move === result.move);
      if (theory) {
        lines.push({ text: `C’est un coup de théorie${theory.name ? ` : ${theory.name}` : ''}.` });
      }
      if (result.reasons.length === 0 && !theory) {
        lines.push({
          text: 'Pas de raison tactique fiable à donner : ce coup sort simplement en tête du calcul.',
        });
      }
      lines.push({ minor: true, text: `Suite prévue : ${result.line.slice(0, 6).join(' ')}` });
      if (result.alternative) {
        const { san, score } = result.alternative;
        lines.push({ minor: true, text: `Deuxième choix : ${san} (${formatScore(score)})` });
      }
    }
    lines.push({ minor: true, text: depthReached(result) });
    panel.setHint(lines);
  }

  /** Un mat ou un coup forcé arrêtent aussi la recherche plus tôt, sans que rien ne manque. */
  function depthReached({ depth, wanted, ms }) {
    const cut = depth < wanted && ms > 0.95 * MAX_ANALYSE_MS;
    return cut
      ? `Profondeur ${depth} sur ${wanted} : arrêt après ${MAX_ANALYSE_MS / 1000} s`
      : `Profondeur ${depth}`;
  }

  /** Score du point de vue du joueur, en pions. */
  function formatScore(score) {
    if (score.mate !== undefined) {
      return score.mate > 0 ? `mat en ${score.mate}` : `mat subi en ${-score.mate}`;
    }
    const pawns = (Math.abs(score.cp) / 100).toFixed(2).replace('.', ',');
    return `${score.cp > 0 ? '+' : score.cp < 0 ? '−' : ''}${pawns}`;
  }

  const squareIndex = (name) => (Number(name[1]) - 1) * 8 + name.charCodeAt(0) - 97;

  // --- Ouvertures ---

  /** Demande au livre le nom, l'idée et la théorie de la position affichée. */
  async function readOpening() {
    const mine = session;
    const position = mine.current;
    if (!mine.panel.isOpen()) return;
    // Arrivée en cours de partie : la liste de coups de la page donne le début.
    if (position.ply > 2 && mine.journal.before(position.ply).length === 0) {
      await recoverMoves();
      if (session !== mine || mine.current !== position) return;
    }
    const reply = await send({ type: 'opening', fens: [...historyBefore(position.ply), position.fen] });
    if (!allowed()) return checkUrl();
    if (session !== mine || mine.current !== position || !reply.ok) return;
    mine.opening = reply;
    if (!reply.name) return mine.panel.setOpening(null);

    const lines = ideas(reply);
    // Comme tout conseil : seulement quand c'est à toi de jouer.
    if (reply.inBook && reply.moves.length > 0 && position.side === mine.playingAs) {
      lines.push({ text: `Coups de théorie : ${theoryList(reply.moves, true)}.` });
    } else if (reply.inBook && reply.moves.length === 0) {
      lines.push({ minor: true, text: 'Fin de cette ligne dans le livre.' });
    } else if (reply.exit) {
      lines.push({ minor: true, text: `${whoLeft(reply.exit)}.` });
    }
    mine.panel.setOpening({ name: reply.name, code: reply.code, lines });
  }

  /** Plan de chaque camp, celui du joueur d'abord. */
  function ideas({ idea, doubtful }) {
    const [white, black] = idea.split(/ (?=Noirs : )/);
    const [own, other] = session.playingAs === 1 ? [white, black] : [black, white];
    const lines = [{ text: own }, { minor: true, text: other }];
    if (doubtful) lines.push({ minor: true, text: 'Ouverture douteuse : le livre ne la conseille pas.' });
    return lines;
  }

  function theoryList(moves, named) {
    const shown = moves
      .slice(0, THEORY_COUNT)
      .map(({ san, name }) => (named && name ? `${san} (${name})` : san));
    return shown.join(', ') + (moves.length > THEORY_COUNT ? '…' : '');
  }

  function whoLeft(exit) {
    const { side, ply } = Position.parseFen(exit.fen);
    const move = `${moveNumber(ply)} ${exit.playedSan}`;
    if (exit.moves.length === 0) return `Le livre s’arrête avant ${move}`;
    return side === session.playingAs
      ? `Tu as quitté la théorie avec ${move}`
      : `L’ordinateur a quitté la théorie avec ${move}`;
  }

  // --- Alerte et bilan : jugement des coups déjà joués ---

  /**
   * Juge un coup à la fois, le plus récent d'abord. Les indices passent avant : s'ils
   * interrompent un jugement, il est repris plus tard.
   */
  async function judgeNext() {
    const mine = session;
    if (!mine || mine.busy || mine.judging || !mine.playingAs || !mine.panel.isOpen()) return;
    if (!settings.alert && mine.review !== 'analyse') return;
    const waiting = mine.journal.pending(mine.playingAs);
    const next = waiting.at(-1);
    if (!next) {
      if (mine.review === 'analyse') showReview();
      return;
    }
    mine.judging = true;
    showReviewProgress(waiting.length);
    const { from, to } = next;
    const reply = await send({
      type: 'judge',
      fen: from.fen,
      after: to.fen,
      history: historyBefore(from.ply),
      ms: JUDGE_MS,
    });
    if (session !== mine || !allowed()) return checkUrl();
    mine.judging = false;
    if (!reply.cancelled) {
      // La position a pu être remplacée entre-temps (coup repris).
      const current = mine.journal.get(from.ply)?.fen === from.fen && mine.journal.get(to.ply)?.fen === to.fen;
      if (current) {
        if (reply.ok && to.ply === from.ply + 2) {
          const middle = Position.parseFen(reply.next);
          if (middle) mine.journal.fill(middle);
        }
        mine.journal.setVerdict(from.ply, to.ply, reply.ok ? reply : { failed: true });
        // Pas d'alerte pour les coups anciens jugés pendant un bilan.
        const latest = to.ply >= mine.journal.last() - 1;
        if (reply.ok && settings.alert && latest) showAlert(from.ply, reply);
        if (reply.fin && mine.current?.fen === to.fen) {
          mine.finished = to.fen;
          showTurn();
        }
      }
    }
    showReviewButton();
    if (!mine.busy) judgeNext();
  }

  /** Prévient sans donner le meilleur coup : il reste au bilan, pour laisser chercher. */
  function showAlert(ply, verdict) {
    const serious = verdict.class === 'gaffe' || verdict.class === 'erreur';
    if (!serious && !verdict.missedMate) return session.panel.setAlert(null);
    session.alertPly = ply;
    const move = `${moveNumber(ply)} ${verdict.playedSan}`;
    const lines = [];
    if (serious) lines.push(`Chances de gain : ${chances(verdict)}.`);
    if (verdict.missedMate) lines.push(`Il y avait un mat en ${verdict.missedMate}.`);
    if (serious && verdict.reply.length > 0) lines.push(`Réponse à craindre : ${verdict.reply[0]}.`);
    const title = serious ? (verdict.class === 'gaffe' ? 'Gaffe' : 'Erreur') : 'Mat manqué';
    session.panel.setAlert(`${title} : ${move}`, lines);
  }

  function chances({ chances: [before, after] }) {
    const percent = (x) => `${Math.round(100 * x)}\u00a0%`;
    return `${percent(before)} → ${percent(after)}`;
  }

  function showReviewButton() {
    const { journal, playingAs, review, panel } = session;
    if (review === 'analyse') return;
    // Le joueur a joué au moins un coup, même si on ne l'a pas vu : la liste de coups de la
    // page permettra peut-être de le retrouver.
    panel.setReviewButton('Bilan de la partie', Boolean(playingAs) && journal.last() >= playingAs + 2);
  }

  function showReviewProgress(left) {
    if (session.review !== 'analyse') return;
    const text = left > 1 ? `Bilan : encore ${left} coups…` : 'Bilan : dernier coup…';
    session.panel.setReviewButton(text, false);
  }

  async function openReview() {
    const mine = session;
    if (!mine?.playingAs || mine.review) return;
    mine.review = 'analyse';
    showReviewProgress(mine.journal.pending(mine.playingAs).length);
    await recoverMoves();
    if (session === mine) judgeNext();
  }

  function closeReview() {
    if (!session) return;
    session.review = null;
    session.goTo = null;
    session.panel.setReview(null);
    showReviewButton();
  }

  /**
   * Complète le journal avec la liste de coups affichée, utile si l'extension a démarré en
   * cours de partie. Seulement si elle concorde avec tout ce qui a été vu.
   */
  async function recoverMoves() {
    const mine = session;
    const list = document.querySelector('wc-simple-move-list, wc-move-list');
    const moves = list && Position.readMoveList(list);
    if (!moves) return;
    const reply = await send({ type: 'replay', moves: moves.join(' ') });
    if (session !== mine || !reply.ok) return;
    const line = reply.fens.map(Position.parseFen);
    if (line.includes(null)) return;
    const known = mine.journal.before(Infinity);
    const agrees = known.every((old) => {
      const same = line.find((p) => p.ply === old.ply);
      return same && same.placement === old.fen.split(' ')[0];
    });
    if (agrees) line.forEach((p) => mine.journal.fill(p));
  }

  async function showReview() {
    const mine = session;
    mine.review = 'ouvert';
    const verdicts = mine.journal.verdicts(mine.playingAs);
    if (verdicts.length === 0) {
      return mine.panel.setReview({
        summary: 'Rien à juger',
        title: 'Je n’ai pas vu tes coups, et la liste de la page est illisible.',
      });
    }
    const count = (name) => verdicts.filter((v) => v.class === name).length;
    const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
    const book = count('theorie') > 0 ? ` (dont ${count('theorie')} de théorie)` : '';
    const summary = `${plural(verdicts.length, 'coup')}${book} : ${plural(count('gaffe'), 'gaffe')}, `
      + `${plural(count('erreur'), 'erreur')}, ${plural(count('imprecision'), 'imprécision')}`;

    const fens = mine.journal.before(Infinity).map((old) => old.fen);
    const opening = await send({ type: 'opening', fens });
    if (!allowed()) return checkUrl();
    if (session !== mine || mine.review !== 'ouvert') return;

    /** Chaque page reçoit { summary, step, steps }, puis s'affiche. */
    const pages = [];
    if (opening.ok && (opening.name || opening.exit)) {
      pages.push((base) => showOpeningPage(mine, opening, base));
    }
    const errors = worst(verdicts, REVIEW_COUNT);
    for (const error of errors) pages.push((base) => showError(mine, error, base));
    if (errors.length === 0) {
      pages.push((base) => mine.panel.setReview({ ...base, title: 'Aucune faute relevée sur ces coups.' }));
    }
    const go = (step) => {
      mine.shownError = null;
      pages[step]?.({ summary, step, steps: pages.length });
    };
    mine.goTo = go;
    go(0);
  }

  const arrowOf = (uci, bad = false) => ({
    from: squareIndex(uci.slice(0, 2)), to: squareIndex(uci.slice(2, 4)), bad,
  });

  /** Première page du bilan : l'ouverture, et l'endroit où la partie a quitté le livre. */
  function showOpeningPage(mine, opening, base) {
    const { name, code, exit } = opening;
    const plans = name ? ideas(opening) : [];
    const lines = [];
    const page = { ...base, title: name ? `Ouverture : ${name} (${code})` : 'Ouverture : hors du livre' };
    if (!exit) {
      lines.push({ text: 'Toute la partie est restée dans la théorie.' });
      return mine.panel.setReview({ ...page, lines: [...lines, ...plans] });
    }
    const { board, ply, side } = Position.parseFen(exit.fen);
    lines.push({ text: `${whoLeft(exit)}.` });
    if (exit.moves.length > 0) {
      lines.push({ text: `Le livre propose : ${theoryList(exit.moves, true)}.` });
      const verdict = mine.journal.verdict(ply);
      if (side === mine.playingAs && verdict?.class === 'bon') {
        lines.push({ minor: true, text: `Ton coup reste bon : chances de gain ${chances(verdict)}.` });
      }
      Object.assign(page, {
        board,
        flipped: mine.playingAs === 2,
        arrows: [arrowOf(exit.played, true), arrowOf(exit.moves[0].move)],
        better: 'théorie',
      });
    }
    mine.panel.setReview({ ...page, lines: [...lines, ...plans] });
  }

  const CLASS_NAMES = { gaffe: 'gaffe', erreur: 'erreur', imprecision: 'imprécision' };

  /** Une faute du bilan. L'explication du meilleur coup est demandée à l'affichage. */
  async function showError(mine, v, base) {
    const { board } = Position.parseFen(v.fen);
    const arrows = [arrowOf(v.played, true), arrowOf(v.best)];
    const render = () => {
      const lines = [{ text: `Chances de gain : ${chances(v)}` }];
      if (v.reply.length > 0) lines.push({ text: `Puni par : ${v.reply.slice(0, 4).join(' ')}` });
      if (v.missedMate) lines.push({ text: `Mat en ${v.missedMate} manqué.` });
      lines.push({ text: `Mieux : ${v.bestSan}` });
      for (const reason of v.reasons ?? []) lines.push({ text: reason.text });
      if (!v.reasons) lines.push({ minor: true, text: 'Recherche de la raison…' });
      lines.push({ minor: true, text: `Suite : ${v.line.slice(0, 6).join(' ')}` });
      mine.panel.setReview({
        ...base,
        title: `${moveNumber(v.ply)} ${v.playedSan} : ${CLASS_NAMES[v.class]}`,
        board,
        flipped: mine.playingAs === 2,
        arrows,
        lines,
      });
    };
    mine.shownError = v;
    render();
    if (v.reasons) return;
    const reply = await send({
      type: 'explain', fen: v.fen, history: historyBefore(v.ply), move: v.best, ms: JUDGE_MS,
    });
    // Remplacée par une autre demande : on réessaiera au prochain affichage.
    if (reply.ok) v.reasons = reply.reasons;
    const visible = session === mine && mine.review === 'ouvert' && mine.shownError === v;
    if (!allowed()) return checkUrl();
    if (visible) {
      const missing = !v.reasons;
      v.reasons ??= [];
      render();
      if (missing) delete v.reasons;
    }
  }

  // --- Dessin ---

  function flipped() {
    const { board } = session;
    const rect = board.getBoundingClientRect();
    const pieces = readPieces(board).map(({ square, element }) => {
      const r = element.getBoundingClientRect();
      return {
        square,
        x: r.left + r.width / 2 - rect.left,
        y: r.top + r.height / 2 - rect.top,
      };
    });
    return Position.detectFlipped(pieces, rect.width / 8);
  }

  /** Redessine et suit l'échiquier à chaque image, tant qu'un indice est affiché. */
  function startDrawing() {
    cancelAnimationFrame(session.frame);
    let drawnFor = '';
    let frames = 0;
    const follow = () => {
      if (!session) return;
      if (!allowed()) return deactivate();
      const { board, level, result, panel } = session;
      if (!board?.isConnected || level === 0) return stopDrawing();
      const rect = board.getBoundingClientRect();
      const visible = rect.width > 0 && rect.height > 0;
      // Le sens est relu plusieurs fois par seconde : retourner l'échiquier peut être animé.
      if (visible && frames++ % 6 === 0) {
        const side = flipped();
        const key = side === null ? '' : `${level}|${side}`;
        if (key !== drawnFor) {
          drawnFor = key;
          if (side === null) {
            // Sens inconnu : une flèche fausse serait pire que pas de flèche.
            panel.clearDrawing();
          } else {
            const center = (name) => Position.squareCenter(squareIndex(name), 1, side);
            const to = level >= 2 ? center(result.move.slice(2, 4)) : null;
            panel.draw(center(result.move.slice(0, 2)), to);
          }
        }
      }
      panel.moveBoard(visible && drawnFor ? rect : null);
      session.frame = requestAnimationFrame(follow);
    };
    follow();
  }

  function stopDrawing() {
    cancelAnimationFrame(session.frame);
    session.panel.clearDrawing();
  }

  // --- Réglages ---

  function changeSettings(changes) {
    Object.assign(settings, changes);
    chrome.storage?.local.set({ settings }).catch(() => {});
    if (changes.ahead && session?.current) {
      // Le conseil affiché venait d'une autre profondeur.
      if (session.busy) cancelSearch();
      resetAdvice();
      showTurn();
      scheduleRefresh();
    }
    if (changes.alwaysArrow) scheduleRefresh();
    if (changes.alert === false) session?.panel.setAlert(null);
    if (changes.alert) judgeNext();
  }

  function cleanSettings(raw) {
    if (!raw || typeof raw !== 'object') return;
    if (Number.isInteger(raw.ahead) && raw.ahead >= 1 && raw.ahead <= 10) settings.ahead = raw.ahead;
    settings.alwaysArrow = raw.alwaysArrow === true;
    settings.alert = raw.alert !== false;
    settings.opening = raw.opening === true;
  }

  // --- Démarrage ---

  // Navigation interne : l'événement dès qu'il existe, et une vérification périodique qui ne
  // dépend d'aucune API de la page.
  globalThis.navigation?.addEventListener('currententrychange', checkUrl);
  addEventListener('popstate', checkUrl);
  // Page ressortie du cache par « Précédent » : l'onglet a pu perdre son panneau entre-temps.
  addEventListener('pageshow', (event) => {
    if (event.persisted) notify({ type: 'panel', enabled: allowed() });
  });
  const urlTimer = setInterval(checkUrl, URL_CHECK_MS);
  // Même onglet, page chargée d'un bloc : retire un panneau resté d'une partie précédente.
  if (!allowed()) notify({ type: 'panel', enabled: false });
  chrome.storage.local.get('settings').then(
    (stored) => {
      cleanSettings(stored.settings);
      checkUrl();
    },
    () => checkUrl(),
  );
})();
