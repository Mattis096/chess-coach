// Dessin partagé entre la page (flèche) et le panneau latéral (échiquier du bilan).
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

  globalThis.ChessCoachDraw = Object.freeze({ COLOR, BAD, el, svg, arrow, miniBoard });
})();
