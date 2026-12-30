// Worker : charge le moteur WebAssembly et traite une recherche à la fois.
//
// Une recherche occupe tout le fil : aucun message n'est lu avant sa fin. L'arrêt passe donc par
// une case de mémoire partagée, que le moteur consulte toutes les 1 024 positions.
import init, { Engine, setHooks } from './moteur/moteur.js';

const HASH_MB = 32;
/** Pas de nouvelles du calcul plus souvent que ça. */
const PROGRESS_MS = 120;
let stopFlag = null;
let active = null;
let lastProgress = 0;

const hooks = {
  stopped: () => stopFlag !== null && Atomics.load(stopFlag, 0) === 1,
  progress(json) {
    if (active?.type !== 'analyse' || performance.now() - lastProgress < PROGRESS_MS) return;
    lastProgress = performance.now();
    self.postMessage({ progress: JSON.parse(json), id: active.id });
  },
};

const ready = init().then(() => {
  setHooks(hooks);
  return new Engine(HASH_MB);
});

/** Renvoie le JSON produit par le moteur. */
function handle(engine, { type, fen, after, depth, history, move, count, ms }) {
  const seen = history.join('\n');
  switch (type) {
    case 'analyse':
      return engine.analyse(fen, seen, depth, ms);
    case 'others':
      return engine.others(fen, seen, move, count, depth, ms);
    case 'explain':
      return engine.explain(fen, seen, move, ms);
    case 'judge':
      return move ? engine.judgeMove(fen, move, seen, ms) : engine.judge(fen, after, seen, ms);
    default:
      return JSON.stringify({ ok: false, error: 'demande inconnue' });
  }
}

self.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    if (data.shared) stopFlag = new Int32Array(data.shared);
    return;
  }
  try {
    const engine = await ready;
    active = data;
    lastProgress = performance.now();
    self.postMessage({ ...JSON.parse(handle(engine, data)), id: data.id });
  } catch (error) {
    self.postMessage({ ok: false, id: data.id, error: String(error?.message ?? error) });
  } finally {
    active = null;
  }
};
