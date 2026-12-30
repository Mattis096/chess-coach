//! Génération de coups strictement légaux (masques d'échec et de clouage).

use std::ops::Deref;

use crate::attacks;
use crate::position::Position;
use crate::types::{Bitboard, Color, Move, PieceType, Square};

/// Le maximum connu pour une position légale est 218 coups.
pub const MAX_MOVES: usize = 256;

pub struct MoveList {
    moves: [Move; MAX_MOVES],
    len: usize,
}

impl MoveList {
    #[inline(always)]
    pub fn new() -> MoveList {
        MoveList { moves: [Move::NONE; MAX_MOVES], len: 0 }
    }
    #[inline(always)]
    fn push(&mut self, mv: Move) {
        self.moves[self.len] = mv;
        self.len += 1;
    }
}

impl Default for MoveList {
    fn default() -> Self {
        Self::new()
    }
}

impl Deref for MoveList {
    type Target = [Move];
    #[inline(always)]
    fn deref(&self) -> &[Move] {
        &self.moves[..self.len]
    }
}

/// Tous les coups légaux.
pub fn legal_moves(pos: &Position) -> MoveList {
    let mut list = MoveList::new();
    generate::<false>(pos, &mut list);
    list
}

/// Captures et promotions en dame seulement, pour la quiescence.
pub fn tactical_moves(pos: &Position) -> MoveList {
    let mut list = MoveList::new();
    generate::<true>(pos, &mut list);
    list
}

pub fn has_legal_move(pos: &Position) -> bool {
    !legal_moves(pos).is_empty()
}

fn generate<const TACTICAL: bool>(pos: &Position, list: &mut MoveList) {
    let us = pos.side();
    let king = pos.king(us);
    let occ = pos.occupied();
    let (own, enemy) = (pos.us(), pos.them());
    let checkers = pos.checkers();

    // Le roi est retiré de l'occupation : il ne se protège pas lui-même d'un glisseur.
    let king_targets = attacks::king(king) & if TACTICAL { enemy } else { !own };
    for to in king_targets {
        if !pos.attackers_to(to, occ ^ king.bb()).intersects(enemy) {
            push(list, king, to, enemy);
        }
    }
    if checkers.more_than_one() {
        return;
    }

    // En échec : capturer la pièce qui donne échec, ou s'interposer.
    let check_mask = match checkers.not_empty() {
        true => attacks::between(king, checkers.first()) | checkers,
        false => Bitboard::ALL,
    };
    let targets = check_mask & if TACTICAL { enemy } else { !own };
    let pinned = pos.pinned(us);

    for from in pos.pieces(us, PieceType::Knight) & !pinned {
        for to in attacks::knight(from) & targets {
            push(list, from, to, enemy);
        }
    }
    for kind in [PieceType::Bishop, PieceType::Rook, PieceType::Queen] {
        for from in pos.pieces(us, kind) {
            let mut dest = attacks::piece(kind, us, from, occ) & targets;
            if pinned.has(from) {
                dest &= attacks::line(king, from);
            }
            for to in dest {
                push(list, from, to, enemy);
            }
        }
    }

    generate_pawns::<TACTICAL>(pos, list, check_mask, pinned);
    if !TACTICAL && checkers.is_empty() {
        generate_castling(pos, list);
    }
}

#[inline(always)]
fn push(list: &mut MoveList, from: Square, to: Square, enemy: Bitboard) {
    let flag = if enemy.has(to) { Move::CAPTURE } else { Move::QUIET };
    list.push(Move::new(from, to, flag));
}

fn generate_pawns<const TACTICAL: bool>(
    pos: &Position,
    list: &mut MoveList,
    check_mask: Bitboard,
    pinned: Bitboard,
) {
    let us = pos.side();
    let king = pos.king(us);
    let empty = !pos.occupied();
    let enemy = pos.them();
    let (last_rank, double_rank) = match us {
        Color::White => (Bitboard::rank(7), Bitboard::rank(3)),
        Color::Black => (Bitboard::rank(0), Bitboard::rank(4)),
    };

    for from in pos.pieces(us, PieceType::Pawn) {
        let allowed =
            if pinned.has(from) { check_mask & attacks::line(king, from) } else { check_mask };

        let single = from.bb().forward(us) & empty;
        let double = single.forward(us) & empty & double_rank;
        let captures = attacks::pawn(us, from) & enemy & allowed;

        for to in captures {
            push_pawn::<TACTICAL>(list, from, to, Move::CAPTURE, last_rank);
        }
        for to in single & allowed {
            if !TACTICAL || last_rank.has(to) {
                push_pawn::<TACTICAL>(list, from, to, Move::QUIET, last_rank);
            }
        }
        if !TACTICAL {
            for to in double & allowed {
                list.push(Move::new(from, to, Move::DOUBLE_PUSH));
            }
        }
        if let Some(ep) = pos.en_passant()
            && attacks::pawn(us, from).has(ep)
            && pos.en_passant_keeps_king_safe(from, ep)
        {
            list.push(Move::new(from, ep, Move::EN_PASSANT));
        }
    }
}

#[inline(always)]
fn push_pawn<const TACTICAL: bool>(
    list: &mut MoveList,
    from: Square,
    to: Square,
    flag: u16,
    last_rank: Bitboard,
) {
    if !last_rank.has(to) {
        list.push(Move::new(from, to, flag));
        return;
    }
    // Dame d'abord, puis cavalier, tour, fou.
    let pieces: &[u16] = if TACTICAL { &[3] } else { &[3, 0, 2, 1] };
    for &p in pieces {
        list.push(Move::new(from, to, Move::PROMOTION | flag | p));
    }
}

/// Roques, classiques ou de Chess960 : seules les cases de départ changent.
fn generate_castling(pos: &Position, list: &mut MoveList) {
    let us = pos.side();
    let king = pos.king(us);
    for (queen_side, flag) in [(false, Move::CASTLE_KING), (true, Move::CASTLE_QUEEN)] {
        if pos.castling() & 1 << (2 * us.idx() + usize::from(queen_side)) == 0 {
            continue;
        }
        let (king_to, rook, rook_to) = pos.castling_squares(us, queen_side);
        let walk = attacks::between(king, king_to) | king_to.bb();
        let slide = attacks::between(rook, rook_to) | rook_to.bb();
        // Ni le roi ni la tour ne gênent leur propre roque. Sans elle, une pièce adverse peut
        // attaquer l'arrivée du roi : elle était clouée sur la rangée.
        let others = pos.occupied() & !king.bb() & !rook.bb();
        if (walk | slide).intersects(others) {
            continue;
        }
        let mut walk = walk;
        if !walk.any(|sq| pos.attackers_to(sq, others).intersects(pos.them())) {
            let to = if pos.chess960() { rook } else { king_to };
            list.push(Move::new(king, to, flag));
        }
    }
}

/// Nombre de feuilles à la profondeur donnée.
pub fn perft(pos: &Position, depth: u32) -> u64 {
    if depth == 0 {
        return 1;
    }
    let moves = legal_moves(pos);
    if depth == 1 {
        return moves.len() as u64;
    }
    moves.iter().map(|&mv| perft(&pos.make(mv), depth - 1)).sum()
}
