// Vérité exacte de la finale roi et pion contre roi, calculée ici en un tiers de seconde.
//
// Le moteur croit souvent gagner avec un pion de plus alors que c'est nul. Cette table arbitre les
// exercices de finale ; elle ne sert ni au moteur ni aux conseils pendant une partie.
(() => {
  const file = (s) => s & 7;
  const rank = (s) => s >> 3;
  const near = (a, b) => a !== b && Math.abs(file(a) - file(b)) < 2 && Math.abs(rank(a) - rank(b)) < 2;
  const SQUARES = [...Array(64).keys()];
  const AROUND = SQUARES.map((s) => SQUARES.filter((t) => near(s, t)));
  /** Le pion blanc en `pawn` attaque-t-il `s` ? */
  const attacks = (pawn, s) => rank(s) === rank(pawn) + 1 && Math.abs(file(s) - file(pawn)) === 1;
  /** Roi blanc, roi noir, pion blanc, trait (0 : blancs). */
  const at = (white, black, pawn, turn) => ((white * 64 + black) * 64 + pawn) * 2 + turn;

  /** Répété jusqu'à ce que plus rien ne change : tout ce qui n'est pas gagné est nul. */
  function build() {
    const won = new Uint8Array(64 * 64 * 64 * 2);

    function whiteWins(white, black, pawn) {
      if (AROUND[white].some((to) => to !== pawn && !near(to, black) && won[at(to, black, pawn, 1)])) return true;
      const next = pawn + 8;
      if (next === white || next === black) return false;
      // Promu sans être repris aussitôt : gagné.
      if (rank(next) === 7) return !near(black, next) || near(white, next);
      if (won[at(white, black, next, 1)]) return true;
      const two = next + 8;
      return rank(pawn) === 1 && two !== white && two !== black && Boolean(won[at(white, black, two, 1)]);
    }

    function blackLoses(white, black, pawn) {
      const moves = AROUND[black].filter((to) => to !== white && !near(to, white) && !attacks(pawn, to));
      // Sans coup : mat si le pion donne échec, pat sinon. Prendre le pion annule.
      if (moves.length === 0) return attacks(pawn, black);
      return moves.every((to) => to !== pawn && won[at(white, to, pawn, 0)]);
    }

    for (let changed = true; changed;) {
      changed = false;
      for (let pawn = 8; pawn < 56; pawn++) {
        for (const white of SQUARES) {
          for (const black of SQUARES) {
            if (white === pawn || black === pawn || black === white || near(white, black)) continue;
            const [first, second] = [at(white, black, pawn, 0), at(white, black, pawn, 1)];
            if (!won[first] && !attacks(pawn, black) && whiteWins(white, black, pawn)) changed = Boolean(won[first] = 1);
            if (!won[second] && blackLoses(white, black, pawn)) changed = Boolean(won[second] = 1);
          }
        }
      }
    }
    return won;
  }

  let table = null;
  const wins = () => (table ??= build());

  /** Le camp du pion gagne-t-il ? `null` si ce n'est pas roi et pion contre roi. */
  function pawnWins(fen) {
    const [placement, turn] = fen.split(' ');
    const found = {};
    let count = 0;
    placement.split('/').forEach((row, i) => {
      let column = 0;
      for (const c of row) {
        if (c >= '1' && c <= '8') column += Number(c);
        else {
          found[c] = (7 - i) * 8 + column++;
          count++;
        }
      }
    });
    const white = found.P !== undefined;
    if (count !== 3 || (!white && found.p === undefined)) return null;
    // Pion noir : même position, vue de l'autre côté.
    const flip = (s) => s ^ 56;
    return white
      ? won(found.K, found.k, found.P, turn === 'w')
      : won(flip(found.k), flip(found.K), flip(found.p), turn === 'b');
  }
  const won = (own, other, pawn, moving) => wins()[at(own, other, pawn, moving ? 0 : 1)] === 1;

  globalThis.ChessCoachPawns = Object.freeze({ pawnWins, table: wins });
})();
