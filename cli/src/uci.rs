//! Protocole UCI. La recherche tourne dans un fil séparé pour que `stop` reste réactif.

use std::io::{BufRead, Write};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread::JoinHandle;

use engine::search::{Info, mate_in};
use engine::{Evaluation, Evaluator, Game, Limits, Position, Searcher};

type Engine = Searcher<Evaluation>;

const DEFAULT_HASH_MB: usize = 64;

struct Uci {
    /// `None` pendant une recherche : le fil de recherche possède alors le moteur.
    engine: Option<Engine>,
    worker: Option<JoinHandle<Engine>>,
    stop: Arc<AtomicBool>,
    game: Game,
    multi_pv: usize,
    overhead_ms: f64,
}

pub fn run() {
    let engine = Searcher::new(Evaluation::new(), DEFAULT_HASH_MB, crate::now_ms);
    let mut uci = Uci {
        stop: engine.stop_flag(),
        engine: Some(engine),
        worker: None,
        game: Game::new(Position::startpos()),
        multi_pv: 1,
        overhead_ms: 10.0,
    };
    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        if !uci.handle(&line) {
            break;
        }
    }
    uci.finish_search(true);
}

impl Uci {
    /// Attend la fin de la recherche, en l'interrompant si demandé.
    fn finish_search(&mut self, interrupt: bool) {
        if let Some(worker) = self.worker.take() {
            if interrupt {
                self.stop.store(true, Ordering::Relaxed);
            }
            self.engine = Some(worker.join().expect("fil de recherche"));
        }
    }

    fn engine(&mut self) -> &mut Engine {
        self.finish_search(true);
        self.engine.as_mut().expect("moteur disponible")
    }

    fn handle(&mut self, line: &str) -> bool {
        let words: Vec<&str> = line.split_whitespace().collect();
        match words.as_slice() {
            ["uci"] => self.identify(),
            ["isready"] => println!("readyok"),
            ["ucinewgame"] => self.engine().new_game(),
            ["setoption", "name", rest @ ..] => self.set_option(rest),
            ["position", rest @ ..] => self.position(rest),
            ["go", "perft", depth] => {
                if let Ok(d) = depth.parse() {
                    println!("{}", engine::perft(&self.game.pos, d));
                }
            }
            ["go", rest @ ..] => self.go(rest),
            ["stop"] => self.finish_search(true),
            ["d"] => println!("{}", self.game.pos),
            ["eval"] => {
                let pos = self.game.pos;
                self.engine().evaluator.reset(&pos);
                println!("{} (camp au trait)", self.engine().evaluator.evaluate(&pos));
            }
            ["quit"] => return false,
            _ => {}
        }
        let _ = std::io::stdout().flush();
        true
    }

    fn identify(&mut self) {
        println!("id name chess-coach {}", env!("CARGO_PKG_VERSION"));
        println!("id author Mattis");
        println!("option name Hash type spin default {DEFAULT_HASH_MB} min 1 max 4096");
        println!("option name MultiPV type spin default 1 min 1 max 64");
        println!("option name EvalFile type string default <empty>");
        println!("option name Move Overhead type spin default 10 min 0 max 5000");
        // Interrupteurs de test : ils servent à comparer deux réglages au SPRT.
        for (name, slot) in toggles(self.engine()) {
            println!("option name {name} type check default {slot}");
        }
        println!("uciok");
    }

    fn set_option(&mut self, words: &[&str]) {
        let split = words.iter().position(|&w| w == "value").unwrap_or(words.len());
        let name = words[..split].join(" ");
        let value = words.get(split + 1).copied().unwrap_or("");
        match name.to_ascii_lowercase().as_str() {
            "hash" => {
                if let Ok(mb) = value.parse::<usize>() {
                    self.engine().resize_hash(mb.clamp(1, 4096));
                }
            }
            "evalfile" => match std::fs::read(value) {
                Ok(bytes) if self.engine().evaluator.load(&bytes) => self.engine().new_game(),
                _ => println!("info string réseau illisible : {value}"),
            },
            "multipv" => self.multi_pv = value.parse().unwrap_or(1).clamp(1, 64),
            "move overhead" => self.overhead_ms = value.parse().unwrap_or(10.0),
            lower => {
                let engine = self.engine();
                match toggles(engine).into_iter().find(|(n, _)| n.eq_ignore_ascii_case(lower)) {
                    Some((_, slot)) => *slot = value == "true",
                    None => println!("info string option inconnue : {name}"),
                }
                // Les évaluations gardées en table dépendent des réglages.
                engine.new_game();
            }
        }
    }

