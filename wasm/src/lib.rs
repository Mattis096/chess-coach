//! Bindings WebAssembly. Échanges en JSON : des chaînes simples, faciles à valider côté page.

use std::cell::RefCell;

use engine::explain::explain;
use engine::judge::{judge, path, win_chance};
use engine::openings::{Theory, book, lines as book_lines};
use engine::san::{Language, line_to_san, parse_san, to_san};
use engine::search::{Line, mate_in};
use engine::see::see;
use engine::threats::threats as find_threats;
use engine::{Color, Evaluation, Game, Limits, Move, PieceType, Position, Searcher, legal_moves};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = performance, js_name = now)]
    fn performance_now() -> f64;

    /// Liens avec le Worker : `{ stopped(): boolean, progress(json: string): void }`.
    pub type Hooks;
    #[wasm_bindgen(method)]
    fn stopped(this: &Hooks) -> bool;
    #[wasm_bindgen(method)]
    fn progress(this: &Hooks, json: &str);
}

thread_local! {
    static HOOKS: RefCell<Option<Hooks>> = const { RefCell::new(None) };
}

/// Branche l'arrêt et le suivi des recherches. Sans cet appel, elles vont jusqu'au bout.
#[wasm_bindgen(js_name = setHooks)]
pub fn set_hooks(hooks: Hooks) {
    HOOKS.with(|slot| *slot.borrow_mut() = Some(hooks));
}

fn interrupted() -> bool {
    HOOKS.with(|slot| slot.borrow().as_ref().is_some_and(Hooks::stopped))
}

fn report(json: &str) {
    HOOKS.with(|slot| {
        if let Some(hooks) = &*slot.borrow() {
            hooks.progress(json);
        }
    });
}

fn clock() -> f64 {
    performance_now()
}

const MIN_MS: f64 = 50.0;
const MAX_MS: f64 = 30_000.0;
const MAX_DEPTH: i32 = 40;

#[wasm_bindgen]
pub struct Engine {
    searcher: Searcher<Evaluation>,
}

#[wasm_bindgen]
impl Engine {
    #[wasm_bindgen(constructor)]
    pub fn new(hash_mb: usize) -> Engine {
        let mut searcher = Searcher::new(Evaluation::new(), hash_mb.clamp(1, 256), clock);
        searcher.interrupt = Some(interrupted);
        Engine { searcher }
    }

    /// Meilleur coup à `depth` demi-coups. `ms` n'est qu'un garde-fou : s'il est atteint, la
    /// profondeur renvoyée est plus faible que demandé. `history` : FEN déjà vus dans la partie,
    /// un par ligne (répétitions). Chaque profondeur terminée est annoncée par `Hooks::progress`,
    /// au même format que la réponse.
    pub fn analyse(&mut self, fen: &str, history: &str, depth: i32, ms: f64) -> String {
        let game = match read_game(fen, history) {
            Ok(g) => g,
            Err(e) => return error(&e),
        };
        if legal_moves(&game.pos).is_empty() {
            return format!("{{\"ok\":true,\"fin\":{}}}", fin(&game.pos));
        }
        let limits = Limits { depth: depth.clamp(1, MAX_DEPTH), ..Limits::move_time(budget(ms)) };
        let result = self.searcher.search(&game, limits, &mut |info| {
            report(&analysis(&game.pos, info.line, info.nodes, info.elapsed_ms));
        });
        match result.lines.first() {
            Some(line) => analysis(&game.pos, line, result.nodes, result.elapsed_ms),
            None => error("aucun coup trouvé"),
        }
    }

