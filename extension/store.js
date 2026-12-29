// Parties gardées dans `chrome.storage.local`, donc sur cet ordinateur seulement.
//
// Un index léger pour les listes et les statistiques, et une entrée par partie complète.
(() => {
  const { summarize } = globalThis.ChessCoachGames;
  const INDEX = 'parties';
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

  globalThis.ChessCoachStore = Object.freeze({ list, load, save, remove, clear });
})();
