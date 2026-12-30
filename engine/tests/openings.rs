//! Livre d'ouvertures : validité des données, noms, théorie et sortie du livre.

use engine::openings::{Report, book};
use engine::san::{Language, parse_san, to_san};
use engine::{Position, legal_moves};

fn positions(moves: &str) -> Vec<Position> {
    let mut all = vec![Position::startpos()];
    for san in moves.split_whitespace() {
        let pos = all.last().unwrap();
        all.push(pos.make(parse_san(pos, san).unwrap_or_else(|| panic!("{san} dans {moves}"))));
    }
    all
}

fn report(moves: &str) -> Report<'static> {
    book().report(&positions(moves))
}

fn name(moves: &str) -> &'static str {
    report(moves).opening.map_or("", |o| &o.name)
}

fn sans(pos: &Position, moves: &[engine::openings::Theory]) -> Vec<String> {
    moves.iter().map(|t| to_san(pos, t.mv, Language::English)).collect()
}

#[test]
fn livre_complet() {
    let all = book().openings();
    assert!(all.len() > 200);
    for o in all {
        assert!(!o.name.is_empty() && !o.idea.is_empty(), "{o:?}");
        assert!(o.idea.starts_with("Blancs : ") && o.idea.contains("Noirs : "), "{o:?}");
        assert!(o.idea.ends_with('.') && o.idea.chars().count() <= 260, "{o:?}");
        let code = o.code.as_bytes();
        assert!(code.len() == 3 && (b'A'..=b'E').contains(&code[0]), "{o:?}");
        assert!(code[1..].iter().all(u8::is_ascii_digit), "{o:?}");
    }
}

#[test]
fn noms_reconnus() {
    assert_eq!(name("e4"), "Ouverture du pion roi");
    assert_eq!(name("e4 e5 Nf3 Nc6 Bc4"), "Partie italienne");
    assert_eq!(name("e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6"), "Sicilienne, variante Najdorf");
    // Le nom reste après la sortie du livre, et le plus précis l'emporte.
    assert_eq!(name("d4 d5 c4 e6 h3 h6 a3 a6"), "Gambit dame refusé");
    assert_eq!(report("").opening.map(|o| &o.name), None);
}

#[test]
fn transpositions() {
    // Même position par un autre ordre de coups.
    assert_eq!(name("Nf3 Nf6 c4 g6 Nc3 Bg7 e4 d6 d4 O-O Be2"), "Est-indienne, variante classique");
    assert_eq!(name("c4 e6 Nc3 d5 d4 Nf6"), "Gambit dame refusé, trois cavaliers");
}

#[test]
fn coups_de_theorie() {
    let start = report("");
    assert!(start.in_book && start.exit.is_none());
    let first = sans(&Position::startpos(), &start.moves);
    assert_eq!(first[..2], ["e4", "d4"]);
    assert!(!first.contains(&"g4".to_string()), "le Grob est douteux : {first:?}");

    let line = "e4 e5 Nf3 Nc6";
    let r = report(line);
    let pos = *positions(line).last().unwrap();
    let moves = sans(&pos, &r.moves);
    for expected in ["Bb5", "Bc4", "d4", "Nc3", "c3"] {
        assert!(moves.contains(&expected.into()), "{moves:?}");
    }
    let italian = r.moves.iter().find(|t| to_san(&pos, t.mv, Language::English) == "Bc4").unwrap();
    assert_eq!(italian.name, Some("Partie italienne"));
}

#[test]
fn ouverture_douteuse_nommee_mais_pas_conseillee() {
    let r = report("e4 e5 Nf3 f6");
    assert_eq!(r.opening.unwrap().name, "Défense Damiano");
    assert!(r.opening.unwrap().doubtful && !r.in_book && r.moves.is_empty());
    let exit = r.exit.unwrap();
    assert_eq!(exit.played.to_string(), "f7f6");
    assert!(sans(&exit.before, &exit.theory).contains(&"Nc6".into()));
}

