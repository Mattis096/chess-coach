//! Recherche : mats, tactiques simples, nulles, finales élémentaires, respect du temps.

use std::sync::OnceLock;
use std::time::Instant;

use engine::search::{MATE_BOUND, SearchResult, mate_in};
use engine::{Classical, Features, Game, Limits, Position, Searcher, legal_moves};

fn now_ms() -> f64 {
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now).elapsed().as_secs_f64() * 1000.0
}

fn searcher() -> Searcher<Classical> {
    Searcher::new(Classical::new(), 8, now_ms)
}

fn search(fen: &str, depth: i32) -> SearchResult {
    let game = Game::from_fen(fen).unwrap();
    searcher().search(&game, Limits::depth(depth), &mut |_| {})
}

/// Solveur exhaustif, sans élagage : le camp au trait mate-t-il en `n` coups au plus ?
fn can_force_mate(pos: &Position, n: i32) -> bool {
    legal_moves(pos).iter().any(|&mv| is_mated_in(&pos.make(mv), n - 1))
}

fn is_mated_in(pos: &Position, n: i32) -> bool {
    let replies = legal_moves(pos);
    if replies.is_empty() {
        return pos.in_check();
    }
    n > 0 && replies.iter().all(|&mv| can_force_mate(&pos.make(mv), n))
}

#[test]
fn mats_courts() {
    for (fen, n, depth) in [
        // Couloir.
        ("6k1/5ppp/8/8/8/8/8/K2R4 w - - 0 1", 1, 8),
        // Mat étouffé avec sacrifice de dame.
        ("5r1k/6pp/7N/3Q4/8/8/8/K7 w - - 0 1", 2, 8),
        // Problème de Morphy : un zugzwang, que le null move ne voit qu'avec sa vérification.
        ("kbK5/pp6/1P6/8/8/8/8/R7 w - - 0 1", 2, 14),
        // Deux tours en escalier.
        ("7k/8/8/8/8/8/R7/1R4K1 w - - 0 1", 2, 8),
        // Les noirs matent aussi.
        ("k2r4/8/8/8/8/8/5PPP/6K1 b - - 0 1", 1, 8),
    ] {
        let result = search(fen, depth);
        let score = result.score().unwrap();
        assert_eq!(mate_in(score), Some(n), "{fen} : {result:?}");
        // Vérité terrain : mat en n, mais pas en n - 1.
        let pos = Position::from_fen(fen).unwrap();
        assert!(can_force_mate(&pos, n));
        assert!(n == 1 || !can_force_mate(&pos, n - 1));
        assert!(is_mated_in(&pos.make(result.best_move().unwrap()), n - 1));
    }
}

#[test]
fn se_defendre_du_mat() {
    // Les noirs menacent Td1 mat : le coup choisi doit tenir au moins 3 coups.
    let fen = "3r2k1/5ppp/8/8/8/8/5PPP/6K1 w - - 0 1";
    let result = search(fen, 8);
    let after = Position::from_fen(fen).unwrap().make(result.best_move().unwrap());
    assert!(!can_force_mate(&after, 2), "{result:?}");
}

#[test]
fn tactiques_simples() {
    for (fen, best, gain) in [
        // Fourchette royale : cavalier en e7, dame gagnée.
        ("2q3k1/5ppp/8/3N4/8/8/5PPP/6K1 w - - 0 1", "d5e7", 250),
        // Enfilade : l'échec de tour gagne la dame derrière le roi.
        ("q3k3/8/8/8/8/8/5PPP/R5K1 w - - 0 1", "a1a8", 400),
        // Dame en prise, non défendue.
        ("6k1/5ppp/8/3q4/8/4N3/5PPP/6K1 w - - 0 1", "e3d5", 200),
        // Sous-promotion : la dame ferait pat, la tour gagne.
        ("8/5P1k/5K2/8/8/8/8/8 w - - 0 1", "f7f8r", 400),
    ] {
        let result = search(fen, 9);
        assert_eq!(result.best_move().unwrap().to_string(), best, "{fen} : {result:?}");
        assert!(result.score().unwrap() >= gain, "{fen} : {result:?}");
    }
}

#[test]
fn nulles() {
    // Échec perpétuel, seule ressource face à dame et tour.
    let result = search("6k1/6p1/5p2/7Q/8/8/qr4PP/6K1 w - - 0 1", 10);
    assert_eq!(result.score(), Some(0), "{result:?}");
    // Matériel insuffisant.
    assert_eq!(search("4k3/8/8/8/8/8/8/3NK3 w - - 0 1", 6).score(), Some(0));
    // Finale roi et pion : opposition tenue, nulle à profondeur suffisante.
    let result = search("4k3/8/4K3/4P3/8/8/8/8 b - - 0 1", 20);
    assert!(result.score().unwrap() < 0, "roi en 6e devant le pion : perdu, {result:?}");
    // Pat ou mat : aucun coup, aucune variante.
    assert!(search("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1", 3).lines.is_empty());
    assert!(search("7k/6Q1/6K1/8/8/8/8/8 b - - 0 1", 3).lines.is_empty());
}