    fn position(&mut self, words: &[&str]) {
        self.finish_search(true);
        let split = words.iter().position(|&w| w == "moves").unwrap_or(words.len());
        let game = match &words[..split] {
            ["startpos"] => Ok(Game::new(Position::startpos())),
            ["fen", fen @ ..] => Game::from_fen(&fen.join(" ")),
            _ => return,
        };
        let mut game = match game {
            Ok(g) => g,
            Err(e) => return println!("info string FEN invalide : {e}"),
        };
        for mv in words.iter().skip(split + 1) {
            if !game.play_uci(mv) {
                println!("info string coup illégal : {mv}");
                break;
            }
        }
        self.game = game;
    }

    fn go(&mut self, words: &[&str]) {
        self.finish_search(true);
        let value = |name: &str| -> Option<f64> {
            let i = words.iter().position(|&w| w == name)?;
            words.get(i + 1)?.parse().ok()
        };
        let white = self.game.pos.side() == engine::Color::White;
        let (time, inc) = if white { ("wtime", "winc") } else { ("btime", "binc") };
        let mut limits = if let Some(ms) = value("movetime") {
            Limits::move_time((ms - self.overhead_ms).max(1.0))
        } else if let Some(ms) = value(time) {
            let to_go = value("movestogo").map(|m| m as u32);
            Limits::clock(ms, value(inc).unwrap_or(0.0), to_go, self.overhead_ms)
        } else {
            Limits::default()
        };
        if let Some(d) = value("depth") {
            limits.depth = d as i32;
        }
        if let Some(n) = value("nodes") {
            limits.nodes = n as u64;
        }
        limits.multi_pv = self.multi_pv;

        let mut engine = self.engine.take().expect("moteur disponible");
        let game = self.game.clone();
        self.stop.store(false, Ordering::Relaxed);
        let search = move || {
            let result = engine.search(&game, limits, &mut print_info);
            println!("bestmove {}", result.best_move().unwrap_or_default());
            let _ = std::io::stdout().flush();
            engine
        };
        self.worker = Some(std::thread::spawn(search));
    }
}

fn toggles(engine: &mut Engine) -> [(&'static str, &mut bool); 11] {
    let f = &mut engine.features;
    let e = &mut engine.evaluator;
    let t = &mut e.classical.terms;
    [
        ("NullMove", &mut f.null_move),
        ("ReverseFutility", &mut f.reverse_futility),
        ("Lmr", &mut f.lmr),
        ("Futility", &mut f.futility),
        ("LateMovePruning", &mut f.late_move_pruning),
        ("SeePruning", &mut f.see_pruning),
        ("Iir", &mut f.iir),
        ("ContinuationHistory", &mut f.continuation_history),
        ("Mobility", &mut t.mobility),
        ("Threats", &mut t.threats),
        ("Nnue", &mut e.use_nnue),
    ]
}

fn print_info(info: &Info) {
    let score = match mate_in(info.line.score) {
        Some(n) => format!("mate {n}"),
        None => format!("cp {}", info.line.score),
    };
    let nps = info.nodes as f64 / info.elapsed_ms.max(0.001) * 1000.0;
    let pv: Vec<String> = info.line.pv.iter().map(|m| m.to_string()).collect();
    println!(
        "info depth {} seldepth {} multipv {} score {score} nodes {} nps {nps:.0} hashfull {} time {:.0} pv {}",
        info.line.depth,
        info.seldepth,
        info.rank + 1,
        info.nodes,
        info.hashfull,
        info.elapsed_ms,
        pv.join(" ")
    );
}