    /// Les `count` meilleurs coups après `best`, déjà trouvé par `analyse`. Le meilleur garde ainsi
    /// toute sa recherche, et ne peut pas changer ici.
    pub fn others(
        &mut self,
        fen: &str,
        history: &str,
        best: &str,
        count: usize,
        depth: i32,
        ms: f64,
    ) -> String {
        let game = match read_game(fen, history) {
            Ok(g) => g,
            Err(e) => return error(&e),
        };
        let moves = legal_moves(&game.pos);
        let Some(&best) = moves.iter().find(|m| m.to_string() == best) else {
            return error("coup illégal");
        };
        if moves.len() == 1 {
            return "{\"ok\":true,\"lines\":[]}".into();
        }
        let limits = Limits {
            depth: depth.clamp(1, MAX_DEPTH),
            multi_pv: count.clamp(1, 4),
            ..Limits::move_time(budget(ms))
        };
        self.searcher.avoid = Some(best);
        let result = self.searcher.search(&game, limits, &mut |_| {});
        self.searcher.avoid = None;
        let lines: Vec<String> = result
            .lines
            .iter()
            .map(|line| analysis(&game.pos, line, result.nodes, result.elapsed_ms))
            .collect();
        format!("{{\"ok\":true,\"lines\":[{}]}}", lines.join(","))
    }

    /// Raisons d'un coup, tirées de la recherche et des motifs.
    pub fn explain(&mut self, fen: &str, history: &str, uci: &str, ms: f64) -> String {
        let game = match read_game(fen, history) {
            Ok(g) => g,
            Err(e) => return error(&e),
        };
        let found = legal_moves(&game.pos).iter().copied().find(|m| m.to_string() == uci);
        let mv: Move = match found {
            Some(m) => m,
            None => return error("coup illégal"),
        };
        let Some(e) = explain(&mut self.searcher, &game, mv, budget(ms)) else {
            return error("coup illégal");
        };
        let reasons: Vec<String> = e
            .reasons
            .iter()
            .map(|r| format!("{{\"kind\":{},\"text\":{}}}", quote(r.kind.code()), quote(&r.text)))
            .collect();
        let alternative = match &e.alternative {
            Some((san, s)) => format!("{{\"san\":{},\"score\":{}}}", quote(san), score(*s)),
            None => "null".into(),
        };
        format!(
            "{{\"ok\":true,\"reasons\":[{}],\"score\":{},\"depth\":{},\"line\":{},\"alternative\":{alternative}}}",
            reasons.join(","),
            score(e.score),
            e.depth,
            list(&e.line),
        )
    }

    /// Juge le coup qui mène de `before` à `after` (un ou deux demi-coups plus tard).
    pub fn judge(&mut self, before: &str, after: &str, history: &str, ms: f64) -> String {
        let (game, target) = match (read_game(before, history), Position::from_fen(after)) {
            (Ok(g), Ok(t)) => (g, t),
            (Err(e), _) => return error(&e),
            (_, Err(e)) => return error(&format!("position refusée : {e}")),
        };
        let Some(moves) = path(&game.pos, &target) else {
            return error("aucun coup ne relie ces positions");
        };
        self.verdict(&game, moves[0], &target, ms)
    }

    /// Juge un coup donné en notation UCI, sans qu'il ait été joué dans la partie.
    #[wasm_bindgen(js_name = judgeMove)]
    pub fn judge_move(&mut self, before: &str, uci: &str, history: &str, ms: f64) -> String {
        let game = match read_game(before, history) {
            Ok(g) => g,
            Err(e) => return error(&e),
        };
        let found = legal_moves(&game.pos).iter().copied().find(|m| m.to_string() == uci);
        match found {
            Some(mv) => self.verdict(&game, mv, &game.pos.make(mv), ms),
            None => error("coup illégal"),
        }
    }
}

