//! Explications : chaque motif sur une position faite pour lui, puis contrôle à grande échelle
//! que rien de faux n'est affirmé.

use std::cell::Cell;

use engine::explain::{Explanation, Kind, explain};
use engine::{Classical, Game, Limits, Position, Searcher, Square, legal_moves};

/// Horloge simulée : le moteur la consulte tous les 1 024 nœuds, et elle avance alors d'une demi-milliseconde.
/// Même recherche, donc même résultat, sur une machine rapide ou lente.
fn now_ms() -> f64 {
    thread_local!(static NOW: Cell<f64> = const { Cell::new(0.0) });
    NOW.set(NOW.get() + 0.5);
    NOW.get()
}

fn run(fen: &str, uci: &str) -> Explanation {
    let game = Game::from_fen(fen).unwrap();
    let mv = *legal_moves(&game.pos).iter().find(|m| m.to_string() == uci).unwrap();
    let mut searcher = Searcher::new(Classical::new(), 8, now_ms);
    explain(&mut searcher, &game, mv, 300.0).unwrap()
}

fn assert_reason(fen: &str, uci: &str, kind: Kind, words: &[&str]) {
    let e = run(fen, uci);
    let found = e.reasons.iter().find(|r| r.kind == kind);
    let reason = found.unwrap_or_else(|| panic!("{kind:?} absent, {uci} dans {fen} : {e:?}"));
    for w in words {
        assert!(reason.text.contains(w), "« {w} » absent de « {} »", reason.text);
    }
}

#[test]
fn motifs_reconnus() {
    assert_reason("6k1/5ppp/8/8/8/8/8/K2R4 w - - 0 1", "d1d8", Kind::Mate, &["échec et mat"]);
    assert_reason("7k/8/8/8/8/8/R7/1R4K1 w - - 0 1", "a2a7", Kind::Mate, &["mat en 2"]);
    assert_reason(
        "2q3k1/5ppp/8/3N4/8/8/5PPP/6K1 w - - 0 1",
        "d5e7",
        Kind::Fork,
        &["du cavalier", "le roi en g8", "la dame en c8"],
    );
    assert_reason(
        "6k1/5ppp/8/3r4/8/4N3/5PPP/6K1 w - - 0 1",
        "e3d5",
        Kind::Capture,
        &["la tour en d5", "non défendue"],
    );
    // La menace vient d'un null move : Td1 mat si on ne fait rien.
    assert_reason("3r2k1/5ppp/8/8/8/8/5PPP/6K1 w - - 0 1", "h2h3", Kind::Parry, &["mat", "Td1#"]);
    // La dame attaquée par un fou défendu s'échappe.
    assert_reason(
        "6k1/2p2ppp/3b4/8/5Q2/8/5PPP/6K1 w - - 0 1",
        "f4c4",
        Kind::Rescue,
        &["la dame en f4, attaquée", "le fou en d6"],
    );
    assert_reason(
        "r3k3/ppp2ppp/2n5/8/8/8/PPP2PPP/4KB2 w - - 0 1",
        "f1b5",
        Kind::Pin,
        &["le cavalier en c6 sur son roi"],
    );
}

#[test]
fn formulations_exactes() {
    // Mat en 1 : une seule raison. f7 est gardé par le roi, il n'est donc pas « non défendu ».
    let scholar = "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4";
    let e = run(scholar, "h5f7");
    assert_eq!(e.reasons.len(), 1, "{e:?}");
    // Le pion e6 est défendu par une tour clouée : pris sans reprise possible.
    let pinned = "4k3/4r3/4p3/8/2B5/8/8/K3R3 w - - 0 1";
    assert!(run(pinned, "c4e6").reasons.iter().all(|r| !r.text.contains("non défendu")));
    // Finale de pions : c'est une promotion, pas « 18 points ».
    let race = "8/5k2/8/3KPp2/5P2/8/8/8 w - - 0 60";
    assert_reason(race, "e5e6", Kind::MaterialGain, &["promotion"]);
}

