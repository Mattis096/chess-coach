// Phrases tirées des réponses du moteur. Fonctions pures : rien n'est affirmé sans donnée.
(() => {
  const { parseFen } = globalThis.ChessCoachPosition;
  const { moveNumber } = globalThis.ChessCoachJournal;

  /** Coups de théorie affichés au plus : les premiers sont les plus représentés du livre. */
  const THEORY_COUNT = 5;
  const CLASS_NAMES = {
    gaffe: 'gaffe', erreur: 'erreur', imprecision: 'imprécision', bon: 'bon coup', theorie: 'théorie',
  };
  const QUALITY_NAMES = {
    ...CLASS_NAMES, brillant: 'coup brillant', meilleur: 'meilleur coup', excellent: 'excellent coup',
    manque: 'occasion manquée',
  };
  const THEME_NAMES = {
    'mat-permis': 'mat laissé à l’adversaire',
    'mat-manque': 'mat manqué',
    'en-prise': 'matériel laissé en prise',
    tactique: 'matériel perdu en quelques coups',
    'gain-manque': 'gain de matériel manqué',
    position: 'erreur de position, sans perte de matériel',
  };

  /** Ce que dit une faute répétée, et l'habitude qui la corrige. */
  const HABITS = {
    'mat-permis': ['Tu laisses l’adversaire te mater', 'Avant chaque coup, cherche ses échecs, et ce qu’il fera juste après.'],
    'mat-manque': ['Tu passes à côté de mats', 'Quand son roi est exposé, regarde d’abord tous tes échecs.'],
    'en-prise': ['Tu laisses du matériel en prise', 'Avant de lâcher ta pièce, vérifie que chacune des tiennes est défendue.'],
    tactique: ['Tu perds du matériel en quelques coups', 'Après son coup probable, regarde encore ses prises et ses échecs.'],
    'gain-manque': ['Tu manques des gains de matériel', 'À chaque coup adverse, demande-toi ce qu’il ne défend plus.'],
    position: ['Tu abîmes ta position sans perdre de matériel', 'Sans tactique en vue, améliore ta pièce la moins active.'],
  };
  const IN_PHASE = { ouverture: 'dans l’ouverture', milieu: 'en milieu de partie', finale: 'en finale' };

  const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
  const percent = (x) => `${Math.round(100 * x)}\u00a0%`;
  const chances = ([before, after]) => `${percent(before)} → ${percent(after)}`;

  /** Score du point de vue du joueur, en pions. */
  function formatScore(score) {
    if (score.mate !== undefined) {
      return score.mate > 0 ? `mat en ${score.mate}` : `mat subi en ${-score.mate}`;
    }
    const pawns = (Math.abs(score.cp) / 100).toFixed(2).replace('.', ',');
    return `${score.cp > 0 ? '+' : score.cp < 0 ? '−' : ''}${pawns}`;
  }

  /**
   * Premier indice : la nature de la position, sans nommer ni pièce ni case. Il vient des raisons
   * prouvées par le moteur, de la plus décisive à la plus légère.
   */
  const IDEAS = [
    [['seul-coup'], 'Tu n’as qu’un seul coup légal.'],
    [['sortie-echec'], 'Tu es en échec : choisis bien la parade.'],
    [['fourchette', 'clouage', 'sacrifice'], 'Il y a une tactique à trouver.'],
    [['gain', 'prise'], 'Il y a du matériel à gagner.'],
    [['promotion'], 'Un pion peut aller à promotion.'],
    [['parade', 'sauvetage'], 'Attention : l’adversaire menace quelque chose.'],
    [['menace'], 'Tu peux créer une menace.'],
    [['echange'], 'Un échange est à envisager.'],
    [['echec'], 'Regarde les échecs possibles.'],
  ];
  /** Écart, en centipions, sous lequel deux coups se valent. */
  const CLOSE = 25;

  function idea({ reasons, score, alternative }) {
    if (score.mate > 0) return 'Il y a un mat forcé à trouver.';
    if (score.mate < 0) return 'Le mat est inévitable : cherche ce qui résiste le plus longtemps.';
    const kinds = new Set(reasons.map((r) => r.kind));
    const found = IDEAS.find(([wanted]) => wanted.some((kind) => kinds.has(kind)));
    if (found) return found[1];
    const gap = alternative?.score.cp === undefined ? Infinity : score.cp - alternative.score.cp;
    return gap <= CLOSE
      ? 'Rien de forcé : plusieurs coups se valent.'
      : 'Pas de tactique repérée, mais un coup se détache.';
  }

  /** Plan de chaque camp, celui du joueur d'abord. */
  function plans({ idea: text, doubtful }, playingAs) {
    if (!text) return [];
    const [white, black] = text.split(/ (?=Noirs : )/);
    const [own, other] = playingAs === 1 ? [white, black] : [black, white];
    const lines = [{ text: own }, { minor: true, text: other }];
    if (doubtful) lines.push({ minor: true, text: 'Ouverture douteuse : le livre ne la conseille pas.' });
    return lines;
  }

  function theoryList(moves) {
    const shown = moves
      .slice(0, THEORY_COUNT)
      .map(({ san, name }) => (name ? `${san} (${name})` : san));
    return shown.join(', ') + (moves.length > THEORY_COUNT ? '…' : '');
  }

  function whoLeft(exit, playingAs) {
    const { side, ply } = parseFen(exit.fen);
    const move = `${moveNumber(ply)} ${exit.playedSan}`;
    if (exit.moves.length === 0) return `Le livre s’arrête avant ${move}`;
    return side === playingAs
      ? `Tu as quitté la théorie avec ${move}`
      : `L’ordinateur a quitté la théorie avec ${move}`;
  }

  globalThis.ChessCoachTexts = Object.freeze({
    CLASS_NAMES, QUALITY_NAMES, THEME_NAMES, HABITS, IN_PHASE, plural, percent, chances, formatScore, idea, plans, theoryList, whoLeft,
  });
})();
