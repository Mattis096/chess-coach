//! Moteur d'échecs écrit de zéro, sans dépendance.

pub mod attacks;
pub mod eval;
pub mod explain;
pub mod game;
pub mod judge;
mod magic_numbers;
pub mod movegen;
pub mod openings;
pub mod position;
pub mod san;
pub mod search;
pub mod see;
pub mod threats;
pub mod tt;
pub mod types;
mod zobrist;

pub use eval::{Classical, Evaluation, Evaluator};
pub use game::Game;
pub use movegen::{MoveList, legal_moves, perft};
pub use position::{FenError, Position, START_FEN};
pub use search::{Features, Limits, Searcher};
pub use types::{Bitboard, Color, Move, Piece, PieceType, Square};