#[test]
fn rien_a_dire_alors_on_le_dit() {
    for uci in ["e2e4", "g1f3", "a2a3"] {
        let e = run(engine::START_FEN, uci);
        assert!(e.reasons.is_empty(), "{uci} : {e:?}");
        assert!(e.alternative.is_some());
        assert!(!e.line.is_empty());
    }
}

#[test]
fn coup_illegal_refuse() {
    let game = Game::new(Position::startpos());
    let other = Game::from_fen("6k1/5ppp/8/8/8/8/8/K2R4 w - - 0 1").unwrap();
    let foreign = *legal_moves(&other.pos).iter().find(|m| m.to_string() == "d1d8").unwrap();
    let mut searcher = Searcher::new(Classical::new(), 1, now_ms);
    assert!(explain(&mut searcher, &game, foreign, 50.0).is_none());
}

/// Case citée après « en » dans une phrase.
fn squares(text: &str) -> Vec<Square> {
    text.split(|c: char| !c.is_ascii_alphanumeric()).filter_map(Square::parse).collect()
}

/// Parties semi-aléatoires : chaque affirmation vérifiable est recontrôlée par les règles seules.
#[test]
fn aucune_affirmation_fausse() {
    let mut searcher = Searcher::new(Classical::new(), 8, now_ms);
    let mut seed = 0xC0ACu64;
    let mut stated = 0;
    for round in 0..16 {
        let mut game = Game::new(Position::startpos());
        if round >= 14 {
            // Chess960, avec des roques possibles dès le départ.
            let fen = "1r3kr1/pppppppp/8/8/8/8/PPPPPPPP/1R3KR1 w GBgb - 0 1";
            game = Game::from_fen(fen).unwrap();
        }
        for ply in 0..70 {
            let moves = legal_moves(&game.pos);
            if moves.is_empty() {
                break;
            }
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            if ply < 6 || seed % 3 == 0 {
                game.play(moves[(seed >> 20) as usize % moves.len()]);
                continue;
            }
            let limits = Limits { nodes: 3000, ..Limits::default() };
            let best = searcher.search(&game, limits, &mut |_| {}).best_move().unwrap();
            let e = explain(&mut searcher, &game, best, 12.0).unwrap();
            let after = game.pos.make(best);
            let fen = game.pos.to_fen();
            for r in &e.reasons {
                stated += 1;
                let at = squares(&r.text);
                let context = format!("{best} dans {fen} : {}", r.text);
                match r.kind {
                    Kind::Mate if r.text.contains("échec et mat") => {
                        assert!(after.in_check() && legal_moves(&after).is_empty(), "{context}");
                    }
                    Kind::Evasion => assert!(game.pos.in_check(), "{context}"),
                    Kind::Capture if r.text.contains("non défendu") => {
                        assert!(best.is_capture(), "{context}");
                        let occ = after.occupied();
                        let guards = after.attackers_to(best.to(), occ) & after.us();
                        assert!(guards.is_empty(), "{context}");
                        assert!(
                            !legal_moves(&after).iter().any(|m| m.to() == best.to()),
                            "{context}"
                        );
                    }
                    Kind::Fork => {
                        assert!(at.len() >= 2, "{context}");
                        for sq in at {
                            let hits = after.attackers_to(sq, after.occupied());
                            assert!(hits.has(game.pos.landing(best)), "{context}");
                            assert_eq!(after.piece_on(sq).color(), Some(after.side()), "{context}");
                        }
                    }
                    Kind::Pin if r.text.contains("sur son roi") => {
                        assert!(after.pinned(after.side()).has(at[0]), "{context}");
                    }
                    Kind::Check => assert!(after.in_check(), "{context}"),
                    Kind::OnlyMove => assert_eq!(moves.len(), 1, "{context}"),
                    Kind::Promotion => assert!(best.promotion().is_some(), "{context}"),
                    _ => {}
                }
            }
            game.play(best);
        }
    }
    assert!(stated > 150, "échantillon trop petit : {stated}");
}
