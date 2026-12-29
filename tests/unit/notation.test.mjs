import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../../extension/notation.js';

const { convert } = globalThis.ChessCoachNotation;

test('coups isolés', () => {
  const pairs = {
    Cf3: 'Nf3', Fxc4: 'Bxc4', Tad1: 'Rad1', 'Dh4xe1#': 'Qh4xe1#', Rxe2: 'Kxe2', T1e2: 'R1e2',
    'e8=D+': 'e8=Q+', 'dxc1=C': 'dxc1=N', e4: 'e4', 'O-O-O': 'O-O-O',
  };
  for (const [fr, en] of Object.entries(pairs)) assert.equal(convert(fr, 'en'), en);
  assert.equal(convert('Cf3', 'figurines'), '♘\uFE0Ef3');
  assert.equal(convert('Cf3', 'fr'), 'Cf3');
  assert.equal(convert('Cf3', undefined), 'Cf3');
});

test('dans une phrase, seuls les coups changent', () => {
  assert.equal(
    convert('Gaffe : 3… Cf6. Réponse à craindre : Dxf7#.', 'en'),
    'Gaffe : 3… Nf6. Réponse à craindre : Qxf7#.',
  );
  for (const text of [
    'Pièce à jouer : cavalier en d5.', 'Caro-Kann, variante classique (C20)', 'Fourchette du cavalier',
    'Dame et Tour contre Roi', 'Défense française C11',
  ]) assert.equal(convert(text, 'en'), text);
});
