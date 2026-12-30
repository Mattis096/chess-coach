import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../../extension/position.js';

const P = globalThis.ChessCoachPosition;
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

test('FEN valide', () => {
  const p = P.parseFen(START);
  assert.equal(p.side, 1);
  assert.equal(p.ply, 2);
  assert.equal(p.board[0], 'R');
  assert.equal(p.board[60], 'k');
  assert.equal(P.placementOf(p.board), p.placement);
  assert.equal(P.parseFen('4k3/8/8/8/8/8/8/4K3 b - - 12 40').side, 2);
});

test('FEN refusés', () => {
  for (const fen of [
    null, 42, '', 'x', START + ' extra', START.replace(' w ', ' x '),
    START.replace('KQkq', 'QK'), START.replace('KQkq', ''),
    START.replace('8/8/8/8', '8/8/8/9'), START.replace('8/8/8/8', '8/8/8/7'),
    START.replace('8/8/8/8', '8/8/8/44p'), START.replace('RNBQKBNR', 'RNBQQBNR'),
    START.replace(' - 0', ' e4 0'), START.replace('0 1', '-1 1'),
    `<img src=x onerror=alert(1)>${START}`, START.replaceAll('8', '8'.repeat(40)),
  ]) assert.equal(P.parseFen(fen), null, String(fen));
});

test('classes des pièces', () => {
  assert.deepEqual(P.parsePieceClass('piece br square-88'), { piece: 'r', square: 63 });
  assert.deepEqual(P.parsePieceClass('piece bk square-58'), { piece: 'k', square: 60 });
  assert.deepEqual(P.parsePieceClass('piece square-11 wr dragging'), { piece: 'R', square: 0 });
  for (const c of ['piece wn', 'square-11', 'piece wn square-91', 'piece xn square-11', 'hover-square'])
    assert.equal(P.parsePieceClass(c), null, c);
  assert.equal(P.boardFromPieces([{ piece: 'K', square: 1 }, { piece: 'k', square: 1 }]), null);
});

test('géométrie : formules du cahier des charges', () => {
  // e2 : colonne 4, rangée 1.
  assert.deepEqual(P.squareCenter(12, 100, false), { x: 450, y: 650 });
  assert.deepEqual(P.squareCenter(12, 100, true), { x: 350, y: 150 });
});

test('sens de l’échiquier déduit des pièces', () => {
  const at = (flipped, squares) => squares.map((square) => ({ square, ...P.squareCenter(square, 60, flipped) }));
  const squares = [0, 4, 12, 28, 60, 63];
  assert.equal(P.detectFlipped(at(false, squares), 60), false);
  assert.equal(P.detectFlipped(at(true, squares), 60), true);
  // Une pièce en vol ne change pas la conclusion ; un échiquier incohérent si.
  const moving = at(true, squares);
  moving[2].x += 90;
  assert.equal(P.detectFlipped(moving, 60), true);
  assert.equal(P.detectFlipped(at(false, squares).map((p) => ({ ...p, x: p.x + 70 })), 60), null);
  assert.equal(P.detectFlipped([], 60), null);
  assert.equal(P.detectFlipped(at(false, squares), 0), null);
});

test('FEN deviné depuis l’échiquier', () => {
  const { board } = P.parseFen(START);
  assert.equal(P.guessFen(board, 2), START.replace(' w ', ' b '));
  const endgame = P.parseFen('4k3/8/8/8/8/8/8/4K2R w K - 3 9').board;
  assert.equal(P.guessFen(endgame, 1), '4k3/8/8/8/8/8/8/4K2R w K - 0 1');
});

test('choix de la pièce de promotion : la position affichée reste la même', () => {
  // Pion noir en c2, tour blanche en b1 : promotion en c1, ou en prenant en b1.
  const { board } = P.parseFen('5K2/r7/8/8/1k6/8/2p5/1R4b1 b - - 1 99');
  const at = (name) => (Number(name[1]) - 1) * 8 + name.charCodeAt(0) - 97;
  const all = board.flatMap((piece, square) => (piece ? [{ piece, square }] : []));
  const others = all.filter((p) => p.square !== at('c2'));
  const add = (piece, name) => [...others, { piece, square: at(name) }];
  assert.ok(P.isPromoting(board, others, 2), 'pion masqué par le menu');
  assert.ok(P.isPromoting(board, add('p', 'c1'), 2));
  assert.ok(P.isPromoting(board, add('p', 'b1'), 2), 'pion posé sur la tour prise');
  assert.ok(P.isPromoting(board, add('p', 'b1').filter((p) => p.piece !== 'R'), 2));

  assert.ok(!P.isPromoting(board, all, 2), 'rien n’a bougé');
  assert.ok(!P.isPromoting(board, add('q', 'c1'), 2), 'promotion faite');
  assert.ok(!P.isPromoting(board, add('p', 'e1'), 2), 'trop loin');
  assert.ok(!P.isPromoting(board, others, 1), 'pas au joueur adverse');
  assert.ok(!P.isPromoting(board, add('R', 'c2').filter((p) => p.square !== at('b1')), 2), 'pion pris');
  assert.ok(!P.isPromoting(board, others.filter((p) => p.piece !== 'b'), 2));
});

test('Chess960 : droits de roque par colonnes, relevés sur chess.com', () => {
  const fen = 'qbnnrkbr/pppppppp/8/8/8/8/PPPPPPPP/QBNNRKBR w HEhe - 0 1';
  assert.equal(P.parseFen(fen).fen, fen);
  const rights = (text) => P.parseFen(fen.replace('HEhe', text))?.fen.split(' ')[2];
  assert.equal(rights('Eh'), 'Eh');
  assert.equal(rights('e'), 'e');
  // Pas de tour en a1 ; écriture classique alors que le roi n'est pas en e1.
  assert.equal(rights('HAhe'), 'Hhe');
  assert.equal(rights('KQkq'), '-');
  for (const bad of ['HEG', 'heHE', 'HQ', 'Ii', '']) assert.equal(rights(bad), undefined, bad);
});

test('droits de roque impossibles retirés, comme le fait le moteur', () => {
  const rights = (row, text) => P.parseFen(`r3k2r/8/8/8/8/8/8/${row} w ${text} - 0 1`).fen.split(' ')[2];
  assert.equal(rights('R3K2R', 'KQkq'), 'KQkq');
  assert.equal(rights('4K2R', 'KQkq'), 'Kkq');
  assert.equal(rights('R2K3R', 'KQkq'), 'kq');
  assert.equal(P.parseFen('4k3/8/8/8/8/8/8/4K3 w KQkq - 0 1').fen, '4k3/8/8/8/8/8/8/4K3 w - - 0 1');
});

test('roque de Chess960 : la tour visée, et la case du roi', () => {
  const { board } = P.parseFen('1r3kr1/8/8/8/8/8/8/1R3KR1 w GBgb - 0 1');
  assert.deepEqual(P.castlingOntoRook(board, 'f1g1'), { rook: 6, king: 6 });
  assert.deepEqual(P.castlingOntoRook(board, 'f1b1'), { rook: 1, king: 2 });
  assert.deepEqual(P.castlingOntoRook(board, 'f8b8'), { rook: 57, king: 58 });
  // Un coup de roi, un coup de tour, une prise de tour : pas des roques.
  for (const move of ['f1e1', 'b1a1', 'b1b8']) assert.equal(P.castlingOntoRook(board, move), null);
});
