// Document hors écran : héberge le Worker et met les recherches en file.
//
// Annuler, c'est lever un drapeau en mémoire partagée : le moteur s'arrête en une milliseconde
// environ et garde sa table. Sans mémoire partagée, il faut tuer le Worker et tout recharger.
import init, { legal, lines, opening, replay, step, threats } from './moteur/moteur.js';
import './pawns.js';

const IDLE_MS = 5 * 60 * 1000;
const shared = globalThis.crossOriginIsolated ? new SharedArrayBuffer(4) : null;
const stopFlag = shared && new Int32Array(shared);

/** Sans recherche, donc instantané : répondu ici, sans attendre le Worker. */
const INSTANT = {
  opening: ({ fens }) => opening(fens.join('\n')),
  replay: ({ moves, start }) => replay(moves, start ?? ''),
  legal: ({ fen }) => legal(fen),
  step: ({ fen, move }) => step(fen, move ?? ''),
  lines: () => lines(),
  // Calculée ici, et non dans la page de chess.com, qui se figerait un instant.
  pawns: ({ fen }) => JSON.stringify({ ok: true, wins: globalThis.ChessCoachPawns.pawnWins(fen) }),
  threats: ({ fen, victim }) => threats(fen, victim),
};
let instantReady = null;

let worker = null;
let active = null;
let queue = [];
let idle = setTimeout(() => window.close(), IDLE_MS);

function start() {
  worker = new Worker('worker.js', { type: 'module' });
  worker.postMessage({ type: 'init', shared });
  worker.onmessage = ({ data }) => (data.progress ? progress(data) : finish(data));
  worker.onerror = (event) => {
    kill();
    finish({ ok: false, error: event.message || 'le moteur a planté' });
  };
}

function kill() {
  worker?.terminate();
  worker = null;
}

function progress({ id, progress: result }) {
  if (!active || active.answered || active.message.id !== id) return;
  active.latest = result;
  chrome.runtime.sendMessage({
    target: 'service-worker', type: 'progress', tab: active.message.tab, id, result,
  }).catch(() => {});
}

function finish(reply) {
  const job = active;
  active = null;
  if (job && !job.answered) job.respond(job.stopped ? { ...reply, stopped: true } : reply);
  pump();
}

function pump() {
  if (active || queue.length === 0) return;
  if (!worker) start();
  active = queue.shift();
  // Le Worker est au repos : personne d'autre ne lit le drapeau.
  if (stopFlag) Atomics.store(stopFlag, 0, 0);
  worker.postMessage(active.message);
}

/** Fait rendre la main au Worker. `false` s'il a fallu le tuer. */
function interrupt() {
  if (stopFlag) {
    Atomics.store(stopFlag, 0, 1);
    return true;
  }
  kill();
  return false;
}

/** Une nouvelle demande d'un onglet remplace la précédente du même onglet. */
function cancelTab(tab) {
  const cancelled = { ok: false, cancelled: true, error: 'remplacée par une demande plus récente' };
  const obsolete = (job) => job?.message.tab === tab;
  for (const job of queue.filter(obsolete)) job.respond(cancelled);
  queue = queue.filter((job) => !obsolete(job));
  if (!obsolete(active) || active.answered) return;
  active.respond(cancelled);
  active.answered = true;
  // Tué, le Worker ne répondra plus : la place est libre tout de suite.
  if (!interrupt()) active = null;
}

/** Le joueur se contente de ce qui est déjà calculé. Un jugement écourté, lui, serait faux. */
function stopTab(tab) {
  if (active?.message.tab !== tab || active.answered) return;
  if (!['analyse', 'others', 'explain'].includes(active.message.type)) return;
  if (!stopFlag && !active.latest) return;
  active.stopped = true;
  if (!interrupt()) finish(active.latest);
}

async function answerNow({ type, ...message }) {
  try {
    await (instantReady ??= init());
    return JSON.parse(INSTANT[type](message));
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) };
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  // Les messages des onglets passent d'abord par le service worker, qui vérifie l'URL.
  if (message?.target !== 'offscreen' || sender.id !== chrome.runtime.id || sender.tab) return false;
  clearTimeout(idle);
  idle = setTimeout(() => window.close(), IDLE_MS);
  if (Object.hasOwn(INSTANT, message.type)) {
    answerNow(message).then(respond);
    return true;
  }
  if (message.type === 'stop') {
    stopTab(message.tab);
    return false;
  }
  cancelTab(message.tab);
  if (message.type === 'cancel') {
    pump();
    return false;
  }
  queue.push({ message, respond });
  pump();
  return true;
});
