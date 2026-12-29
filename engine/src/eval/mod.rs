//! Évaluation statique, derrière un trait : classique, ou réseau NNUE.

mod classical;
pub mod nnue;

pub use classical::Classical;

use crate::position::Position;
use crate::types::{Move, PieceType};
use nnue::{Network, Nnue};

/// Évalue une position en centipions, du point de vue du camp au trait.
///
/// `push` et `pop` encadrent chaque coup de la recherche. L'évaluation classique les ignore ; le
/// NNUE y tient son accumulateur à jour. Un null move ne les appelle pas : les pièces ne bougent
/// pas, seul le point de vue change.
pub trait Evaluator {
    fn evaluate(&mut self, pos: &Position) -> i32;

    /// Nouvelle racine : tout ce qui est incrémental repart de zéro.
    fn reset(&mut self, _root: &Position) {}
    fn push(&mut self, _before: &Position, _mv: Move, _after: &Position) {}
    fn pop(&mut self) {}
}

/// Réseau livré avec le moteur. Fichier vide : évaluation classique seule.
static EMBEDDED: &[u8] = include_bytes!("../../reseaux/reseau.nnue");

/// Évaluation du moteur : NNUE, avec l'évaluation classique pour les finales élémentaires.
///
/// Le réseau n'apprend pas à mater un roi seul : l'entraînement écarte les positions déjà
/// décidées. L'évaluation classique, elle, sait pousser le roi vers le bord.
pub struct Evaluation {
    pub classical: Classical,
    nnue: Option<Nnue>,
    pub use_nnue: bool,
}

impl Default for Evaluation {
    fn default() -> Self {
        Self::new()
    }
}

impl Evaluation {
    pub fn new() -> Evaluation {
        let nnue = Network::parse(EMBEDDED).map(Nnue::new);
        Evaluation { classical: Classical::new(), use_nnue: nnue.is_some(), nnue }
    }

    /// Remplace le réseau. Renvoie `false`, sans rien changer, si le fichier est invalide.
    pub fn load(&mut self, bytes: &[u8]) -> bool {
        let Some(network) = Network::parse(bytes) else { return false };
        self.nnue = Some(Nnue::new(network));
        self.use_nnue = true;
        true
    }

    pub fn has_network(&self) -> bool {
        self.nnue.is_some()
    }

    #[inline(always)]
    fn active(&mut self) -> Option<&mut Nnue> {
        if self.use_nnue { self.nnue.as_mut() } else { None }
    }
}

/// Finale où un camp n'a plus que son roi, ou sans pion et presque sans pièces.
#[inline(always)]
fn elementary(pos: &Position) -> bool {
    let bare = |c| pos.color(c).count() == 1;
    bare(pos.side())
        || bare(!pos.side())
        || (pos.occupied().count() <= 4 && pos.kind(PieceType::Pawn).is_empty())
}

impl Evaluator for Evaluation {
    #[inline]
    fn evaluate(&mut self, pos: &Position) -> i32 {
        if !elementary(pos)
            && let Some(nnue) = self.active()
        {
            let score = nnue.evaluate(pos);
            // Même amortissement que l'évaluation classique à l'approche des 50 coups.
            let score = score * (220 - i32::from(pos.halfmove().min(100))) / 220;
            return score.clamp(-20_000, 20_000);
        }
        self.classical.evaluate(pos)
    }

    #[inline]
    fn reset(&mut self, root: &Position) {
        if let Some(nnue) = self.active() {
            nnue.reset(root);
        }
    }

    #[inline]
    fn push(&mut self, before: &Position, mv: Move, after: &Position) {
        if let Some(nnue) = self.active() {
            nnue.push(before, mv, after);
        }
    }

    #[inline]
    fn pop(&mut self) {
        if let Some(nnue) = self.active() {
            nnue.pop();
        }
    }
}
