// Panneau latéral : affiche l'état envoyé par le content script et lui renvoie les clics.
//
// Il ne lit ni la page ni l'URL. Sans content script en face (page non autorisée), il n'a rien
// à montrer : il se vide aussitôt, puis se ferme.
(() => {
  const { COLOR, BAD, el, miniBoard } = globalThis.ChessCoachDraw;
  const { squareCenter } = globalThis.ChessCoachPosition;

  const RETRY_MS = 400;
  /** Laisse le temps à un rechargement de page avant de fermer le panneau. */
  const CLOSE_MS = 10_000;
  const tab = Number(new URLSearchParams(location.search).get('tab'));

  const $ = (id) => document.getElementById(id);
  const settings = $('settings');
  let port = null;
  let shown = {};
  let closing = 0;

  const send = (type, content) => port?.postMessage({ type, ...content });

  function button(className, text, onClick) {
    const node = el('button', className, text);
    node.type = 'button';
    node.addEventListener('click', onClick);
    return node;
  }

  const paragraphs = (lines) => lines.map((l) => el('p', l.minor ? 'minor' : '', l.text));

  /** Un afficheur par morceau d'état. Seuls ceux dont la valeur change sont appelés. */
  const render = {
    settings(values) {
      for (const name of ['alert', 'alwaysArrow']) settings.elements[name].checked = values[name];
      settings.elements.ahead.value = String(values.ahead);
      showAhead();
      $('opening').open = values.opening;
    },
    status({ text, warn }) {
      $('status').textContent = text;
      $('status').classList.toggle('warn', warn);
    },
    score(text) {
      $('score').textContent = text;
    },
    button({ text, enabled }) {
      $('next').textContent = text;
      $('next').disabled = !enabled;
    },
    hint(lines) {
      $('hint').replaceChildren(...paragraphs(lines));
    },
    alert(alert) {
      $('alert').hidden = !alert;
      if (!alert) return $('alert').replaceChildren();
      const close = button('', '×', () => send('closeAlert'));
      close.setAttribute('aria-label', 'Fermer l’alerte');
      $('alert').replaceChildren(
        el('strong', '', alert.title), close, ...alert.lines.map((l) => el('p', '', l)),
      );
    },
    opening(info) {
      $('opening').hidden = !info;
      if (!info) return;
      const [name, body] = $('opening').children;
      name.replaceChildren(`${info.name} `, el('span', '', info.code ?? ''));
      body.replaceChildren(...paragraphs(info.lines));
    },
    reviewButton({ text, enabled }) {
      $('review-button').textContent = text;
      $('review-button').disabled = !enabled;
    },
    review(page) {
      $('game').hidden = Boolean(page);
      $('review').hidden = !page;
      $('review').replaceChildren(...(page ? reviewPage(page) : []));
      $('review').scrollTop = 0;
    },
  };

  function reviewPage(page) {
    const parts = [el('p', 'minor', page.summary)];
    if (page.title) parts.push(el('p', 'title', page.title));
    if (page.board) {
      const center = (square) => squareCenter(square, 1, page.flipped);
      parts.push(miniBoard(page.board, center, page.arrows, page.title));
      const legend = el('div', 'legend');
      for (const [text, color] of [['joué', BAD], [page.better ?? 'meilleur', COLOR]]) {
        const item = el('span');
        const line = el('i');
        line.style.background = color;
        item.append(line, text);
        legend.append(item);
      }
      parts.push(legend);
    }
    parts.push(...paragraphs(page.lines ?? []));

    const foot = el('div', 'foot');
    if (page.steps > 1) {
      const step = (text, target) => {
        const node = button('secondary', text, () => send('go', { step: target }));
        node.disabled = target < 0 || target >= page.steps;
        return node;
      };
      const steps = el('div', 'steps');
      steps.append(
        step('Précédente', page.step - 1),
        el('span', 'minor', `${page.step + 1} / ${page.steps}`),
        step('Suivante', page.step + 1),
      );
      foot.append(steps);
    }
    foot.append(button('primary', 'Retour à la partie', () => send('closeReview')));
    return [...parts, foot];
  }

  function show(view) {
    clearTimeout(closing);
    closing = 0;
    $('waiting').hidden = true;
    $('game').hidden = Boolean(view.review);
    for (const [key, value] of Object.entries(view)) {
      const text = JSON.stringify(value);
      if (shown[key] === text) continue;
      shown[key] = text;
      render[key]?.(value);
    }
  }

  /** Plus de page autorisée en face : rien de l'ancienne partie ne doit rester lisible. */
  function clear() {
    shown = {};
    $('waiting').hidden = false;
    $('game').hidden = $('review').hidden = true;
    for (const id of ['score', 'status', 'hint', 'alert', 'review']) $(id).replaceChildren();
    closing ||= setTimeout(() => window.close(), CLOSE_MS);
  }

  function connect() {
    port = chrome.tabs.connect(tab, { name: 'chess-coach', frameId: 0 });
    port.onMessage.addListener(show);
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      port = null;
      clear();
      setTimeout(connect, RETRY_MS);
    });
  }

  /**
   * Ordre de grandeur : nœuds médians mesurés sur 16 positions jusqu'à 9 coups, convertis en
   * supposant 500 000 nœuds/s. La valeur pour 10 coups est extrapolée.
   */
  const EFFORT = [
    'instantané', 'instantané', 'instantané', 'instantané', 'instantané',
    'moins d’une seconde', 'moins d’une seconde', 'environ 1 s', 'environ 3 s', 'environ 8 s',
  ];

  function showAhead() {
    const moves = Number(settings.elements.ahead.value);
    $('ahead-text').textContent = `${moves} coup${moves > 1 ? 's' : ''}`;
    $('effort').textContent = `Profondeur ${2 * moves} : tes coups et les réponses, ${EFFORT[moves - 1]}`;
  }

  $('next').addEventListener('click', () => send('hint'));
  $('review-button').addEventListener('click', () => send('review'));
  $('opening').addEventListener('toggle', () => {
    const { open } = $('opening');
    if (shown.settings && JSON.parse(shown.settings).opening !== open) {
      send('settings', { changes: { opening: open } });
    }
  });
  settings.addEventListener('submit', (event) => event.preventDefault());
  settings.elements.ahead.addEventListener('input', showAhead);
  settings.addEventListener('change', ({ target }) => {
    const value = target.type === 'checkbox' ? target.checked : Number(target.value);
    send('settings', { changes: { [target.name]: value } });
  });

  clear();
  if (Number.isInteger(tab) && tab > 0) connect();
})();
