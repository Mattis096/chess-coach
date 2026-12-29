// Côté page, tout ce que montre le panneau latéral : un état, envoyé à chaque changement.
//
// Le panneau (sidepanel.js) est une page de l'extension. Il se connecte à ce script, affiche
// l'état reçu et renvoie les clics. Aucune logique d'échecs ici.
(() => {
  const { createOverlay } = globalThis.ChessCoachOverlay;
  const PORT = 'chess-coach';

  /**
   * `on` : { open(), close(), openPanel(), hint(), review(), closeReview(), go(step),
   * settings(changes) }.
   */
  function createPanel(settings, on) {
    const overlay = createOverlay({ onOpen: on.openPanel });
    const view = {
      settings,
      status: { text: '', warn: false },
      score: '',
      button: { text: '', enabled: false },
      hint: [],
      alert: null,
      opening: null,
      reviewButton: { text: '', enabled: false },
      review: null,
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

    const actions = {
      hint: () => on.hint(),
      review: () => on.review(),
      closeReview: () => on.closeReview(),
      closeAlert: () => change('alert', null),
      go: ({ step }) => on.go(step),
      settings: ({ changes }) => {
        on.settings(changes);
        push();
      },
    };

    function onConnect(port) {
      if (port.name !== PORT || port.sender?.id !== chrome.runtime.id) return;
      ports.add(port);
      port.onMessage.addListener((message) => actions[message?.type]?.(message));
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
      setButton: (text, enabled) => change('button', { text, enabled }),
      /** `lines` : { text, minor? }. */
      setHint: (lines) => change('hint', lines),
      /** `title` nul : ferme l'alerte. */
      setAlert: (title, lines = []) => change('alert', title ? { title, lines } : null),
      /** `info` : { name, code, lines }. Nul : aucune ouverture reconnue. */
      setOpening: (info) => change('opening', info),
      setReviewButton: (text, enabled) => change('reviewButton', { text, enabled }),
      /**
       * Page du bilan, à la place du jeu. Nul : retour au jeu.
       * { summary, title?, lines?, board?, flipped?, arrows?, better?, step?, steps? }, où
       * `better` est la légende de la flèche orange, « meilleur » par défaut.
       */
      setReview: (page) => change('review', page),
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
