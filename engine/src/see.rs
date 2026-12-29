//! Static Exchange Evaluation : bilan matériel d'une suite de prises sur une même case.
//!
//! Les clouages sont ignorés : c'est une estimation. Les explications la recoupent toujours
//! avec la recherche.

use crate::attacks;
use crate::position::Position;
use crate::types::{Bitboard, Color, Move, PieceType, Square};

/// Valeurs d'échange, indexées par `PieceType`. Le roi vaut plus que tout le reste.
pub const VALUES: [i32; 6] = [100, 320, 330, 500, 950, 20_000];

#[inline(always)]
pub fn value(kind: PieceType) -> i32 {
    VALUES[kind.idx()]
}

/// Gain immédiat du coup et pièce qui se retrouve exposée sur la case d'arrivée.
#[inline(always)]
fn first_step(pos: &Position, mv: Move) -> (i32, PieceType) {
    let mover = pos.piece_on(mv.from()).kind().unwrap_or(PieceType::Pawn);
    let gain = pos.captured(mv).map_or(0, value);
    match mv.promotion() {
        Some(p) => (gain + value(p) - value(PieceType::Pawn), p),
        None => (gain, mover),
    }
}

struct Exchange<'a> {
    pos: &'a Position,
    sq: Square,
    occ: Bitboard,
    attackers: Bitboard,
}

impl<'a> Exchange<'a> {
    #[inline(always)]
    fn new(pos: &'a Position, mv: Move) -> Exchange<'a> {
        let sq = mv.to();
        let mut occ = (pos.occupied() ^ mv.from().bb()) | sq.bb();
        if mv.is_en_passant() {
            occ ^= sq.forward(!pos.side()).bb();
        }
        let attackers = pos.attackers_to(sq, occ) & occ;
        Exchange { pos, sq, occ, attackers }
    }

    /// Retire la moins chère des pièces de `side` qui attaquent la case.
    #[inline(always)]
    fn pop_cheapest(&mut self, side: Color) -> Option<PieceType> {
        let mine = self.attackers & self.pos.color(side);
        if mine.is_empty() {
            return None;
        }
        let kind = PieceType::ALL
            .into_iter()
            .find(|&k| mine.intersects(self.pos.kind(k)))
            .unwrap_or(PieceType::King);
        // Le roi ne peut pas reprendre une pièce encore défendue.
        if kind == PieceType::King && self.attackers.intersects(self.pos.color(!side)) {
            return None;
        }
        self.occ ^= (mine & self.pos.kind(kind)).first().bb();
        // Découvre les glisseurs situés derrière.
        let queens = self.pos.kind(PieceType::Queen);
        if matches!(kind, PieceType::Pawn | PieceType::Bishop | PieceType::Queen) {
            let diag = self.pos.kind(PieceType::Bishop) | queens;
            self.attackers |= attacks::bishop(self.sq, self.occ) & diag;
        }
        if matches!(kind, PieceType::Rook | PieceType::Queen) {
            let orth = self.pos.kind(PieceType::Rook) | queens;
            self.attackers |= attacks::rook(self.sq, self.occ) & orth;
        }
        self.attackers &= self.occ;
        Some(kind)
    }
}

/// Bilan exact, en centipions, pour le camp qui joue `mv`.
pub fn see(pos: &Position, mv: Move) -> i32 {
    if mv.is_castle() {
        return 0;
    }
    let mut gains = [0i32; 34];
    let (first, mut on_square) = first_step(pos, mv);
    gains[0] = first;
    let mut exchange = Exchange::new(pos, mv);
    let mut side = !pos.side();
    let mut n = 0;
    while let Some(kind) = exchange.pop_cheapest(side) {
        n += 1;
        gains[n] = value(on_square) - gains[n - 1];
        on_square = kind;
        side = !side;
    }
    // Chaque camp peut s'arrêter quand continuer lui coûterait.
    while n > 0 {
        gains[n - 1] = -(-gains[n - 1]).max(gains[n]);
        n -= 1;
    }
    gains[0]
}

/// `see(pos, mv) >= threshold`, avec sortie anticipée.
pub fn see_ge(pos: &Position, mv: Move, threshold: i32) -> bool {
    if mv.is_castle() {
        return threshold <= 0;
    }
    let (first, on_square) = first_step(pos, mv);
    let mut balance = first - threshold;
    if balance < 0 {
        return false;
    }
    balance -= value(on_square);
    if balance >= 0 {
        return true;
    }
    let us = pos.side();
    let mut exchange = Exchange::new(pos, mv);
    let mut side = !us;
    while let Some(kind) = exchange.pop_cheapest(side) {
        side = !side;
        balance = -balance - 1 - value(kind);
        if balance >= 0 {
            break;
        }
    }
    side != us
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::movegen::legal_moves;

    fn see_of(fen: &str, uci: &str) -> i32 {
        let pos = Position::from_fen(fen).unwrap();
        let mv = *legal_moves(&pos).iter().find(|m| m.to_string() == uci).unwrap();
        see(&pos, mv)
    }

    #[test]
    fn echanges_connus() {
        // Tour contre pion non défendu, puis pion défendu.
        assert_eq!(see_of("4k3/8/8/4p3/8/8/8/K3R3 w - - 0 1", "e1e5"), 100);
        assert_eq!(see_of("4k3/8/3p4/4p3/8/8/8/K3R3 w - - 0 1", "e1e5"), 100 - 500);
        // Batterie de tours : la seconde reprend à travers la première.
        assert_eq!(see_of("4r1k1/8/8/4p3/8/8/4R3/K3R3 w - - 0 1", "e2e5"), 100);
        // Coup calme vers une case battue par un pion.
        assert_eq!(see_of("4k3/8/3p4/8/8/3N4/8/K7 w - - 0 1", "d3e5"), -320);
        // Prise en passant défendue : pion contre pion.
        assert_eq!(see_of("4k3/2p5/8/3pP3/8/8/8/K7 w - d6 0 1", "e5d6"), 0);
        // Le roi ne reprend pas une pièce défendue.
        assert_eq!(see_of("4k3/4p3/8/8/8/8/4R3/K3R3 w - - 0 1", "e2e7"), 100);
    }

    /// Les deux implémentations doivent toujours être d'accord.
    #[test]
    fn see_ge_coherent_avec_see() {
        let mut seed = 0x5EEDu64;
        let mut checked = 0;
        for fen in [
            crate::START_FEN,
            "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
            "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1",
        ] {
            for _ in 0..200 {
                let mut pos = Position::from_fen(fen).unwrap();
                for _ in 0..60 {
                    let moves = legal_moves(&pos);
                    if moves.is_empty() {
                        break;
                    }
                    for &mv in moves.iter() {
                        let exact = see(&pos, mv);
                        for t in [exact - 1, exact, exact + 1, -300, -50, 0, 1, 100, 400] {
                            let fen = pos.to_fen();
                            assert_eq!(see_ge(&pos, mv, t), exact >= t, "{mv} seuil {t} {fen}");
                            checked += 1;
                        }
                    }
                    seed ^= seed << 13;
                    seed ^= seed >> 7;
                    seed ^= seed << 17;
                    pos = pos.make(moves[seed as usize % moves.len()]);
                }
            }
        }
        assert!(checked > 500_000);
    }
}
