// Pages du panneau qui remplacent le jeu : bilan, exercice, historique.
//
// Chaque fonction reçoit l'état envoyé par review.js et renvoie des éléments. `ui` fournit
// { node(tag, classe, texte), button(classe, texte, clic), send(type, contenu) }, où les textes
// passent par la notation choisie.
(() => {
  const { COLOR, BAD, miniBoard, qualityIcon, squareAt } = globalThis.ChessCoachDraw;
  const { moveNumber } = globalThis.ChessCoachJournal;
  const { MARKS, QUALITIES } = globalThis.ChessCoachGames;
  const { CLASS_NAMES, QUALITY_NAMES, THEME_NAMES, percent, plural } = globalThis.ChessCoachTexts;
  const { lineChart, bars } = globalThis.ChessCoachCharts;

  const PHASES = { ouverture: 'Ouverture', milieu: 'Milieu de partie', finale: 'Finale' };
  /** Lignes du tableau des coups, au pluriel. */
  const ROWS = {
    brillant: 'Brillants', meilleur: 'Meilleurs', excellent: 'Excellents', bon: 'Bons', theorie: 'Théorie',
    imprecision: 'Imprécisions', erreur: 'Erreurs', manque: 'Occasions manquées', gaffe: 'Gaffes',
  };
  /** Points de pourcentage perdus par coup, à une décimale. */
  const points = (loss) => `${(100 * loss).toFixed(1).replace('.', ',')} pt`;
  const paragraphs = (ui, lines) =>
    lines.map((l) => ui.node('p', l.minor ? 'minor' : l.strong ? 'strong' : '', l.text));

  /** Coups par paires numérotées. `onSelect(rang)` les rend cliquables. */
  function moveList(ui, moves, { onSelect, index = null } = {}) {
    const root = ui.node('div', 'moves');
    let row = null;
    moves.forEach(({ ply, san, side, class: quality, quality: fine }, i) => {
      if (!row || side === 1) {
        row = ui.node('div', 'row');
        row.append(ui.node('span', 'number', `${Math.floor(ply / 2)}.`));
        // Une partie prise en route peut commencer par un coup noir.
        if (side === 2) row.append(ui.node('span', 'move', '…'));
        root.append(row);
      }
      const cell = onSelect
        ? ui.button('move', san, () => onSelect(i))
        : ui.node('span', 'move', san);
      if (MARKS[quality]) {
        const mark = ui.node('b', `mark ${quality}`, MARKS[quality]);
        mark.title = CLASS_NAMES[quality];
        cell.append(mark);
        cell.setAttribute('aria-label', `${cell.firstChild.data}, ${CLASS_NAMES[quality]}`);
      } else if (fine === 'brillant') {
        cell.append(qualityIcon(fine, QUALITY_NAMES[fine]));
      } else if (quality === 'theorie') {
        cell.classList.add('theory');
        cell.title = 'Coup de théorie';
      }
      if (i === index) cell.setAttribute('aria-current', 'true');
      row.append(cell);
    });
    return root;
  }

  /** Toujours en haut à gauche, à la même place sur toutes les pages. */
  function backButton(ui, page) {
    const node = ui.button('back', page.back, () => ui.send('back'));
    node.title = `${page.back} (Échap)`;
    return node;
  }

  function board(page, label, extra = {}) {
    return miniBoard({ board: page.board, flipped: page.flipped, arrows: page.arrows, badge: page.badge, label, ...extra });
  }

  function legend(ui, better) {
    const root = ui.node('div', 'legend');
    for (const [text, color] of [['joué', BAD], [better ?? 'meilleur', COLOR]]) {
      const item = ui.node('span');
      const line = ui.node('i');
      line.style.background = color;
      item.append(line, text);
      root.append(item);
    }
    return root;
  }

  // --- Bilan ---

  function chancesChart(ui, { curve, moves, index }) {
    if (curve.length < 2) return [];
    const byPly = new Map(moves.map((m, i) => [m.ply, { ...m, i }]));
    const chosen = index === null ? null : moves[index].ply + 1;
    const list = curve.map(({ ply, chance }, i) => {
      // Un point suit le coup joué juste avant.
      const move = byPly.get(ply - 1);
      return {
        x: ply,
        y: chance,
        gap: i > 0 && curve[i - 1].ply !== ply - 1,
        value: percent(chance),
        label: move ? `après ${moveNumber(move.ply)} ${ui.text(move.san)}` : 'au départ',
        mark: move?.mine && MARKS[move.class] ? move.class : null,
        onClick: move && (() => ui.send('select', { index: move.i })),
      };
    });
    const chart = lineChart({
      points: list,
      area: true,
      reference: { y: 0.5, text: '50 %' },
      at: chosen === null ? null : list.findIndex((p) => p.x === chosen),
      label: `Tes chances de gain au fil de la partie, de ${percent(curve[0].chance)} à ${percent(curve.at(-1).chance)}`,
    });
    return [chart];
  }

  function download(name, text, type = 'application/x-chess-pgn') {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([text], { type }));
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  /** Fait choisir un fichier au joueur, puis en donne le texte. */
  function pickFile(accept, onText) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.addEventListener('change', async () => {
      if (input.files[0]) onText(await input.files[0].text());
    });
    input.click();
  }

  /** Bulle du coach : ce qu'il y a à retenir, avec la pastille du coup s'il y en a un. */
  function bubble(ui, className, text, quality = null) {
    const root = ui.node('div', 'coach');
    const image = ui.node('img');
    image.src = 'icones/logo.svg';
    image.alt = '';
    const say = ui.node('div', 'bubble');
    if (quality) say.append(qualityIcon(quality));
    say.append(ui.node('p', className, text));
    root.append(image, say);
    return root;
  }

  /** Précision des deux camps, nombre de coups par qualité, et note de chaque phase. */
  function comparison(ui, players) {
    const root = ui.node('div', 'versus');
    const line = (className, name, cells, middle = null) => {
      const row = ui.node('div', `line ${className}`);
      row.append(ui.node('span', 'name', name), cells[0], middle ?? ui.node('span'), cells[1]);
      root.append(row);
    };
    line('players', '', players.map((p) => ui.node('b', p.side === 1 ? 'white' : 'black', p.name)));
    line('accuracy', 'Précision', players.map((p) => ui.node(
      'b', p.side === 1 ? 'white' : 'black', p.accuracy === null ? '–' : p.accuracy.toFixed(1).replace('.', ','),
    )));
    for (const quality of QUALITIES) {
      const cells = players.map((p) => ui.node('b', `count ${quality}`, String(p.counts[quality])));
      line('', ROWS[quality], cells, qualityIcon(quality));
    }
    for (const [phase, name] of Object.entries(PHASES)) {
      if (players.every((p) => !p.phases[phase])) continue;
      const cells = players.map(({ phases }) => (phases[phase]
        ? qualityIcon(phases[phase], ROWS[phases[phase]])
        : ui.node('b', '', '–')));
      line('phase', name, cells);
    }
    return root;
  }

  function bilan(page, ui) {
    const { moves, index } = page;
    const go = (target) => ui.send('select', { index: target });
    const parts = [backButton(ui, page)];
    if (index === null) parts.push(ui.node('h2', 'heading', 'Bilan de la partie'), bubble(ui, '', page.summary));
    parts.push(...chancesChart(ui, page));
    if (page.players) parts.push(comparison(ui, page.players));
    if (moves.length > 0) parts.push(moveList(ui, moves, { index, onSelect: go }));
    parts.push(index === null ? ui.node('p', 'title', page.title) : bubble(ui, 'title', page.title, page.quality));
    if (page.board) {
      const row = ui.node('div', 'detail');
      const side = ui.node('div', 'lines');
      if (page.arrows.length > 1) side.append(legend(ui, page.better));
      side.append(...paragraphs(ui, page.aside ?? []));
      row.append(board(page, page.title), side);
      parts.push(row);
    }
    const lines = ui.node('div', 'lines');
    lines.append(...paragraphs(ui, page.lines ?? []));
    parts.push(lines);

    if (moves.length > 0) {
      const foot = ui.node('div', 'foot');
      const step = (text, name, target, enabled) => {
        const node = ui.button('secondary', text, () => go(target));
        node.setAttribute('aria-label', name);
        node.disabled = !enabled;
        return node;
      };
      const fault = ui.button('secondary', 'Faute suivante', () => ui.send('fault'));
      fault.disabled = !page.nextFault;
      const steps = ui.node('div', 'steps');
      steps.append(
        step('‹', 'Coup précédent', index === 0 ? null : (index ?? 0) - 1, index !== null),
        fault,
        step('›', 'Coup suivant', index === null ? 0 : index + 1, index === null || index < moves.length - 1),
      );
      const tools = ui.node('div', 'tools');
      const drill = ui.button('primary', 'Rejouer mes erreurs', () => ui.send('drill'));
      drill.disabled = page.faults === 0;
      const pgn = ui.button('secondary', 'PGN', () => download(page.file, page.pgn));
      pgn.title = 'Télécharger la partie au format PGN';
      const explore = ui.button('secondary', 'Et si ?', () => ui.send('explore'));
      explore.title = 'Essayer un autre coup contre le moteur';
      explore.disabled = !page.explore;
      tools.append(drill, explore);
      if (index === null) {
        drill.className = 'secondary';
        steps.replaceChildren(fault, drill, pgn);
        steps.classList.add('even');
        foot.append(ui.button('primary', 'Commencer le bilan', () => go(0)), steps);
      } else foot.append(steps, tools);
      parts.push(foot);
    }
    return parts;
  }

  // --- Exercice ---

  /**
   * Échiquier où l'on joue : clic, glisser, ou flèches et Entrée. Renvoie aussi la rangée de
   * boutons, vide sauf quand il faut choisir une pièce de promotion.
   */
  function playBoard(page, ui) {
    const root = ui.node('div', 'play');
    const promotion = ui.node('div', 'steps');
    const names = { q: 'Dame', r: 'Tour', b: 'Fou', n: 'Cavalier' };
    const onPromotion = (moves) => promotion.replaceChildren(...moves.map((move) =>
      ui.button('secondary', names[move[4]], () => ui.send('attempt', { move }))));
    const name = (square) => 'abcdefgh'[square % 8] + (Math.floor(square / 8) + 1);
    const between = (from, to) => page.moves.filter((m) => m.startsWith(name(from) + name(to)));
    const movable = (square) => page.moves.some((m) => m.startsWith(name(square)));
    let chosen = null;
    let cursor = null;

    function draw() {
      const marks = new Map();
      if (chosen !== null) {
        for (let square = 0; square < 64; square++) if (between(chosen, square).length > 0) marks.set(square, 'possible');
        marks.set(chosen, 'choisie');
      }
      root.replaceChildren(board(page, page.title, { marks, cursor, arrows: chosen === null ? page.arrows : [] }));
    }

    /** Joue vers `square` si c'est possible. */
    function tryMove(square) {
      const found = chosen === null ? [] : between(chosen, square);
      if (found.length === 0) return false;
      if (found.length > 1) onPromotion(found);
      else ui.send('attempt', { move: found[0] });
      return true;
    }

    function press(square) {
      if (square === null || tryMove(square)) return;
      chosen = square !== chosen && movable(square) ? square : null;
      draw();
    }

    if (page.moves.length > 0) {
      root.tabIndex = 0;
      root.setAttribute('role', 'application');
      root.setAttribute('aria-label', 'Échiquier : flèches pour choisir une case, Entrée pour valider');
      const under = (event) => {
        const box = root.getBoundingClientRect();
        return squareAt((event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height, page.flipped);
      };
      let pressed = null;
      root.addEventListener('pointerdown', (event) => {
        pressed = under(event);
        press(pressed);
      });
      root.addEventListener('pointerup', (event) => {
        const square = under(event);
        if (square !== null && square !== pressed) tryMove(square);
      });
      root.addEventListener('keydown', (event) => {
        const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: 8, ArrowDown: -8 }[event.key];
        if (event.key === 'Enter' && cursor !== null) press(cursor);
        else if (step) {
          const turned = page.flipped ? -step : step;
          const next = cursor === null ? (page.flipped ? 60 : 4) : cursor + turned;
          const wraps = Math.abs(step) === 1 && cursor !== null && Math.floor(next / 8) !== Math.floor(cursor / 8);
          if (next >= 0 && next < 64 && !wraps) cursor = next;
          draw();
        } else return;
        event.preventDefault();
        event.stopPropagation();
      });
    }
    draw();
    return [root, promotion];
  }

  function exercice(page, ui) {
    const done = page.state === 'trouve' || page.state === 'vu';
    const lines = ui.node('div', `lines ${page.state}`);
    lines.setAttribute('aria-live', 'polite');
    lines.append(...paragraphs(ui, page.lines));
    const [play, promotion] = playBoard(page, ui);
    const foot = ui.node('div', 'foot');
    if (done) {
      const text = page.last ? 'Terminer' : 'Exercice suivant';
      foot.append(ui.button('primary', text, () => ui.send('nextExercise')));
    } else {
      const tools = ui.node('div', 'tools');
      const clue = ui.button('secondary', 'La pièce', () => ui.send('clue'));
      clue.disabled = page.clue || page.state === 'verifie';
      const reveal = ui.button('secondary', 'Voir la réponse', () => ui.send('reveal'));
      reveal.disabled = page.state === 'verifie';
      tools.append(clue, reveal);
      foot.append(tools);
    }
    return [
      backButton(ui, page), ui.node('p', 'minor', page.summary), ui.node('p', 'title', page.title),
      play, promotion, lines, foot,
    ];
  }

  // --- Historique ---

  /** Bouton qui demande un second clic avant d'agir. */
  function careful(ui, className, text, question, act) {
    let armed = false;
    const node = ui.button(className, text, () => {
      if (armed) return act();
      armed = true;
      node.textContent = question;
      setTimeout(() => {
        armed = false;
        node.textContent = text;
      }, 4000);
    });
    return node;
  }

  const day = (date) => new Date(date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });

  function trendChart(ui, trend) {
    const highest = Math.max(...trend.map((g) => g.loss), 0.01);
    return [
      ui.node('h2', '', 'Perte moyenne par coup, partie après partie'),
      lineChart({
        points: trend.map((g, i) => ({
          x: i, y: (g.loss / highest) * 0.92, value: points(g.loss), label: day(g.date),
          mark: i === trend.length - 1 ? 'last' : null, onClick: () => ui.send('openGame', { id: g.id }),
        })),
        label: `Perte moyenne par coup, de ${points(trend[0].loss)} à ${points(trend.at(-1).loss)} sur ${trend.length} parties`,
      }),
      ui.node('p', 'minor', `Dernière partie : ${points(trend.at(-1).loss)}. Plus c’est bas, mieux c’est.`),
    ];
  }

  /** Sauvegarde et restauration. La lecture du stockage se fait ici, l'écriture côté page. */
  function backup(ui, empty) {
    const root = ui.node('div', 'row-even');
    if (!empty) {
      root.append(ui.button('secondary', 'Sauvegarder', async () => {
        const { games, cards } = await globalThis.ChessCoachStore.everything();
        const now = new Date();
        const name = `chess-coach-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}.json`;
        download(name, globalThis.ChessCoachBackup.pack(games, cards, now.getTime()), 'application/json');
      }));
    }
    root.append(ui.button('secondary', 'Restaurer', () => pickFile('.json,application/json', (text) => ui.send('restore', { text }))));
    return root;
  }

  function notice(ui, text) {
    if (!text) return [];
    const node = ui.node('p', 'notice', text);
    node.setAttribute('role', 'status');
    return [node];
  }

  function historique(page, ui) {
    const { games, stats } = page;
    if (games.length === 0) {
      return [
        backButton(ui, page),
        ui.node('p', 'title', 'Historique'),
        ...notice(ui, page.notice),
        ui.node('p', 'minor', 'Aucune partie enregistrée. Les prochaines le seront ici, sur cet ordinateur seulement.'),
        backup(ui, true),
      ];
    }
    const parts = [
      backButton(ui, page),
      ui.node('p', 'title', 'Historique'),
      ...notice(ui, page.notice),
      ui.node('p', 'minor', `${plural(stats.games, 'partie')}. Coups jugés : ${stats.moves}.`),
    ];
    if (stats.trend.length > 1) parts.push(...trendChart(ui, stats.trend));
    if (stats.themes.length > 0) {
      parts.push(
        ui.node('h2', '', 'Tes fautes les plus fréquentes'),
        bars(stats.themes.map(({ theme, times }) => ({
          name: THEME_NAMES[theme] ?? theme, value: times, text: String(times),
        }))),
      );
    }
    if (stats.phases.length > 1) {
      parts.push(
        ui.node('h2', '', 'Perte moyenne par coup, selon la phase'),
        bars(stats.phases.map(({ name, loss }) => ({ name: PHASES[name], value: loss, text: points(loss) }))),
      );
    }
    parts.push(ui.node('h2', '', 'Parties'));
    const list = ui.node('ul', 'games');
    for (const g of games) {
      const item = ui.node('li');
      const faults = g.moves > 0
        ? `${plural(g.blunders, 'gaffe')}, ${plural(g.mistakes, 'erreur')}, ${points(g.loss)} par coup`
        : 'coups non jugés';
      const open = ui.button('game', '', () => ui.send('openGame', { id: g.id }));
      open.append(
        ui.node('span', 'who', `${g.bot} : ${g.outcome}`),
        ui.node('span', 'minor', day(g.date)),
        ui.node('span', 'minor', `${g.opening ?? 'Ouverture inconnue'}, avec les ${g.side === 1 ? 'blancs' : 'noirs'}`),
        ui.node('span', 'minor', faults),
      );
      const remove = careful(ui, 'remove', '×', 'Effacer ?', () => ui.send('removeGame', { id: g.id }));
      remove.setAttribute('aria-label', `Effacer la partie du ${day(g.date)} contre ${g.bot}`);
      item.append(open, remove);
      list.append(item);
    }
    parts.push(list, ui.node('h2', '', 'Sauvegarde'), backup(ui, false), careful(
      ui, 'link', 'Effacer tout l’historique', 'Cliquer encore pour tout effacer',
      () => ui.send('clearGames'),
    ));
    const drill = ui.button('primary', 'Rejouer mes anciennes erreurs', () => ui.send('drillAll'));
    drill.disabled = page.due === 0;
    const foot = ui.node('div', 'foot');
    foot.append(drill);
    return [...parts, foot];
  }

  const attente = (page, ui) => [backButton(ui, page), ui.node('p', 'minor', page.text)];

  const PAGES = { bilan, exercice, historique, attente };
  const render = (page, ui) => PAGES[page.kind](page, ui);
  /** Pages définies ailleurs : nom → fonction. */
  const register = (pages) => Object.assign(PAGES, pages);

  globalThis.ChessCoachPages = Object.freeze({
    render, register, moveList, paragraphs, backButton, playBoard, pickFile,
  });
})();
