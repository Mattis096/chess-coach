//! Recherche à profondeur fixe sur des positions variées.
//!
//! Le total de nœuds sert de signature : il ne change que si la recherche ou l'évaluation change.

use engine::{Evaluation, Game, Limits, Searcher};

pub const POSITIONS: [&str; 16] = [
    "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
    "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
    "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1",
    "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1",
    "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8",
    "r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10",
    "r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4",
    "rnbqkb1r/pp2pppp/3p1n2/8/3NP3/8/PPP2PPP/RNBQKB1R w KQkq - 1 5",
    "r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P1B2/2PBPN2/PP1N1PPP/R2QK2R w KQ - 4 8",
    "2rq1rk1/pb1nbppp/1p2pn2/3p4/2PP4/1PN1PN2/PB2BPPP/R2Q1RK1 b - - 0 12",
    "3r2k1/pp3ppp/2p2n2/4r3/4P3/2N2P2/PPP3PP/3RR1K1 w - - 0 20",
    "8/pp3pkp/2p3p1/3n4/3P4/P4N2/1P3PPP/6K1 w - - 0 28",
    "8/8/1p1k4/p1pP1p2/P1P2P1p/1P3K1P/8/8 w - - 0 45",
    "6k1/5ppp/8/8/3R4/5PK1/r5PP/8 b - - 3 38",
    "4r1k1/5pp1/7p/3Q4/8/6P1/q4PKP/3R4 b - - 1 33",
    "8/5k2/8/3KPp2/5P2/8/8/8 w - - 0 60",
];

pub fn run(depth: i32) -> bool {
    let mut searcher = Searcher::new(Evaluation::new(), 16, crate::now_ms);
    let (mut nodes, mut time) = (0, 0.0);
    for fen in POSITIONS {
        let game = Game::from_fen(fen).expect("FEN du bench valide");
        searcher.new_game();
        let result = searcher.search(&game, Limits::depth(depth), &mut |_| {});
        nodes += result.nodes;
        time += result.elapsed_ms;
        let best = result.best_move().map_or("-".into(), |m| m.to_string());
        println!("{:>10} nœuds  {best:<6} {:>6}  {fen}", result.nodes, result.score().unwrap_or(0));
    }
    println!(
        "\n{nodes} nodes {:.0} nps  (profondeur {depth}, {time:.0} ms)",
        nodes as f64 / time * 1000.0
    );
    true
}
