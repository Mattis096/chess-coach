//! Entraînement du réseau sur processeur : descente de gradient par lots, optimiseur Adam.
//!
//! Le réseau est petit et ses entrées creuses (32 actives sur 768 au plus) : pas besoin de
//! carte graphique.

use std::time::Instant;

use engine::eval::nnue::{HIDDEN, INPUTS, Network, QA, QB};

use crate::record::{MAX_PIECES, Record};

pub struct Settings {
    pub output: String,
    pub epochs: usize,
    pub threads: usize,
    pub batch: usize,
    pub rate: f32,
    /// Part du résultat de la partie dans la cible, le reste venant du score.
    pub result_weight: f32,
    pub seed: u64,
}

/// Bornes imposées par les entiers 16 bits : |poids de sortie| * QB ≤ 127.
const OUTPUT_LIMIT: f32 = 127.0 / QB as f32;
const FEATURE_LIMIT: f32 = 1.98;

const FEATURES: usize = INPUTS * HIDDEN;
const BIAS: usize = FEATURES;
const OUTPUT: usize = BIAS + HIDDEN;
const OUTPUT_BIAS: usize = OUTPUT + 2 * HIDDEN;
const TOTAL: usize = OUTPUT_BIAS + 1;

fn sigmoid(x: f32) -> f32 {
    1.0 / (1.0 + (-x).exp())
}

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    /// Uniforme sur [-1, 1].
    fn unit(&mut self) -> f32 {
        (self.next() >> 40) as f32 / (1u64 << 23) as f32 - 1.0
    }
}

/// Échelle qui relie le mieux les scores du moteur aux résultats : `sigmoid(score / k)`.
pub fn fit_scale(data: &[Record]) -> f32 {
    let sample: Vec<(f32, f32)> = data
        .iter()
        .step_by((data.len() / 400_000).max(1))
        .map(|r| (f32::from(r.score()), f32::from(r.result()) / 2.0))
        .collect();
    let loss = |k: f32| -> f32 {
        sample.iter().map(|&(s, r)| (sigmoid(s / k) - r).powi(2)).sum::<f32>() / sample.len() as f32
    };
    // Une seule vallée : recherche ternaire.
    let (mut low, mut high) = (50.0f32, 1200.0f32);
    for _ in 0..40 {
        let (a, b) = (low + (high - low) / 3.0, high - (high - low) / 3.0);
        if loss(a) < loss(b) { high = b } else { low = a }
    }
    (low + high) / 2.0
}

struct Target {
    scale: f32,
    result_weight: f32,
}

impl Target {
    fn of(&self, r: &Record) -> f32 {
        let score = sigmoid(f32::from(r.score()) / self.scale);
        let result = f32::from(r.result()) / 2.0;
        score + self.result_weight * (result - score)
    }
}

type Layer = [f32; HIDDEN];

fn layer(params: &[f32], at: usize) -> &Layer {
    params[at..at + HIDDEN].try_into().expect("taille de couche")
}

fn layer_mut(params: &mut [f32], at: usize) -> &mut Layer {
    (&mut params[at..at + HIDDEN]).try_into().expect("taille de couche")
}

fn accumulate(params: &[f32], inputs: &[u16]) -> Layer {
    let mut sum = *layer(params, BIAS);
    for &i in inputs {
        let row = layer(params, i as usize * HIDDEN);
        for k in 0..HIDDEN {
            sum[k] += row[k];
        }
    }
    sum
}

/// Sortie du réseau avant sigmoïde.
fn forward(params: &[f32], views: &[Layer; 2]) -> f32 {
    let mut out = params[OUTPUT_BIAS];
    for (v, view) in views.iter().enumerate() {
        let weights = layer(params, OUTPUT + v * HIDDEN);
        let mut lanes = [0.0f32; 8];
        for (x, w) in view.as_chunks::<8>().0.iter().zip(weights.as_chunks::<8>().0) {
            for k in 0..8 {
                let c = x[k].clamp(0.0, 1.0);
                lanes[k] += c * c * w[k];
            }
        }
        out += lanes.iter().sum::<f32>();
    }
    out
}

/// Ajoute au gradient la contribution d'une position. Renvoie son erreur quadratique.
fn backward(params: &[f32], grad: &mut [f32], record: &Record, target: &Target) -> f32 {
    let mut inputs = [[0u16; MAX_PIECES]; 2];
    let [ours, theirs] = &mut inputs;
    let n = record.inputs(ours, theirs);
    let views = [accumulate(params, &inputs[0][..n]), accumulate(params, &inputs[1][..n])];
    let predicted = sigmoid(forward(params, &views));
    let error = predicted - target.of(record);
    let slope = 2.0 * error * predicted * (1.0 - predicted);

    grad[OUTPUT_BIAS] += slope;
    for (v, view) in views.iter().enumerate() {
        let weights = layer(params, OUTPUT + v * HIDDEN);
        let mut below = [0.0f32; HIDDEN];
        let out = layer_mut(grad, OUTPUT + v * HIDDEN);
        for k in 0..HIDDEN {
            let c = view[k].clamp(0.0, 1.0);
            out[k] += slope * c * c;
            // Dérivée de clamp(x)² : nulle hors de ]0, 1[.
            let inside = if view[k] > 0.0 && view[k] < 1.0 { 2.0 * c } else { 0.0 };
            below[k] = slope * weights[k] * inside;
        }
        for &i in &inputs[v][..n] {
            let row = layer_mut(grad, i as usize * HIDDEN);
            for k in 0..HIDDEN {
                row[k] += below[k];
            }
        }
        let bias = layer_mut(grad, BIAS);
        for k in 0..HIDDEN {
            bias[k] += below[k];
        }
    }
    error * error
}

