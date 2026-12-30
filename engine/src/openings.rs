//! Livre d'ouvertures : nom, idée et coups de théorie.
//!
//! Tout est repéré par position, pas par ordre des coups : une transposition retrouve son nom.

use std::collections::HashMap;
use std::sync::OnceLock;

use crate::judge::path;
use crate::movegen::legal_moves;
use crate::position::Position;
use crate::san::parse_san;
use crate::types::Move;

static SOURCE: &str = include_str!("../livre/ouvertures.txt");

/// Aucune ligne du livre ne va plus loin. Inutile de chercher au-delà.
const MAX_PLIES: usize = 60;

#[derive(Debug)]
pub struct Opening {
    /// Code de l'Encyclopédie des ouvertures, « B90 » par exemple.
    pub code: String,
    pub name: String,
    /// Plan des deux camps. Vide si aucune ouverture parente n'en donne.
    pub idea: String,
    /// Reconnue, mais jamais conseillée.
    pub doubtful: bool,
}

#[derive(Default)]
struct Slot {
    /// Ouverture qui porte exactement cette position.
    opening: Option<usize>,
    /// Nombre de lignes saines qui passent ici. Zéro : hors théorie.
    lines: u32,
    /// Rang de la première, pour départager.
    order: usize,
}

pub struct Book {
    openings: Vec<Opening>,
    slots: HashMap<u64, Slot>,
}

/// Coup de théorie, avec le nom de l'ouverture s'il en crée une.
#[derive(Clone, Copy, Debug)]
pub struct Theory<'a> {
    pub mv: Move,
    pub name: Option<&'a str>,
}

/// Moment où la partie a quitté le livre.
pub struct Exit<'a> {
    pub before: Position,
    pub played: Move,
    /// Vide si le livre s'arrêtait là : personne ne s'est trompé.
    pub theory: Vec<Theory<'a>>,
}

pub struct Report<'a> {
    /// Dernière ouverture reconnue dans la partie.
    pub opening: Option<&'a Opening>,
    /// La position actuelle est dans le livre.
    pub in_book: bool,
    pub moves: Vec<Theory<'a>>,
    pub exit: Option<Exit<'a>>,
}

/// Le livre livré avec le moteur. Son contenu est vérifié par les tests.
pub fn book() -> &'static Book {
    static BOOK: OnceLock<Book> = OnceLock::new();
    BOOK.get_or_init(|| Book::parse(SOURCE).expect("livre d'ouvertures valide"))
}

/// Une ligne à apprendre : les coups jusqu'au nom, puis une des suites.
pub struct Line {
    pub code: String,
    pub name: String,
    pub idea: String,
    pub moves: Vec<Move>,
}

/// Toutes les lignes saines du livre, dans son ordre. Une ouverture en a une par suite.
pub fn lines() -> Vec<Line> {
    let rows = SOURCE.lines().filter(|l| !l.trim().is_empty() && !l.starts_with('#'));
    let mut found = Vec::new();
    for (row, opening) in rows.zip(book().openings()) {
        if opening.doubtful {
            continue;
        }
        let moves = row.split('|').nth(2).unwrap_or("");
        let (trunk, more) = moves.split_once('/').unwrap_or((moves, ""));
        for branch in more.split(';') {
            let mut pos = Position::startpos();
            let moves = format!("{trunk} {branch}")
                .split_whitespace()
                .map_while(|san| {
                    let mv = parse_san(&pos, san)?;
                    pos = pos.make(mv);
                    Some(mv)
                })
                .collect();
            let Opening { code, name, idea, .. } = opening;
            let (code, name, idea) = (code.clone(), name.clone(), idea.clone());
            found.push(Line { code, name, idea, moves });
        }
    }
    found
}

/// Joue des coups en notation anglaise. Renvoie toutes les positions, départ exclu.
fn play(from: Position, moves: &str) -> Result<Vec<Position>, String> {
    let mut pos = from;
    moves
        .split_whitespace()
        .map(|san| {
            let mv = parse_san(&pos, san).ok_or_else(|| format!("coup {san} dans « {moves} »"))?;
            pos = pos.make(mv);
            Ok(pos)
        })
        .collect()
}

impl Book {
    pub fn parse(source: &str) -> Result<Book, String> {
        let mut book = Book { openings: Vec::new(), slots: HashMap::new() };
        for (row, line) in source.lines().enumerate() {
            if line.trim().is_empty() || line.starts_with('#') {
                continue;
            }
            book.add(line).map_err(|e| format!("ligne {} : {e}", row + 1))?;
        }
        Ok(book)
    }