impl Engine {
    /// `target` : dernière position connue après le coup, pour signaler une fin de partie.
    fn verdict(&mut self, game: &Game, mv: Move, target: &Position, ms: f64) -> String {
        if book().is_theory(&game.pos, mv) {
            // Un coup du livre n'est pas une faute, même si une recherche courte le boude.
            return format!(
                "{{\"ok\":true,\"class\":\"theorie\",\"loss\":0,\"played\":{},\"playedSan\":{},\"next\":{},\"fin\":{}}}",
                quote(&mv.to_string()),
                quote(&to_san(&game.pos, mv, Language::French)),
                quote(&game.pos.make(mv).to_fen()),
                fin(target),
            );
        }
        let Some(v) = judge(&mut self.searcher, game, mv, budget(ms)) else {
            return error("coup illégal");
        };
        let next = game.pos.make(mv);
        format!(
            "{{\"ok\":true,\"class\":{},\"loss\":{:.4},\"played\":{},\"playedSan\":{},\"best\":{},\"bestSan\":{},\"line\":{},\"reply\":{},\"before\":{},\"after\":{},\"chances\":[{:.3},{:.3}],\"missedMate\":{},\"theme\":{},\"depth\":{},\"next\":{},\"fin\":{}}}",
            quote(v.class.code()),
            v.loss,
            quote(&mv.to_string()),
            quote(&to_san(&game.pos, mv, Language::French)),
            quote(&v.best.to_string()),
            quote(&to_san(&game.pos, v.best, Language::French)),
            list(&line_to_san(&game.pos, &v.best_line, Language::French)),
            list(&line_to_san(&next, &v.reply_line, Language::French)),
            score(v.before),
            score(v.after),
            win_chance(v.before),
            win_chance(v.after),
            v.missed_mate.map_or("null".into(), |n| n.to_string()),
            v.theme.map_or("null".into(), |t| quote(t.code())),
            v.depth,
            quote(&next.to_fen()),
            fin(target),
        )
    }
}

fn analysis(pos: &Position, line: &Line, nodes: u64, ms: f64) -> String {
    let mv = line.pv[0];
    format!(
        "{{\"ok\":true,\"move\":{},\"san\":{},\"score\":{},\"chance\":{:.3},\"depth\":{},\"nodes\":{nodes},\"ms\":{ms:.0},\"line\":{}}}",
        quote(&mv.to_string()),
        quote(&to_san(pos, mv, Language::French)),
        score(line.score),
        win_chance(line.score),
        line.depth,
        list(&line_to_san(pos, &line.pv, Language::French)),
    )
}

/// `"mat"` ou `"pat"` si le camp au trait n'a plus de coup, sinon `null`.
fn fin(pos: &Position) -> String {
    match (legal_moves(pos).is_empty(), pos.in_check()) {
        (true, true) => quote("mat"),
        (true, false) => quote("pat"),
        _ => "null".into(),
    }
}

/// Nœuds visités à profondeur fixe, moteur neuf : doit être identique au binaire natif.
#[wasm_bindgen]
pub fn signature(fen: &str, depth: i32) -> f64 {
    let Ok(game) = Game::from_fen(fen) else { return -1.0 };
    let mut searcher = Searcher::new(Evaluation::new(), 16, clock);
    searcher.search(&game, Limits::depth(depth), &mut |_| {}).nodes as f64
}

/// Rejoue des coups en notation anglaise depuis `start`, ou depuis le départ classique si elle est
/// vide. Renvoie le FEN final et ceux de toutes les positions traversées.
#[wasm_bindgen]
pub fn replay(moves: &str, start: &str) -> String {
    let start = if start.is_empty() { engine::START_FEN } else { start };
    let mut pos = match Position::from_fen(start) {
        Ok(p) => p,
        Err(e) => return error(&format!("position refusée : {e}")),
    };
    let mut fens = vec![pos.to_fen()];
    for (i, text) in moves.split_whitespace().enumerate() {
        match parse_san(&pos, text) {
            Some(mv) => {
                pos = pos.make(mv);
                fens.push(pos.to_fen());
            }
            None => return error(&format!("coup {} illisible", i + 1)),
        }
    }
    format!("{{\"ok\":true,\"fen\":{},\"fens\":{}}}", quote(&pos.to_fen()), list(&fens))
}