fn evaluate(params: &[f32], data: &[Record], target: &Target, threads: usize) -> f32 {
    let total: f32 = std::thread::scope(|scope| {
        let workers: Vec<_> = data
            .chunks(data.len().div_ceil(threads))
            .map(|part| {
                scope.spawn(move || {
                    let mut inputs = [[0u16; MAX_PIECES]; 2];
                    part.iter()
                        .map(|r| {
                            let [ours, theirs] = &mut inputs;
                            let n = r.inputs(ours, theirs);
                            let views = [
                                accumulate(params, &inputs[0][..n]),
                                accumulate(params, &inputs[1][..n]),
                            ];
                            (sigmoid(forward(params, &views)) - target.of(r)).powi(2)
                        })
                        .sum::<f32>()
                })
            })
            .collect();
        workers.into_iter().map(|w| w.join().expect("fil de validation")).sum()
    });
    total / data.len() as f32
}

fn initial(rng: &mut Rng) -> Vec<f32> {
    let mut params = vec![0.0; TOTAL];
    for p in &mut params[..FEATURES] {
        *p = rng.unit() * 0.08;
    }
    for p in &mut params[BIAS..OUTPUT] {
        *p = 0.25 + rng.unit() * 0.1;
    }
    for p in &mut params[OUTPUT..OUTPUT_BIAS] {
        *p = rng.unit() * 0.1;
    }
    params
}

pub fn run(data: &[Record], s: &Settings) -> std::io::Result<()> {
    let scale = fit_scale(data);
    let target = Target { scale, result_weight: s.result_weight };
    // La fin des données sert de validation : des parties entières jamais vues à l'entraînement.
    let held = (data.len() / 50).min(400_000);
    let (train, valid) = data.split_at(data.len() - held);
    println!(
        "{} positions, {} de validation, échelle {scale:.0} centipions",
        train.len(),
        valid.len()
    );

    let mut rng = Rng(s.seed);
    let mut params = initial(&mut rng);
    let (mut first, mut second) = (vec![0.0f32; TOTAL], vec![0.0f32; TOTAL]);
    let mut grads = vec![vec![0.0f32; TOTAL]; s.threads];
    let mut order: Vec<u32> = (0..train.len() as u32).collect();
    let steps = train.len() / s.batch * s.epochs;
    let mut step = 0;
    let start = Instant::now();

    for epoch in 1..=s.epochs {
        for i in (1..order.len()).rev() {
            order.swap(i, (rng.next() % (i as u64 + 1)) as usize);
        }
        let mut seen_loss = 0.0f64;
        let mut seen = 0usize;
        for batch in order.chunks_exact(s.batch) {
            step += 1;
            let loss: f32 = std::thread::scope(|scope| {
                let (params, target) = (&params, &target);
                let workers: Vec<_> = batch
                    .chunks(s.batch.div_ceil(s.threads))
                    .zip(&mut grads)
                    .map(|(part, grad)| {
                        scope.spawn(move || {
                            grad.fill(0.0);
                            part.iter()
                                .map(|&i| backward(params, grad, &train[i as usize], target))
                                .sum::<f32>()
                        })
                    })
                    .collect();
                workers.into_iter().map(|w| w.join().expect("fil d'entraînement")).sum()
            });
            seen_loss += f64::from(loss);
            seen += batch.len();

            // Cosinus : gros pas au début, réglage fin à la fin.
            let progress = step as f32 / steps as f32;
            let rate =
                s.rate * (0.005 + 0.995 * 0.5 * (1.0 + (std::f32::consts::PI * progress).cos()));
            adam(&mut params, &mut first, &mut second, &grads, s.batch as f32, rate, step);
        }
        let valid_loss = evaluate(&params, valid, &target, s.threads);
        println!(
            "époque {epoch:>2}  entraînement {:.6}  validation {valid_loss:.6}  {:.2} M positions/s",
            seen_loss / seen as f64,
            (epoch * seen) as f64 / start.elapsed().as_secs_f64() / 1e6
        );
        std::fs::write(&s.output, quantize(&params, scale))?;
    }
    check_quantization(&params, &quantize(&params, scale), valid, scale);
    println!("réseau écrit dans {}", s.output);
    Ok(())
}

