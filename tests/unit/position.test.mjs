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
