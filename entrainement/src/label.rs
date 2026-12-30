//! Fait noter nos positions par Stockfish, lancé comme programme séparé, puis prépare la comparaison.
//!
//! Rien de Stockfish n'entre dans le dépôt ni dans l'extension : seuls ses scores servent ici.
//!
//! Position notée : celle de `record.rs`, avec le score de Stockfish à la place du nôtre. Les octets de
//! réserve gardent un drapeau (27) et notre score d'origine (28 et 29) : un seul fichier porte les deux.

use std::fs::OpenOptions;
use std::io::{BufRead, BufReader, BufWriter, Error, Result, Write};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;

use crate::record::{Record, SIZE};
use crate::train::fit_scale;

pub struct Settings {
    pub output: String,
    pub teacher: String,
    pub nodes: u64,
    pub threads: usize,
    /// Une position gardée sur `stride`, pour varier les parties.
    pub stride: usize,
    pub count: usize,
}

const FLAG: usize = 27;
const OURS: usize = 28;
/// Le meilleur coup du professeur est une prise ou une promotion : position pas calme.
const TACTICAL: u8 = 1;
const MATE: u8 = 2;
const MATE_SCORE: i32 = 30_000;
const MAX_SCORE: f32 = 2_500.0;
/// Positions écrites d'un coup : une interruption ne perd pas plus, et la suite reprend là.
const BLOCK: usize = 32_768;

/// La position vue par le camp au trait, donc toujours aux blancs. L'enregistrement ne garde pas les
/// droits de roque : ils sont supposés présents quand le roi et la tour sont à leur place.
fn fen(r: &Record) -> String {
    let occupied = u64::from_le_bytes(r.0[..8].try_into().expect("8 octets"));
    let mut board = [b' '; 64];
    let mut n = 0;
    for (sq, cell) in board.iter_mut().enumerate() {
        if occupied >> sq & 1 == 1 {
            *cell = b"PNBRQKpnbrqk"[usize::from(r.0[8 + n / 2] >> (4 * (n % 2)) & 15)];
            n += 1;
        }
    }
    let mut out = String::with_capacity(80);
    for rank in (0..8).rev() {
        let mut empty = 0;
        for &cell in &board[rank * 8..rank * 8 + 8] {
            if cell == b' ' {
                empty += 1;
                continue;
            }
            if empty > 0 {
                out.push_str(&empty.to_string());
                empty = 0;
            }
            out.push(cell as char);
        }
        if empty > 0 {
            out.push_str(&empty.to_string());
        }
        if rank > 0 {
            out.push('/');
        }
    }
    out.push_str(" w ");
    let from = out.len();
    for (king, rook, right) in [(4, 7, b'K'), (4, 0, b'Q'), (60, 63, b'k'), (60, 56, b'q')] {
        let lower = right & 32;
        if board[king] == b'K' | lower && board[rook] == b'R' | lower {
            out.push(right as char);
        }
    }
    if out.len() == from {
        out.push('-');
    }
    out.push_str(" - 0 1");
    out
}

struct Teacher {
    child: Child,
    input: ChildStdin,
    output: BufReader<ChildStdout>,
    line: String,
}

impl Teacher {
    fn start(path: &str) -> Result<Teacher> {
        let mut child = Command::new(path).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn()?;
        let input = child.stdin.take().expect("entrée");
        let output = BufReader::new(child.stdout.take().expect("sortie"));
        let mut teacher = Teacher { child, input, output, line: String::new() };
        teacher.input.write_all(
            b"uci\nsetoption name Threads value 1\nsetoption name Hash value 4\nisready\n",
        )?;
        while teacher.read()? != "readyok" {}
        Ok(teacher)
    }

    fn read(&mut self) -> Result<&str> {
        self.line.clear();
        if self.output.read_line(&mut self.line)? == 0 {
            return Err(Error::other("Stockfish s'est arrêté"));
        }
        Ok(self.line.trim_end())
    }

