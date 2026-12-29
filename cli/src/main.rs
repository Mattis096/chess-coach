//! Interface en ligne de commande du moteur. Sans argument : mode UCI.

mod bench;
mod openings;
mod uci;

use std::sync::OnceLock;
use std::time::Instant;

use engine::{Position, START_FEN, legal_moves, perft};

/// Horloge du moteur, en millisecondes depuis le démarrage.
pub fn now_ms() -> f64 {
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now).elapsed().as_secs_f64() * 1000.0
}

const HELP: &str = "\
chess-coach [commande]

  uci                          mode UCI (par défaut)
  perft <profondeur> [fen]     nombre de feuilles, avec le détail par coup
  perft-suite                  positions de référence, avec contrôle des résultats
  bench [profondeur]           nombre de nœuds (signature) et vitesse mesurée
  ouvertures <nombre> [graine] positions de départ équilibrées, une par ligne (EPD)";

/// Position, puis nœuds attendus aux profondeurs 1, 2, 3…
const PERFT_SUITE: [(&str, &[u64]); 5] = [
    (START_FEN, &[20, 400, 8902, 197281, 4865609]),
    (
        "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
        &[48, 2039, 97862, 4085603],
    ),
    ("8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", &[14, 191, 2812, 43238, 674624]),
    ("r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1", &[6, 264, 9467, 422333]),
    ("rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8", &[44, 1486, 62379, 2103487]),
];

fn main() {
    now_ms();
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let ok = match args.as_slice() {
        [] | ["uci"] => {
            uci::run();
            true
        }
        ["perft", depth, fen @ ..] => run_perft(depth, &fen.join(" ")),
        ["perft-suite"] => run_perft_suite(),
        ["bench"] => bench::run(12),
        ["bench", depth] => depth.parse().is_ok_and(bench::run),
        ["ouvertures", count] => count.parse().is_ok_and(|n| openings::run(n, 1)),
        ["ouvertures", count, seed] => {
            count.parse().is_ok_and(|n| seed.parse().is_ok_and(|s| openings::run(n, s)))
        }
        _ => false,
    };
    if !ok {
        eprintln!("{HELP}");
        std::process::exit(1);
    }
}

fn run_perft(depth: &str, fen: &str) -> bool {
    let Ok(depth @ 1..) = depth.parse::<u32>() else { return false };
    let pos = match Position::from_fen(if fen.is_empty() { START_FEN } else { fen }) {
        Ok(p) => p,
        Err(e) => {
            eprintln!("FEN invalide : {e}");
            return false;
        }
    };
    let start = now_ms();
    let mut total = 0;
    for &mv in legal_moves(&pos).iter() {
        let nodes = perft(&pos.make(mv), depth - 1);
        total += nodes;
        println!("{mv}: {nodes}");
    }
    println!("\nTotal : {total} en {:.0} ms", now_ms() - start);
    true
}

fn run_perft_suite() -> bool {
    let start = now_ms();
    let mut total = 0;
    let mut errors = 0;
    for (fen, expected) in PERFT_SUITE {
        let pos = Position::from_fen(fen).expect("FEN de référence valide");
        println!("{fen}");
        for (i, &want) in expected.iter().enumerate() {
            let got = perft(&pos, i as u32 + 1);
            total += got;
            errors += usize::from(got != want);
            let status = if got == want { "ok".into() } else { format!("ERREUR, attendu {want}") };
            println!("  {} : {got:>8}  {status}", i + 1);
        }
    }
    println!("\n{total} feuilles en {:.0} ms, {errors} erreur(s)", now_ms() - start);
    errors == 0
}
