// Côté page, tout ce que montre le panneau latéral : un état, envoyé à chaque changement.
//
// Le panneau (sidepanel.js) est une page de l'extension. Il se connecte à ce script, affiche
// l'état reçu et renvoie les clics. Aucune logique d'échecs ici.
(() => {
  const { createOverlay } = globalThis.ChessCoachOverlay;
  const PORT = 'chess-coach';

  /**
   * `on` : { open(), close(), openPanel(), settings(changes), action(name, message) }. Les actions
   * sont listées dans content.js et review.js ; un nom inconnu y est ignoré.
   */
  function createPanel(settings, on) {
    const overlay = createOverlay({ onOpen: on.openPanel });
    const view = {
      settings,
      status: { text: '', warn: false },
      score: '',
      /** Barre d'évaluation : chances de gain du joueur, de 0 à 1. Nul : barre absente. */
      bar: null,
      button: { text: '', enabled: false },
      /** Calcul attendu par le joueur : { value, max, text }. Nul : rien à attendre. */
      progress: null,
      hint: [],
      alert: null,
      /** Commentaire sur ton dernier coup : { quality, text }. */
      comment: null,
      /** Calcul détaillé : { depth, lines: [{ score, good, moves }], text }. Nul : interrupteur coupé. */
      engine: null,
      opening: null,
      /** Derniers coups : { ply, side, san, class }. */
      moves: [],
      reviewButton: { text: '', enabled: false },
      /** Page à la place du jeu : bilan, exercice ou historique (review.js). Nul : le jeu. */
      page: null,
    };
    /** Un seul en pratique. Chrome peut en garder deux un instant à la réouverture. */
    const ports = new Set();
    let queued = false;

    /** Regroupe les changements d'un même traitement en un seul message. */
    function push() {
      if (queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        for (const port of ports) port.postMessage(view);
      });
    }

    function change(key, value) {
      view[key] = value;
      push();
    }

    function onMessage(message) {
      if (message?.type === 'closeAlert') return change('alert', null);
      if (message?.type === 'settings') {
        on.settings(message.changes);
        return push();
      }
      on.action(message?.type, message);
    }

    function onConnect(port) {
      if (port.name !== PORT || port.sender?.id !== chrome.runtime.id) return;
      ports.add(port);
      port.onMessage.addListener(onMessage);
      port.onDisconnect.addListener(() => {
        ports.delete(port);
        if (ports.size > 0) return;
        overlay.showOpenButton(true);
        on.close();
      });
      port.postMessage(view);
      overlay.showOpenButton(false);
      on.open();
    }
    chrome.runtime.onConnect.addListener(onConnect);

    return {
      isOpen: () => ports.size > 0,
      setStatus: (text, warn = false) => change('status', { text, warn }),
      setScore: (text) => change('score', text),
      setBar: (chance) => change('bar', chance),
      setButton: (text, enabled) => change('button', { text, enabled }),
      setProgress: (progress) => change('progress', progress),
      /** `lines` : { text, minor? }. */
      setHint: (lines) => change('hint', lines),
      /** `title` nul : ferme l'alerte. */
      setAlert: (title, lines = []) => change('alert', title ? { title, lines } : null),
      setComment: (comment) => change('comment', comment),
      setEngine: (engine) => change('engine', engine),
      /** `info` : { name, code, lines }. Nul : aucune ouverture reconnue. */
      setOpening: (info) => change('opening', info),
      setMoves: (moves) => change('moves', moves),
      setReviewButton: (text, enabled) => change('reviewButton', { text, enabled }),
      setPage: (page) => change('page', page),
      draw: overlay.draw,
      moveBoard: overlay.moveBoard,
      clearDrawing: overlay.clearDrawing,
      remove() {
        chrome.runtime?.onConnect?.removeListener(onConnect);
        for (const port of ports) port.disconnect();
        ports.clear();
        overlay.remove();
      },
    };
  }

  globalThis.ChessCoachPanel = Object.freeze({ createPanel });
})();
