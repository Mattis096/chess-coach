// Panneau et flèche, dans un shadow DOM. Aucune logique d'échecs ici.
//
// Tout texte passe par `textContent` : rien de ce qui vient de la page n'est interprété.
(() => {
  const SVG = 'http://www.w3.org/2000/svg';
  const COLOR = '#e8912d';
  const BAD = '#e0523f';

  // Silhouettes maison, dans un carré de 40 unités. Pas de glyphes Unicode : Windows les
  // affiche souvent en emoji.
  const BASE = 'M11 32h18v4H11z';
  const SHAPES = {
    p: `M20 7.5a5.5 5.5 0 1 1 0 11a5.5 5.5 0 1 1 0-11z M17 18h6l3.5 13h-13z ${BASE}`,
    n: `M12.5 31c0-6 5-7 4.5-11l-6 3l-2.500-4l6.500-9.500l2.500-4.500l2.500 4c8 4 9 13 9 22z ${BASE}`,
    b: `M20 4.500a2.500 2.500 0 1 1 0 5a2.500 2.500 0 1 1 0-5z M20 10c8 5 8.500 11 4.500 16h-9c-4-5-3.500-11 4.500-16z M14 27.500h12v3H14z ${BASE}`,
    r: `M11 8h4v4h3V8h4v4h3V8h4v8l-3 3v12H14V19l-3-3z ${BASE}`,
    q: `M8 11l6 10l1.500-13l4.500 12l4.500-12l1.500 13l6-10l-3.500 20h-17z ${BASE}`,
    k: `M18.500 4h3v3h3v3h-3v4c11-2.500 14 7 6 17h-15c-8-10-5-19.500 6-17v-4h-3V7h3z ${BASE}`,
  };

  const STYLE = `
    :host { all: initial; }
    .layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483000; }
    .board { position: absolute; overflow: visible; pointer-events: none; }
    .panel {
      position: absolute; right: 16px; bottom: 16px; width: 264px; box-sizing: border-box;
      pointer-events: auto; color: #ecebe8; background: #262421; border: 1px solid #45423e;
      border-radius: 8px; font: 13px/1.45 system-ui, sans-serif;
      box-shadow: 0 6px 24px rgb(0 0 0 / .45);
    }
    header { display: flex; align-items: center; gap: 8px; padding: 8px 8px 8px 12px; cursor: move;
      touch-action: none; user-select: none; }
    h2 { margin: 0; font-size: 13px; font-weight: 600; flex: 1; }
    .score { font-variant-numeric: tabular-nums; font-weight: 600; }
    .body { padding: 0 12px 12px; display: grid; gap: 10px; }
    .collapsed .body, .collapsed .review { display: none; }
    .status { margin: 0; color: #b9b6b1; }
    .status.warn { color: #f0b458; }
    .hint { margin: 0; display: grid; gap: 6px; }
    .hint:empty { display: none; }
    .hint p { margin: 0; }
    .hint .minor { color: #b9b6b1; font-size: 12px; }
    button { font: inherit; color: inherit; background: none; border: 0; border-radius: 6px;
      cursor: pointer; }
    .fold { width: 28px; height: 28px; font-size: 16px; line-height: 1; }
    .fold:hover { background: #3a3733; }
    .next { padding: 9px 12px; background: ${COLOR}; color: #1d1b19; font-weight: 600; }
    .next:hover:not(:disabled) { background: #f3a549; }
    .next:disabled { background: #3a3733; color: #97938d; cursor: default; }
    button:focus-visible, input:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
    .opening { border: 1px solid #45413c; border-radius: 6px; }
    .opening summary { padding: 7px 10px; cursor: pointer; font-weight: 600; }
    .opening summary span { color: #b9b6b1; font-weight: 400; }
    .opening div { display: grid; gap: 6px; padding: 0 10px 9px; }
    .opening p { margin: 0; }
    .opening .minor { color: #b9b6b1; font-size: 12px; }
    .alert { display: grid; grid-template-columns: 1fr auto; gap: 2px 8px; padding: 8px 6px 9px 10px;
      background: #4a2420; border-radius: 6px; }
    .alert[hidden], [hidden] { display: none !important; }
    .alert strong { font-weight: 600; }
    .alert p { margin: 0; grid-column: 1; }
    .alert button { grid-row: 1; grid-column: 2; width: 24px; height: 24px; line-height: 1; }
    .alert button:hover { background: #6b352e; }
    .second { padding: 7px 12px; border: 1px solid #57534d; }
    .second:hover:not(:disabled) { background: #3a3733; }
    .second:disabled { color: #97938d; cursor: default; }
    .review { display: grid; gap: 10px; padding: 0 12px; max-height: calc(100vh - 90px);
      overflow-y: auto; }
    .review p { margin: 0; }
    .review .minor { color: #b9b6b1; font-size: 12px; }
    .review .title { font-weight: 600; }
    .mini { width: 100%; display: block; border-radius: 4px; }
    .legend { display: flex; gap: 14px; font-size: 12px; color: #b9b6b1; }
    .legend i { display: inline-block; width: 14px; height: 4px; border-radius: 2px;
      margin-right: 6px; vertical-align: middle; }
    /* Toujours visible, même si la page du bilan défile. */
    .foot { display: grid; gap: 8px; position: sticky; bottom: 0;
      padding: 8px 0 12px; background: #262421; }
    .steps { display: grid; grid-template-columns: 1fr auto 1fr; gap: 8px; align-items: center; }
    label { display: flex; align-items: center; gap: 8px; }
    label span { flex: 1; }
    input { accent-color: ${COLOR}; margin: 0; }
    input[type=range] { width: 96px; }
    output { min-width: 38px; text-align: right; font-variant-numeric: tabular-nums; }
  `;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function svg(tag, attributes) {
    const node = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    return node;
  }

  /** Flèche entre deux points, en cases. */
  function arrow(from, to, color) {
    const angle = Math.atan2(to.y - from.y, to.x - from.x);
    const [ux, uy] = [Math.cos(angle), Math.sin(angle)];
    // Le trait s'arrête à la base de la pointe, pour ne pas dépasser sous elle.
    const base = { x: to.x - 0.36 * ux, y: to.y - 0.36 * uy };
    const shaft = svg('line', {
      x1: from.x + 0.3 * ux, y1: from.y + 0.3 * uy, x2: base.x, y2: base.y,
      stroke: color, 'stroke-width': 0.17,
    });
    const corners = [
      [to.x, to.y],
      [base.x - 0.22 * uy, base.y + 0.22 * ux],
      [base.x + 0.22 * uy, base.y - 0.22 * ux],
    ];
    const head = svg('polygon', { points: corners.map((c) => c.join(',')).join(' '), fill: color });
    const group = svg('g', { opacity: 0.85 });
    group.append(shaft, head);
    return group;
  }

  /**
   * Échiquier dessiné. `board` : 64 cases (a1 = 0) ; `center` donne le centre d'une case ;
   * `arrows` : { from, to, bad } en numéros de case.
   */
  function miniBoard(board, center, arrows, label) {
    const root = svg('svg', { class: 'mini', viewBox: '0 0 8 8', role: 'img', 'aria-label': label });
    for (let square = 0; square < 64; square++) {
      const { x, y } = center(square);
      const light = ((square % 8) + Math.floor(square / 8)) % 2 === 1;
      root.append(svg('rect', {
        x: x - 0.5, y: y - 0.5, width: 1, height: 1, fill: light ? '#e9e4d4' : '#8a9a78',
      }));
      const piece = board[square];
      if (!piece) continue;
      const white = piece === piece.toUpperCase();
      root.append(svg('path', {
        d: SHAPES[piece.toLowerCase()],
        transform: `translate(${x - 0.5} ${y - 0.5}) scale(0.025)`,
        fill: white ? '#fbfaf6' : '#2b2926', stroke: white ? '#2b2926' : '#e9e4d4',
        'stroke-width': white ? 1.6 : 1, 'stroke-linejoin': 'round',
      }));
    }
    for (const { from, to, bad } of arrows) root.append(arrow(center(from), center(to), bad ? BAD : COLOR));
    return root;
  }

  /**
   * `settings` : { seconds, alwaysArrow, alert, opening, collapsed, x, y }.
   * `on` : { hint(), review(), closeReview(), settings(changes) }.
   */
  function createPanel(settings, on) {
    const host = el('div');
    host.id = 'chess-coach';
    const root = host.attachShadow({ mode: 'open' });
    const style = el('style', '', STYLE);
    const layer = el('div', 'layer');
    const board = svg('svg', { class: 'board', 'aria-hidden': 'true' });
    board.style.display = 'none';

    const panel = el('section', 'panel');
    panel.setAttribute('aria-label', 'chess-coach');
    const header = el('header');
    const score = el('span', 'score');
    const fold = el('button', 'fold');
    fold.type = 'button';
    header.append(el('h2', '', 'chess-coach'), score, fold);

    const body = el('div', 'body');
    const status = el('p', 'status');
    status.setAttribute('role', 'status');
    const hint = el('div', 'hint');
    hint.setAttribute('aria-live', 'polite');
    const next = el('button', 'next');
    next.type = 'button';

    const time = el('label');
    const range = el('input');
    Object.assign(range, { type: 'range', min: '0.5', max: '10', step: '0.5' });
    range.value = String(settings.seconds);
    const shown = el('output');
    time.append(el('span', '', 'Réflexion'), range, shown);
    const checkbox = (name, text) => {
      const label = el('label');
      const box = el('input');
      box.type = 'checkbox';
      box.name = name;
      box.checked = settings[name];
      box.addEventListener('change', () => on.settings({ [name]: box.checked }));
      label.append(box, el('span', '', text));
      return label;
    };

    const alert = el('div', 'alert');
    alert.setAttribute('role', 'alert');
    alert.hidden = true;
    const bilan = el('button', 'second', 'Bilan de la partie');
    bilan.type = 'button';
    bilan.addEventListener('click', () => on.review());

    // Fermé par défaut : seul le nom se lit, les coups de théorie se demandent.
    const opening = el('details', 'opening');
    opening.hidden = true;
    opening.open = settings.opening;
    const openingName = el('summary');
    const openingBody = el('div');
    opening.append(openingName, openingBody);
    opening.addEventListener('toggle', () => {
      if (opening.open !== settings.opening) on.settings({ opening: opening.open });
    });

    body.append(
      alert, status, hint, next, opening, bilan, time,
      checkbox('alert', 'Alerte gaffe'),
      checkbox('alwaysArrow', 'Toujours afficher la flèche'),
    );
    const review = el('div', 'review');
    review.hidden = true;
    panel.append(header, body, review);
    layer.append(board, panel);
    root.append(style, layer);

    const showSeconds = () => {
      shown.textContent = `${Number(range.value).toLocaleString('fr-FR')} s`;
    };
    const setFolded = (folded) => {
      panel.classList.toggle('collapsed', folded);
      fold.textContent = folded ? '+' : '–';
      fold.setAttribute('aria-label', folded ? 'Déplier le panneau' : 'Replier le panneau');
      fold.setAttribute('aria-expanded', String(!folded));
    };
    /** Garde le panneau entier dans la fenêtre. */
    const place = (x, y) => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      const { width, height } = panel.getBoundingClientRect();
      panel.style.left = `${Math.max(0, Math.min(x, innerWidth - width))}px`;
      panel.style.top = `${Math.max(0, Math.min(y, innerHeight - height))}px`;
      panel.style.right = panel.style.bottom = 'auto';
    };
    showSeconds();
    setFolded(settings.collapsed);

    next.addEventListener('click', () => on.hint());
    range.addEventListener('input', showSeconds);
    range.addEventListener('change', () => on.settings({ seconds: Number(range.value) }));
    fold.addEventListener('click', () => {
      const folded = !panel.classList.contains('collapsed');
      setFolded(folded);
      on.settings({ collapsed: folded });
    });

    let drag = null;
    header.addEventListener('pointerdown', (event) => {
      if (event.target === fold) return;
      const { left, top } = panel.getBoundingClientRect();
      drag = { dx: event.clientX - left, dy: event.clientY - top };
      header.setPointerCapture(event.pointerId);
    });
    header.addEventListener('pointermove', (event) => {
      if (drag) place(event.clientX - drag.dx, event.clientY - drag.dy);
    });
    header.addEventListener('pointerup', () => {
      if (!drag) return;
      drag = null;
      const { left, top } = panel.getBoundingClientRect();
      on.settings({ x: left, y: top });
    });
    const onResize = () => {
      const { left, top } = panel.getBoundingClientRect();
      if (panel.style.left) place(left, top);
    };
    addEventListener('resize', onResize);
    // Le bilan est plus haut que le panneau de jeu : il ne doit pas sortir de la fenêtre.
    const growth = new ResizeObserver(onResize);
    growth.observe(panel);

    document.documentElement.append(host);
    place(settings.x, settings.y);

    return {
      setStatus(text, warn = false) {
        status.textContent = text;
        status.classList.toggle('warn', warn);
      },
      setScore(text) {
        score.textContent = text;
      },
      setButton(text, enabled) {
        next.textContent = text;
        next.disabled = !enabled;
      },
      /** `lines` : { text, minor? }. */
      setHint(lines) {
        hint.replaceChildren(...lines.map((l) => el('p', l.minor ? 'minor' : '', l.text)));
      },
      /**
       * Dessine un repère sur la case de départ, et la flèche si `to` est fourni.
       * Coordonnées en cases : le SVG suit la taille de l'échiquier par son viewBox.
       */
      draw(from, to) {
        board.setAttribute('viewBox', '0 0 8 8');
        const ring = svg('circle', {
          cx: from.x, cy: from.y, r: 0.42, fill: 'none', stroke: COLOR,
          'stroke-width': 0.09, opacity: 0.9,
        });
        if (!to) {
          board.replaceChildren(ring);
          return;
        }
        board.replaceChildren(arrow(from, to, COLOR));
      },
      /** `title` nul : ferme l'alerte. */
      setAlert(title, lines = []) {
        alert.hidden = !title;
        if (!title) return alert.replaceChildren();
        const close = el('button', '', '×');
        close.type = 'button';
        close.setAttribute('aria-label', 'Fermer l’alerte');
        close.addEventListener('click', () => { alert.hidden = true; });
        alert.replaceChildren(el('strong', '', title), close, ...lines.map((l) => el('p', '', l)));
      },
      /** `info` : { name, code, lines }. Nul : aucune ouverture reconnue. */
      setOpening(info) {
        opening.hidden = !info;
        if (!info) return;
        openingName.replaceChildren(`${info.name} `, el('span', '', info.code ?? ''));
        openingBody.replaceChildren(
          ...info.lines.map((l) => el('p', l.minor ? 'minor' : '', l.text)),
        );
      },
      setReviewButton(text, enabled) {
        bilan.textContent = text;
        bilan.disabled = !enabled;
      },
      /**
       * Remplace le corps du panneau par une page du bilan. `page` nul : retour au jeu.
       * `page` : { summary, title?, lines?, board?, center?, arrows?, better?, step?, steps?, go? }.
       * `better` : légende de la flèche orange, « meilleur » par défaut.
       */
      setReview(page) {
        body.hidden = Boolean(page);
        review.hidden = !page;
        if (!page) return review.replaceChildren();
        const parts = [el('p', 'minor', page.summary)];
        if (page.title) parts.push(el('p', 'title', page.title));
        if (page.board) {
          parts.push(miniBoard(page.board, page.center, page.arrows, page.title));
          const legend = el('div', 'legend');
          for (const [text, color] of [['joué', BAD], [page.better ?? 'meilleur', COLOR]]) {
            const item = el('span');
            const line = el('i');
            line.style.background = color;
            item.append(line, text);
            legend.append(item);
          }
          parts.push(legend);
        }
        for (const l of page.lines ?? []) parts.push(el('p', l.minor ? 'minor' : '', l.text));
        const foot = el('div', 'foot');
        if (page.steps > 1) {
          const steps = el('div', 'steps');
          for (const [text, move] of [['Précédente', -1], ['Suivante', 1]]) {
            const step = el('button', 'second', text);
            step.type = 'button';
            step.disabled = page.step + move < 0 || page.step + move >= page.steps;
            step.addEventListener('click', () => page.go(page.step + move));
            steps.append(step);
          }
          steps.firstChild.after(el('span', 'minor', `${page.step + 1} / ${page.steps}`));
          foot.append(steps);
        }
        const close = el('button', 'next', 'Retour à la partie');
        close.type = 'button';
        close.addEventListener('click', () => on.closeReview());
        foot.append(close);
        review.replaceChildren(...parts, foot);
        review.scrollTop = 0;
      },
      /** Cale le SVG sur l'échiquier. `rect` nul : masque le dessin. */
      moveBoard(rect) {
        board.style.display = rect ? 'block' : 'none';
        if (!rect) return;
        board.style.left = `${rect.left}px`;
        board.style.top = `${rect.top}px`;
        board.style.width = `${rect.width}px`;
        board.style.height = `${rect.height}px`;
      },
      clearDrawing() {
        board.replaceChildren();
        board.style.display = 'none';
      },
      remove() {
        removeEventListener('resize', onResize);
        growth.disconnect();
        host.remove();
      },
    };
  }

  globalThis.ChessCoachPanel = Object.freeze({ createPanel });
})();
