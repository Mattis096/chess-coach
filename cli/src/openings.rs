//! Positions de départ pour les matchs de test : quelques coups au hasard, puis filtrage par
//! le moteur lui-même. Aucun livre d'ouvertures externe.

use std::collections::HashSet;

use engine::{Evaluation, Game, Limits, Position, Searcher, legal_moves};

const PLIES: usize = 8;
/// Déséquilibre maximal accepté, en centipions.
const MAX_SCORE: i32 = 70;

pub fn run(count: usize, seed: u64) -> bool {
    let mut searcher = Searcher::new(Evaluation::new(), 16, crate::now_ms);
    let mut rng = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
    let mut random = move || {
        rng ^= rng << 13;
        rng ^= rng >> 7;
        rng ^= rng << 17;
        (rng >> 16) as usize
    };
    let mut seen = HashSet::new();
    while seen.len() < count {
        let mut game = Game::new(Position::startpos());
        for _ in 0..PLIES {
            let moves = legal_moves(&game.pos);
            if moves.is_empty() {
                break;
            }
            game.play(moves[random() % moves.len()]);
        }
        if legal_moves(&game.pos).is_empty() || game.pos.in_check() {
            continue;
        }
        let result = searcher.search(&game, Limits::depth(8), &mut |_| {});
        if result.score().is_none_or(|s| s.abs() > MAX_SCORE) || !seen.insert(game.pos.key()) {
            continue;
        }
        println!("{}", game.pos.to_fen());
    }
    true
}