    /// Le même enregistrement, noté par le professeur.
    fn label(&mut self, r: &Record, nodes: u64) -> Result<Record> {
        write!(self.input, "position fen {}\ngo nodes {nodes}\n", fen(r))?;
        // Un score exact l'emporte sur une simple borne.
        let (mut exact, mut bound) = (None, None);
        let best = loop {
            let line = self.read()?;
            if let Some(rest) = line.strip_prefix("bestmove ") {
                break rest.split(' ').next().unwrap_or("").to_string();
            }
            let Some((_, rest)) = line.split_once(" score ") else { continue };
            let mut words = rest.split(' ');
            let kind = words.next();
            let value: i32 = words
                .next()
                .and_then(|v| v.parse().ok())
                .ok_or_else(|| Error::other(format!("score illisible : {line}")))?;
            let found = (kind == Some("mate"), value);
            let bounded = matches!(words.next(), Some("lowerbound" | "upperbound"));
            *(if bounded { &mut bound } else { &mut exact }) = Some(found);
        };
        let (mate, value) =
            exact.or(bound).ok_or_else(|| Error::other(format!("aucun score : {}", fen(r))))?;
        let square = |s: &[u8]| usize::from(s[0] - b'a') + 8 * usize::from(s[1] - b'1');
        let occupied = u64::from_le_bytes(r.0[..8].try_into().expect("8 octets"));
        let tactical = match best.as_bytes() {
            // Le roque est noté e1g1 : sa case d'arrivée est vide.
            to if to.len() == 4 => occupied >> square(&to[2..]) & 1 == 1,
            to if to.len() == 5 => true,
            _ => return Err(Error::other(format!("coup illisible : {best} pour {}", fen(r)))),
        };
        let score = if mate { MATE_SCORE * value.signum() } else { value.clamp(-20_000, 20_000) };
        let mut out = *r;
        out.0[OURS..OURS + 2].copy_from_slice(&r.0[24..26]);
        out.0[24..26].copy_from_slice(&(score as i16).to_le_bytes());
        out.0[FLAG] = u8::from(tactical) * TACTICAL + u8::from(mate) * MATE;
        Ok(out)
    }
}

impl Drop for Teacher {
    fn drop(&mut self) {
        let _ = self.input.write_all(b"quit\n");
        let _ = self.child.wait();
    }
}

pub fn run(data: &[Record], s: &Settings) -> Result<()> {
    let picked: Vec<Record> = data.iter().step_by(s.stride.max(1)).take(s.count).copied().collect();
    let mut file = OpenOptions::new().create(true).append(true).open(&s.output)?;
    let size = file.metadata()?.len() as usize;
    if !size.is_multiple_of(SIZE) {
        return Err(Error::other("fichier de sortie coupé au milieu d'une position"));
    }
    let done = size / SIZE;
    println!("{} positions à noter, {done} déjà faites, {} nœuds", picked.len(), s.nodes);
    let teachers = (0..s.threads)
        .map(|_| Teacher::start(&s.teacher).map(Mutex::new))
        .collect::<Result<Vec<_>>>()?;
    let start = Instant::now();
    let mut written = 0;
    let mut reported = 0;
    for block in picked[done.min(picked.len())..].chunks(BLOCK) {
        let next = AtomicUsize::new(0);
        // Petits paquets pris à la demande : les cœurs lents ne retardent pas les autres.
        let parts: Vec<Mutex<Vec<Record>>> =
            block.chunks(32).map(|c| Mutex::new(c.to_vec())).collect();
        std::thread::scope(|scope| {
            let workers: Vec<_> = teachers
                .iter()
                .map(|teacher| {
                    let (next, parts) = (&next, &parts);
                    scope.spawn(move || -> Result<()> {
                        let mut teacher = teacher.lock().expect("professeur");
                        while let Some(part) = parts.get(next.fetch_add(1, Ordering::Relaxed)) {
                            for r in part.lock().expect("paquet").iter_mut() {
                                *r = teacher.label(r, s.nodes)?;
                            }
                        }
                        Ok(())
                    })
                })
                .collect();
            workers.into_iter().try_for_each(|w| w.join().expect("fil de notation"))
        })?;
        let mut bytes = Vec::with_capacity(block.len() * SIZE);
        for part in &parts {
            part.lock().expect("paquet").iter().for_each(|r| bytes.extend_from_slice(&r.0));
        }
        file.write_all(&bytes)?;
        written += block.len();
        let secs = start.elapsed().as_secs_f64();
        if secs as u64 / 60 > reported || done + written == picked.len() {
            reported = secs as u64 / 60;
            let rate = written as f64 / secs;
            println!(
                "{} positions, {rate:.0} positions/s, reste {:.0} min",
                done + written,
                (picked.len() - done - written) as f64 / rate / 60.0
            );
        }
    }
    Ok(())
}

