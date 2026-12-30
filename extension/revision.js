// Révision espacée : quand revoir une faute, une ligne d'ouverture ou une finale.
//
// Fonctions pures. Une fiche : { step, due, misses }. `due` : moment à partir duquel la revoir, 0 pour
// tout de suite, nul quand c'est acquis. Pas de fiche : jamais travaillé.
(() => {
  /** Jours d'attente après chaque réussite. Une de plus, et c'est acquis. */
  const DAYS = [1, 3, 7, 16, 35];

  /** Début du jour, à l'heure locale : une faute revue le soir est prête dès le lendemain matin. */
  function dayAfter(now, days) {
    const date = new Date(now);
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() + days);
    return date.getTime();
  }

  const isDue = (card, now) => !card || (card.due !== null && card.due <= now);

  /** Un échec fait repartir du début. Une réussite avant l'heure ne compte pas. */
  function review(card, success, now) {
    const { step = 0, misses = 0 } = card ?? {};
    if (!success) return { step: 0, due: 0, misses: misses + 1 };
    if (!isDue(card, now)) return card;
    return { step: step + 1, due: step < DAYS.length ? dayAfter(now, DAYS[step]) : null, misses };
  }

  /** Fiche d'une faute. Trouvée avant que les fiches existent : à revoir dès le lendemain. */
  function faultCard({ card, solved }, date) {
    return card ?? (solved ? { step: 1, due: dayAfter(date, 1), misses: 0 } : null);
  }

  /** « demain », « dans 3 jours ». */
  function delay(due, now) {
    const days = Math.round((dayAfter(due, 0) - dayAfter(now, 0)) / 86_400_000);
    return days <= 0 ? 'aujourd’hui' : days === 1 ? 'demain' : `dans ${days} jours`;
  }

  function announce(card, now) {
    if (!card || card.due === 0) return 'Pas encore acquis : à revoir.';
    return card.due === null ? 'Acquis : ça ne reviendra plus.' : `À revoir ${delay(card.due, now)}.`;
  }

  globalThis.ChessCoachRevision = Object.freeze({ DAYS, dayAfter, isDue, review, faultCard, delay, announce });
})();
