// Panneau latéral : affiche l'état envoyé par le content script et lui renvoie les clics.
//
// Il ne lit ni la page ni l'URL. Sans content script en face (page non autorisée), il n'a rien
// à montrer : il se vide aussitôt, puis se ferme.
(() => {
  const { el } = globalThis.ChessCoachDraw;
  const { convert } = globalThis.ChessCoachNotation;
  const { percent } = globalThis.ChessCoachTexts;
  const Pages = globalThis.ChessCoachPages;

  const RETRY_MS = 400;
  /** Laisse le temps à un rechargement de page, ou à un clic sur « Jouer », avant de fermer. */
  const CLOSE_MS = 60_000;
  const COMPUTER = 'https://www.chess.com/play/computer';
  const tab = Number(new URLSearchParams(location.search).get('tab'));

  const $ = (id) => document.getElementById(id);
  const settings = $('settings');
  let port = null;
  let view = {};
  let shown = {};
  let closing = 0;

  const send = (type, content) => port?.postMessage({ type, ...content });

  // --- Éléments : tout texte passe par la notation choisie ---

  const text = (value) => convert(value, view.settings?.notation);
  const ui = {
    text,
    send,
    node: (tag, className, value) => el(tag, className, value === undefined ? undefined : text(value)),
    button(className, value, onClick) {
      const node = ui.node('button', className, value);
      node.type = 'button';
      node.addEventListener('click', onClick);
      return node;
    },
  };

  /** Un afficheur par morceau d'état. Seuls ceux dont la valeur change sont appelés. */
  const render = {
    settings(values) {
      for (const name of ['alert', 'alwaysArrow', 'bar']) settings.elements[name].checked = values[name];
      for (const name of ['notation', 'theme']) settings.elements[name].value = values[name];
      settings.elements.ahead.value = String(values.ahead);
      document.documentElement.dataset.theme = values.theme;
      showAhead();
      $('opening').open = values.opening;
    },
    status({ text: value, warn }) {
      $('status').textContent = text(value);
      $('status').classList.toggle('warn', warn);
    },
    score(value) {
      $('score').textContent = value;
    },
    bar(chance) {
      $('bar').hidden = chance === null;
      if (chance === null) return;
      const [fill, label] = $('bar').children;
      fill.style.width = `${100 * chance}%`;
      // Le chiffre passe en sombre quand l'orange arrive dessous.
      $('bar').classList.toggle('over', chance > 0.16);
      label.textContent = percent(chance);
      $('bar').setAttribute('aria-label', `Tes chances de gain : ${percent(chance)}`);
    },
    button({ text: value, enabled }) {
      $('next').textContent = value;
      $('next').disabled = !enabled;
    },
    progress(progress) {
      $('progress').hidden = $('stop').hidden = !progress;
      if (!progress) return;
      const [bar, label] = $('progress').children;
      bar.max = progress.max;
      bar.value = progress.value;
      label.textContent = progress.text;
    },
    hint(lines) {
      // Un résultat provisoire se met à jour plusieurs fois : seule l'arrivée est animée.
      $('hint').classList.toggle('enter', $('hint').childElementCount === 0);
      $('hint').replaceChildren(...Pages.paragraphs(ui, lines));
    },
    alert(alert) {
      $('alert').hidden = !alert;
      if (!alert) return $('alert').replaceChildren();
      const close = ui.button('', '×', () => send('closeAlert'));
      close.setAttribute('aria-label', 'Fermer l’alerte');
      $('alert').replaceChildren(
        ui.node('strong', '', alert.title), close, ...alert.lines.map((l) => ui.node('p', '', l)),
      );
    },
    opening(info) {
      $('opening').hidden = !info;
      if (!info) return;
      const [name, body] = $('opening').children;
      name.replaceChildren(`${info.name} `, el('span', '', info.code ?? ''));
      body.replaceChildren(...Pages.paragraphs(ui, info.lines));
    },
    moves(moves) {
      $('moves').hidden = moves.length === 0;
      $('moves').replaceChildren(Pages.moveList(ui, moves));
      $('moves').scrollTop = $('moves').scrollHeight;
    },
    reviewButton({ text: value, enabled }) {
      $('review-button').textContent = value;
      $('review-button').disabled = !enabled;
    },
    page(page) {
      const root = $('page');
      const before = { kind: root.dataset.kind, scroll: root.scrollTop, list: root.querySelector('.moves')?.scrollTop };
      $('game').hidden = Boolean(page);
      root.hidden = !page;
      root.dataset.kind = page?.kind ?? '';
      root.replaceChildren(...(page ? Pages.render(page, ui) : []));
      // Même page complétée ou coup voisin : la lecture reste où elle en était.
      const same = before.kind === page?.kind;
      root.classList.toggle('enter', !same);
      root.scrollTop = same ? before.scroll : 0;
      const list = root.querySelector('.moves');
      const current = list?.querySelector('[aria-current]');
      if (list && same) list.scrollTop = before.list ?? 0;
      current?.scrollIntoView({ block: 'nearest' });
    },
  };

  function show(next) {
    clearTimeout(closing);
    closing = 0;
    // La notation change tous les textes : tout est à redessiner.
    if (view.settings && view.settings.notation !== next.settings.notation) shown = {};
    view = next;
    $('waiting').hidden = true;
    $('game').hidden = Boolean(next.page);
    for (const [key, value] of Object.entries(next)) {
      const json = JSON.stringify(value);
      if (shown[key] === json) continue;
      shown[key] = json;
      render[key]?.(value);
    }
  }

  /** Plus de page autorisée en face : rien de l'ancienne partie ne doit rester lisible. */
  function clear() {
    shown = {};
    $('waiting').hidden = false;
    $('game').hidden = $('page').hidden = $('bar').hidden = true;
    for (const id of ['score', 'status', 'hint', 'alert', 'moves', 'page']) $(id).replaceChildren();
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

  // --- Réglages ---

  /**
   * Durées médianes mesurées dans Chromium sur 16 positions (`outils/mesurer-durees.mjs`), sur un
   * Core Ultra 5 125U. Un ordinateur plus lent en mettra davantage.
   */
  const EFFORT = [
    'instantané', 'instantané', 'instantané', 'instantané', 'instantané', 'instantané',
    'moins d’une seconde', 'moins d’une seconde', 'environ 1 s', 'environ 2 s',
  ];

  function showAhead() {
    const moves = Number(settings.elements.ahead.value);
    $('ahead-text').textContent = `${moves} coup${moves > 1 ? 's' : ''}`;
    $('effort').textContent = `Tes coups et les réponses : ${EFFORT[moves - 1]}.`;
    settings.elements.ahead.style.setProperty('--part', `${((moves - 1) / 9) * 100}%`);
    for (const choice of settings.elements.pace) choice.checked = Number(choice.value) === moves;
  }

  function toggleSettings(open = settings.hidden) {
    settings.hidden = !open;
    $('open-settings').setAttribute('aria-expanded', String(open));
  }

  $('open-settings').addEventListener('click', () => toggleSettings());
  settings.addEventListener('submit', (event) => event.preventDefault());
  settings.elements.ahead.addEventListener('input', showAhead);
  settings.addEventListener('change', ({ target }) => {
    if (target.name === 'pace') {
      settings.elements.ahead.value = target.value;
      showAhead();
      return send('settings', { changes: { ahead: Number(target.value) } });
    }
    const value = target.type === 'checkbox' ? target.checked
      : target.type === 'range' ? Number(target.value) : target.value;
    send('settings', { changes: { [target.name]: value } });
  });

  // --- Clics et raccourcis ---

  $('next').addEventListener('click', () => send('hint'));
  $('stop').addEventListener('click', () => send('stop'));
  $('review-button').addEventListener('click', () => send('review'));
  $('open-history').addEventListener('click', openHistory);
  $('play').addEventListener('click', () => {
    if (Number.isInteger(tab) && tab > 0) chrome.tabs.update(tab, { url: COMPUTER });
  });
  $('opening').addEventListener('toggle', () => {
    const { open } = $('opening');
    if (shown.settings && view.settings.opening !== open) send('settings', { changes: { opening: open } });
  });

  function openHistory() {
    if (view.page?.kind !== 'historique') send('history');
  }

  /** Coup voisin dans le bilan. Avant le premier : la vue d'ensemble. */
  function step(by) {
    const { page } = view;
    if (page?.kind !== 'bilan') return;
    const target = page.index === null ? (by > 0 ? 0 : null) : page.index + by;
    if (target === null || target >= page.moves.length) return;
    send('select', { index: target < 0 ? null : target });
  }

  const SHORTCUTS = {
    i: ['Indice suivant', () => !view.page && send('hint')],
    s: ['Arrêter le calcul', () => send('stop')],
    b: ['Bilan de la partie', () => !view.page && send('review')],
    ArrowLeft: ['Bilan : coup précédent', () => step(-1)],
    ArrowRight: ['Bilan : coup suivant', () => step(1)],
    f: ['Bilan : faute suivante', () => view.page?.kind === 'bilan' && send('fault')],
    h: ['Historique', openHistory],
    r: ['Réglages', () => toggleSettings()],
    Escape: ['Retour', () => (settings.hidden ? view.page && send('back') : toggleSettings(false))],
  };
  const KEYS = { ArrowLeft: '←', ArrowRight: '→', Escape: 'Échap' };
  for (const [key, [name]] of Object.entries(SHORTCUTS)) {
    $('shortcuts').append(el('dt', '', KEYS[key] ?? key.toUpperCase()), el('dd', '', name));
  }
  $('shortcuts').append(el('dt', '', 'Alt+Maj+I'), el('dd', '', 'Indice suivant, depuis la page'));
  $('shortcuts').append(el('dt', '', 'Alt+Maj+C'), el('dd', '', 'Ouvrir le panneau'));

  addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.repeat) return;
    // Un champ garde ses propres touches ; seule Échap en sort.
    if (event.key !== 'Escape' && event.target.closest?.('input, select')) return;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (!Object.hasOwn(SHORTCUTS, key) || !port) return;
    event.preventDefault();
    SHORTCUTS[key][1]();
  });

  clear();
  if (Number.isInteger(tab) && tab > 0) connect();
})();
