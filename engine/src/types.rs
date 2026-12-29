//! Types de base : couleurs, pièces, cases, coups, bitboards.

use std::fmt;
use std::ops::{BitAnd, BitAndAssign, BitOr, BitOrAssign, BitXor, BitXorAssign, Not};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u8)]
pub enum Color {
    White = 0,
    Black = 1,
}

impl Color {
    #[inline(always)]
    pub const fn idx(self) -> usize {
        self as usize
    }
}

impl Not for Color {
    type Output = Color;
    #[inline(always)]
    fn not(self) -> Color {
        match self {
            Color::White => Color::Black,
            Color::Black => Color::White,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
#[repr(u8)]
pub enum PieceType {
    Pawn = 0,
    Knight = 1,
    Bishop = 2,
    Rook = 3,
    Queen = 4,
    King = 5,
}

impl PieceType {
    pub const ALL: [PieceType; 6] = [
        PieceType::Pawn,
        PieceType::Knight,
        PieceType::Bishop,
        PieceType::Rook,
        PieceType::Queen,
        PieceType::King,
    ];

    #[inline(always)]
    pub const fn idx(self) -> usize {
        self as usize
    }

    pub fn from_char(c: char) -> Option<PieceType> {
        Some(match c.to_ascii_lowercase() {
            'p' => PieceType::Pawn,
            'n' => PieceType::Knight,
            'b' => PieceType::Bishop,
            'r' => PieceType::Rook,
            'q' => PieceType::Queen,
            'k' => PieceType::King,
            _ => return None,
        })
    }

    pub const fn to_char(self) -> char {
        ['p', 'n', 'b', 'r', 'q', 'k'][self as usize]
    }
}

/// Pièce colorée sur un octet : `couleur * 6 + type`, 12 pour une case vide.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Piece(u8);

impl Piece {
    pub const NONE: Piece = Piece(12);

    #[inline(always)]
    pub const fn new(color: Color, kind: PieceType) -> Piece {
        Piece(color as u8 * 6 + kind as u8)
    }

    #[inline(always)]
    pub const fn is_none(self) -> bool {
        self.0 == 12
    }

    /// 0 à 11 pour une pièce, 12 pour une case vide.
    #[inline(always)]
    pub const fn idx(self) -> usize {
        self.0 as usize
    }

    #[inline(always)]
    pub fn kind(self) -> Option<PieceType> {
        if self.is_none() { None } else { Some(PieceType::ALL[(self.0 % 6) as usize]) }
    }

    #[inline(always)]
    pub fn color(self) -> Option<Color> {
        match self.0 {
            0..=5 => Some(Color::White),
            6..=11 => Some(Color::Black),
            _ => None,
        }
    }

    pub fn to_char(self) -> char {
        match (self.kind(), self.color()) {
            (Some(k), Some(Color::White)) => k.to_char().to_ascii_uppercase(),
            (Some(k), _) => k.to_char(),
            _ => '.',
        }
    }
}

/// Case de 0 (a1) à 63 (h8), rangée par rangée.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub struct Square(pub u8);

impl Square {
    #[inline(always)]
    pub const fn new(file: u8, rank: u8) -> Square {
        Square(rank * 8 + file)
    }
    #[inline(always)]
    pub const fn idx(self) -> usize {
        self.0 as usize
    }
    #[inline(always)]
    pub const fn file(self) -> u8 {
        self.0 & 7
    }
    #[inline(always)]
    pub const fn rank(self) -> u8 {
        self.0 >> 3
    }
    #[inline(always)]
    pub const fn bb(self) -> Bitboard {
        Bitboard(1 << self.0)
    }
    /// Case vue depuis le camp donné : rangée retournée pour les noirs.
    #[inline(always)]
    pub const fn relative(self, color: Color) -> Square {
        match color {
            Color::White => self,
            Color::Black => Square(self.0 ^ 56),
        }
    }
    /// Case une rangée devant, du point de vue du camp donné.
    #[inline(always)]
    pub const fn forward(self, color: Color) -> Square {
        match color {
            Color::White => Square(self.0.wrapping_add(8)),
            Color::Black => Square(self.0.wrapping_sub(8)),
        }
    }
    /// Distance du roi (Tchebychev).
    pub const fn distance(self, other: Square) -> u8 {
        let df = self.file().abs_diff(other.file());
        let dr = self.rank().abs_diff(other.rank());
        if df > dr { df } else { dr }
    }

    pub fn parse(s: &str) -> Option<Square> {
        match s.as_bytes() {
            [f @ b'a'..=b'h', r @ b'1'..=b'8'] => Some(Square::new(f - b'a', r - b'1')),
            _ => None,
        }
    }
}

impl fmt::Display for Square {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}{}", (b'a' + self.file()) as char, (b'1' + self.rank()) as char)
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Default, Debug)]
pub struct Bitboard(pub u64);

impl Bitboard {
    pub const EMPTY: Bitboard = Bitboard(0);
    pub const ALL: Bitboard = Bitboard(!0);
    pub const FILE_A: Bitboard = Bitboard(0x0101_0101_0101_0101);
    pub const FILE_H: Bitboard = Bitboard(0x8080_8080_8080_8080);

