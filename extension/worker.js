// Worker : charge le moteur WebAssembly et traite une demande à la fois.
import init, { Engine, opening, replay } from './moteur/moteur.js';

const HASH_MB = 32;
const ready = init().then(() => new Engine(HASH_MB));

/** Renvoie le JSON produit par le moteur. */
function handle(engine, { type, fen, fens, after, depth, history, move, moves, ms }) {
  switch (type) {
    case 'analyse':
      return engine.analyse(fen, history.join('\n'), depth, ms);
    case 'explain':
      return engine.explain(fen, history.join('\n'), move, ms);
    case 'judge':
      return engine.judge(fen, after, history.join('\n'), ms);
    case 'replay':
      return replay(moves);
    case 'opening':
      return opening(fens.join('\n'));
    default:
      return JSON.stringify({ ok: false, error: 'demande inconnue' });
  }
}

self.onmessage = async ({ data }) => {
  try {
    const engine = await ready;
    self.postMessage({ ...JSON.parse(handle(engine, data)), id: data.id });
  } catch (error) {
    self.postMessage({ ok: false, id: data.id, error: String(error?.message ?? error) });
  }
};
