//! Parties du moteur contre lui-même, à nombre de nœuds fixe.
//!
//! Les étiquettes viennent uniquement de ce moteur : son score et le résultat de la partie.

use std::fs::OpenOptions;
use std::io::{BufWriter, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Instant;

use engine::search::MATE_BOUND;
use engine::{Evaluation, Game, Limits, Position, Searcher, legal_moves};

use crate::record::{Record, result_for};

pub struct Settings {
    pub output: String,
    pub positions: u64,
    pub threads: usize,
    pub nodes: u64,
    pub seed: u64,
    /// Force l'évaluation classique, pour la première génération.
    pub classical: bool,
}

/// Au-delà, la position est décidée et n'apprend plus rien au réseau.
const MAX_SCORE: i32 = 2_500;
/// Score et durée (en demi-coups) qui arrêtent une partie gagnée ou nulle.
const WIN: (i32, u32) = (1_800, 5);
const DRAW: (i32, u32) = (8, 12);
const DRAW_FROM_PLY: usize = 80;
const MAX_PLIES: usize = 400;

pub fn run(s: &Settings) -> std::io::Result<()> {
    let start = Instant::now();
    let (written, games) = (AtomicU64::new(0), AtomicU64::new(0));
    std::thread::scope(|scope| {
        for id in 0..s.threads {
            let (written, games) = (&written, &games);
            scope.spawn(move || worker(s, id, written, games));
        }
        scope.spawn(|| {
            let mut last = 0;
            while written.load(Ordering::Relaxed) < s.positions {
                std::thread::sleep(std::time::Duration::from_secs(1));
                let secs = start.elapsed().as_secs();
                if secs >= last + 60 {
                    last = secs;
                    report(&written, &games, start, s.positions);
                }
            }
        });
    });
    report(&written, &games, start, s.positions);
    Ok(())
}

fn report(written: &AtomicU64, games: &AtomicU64, start: Instant, goal: u64) {
    let (n, secs) = (written.load(Ordering::Relaxed), start.elapsed().as_secs_f64());
    let rate = n as f64 / secs;
    println!(
        "{n} positions, {} parties, {rate:.0} positions/s, reste {:.0} min",
        games.load(Ordering::Relaxed),
        goal.saturating_sub(n) as f64 / rate / 60.0
    );
}

fn worker(s: &Settings, id: usize, written: &AtomicU64, games: &AtomicU64) {
    let path = format!("{}-{id}.bin", s.output);
    // En ajout : relancer avec une autre graine complète les données existantes.
    let file = OpenOptions::new().create(true).append(true).open(&path).expect("fichier de sortie");
    let mut out = BufWriter::new(file);
    let mut evaluation = Evaluation::new();
    if s.classical {
        evaluation.use_nnue = false;
    }
    let mut searcher = Searcher::new(evaluation, 8, || 0.0);
    let mut rng = (s.seed << 8 | id as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
    let mut random = move |n: usize| {
        rng ^= rng << 13;
        rng ^= rng >> 7;
        rng ^= rng << 17;
        (rng >> 16) as usize % n
    };
    while written.load(Ordering::Relaxed) < s.positions {
        let Some(mut game) = opening(&mut random) else { continue };
        let records = play(&mut searcher, &mut game, s.nodes);
        for r in &records {
            out.write_all(&r.0).expect("écriture");
        }
        // Une partie entière à la fois : une interruption ne coupe jamais un enregistrement.
        out.flush().expect("écriture");
        written.fetch_add(records.len() as u64, Ordering::Relaxed);
        games.fetch_add(1, Ordering::Relaxed);
    }
}

/// 8 ou 9 coups au hasard, pour varier les positions et le camp au trait.
fn opening(random: &mut impl FnMut(usize) -> usize) -> Option<Game> {
    let mut game = Game::new(Position::startpos());
    for _ in 0..8 + random(2) {
        let moves = legal_moves(&game.pos);
        if moves.is_empty() {
            return None;
        }
        game.play(moves[random(moves.len())]);
    }
    (!legal_moves(&game.pos).is_empty()).then_some(game)
}

fn play(searcher: &mut Searcher<Evaluation>, game: &mut Game, nodes: u64) -> Vec<Record> {
    searcher.new_game();
    let limits = Limits { soft_nodes: nodes, nodes: nodes * 8, ..Limits::default() };
    let mut kept: Vec<(Position, i32)> = Vec::with_capacity(200);
    let (mut winning, mut level) = (0u32, 0u32);
    // Résultat pour les blancs : 0, 1 ou 2.
    let result = loop {
        let pos = game.pos;
        let white = pos.side() == engine::Color::White;
        if legal_moves(&pos).is_empty() {
            break if !pos.in_check() {
                1
            } else if white {
                0
            } else {
                2
            };
        }
        if pos.halfmove() >= 100
            || pos.insufficient_material()
            || game.repetitions() >= 3
            || game.keys.len() > MAX_PLIES
        {
            break 1;
        }
        let found = searcher.search(game, limits, &mut |_| {});
        let (Some(mv), Some(score)) = (found.best_move(), found.score()) else { break 1 };
        let for_white = if white { score } else { -score };
        if kept.is_empty() && game.keys.len() <= 11 && score.abs() > 700 {
            // Ouverture au hasard déjà perdue : la partie n'apprendrait rien.
            return Vec::new();
        }
        winning = if score.abs() >= WIN.0 { winning + 1 } else { 0 };
        level = if score.abs() <= DRAW.0 { level + 1 } else { 0 };
        if winning >= WIN.1 || score.abs() >= MATE_BOUND {
            break if for_white > 0 { 2 } else { 0 };
        }
        if level >= DRAW.1 && game.keys.len() >= DRAW_FROM_PLY {
            break 1;
        }
        // Positions calmes seulement : le réseau ne voit pas les échanges en cours, la
        // quiescence s'en charge.
        if !pos.in_check() && mv.is_quiet() && score.abs() <= MAX_SCORE {
            kept.push((pos, score));
        }
        game.play(mv);
    };
    kept.iter().map(|(p, score)| Record::new(p, *score, result_for(p.side(), result))).collect()
}
