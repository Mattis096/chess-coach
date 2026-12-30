// Ce qui s'affiche dans la page : la flèche, et un onglet pour ouvrir le panneau latéral.
//
// Dans un shadow DOM, pour ne rien partager avec les styles du site.
(() => {
  const { COLOR, BAD, el, svg, arrow } = globalThis.ChessCoachDraw;

  const STYLE = `
    :host { all: initial; }
    .layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483000; }
    .board { position: absolute; overflow: visible; pointer-events: none; }
    .open {
      position: absolute; right: 0; top: 50%; transform: translateY(-50%);
      writing-mode: vertical-rl; pointer-events: auto; cursor: pointer; padding: 14px 7px;
      color: #1d1b19; background: ${COLOR}; border: 0; border-radius: 8px 0 0 8px;
      font: 600 13px/1.2 system-ui, sans-serif; box-shadow: 0 2px 12px rgb(0 0 0 / .4);
    }
    .open:hover { background: #f3a549; }
    .open:focus-visible { outline: 2px solid #fff; outline-offset: -4px; }
    .open[hidden] { display: none; }
  `;

  function shape({ kind, from, to, at, draft, strong }) {
    switch (kind) {
      case 'ring':
        return svg('circle', {
          cx: at.x, cy: at.y, r: 0.42, fill: 'none', stroke: COLOR, 'stroke-width': 0.09, opacity: 0.9,
        });
      case 'choice':
        return svg('rect', {
          class: 'choice', x: at.x - 0.45, y: at.y - 0.45, width: 0.9, height: 0.9, rx: 0.08,
          fill: 'none', stroke: COLOR, 'stroke-width': 0.09,
        });
      case 'threat':
        return arrow(from, to, BAD, { kind, opacity: strong ? 0.85 : 0.5 });
      case 'alternative':
        return arrow(from, to, COLOR, { kind, opacity: 0.75 });
      default:
        return arrow(from, to, COLOR, { draft });
    }
  }

  function createOverlay({ onOpen }) {
    const host = el('div');
    host.id = 'chess-coach';
    const root = host.attachShadow({ mode: 'open' });
    const layer = el('div', 'layer');
    const board = svg('svg', { class: 'board', 'aria-hidden': 'true' });
    board.style.display = 'none';
    const open = el('button', 'open', 'Ouvrir chess-coach');
    open.type = 'button';
    // Un clic simulé par la page n'ouvre rien.
    open.addEventListener('click', (event) => event.isTrusted && onOpen());
    layer.append(board, open);
    root.append(el('style', '', STYLE), layer);
    document.documentElement.append(host);

    return {
      /**
       * Remplace tout le dessin. `marks`, du dessous au dessus, en cases (le SVG suit la taille de
       * l'échiquier par son viewBox) :
       * - { kind: 'arrow', from, to, draft } : coup conseillé, en pointillés s'il est provisoire ;
       * - { kind: 'alternative', from, to } : autre bon coup ;
       * - { kind: 'threat', from, to, strong } : prise ou mat que l'adversaire menace ;
       * - { kind: 'ring', at } : pièce à jouer ;
       * - { kind: 'choice', at } : pièce à prendre dans le menu de promotion.
       */
      draw(marks) {
        board.setAttribute('viewBox', '0 0 8 8');
        board.replaceChildren(...marks.map(shape));
      },
      /** Cale le SVG sur l'échiquier. `rect` nul : masque le dessin. */
      moveBoard(rect) {
        board.style.display = rect ? 'block' : 'none';
        if (!rect) return;
        for (const side of ['left', 'top', 'width', 'height']) board.style[side] = `${rect[side]}px`;
      },
      clearDrawing() {
        board.replaceChildren();
        board.style.display = 'none';
      },
      showOpenButton(visible) {
        open.hidden = !visible;
      },
      remove() {
        host.remove();
      },
    };
  }

  globalThis.ChessCoachOverlay = Object.freeze({ createOverlay });
})();