/// Coups légaux d'une position, pour jouer sur l'échiquier du panneau.
#[wasm_bindgen]
pub fn legal(fen: &str) -> String {
    let pos = match Position::from_fen(fen) {
        Ok(p) => p,
        Err(e) => return error(&format!("position refusée : {e}")),
    };
    let moves: Vec<String> = legal_moves(&pos).iter().map(|m| m.to_string()).collect();
    format!("{{\"ok\":true,\"moves\":{}}}", list(&moves))
}

/// Joue `uci` et décrit la position obtenue : coups légaux et fin éventuelle, `"nulle"` comprise.
/// `uci` vide : décrit la position telle quelle.
#[wasm_bindgen]
pub fn step(fen: &str, uci: &str) -> String {
    let pos = match Position::from_fen(fen) {
        Ok(p) => p,
        Err(e) => return error(&format!("position refusée : {e}")),
    };
    let (next, san) = if uci.is_empty() {
        (pos, "null".into())
    } else {
        match legal_moves(&pos).iter().find(|m| m.to_string() == uci) {
            Some(&mv) => (pos.make(mv), quote(&to_san(&pos, mv, Language::French))),
            None => return error("coup illégal"),
        }
    };
    let moves: Vec<String> = legal_moves(&next).iter().map(|m| m.to_string()).collect();
    let end = match fin(&next) {
        none if none == "null" && (next.insufficient_material() || next.halfmove() >= 100) => {
            quote("nulle")
        }
        end => end,
    };
    let fen = quote(&next.to_fen());
    format!("{{\"ok\":true,\"fen\":{fen},\"san\":{san},\"moves\":{},\"fin\":{end}}}", list(&moves))
}

/// Lignes du livre d'ouvertures à apprendre, avec leurs coups en UCI.
#[wasm_bindgen]
pub fn lines() -> String {
    let items: Vec<String> = book_lines()
        .iter()
        .map(|l| {
            let moves: Vec<String> = l.moves.iter().map(|m| m.to_string()).collect();
            format!(
                "{{\"code\":{},\"name\":{},\"idea\":{},\"moves\":{}}}",
                quote(&l.code),
                quote(&l.name),
                quote(&l.idea),
                list(&moves)
            )
        })
        .collect();
    format!("{{\"ok\":true,\"lines\":[{}]}}", items.join(","))
}

/// Prises et mats en un coup que l'adversaire de `victim` (1 : blancs, 2 : noirs) menace.
#[wasm_bindgen]
pub fn threats(fen: &str, victim: u8) -> String {
    let pos = match Position::from_fen(fen) {
        Ok(p) => p,
        Err(e) => return error(&format!("position refusée : {e}")),
    };
    let victim = if victim == 1 { Color::White } else { Color::Black };
    let items: Vec<String> = find_threats(&pos, victim)
        .iter()
        .map(|t| {
            let ends = format!("{}{}", t.from, t.to);
            format!("{{\"move\":{},\"kind\":{}}}", quote(&ends), quote(t.kind.code()))
        })
        .collect();
    format!("{{\"ok\":true,\"threats\":[{}]}}", items.join(","))
}

/// Perte, en centipions, à partir de laquelle une pièce laissée à la prise est un sacrifice : la
/// qualité (tour contre pièce mineure) compte, un pion non.
const SACRIFICE: i32 = -150;

fn is_sacrifice(pos: &Position, mv: Move) -> bool {
    pos.piece_on(mv.from()).kind() != Some(PieceType::Pawn) && see(pos, mv) <= SACRIFICE
}

/// Coups joués entre les positions connues. Un trou d'une position est comblé s'il n'y a qu'un
/// chemin ; au-delà, les coups manquent.
fn played(seen: &[Position]) -> String {
    let mut items = Vec::new();
    for pair in seen.windows(2) {
        let mut pos = pair[0];
        for mv in path(&pair[0], &pair[1]).unwrap_or_default() {
            items.push(format!(
                "{{\"fen\":{},\"move\":{},\"san\":{},\"theory\":{},\"sacrifice\":{}}}",
                quote(&pos.to_fen()),
                quote(&mv.to_string()),
                quote(&to_san(&pos, mv, Language::French)),
                book().is_theory(&pos, mv),
                is_sacrifice(&pos, mv),
            ));
            pos = pos.make(mv);
        }
    }
    format!("[{}]", items.join(","))
}

