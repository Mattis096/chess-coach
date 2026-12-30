// Dessin partagé entre la page (flèche) et le panneau latéral (échiquier du bilan).
//
// Tout texte passe par `textContent` : rien de ce qui vient de la page n'est interprété.
(() => {
  const SVG = 'http://www.w3.org/2000/svg';
  const COLOR = '#e8912d';
  const BAD = '#e0523f';
  const { squareCenter } = globalThis.ChessCoachPosition;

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

  /** Pièce dans un carré de côté `size`, centré sur (x, y). Majuscule : blanche. */
  function pieceShape(piece, x, y, size) {
    const white = piece === piece.toUpperCase();
    return svg('path', {
      d: SHAPES[piece.toLowerCase()],
      transform: `translate(${x - size / 2} ${y - size / 2}) scale(${size / 40})`,
      fill: white ? '#fbfaf6' : '#2b2926', stroke: white ? '#2b2926' : '#e9e4d4',
      'stroke-width': white ? 1.6 : 1, 'stroke-linejoin': 'round',
    });
  }

  /**
   * Pièce à choisir pour une promotion, à côté de la case d'arrivée : le menu de la page occupe
   * toute la colonne.
   */
  function promotionBadge(from, to, piece, color) {
    const away = Math.sign(to.x - from.x) || 1;
    const x = [to.x + 0.85 * away, to.x - 0.85 * away].find((at) => at > 0.3 && at < 7.7);
    const badge = svg('g', { class: 'promotion' });
    badge.append(
      svg('circle', { cx: x, cy: to.y, r: 0.34, fill: '#c9c3b4', stroke: color, 'stroke-width': 0.07 }),
      pieceShape(piece, x, to.y, 0.56),
    );
    return badge;
  }

  /**
   * Flèche entre deux points, en cases. Un saut de cavalier fait un angle : deux cases tout
   * droit, puis une sur le côté. `draft` : pointillés, le calcul continue et le coup peut encore
   * changer. `promotion` : pièce à choisir. `kind` : `alternative` pour un autre bon coup, en
   * pointillés et plus fin ; `threat` pour une prise adverse. `outline` : liseré clair, pour rester
   * lisible sur les cases rouges du petit échiquier.
   */
  function arrow(from, to, color, { draft = false, promotion = null, kind = '', opacity = 0.85, outline = false } = {}) {
    const dashed = draft || kind === 'alternative';
    const width = kind ? 0.12 : 0.17;
    const [dx, dy] = [to.x - from.x, to.y - from.y].map((d) => Math.round(Math.abs(d)));
    const knight = dx * dy === 2;
    const corner = dx > dy ? { x: to.x, y: from.y } : { x: from.x, y: to.y };
    const stops = knight ? [from, corner, to] : [from, to];
    /** Direction unitaire entre deux points. */
    const toward = (a, b) => {
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      return [(b.x - a.x) / length, (b.y - a.y) / length];
    };
    const [sx, sy] = toward(stops[0], stops[1]);
    const [ux, uy] = toward(stops.at(-2), stops.at(-1));
    // Le trait s'arrête à la base de la pointe, pour ne pas dépasser sous elle.
    const base = { x: to.x - 0.36 * ux, y: to.y - 0.36 * uy };
    const points = [{ x: from.x + 0.3 * sx, y: from.y + 0.3 * sy }, ...stops.slice(1, -1), base];
    const join = (list) => list.map(({ x, y }) => `${x},${y}`).join(' ');
    const shaft = svg('polyline', {
      points: join(points), fill: 'none', stroke: color, 'stroke-width': width,
      'stroke-linejoin': 'round', ...(dashed && { 'stroke-dasharray': '0.2 0.12' }),
    });
    const head = svg('polygon', {
      points: join([
        to,
        { x: base.x - 0.22 * uy, y: base.y + 0.22 * ux },
        { x: base.x + 0.22 * uy, y: base.y - 0.22 * ux },
      ]),
      fill: color,
    });
    // L'opacité porte sur le groupe : le trait et la pointe ne se superposent pas.
    const lines = svg('g', { opacity: draft ? 0.65 : opacity });
    if (outline) {
      const under = [shaft, head].map((node) => node.cloneNode());
      under[0].setAttribute('stroke', '#fff');
      under[0].setAttribute('stroke-width', width + 0.1);
      for (const [name, value] of Object.entries({ fill: '#fff', stroke: '#fff', 'stroke-width': 0.1, 'stroke-linejoin': 'round' })) {
        under[1].setAttribute(name, value);
      }
      lines.append(...under);
    }
    lines.append(shaft, head);
    const group = svg('g', { class: ['arrow', draft && 'draft', kind].filter(Boolean).join(' ') });
    group.append(lines);
    if (promotion) group.append(promotionBadge(from, to, promotion, color));
    return group;
  }

  const LIGHT = '#f3e3d8';
  const DARK = '#b5615c';

  /** Pastilles de qualité : couleur, et signe ou tracé dans un carré de 20 unités. */
  const ICONS = {
    brillant: ['#26c2a3', '!!'],
    meilleur: ['#81b64c', { d: 'M10 3.600l1.950 4.050 4.450.6-3.250 3.100.8 4.400L10 13.600l-3.950 2.150.8-4.400L3.600 8.250l4.450-.6z' }],
    excellent: ['#81b64c', { d: 'M5.200 9.200h2.300v6.200H5.200zM8.500 9.200l2.300-5c1.300 0 1.800 1 1.600 2.100l-.4 2h2.700c1 0 1.500.8 1.300 1.700l-1 4c-.2.8-.8 1.400-1.600 1.400H8.500z' }],
    bon: ['#95b776', { d: 'M5.500 10.400l3 3 6-6.600', line: true }],
    theorie: ['#d5a47d', { d: 'M10 6.500C8.500 5.300 6.500 5 4.500 5.300v8.400c2-.3 4 0 5.500 1.200 1.500-1.200 3.500-1.500 5.500-1.200V5.300C13.500 5 11.500 5.300 10 6.500zM10 6.500v8.400', line: true }],
    imprecision: ['#f7c631', '?!'],
    erreur: ['#ffa459', '?'],
    manque: ['#ff7769', { d: 'M6.500 6.500l7 7M13.500 6.500l-7 7', line: true }],
    gaffe: ['#fa412d', '??'],
  };

  /** Pastille ronde, tracée dans un carré de 20 unités. */
  function qualityShape(quality) {
    const [color, sign] = ICONS[quality];
    const root = svg('g', { class: `badge ${quality}` });
    root.append(svg('circle', { cx: 10, cy: 10, r: 10, fill: color }));
    if (typeof sign === 'string') {
      const text = svg('text', {
        x: 10, y: 14.6, fill: '#fff', 'font-size': 13, 'font-weight': 800, 'text-anchor': 'middle',
        'font-family': 'system-ui, sans-serif', 'letter-spacing': -0.5,
      });
      text.textContent = sign;
      root.append(text);
    } else {
      root.append(svg('path', {
        d: sign.d, fill: sign.line ? 'none' : '#fff', stroke: '#fff', 'stroke-width': sign.line ? 1.9 : 0,
        'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      }));
    }
    return root;
  }

  function qualityIcon(quality, label = '') {
    const root = svg('svg', { class: 'quality', viewBox: '0 0 20 20' });
    if (label) {
      root.setAttribute('role', 'img');
      root.setAttribute('aria-label', label);
    } else root.setAttribute('aria-hidden', 'true');
    root.append(qualityShape(quality));
    return root;
  }

  /**
   * Échiquier dessiné, avec ses coordonnées. `board` : 64 cases (a1 = 0). `arrows` :
   * { from, to, bad, promotion } en numéros de case. `marks` : cases à signaler, numéro → 'choisie' ou
   * 'possible'. `cursor` : case encadrée, pour jouer au clavier. `badge` : { square, quality },
   * pastille au coin d'une case.
   */
  function miniBoard({ board, flipped, arrows = [], marks = new Map(), cursor = null, badge = null, label }) {
    const center = (square) => squareCenter(square, 1, flipped);
    const root = svg('svg', { class: 'mini', viewBox: '0 0 8 8', role: 'img', 'aria-label': label });
    const text = (x, y, content, fill, anchor) => {
      const node = svg('text', {
        x, y, fill, 'font-size': 0.23, 'font-weight': 600, 'text-anchor': anchor,
      });
      node.textContent = content;
      root.append(node);
    };
    for (let square = 0; square < 64; square++) {
      const { x, y } = center(square);
      const light = ((square % 8) + Math.floor(square / 8)) % 2 === 1;
      root.append(svg('rect', { x: x - 0.5, y: y - 0.5, width: 1, height: 1, fill: light ? LIGHT : DARK }));
      const ink = light ? DARK : LIGHT;
      if (x < 1) text(x - 0.45, y - 0.26, String(Math.floor(square / 8) + 1), ink, 'start');
      if (y > 7) text(x + 0.45, y + 0.44, 'abcdefgh'[square % 8], ink, 'end');
      if (marks.get(square) === 'choisie') {
        root.append(svg('rect', {
          x: x - 0.5, y: y - 0.5, width: 1, height: 1, fill: COLOR, opacity: 0.55,
        }));
      }
      const piece = board[square];
      if (piece) {
        root.append(pieceShape(piece, x, y, 1));
      }
      if (marks.get(square) === 'possible') {
        root.append(svg('circle', {
          cx: x, cy: y, r: piece ? 0.44 : 0.15, fill: piece ? 'none' : '#1d1b19', stroke: '#1d1b19',
          'stroke-width': piece ? 0.08 : 0, opacity: 0.45,
        }));
      }
    }
    if (cursor !== null) {
      const { x, y } = center(cursor);
      root.append(svg('rect', {
        x: x - 0.46, y: y - 0.46, width: 0.92, height: 0.92, fill: 'none', stroke: '#1d1b19',
        'stroke-width': 0.08,
      }));
    }
    for (const { from, to, bad, promotion } of arrows) {
      root.append(arrow(center(from), center(to), bad ? BAD : COLOR, { promotion, opacity: 1, outline: true }));
    }
    if (badge) {
      const { x, y } = center(badge.square);
      const corner = svg('g', {
        transform: `translate(${Math.min(x + 0.2, 7.5)} ${Math.max(y - 0.7, 0)}) scale(0.025)`,
      });
      corner.append(qualityShape(badge.quality));
      root.append(corner);
    }
    return root;
  }

  /** Case sous un point de l'échiquier, `x` et `y` allant de 0 à 1. `null` en dehors. */
  function squareAt(x, y, flipped) {
    const [col, row] = [Math.floor(x * 8), Math.floor(y * 8)];
    if (col < 0 || col > 7 || row < 0 || row > 7) return null;
    return flipped ? row * 8 + 7 - col : (7 - row) * 8 + col;
  }

  globalThis.ChessCoachDraw = Object.freeze({ COLOR, BAD, el, svg, arrow, miniBoard, qualityIcon, squareAt });
})();