#[test]
fn sortie_du_livre() {
    let r = report("e4 e5 Nf3 Nc6 Bc4 Bc5 a4 Nf6 h3");
    assert!(!r.in_book && r.moves.is_empty());
    let exit = r.exit.unwrap();
    assert_eq!(to_san(&exit.before, exit.played, Language::French), "a4");
    assert_eq!(exit.before.fullmove(), 4);
    assert!(sans(&exit.before, &exit.theory).contains(&"c3".into()));
    // Position intermédiaire manquante : même résultat.
    let mut seen = positions("e4 e5 Nf3 Nc6 Bc4 Bc5 a4 Nf6 h3");
    seen.remove(7);
    seen.remove(3);
    let exit = book().report(&seen).exit.unwrap();
    assert_eq!(exit.played.to_string(), "a2a4");
    // Partie prise en route, hors du livre : rien à dire, et surtout rien d'inventé.
    let late = &positions("a4 a5 h4 h5 Ra3 Ra6")[3..];
    let r = book().report(late);
    assert!(r.opening.is_none() && r.exit.is_none() && !r.in_book);
    assert!(book().report(&[]).opening.is_none());
}

/// Tout coup conseillé est légal et mène à une position du livre.
#[test]
fn theorie_fermee() {
    let mut open = vec![Position::startpos()];
    let mut seen = std::collections::HashSet::new();
    while let Some(pos) = open.pop() {
        if !seen.insert(pos.key()) {
            continue;
        }
        for t in book().moves(&pos) {
            assert!(legal_moves(&pos).contains(&t.mv) && book().is_theory(&pos, t.mv));
            open.push(pos.make(t.mv));
        }
    }
    println!("{} positions atteignables", seen.len());
    assert!(seen.len() > 800);
}

/// Le moteur relit le livre : une suite mal recopiée perdrait du matériel ou l'avantage.
/// Long, donc à la demande : cargo test -p engine --test openings -- --ignored --nocapture
#[test]
#[ignore]
fn livre_sain_selon_le_moteur() {
    use engine::judge::judge;
    use engine::{Evaluation, Game, Searcher};
    use std::sync::OnceLock;
    use std::time::Instant;
    static START: OnceLock<Instant> = OnceLock::new();
    let clock = || START.get_or_init(Instant::now).elapsed().as_secs_f64() * 1000.0;

    let mut searcher = Searcher::new(Evaluation::new(), 64, clock);
    let mut open = vec![(Position::startpos(), String::new())];
    let mut seen = std::collections::HashSet::new();
    let (mut count, mut worst) = (0, 0.0f64);
    while let Some((pos, line)) = open.pop() {
        if !seen.insert(pos.key()) {
            continue;
        }
        for t in book().moves(&pos) {
            let line = format!("{line} {}", to_san(&pos, t.mv, Language::English));
            let mut v = judge(&mut searcher, &Game::new(pos), t.mv, 60.0).unwrap();
            // Une recherche courte se trompe parfois : confirmation plus longue.
            if v.loss > 0.12 {
                v = judge(&mut searcher, &Game::new(pos), t.mv, 1500.0).unwrap();
            }
            if v.loss > 0.12 {
                let best = to_san(&pos, v.best, Language::English);
                println!("{:.2} {line}  (mieux : {best}, {} → {})", v.loss, v.before, v.after);
            }
            count += 1;
            worst = worst.max(v.loss);
            open.push((pos.make(t.mv), line));
        }
    }
    println!("{count} coups relus, perte maximale {worst:.2}");
    assert!(worst < 0.25, "un coup du livre est une gaffe");
}

/// Chaque ligne à apprendre reste dans le livre du premier au dernier coup.
#[test]
fn lignes_a_apprendre() {
    let lines = engine::openings::lines();
    let healthy = book().openings().iter().filter(|o| !o.doubtful).count();
    assert!(lines.len() >= healthy, "{} lignes pour {healthy} ouvertures", lines.len());
    for line in &lines {
        let mut pos = Position::startpos();
        assert!(!line.moves.is_empty() && !line.idea.is_empty(), "{}", line.name);
        for &mv in &line.moves {
            assert!(book().is_theory(&pos, mv), "{mv} dans {}", line.name);
            pos = pos.make(mv);
        }
    }
}
