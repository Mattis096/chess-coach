// Document hors écran : héberge le Worker et met les demandes en file.
//
// Une recherche WebAssembly ne s'interrompt pas de l'extérieur : annuler, c'est tuer le Worker
// et en relancer un.

const IDLE_MS = 5 * 60 * 1000;
/** Sans recherche, donc instantané : jamais annulé, et n'annule rien. */
const INSTANT = new Set(['opening', 'replay']);

let worker = null;
let active = null;
let queue = [];
let idle = setTimeout(() => window.close(), IDLE_MS);

function start() {
  worker = new Worker('worker.js', { type: 'module' });
  worker.onmessage = ({ data }) => finish(data);
  worker.onerror = (event) => {
    worker.terminate();
    worker = null;
    finish({ ok: false, error: event.message || 'le moteur a planté' });
  };
}

function finish(reply) {
  const job = active;
  active = null;
  job?.respond(reply);
  pump();
}

function pump() {
  if (active || queue.length === 0) return;
  if (!worker) start();
  active = queue.shift();
  worker.postMessage(active.message);
}

/** Une nouvelle demande d'un onglet remplace la précédente du même onglet. */
function cancelTab(tab) {
  const cancelled = { ok: false, cancelled: true, error: 'remplacée par une demande plus récente' };
  const obsolete = (job) => job?.message.tab === tab && !INSTANT.has(job.message.type);
  for (const job of queue.filter(obsolete)) job.respond(cancelled);
  queue = queue.filter((job) => !obsolete(job));
  if (obsolete(active)) {
    worker.terminate();
    worker = null;
    const job = active;
    active = null;
    job.respond(cancelled);
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  // Les messages des onglets passent d'abord par le service worker, qui vérifie l'URL.
  if (message?.target !== 'offscreen' || sender.id !== chrome.runtime.id || sender.tab) return false;
  clearTimeout(idle);
  idle = setTimeout(() => window.close(), IDLE_MS);
  if (!INSTANT.has(message.type)) cancelTab(message.tab);
  if (message.type === 'cancel') return false;
  queue.push({ message, respond });
  pump();
  return true;
});
