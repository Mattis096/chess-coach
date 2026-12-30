// Pages d'entraînement du panneau : menu, leçon sur échiquier, ouvertures, finales, points faibles,
// import. Même principe que pages.js : l'état vient de trainer.js, ici on ne fait que l'afficher.
(() => {
  const { backButton, paragraphs, playBoard, pickFile, register } = globalThis.ChessCoachPages;
  const { plural } = globalThis.ChessCoachTexts;

  /** Saisies en cours : la page est redessinée à chaque message, elles doivent y survivre. */
  const draft = { search: '', pgn: '', side: 1 };

  const heading = (ui, page, title) => [backButton(ui, page), ui.node('p', 'title', title)];

  /** Ligne cliquable d'une liste : un nom, une précision, et ce qui s'affiche à droite. */
  function entry(ui, { name, text, aside = '', disabled = false }, onClick) {
    const item = ui.node('li');
    const button = ui.button('game', '', onClick);
    button.disabled = disabled;
    button.append(ui.node('span', 'who', name), ui.node('span', 'aside', aside), ui.node('span', 'minor', text));
    item.append(button);
    return item;
  }

  function entrainement(page, ui) {
    const list = ui.node('ul', 'games');
    for (const { action, name, text, count = 0, disabled } of page.items) {
      const item = entry(ui, { name, text, disabled }, () => ui.send(action));
      if (count > 0) item.querySelector('.aside').replaceWith(ui.node('b', 'pill', String(count)));
      list.append(item);
    }
    return [...heading(ui, page, 'Entraînement'), list];
  }

  function lecon(page, ui) {
    const lines = ui.node('div', `lines ${page.state ?? ''}`);
    lines.setAttribute('aria-live', 'polite');
    lines.append(...paragraphs(ui, page.lines));
    const [play, promotion] = playBoard(page, ui);
    const foot = ui.node('div', 'foot');
    const row = ui.node('div', 'row-even');
    for (const { action, text, primary, disabled = false } of page.buttons) {
      const button = ui.button(primary ? 'primary' : 'secondary', text, () => ui.send('lesson', { action }));
      button.disabled = disabled;
      row.append(button);
    }
    foot.append(row);
    return [
      backButton(ui, page), ui.node('p', 'minor', page.summary), ui.node('p', 'title', page.title),
      play, promotion, lines, foot,
    ];
  }

  /** Sans accents ni majuscules : « francaise » trouve « Défense française ». */
  const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

  function ouvertures(page, ui) {
    const sides = ui.node('div', 'choice two');
    for (const [side, name] of [[1, 'Avec les blancs'], [2, 'Avec les noirs']]) {
      const button = ui.button('option', name, () => ui.send('openings', { side }));
      button.setAttribute('aria-pressed', String(page.side === side));
      sides.append(button);
    }
    const search = ui.node('input', 'search');
    search.type = 'search';
    search.placeholder = 'Chercher une ouverture';
    search.setAttribute('aria-label', 'Chercher une ouverture');
    search.value = draft.search;
    const list = ui.node('ul', 'games');
    const none = ui.node('p', 'minor', 'Aucune ouverture de ce nom.');
    const rows = page.openings.map(({ name, code, lines, known, due }) => {
      const progress = known + due === 0 ? plural(lines, 'ligne')
        : `${known} sur ${plural(lines, 'ligne')} à jour${due > 0 ? `, ${due} à revoir` : ''}`;
      const item = entry(ui, { name, text: progress, aside: code }, () => ui.send('learn', { name }));
      return { item, key: plain(`${name} ${code}`) };
    });
    list.append(...rows.map((r) => r.item));
    const filter = () => {
      draft.search = search.value;
      const wanted = plain(search.value.trim());
      for (const { item, key } of rows) item.hidden = !key.includes(wanted);
      none.hidden = rows.some(({ item }) => !item.hidden);
    };
    search.addEventListener('input', filter);
    filter();
    const foot = ui.node('div', 'foot');
    foot.append(ui.button('primary', page.start, () => ui.send('learn')));
    return [...heading(ui, page, 'Ouvertures'), sides, search, list, none, foot];
  }

  function finales(page, ui) {
    const list = ui.node('ul', 'games');
    for (const { id, name, text, done } of page.endgames) {
      list.append(entry(ui, { name, text, aside: done ? '✓' : '' }, () => ui.send('endgame', { id })));
    }
    return [...heading(ui, page, 'Finales'), list];
  }

  function faiblesses(page, ui) {
    const parts = [...heading(ui, page, 'Mes points faibles'), ui.node('p', 'minor', page.summary)];
    for (const { theme, title, text, advice } of page.habits) {
      const card = ui.node('section', 'habit');
      card.append(
        ui.node('p', 'who', title), ui.node('p', 'minor', text), ui.node('p', '', advice),
        ui.button('secondary', 'S’exercer sur ces fautes', () => ui.send('drillTheme', { theme })),
      );
      parts.push(card);
    }
    if (page.phase) parts.push(ui.node('p', '', page.phase));
    return parts;
  }

  function importer(page, ui) {
    const form = ui.node('form', 'import');
    const text = ui.node('textarea');
    text.rows = 9;
    text.placeholder = '1. e4 e5 2. Nf3 Nc6 … 1-0';
    text.setAttribute('aria-label', 'Partie au format PGN');
    text.spellcheck = false;
    text.value = draft.pgn;
    text.addEventListener('input', () => {
      draft.pgn = text.value;
    });
    const file = ui.button('secondary', 'Choisir un fichier', () => pickFile('.pgn,text/plain', (content) => {
      text.value = draft.pgn = content;
    }));
    const sides = ui.node('fieldset', 'choice two');
    sides.append(ui.node('legend', '', 'Tu jouais'));
    for (const [side, name] of [[1, 'Les blancs'], [2, 'Les noirs']]) {
      const label = ui.node('label');
      const input = ui.node('input');
      Object.assign(input, { type: 'radio', name: 'import-side', value: String(side), checked: draft.side === side });
      input.addEventListener('change', () => {
        draft.side = side;
      });
      label.append(input, ui.node('span', '', name));
      sides.append(label);
    }
    const foot = ui.node('div', 'foot');
    const submit = ui.button('primary', 'Faire le bilan', () => {});
    submit.type = 'submit';
    foot.append(submit);
    form.append(text, file, sides);
    if (page.error) {
      const error = ui.node('p', 'error', page.error);
      error.setAttribute('role', 'alert');
      form.append(error);
    }
    form.append(foot);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      ui.send('importGame', { text: draft.pgn, side: draft.side });
    });
    return [
      ...heading(ui, page, 'Importer une partie'),
      ui.node('p', 'minor', 'Une partie terminée, au format PGN. Compte environ une seconde par coup.'),
      form,
    ];
  }

  register({ entrainement, lecon, ouvertures, finales, faiblesses, import: importer });
})();
