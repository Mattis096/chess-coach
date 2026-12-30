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

/// Valeurs publiées pour le Chess960.
#[test]
fn chess960() {
    for (fen, expected) in [
        (
            "bqnb1rkr/pp3ppp/3ppn2/2p5/5P2/P2P4/NPP1P1PP/BQ1BNRKR w HFhf - 2 9",
            [21, 528, 12189, 326672, 8146062],
        ),
        (
            "2nnrbkr/p1qppppp/8/1ppb4/6PP/3PP3/PPP2P2/BQNNRBKR w HEhe - 1 9",
            [21, 807, 18002, 667366, 16253601],
        ),
        (
            "b1q1rrkb/pppppppp/3nn3/8/P7/1PPP4/4PPPP/BQNNRKRB w GE - 1 9",
            [20, 479, 10471, 273318, 6417013],
        ),
    ] {
        check(fen, &expected);
    }
}

/// Mêmes règles quand le départ est classique, quelle que soit l'écriture des droits.
#[test]
fn chess960_depart_classique() {
    let fen = "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w HAha - 0 1";
    check(fen, &[48, 2039, 97862, 4085603]);
}

/// Coup de roque au format UCI, puis position obtenue. `None` : le roque est illégal.
fn castle(fen: &str) -> Vec<(String, String)> {
    let pos = Position::from_fen(fen).unwrap();
    let castles = legal_moves(&pos).iter().copied().filter(|m| m.is_castle()).collect::<Vec<_>>();
    castles.iter().map(|&m| (m.to_string(), pos.make(m).to_fen())).collect()
}

#[test]
fn roques_de_chess960() {
    let one = |fen: &str, uci: &str, row: &str| {
        let after = format!("4k3/8/8/8/8/8/8/{row} b - - 1 1");
        assert_eq!(castle(fen), [(uci.to_string(), after)], "{fen}");
    };
    // Le roi et la tour échangent leurs cases.
    one("4k3/8/8/8/8/8/8/5KR1 w G - 0 1", "f1g1", "5RK1");
    // Le roi ne bouge pas, puis la tour ne bouge pas.
    one("4k3/8/8/8/8/8/8/6KR w H - 0 1", "g1h1", "5RK1");
    one("4k3/8/8/8/8/8/8/3RK3 w D - 0 1", "e1d1", "2KR4");
    // Grand roque vers la droite.
    one("4k3/8/8/8/8/8/8/RK6 w A - 0 1", "b1a1", "2KR4");

    // La tour cachait la dame : une fois roqué, le roi serait en échec.
    assert!(castle("4k3/8/8/8/8/8/8/qR3K2 w B - 0 1").is_empty());
    // Une pièce entre la tour et son arrivée, puis une case traversée attaquée.
    assert!(castle("4k3/8/8/8/8/8/8/RNK5 w A - 0 1").is_empty());
    assert!(castle("3rk3/8/8/8/8/8/8/1R3K2 w B - 0 1").is_empty());
    // La case b1 peut être attaquée : le roi n'y passe pas.
    assert_eq!(castle("1r2k3/8/8/8/8/8/8/R3K3 w A - 0 1").len(), 1);
    // Droits écrits à la façon classique : rien n'est supposé si les pièces ont bougé.
    assert!(castle("4k3/8/8/8/8/8/8/5KR1 w K - 0 1").is_empty());
}

#[test]
fn droits_de_chess960() {
    let rights = |fen: &str| {
        Position::from_fen(fen).map(|p| p.to_fen().split(' ').nth(2).unwrap().to_string())
    };
    let start = "qbnnrkbr/pppppppp/8/8/8/8/PPPPPPPP/QBNNRKBR w";
    assert_eq!(rights(&format!("{start} HEhe - 0 1")).unwrap(), "HEhe");
    assert_eq!(rights(&format!("{start} eEhH - 0 1")).unwrap(), "HEhe");
    // Pas de tour en a1 : droit sans objet. Deux tours du même côté, ou écritures mêlées : refus.
    assert_eq!(rights(&format!("{start} HAh - 0 1")).unwrap(), "Hh");
    for bad in ["HGhe", "HQ", "Kh", "I"] {
        assert!(rights(&format!("{start} {bad} - 0 1")).is_err(), "{bad}");
    }

    // Une tour prise ou partie, ou un roi qui bouge, éteint les droits.
    let pos = Position::from_fen("1r3kr1/8/8/8/8/8/8/1R3KR1 w GBgb - 0 1").unwrap();
    let after = |uci: &str| {
        let mv = *legal_moves(&pos).iter().find(|m| m.to_string() == uci).unwrap();
        pos.make(mv).to_fen().split(' ').nth(2).unwrap().to_string()
    };
    assert_eq!(after("b1b8"), "Gg");
    assert_eq!(after("b1b2"), "Ggb");
    assert_eq!(after("f1e2"), "gb");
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
        // Chess960 : la tour ou le roi peut arriver sur la case de l'autre, ou ne pas bouger.
        "2nnrbkr/p1qppppp/8/1ppb4/6PP/3PP3/PPP2P2/BQNNRBKR w HEhe - 1 9",
        "b1q1rrkb/pppppppp/3nn3/8/P7/1PPP4/4PPPP/BQNNRKRB w GE - 1 9",
        "1rk4r/pppppppp/8/8/8/8/PPPPPPPP/1R3KR1 w GBhb - 0 1",
    ] {
        walk(&Position::from_fen(fen).unwrap(), 2);
    }
}
