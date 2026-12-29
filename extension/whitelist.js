// Liste blanche des pages où l'extension a le droit d'agir. Tout le reste est interdit.
//
// Chargé dans trois contextes (page, content script, service worker) : chacun revérifie
// l'URL lui-même, sans faire confiance aux autres.
//
// Chrome n'injecte un fichier qu'une fois par page, même déclaré pour deux mondes. D'où
// `whitelist.page.js`, copie exacte destinée au monde MAIN : un test impose l'égalité.
(() => {
  // Seule URL vérifiée à ce jour. N'ajouter un chemin qu'après l'avoir constaté en jouant
  // contre l'ordinateur (voir docs/verifications.md). Motifs ancrés : pas de préfixe.
  const ALLOWED_PATHS = [/^\/play\/computer\/?$/];

  // Garde-fou si un motif trop large était ajouté au-dessus : ces pages restent interdites.
  const FORBIDDEN_PATHS =
    /^(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/(?:game|games|live|daily|play\/(?:online|game|friend|live|daily|tournaments?|arena)|tournaments?|puzzles?|variants|clubs?|events?|ratings?)(?:\/|$)/i;

  function isAllowed(href) {
    let url;
    try {
      url = new URL(href);
    } catch {
      return false;
    }
    return (
      url.protocol === 'https:' &&
      url.host === 'www.chess.com' &&
      !FORBIDDEN_PATHS.test(url.pathname) &&
      ALLOWED_PATHS.some((path) => path.test(url.pathname))
    );
  }

  globalThis.ChessCoachWhitelist = Object.freeze({ isAllowed });
})();
