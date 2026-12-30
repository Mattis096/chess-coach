// Lecture d'une partie au format PGN. Fonctions pures : la légalité des coups revient au moteur.
(() => {
  const TOKEN = /\{[^}]*\}|;[^\n]*|\[\s*(\w+)\s+"((?:\\.|[^"\\])*)"\s*\]|[()]|\$\d+|[^\s(){};[\]]+/g;
  const SAN = /^(?:O-O(?:-O)?|0-0(?:-0)?|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=?[QRBN])?)[+#]?$/;
  const RESULTS = { '1-0': 1, '0-1': 2, '1/2-1/2': null };
  const MAX_LENGTH = 200_000;

  /**
   * Première partie du texte : { tags, moves, code, more }, coups en notation anglaise. `more` :
   * d'autres suivent. Lève une erreur lisible par le joueur.
   */
  function parsePgn(text) {
    if (typeof text !== 'string' || !text.trim()) throw new Error('Colle une partie, ou choisis un fichier.');
    if (text.length > MAX_LENGTH) throw new Error('Fichier trop long : une seule partie à la fois.');
    const tags = Object.create(null);
    const moves = [];
    let code = null;
    let depth = 0;
    let more = false;
    for (const [token, name, value] of text.replace(/^\uFEFF/, '').replace(/^%.*$/gm, '').matchAll(TOKEN)) {
      if (token[0] === '{' || token[0] === ';' || token[0] === '$') continue;
      if (token === '(') depth++;
      else if (token === ')') depth = Math.max(0, depth - 1);
      else if (depth > 0) continue;
      else if (code || (name && moves.length > 0)) {
        more = true;
        break;
      } else if (name) tags[name] = value.replace(/\\(.)/g, '$1');
      else if (token === '*' || Object.hasOwn(RESULTS, token)) code = token;
      else {
        const san = token.replace(/^\d+\.*/, '').replace(/^\.+/, '').replace(/[!?]+$/, '');
        // « 0-0 » commence par un chiffre, comme un numéro de coup.
        const move = /^0-0/.test(token) ? token.replace(/[!?]+$/, '') : san;
        if (!move || move === 'e.p.') continue;
        if (!SAN.test(move)) throw new Error(`Coup illisible : « ${token.slice(0, 20)} ».`);
        moves.push(move);
      }
    }
    if (moves.length === 0) throw new Error('Aucun coup trouvé dans ce texte.');
    return { tags, moves, code: code ?? tags.Result ?? '*', more };
  }

  /** Jour de la partie, à midi. `null` si la date manque ou est incomplète. */
  function dateOf(tags) {
    const m = /^(\d{4})\.(\d{2})\.(\d{2})$/.exec(tags.UTCDate ?? tags.Date ?? '');
    const time = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12).getTime() : NaN;
    return Number.isFinite(time) && time <= Date.now() + 86_400_000 ? time : null;
  }

  /** Même partie, même numéro : l'importer deux fois n'en crée qu'une. */
  function idOf(moves, side, start) {
    let hash = 0xcbf29ce484222325n;
    for (const c of `${side} ${start} ${moves.join(' ')}`) {
      hash = BigInt.asUintN(64, (hash ^ BigInt(c.codePointAt(0))) * 0x100000001b3n);
    }
    return `pgn-${hash.toString(16)}`;
  }

  /** La partie est-elle finie ? On n'analyse jamais une partie en cours. */
  const isOver = ({ code, moves }) => Object.hasOwn(RESULTS, code) || moves.at(-1).endsWith('#');

  globalThis.ChessCoachPgn = Object.freeze({ parsePgn, dateOf, idOf, isOver, RESULTS });
})();
