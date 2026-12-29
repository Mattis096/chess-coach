//! Tables d'attaque, toutes calculées à la compilation.
//!
//! Glisseurs : magic bitboards « fancy ». Un nombre magique invalide fait échouer la
//! compilation, voir `build_sliders`.

use crate::magic_numbers::{BISHOP_MAGICS, ROOK_MAGICS};
use crate::types::{Bitboard, Color, PieceType, Square};

const ROOK_DIRS: [(i8, i8); 4] = [(1, 0), (-1, 0), (0, 1), (0, -1)];
const BISHOP_DIRS: [(i8, i8); 4] = [(1, 1), (1, -1), (-1, 1), (-1, -1)];

/// Attaques de glisseur par parcours de rayons. Lent : construction des tables et tests.
pub const fn slow_slider(sq: usize, occ: u64, dirs: &[(i8, i8); 4], mask_only: bool) -> u64 {
    let mut out = 0u64;
    let mut d = 0;
    while d < 4 {
        let (df, dr) = dirs[d];
        let mut f = (sq % 8) as i8 + df;
        let mut r = (sq / 8) as i8 + dr;
        while f >= 0 && f < 8 && r >= 0 && r < 8 {
            let (nf, nr) = (f + df, r + dr);
            if mask_only && !(nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
                break;
            }
            let bit = 1u64 << (r * 8 + f);
            out |= bit;
            if occ & bit != 0 {
                break;
            }
            f = nf;
            r = nr;
        }
        d += 1;
    }
    out
}

pub const fn slow_rook(sq: usize, occ: u64) -> u64 {
    slow_slider(sq, occ, &ROOK_DIRS, false)
}

pub const fn slow_bishop(sq: usize, occ: u64) -> u64 {
    slow_slider(sq, occ, &BISHOP_DIRS, false)
}

#[derive(Clone, Copy)]
struct Magic {
    mask: u64,
    factor: u64,
    offset: u32,
    shift: u32,
}

impl Magic {
    #[inline(always)]
    const fn index(&self, occ: u64) -> usize {
        self.offset as usize + ((occ & self.mask).wrapping_mul(self.factor) >> self.shift) as usize
    }
}

struct Sliders<const N: usize> {
    magics: [Magic; 64],
    attacks: [u64; N],
}

const fn build_sliders<const N: usize>(factors: &[u64; 64], dirs: &[(i8, i8); 4]) -> Sliders<N> {
    let mut magics = [Magic { mask: 0, factor: 0, offset: 0, shift: 0 }; 64];
    let mut attacks = [0u64; N];
    let mut offset = 0;
    let mut sq = 0;
    while sq < 64 {
        let mask = slow_slider(sq, 0, dirs, true);
        let bits = mask.count_ones();
        let magic = Magic { mask, factor: factors[sq], offset, shift: 64 - bits };
        magics[sq] = magic;
        // Énumère tous les sous-ensembles du masque (Carry-Rippler).
        let mut occ = 0u64;
        loop {
            let att = slow_slider(sq, occ, dirs, false);
            let slot = magic.index(occ);
            assert!(attacks[slot] == 0 || attacks[slot] == att, "nombre magique invalide");
            attacks[slot] = att;
            occ = occ.wrapping_sub(mask) & mask;
            if occ == 0 {
                break;
            }
        }
        offset += 1 << bits;
        sq += 1;
    }
    assert!(offset as usize == N, "taille de table incorrecte");
    Sliders { magics, attacks }
}

#[allow(long_running_const_eval)]
static ROOK: Sliders<102_400> = build_sliders(&ROOK_MAGICS, &ROOK_DIRS);
#[allow(long_running_const_eval)]
static BISHOP: Sliders<5_248> = build_sliders(&BISHOP_MAGICS, &BISHOP_DIRS);

const fn build_leaper(deltas: &[(i8, i8); 8]) -> [Bitboard; 64] {
    let mut out = [Bitboard(0); 64];
    let mut sq = 0;
    while sq < 64 {
        let mut i = 0;
        while i < 8 {
            let f = (sq % 8) as i8 + deltas[i].0;
            let r = (sq / 8) as i8 + deltas[i].1;
            if f >= 0 && f < 8 && r >= 0 && r < 8 {
                out[sq].0 |= 1 << (r * 8 + f);
            }
            i += 1;
        }
        sq += 1;
    }
    out
}

static KNIGHT: [Bitboard; 64] =
    build_leaper(&[(1, 2), (2, 1), (2, -1), (1, -2), (-1, -2), (-2, -1), (-2, 1), (-1, 2)]);
static KING: [Bitboard; 64] =
    build_leaper(&[(1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0), (-1, -1), (0, -1), (1, -1)]);

