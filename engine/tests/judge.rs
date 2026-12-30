//! Jugement des coups joués, pour l'alerte et le bilan.

use std::cell::Cell;

use engine::judge::{Class, Theme, Verdict, judge, path, win_chance};
use engine::{Evaluation, Game, Position, Searcher, legal_moves};

/// Horloge simulée : le moteur la consulte tous les 1 024 nœuds, et elle avance alors d'une demi-milliseconde.
/// Même recherche, donc même résultat, sur une machine rapide ou lente.
fn now_ms() -> f64 {
    thread_local!(static NOW: Cell<f64> = const { Cell::new(0.0) });
    NOW.set(NOW.get() + 0.5);
    NOW.get()
}

fn verdict(fen: &str, uci: &str) -> Verdict {
    let game = Game::from_fen(fen).unwrap();
    let mv = *legal_moves(&game.pos).iter().find(|m| m.to_string() == uci).unwrap();
    judge(&mut Searcher::new(Evaluation::new(), 8, now_ms), &game, mv, 300.0).unwrap()
}

#[test]
fn gaffes_reconnues() {
    // Laisse le mat du berger : g6 ou De7 paraient la menace.
    let v = verdict("r1bqk1nr/pppp1ppp/2n5/2b1p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 5 4", "g8f6");
    assert_eq!(v.class, Class::Blunder, "{v:?}");
    assert_eq!(v.reply_line[0].to_string(), "h5f7");
    assert!(v.loss > 0.4);
    // Donne la dame.
    let v = verdict("r1bqkbnr/pppp1ppp/2n5/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR w KQkq - 2 3", "h5h7");
    assert_eq!(v.class, Class::Blunder, "{v:?}");
    assert_eq!(v.reply_line[0].to_string(), "h8h7");
}

#[test]
fn causes_des_fautes() {
    for (fen, uci, theme) in [
        // Mat du berger laissé possible.
        (
            "r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3",
            "g8f6",
            Theme::MateAllowed,
        ),
        ("6k1/5ppp/8/8/8/8/8/K2R3R w - - 0 1", "h1g1", Theme::MateMissed),
        // La dame est prise aussitôt.
        ("r1bqkbnr/pppp1ppp/2n5/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR w KQkq - 2 3", "h5h7", Theme::Hanging),
        // Fourchette ratée : Cxc7+ gagnait la tour. À matériel égal, sinon rien n'est vraiment perdu.
        ("r3k2r/ppp2ppp/5n2/1N6/8/8/PPP2PPP/R3K2R w KQkq - 0 1", "a2a3", Theme::GainMissed),
    ] {
        let v = verdict(fen, uci);
        assert_eq!(v.theme, Some(theme), "{uci} dans {fen} : {v:?}");
    }
    assert_eq!(verdict(engine::START_FEN, "e2e4").theme, None);
}

#[test]
fn bons_coups_sans_alerte() {
    for (fen, uci) in [
        (engine::START_FEN, "e2e4"),
        (engine::START_FEN, "g1f3"),
        ("rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2", "g1f3"),
        // Le seul coup légal n'est jamais une faute.
        ("5r1k/8/8/8/8/7p/8/r5K1 w - - 0 1", "g1h2"),
    ] {
        assert_eq!(verdict(fen, uci).class, Class::Good, "{uci} dans {fen}");
    }
    // Perdre un pion avec une dame d'avance ne change pas l'issue.
    let v = verdict("6k1/8/8/8/4p3/8/3Q4/K7 w - - 0 1", "d2d8");
    assert_eq!(v.class, Class::Good, "{v:?}");
}

#[test]
fn mat_manque() {
    let v = verdict("6k1/5ppp/8/8/8/8/8/K2R3R w - - 0 1", "h1g1");
    assert_eq!(v.missed_mate, Some(1), "{v:?}");
    assert!(v.class >= Class::Inaccuracy);
    // Mater n'est pas manquer un mat, même par un autre chemin.
    let v = verdict("6k1/5ppp/8/8/8/8/8/K2R4 w - - 0 1", "d1d8");
    assert_eq!((v.class, v.missed_mate), (Class::Good, None));
    assert!(v.reply_line.is_empty());
}

#[test]
fn chemin_entre_deux_positions() {
    let start = Position::startpos();
    let mut game = Game::new(start);
    assert!(game.play_uci("e2e4"));
    let one = game.pos;
    assert!(game.play_uci("c7c5"));
    let two = game.pos;
    let names = |p: Option<Vec<engine::Move>>| {
        p.map(|l| l.iter().map(|m| m.to_string()).collect::<Vec<_>>())
    };
    assert_eq!(names(path(&start, &one)), Some(vec!["e2e4".into()]));
    assert_eq!(names(path(&start, &two)), Some(vec!["e2e4".into(), "c7c5".into()]));
    assert_eq!(names(path(&one, &two)), Some(vec!["c7c5".into()]));
    // Trop loin, à l'envers, ou sans rapport.
    assert!(game.play_uci("g1f3"));
    assert_eq!(path(&start, &game.pos), None);
    assert_eq!(path(&one, &start), None);
}

#[test]
fn chances_de_gain() {
    assert!((win_chance(0) - 0.5).abs() < 1e-9);
    assert!(win_chance(300) > 0.8 && win_chance(-300) < 0.2);
    assert!(win_chance(31_990) > 0.999);
}
