// Journal de la partie : positions vues, dans l'ordre, et jugement des coups du joueur.
//
// Structure pure, sans DOM ni moteur. Le numéro de demi-coup (`ply`) vient du FEN.
(() => {
  /**
   * Même position ? Pièces, trait et roques seulement : la page et le moteur n'écrivent pas
   * la case en passant dans les mêmes cas.
   */
  const same = (a, b) => key(a) === key(b);
  const key = (fen) => fen.split(' ').slice(0, 3).join(' ');

  /** Écart de chances à partir duquel un jugement est mis en doute : celui d'une imprécision. */
  const DOUBT = 0.08;

  function createJournal() {
    /** ply → { ply, fen, side } */
    let entries = new Map();
    /** ply d'avant le coup → jugement rendu par le moteur. */
    let verdicts = new Map();

    const last = () => Math.max(-1, ...entries.keys());

    /**
     * La suite de la partie contredit-elle ce jugement ? La réponse adverse ne peut pas faire
     * baisser les chances que laissait vraiment le coup : si elles sont plus basses au coup
     * suivant, la recherche n'avait pas vu assez loin. Un coup déjà revu ne l'est pas deux fois.
     */
    function contradicted(ply) {
      const { chances, checked } = verdicts.get(ply);
      const next = verdicts.get(ply + 2)?.chances;
      return Boolean(!checked && chances && next) && chances[1] - next[0] >= DOUBT;
    }

    return {
      /**
       * Ajoute une position. Renvoie `true` si elle prolonge la partie, `false` si elle était
       * déjà connue (retour en arrière dans l'historique).
       */
      add({ ply, fen, side }) {
        const known = entries.get(ply);
        if (known && same(known.fen, fen)) return false;
        if (known || ply < last()) {
          // Coup repris ou nouvelle partie : ce qui suivait n'a plus eu lieu.
          // Un jugement porte sur le coup qui mène à `to` : il tombe avec cette position.
          entries = new Map([...entries].filter(([p]) => p < ply));
          verdicts = new Map([...verdicts].filter(([, v]) => v.to < ply));
        }
        entries.set(ply, { ply, fen, side });
        return true;
      },
      /** Comble un trou sans toucher au reste : position retrouvée après coup. */
      fill({ ply, fen, side }) {
        if (!entries.has(ply)) entries.set(ply, { ply, fen, side });
      },
      /** Positions antérieures, de la plus ancienne à la plus récente. */
      before(ply) {
        return [...entries.values()].filter((e) => e.ply < ply).sort((a, b) => a.ply - b.ply);
      },
      /** Demi-coup le plus avancé, -1 si rien n'a été vu. */
      last,
      get(ply) {
        return entries.get(ply) ?? null;
      },
      /** `to` : ply de la position qui a permis de juger le coup joué depuis `ply`. */
      setVerdict(ply, to, verdict) {
        if (entries.has(ply) && entries.has(to)) verdicts.set(ply, { ...verdict, to });
      },
      verdict(ply) {
        return verdicts.get(ply) ?? null;
      },
      /**
       * Coups du joueur à juger, ou à revoir parce que la suite contredit leur jugement :
       * { from, to }, où `to` suit `from` d'un ou deux demi-coups. Un trou plus large veut dire
       * qu'on n'a pas vu le coup.
       */
      pending(side) {
        const out = [];
        for (const from of [...entries.values()].sort((a, b) => a.ply - b.ply)) {
          if (from.side !== side || (verdicts.has(from.ply) && !contradicted(from.ply))) continue;
          const to = entries.get(from.ply + 1) ?? entries.get(from.ply + 2);
          if (to) out.push({ from, to });
        }
        return out;
      },
      /** Jugements rendus, dans l'ordre de la partie, chacun avec sa position de départ. */
      verdicts(side) {
        return [...verdicts]
          .map(([ply, verdict]) => ({ ...verdict, ...entries.get(ply) }))
          .filter((v) => v.side === side && !v.failed)
          .sort((a, b) => a.ply - b.ply);
      },
      clear() {
        entries.clear();
        verdicts.clear();
      },
    };
  }

  const FAULTS = new Set(['imprecision', 'erreur', 'gaffe']);

  /** Les plus grosses fautes d'abord. */
  function worst(verdicts, count) {
    return verdicts
      .filter((v) => FAULTS.has(v.class))
      .sort((a, b) => b.loss - a.loss || a.ply - b.ply)
      .slice(0, count);
  }

  /** « 12. » pour les blancs, « 12… » pour les noirs. */
  function moveNumber(ply) {
    return `${Math.floor(ply / 2)}${ply % 2 === 0 ? '.' : '…'}`;
  }

  globalThis.ChessCoachJournal = Object.freeze({ createJournal, worst, moveNumber });
})();