/// Notre score d'origine, remis à sa place.
fn ours(r: &Record) -> Record {
    let mut out = *r;
    out.0[24..26].copy_from_slice(&r.0[OURS..OURS + 2]);
    out.0[FLAG..].fill(0);
    out
}

/// Compare les deux échelles, puis écrit `<préfixe>-nous.bin` et `<préfixe>-sf.bin` : mêmes positions,
/// même ordre, seul le score change. Les scores du professeur sont ramenés à notre échelle.
pub fn split(data: &[Record], prefix: &str) -> Result<()> {
    let count = |flag| data.iter().filter(|r| r.0[FLAG] & flag != 0).count() as f64;
    let percent = 100.0 / data.len() as f64;
    println!(
        "{} positions ; meilleur coup tactique {:.1} %, mat {:.2} %",
        data.len(),
        count(TACTICAL) * percent,
        count(MATE) * percent
    );
    let kept: Vec<Record> = data.iter().filter(|r| r.0[FLAG] & TACTICAL == 0).copied().collect();
    let mine: Vec<Record> = kept.iter().map(ours).collect();
    let (scale_ours, scale_teacher) = (fit_scale(&mine), fit_scale(&kept));
    let ratio = scale_ours / scale_teacher;
    println!(
        "{} positions calmes ; échelle : nous {scale_ours:.0}, Stockfish {scale_teacher:.0}, \
         facteur {ratio:.3}",
        kept.len()
    );
    let teacher: Vec<Record> = kept
        .iter()
        .map(|r| {
            let score = (f32::from(r.score()) * ratio).clamp(-MAX_SCORE, MAX_SCORE).round();
            let mut out = ours(r);
            out.0[24..26].copy_from_slice(&(score as i16).to_le_bytes());
            out
        })
        .collect();
    println!("tranche de notre score : positions, notre moyenne, Stockfish ramené, points marqués");
    let edges = [-2501, -800, -400, -200, -100, -50, 0, 50, 100, 200, 400, 800, 2500];
    for w in edges.windows(2) {
        let inside: Vec<_> = mine
            .iter()
            .zip(&teacher)
            .filter(|(m, _)| (w[0] + 1..=w[1]).contains(&i32::from(m.score())))
            .collect();
        let n = inside.len().max(1) as f64;
        let mean = |f: &dyn Fn(&(&Record, &Record)) -> f64| inside.iter().map(f).sum::<f64>() / n;
        println!(
            "{:>6} à {:>5} : {:>8}  {:>7.0}  {:>7.0}  {:>5.1} %",
            w[0] + 1,
            w[1],
            inside.len(),
            mean(&|p| f64::from(p.0.score())),
            mean(&|p| f64::from(p.1.score())),
            mean(&|p| 50.0 * f64::from(p.0.result()))
        );
    }
    for (name, records) in [("nous", &mine), ("sf", &teacher)] {
        let path = format!("{prefix}-{name}.bin");
        let mut out = BufWriter::new(std::fs::File::create(&path)?);
        records.iter().try_for_each(|r| out.write_all(&r.0))?;
        out.flush()?;
        println!("{path} écrit");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use engine::Position;

    #[test]
    fn position_relue() {
        for (from, want) in [
            (engine::START_FEN, "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"),
            // Trait aux noirs : échiquier retourné, couleurs échangées.
            ("4k2r/8/8/8/8/8/P7/R3K3 b - - 0 1", "r3k3/p7/8/8/8/8/8/4K2R w Kq - 0 1"),
            (
                "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1",
                "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1",
            ),
        ] {
            let record = Record::new(&Position::from_fen(from).unwrap(), 12, 1);
            assert_eq!(fen(&record), want);
        }
    }

    #[test]
    fn notre_score_est_garde() {
        let mut r = Record::new(&Position::from_fen(engine::START_FEN).unwrap(), -321, 2);
        r.0.copy_within(24..26, OURS);
        r.0[24..26].copy_from_slice(&77i16.to_le_bytes());
        assert_eq!((ours(&r).score(), ours(&r).result(), r.score()), (-321, 2, 77));
    }
}