static PAWN: [[Bitboard; 64]; 2] = {
    let mut out = [[Bitboard(0); 64]; 2];
    let mut sq = 0;
    while sq < 64 {
        let bb = Bitboard(1 << sq);
        out[0][sq] = Bitboard(bb.east().0 << 8 | bb.west().0 << 8);
        out[1][sq] = Bitboard(bb.east().0 >> 8 | bb.west().0 >> 8);
        sq += 1;
    }
    out
};

/// `[0]` : cases strictement entre deux cases alignées. `[1]` : ligne entière qui les porte.
static LINES: [[[Bitboard; 64]; 64]; 2] = {
    let mut out = [[[Bitboard(0); 64]; 64]; 2];
    let mut a = 0;
    while a < 64 {
        let mut b = 0;
        while b < 64 {
            let (ba, bb) = (1u64 << a, 1u64 << b);
            if a != b {
                if slow_rook(a, 0) & bb != 0 {
                    out[0][a][b] = Bitboard(slow_rook(a, bb) & slow_rook(b, ba));
                    out[1][a][b] = Bitboard(slow_rook(a, 0) & slow_rook(b, 0) | ba | bb);
                } else if slow_bishop(a, 0) & bb != 0 {
                    out[0][a][b] = Bitboard(slow_bishop(a, bb) & slow_bishop(b, ba));
                    out[1][a][b] = Bitboard(slow_bishop(a, 0) & slow_bishop(b, 0) | ba | bb);
                }
            }
            b += 1;
        }
        a += 1;
    }
    out
};

#[inline(always)]
pub fn knight(sq: Square) -> Bitboard {
    KNIGHT[sq.idx()]
}
#[inline(always)]
pub fn king(sq: Square) -> Bitboard {
    KING[sq.idx()]
}
/// Cases attaquées par un pion de ce camp.
#[inline(always)]
pub fn pawn(color: Color, sq: Square) -> Bitboard {
    PAWN[color.idx()][sq.idx()]
}
#[inline(always)]
pub fn rook(sq: Square, occ: Bitboard) -> Bitboard {
    Bitboard(ROOK.attacks[ROOK.magics[sq.idx()].index(occ.0)])
}
#[inline(always)]
pub fn bishop(sq: Square, occ: Bitboard) -> Bitboard {
    Bitboard(BISHOP.attacks[BISHOP.magics[sq.idx()].index(occ.0)])
}
#[inline(always)]
pub fn queen(sq: Square, occ: Bitboard) -> Bitboard {
    rook(sq, occ) | bishop(sq, occ)
}
/// Attaques d'une pièce quelconque, pion compris.
#[inline(always)]
pub fn piece(kind: PieceType, color: Color, sq: Square, occ: Bitboard) -> Bitboard {
    match kind {
        PieceType::Pawn => pawn(color, sq),
        PieceType::Knight => knight(sq),
        PieceType::Bishop => bishop(sq, occ),
        PieceType::Rook => rook(sq, occ),
        PieceType::Queen => queen(sq, occ),
        PieceType::King => king(sq),
    }
}
/// Attaques de tous les pions d'un camp.
#[inline(always)]
pub fn pawns(color: Color, pawns: Bitboard) -> Bitboard {
    (pawns.east() | pawns.west()).forward(color)
}
/// Cases strictement entre deux cases alignées, vide sinon.
#[inline(always)]
pub fn between(a: Square, b: Square) -> Bitboard {
    LINES[0][a.idx()][b.idx()]
}
/// Ligne complète passant par deux cases, vide si elles ne sont pas alignées.
#[inline(always)]
pub fn line(a: Square, b: Square) -> Bitboard {
    LINES[1][a.idx()][b.idx()]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn magiques_identiques_aux_rayons() {
        let mut occ = 0x1234_5678_9ABC_DEF1u64;
        for _ in 0..20_000 {
            occ ^= occ << 13;
            occ ^= occ >> 7;
            occ ^= occ << 17;
            let sparse = occ & occ.rotate_left(23);
            for sq in 0..64u8 {
                assert_eq!(rook(Square(sq), Bitboard(sparse)).0, slow_rook(sq.into(), sparse));
                assert_eq!(bishop(Square(sq), Bitboard(sparse)).0, slow_bishop(sq.into(), sparse));
            }
        }
    }

    #[test]
    fn lignes_et_intervalles() {
        let sq = |s| Square::parse(s).unwrap();
        assert_eq!(between(sq("a1"), sq("d4")), sq("b2").bb() | sq("c3").bb());
        assert_eq!(between(sq("a1"), sq("b3")), Bitboard::EMPTY);
        assert_eq!(line(sq("c1"), sq("c5")), Bitboard::file(2));
        assert_eq!(between(sq("e1"), sq("e2")), Bitboard::EMPTY);
    }
}
