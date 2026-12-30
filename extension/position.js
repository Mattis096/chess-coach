// Fonctions pures sur les positions : validation du FEN, lecture des classes CSS, géométrie.
(() => {
  const FEN =
    /^([pnbrqkPNBRQK1-8]+(?:\/[pnbrqkPNBRQK1-8]+){7}) ([wb]) (-|K?Q?k?q?|[A-H]{0,2}[a-h]{0,2}) (-|[a-h][36]) (\d{1,3}) (\d{1,4})$/;

  /** Tableau de 64 cases (a1 = 0) ou `null` si la description est invalide. */
  function parsePlacement(text) {
    const board = new Array(64).fill(null);
    const ranks = text.split('/');
    if (ranks.length !== 8) return null;
    for (let i = 0; i < 8; i++) {
      let file = 0;
      for (const c of ranks[i]) {
        if (c >= '1' && c <= '8') {
          file += Number(c);
        } else {
          if (file > 7) return null;
          board[(7 - i) * 8 + file++] = c;
        }
      }
      if (file !== 8) return null;
    }
    const kings = (k) => board.filter((p) => p === k).length;
    return kings('K') === 1 && kings('k') === 1 ? board : null;
  }

  /**
   * Droits de roque sans ceux que les pièces rendent impossibles, comme le moteur les écrit : une
   * position choisie par le joueur peut en annoncer trop. `HEhe` (Chess960) : colonnes des tours.
   */
  function possibleRights(rights, board) {
    const kept = [...rights].filter((c) => {
      const white = c === c.toUpperCase();
      const home = white ? 0 : 56;
      const king = board.indexOf(white ? 'K' : 'k') - home;
      const classical = { k: 7, q: 0 }[c.toLowerCase()];
      const file = classical ?? c.toLowerCase().charCodeAt(0) - 97;
      return board[home + file] === (white ? 'R' : 'r')
        && (classical === undefined ? king >= 0 && king < 8 : king === 4);
    });
    return kept.join('') || '-';
  }

  /** Validation stricte d'un FEN venu de la page. Le moteur le revalide de son côté. */
  function parseFen(text) {
    if (typeof text !== 'string' || text.length > 100) return null;
    const m = FEN.exec(text);
    if (!m || m[3] === '') return null;
    const board = parsePlacement(m[1]);
    if (!board) return null;
    const side = m[2] === 'w' ? 1 : 2;
    const fields = text.split(' ');
    if (m[3] !== '-') fields[2] = possibleRights(m[3], board);
    return { fen: fields.join(' '), placement: m[1], board, side, ply: 2 * Number(m[6]) + (side - 1) };
  }

  /** `piece wn square-71` → { piece: 'N', square: 6 }. `null` si la classe est incomplète. */
  function parsePieceClass(className) {
    const piece = /(?:^|\s)([wb])([pnbrqk])(?=\s|$)/.exec(className);
    const square = /(?:^|\s)square-([1-8])([1-8])(?=\s|$)/.exec(className);
    if (!piece || !square) return null;
    return {
      piece: piece[1] === 'w' ? piece[2].toUpperCase() : piece[2],
      square: (Number(square[2]) - 1) * 8 + Number(square[1]) - 1,
    };
  }

  /** Échiquier décrit par des pièces lues dans le DOM. `null` si deux occupent la même case. */
  function boardFromPieces(pieces) {
    const board = new Array(64).fill(null);
    for (const { piece, square } of pieces) {
      if (board[square]) return null;
      board[square] = piece;
    }
    return board;
  }

  function sameBoard(a, b) {
    return Boolean(a && b) && a.every((piece, i) => piece === b[i]);
  }

  /**
   * Les pièces affichées sont-elles celles de `board`, à un pion près que le joueur est en train
   * de promouvoir ? Pendant le choix de la pièce, ce pion a quitté sa case, et la page le montre
   * ou non sur la dernière rangée. La partie, elle, n'a pas encore changé.
   */
  function isPromoting(board, pieces, side) {
    const [pawn, start, end] = side === 1 ? ['P', 6, 7] : ['p', 1, 0];
    const rank = (square) => Math.floor(square / 8);
    const left = [...board];
    const added = [];
    for (const { piece, square } of pieces) {
      if (left[square] === piece) left[square] = null;
      else added.push({ piece, square });
    }
    const missing = left.flatMap((piece, square) => (piece ? [square] : []));
    const from = missing.find((square) => left[square] === pawn && rank(square) === start);
    if (from === undefined || added.length > 1) return false;
    const taken = missing.filter((square) => square !== from);
    if (added.length === 0) return taken.length === 0;
    const [{ piece, square }] = added;
    return piece === pawn && rank(square) === end && Math.abs((square % 8) - (from % 8)) <= 1
      && taken.every((other) => other === square);
  }

  function placementOf(board) {
    const ranks = [];
    for (let rank = 7; rank >= 0; rank--) {
      const row = board.slice(rank * 8, rank * 8 + 8).map((p) => p ?? '1');
      ranks.push(row.join('').replace(/1+/g, (run) => String(run.length)));
    }
    return ranks.join('/');
  }

  /**
   * Dernier recours : FEN déduit du seul échiquier. Trait, roques, en passant et compteurs
   * sont supposés, donc la position est à présenter comme incertaine.
   */
  function guessFen(board, side) {
    const at = (name) => board[(Number(name[1]) - 1) * 8 + name.charCodeAt(0) - 97];
    let castling = '';
    if (at('e1') === 'K') castling += (at('h1') === 'R' ? 'K' : '') + (at('a1') === 'R' ? 'Q' : '');
    if (at('e8') === 'k') castling += (at('h8') === 'r' ? 'k' : '') + (at('a8') === 'r' ? 'q' : '');
    return `${placementOf(board)} ${side === 1 ? 'w' : 'b'} ${castling || '-'} - 0 1`;
  }

  const squareIndex = (name) => (Number(name[1]) - 1) * 8 + name.charCodeAt(0) - 97;

  /**
   * Un roque de Chess960 est noté du roi vers sa tour : seul coup vers une pièce de son camp.
   * Renvoie { rook, king } : case de la tour, et case où arrive le roi. `null` pour tout autre coup.
   */
  function castlingOntoRook(board, uci) {
    const [from, to] = [squareIndex(uci.slice(0, 2)), squareIndex(uci.slice(2, 4))];
    const [king, rook] = [board[from], board[to]];
    if (!((king === 'K' && rook === 'R') || (king === 'k' && rook === 'r'))) return null;
    return { rook: to, king: from - (from % 8) + (to > from ? 6 : 2) };
  }

  /** Centre d'une case en pixels, par rapport au coin haut gauche de l'échiquier. */
  function squareCenter(square, size, flipped) {
    const file = square % 8;
    const rank = Math.floor(square / 8);
    return {
      x: (flipped ? 7 - file + 0.5 : file + 0.5) * size,
      y: (flipped ? rank + 0.5 : 7 - rank + 0.5) * size,
    };
  }

  /**
   * Sens de l'échiquier d'après la place réelle des pièces à l'écran, sans dépendre d'un nom
   * de classe. `pieces` : { square, x, y } avec x et y relatifs à l'échiquier.
   * Renvoie `true` (retourné), `false`, ou `null` si les pièces ne tranchent pas.
   */
  function detectFlipped(pieces, size) {
    if (!(size > 0)) return null;
    let normal = 0;
    let flipped = 0;
    for (const { square, x, y } of pieces) {
      const near = (side) => {
        const c = squareCenter(square, size, side);
        return Math.hypot(c.x - x, c.y - y) < size * 0.4;
      };
      normal += near(false);
      flipped += near(true);
    }
    // Une pièce en cours de déplacement ne doit pas bloquer : il suffit d'une nette majorité.
    const needed = Math.max(2, pieces.length * 0.7);
    if (normal >= needed && flipped < normal / 2) return false;
    if (flipped >= needed && normal < flipped / 2) return true;
    return null;
  }

  const SAN = /^(?:O-O(?:-O)?|0-0(?:-0)?|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=?[QRBN])?)[+#]?$/;

  /** Coups lus dans la liste affichée, en notation anglaise. `null` au premier doute. */
  function readMoveList(list) {
    const nodes = [...list.querySelectorAll('.node')];
    const moves = [];
    for (const node of nodes) {
      let text = '';
      // La lettre de la pièce est une icône : elle est portée par `data-figurine`.
      const walk = (parent) => {
        for (const child of parent.childNodes) {
          if (child.nodeType === 3) text += child.data;
          else if (child.nodeType === 1) {
            text += child.getAttribute('data-figurine') ?? '';
            walk(child);
          }
        }
      };
      walk(node);
      const san = text.replace(/\s+/g, '');
      if (!san) continue;
      if (!SAN.test(san)) return null;
      moves.push(san);
    }
    return moves.length > 0 ? moves : null;
  }

  globalThis.ChessCoachPosition = Object.freeze({
    parseFen,
    parsePlacement,
    parsePieceClass,
    boardFromPieces,
    sameBoard,
    isPromoting,
    placementOf,
    guessFen,
    castlingOntoRook,
    squareCenter,
    detectFlipped,
    readMoveList,
  });
})();
