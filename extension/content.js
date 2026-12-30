// Content script isolé : suit l'URL et la position, demande les analyses, pilote l'affichage.
//
// Hors liste blanche, il ne fait qu'une chose : comparer l'URL. Il ne lit rien de la page.
(() => {
  const { isAllowed } = globalThis.ChessCoachWhitelist;
  const Position = globalThis.ChessCoachPosition;
  const { createJournal, moveNumber } = globalThis.ChessCoachJournal;
  const Games = globalThis.ChessCoachGames;
  const Texts = globalThis.ChessCoachTexts;
  const store = globalThis.ChessCoachStore;
  const { createPanel } = globalThis.ChessCoachPanel;
  const { createReview, applyVerdict, toRecord, fromRecord, JUDGE_MS } = globalThis.ChessCoachReview;

  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const URL_CHECK_MS = 250;
  /** Laisse finir l'animation d'un coup avant de lire la position. */
  const SETTLE_MS = 200;
  const PAGE_TIMEOUT_MS = 400;
  /** Relectures tant que les pièces affichées ne correspondent pas au FEN. */
  const MISMATCH_RETRIES = 6;
  /** Garde-fou : au-delà, l'analyse s'arrête et annonce la profondeur vraiment atteinte. */
  const MAX_ANALYSE_MS = 30_000;
  /** Temps pour chercher les raisons d'un coup déjà trouvé. */
  const EXPLAIN_MS = 1200;
  /** Autres coups proposés à côté du meilleur, et temps pour les chercher. */
  const OTHERS = 2;
  const OTHERS_MS = 2500;
  /** Un autre coup qui coûte autant qu'une erreur n'est pas proposé (`Class::of`, judge.rs). */
  const WORTHY = 0.15;
  /** Avance, en chances de gain, à partir de laquelle un autre coup prend la place du meilleur. */
  const BETTER = 0.02;
  /** Au-delà, les flèches de menaces se gênent. Les plus graves viennent d'abord. */
  const MAX_THREATS = 5;
  /** Recherches qui préparent un conseil : périmées dès que la position change. */
  const ADVICE = ['analyse', 'others', 'explain'];
  /** Profondeur, en demi-coups, à partir de laquelle un résultat provisoire vaut d'être montré. */
  const EARLY_DEPTH = 8;
  /** Durée pendant laquelle la flèche suit l'échiquier image par image après un changement. */
  const TRACK_MS = 500;
  /** Au-delà, une partie enregistrée n'est plus reprise au chargement de la page. */
  const RESUME_MS = 24 * 3600 * 1000;
  const SAVE_MS = 300;
  const DEFAULTS = {
    ahead: 8, alwaysArrow: false, alert: true, opening: false, bar: false, threats: false, engine: false,
    aids: true, theme: 'sombre', notation: 'fr', version: 2,
  };
  const THEMES = ['auto', 'clair', 'sombre'];
  const PIECES = { p: 'pion', n: 'cavalier', b: 'fou', r: 'tour', q: 'dame', k: 'roi' };
  const PROMOTIONS = { q: 'la dame', r: 'la tour', b: 'le fou', n: 'le cavalier' };
  /** Ce que montre chaque indice. Le dernier libellé est celui du bouton quand tout est affiché. */
  const [IDEA, PIECE, MOVE, REASONS] = [1, 2, 3, 4];
  const LABELS = [
    'Indice 1 : l’idée', 'Indice 2 : la pièce', 'Indice 3 : le coup', 'Indice 4 : pourquoi', 'Tout est affiché',
  ];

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
      // Une mise en page qui bouge sans défilement ni changement de taille se voit ici.
      if (session.drawn && placeDrawing()) track();
    }
  }

  function activate() {
    session = {
      panel: createPanel(settings, {
        open: onPanelOpen,
        close: onPanelClose,
        openPanel: () => notify({ type: 'open-panel' }),
        settings: changeSettings,
        action: onAction,
      }),
      review: createReview({
        show: (page) => session?.panel.setPage(page),
        close: () => session && showReviewButton(),
        progress: (text) => session?.panel.setReviewButton(text, false),
        request,
        send: sendFromReview,
        save: (game) => store.save(toRecord(game)).catch(() => {}),
        live: (id) => (session?.game.id === id ? liveGame() : null),
      }),
      board: null,
      observer: null,
      resizer: null,
      timer: 0,
      retries: 0,
      /** Position affichée : { fen, board, ply, uncertain } ou null. */
      current: null,
      playingAs: null,
      /** Départ de la partie : FEN, ou '' s'il est classique. Nul : pas encore lu. */
      start: null,
      myTurn: false,
      journal: createJournal(),
      /** Partie en cours, telle qu'elle sera enregistrée. */
      game: newGame(),
      /** Le panneau a été ouvert et la partie identifiée : elle peut être enregistrée. */
      ready: false,
      /** Les premiers coups ont été réaffichés : la suite dira si c'est une nouvelle partie. */
      sawStart: false,
      saving: 0,
      /** FEN d'une position finale (mat, pat). */
      finished: null,
      /** Réponse du livre d'ouvertures pour la position affichée. */
      opening: null,
      /** Demi-coup dont parle l'alerte affichée. */
      alertPly: null,
      /** Dernière liste de coups rejouée : { moves, start, fen }. Évite de déranger le moteur. */
      replayed: null,
      /** Recherche en cours : { id, kind }. Une seule à la fois. */
      job: null,
      /** Recherches demandées par le bilan : { message, resolve }. */
      requests: [],
      /** Indice affiché, et indice demandé. Entre les deux, le joueur attend. */
      level: 0,
      wanted: 0,
      /** Analyse de la position affichée, même si le joueur n'a encore rien demandé. */
      result: null,
      /** Prises et mats que l'adversaire menace : { move, kind }. Nul : pas encore demandé. */
      threats: null,
      /** Dessin en place : { shape, rect }. Nul : rien n'est dessiné. */
      drawn: null,
      frame: 0,
      trackUntil: 0,
    };
    notify({ type: 'panel', enabled: true });
    session.panel.setStatus('Recherche de l’échiquier…');
    session.panel.setButton('Indice', false);
    showReviewButton();
    bindBoard();
  }

  function newGame() {
    // L'adresse d'une partie contre un bot porte son nom : /play/computer/Wendy-BOT.
    const [, bot] = /^\/play\/computer\/([\w-]+)/.exec(location.pathname) ?? [];
    return {
      id: `${Date.now()}`, date: Date.now(), bot: bot ?? 'Ordinateur', result: null, opening: null, solved: {},
    };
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
    work();
    scheduleRefresh();
  }

  /** Panneau fermé : plus aucun calcul ni dessin. Seul le journal de la partie continue. */
  function onPanelClose() {
    if (!session) return;
    halt();
    for (const { resolve } of session.requests.splice(0)) resolve(null);
    resetAdvice();
    session.review.close();
    if (session.current) showTurn();
  }

  function onAction(name, message) {
    if (!session) return;
    if (name === 'hint') nextHint();
    else if (name === 'stop') stopSearch();
    else if (name === 'review') openReview();
    else session.review.act(name, message);
  }

  function deactivate() {
    if (!session) return;
    // Un bilan en attente d'une réponse ne doit plus rien demander.
    session.review.close();
    const old = session;
    const working = old.job !== null;
    session = null;
    sequence++;
    if (working) notify({ type: 'cancel' });
    clearTimeout(old.timer);
    cancelAnimationFrame(old.frame);
    old.observer?.disconnect();
    old.resizer?.disconnect();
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
    session.resizer?.disconnect();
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
      // Un coup vient d'être joué : le conseil d'avant disparaît tout de suite, sans attendre que
      // l'échiquier se calme. Sinon, il passerait pour un conseil sur la nouvelle position.
      if (session.current && !stillShown()) setPosition(null);
      track();
      scheduleRefresh();
    });
    session.observer.observe(session.board, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class'],
    });
    session.resizer = new ResizeObserver(track);
    session.resizer.observe(session.board);
    scheduleRefresh();
  }

  /** Une lecture déjà prévue n'est pas repoussée : un échiquier qui bouge sans arrêt la bloquerait. */
  function scheduleRefresh() {
    if (!session || session.timer) return;
    const mine = session;
    mine.timer = setTimeout(() => {
      mine.timer = 0;
      if (session === mine) refresh();
    }, SETTLE_MS);
  }

  /** L'échiquier affiche-t-il encore la position dont parle le conseil ? */
  function stillShown() {
    return matches(session.current.board, readPieces(session.board), session.current.side);
  }

  const matches = (board, pieces, side) =>
    Position.sameBoard(board, Position.boardFromPieces(pieces)) || Position.isPromoting(board, pieces, side);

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
    const pieces = readPieces(session.board);
    const shown = Position.boardFromPieces(pieces);
    const side = state?.playingAs;
    const playingAs = side === 1 || side === 2 ? side : null;
    readStart(state?.start);

    if (state?.fen) {
      const parsed = Position.parseFen(state.fen);
      if (!parsed) return { problem: 'Position illisible : aucun conseil.' };
      if (!matches(parsed.board, pieces, parsed.side)) {
        return { problem: 'L’échiquier affiché ne correspond pas à la position lue.', retry: true };
      }
      if (state.turn !== null && state.turn !== parsed.side) {
        return { problem: 'Trait incohérent : aucun conseil.', retry: true };
      }
      if (!playingAs) return { problem: 'Camp inconnu : aucun conseil.' };
      return { position: { ...parsed, uncertain: false }, playingAs };
    }

    const guessedSide = playingAs ?? (flipped() === null ? null : flipped() ? 2 : 1);
    if (!guessedSide) return { problem: 'Camp inconnu : aucun conseil.' };

    const list = document.querySelector('wc-simple-move-list, wc-move-list');
    const moves = list && Position.readMoveList(list);
    if (moves) {
      const mine = session;
      const text = moves.join(' ');
      const start = mine.start ?? '';
      if (mine.replayed?.moves !== text || mine.replayed.start !== start) {
        const reply = await send({ type: 'replay', moves: text, start });
        if (session !== mine) return { problem: '' };
        // Une panne passagère ne doit pas être retenue comme une liste illisible.
        if (!reply.ok && reply.cancelled) return { problem: '', retry: true };
        mine.replayed = { moves: text, start, fen: reply.ok ? reply.fen : null };
      }
      const parsed = Position.parseFen(mine.replayed.fen);
      if (parsed && matches(parsed.board, pieces, parsed.side)) {
        return { position: { ...parsed, uncertain: false }, playingAs: guessedSide };
      }
    }
    if (!shown) return { problem: 'Position illisible : aucun conseil.', retry: true };
    // Trait inconnu : on suppose que c'est à l'utilisateur, puisqu'il demande un indice.
    const parsed = Position.parseFen(Position.guessFen(shown, guessedSide));
    if (!parsed) return { problem: 'Position illisible : aucun conseil.', retry: true };
    return { position: { ...parsed, uncertain: true }, playingAs: guessedSide };
  }

  /** Départ de la partie, donné par la page. Un autre départ, c'est une autre partie. */
  function readStart(text) {
    if (typeof text !== 'string') return;
    const start = Position.parseFen(text)?.fen ?? '';
    // Écrit ou non, le départ classique est le même.
    const known = start === START ? '' : start;
    const changed = session.start !== null && session.start !== known;
    session.start = known;
    if (!changed) return;
    // Les numéros de coups des deux parties n'ont aucun rapport : rien ne doit les mélanger.
    setPosition(null);
    // Nouveau journal, et non l'ancien vidé : un bilan ouvert montre peut-être encore l'autre partie.
    session.journal = createJournal();
    session.game = newGame();
    session.finished = null;
    session.sawStart = false;
    session.panel.setAlert(null);
    session.panel.setComment(null);
    session.panel.setMoves([]);
    session.panel.setOpening(null);
  }

  /** Demi-coup du départ : 2 en partie classique, autre chose si la position a été choisie. */
  const firstPly = () => Position.parseFen(session.start || START).ply;

  /** Le joueur a joué au moins un coup, même si on ne l'a pas vu. */
  function hasPlayed(mine) {
    const first = Position.parseFen(mine.start || START);
    return mine.journal.last() > first.ply + (first.side === mine.playingAs ? 0 : 1);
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
    if (automatic && mine.myTurn) mine.wanted = Math.max(mine.wanted, MOVE);
    work();
    settle();
    readThreats();
    track();
  }

  /** Nouvelle position : tout conseil précédent est périmé. */
  function setPosition(position) {
    if (ADVICE.includes(session.job?.kind)) halt();
    session.current = position;
    session.threats = null;
    resetAdvice();
    session.myTurn = position?.side === session.playingAs;
    session.opening = null;
    // Sans position lisible, l'historique reste : ce n'est souvent qu'une animation en cours.
    if (position?.uncertain) {
      session.journal.clear();
      session.game = newGame();
      session.panel.setAlert(null);
      session.panel.setComment(null);
      session.panel.setMoves([]);
      // Sans historique sûr, un nom d'ouverture serait deviné.
      session.panel.setOpening(null);
    } else if (position) {
      record(position);
      readOpening();
    }
    showBar();
    showReviewButton();
    if (!position) session.panel.setButton(LABELS[0], false);
  }

  /** Efface le conseil affiché. */
  function resetAdvice() {
    session.level = session.wanted = 0;
    session.result = null;
    session.panel.setHint([]);
    session.panel.setScore('');
    session.panel.setProgress(null);
    stopDrawing();
  }

  const waiting = () => session.wanted > session.level;

  function showTurn() {
    const { current, playingAs, panel, result } = session;
    session.myTurn = current.side === playingAs;
    if (session.finished === current.fen) {
      panel.setStatus('Partie terminée.');
    } else if (result?.error && result.shown) {
      panel.setStatus(`Analyse impossible : ${result.error}.`, true);
    } else if (waiting()) {
      panel.setStatus('Calcul en cours…');
    } else if (current.uncertain) {
      panel.setStatus('Position incertaine (lue à l’écran) : trait et roques supposés.', true);
    } else {
      panel.setStatus(session.myTurn ? 'À toi de jouer.' : 'Au tour de l’ordinateur.');
    }
    showButton();
    showProgress();
    showEngine();
  }

  /** Calcul détaillé, si le joueur l'a activé : les coups, leur score et leur suite. */
  function showEngine() {
    const { current, result, myTurn, finished, panel } = session;
    if (!settings.engine) return panel.setEngine(null);
    if (!current || current.uncertain || finished === current.fen) return panel.setEngine({ lines: [], text: '' });
    if (!myTurn) return panel.setEngine({ lines: [], text: 'Le calcul reprend à ton tour.' });
    if (!result?.move) return panel.setEngine({ lines: [], text: 'Calcul en cours…' });
    const lines = [result, ...(result.lines ?? [])].map(({ score, chance, line }) => ({
      score: Texts.formatScore(score), good: chance >= 0.5, moves: line.slice(0, 8).join(' '),
    }));
    panel.setEngine({ depth: result.depth, lines, text: '' });
  }

  function showButton() {
    const { level, myTurn, panel, current } = session;
    if (session.finished === current?.fen) return panel.setButton('Partie terminée', false);
    if (waiting()) return panel.setButton('Calcul en cours…', false);
    panel.setButton(LABELS[level], myTurn && level < REASONS);
  }

  /** Avancement, seulement si le joueur a demandé quelque chose : le calcul d'avance reste muet. */
  function showProgress() {
    const { job, result, level, panel } = session;
    const visible = ['analyse', 'explain'].includes(job?.kind) && (waiting() || (level > 0 && result?.partial));
    if (!visible) return panel.setProgress(null);
    const depth = result?.depth ?? 0;
    const text = job.kind === 'explain'
      ? 'Recherche des raisons…'
      : `${movesOf(depth)} coups vus sur ${settings.ahead}`;
    panel.setProgress({ value: job.kind === 'explain' ? settings.ahead : movesOf(depth), max: settings.ahead, text });
  }

  const movesOf = (depth) => Math.ceil(depth / 2);

  /** Barre d'évaluation : ce que l'on sait déjà de la position, sans calcul de plus. */
  function showBar() {
    const { panel, current, result, journal, game, playingAs, myTurn } = session;
    if (!settings.bar || !current || current.uncertain) return panel.setBar(null);
    if (session.finished === current.fen) {
      return panel.setBar(game.result?.winner ? Number(game.result.winner === playingAs) : 0.5);
    }
    if (myTurn && result?.chance !== undefined) return panel.setBar(result.chance);
    const after = journal.verdict(current.ply - 1)?.chances?.[1];
    // Rien de neuf : la barre garde sa dernière valeur.
    if (!myTurn && after !== undefined) panel.setBar(after);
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
   * Une seule recherche à la fois : le document hors écran annule la précédente. Renvoie `null`
   * si une autre l'a remplacée entre-temps, ou si la page n'est plus autorisée.
   */
  async function run(kind, message) {
    const mine = session;
    const id = ++sequence;
    mine.job = { id, kind };
    const reply = await send({ ...message, id });
    if (!allowed()) {
      checkUrl();
      return null;
    }
    if (session !== mine || mine.job?.id !== id) return null;
    mine.job = null;
    return reply;
  }

  /** Oublie la recherche en cours et arrête le moteur. */
  function halt() {
    if (!session.job) return;
    sequence++;
    session.job = null;
    notify({ type: 'cancel' });
  }

  /**
   * Lance la prochaine recherche utile, s'il n'y en a pas déjà une. Dans l'ordre : ce que le
   * bilan attend, l'indice demandé, le dernier coup joué, l'indice suivant calculé d'avance,
   * puis les coups plus anciens.
   */
  function work() {
    const mine = session;
    if (!mine || mine.job || !mine.panel.isOpen()) return;
    const { current, journal, playingAs, result } = mine;
    if (mine.requests.length > 0) return serve(mine.requests.shift());
    const advise = current && mine.myTurn && mine.finished !== current.fen && !result?.error;
    const missing = nextStep(result);
    if (advise && waiting() && missing) return missing();
    const pending = settings.alert && playingAs ? journal.pending(playingAs) : [];
    const latest = pending.at(-1);
    if (latest && latest.to.ply >= journal.last() - 1) return judge(latest);
    if (advise && (!current.uncertain || mine.level >= MOVE) && missing) return missing();
    if (latest) judge(latest);
  }

  /** Ce qu'il manque encore au conseil : d'abord ce qui est attendu ou déjà visible. */
  function nextStep(result) {
    if (!result || result.partial) return analyse;
    const { level, wanted } = session;
    const needsReasons = waiting() && (wanted === IDEA || wanted === REASONS);
    if (!result.reasons && needsReasons) return explain;
    const visible = settings.engine || Math.max(level, wanted) >= MOVE;
    if (!result.lines && visible) return others;
    if (!result.reasons) return explain;
    return result.lines ? null : others;
  }

  /** Recherche demandée par le bilan ou un exercice : elle passe devant tout le reste. */
  function request(message) {
    return new Promise((resolve) => {
      session.requests.push({ message, resolve });
      halt();
      work();
    });
  }

  async function serve({ message, resolve }) {
    const reply = await run('bilan', message);
    resolve(reply ?? { ok: false, cancelled: true });
    work();
  }

  async function sendFromReview(message) {
    const mine = session;
    const reply = await send(message);
    if (allowed()) return session === mine ? reply : null;
    checkUrl();
    return null;
  }

  async function analyse() {
    const mine = session;
    const { fen, ply } = mine.current;
    const wanted = 2 * settings.ahead;
    const reply = await run('analyse', {
      type: 'analyse', fen, history: historyBefore(ply), depth: wanted, ms: MAX_ANALYSE_MS,
    });
    // Annulée sans remplaçante : le prochain changement relancera.
    if (!reply || reply.cancelled) return;
    if (reply.fin) finish(reply.fin);
    mine.result = reply.ok ? { ...reply, wanted } : { error: reply.error };
    work();
    settle();
  }

  /**
   * Les autres coups possibles. Ce calcul profite du premier et voit parfois plus loin : si l'un
   * d'eux se révèle nettement meilleur, il devient le conseil, sauf si le joueur a déjà reçu un
   * indice qui parle de l'ancien sans montrer le coup, ou ses raisons.
   */
  async function others() {
    const mine = session;
    const { fen, ply } = mine.current;
    const { result } = mine;
    const reply = await run('others', {
      type: 'others', fen, history: historyBefore(ply), move: result.move, count: OTHERS,
      depth: result.depth, ms: OTHERS_MS,
    });
    if (!reply || reply.cancelled) return;
    result.lines = reply.ok ? reply.lines : [];
    const [first, ...rest] = result.lines;
    const settled = mine.level === 0 || mine.level === MOVE;
    if (first && settled && mine.wanted <= MOVE && first.chance - result.chance >= BETTER) {
      const { wanted, stopped, ms } = result;
      const lines = [result, ...rest].sort((a, b) => b.chance - a.chance);
      mine.result = { ...first, wanted, stopped, ms: ms + first.ms, lines };
    }
    work();
    settle();
  }

  async function explain() {
    const mine = session;
    const { fen, ply } = mine.current;
    const { result } = mine;
    const reply = await run('explain', {
      type: 'explain', fen, history: historyBefore(ply), move: result.move, ms: EXPLAIN_MS,
    });
    if (!reply || reply.cancelled) return;
    if (reply.ok) Object.assign(result, { reasons: reply.reasons, alternative: reply.alternative });
    else mine.result = { error: reply.error };
    work();
    settle();
  }

  /** Résultat d'une profondeur terminée, en cours de recherche. */
  function onProgress({ id, result }) {
    const { job } = session;
    if (job?.id !== id || job.kind !== 'analyse' || !result?.move) return;
    session.result = { ...result, wanted: 2 * settings.ahead, partial: true };
    settle();
  }

  function historyBefore(ply) {
    return session.journal.before(ply).map((old) => old.fen);
  }

  /** Le joueur se contente de ce qui est déjà calculé. */
  function stopSearch() {
    if (ADVICE.includes(session.job?.kind)) notify({ type: 'stop' });
  }

  function nextHint() {
    const { current, myTurn, level, result } = session;
    if (!current || !myTurn || waiting() || level >= REASONS || session.finished === current.fen) return;
    if (result?.error) session.result = null;
    session.wanted = level + 1;
    // Le jugement d'un coup déjà joué attendra.
    if (['judge', 'others'].includes(session.job?.kind) && !available(session.wanted)) halt();
    work();
    settle();
  }

  /** A-t-on de quoi montrer cet indice ? Un coup provisoire suffit s'il vient d'assez loin. */
  function available(level) {
    const { result } = session;
    if (!result?.move) return false;
    if (level === IDEA || level === REASONS) return Boolean(result.reasons);
    return !result.partial || result.depth >= Math.min(EARLY_DEPTH, result.wanted);
  }

  /** Met l'affichage au niveau de ce qui est connu et demandé. */
  function settle() {
    if (!session?.current) return;
    const { result, wanted, level } = session;
    showBar();
    if (result?.error && waiting()) {
      result.shown = true;
      session.wanted = level;
    } else if (waiting() && available(wanted)) {
      return reveal(wanted);
    } else if (level > 0 && result?.move) {
      showHint();
      track();
    }
    showTurn();
  }

  async function reveal(level) {
    const mine = session;
    const { fen } = mine.current;
    // La page a pu changer sans que l'observateur ait encore réagi : relit avant d'afficher.
    const latest = Position.parseFen((await askPage())?.fen)?.fen;
    if (!allowed()) return checkUrl();
    if (session !== mine || mine.current?.fen !== fen || mine.wanted < level || !available(level)) return;
    if (latest && latest !== fen) {
      setPosition(null);
      return scheduleRefresh();
    }
    mine.level = level;
    showHint();
    showTurn();
    track();
  }

  function showHint() {
    const { result, level, current, panel, opening } = session;
    const { reasons } = result;
    const from = result.move.slice(0, 2);
    const piece = PIECES[current.board[squareIndex(from)]?.toLowerCase()];
    panel.setScore(Texts.formatScore(result.score));
    const lines = [];
    if (reasons) lines.push({ text: Texts.idea(result), minor: level > IDEA });
    if (level === PIECE) lines.push({ text: `Pièce à jouer : ${piece} en ${from}.` });
    if (level >= MOVE) lines.push({ text: `Coup conseillé : ${result.san}`, strong: true });
    if (level >= MOVE && result.move[4]) {
      lines.push({ text: `Promotion : choisis ${PROMOTIONS[result.move[4]]}.`, strong: true });
    }
    const castling = level >= MOVE && Position.castlingOntoRook(current.board, result.move);
    if (castling) lines.push({ text: `Roque avec la tour en ${result.move.slice(2, 4)}.`, strong: true });
    if (level >= MOVE && result.lines?.length > 0) {
      const names = worthy(result).map((l) => `${l.san} (${Texts.formatScore(l.score)})`);
      lines.push({
        minor: true,
        text: names.length > 0 ? `Autres bons coups : ${names.join(', ')}` : 'Aucun autre coup ne tient la comparaison.',
      });
    }
    if (level === REASONS) {
      for (const reason of reasons) lines.push({ text: reason.text });
      const theory = opening?.moves.find((t) => t.move === result.move);
      if (theory) {
        lines.push({ text: `C’est un coup de théorie${theory.name ? ` : ${theory.name}` : ''}.` });
      }
      if (reasons.length === 0 && !theory) {
        lines.push({
          text: 'Pas de raison tactique fiable à donner : ce coup sort simplement en tête du calcul.',
        });
      }
      lines.push({ minor: true, text: `Suite prévue : ${result.line.slice(0, 6).join(' ')}` });
    }
    lines.push({ minor: true, text: effort(result) });
    panel.setHint(lines);
  }

  /** Autres coups assez bons pour être proposés. */
  const worthy = ({ chance, lines }) => (lines ?? []).filter((l) => chance - l.chance < WORTHY);

  /** Un mat ou un coup forcé arrêtent aussi la recherche plus tôt, sans que rien ne manque. */
  function effort({ depth, wanted, ms, partial, stopped }) {
    const [seen, goal] = [movesOf(depth), movesOf(wanted)];
    if (partial) return `Provisoire : ${seen} coups à l’avance sur ${goal}. Le conseil peut encore changer.`;
    if (stopped && depth < wanted) return `Arrêté à ${seen} coups à l’avance sur ${goal}.`;
    if (depth < wanted && ms > 0.95 * MAX_ANALYSE_MS) {
      return `Arrêté après ${MAX_ANALYSE_MS / 1000} s : ${seen} coups à l’avance sur ${goal}.`;
    }
    const time = ms < 100 ? 'instantané' : `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
    return `${Texts.plural(seen, 'coup')} à l’avance, ${time}.`;
  }

  const squareIndex = (name) => (Number(name[1]) - 1) * 8 + name.charCodeAt(0) - 97;

  // --- Partie en cours : journal, ouverture, enregistrement ---

  /** Ajoute la position au journal. Une suite différente de la partie connue en ouvre une autre. */
  function record(position) {
    const { journal, playingAs } = session;
    const last = journal.last();
    const early = firstPly() + 1;
    if (position.ply <= early && last > early) session.sawStart = true;
    const fresh = journal.add(position);
    const rewound = fresh && position.ply <= last;
    const otherSide = session.game.side !== undefined && session.game.side !== playingAs;
    if ((rewound && session.sawStart) || otherSide) {
      session.game = newGame();
      session.finished = null;
    } else if (rewound) {
      // Coup repris : la fin de partie éventuelle n'a plus eu lieu.
      session.game.result = null;
      session.finished = null;
    }
    if (fresh) session.sawStart = false;
    session.game.side = playingAs;
    // Coup repris ou nouvelle partie : l'alerte parlait d'un coup qui n'existe plus.
    if (fresh && !journal.verdict(session.alertPly)) {
      session.panel.setAlert(null);
      session.panel.setComment(null);
    }
    if (fresh) saveSoon();
  }

  function finish(fin) {
    const { current, game } = session;
    session.finished = current.fen;
    game.result = { fin, ply: current.ply, winner: fin === 'mat' ? 3 - current.side : null };
    saveSoon();
  }

  /** Partie en cours, au format du bilan. */
  const liveGame = () => Object.assign(session.game, { side: session.playingAs, journal: session.journal });

  /** Enregistre la partie dès que le joueur y a joué un coup. Panneau jamais ouvert : rien. */
  function saveSoon() {
    const mine = session;
    clearTimeout(mine.saving);
    mine.saving = setTimeout(() => {
      if (!chrome.runtime?.id || session !== mine || !mine.ready || !hasPlayed(mine)) return;
      store.save(toRecord(liveGame())).catch(() => {});
    }, SAVE_MS);
  }

  /** Page rechargée en pleine partie : reprend celle qui était enregistrée, avec ses jugements. */
  async function resume(position) {
    const mine = session;
    // Une partie importée n'est pas celle de la page.
    const last = (await store.list()).find((g) => !g.imported);
    if (session !== mine || !last || last.id === mine.game.id) return;
    if (last.side !== mine.playingAs || Date.now() - last.date > RESUME_MS) return;
    const saved = await store.load(last.id);
    if (session !== mine || !saved) return;
    const old = saved.positions.at(-1);
    const known = [...mine.journal.before(Infinity)];
    const at = (ply) => saved.positions.find((p) => p.ply === ply);
    const start = (fen) => fen.split(' ').slice(0, 3).join(' ');
    const agrees = known.every(({ ply, fen }) => !at(ply) || start(at(ply).fen) === start(fen));
    if (!agrees || old.ply < firstPly() + 2) return;
    // Partie finie : seule sa dernière position la désigne encore. Une autre peut commencer pareil.
    if (saved.result && old.ply !== position.ply) return;
    if (!at(position.ply)) {
      // Des coups ont pu être joués pendant le rechargement : au plus un de chaque camp.
      const reply = await send({ type: 'opening', fens: [old.fen, position.fen] });
      if (session !== mine || !reply.ok || reply.played.length === 0) return;
    }
    const game = fromRecord(saved);
    for (const entry of saved.positions) mine.journal.fill(entry);
    for (const v of saved.verdicts) mine.journal.setVerdict(v.ply, v.to, v);
    mine.game = { ...game, journal: mine.journal };
    // Une fin de partie déjà vue l'a été pour l'ancienne : à inscrire dans celle-ci.
    mine.finished = null;
  }

  /** Demande au livre le nom, l'idée et la théorie de la position affichée. */
  async function readOpening() {
    const mine = session;
    const position = mine.current;
    if (!mine.panel.isOpen()) return;
    // Rien ne mène ici : page rechargée, peut-être après un bref passage par la position de départ.
    const linked = mine.journal.before(position.ply).some((old) => old.ply >= position.ply - 2);
    if (position.ply > firstPly() + 1 && !linked) await resume(position);
    if (session !== mine) return;
    mine.ready = true;
    // La position suivante a déjà lancé sa propre lecture.
    if (mine.current !== position) return;
    // Arrivée en cours de partie : la liste de coups de la page donne le début.
    if (position.ply > firstPly() && mine.journal.before(position.ply).length === 0) {
      await recoverMoves();
      if (session !== mine || mine.current !== position) return;
    }
    const reply = await send({ type: 'opening', fens: [...historyBefore(position.ply), position.fen] });
    if (!allowed()) return checkUrl();
    if (session !== mine || mine.current !== position || !reply.ok) return;
    mine.opening = reply;
    if (reply.name) mine.game.opening = { name: reply.name, code: reply.code };
    if (reply.fin && mine.finished !== position.fen) {
      halt();
      finish(reply.fin);
      showTurn();
    }
    showBar();
    showMoves();
    saveSoon();
    work();
    if (!reply.name) return mine.panel.setOpening(null);

    const lines = Texts.plans(reply, mine.playingAs);
    // Comme tout conseil : seulement quand c'est à toi de jouer.
    if (reply.inBook && reply.moves.length > 0 && position.side === mine.playingAs) {
      lines.push({ text: `Coups de théorie : ${Texts.theoryList(reply.moves)}.` });
    } else if (reply.inBook && reply.moves.length === 0) {
      lines.push({ minor: true, text: 'Fin de cette ligne dans le livre.' });
    } else if (reply.exit) {
      lines.push({ minor: true, text: `${Texts.whoLeft(reply.exit, mine.playingAs)}.` });
    }
    mine.panel.setOpening({ name: reply.name, code: reply.code, lines });
  }

  /** Coups joués, avec leur qualité si l'alerte est active : sinon, elle la révélerait. */
  function showMoves() {
    const { opening, journal, playingAs, panel } = session;
    if (!opening) return;
    const verdicts = journal.verdicts(playingAs);
    const moves = Games.timeline({ side: playingAs, played: opening.played, verdicts });
    panel.setMoves(moves.map(({ ply, san, side, class: quality }) => ({
      ply, san, side, class: settings.alert || quality === 'theorie' ? quality : null,
    })));
  }

  // --- Alerte et bilan : jugement des coups déjà joués ---

  /** Juge un coup du joueur. Interrompu par un indice, il sera repris. */
  async function judge({ from, to }) {
    const mine = session;
    const reply = await run('judge', {
      type: 'judge', fen: from.fen, after: to.fen, history: historyBefore(from.ply), ms: JUDGE_MS,
    });
    if (!reply || reply.cancelled) return;
    // La position a pu être remplacée entre-temps (coup repris).
    const current = mine.journal.get(from.ply)?.fen === from.fen && mine.journal.get(to.ply)?.fen === to.fen;
    if (current) {
      applyVerdict(mine.journal, from, to, reply);
      // Pas d'alerte pour les coups anciens jugés après coup.
      if (reply.ok && settings.alert && to.ply >= mine.journal.last() - 1) showAlert(from.ply, reply);
      showMoves();
      showBar();
      saveSoon();
    }
    showReviewButton();
    work();
  }

  /** Commente le coup, ou prévient s'il coûte cher, sans donner le meilleur : il reste au bilan, pour laisser chercher. */
  function showAlert(ply, verdict) {
    const serious = verdict.class === 'gaffe' || verdict.class === 'erreur';
    session.alertPly = ply;
    if (!serious && !verdict.missedMate) {
      const { fen } = session.journal.get(ply);
      const sacrifice = session.opening?.played.find((p) => p.fen === fen)?.sacrifice;
      const quality = Games.qualityOf({ ...verdict, sacrifice, best: Boolean(verdict.best) && verdict.best === verdict.played });
      session.panel.setAlert(null);
      return session.panel.setComment({
        quality, text: `${moveNumber(ply)} ${verdict.playedSan} : ${Texts.QUALITY_NAMES[quality]}`,
      });
    }
    session.panel.setComment(null);
    const move = `${moveNumber(ply)} ${verdict.playedSan}`;
    const lines = [];
    if (serious) lines.push(`Chances de gain : ${Texts.chances(verdict.chances)}.`);
    if (verdict.missedMate) lines.push(`Il y avait un mat en ${verdict.missedMate}.`);
    if (serious && verdict.reply.length > 0) lines.push(`Réponse à craindre : ${verdict.reply[0]}.`);
    const title = serious ? (verdict.class === 'gaffe' ? 'Gaffe' : 'Erreur') : 'Mat manqué';
    session.panel.setAlert(`${title} : ${move}`, lines);
  }

  function showReviewButton() {
    // Même un coup qu'on n'a pas vu : la liste de coups de la page permettra peut-être de le retrouver.
    session.panel.setReviewButton('Bilan de la partie', Boolean(session.playingAs) && hasPlayed(session));
  }

  async function openReview() {
    const mine = session;
    if (!mine.playingAs || mine.review.isOpen() || !hasPlayed(mine)) return;
    mine.panel.setReviewButton('Bilan…', false);
    await recoverMoves();
    if (session === mine) mine.review.open(liveGame());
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
    const reply = await send({ type: 'replay', moves: moves.join(' '), start: mine.start ?? '' });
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

  // --- Dessin ---

  /** `known` : seules comptent les pièces à leur place dans cette position, pas un pion en main. */
  function flipped(known = null) {
    const { board } = session;
    const rect = board.getBoundingClientRect();
    const settled = readPieces(board).filter(({ piece, square }) => !known || known[square] === piece);
    const pieces = settled.map(({ square, element }) => {
      const r = element.getBoundingClientRect();
      return {
        square,
        x: r.left + r.width / 2 - rect.left,
        y: r.top + r.height / 2 - rect.top,
      };
    });
    return Position.detectFlipped(pieces, rect.width / 8);
  }

  /**
   * Suit l'échiquier image par image pendant un court moment, puis s'arrête : au repos, rien
   * n'est recalculé. Appelé à chaque signe de changement (défilement, taille, pièces, indice).
   */
  function track() {
    if (!session || !hasDrawing()) return;
    session.trackUntil = performance.now() + TRACK_MS;
    if (session.frame) return;
    let frames = 0;
    const follow = () => {
      if (!session) return;
      session.frame = 0;
      if (!allowed()) return deactivate();
      if (!session.board?.isConnected || !hasDrawing()) return stopDrawing();
      const last = performance.now() >= session.trackUntil;
      // Le sens est relu plusieurs fois par seconde : retourner l'échiquier peut être animé.
      if (last || frames++ % 6 === 0) redraw();
      placeDrawing();
      if (!last) session.frame = requestAnimationFrame(follow);
    };
    follow();
  }

  const threatsShown = () => (settings.threats && session.myTurn ? session.threats ?? [] : []);

  const hasDrawing = () => Boolean(session.current) && session.panel.isOpen()
    && (session.level >= PIECE || threatsShown().length > 0);

  /** Redessine si l'indice, les coups, les menaces ou le sens de l'échiquier ont changé. */
  function redraw() {
    const { panel, drawn, current } = session;
    const side = flipped(current.board);
    if (side === null) {
      // Sens inconnu : une flèche fausse serait pire que pas de flèche.
      if (drawn) panel.clearDrawing();
      session.drawn = null;
      return;
    }
    const marks = scene(side);
    const shape = JSON.stringify(marks);
    if (drawn?.shape === shape) return;
    panel.draw(marks);
    session.drawn = { shape, rect: null };
  }

  /** Tout ce qui se dessine sur l'échiquier, du dessous au dessus. Format : voir overlay.js. */
  function scene(side) {
    const { level, result, current } = session;
    const center = (name) => Position.squareCenter(squareIndex(name), 1, side);
    const ends = (move) => ({ from: center(move.slice(0, 2)), to: center(move.slice(2, 4)) });
    const choice = level >= MOVE ? promotionChoice(result.move, current, side) : null;
    // Menu de promotion ouvert : il couvre la colonne, seule la pièce à prendre compte.
    if (choice) return [{ kind: 'choice', at: choice }];
    const marks = threatsShown().map(({ move, kind }) => ({ kind: 'threat', ...ends(move), strong: kind !== 'echange' }));
    if (level === PIECE) marks.push({ kind: 'ring', at: center(result.move.slice(0, 2)) });
    if (level >= MOVE) {
      for (const { move } of worthy(result)) marks.push({ kind: 'alternative', ...ends(move) });
      marks.push({ kind: 'arrow', ...ends(result.move), draft: Boolean(result.partial) || !result.lines });
    }
    return marks;
  }

  /** Demande les menaces de la position, une seule fois, et seulement à ton tour. */
  async function readThreats() {
    const mine = session;
    const { current, myTurn, threats, panel, playingAs, finished } = mine;
    if (!settings.threats || !myTurn || threats || current.uncertain || !panel.isOpen() || finished === current.fen) return;
    mine.threats = [];
    const reply = await send({ type: 'threats', fen: current.fen, victim: playingAs });
    if (!allowed()) return checkUrl();
    if (session !== mine || mine.current !== current) return;
    mine.threats = reply.ok ? reply.threats.slice(0, MAX_THREATS) : null;
    track();
  }

  /**
   * Menu de promotion ouvert sur le coup conseillé : centre, en cases, de la pièce à y prendre.
   * `null` si le menu n'est pas ouvert, ou s'il l'est pour un autre coup.
   */
  function promotionChoice(move, { board, side }, turned) {
    if (!move[4]) return null;
    const pieces = readPieces(session.board);
    if (!Position.isPromoting(board, pieces, side)) return null;
    const [from, to] = [squareIndex(move.slice(0, 2)), squareIndex(move.slice(2, 4))];
    const pawn = side === 1 ? 'P' : 'p';
    const elsewhere = ({ piece, square }) => piece === pawn
      && (square === from || (square !== to && Math.floor(square / 8) === Math.floor(to / 8)));
    if (pieces.some(elsewhere)) return null;
    const target = Position.squareCenter(to, 1, turned);
    const item = session.board.querySelector(`.promotion-piece.${side === 1 ? 'w' : 'b'}${move[4]}`);
    const rect = item?.getBoundingClientRect();
    if (rect?.width > 0) {
      const frame = session.board.getBoundingClientRect();
      const cell = (offset, size) => Math.floor((offset / size) * 8) + 0.5;
      const x = cell(rect.left + rect.width / 2 - frame.left, frame.width);
      const y = cell(rect.top + rect.height / 2 - frame.top, frame.height);
      return x === target.x ? { x, y } : null;
    }
    // Pièce introuvable dans la page : ordre relevé sur chess.com, depuis la case d'arrivée.
    return { x: target.x, y: target.y + 'qnrb'.indexOf(move[4]) * (target.y < 4 ? 1 : -1) };
  }

  /** Cale le dessin sur l'échiquier. Renvoie `true` s'il a bougé. */
  function placeDrawing() {
    const { drawn, board, panel } = session;
    if (!drawn) return false;
    const { left, top, width, height } = board.getBoundingClientRect();
    const rect = { left, top, width, height };
    if (drawn.rect && Object.keys(rect).every((side) => rect[side] === drawn.rect[side])) return false;
    drawn.rect = rect;
    panel.moveBoard(width > 0 && height > 0 ? rect : null);
    return true;
  }

  function redrawOrStop() {
    if (hasDrawing()) track();
    else stopDrawing();
  }

  function stopDrawing() {
    cancelAnimationFrame(session.frame);
    session.frame = 0;
    session.drawn = null;
    session.panel.clearDrawing();
  }

  // --- Réglages ---

  function changeSettings(changes) {
    Object.assign(settings, changes);
    chrome.storage?.local.set({ settings }).catch(() => {});
    if (!session?.current) return;
    if (changes.ahead) {
      // Le conseil affiché venait d'une autre profondeur.
      if (ADVICE.includes(session.job?.kind)) halt();
      resetAdvice();
      showTurn();
    }
    if (changes.alert === false) {
      session.panel.setAlert(null);
      session.panel.setComment(null);
    }
    if (changes.engine !== undefined) showEngine();
    if (changes.threats === false) redrawOrStop();
    if (changes.alert) {
      // Rattrape le dernier coup, déjà jugé ou non.
      const [latest] = session.journal.verdicts(session.playingAs).slice(-1);
      if (latest && latest.to >= session.journal.last() - 1) showAlert(latest.ply, latest);
    }
    if (changes.alert !== undefined) showMoves();
    if (changes.bar !== undefined) showBar();
    // Relit la position, puis reprend le calcul et la flèche automatique.
    scheduleRefresh();
  }

  function cleanSettings(raw) {
    if (!raw || typeof raw !== 'object') return;
    if (Number.isInteger(raw.ahead) && raw.ahead >= 1 && raw.ahead <= 10) settings.ahead = raw.ahead;
    // Avant la version 2, « auto » était le réglage de départ, pas un choix.
    if (THEMES.includes(raw.theme) && (raw.version === 2 || raw.theme !== 'auto')) settings.theme = raw.theme;
    if (globalThis.ChessCoachNotation.STYLES.includes(raw.notation)) settings.notation = raw.notation;
    settings.alwaysArrow = raw.alwaysArrow === true;
    settings.alert = raw.alert !== false;
    settings.opening = raw.opening === true;
    settings.bar = raw.bar === true;
    settings.threats = raw.threats === true;
    settings.engine = raw.engine === true;
    settings.aids = raw.aids !== false;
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
  // Ce qui peut déplacer l'échiquier à l'écran. `capture` : un défilement ne remonte pas.
  addEventListener('scroll', track, { capture: true, passive: true });
  addEventListener('resize', track, { passive: true });
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== chrome.runtime.id || sender.tab || !session || !allowed()) return;
    if (message?.type === 'progress') onProgress(message);
    if (message?.type === 'command' && message.command === 'indice' && session.panel.isOpen()) nextHint();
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
