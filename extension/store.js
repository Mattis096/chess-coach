// Parties gardées dans `chrome.storage.local`, donc sur cet ordinateur seulement.
//
// Un index léger pour les listes et les statistiques, une entrée par partie complète, et les fiches de
// révision des ouvertures et des finales. Celles des fautes sont rangées avec leur partie.
(() => {
  const { summarize } = globalThis.ChessCoachGames;
  const INDEX = 'parties';
  const CARDS = 'fiches';
  const key = (id) => `partie:${id}`;
  /** Environ 20 ko par partie jugée, pour 10 Mo de quota. */
  const MAX_GAMES = 200;

  const area = () => chrome.storage.local;
  /** Une écriture à la fois : l'index est relu avant chaque changement. */
  let queue = Promise.resolve();
  const inOrder = (task) => (queue = queue.then(task, task));

  /** Résumés, de la partie la plus récente à la plus ancienne. */
  async function list() {
    const { [INDEX]: index } = await area().get(INDEX);
    return Array.isArray(index) ? index : [];
  }

  async function load(id) {
    const { [key(id)]: record } = await area().get(key(id));
    return record ?? null;
  }

  function save(record) {
    return inOrder(async () => {
      const others = (await list()).filter((g) => g.id !== record.id);
      const index = [summarize(record), ...others].sort((a, b) => b.date - a.date);
      const dropped = index.splice(MAX_GAMES);
      await area().set({ [key(record.id)]: record, [INDEX]: index });
      if (dropped.length > 0) await area().remove(dropped.map((g) => key(g.id)));
    });
  }

  function remove(id) {
    return inOrder(async () => {
      await area().set({ [INDEX]: (await list()).filter((g) => g.id !== id) });
      await area().remove(key(id));
    });
  }

  function clear() {
    return inOrder(async () => {
      const games = await list();
      await area().remove([INDEX, ...games.map((g) => key(g.id))]);
    });
  }

  /** Fiches des ouvertures et des finales : numéro → fiche (revision.js). */
  async function cards() {
    const { [CARDS]: all } = await area().get(CARDS);
    return all ?? {};
  }

  function saveCard(id, card) {
    return inOrder(async () => area().set({ [CARDS]: { ...(await cards()), [id]: card } }));
  }

  /** Tout ce qu'il faut pour une sauvegarde. */
  async function everything() {
    const games = [];
    for (const { id } of await list()) {
      const record = await load(id);
      if (record) games.push(record);
    }
    return { games, cards: await cards() };
  }

  /**
   * Ajoute des parties et des fiches vérifiées. Ce qui est déjà là ne change pas. Une seule écriture :
   * si la place manque, rien n'est modifié. Renvoie { added, known, dropped }.
   */
  function restore(records, newCards) {
    return inOrder(async () => {
      const present = await list();
      const ids = new Set(present.map((g) => g.id));
      const fresh = new Map(records.filter((r) => !ids.has(r.id)).map((r) => [r.id, r]));
      const index = [...present, ...[...fresh.values()].map(summarize)].sort((a, b) => b.date - a.date);
      const dropped = index.splice(MAX_GAMES);
      for (const { id } of dropped) fresh.delete(id);
      await area().set({
        ...Object.fromEntries([...fresh].map(([id, record]) => [key(id), record])),
        [INDEX]: index,
        [CARDS]: { ...newCards, ...(await cards()) },
      });
      const old = dropped.filter((g) => ids.has(g.id));
      if (old.length > 0) await area().remove(old.map((g) => key(g.id)));
      return { added: fresh.size, known: records.filter((r) => ids.has(r.id)).length, dropped: dropped.length };
    });
  }

  /** Complète les résumés écrits par une version plus ancienne, sans la phase de chaque faute. */
  function upgrade() {
    return inOrder(async () => {
      const index = await list();
      const old = (g) => g.faults.some((f) => !f.phase);
      if (!index.some(old)) return;
      const next = [];
      for (const g of index) {
        const record = old(g) ? await load(g.id) : null;
        next.push(record ? summarize(record) : g);
      }
      await area().set({ [INDEX]: next });
    });
  }

  globalThis.ChessCoachStore = Object.freeze({
    list, load, save, remove, clear, cards, saveCard, everything, restore, upgrade,
  });
})();