    #[inline(always)]
    pub const fn file(f: u8) -> Bitboard {
        Bitboard(Self::FILE_A.0 << f)
    }
    #[inline(always)]
    pub const fn rank(r: u8) -> Bitboard {
        Bitboard(0xFF << (r * 8))
    }
    #[inline(always)]
    pub const fn is_empty(self) -> bool {
        self.0 == 0
    }
    #[inline(always)]
    pub const fn not_empty(self) -> bool {
        self.0 != 0
    }
    #[inline(always)]
    pub const fn count(self) -> u32 {
        self.0.count_ones()
    }
    #[inline(always)]
    pub const fn more_than_one(self) -> bool {
        self.0 & self.0.wrapping_sub(1) != 0
    }
    #[inline(always)]
    pub const fn has(self, sq: Square) -> bool {
        self.0 >> sq.0 & 1 != 0
    }
    /// Première case. Appel interdit sur un bitboard vide.
    #[inline(always)]
    pub fn first(self) -> Square {
        debug_assert!(self.not_empty());
        Square(self.0.trailing_zeros() as u8 & 63)
    }
    /// Décale d'une rangée vers l'avant du camp donné.
    #[inline(always)]
    pub const fn forward(self, color: Color) -> Bitboard {
        match color {
            Color::White => Bitboard(self.0 << 8),
            Color::Black => Bitboard(self.0 >> 8),
        }
    }
    /// Décale d'une colonne vers la droite (h), sans repli.
    #[inline(always)]
    pub const fn east(self) -> Bitboard {
        Bitboard((self.0 & !Self::FILE_H.0) << 1)
    }
    /// Décale d'une colonne vers la gauche (a), sans repli.
    #[inline(always)]
    pub const fn west(self) -> Bitboard {
        Bitboard((self.0 & !Self::FILE_A.0) >> 1)
    }
}

macro_rules! bit_ops {
    ($($op:ident $f:ident $aop:ident $af:ident $t:tt),*) => {$(
        impl $op for Bitboard {
            type Output = Bitboard;
            #[inline(always)]
            fn $f(self, o: Bitboard) -> Bitboard { Bitboard(self.0 $t o.0) }
        }
        impl $aop for Bitboard {
            #[inline(always)]
            fn $af(&mut self, o: Bitboard) { self.0 = self.0 $t o.0; }
        }
    )*};
}
bit_ops!(BitAnd bitand BitAndAssign bitand_assign &,
         BitOr bitor BitOrAssign bitor_assign |,
         BitXor bitxor BitXorAssign bitxor_assign ^);

impl Not for Bitboard {
    type Output = Bitboard;
    #[inline(always)]
    fn not(self) -> Bitboard {
        Bitboard(!self.0)
    }
}

/// Parcourt les cases de la plus petite à la plus grande.
impl Iterator for Bitboard {
    type Item = Square;
    #[inline(always)]
    fn next(&mut self) -> Option<Square> {
        if self.0 == 0 {
            return None;
        }
        let sq = Square(self.0.trailing_zeros() as u8);
        self.0 &= self.0 - 1;
        Some(sq)
    }
}

/// Coup sur 16 bits : départ (6), arrivée (6), nature (4).
#[derive(Clone, Copy, PartialEq, Eq, Default)]
pub struct Move(pub u16);

impl Move {
    pub const NONE: Move = Move(0);

    pub const QUIET: u16 = 0;
    pub const DOUBLE_PUSH: u16 = 1;
    pub const CASTLE_KING: u16 = 2;
    pub const CASTLE_QUEEN: u16 = 3;
    pub const CAPTURE: u16 = 4;
    pub const EN_PASSANT: u16 = 5;
    /// Bit 3 : promotion. Bits 0 et 1 : pièce. Bit 2 : capture.
    pub const PROMOTION: u16 = 8;

    #[inline(always)]
    pub const fn new(from: Square, to: Square, flag: u16) -> Move {
        Move(from.0 as u16 | (to.0 as u16) << 6 | flag << 12)
    }
    #[inline(always)]
    pub const fn from(self) -> Square {
        Square((self.0 & 63) as u8)
    }
    #[inline(always)]
    pub const fn to(self) -> Square {
        Square((self.0 >> 6 & 63) as u8)
    }
    #[inline(always)]
    pub const fn flag(self) -> u16 {
        self.0 >> 12
    }
    #[inline(always)]
    pub const fn is_none(self) -> bool {
        self.0 == 0
    }
    #[inline(always)]
    pub const fn is_capture(self) -> bool {
        self.flag() & Self::CAPTURE != 0
    }
    #[inline(always)]
    pub const fn is_en_passant(self) -> bool {
        self.flag() == Self::EN_PASSANT
    }
    #[inline(always)]
    pub const fn is_castle(self) -> bool {
        matches!(self.flag(), Self::CASTLE_KING | Self::CASTLE_QUEEN)
    }
    #[inline(always)]
    pub fn promotion(self) -> Option<PieceType> {
        if self.flag() & Self::PROMOTION == 0 {
            return None;
        }
        Some(PieceType::ALL[1 + (self.flag() & 3) as usize])
    }
    /// Ni capture, ni promotion.
    #[inline(always)]
    pub const fn is_quiet(self) -> bool {
        self.flag() < Self::CAPTURE
    }
}

/// Notation UCI : `e2e4`, `e7e8q`.
impl fmt::Display for Move {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.is_none() {
            return write!(f, "0000");
        }
        write!(f, "{}{}", self.from(), self.to())?;
        match self.promotion() {
            Some(p) => write!(f, "{}", p.to_char()),
            None => Ok(()),
        }
    }
}

impl fmt::Debug for Move {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Display::fmt(self, f)
    }
}
