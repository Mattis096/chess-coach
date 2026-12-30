// Liste blanche des pages où l'extension a le droit d'agir. Tout le reste est interdit.
//
// Chargé dans trois contextes (page, content script, service worker) : chacun revérifie
// l'URL lui-même, sans faire confiance aux autres.
//
// Chrome n'injecte un fichier qu'une fois par page, même déclaré pour deux mondes. D'où
// `whitelist.page.js`, copie exacte destinée au monde MAIN : un test impose l'égalité.
(() => {
  // URL constatées en jouant contre l'ordinateur : le choix du bot, puis la partie contre lui
  // (/play/computer/Wendy-BOT), et la même partie une fois finie (/game/computer/3461760900, constatée
  // le 30 décembre 2026). N'en ajouter une qu'après l'avoir vue (docs/verifications.md).
  // Motifs ancrés, avec un seul segment après `computer` : pas de préfixe ouvert.
  const ALLOWED_PATHS = [/^\/play\/computer(?:\/[\w.%-]+)?\/?$/, /^\/game\/computer\/\d+\/?$/];

  // Garde-fou si un motif trop large était ajouté au-dessus : ces pages restent interdites.
  // Sous `/game/`, seul `computer` suivi d'un numéro y échappe : `/game/live/…` oppose des humains.
  const FORBIDDEN_PATHS =
    /^(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/(?:game(?!\/computer\/\d+\/?$)|games|live|daily|play\/(?:online|game|friend|live|daily|tournaments?|arena)|tournaments?|puzzles?|variants|clubs?|events?|ratings?)(?:\/|$)/i;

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
