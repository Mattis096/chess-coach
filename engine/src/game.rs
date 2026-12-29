//! Partie : position courante et clés des positions précédentes, pour les répétitions.

use crate::movegen::legal_moves;
use crate::position::{FenError, Position};
use crate::types::Move;

#[derive(Clone)]
pub struct Game {
    pub pos: Position,
    /// Clés de toutes les positions jouées, la courante en dernier.
    pub keys: Vec<u64>,
}

impl Game {
    pub fn new(pos: Position) -> Game {
        Game { pos, keys: vec![pos.key()] }
    }

    pub fn from_fen(fen: &str) -> Result<Game, FenError> {
        Position::from_fen(fen).map(Game::new)
    }

    pub fn play(&mut self, mv: Move) {
        self.pos = self.pos.make(mv);
        self.keys.push(self.pos.key());
    }

    /// Joue un coup en notation UCI s'il est légal.
    pub fn play_uci(&mut self, text: &str) -> bool {
        let found = legal_moves(&self.pos).iter().copied().find(|m| m.to_string() == text);
        if let Some(mv) = found {
            self.play(mv);
        }
        found.is_some()
    }

    /// Nombre d'apparitions de la position courante, elle comprise.
    pub fn repetitions(&self) -> usize {
        let key = self.pos.key();
        self.keys.iter().filter(|&&k| k == key).count()
    }
}
