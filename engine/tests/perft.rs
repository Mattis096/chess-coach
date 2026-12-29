//! Perft de référence, plus des cas ciblés sur les règles piégeuses.

use engine::{Position, legal_moves, perft};

fn check(fen: &str, expected: &[u64]) {
    let pos = Position::from_fen(fen).unwrap();
    for (i, &nodes) in expected.iter().enumerate() {
        assert_eq!(perft(&pos, i as u32 + 1), nodes, "{fen}, profondeur {}", i + 1);
    }
}

#[test]
fn position_de_depart() {
    check(engine::START_FEN, &[20, 400, 8902, 197281, 4865609]);
}

#[test]
fn kiwipete() {
    check(
        "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
        &[48, 2039, 97862, 4085603],
    );
}

#[test]
fn finale_en_passant_cloue() {
    check("8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", &[14, 191, 2812, 43238, 674624]);
}

#[test]
fn promotions_et_echecs() {
    check(
        "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1",
        &[6, 264, 9467, 422333],
    );
}

#[test]
fn promotion_avec_capture() {
    check("rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8", &[44, 1486, 62379, 2103487]);
}

/// Parcourt l'arbre et vérifie, à chaque nœud, clés incrémentales, FEN et symétrie des règles.
fn walk(pos: &Position, depth: u32) {
    assert_eq!((pos.key(), pos.pawn_key()), pos.compute_keys(), "{}", pos.to_fen());
    let reread = Position::from_fen(&pos.to_fen()).unwrap();
    assert_eq!(reread.key(), pos.key(), "{}", pos.to_fen());
    assert_eq!(reread.checkers(), pos.checkers());
    assert_eq!(reread.to_fen(), pos.to_fen());

    let all = legal_moves(pos);
    let tactical = engine::movegen::tactical_moves(pos);
    let expected = all
        .iter()
        .filter(|m| match m.promotion() {
            Some(p) => p == engine::PieceType::Queen,
            None => m.is_capture(),
        })
        .count();
    assert_eq!(tactical.len(), expected, "{}", pos.to_fen());
    assert!(tactical.iter().all(|m| all.contains(m)));

    if depth > 0 {
        for &mv in all.iter() {
            assert_eq!(pos.gives_check(mv), pos.make(mv).in_check(), "{mv} : {}", pos.to_fen());
            walk(&pos.make(mv), depth - 1);
        }
    }
}

#[test]
fn coherence_incrementale() {
    walk(&Position::startpos(), 3);
    for fen in [
        "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
        "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1",
        "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1",
    ] {
        walk(&Position::from_fen(fen).unwrap(), 2);
    }
}
