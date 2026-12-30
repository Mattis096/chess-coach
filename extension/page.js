// Monde MAIN : seul endroit d'où `wc-chess-board.game` est visible.
//
// Ce script ne prend aucune initiative. Il répond à une demande du content script par une
// chaîne JSON, et seulement sur une page autorisée. Il n'appelle que des accesseurs.
(() => {
  const { isAllowed } = globalThis.ChessCoachWhitelist;

  function call(game, name) {
    try {
      return typeof game?.[name] === 'function' ? game[name]() : null;
    } catch {
      return null;
    }
  }

  document.addEventListener('chess-coach:read', (event) => {
    if (!isAllowed(location.href) || typeof event.detail !== 'string') return;
    const game = document.querySelector('wc-chess-board')?.game;
    const fen = call(game, 'getFEN');
    const turn = call(game, 'getTurn');
    const playingAs = call(game, 'getPlayingAs');
    const headers = call(game, 'getHeaders');
    const start = headers?.FEN;
    const detail = JSON.stringify({
      id: event.detail,
      fen: typeof fen === 'string' ? fen : null,
      turn: typeof turn === 'number' ? turn : null,
      playingAs: typeof playingAs === 'number' ? playingAs : null,
      // Départ de la partie, écrit seulement s'il n'est pas classique. `null` : inconnu.
      start: typeof start === 'string' ? start : headers && !start ? '' : null,
    });
    document.dispatchEvent(new CustomEvent('chess-coach:state', { detail }));
  });
})();
