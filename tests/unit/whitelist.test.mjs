import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import '../../extension/whitelist.js';

const { isAllowed } = globalThis.ChessCoachWhitelist;

test('pages contre l’ordinateur autorisées', () => {
  for (const url of [
    'https://www.chess.com/play/computer',
    'https://www.chess.com/play/computer/',
    'https://www.chess.com/play/computer?bot=x#y',
    'https://www.chess.com/play/computer/Wendy-BOT',
    'https://www.chess.com/play/computer/Wendy-BOT/',
    'https://www.chess.com/play/computer/komodo12?x=1',
    'https://www.chess.com/game/computer/3461760900',
    'https://www.chess.com/game/computer/3461760900/?x=1',
  ]) assert.equal(isAllowed(url), true, url);
});

test('tout le reste est refusé', () => {
  for (const url of [
    'https://www.chess.com/',
    'https://www.chess.com/home',
    'https://www.chess.com/play',
    'https://www.chess.com/play/online',
    'https://www.chess.com/play/online/new',
    'https://www.chess.com/game/live/123456',
    'https://www.chess.com/game/daily/123456',
    'https://www.chess.com/game/123456',
    'https://www.chess.com/game/computer',
    'https://www.chess.com/game/computer/',
    'https://www.chess.com/game/computer/abc',
    'https://www.chess.com/game/computer/12/live',
    'https://www.chess.com/game/live/computer/12',
    'https://www.chess.com/game/computer/../live/12',
    'https://www.chess.com/fr/game/computer/12',
    'https://www.chess.com/live',
    'https://www.chess.com/live#g=1',
    'https://www.chess.com/daily',
    'https://www.chess.com/tournament/live/arena/x',
    'https://www.chess.com/puzzles/rated',
    'https://www.chess.com/puzzles/rush',
    // Pas encore vérifiés : refusés tant qu'ils ne sont pas ajoutés explicitement.
    'https://www.chess.com/practice',
    'https://www.chess.com/play/computer/Wendy-BOT/online',
    'https://www.chess.com/play/computer//online',
    'https://www.chess.com/play/online/computer/Wendy-BOT',
    'https://www.chess.com/play/computer/%2e%2e/online',
    'https://www.chess.com/play/computers',
    'https://www.chess.com/xplay/computer',
    'https://www.chess.com/game/live/1?next=/play/computer',
    'https://www.chess.com/game/live/1#/play/computer',
    'https://www.chess.com/play/computer/../online',
    'https://www.chess.com//play/computer',
    // Mauvais hôte ou protocole.
    'http://www.chess.com/play/computer',
    'https://chess.com/play/computer',
    'https://www.chess.com:8443/play/computer',
    'https://www.chess.com.evil.test/play/computer',
    'https://evil.test/www.chess.com/play/computer',
    '', 'play/computer', null, undefined, {},
  ]) assert.equal(isAllowed(url), false, String(url));
});

test('la copie du monde MAIN est identique', () => {
  const read = (name) => readFileSync(new URL(`../../extension/${name}`, import.meta.url), 'utf8');
  assert.equal(read('whitelist.page.js'), read('whitelist.js'));
});

test('le manifest ne demande que le strict nécessaire', () => {
  const text = readFileSync(new URL('../../extension/manifest.json', import.meta.url), 'utf8');
  const manifest = JSON.parse(text);
  assert.deepEqual(manifest.permissions, ['offscreen', 'sidePanel', 'storage']);
  assert.equal(manifest.host_permissions, undefined);
  for (const script of manifest.content_scripts)
    assert.deepEqual(script.matches, ['https://www.chess.com/*']);
  const files = manifest.content_scripts.flatMap((s) => s.js);
  assert.equal(new Set(files).size, files.length, 'un fichier déclaré deux fois ne serait injecté qu’une fois');
});
