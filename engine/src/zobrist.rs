//! Clés de Zobrist, tirées à la compilation avec splitmix64 et une graine fixe.

use crate::types::{Color, Piece, Square};

struct Keys {
    pieces: [[u64; 64]; 12],
    castling: [u64; 16],
    en_passant: [u64; 8],
    black_to_move: u64,
}

const fn splitmix(state: u64) -> (u64, u64) {
    let state = state.wrapping_add(0x9E37_79B9_7F4A_7C15);
    let mut z = state;
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    (state, z ^ (z >> 31))
}

static KEYS: Keys = {
    let mut k =
        Keys { pieces: [[0; 64]; 12], castling: [0; 16], en_passant: [0; 8], black_to_move: 0 };
    let mut s = 0x0C0A_C4EC_5EED;
    let mut i = 0;
    while i < 12 * 64 {
        (s, k.pieces[i / 64][i % 64]) = splitmix(s);
        i += 1;
    }
    i = 0;
    while i < 16 {
        (s, k.castling[i]) = splitmix(s);
        i += 1;
    }
    i = 0;
    while i < 8 {
        (s, k.en_passant[i]) = splitmix(s);
        i += 1;
    }
    (_, k.black_to_move) = splitmix(s);
    k
};

#[inline(always)]
pub fn piece(p: Piece, sq: Square) -> u64 {
    KEYS.pieces[p.idx()][sq.idx()]
}
#[inline(always)]
pub fn castling(rights: u8) -> u64 {
    KEYS.castling[rights as usize & 15]
}
#[inline(always)]
pub fn en_passant(sq: Option<Square>) -> u64 {
    match sq {
        Some(sq) => KEYS.en_passant[sq.file() as usize],
        None => 0,
    }
}
#[inline(always)]
pub fn side(color: Color) -> u64 {
    match color {
        Color::White => 0,
        Color::Black => KEYS.black_to_move,
    }
}
