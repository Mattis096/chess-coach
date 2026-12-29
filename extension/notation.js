// Notation des coups. Le moteur écrit toujours en français ; la conversion se fait à l'affichage.
(() => {
  const LETTERS = {
    en: { C: 'N', F: 'B', T: 'R', D: 'Q', R: 'K' },
    // U+FE0E impose le dessin en texte : sans lui, certains systèmes choisissent un emoji.
    figurines: { C: '♘\uFE0E', F: '♗\uFE0E', T: '♖\uFE0E', D: '♕\uFE0E', R: '♔\uFE0E' },
  };
  /** Lettre de pièce devant une case (Cf3, Tad1, Dxe4), ou pièce de promotion (e8=D). */
  const PIECE = /(?<![\p{L}\d])[CFTDR](?=[a-h]?[1-8]?x?[a-h][1-8](?!\d))|(?<=[a-h][18]=)[CFTD]/gu;

  /** Convertit tous les coups d'un texte français, sans toucher au reste. */
  function convert(text, style) {
    const letters = LETTERS[style];
    return letters ? text.replace(PIECE, (piece) => letters[piece]) : text;
  }

  globalThis.ChessCoachNotation = Object.freeze({ convert, STYLES: ['fr', 'en', 'figurines'] });
})();