/// Revenir une troisième fois à la même position est vu comme nul, pas la deuxième.
#[test]
fn repetition_dans_la_partie() {
    let mut game = Game::from_fen("6k1/8/8/8/8/8/1r6/K6Q w - - 0 1").unwrap();
    assert_eq!(game.repetitions(), 1);
    let mut game2 = Game::new(Position::startpos());
    for mv in ["g1f3", "g8f6", "f3g1", "f6g8", "g1f3", "g8f6", "f3g1", "f6g8"] {
        assert!(game2.play_uci(mv));
    }
    assert_eq!(game2.repetitions(), 3);
    assert!(!game.play_uci("a1a8"));
}

#[test]
fn regle_des_50_coups() {
    // Il reste un demi-coup avant la nulle : seul un mat ou une prise compte encore.
    let result = search("7k/8/8/8/8/8/R7/1R4K1 w - - 99 80", 6);
    assert_eq!(result.score(), Some(0), "{result:?}");
    let result = search("6k1/5ppp/8/8/8/8/8/K2R4 w - - 99 80", 6);
    assert_eq!(mate_in(result.score().unwrap()), Some(1), "le mat prime : {result:?}");
}

/// Le moteur doit mater seul depuis des finales élémentaires, sans tables.
#[test]
fn finales_elementaires() {
    for (fen, limit) in [
        ("8/8/8/4k3/8/8/8/3QK3 w - - 0 1", 20),
        ("8/8/8/4k3/8/8/8/3RK3 w - - 0 1", 40),
        ("8/8/8/3k4/8/8/8/2B1KB2 w - - 0 1", 50),
        ("8/8/4k3/8/8/4K3/4P3/8 w - - 0 1", 60),
    ] {
        let mut engine = searcher();
        let mut game = Game::from_fen(fen).unwrap();
        let mut plies = 0;
        while !legal_moves(&game.pos).is_empty() {
            assert!(plies < 2 * limit, "pas de mat en {limit} coups : {}", game.pos.to_fen());
            assert!(game.repetitions() < 3, "répétition : {}", game.pos.to_fen());
            let limits = Limits { nodes: 60_000, ..Limits::default() };
            game.play(engine.search(&game, limits, &mut |_| {}).best_move().unwrap());
            plies += 1;
        }
        assert!(game.pos.in_check(), "pat au lieu de mat : {}", game.pos.to_fen());
    }
}

/// Avec ou sans élagages, les résultats tactiques doivent rester les mêmes.
#[test]
fn elagages_sans_perte_de_mat() {
    for features in [Features::NONE, Features::ALL] {
        let mut engine = searcher();
        engine.features = features;
        let game = Game::from_fen("5r1k/6pp/7N/3Q4/8/8/8/K7 w - - 0 1").unwrap();
        let result = engine.search(&game, Limits::depth(7), &mut |_| {});
        assert!(result.score().unwrap() >= MATE_BOUND, "{features:?} : {result:?}");
    }
}

#[test]
fn plusieurs_variantes() {
    let game = Game::new(Position::startpos());
    let limits = Limits { multi_pv: 4, ..Limits::depth(7) };
    let result = searcher().search(&game, limits, &mut |_| {});
    assert_eq!(result.lines.len(), 4);
    let mut firsts: Vec<_> = result.lines.iter().map(|l| l.pv[0].to_string()).collect();
    firsts.sort();
    firsts.dedup();
    assert_eq!(firsts.len(), 4, "coups distincts");
    assert!(result.lines.is_sorted_by(|a, b| a.score >= b.score));
}

/// Toutes les variantes annoncées doivent être jouables.
#[test]
fn variantes_legales() {
    for fen in [
        "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
        "r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10",
        "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1",
    ] {
        let game = Game::from_fen(fen).unwrap();
        let mut engine = searcher();
        let mut lines = 0;
        let limits = Limits { multi_pv: 3, ..Limits::depth(9) };
        engine.search(&game, limits, &mut |info| {
            let mut pos = game.pos;
            for &mv in &info.line.pv {
                assert!(legal_moves(&pos).contains(&mv), "{mv} illégal dans {}", pos.to_fen());
                pos = pos.make(mv);
            }
            lines += 1;
        });
        assert_eq!(lines, 27);
    }
}

#[test]
fn respect_du_temps_et_des_noeuds() {
    let game =
        Game::from_fen("r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1")
            .unwrap();
    let start = now_ms();
    let result = searcher().search(&game, Limits::move_time(150.0), &mut |_| {});
    assert!(now_ms() - start < 400.0, "150 ms demandées, {:.0} prises", now_ms() - start);
    assert!(result.best_move().is_some());

    // Même arrêtée tout de suite, la recherche rend un coup légal.
    for nodes in [1, 5, 40, 300] {
        let limits = Limits { nodes, ..Limits::default() };
        let result = searcher().search(&game, limits, &mut |_| {});
        assert!(legal_moves(&game.pos).contains(&result.best_move().unwrap()));
    }
}