fn adam(
    params: &mut [f32],
    first: &mut [f32],
    second: &mut [f32],
    grads: &[Vec<f32>],
    batch: f32,
    rate: f32,
    step: i32,
) {
    const B1: f32 = 0.9;
    const B2: f32 = 0.999;
    let correction = (1.0 - B2.powi(step)).sqrt() / (1.0 - B1.powi(step));
    let rate = rate * correction;
    for i in 0..TOTAL {
        let g = grads.iter().map(|g| g[i]).sum::<f32>() / batch;
        first[i] = B1 * first[i] + (1.0 - B1) * g;
        second[i] = B2 * second[i] + (1.0 - B2) * g * g;
        let limit = if i < OUTPUT { FEATURE_LIMIT } else { OUTPUT_LIMIT };
        let next = params[i] - rate * first[i] / (second[i].sqrt() + 1e-8);
        params[i] = if i == OUTPUT_BIAS { next } else { next.clamp(-limit, limit) };
    }
}

fn quantize(params: &[f32], scale: f32) -> Vec<u8> {
    let round = |x: f32, q: i32| (x * q as f32).round() as i16;
    let weights: Vec<i16> = params[..OUTPUT]
        .iter()
        .map(|&p| round(p, QA))
        .chain(params[OUTPUT..OUTPUT_BIAS].iter().map(|&p| round(p, QB)))
        .collect();
    let bias = (params[OUTPUT_BIAS] * (QA * QB) as f32).round() as i32;
    Network::serialize(scale.round() as i32, &weights, bias)
}

/// Compare le réseau entier au réseau flottant sur des positions réelles.
fn check_quantization(params: &[f32], bytes: &[u8], data: &[Record], scale: f32) {
    let network = Network::parse(bytes).expect("réseau relu");
    let mut inputs = [[0u16; MAX_PIECES]; 2];
    let mut worst = 0.0f32;
    let mut total = 0.0f32;
    let sample: Vec<&Record> = data.iter().step_by((data.len() / 20_000).max(1)).collect();
    for r in &sample {
        let [ours, theirs] = &mut inputs;
        let n = r.inputs(ours, theirs);
        let views = [accumulate(params, &inputs[0][..n]), accumulate(params, &inputs[1][..n])];
        let float = forward(params, &views) * scale;
        let integer = network.evaluate_inputs(&inputs[0][..n], &inputs[1][..n]) as f32;
        worst = worst.max((float - integer).abs());
        total += (float - integer).abs();
    }
    println!(
        "quantification : écart moyen {:.1} centipions, maximal {worst:.1}",
        total / sample.len() as f32
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use engine::Position;

    fn sample() -> Vec<Record> {
        ["r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", engine::START_FEN]
            .iter()
            .map(|f| Record::new(&Position::from_fen(f).unwrap(), 120, 2))
            .collect()
    }

    /// Le gradient analytique doit coller aux différences finies.
    #[test]
    fn gradient_exact() {
        let params = initial(&mut Rng(7));
        let target = Target { scale: 400.0, result_weight: 0.3 };
        for record in sample() {
            let mut grad = vec![0.0; TOTAL];
            backward(&params, &mut grad, &record, &target);
            let loss = |p: &[f32]| f64::from(evaluate(p, &[record], &target, 1));
            // Une vingtaine de paramètres au gradient notable, dans chaque couche.
            for (from, to) in [(0, FEATURES), (BIAS, OUTPUT), (OUTPUT, TOTAL)] {
                let mut largest: Vec<usize> = (from..to).collect();
                largest.sort_by(|&a, &b| grad[b].abs().total_cmp(&grad[a].abs()));
                for &i in &largest[..12] {
                    // Assez petit pour ne pas franchir les points anguleux de `clamp`.
                    let step = 1e-3;
                    let mut moved = params.clone();
                    moved[i] = params[i] + step;
                    let up = loss(&moved);
                    moved[i] = params[i] - step;
                    let numeric = ((up - loss(&moved)) / f64::from(2.0 * step)) as f32;
                    let gap = (numeric - grad[i]).abs() / grad[i].abs().max(1e-4);
                    assert!(gap < 0.05, "paramètre {i} : {numeric} contre {}", grad[i]);
                }
            }
        }
    }

    /// Les entrées de l'entraîneur sont celles du moteur : même score des deux côtés.
    #[test]
    fn memes_entrees_que_le_moteur() {
        use engine::{Evaluator, eval::nnue::Nnue};
        let mut params = initial(&mut Rng(3));
        params[OUTPUT_BIAS] = 0.01;
        let bytes = quantize(&params, 400.0);
        let network = Network::parse(&bytes).unwrap();
        let mut engine = Nnue::new(Network::parse(&bytes).unwrap());
        for fen in [
            "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
            "rnbqkb1r/pp2pppp/3p1n2/8/3NP3/8/PPP2PPP/RNBQKB1R b KQkq - 1 5",
            "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 b - - 0 1",
        ] {
            let pos = Position::from_fen(fen).unwrap();
            let mut inputs = [[0u16; MAX_PIECES]; 2];
            let [ours, theirs] = &mut inputs;
            let n = Record::new(&pos, 0, 1).inputs(ours, theirs);
            engine.reset(&pos);
            let expected = engine.evaluate(&pos);
            assert_eq!(
                network.evaluate_inputs(&inputs[0][..n], &inputs[1][..n]),
                expected,
                "{fen}"
            );
        }
    }
}