/// Ouverture jouée : nom, idée, coups de théorie, et moment où la partie a quitté le livre.
/// Donne aussi les coups joués et la fin de partie éventuelle.
/// `fens` : positions connues de la partie, une par ligne, l'actuelle en dernier.
#[wasm_bindgen]
pub fn opening(fens: &str) -> String {
    let seen: Vec<Position> =
        fens.lines().take(1000).filter_map(|l| Position::from_fen(l).ok()).collect();
    let report = book().report(&seen);
    let theory = |pos: &Position, moves: &[Theory]| {
        let items = moves.iter().map(|t| {
            format!(
                "{{\"move\":{},\"san\":{},\"name\":{}}}",
                quote(&t.mv.to_string()),
                quote(&to_san(pos, t.mv, Language::French)),
                t.name.map_or("null".into(), quote)
            )
        });
        format!("[{}]", items.collect::<Vec<_>>().join(","))
    };
    let named = report.opening.map_or(
        "\"name\":null,\"code\":null,\"idea\":null,\"doubtful\":false".into(),
        |o| {
            format!(
                "\"name\":{},\"code\":{},\"idea\":{},\"doubtful\":{}",
                quote(&o.name),
                quote(&o.code),
                quote(&o.idea),
                o.doubtful
            )
        },
    );
    let exit = report.exit.map_or("null".into(), |e| {
        format!(
            "{{\"fen\":{},\"played\":{},\"playedSan\":{},\"moves\":{}}}",
            quote(&e.before.to_fen()),
            quote(&e.played.to_string()),
            quote(&to_san(&e.before, e.played, Language::French)),
            theory(&e.before, &e.theory)
        )
    });
    let moves = seen.last().map_or("[]".into(), |pos| theory(pos, &report.moves));
    format!(
        "{{\"ok\":true,{named},\"inBook\":{},\"moves\":{moves},\"exit\":{exit},\"played\":{},\"fin\":{}}}",
        report.in_book,
        played(&seen),
        seen.last().map_or("null".into(), fin),
    )
}

/// Temps de réflexion borné. `NaN` traverse `clamp` et rendrait la recherche infinie.
fn budget(ms: f64) -> f64 {
    if ms.is_nan() { MIN_MS } else { ms.clamp(MIN_MS, MAX_MS) }
}

/// Place les positions connues à leur rang dans la partie. Un trou vaut 0, une clé qui ne
/// correspond à rien : les répétitions restent comptées à la bonne distance.
fn read_game(fen: &str, history: &str) -> Result<Game, String> {
    let pos = Position::from_fen(fen).map_err(|e| format!("position refusée : {e}"))?;
    let ply = |p: &Position| 2 * usize::from(p.fullmove()) + usize::from(p.side() == Color::Black);
    let last = ply(&pos);
    let span = usize::from(pos.halfmove());
    let mut keys = vec![0; span + 1];
    keys[span] = pos.key();
    for old in history.lines().take(1000).filter_map(|l| Position::from_fen(l).ok()) {
        let back = last.wrapping_sub(ply(&old));
        if (1..=span).contains(&back) {
            keys[span - back] = old.key();
        }
    }
    Ok(Game { pos, keys })
}

fn score(value: i32) -> String {
    match mate_in(value) {
        Some(n) => format!("{{\"mate\":{n}}}"),
        None => format!("{{\"cp\":{value}}}"),
    }
}

fn list(items: &[String]) -> String {
    format!("[{}]", items.iter().map(|s| quote(s)).collect::<Vec<_>>().join(","))
}

