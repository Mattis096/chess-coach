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

  /**
   * Flèche entre deux points, en cases. Un saut de cavalier fait un angle : deux cases tout
   * droit, puis une sur le côté.
   */
  function arrow(from, to, color) {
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
      points: join(points), fill: 'none', stroke: color, 'stroke-width': 0.17,
      'stroke-linejoin': 'round',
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
    const group = svg('g', { class: 'arrow', opacity: 0.85 });
    group.append(shaft, head);
    return group;
  }

  const LIGHT = '#e9e4d4';
  const DARK = '#8a9a78';

  /**
   * Échiquier dessiné, avec ses coordonnées. `board` : 64 cases (a1 = 0). `arrows` :
   * { from, to, bad } en numéros de case. `marks` : cases à signaler, numéro → 'choisie' ou
   * 'possible'. `cursor` : case encadrée, pour jouer au clavier.
   */
  function miniBoard({ board, flipped, arrows = [], marks = new Map(), cursor = null, label }) {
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
      const ink = light ? '#5f6d50' : '#fbfaf6';
      if (x < 1) text(x - 0.45, y - 0.26, String(Math.floor(square / 8) + 1), ink, 'start');
      if (y > 7) text(x + 0.45, y + 0.44, 'abcdefgh'[square % 8], ink, 'end');
      if (marks.get(square) === 'choisie') {
        root.append(svg('rect', {
          x: x - 0.5, y: y - 0.5, width: 1, height: 1, fill: COLOR, opacity: 0.55,
        }));
      }
      const piece = board[square];
      if (piece) {
        const white = piece === piece.toUpperCase();
        root.append(svg('path', {
          d: SHAPES[piece.toLowerCase()],
          transform: `translate(${x - 0.5} ${y - 0.5}) scale(0.025)`,
          fill: white ? '#fbfaf6' : '#2b2926', stroke: white ? '#2b2926' : '#e9e4d4',
          'stroke-width': white ? 1.6 : 1, 'stroke-linejoin': 'round',
        }));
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
    for (const { from, to, bad } of arrows) root.append(arrow(center(from), center(to), bad ? BAD : COLOR));
    return root;
  }

  /** Case sous un point de l'échiquier, `x` et `y` allant de 0 à 1. `null` en dehors. */
  function squareAt(x, y, flipped) {
    const [col, row] = [Math.floor(x * 8), Math.floor(y * 8)];
    if (col < 0 || col > 7 || row < 0 || row > 7) return null;
    return flipped ? row * 8 + 7 - col : (7 - row) * 8 + col;
  }

  globalThis.ChessCoachDraw = Object.freeze({ COLOR, BAD, el, svg, arrow, miniBoard, squareAt });
})();
