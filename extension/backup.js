// Fichier de sauvegarde : parties et fiches de révision. Fonctions pures.
//
// Un fichier choisi par le joueur peut être abîmé ou venir d'ailleurs : chaque partie est vérifiée
// champ par champ, et seuls les champs connus sont gardés.
(() => {
  const { parseFen } = globalThis.ChessCoachPosition;
  const FORMAT = 'chess-coach';
  const VERSION = 1;
  const CLASSES = ['gaffe', 'erreur', 'imprecision', 'bon', 'theorie'];
  const MARKS = ['trouve', 'aide', 'vu'];

  const isText = (x, max = 200) => typeof x === 'string' && x.length <= max;
  const isPly = (x) => Number.isInteger(x) && x >= 0 && x < 20_000;
  const isShare = (x) => typeof x === 'number' && x >= 0 && x <= 1;
  const isMove = (x) => typeof x === 'string' && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(x);
  const isList = (x, check, max = 200) => Array.isArray(x) && x.length <= max && x.every(check);
  const isObject = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);

  function need(condition) {
    if (!condition) throw new Error('champ invalide');
  }

  function cleanCard(card) {
    need(isObject(card) && Number.isInteger(card.step) && card.step >= 0 && card.step < 100);
    need(card.due === null || (Number.isFinite(card.due) && card.due >= 0));
    need(Number.isInteger(card.misses) && card.misses >= 0);
    return { step: card.step, due: card.due, misses: card.misses };
  }

  function cleanVerdict(v) {
    need(isObject(v) && isPly(v.ply) && isPly(v.to) && v.to > v.ply && v.to <= v.ply + 2);
    const { fen } = parseFen(v.fen) ?? {};
    need(fen && CLASSES.includes(v.class) && isShare(v.loss) && isMove(v.played) && isText(v.playedSan, 12));
    const out = { ply: v.ply, to: v.to, fen, side: v.side, class: v.class, loss: v.loss, played: v.played, playedSan: v.playedSan };
    if (v.checked === true) out.checked = true;
    if (v.class === 'theorie' && !v.best) return out;
    need(isList(v.chances, isShare, 2) && v.chances.length === 2 && isMove(v.best) && isText(v.bestSan, 12));
    need(isList(v.line, (x) => isText(x, 12)) && isList(v.reply, (x) => isText(x, 12)));
    need(v.theme == null || isText(v.theme, 30));
    need(v.missedMate == null || Number.isInteger(v.missedMate));
    Object.assign(out, {
      chances: v.chances, best: v.best, bestSan: v.bestSan, line: v.line, reply: v.reply,
      theme: v.theme ?? null, missedMate: v.missedMate ?? null,
    });
    if (v.reasons !== undefined) {
      need(isList(v.reasons, (r) => isObject(r) && isText(r.kind, 40) && isText(r.text, 400), 20));
      out.reasons = v.reasons.map(({ kind, text }) => ({ kind, text }));
    }
    return out;
  }

  function cleanGame(g) {
    need(isObject(g) && typeof g.id === 'string' && /^[\w-]{1,40}$/.test(g.id));
    need(Number.isFinite(g.date) && Math.abs(g.date) < 8e15 && [1, 2].includes(g.side) && isText(g.bot, 80));
    need(isList(g.positions, isObject, 2000) && isList(g.verdicts, isObject, 1000));
    const positions = g.positions.map(({ ply, fen }) => {
      const read = parseFen(fen);
      need(read && read.ply === ply);
      return { ply, fen: read.fen, side: read.side };
    });
    const known = new Set(positions.map((p) => p.ply));
    const verdicts = g.verdicts.map(cleanVerdict);
    need(verdicts.every((v) => known.has(v.ply) && known.has(v.to) && v.side === g.side));
    let result = null;
    if (g.result != null) {
      const { fin, ply, winner } = g.result;
      need([1, 2, null].includes(winner) && (ply === undefined || isPly(ply)) && (fin === undefined || isText(fin, 20)));
      result = { ...(fin !== undefined && { fin }), ...(ply !== undefined && { ply }), winner };
    }
    let opening = null;
    if (g.opening != null) {
      need(isText(g.opening.name) && isText(g.opening.code, 8));
      opening = { name: g.opening.name, code: g.opening.code };
    }
    const perPly = (values, clean) => Object.fromEntries(Object.entries(values ?? {}).map(([ply, value]) => {
      need(/^\d{1,5}$/.test(ply));
      return [ply, clean(value)];
    }));
    const solved = perPly(g.solved, (mark) => {
      need(MARKS.includes(mark));
      return mark;
    });
    return {
      id: g.id, date: g.date, side: g.side, bot: g.bot, result, opening, solved,
      ...(g.cards && { cards: perPly(g.cards, cleanCard) }),
      ...(g.imported === true && { imported: true }),
      positions, verdicts,
    };
  }

  const pack = (games, cards, date) => JSON.stringify({ format: FORMAT, version: VERSION, date, games, cards });

  /** { games, cards, refused }. Lève une erreur lisible si le fichier entier est inutilisable. */
  function unpack(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error('Ce fichier n’est pas une sauvegarde de chess-coach.');
    }
    if (data?.format !== FORMAT || !Array.isArray(data.games)) {
      throw new Error('Ce fichier n’est pas une sauvegarde de chess-coach.');
    }
    if (data.version !== VERSION) throw new Error('Sauvegarde faite par une autre version de chess-coach.');
    const games = [];
    const cards = {};
    let refused = 0;
    for (const game of data.games) {
      try {
        games.push(cleanGame(game));
      } catch {
        refused++;
      }
    }
    for (const [id, card] of Object.entries(isObject(data.cards) ? data.cards : {})) {
      if (!/^(ouverture:[12]:[a-h1-8qrbn]{4,200}|finale:[a-z-]{1,30})$/.test(id)) continue;
      try {
        cards[id] = cleanCard(card);
      } catch {
        // Une fiche perdue se refait en une révision.
      }
    }
    return { games, cards, refused };
  }

  globalThis.ChessCoachBackup = Object.freeze({ pack, unpack });
})();