    fn add(&mut self, line: &str) -> Result<(), String> {
        let fields: Vec<&str> = line.split('|').map(str::trim).collect();
        let [code, name, moves, idea] = fields[..] else {
            return Err("quatre champs attendus".into());
        };
        let (code, doubtful) = code.strip_suffix('?').map_or((code, false), |c| (c, true));
        let (main, more) = moves.split_once('/').unwrap_or((moves, ""));
        let trunk = play(Position::startpos(), main)?;
        let last = *trunk.last().ok_or("aucun coup")?;

        // Sans idée propre : celle de l'ouverture nommée la plus proche en remontant.
        let parent = || trunk.iter().rev().skip(1).find_map(|p| self.named(p));
        let idea =
            if idea.is_empty() { parent().map_or("", |o| &o.idea) } else { idea }.to_string();
        let index = self.openings.len();
        self.openings.push(Opening { code: code.into(), name: name.into(), idea, doubtful });

        if doubtful && !more.is_empty() {
            return Err("une ouverture douteuse n'a pas de suite".into());
        }
        if !doubtful {
            trunk.iter().for_each(|p| self.mark(p, index));
            for branch in more.split(';') {
                play(last, branch)?.iter().for_each(|p| self.mark(p, index));
            }
        }
        let slot = self.slots.entry(last.key()).or_default();
        if let Some(other) = slot.opening.replace(index) {
            return Err(format!("même position que « {} »", self.openings[other].name));
        }
        Ok(())
    }

    fn mark(&mut self, pos: &Position, order: usize) {
        let slot = self.slots.entry(pos.key()).or_insert(Slot { order, ..Slot::default() });
        slot.lines += 1;
    }

    pub fn openings(&self) -> &[Opening] {
        &self.openings
    }

    /// Ouverture qui porte exactement cette position.
    pub fn named(&self, pos: &Position) -> Option<&Opening> {
        Some(&self.openings[self.slots.get(&pos.key())?.opening?])
    }

    /// La position fait partie d'une ligne saine. Le départ en fait toujours partie.
    pub fn contains(&self, pos: &Position) -> bool {
        self.slots.get(&pos.key()).is_some_and(|s| s.lines > 0)
            || pos.key() == Position::startpos().key()
    }

    /// Coups qui restent dans le livre, du plus représenté au moins représenté.
    pub fn moves(&self, pos: &Position) -> Vec<Theory<'_>> {
        if !self.contains(pos) {
            return Vec::new();
        }
        let mut found: Vec<(&Slot, Theory)> = legal_moves(pos)
            .iter()
            .filter_map(|&mv| {
                let slot = self.slots.get(&pos.make(mv).key()).filter(|s| s.lines > 0)?;
                let name = slot.opening.map(|i| self.openings[i].name.as_str());
                Some((slot, Theory { mv, name }))
            })
            .collect();
        found.sort_by_key(|(slot, _)| (std::cmp::Reverse(slot.lines), slot.order));
        found.into_iter().map(|(_, theory)| theory).collect()
    }

    /// Le coup va d'une position du livre à une autre.
    pub fn is_theory(&self, pos: &Position, mv: Move) -> bool {
        self.contains(pos) && self.contains(&pos.make(mv))
    }

    /// Bilan d'ouverture. `seen` : positions connues de la partie, dans l'ordre, la dernière
    /// étant l'actuelle. Une position manquante entre deux autres est retrouvée si possible.
    pub fn report(&self, seen: &[Position]) -> Report<'_> {
        let mut chain: Vec<(Position, Option<Move>)> = Vec::new();
        for next in seen.iter().take(MAX_PLIES) {
            if let Some((from, played)) = chain.last_mut()
                && let Some(moves) = path(from, next)
            {
                *played = Some(moves[0]);
                if let Some(&second) = moves.get(1) {
                    let middle = from.make(moves[0]);
                    chain.push((middle, Some(second)));
                }
            }
            chain.push((*next, None));
        }
        let opening = chain.iter().rev().find_map(|(p, _)| self.named(p));
        let last_known = chain.iter().rposition(|(p, _)| self.contains(p));
        let in_book = last_known.is_some_and(|i| i + 1 == chain.len() && seen.len() <= MAX_PLIES);
        let exit = last_known.and_then(|i| {
            let (before, played) = chain[i];
            Some(Exit { before, played: played?, theory: self.moves(&before) })
        });
        let moves = if in_book { chain.last().map(|(p, _)| self.moves(p)) } else { None };
        Report { opening, in_book, moves: moves.unwrap_or_default(), exit }
    }
}