fn error(message: &str) -> String {
    format!("{{\"ok\":false,\"error\":{}}}", quote(message))
}

/// Chaîne JSON.
fn quote(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 2);
    out.push('"');
    for c in text.chars() {
        match c {
            '"' | '\\' => out.extend(['\\', c]),
            c if c.is_control() => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn historique_place_au_bon_rang() {
        // Après Cf3 Cf6 Cg1 Cg8, la position de départ revient quatre demi-coups plus tard.
        let fen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 4 3";
        let game = read_game(fen, engine::START_FEN).unwrap();
        assert_eq!(game.keys.len(), 5);
        assert_eq!(game.keys[0], game.keys[4]);
        assert_eq!(game.keys[1..4], [0, 0, 0]);
        assert_eq!(game.repetitions(), 2);
    }

    #[test]
    fn temps_toujours_fini() {
        for ms in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY, -1.0, 0.0, 1e300] {
            assert!((MIN_MS..=MAX_MS).contains(&budget(ms)));
        }
    }

    #[test]
    fn jugement_en_json() {
        // Hors navigateur, seule la lecture des positions est testable : pas d'horloge.
        let mut engine = Engine::new(1);
        let start = engine::START_FEN;
        assert!(engine.judge(start, start, "", 50.0).contains("aucun coup"));
        assert!(engine.judge("x", start, "", 50.0).contains("refusée"));
        assert!(engine.judge(start, "x", "", 50.0).contains("refusée"));
    }

    #[test]
    fn coup_joue_et_fin_de_partie() {
        let after = step(engine::START_FEN, "g1f3");
        assert!(after.contains("\"san\":\"Cf3\"") && after.contains("\"fin\":null"), "{after}");
        assert!(step(engine::START_FEN, "g1g3").contains("illégal"));
        assert!(step(engine::START_FEN, "").contains("\"san\":null"));
        assert!(step("7k/5Q2/8/6K1/8/8/8/8 w - - 0 1", "g5g6").contains("\"fin\":\"pat\""));
        assert!(step("7k/8/8/8/8/8/6q1/7K w - - 0 1", "h1g2").contains("\"fin\":\"nulle\""));
    }

    #[test]
    fn json_echappe() {
        assert_eq!(quote("a\"b\\c\n"), "\"a\\\"b\\\\c\\u000a\"");
    }

    #[test]
    fn rejeu() {
        let fen = "rnbqkb1r/pp2pppp/3p1n2/8/3NP3/8/PPP2PPP/RNBQKB1R w KQkq - 1 5";
        let reply = replay("e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6", "");
        assert!(reply.starts_with(&format!("{{\"ok\":true,\"fen\":\"{fen}\",\"fens\":[")));
        assert_eq!(reply.matches(" w ").count() + reply.matches(" b ").count(), 1 + 9);
        assert!(replay("e4 e4", "").contains("coup 2 illisible"));
        // Départ choisi par le joueur, puis départ de Chess960 avec un petit roque.
        let start = "rn2kbnr/pp2pppp/1q6/2p1b3/5p2/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
        let after = "rn2kbnr/pp2pppp/1q6/2p1b3/5p2/5N2/PPPPPPPP/RNBQKB1R b KQkq - 1 1";
        assert!(replay("Nf3", start).starts_with(&format!("{{\"ok\":true,\"fen\":\"{after}\"")));
        let start = "qbnnrkbr/pppppppp/8/8/8/8/PPPPPPPP/QBNNRKBR w HEhe - 0 1";
        let after = "qbnnrkbr/pp4pp/3ppp2/2p5/8/3P1P2/PPP1PBPP/QBNNRRK1";
        let reply = replay("f3 f6 Bf2 e6 d3 d6 O-O c5", start);
        assert!(reply.starts_with(&format!("{{\"ok\":true,\"fen\":\"{after} w he ")), "{reply}");
        assert!(replay("e4", "x").contains("refusée"));
    }
}
