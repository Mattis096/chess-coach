//! Position : représentation, FEN, application d'un coup.
//!
//! `Position` est copiée à chaque coup (copy-make) : pas de logique d'annulation à maintenir.

use std::fmt;

use crate::attacks;
use crate::types::{Bitboard, Color, Move, Piece, PieceType, Square};
use crate::zobrist;

pub const START_FEN: &str = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

/// Tours de roque des parties classiques, dans l'ordre des droits : `K`, `Q`, `k`, `q`.
const CLASSICAL_ROOKS: [Square; 4] = [Square(7), Square(0), Square(63), Square(56)];

#[derive(Clone, Copy)]
pub struct Position {
    by_type: [Bitboard; 6],
    by_color: [Bitboard; 2],
    board: [Piece; 64],
    side: Color,
    /// Droits de roque, un bit chacun : `K`, `Q`, `k`, `q`.
    castling: u8,
    /// Case de départ de la tour de chaque droit de roque.
    castling_rooks: [Square; 4],
    /// Chess960 : droits notés par la colonne des tours, et roque noté du roi vers sa tour.
    chess960: bool,
    /// Case de prise en passant, seulement si la prise est réellement légale.
    en_passant: Option<Square>,
    halfmove: u16,
    fullmove: u16,
    /// Demi-coups depuis le dernier null move : borne la recherche de répétitions.
    since_null: u16,
    key: u64,
    pawn_key: u64,
    checkers: Bitboard,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FenError {
    Fields,
    Board,
    Kings,
    Pawns,
    TooManyPieces,
    Side,
    Castling,
    EnPassant,
    Counters,
    OpponentInCheck,
}

impl fmt::Display for FenError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            FenError::Fields => "nombre de champs incorrect",
            FenError::Board => "description de l'échiquier invalide",
            FenError::Kings => "il faut exactement un roi par camp",
            FenError::Pawns => "pion sur la première ou la dernière rangée",
            FenError::TooManyPieces => "nombre de pièces impossible",
            FenError::Side => "trait invalide",
            FenError::Castling => "droits de roque invalides",
            FenError::EnPassant => "case de prise en passant invalide",
            FenError::Counters => "compteurs invalides",
            FenError::OpponentInCheck => "le camp qui n'a pas le trait est en échec",
        })
    }
}

impl std::error::Error for FenError {}

impl Position {
    pub fn startpos() -> Position {
        Position::from_fen(START_FEN).expect("FEN de départ valide")
    }

    /// Lit un FEN complet, ou réduit à ses 4 premiers champs (compteurs `0 1`).
    pub fn from_fen(fen: &str) -> Result<Position, FenError> {
        let fields: Vec<&str> = fen.split_ascii_whitespace().collect();
        if fields.len() != 4 && fields.len() != 6 {
            return Err(FenError::Fields);
        }
        let mut pos = Position {
            by_type: [Bitboard::EMPTY; 6],
            by_color: [Bitboard::EMPTY; 2],
            board: [Piece::NONE; 64],
            side: Color::White,
            castling: 0,
            castling_rooks: CLASSICAL_ROOKS,
            chess960: false,
            en_passant: None,
            halfmove: 0,
            fullmove: 1,
            since_null: 0,
            key: 0,
            pawn_key: 0,
            checkers: Bitboard::EMPTY,
        };

        let ranks: Vec<&str> = fields[0].split('/').collect();
        if ranks.len() != 8 {
            return Err(FenError::Board);
        }
        for (i, row) in ranks.iter().enumerate() {
            let rank = 7 - i as u8;
            let mut file = 0u8;
            let mut last_was_digit = false;
            for c in row.chars() {
                if let Some(n) = c.to_digit(10) {
                    if n == 0 || n == 9 || last_was_digit {
                        return Err(FenError::Board);
                    }
                    file += n as u8;
                    last_was_digit = true;
                } else {
                    let kind = PieceType::from_char(c).ok_or(FenError::Board)?;
                    if file >= 8 {
                        return Err(FenError::Board);
                    }
                    let color = if c.is_ascii_uppercase() { Color::White } else { Color::Black };
                    pos.put(Piece::new(color, kind), Square::new(file, rank));
                    file += 1;
                    last_was_digit = false;
                }
                if file > 8 {
                    return Err(FenError::Board);
                }
            }
            if file != 8 {
                return Err(FenError::Board);
            }
        }
        pos.check_material()?;

        pos.side = match fields[1] {
            "w" => Color::White,
            "b" => Color::Black,
            _ => return Err(FenError::Side),
        };

        if fields[2] != "-" {
            // `HAha` : colonnes des tours, en Chess960. Les deux écritures ne se mélangent pas.
            pos.chess960 = fields[2].chars().all(|c| matches!(c, 'A'..='H' | 'a'..='h'));
            for c in fields[2].chars() {
                let right = match c {
                    'K' => 0,
                    'Q' => 1,
                    'k' => 2,
                    'q' => 3,
                    _ if pos.chess960 => {
                        let (color, first, rank) = match c.is_ascii_uppercase() {
                            true => (Color::White, b'A', 0),
                            false => (Color::Black, b'a', 7),
                        };
                        let rook = Square::new(c as u8 - first, rank);
                        let queen_side = rook.file() < pos.king(color).file();
                        let right = 2 * color.idx() + usize::from(queen_side);
                        pos.castling_rooks[right] = rook;
                        right
                    }
                    _ => return Err(FenError::Castling),
                };
                if pos.castling & 1 << right != 0 {
                    return Err(FenError::Castling);
                }
                pos.castling |= 1 << right;
            }
            if fields[2].is_empty() {
                return Err(FenError::Castling);
            }
        }
        pos.drop_impossible_castling();

        let ep = match fields[3] {
            "-" => None,
            s => {
                let sq = Square::parse(s).ok_or(FenError::EnPassant)?;
                let expected = if pos.side == Color::White { 5 } else { 2 };
                if sq.rank() != expected {
                    return Err(FenError::EnPassant);
                }
                Some(sq)
            }
        };

        if fields.len() == 6 {
            let half: u16 = fields[4].parse().map_err(|_| FenError::Counters)?;
            let full: u16 = fields[5].parse().map_err(|_| FenError::Counters)?;
            // Au-delà de 75 coups la partie est nulle d'office ; un compteur énorme est suspect.
            if half > 150 || full > 10_000 {
                return Err(FenError::Counters);
            }
            pos.halfmove = half;
            pos.fullmove = full.max(1);
            pos.since_null = half;
        }

        if pos.attackers_to(pos.king(!pos.side), pos.occupied()).intersects(pos.us()) {
            return Err(FenError::OpponentInCheck);
        }
        pos.checkers = pos.attackers_to(pos.king(pos.side), pos.occupied()) & pos.them();

        // Beaucoup de sites notent la case après toute poussée double : on ne garde que les
        // prises légales, pour que deux positions équivalentes aient la même clé.
        pos.en_passant = ep.filter(|&sq| pos.en_passant_is_legal(sq));
        (pos.key, pos.pawn_key) = pos.compute_keys();
        Ok(pos)
    }

    fn check_material(&self) -> Result<(), FenError> {
        if (self.kind(PieceType::Pawn) & (Bitboard::rank(0) | Bitboard::rank(7))).not_empty() {
            return Err(FenError::Pawns);
        }
        for color in [Color::White, Color::Black] {
            let n = |k| self.pieces(color, k).count() as i32;
            if n(PieceType::King) != 1 {
                return Err(FenError::Kings);
            }
            let promoted = (n(PieceType::Knight) - 2).max(0)
                + (n(PieceType::Bishop) - 2).max(0)
                + (n(PieceType::Rook) - 2).max(0)
                + (n(PieceType::Queen) - 1).max(0);
            if n(PieceType::Pawn) + promoted > 8 {
                return Err(FenError::TooManyPieces);
            }
        }
        Ok(())
    }

    fn drop_impossible_castling(&mut self) {
        for (right, rook) in self.castling_rooks.into_iter().enumerate() {
            let color = if right < 2 { Color::White } else { Color::Black };
            let king = self.king(color);
            let home = king.rank() == rook.rank() && (self.chess960 || king.file() == 4);
            if !home || self.piece_on(rook) != Piece::new(color, PieceType::Rook) {
                self.castling &= !(1 << right);
            }
        }
    }

    pub fn to_fen(&self) -> String {
        let mut out = String::with_capacity(90);
        for rank in (0..8).rev() {
            let mut empty = 0;
            for file in 0..8 {
                let p = self.piece_on(Square::new(file, rank));
                if p.is_none() {
                    empty += 1;
                    continue;
                }
                if empty > 0 {
                    out.push((b'0' + empty) as char);
                    empty = 0;
                }
                out.push(p.to_char());
            }
            if empty > 0 {
                out.push((b'0' + empty) as char);
            }
            if rank > 0 {
                out.push('/');
            }
        }
        out.push_str(if self.side == Color::White { " w " } else { " b " });
        if self.castling == 0 {
            out.push('-');
        }
        for (right, c) in ['K', 'Q', 'k', 'q'].into_iter().enumerate() {
            if self.castling & 1 << right == 0 {
                continue;
            }
            let file = self.castling_rooks[right].file();
            out.push(match (self.chess960, right < 2) {
                (false, _) => c,
                (true, true) => (b'A' + file) as char,
                (true, false) => (b'a' + file) as char,
            });
        }
        match self.en_passant {
            Some(sq) => out.push_str(&format!(" {sq}")),
            None => out.push_str(" -"),
        }
        out.push_str(&format!(" {} {}", self.halfmove, self.fullmove));
        out
    }

    // --- Accès ---

    #[inline(always)]
    pub fn side(&self) -> Color {
        self.side
    }
    #[inline(always)]
    pub fn key(&self) -> u64 {
        self.key
    }
    #[inline(always)]
    pub fn pawn_key(&self) -> u64 {
        self.pawn_key
    }
    #[inline(always)]
    pub fn checkers(&self) -> Bitboard {
        self.checkers
    }
    #[inline(always)]
    pub fn in_check(&self) -> bool {
        self.checkers.not_empty()
    }
    #[inline(always)]
    pub fn castling(&self) -> u8 {
        self.castling
    }
    /// Les droits de roque sont-ils ceux d'une partie de Chess960 ?
    #[inline(always)]
    pub fn chess960(&self) -> bool {
        self.chess960
    }
    /// Roque d'un côté : (arrivée du roi, départ de la tour, arrivée de la tour).
    #[inline(always)]
    pub fn castling_squares(&self, color: Color, queen_side: bool) -> (Square, Square, Square) {
        let rook = self.castling_rooks[2 * color.idx() + usize::from(queen_side)];
        let (king_to, rook_to) = if queen_side { (2, 3) } else { (6, 5) };
        (Square::new(king_to, rook.rank()), rook, Square::new(rook_to, rook.rank()))
    }
    /// Case où se retrouve la pièce jouée. En Chess960, un roque est noté vers la tour.
    #[inline(always)]
    pub fn landing(&self, mv: Move) -> Square {
        if mv.is_castle() {
            self.castling_squares(self.side, mv.flag() == Move::CASTLE_QUEEN).0
        } else {
            mv.to()
        }
    }
    #[inline(always)]
    pub fn en_passant(&self) -> Option<Square> {
        self.en_passant
    }
    #[inline(always)]
    pub fn halfmove(&self) -> u16 {
        self.halfmove
    }
    #[inline(always)]
    pub fn fullmove(&self) -> u16 {
        self.fullmove
    }
    #[inline(always)]
    pub fn since_null(&self) -> u16 {
        self.since_null
    }
    #[inline(always)]
    pub fn piece_on(&self, sq: Square) -> Piece {
        self.board[sq.idx()]
    }
    #[inline(always)]
    pub fn kind(&self, kind: PieceType) -> Bitboard {
        self.by_type[kind.idx()]
    }
    #[inline(always)]
    pub fn color(&self, color: Color) -> Bitboard {
        self.by_color[color.idx()]
    }
    #[inline(always)]
    pub fn pieces(&self, color: Color, kind: PieceType) -> Bitboard {
        self.by_type[kind.idx()] & self.by_color[color.idx()]
    }
    #[inline(always)]
    pub fn occupied(&self) -> Bitboard {
        self.by_color[0] | self.by_color[1]
    }
    #[inline(always)]
    pub fn us(&self) -> Bitboard {
        self.color(self.side)
    }
    #[inline(always)]
    pub fn them(&self) -> Bitboard {
        self.color(!self.side)
    }
    #[inline(always)]
    pub fn king(&self, color: Color) -> Square {
        self.pieces(color, PieceType::King).first()
    }
    /// Vrai si le camp a autre chose que des pions et son roi (garde-fou contre le zugzwang).
    #[inline(always)]
    pub fn has_non_pawn(&self, color: Color) -> bool {
        (self.color(color) & !self.kind(PieceType::Pawn) & !self.kind(PieceType::King)).not_empty()
    }

    /// Pièce capturée par ce coup, prise en passant comprise.
    #[inline(always)]
    pub fn captured(&self, mv: Move) -> Option<PieceType> {
        if mv.is_en_passant() { Some(PieceType::Pawn) } else { self.piece_on(mv.to()).kind() }
    }

    /// Toutes les pièces, des deux camps, qui attaquent une case.
    #[inline(always)]
    pub fn attackers_to(&self, sq: Square, occ: Bitboard) -> Bitboard {
        let diag = self.kind(PieceType::Bishop) | self.kind(PieceType::Queen);
        let orth = self.kind(PieceType::Rook) | self.kind(PieceType::Queen);
        (attacks::pawn(Color::Black, sq) & self.pieces(Color::White, PieceType::Pawn))
            | (attacks::pawn(Color::White, sq) & self.pieces(Color::Black, PieceType::Pawn))
            | (attacks::knight(sq) & self.kind(PieceType::Knight))
            | (attacks::king(sq) & self.kind(PieceType::King))
            | (attacks::bishop(sq, occ) & diag)
            | (attacks::rook(sq, occ) & orth)
    }

    /// Pièces de `color` clouées sur leur propre roi.
    pub fn pinned(&self, color: Color) -> Bitboard {
        let king = self.king(color);
        let enemy = self.color(!color);
        let occ = self.occupied();
        let snipers = (attacks::rook(king, enemy)
            & (self.kind(PieceType::Rook) | self.kind(PieceType::Queen))
            | attacks::bishop(king, enemy)
                & (self.kind(PieceType::Bishop) | self.kind(PieceType::Queen)))
            & enemy;
        let mut pinned = Bitboard::EMPTY;
        for sniper in snipers {
            let blockers = attacks::between(king, sniper) & occ;
            if blockers.not_empty() && !blockers.more_than_one() {
                pinned |= blockers & self.color(color);
            }
        }
        pinned
    }

    /// La prise en passant sur `sq` est-elle légale pour au moins un pion du camp au trait ?
    fn en_passant_is_legal(&self, sq: Square) -> bool {
        let victim = sq.forward(!self.side);
        if self.piece_on(victim) != Piece::new(!self.side, PieceType::Pawn)
            || !self.piece_on(sq).is_none()
        {
            return false;
        }
        let mut pawns = attacks::pawn(!self.side, sq) & self.pieces(self.side, PieceType::Pawn);
        pawns.any(|from| self.en_passant_keeps_king_safe(from, sq))
    }

    /// Vérifie par simulation : deux pions quittent la même rangée d'un coup.
    pub(crate) fn en_passant_keeps_king_safe(&self, from: Square, to: Square) -> bool {
        let victim = to.forward(!self.side).bb();
        let occ = (self.occupied() ^ from.bb() ^ victim) | to.bb();
        (self.attackers_to(self.king(self.side), occ) & self.them() & !victim).is_empty()
    }

    // --- Modification ---

    #[inline(always)]
    fn put(&mut self, p: Piece, sq: Square) {
        let (Some(kind), Some(color)) = (p.kind(), p.color()) else { return };
        self.by_type[kind.idx()] |= sq.bb();
        self.by_color[color.idx()] |= sq.bb();
        self.board[sq.idx()] = p;
        self.toggle_key(p, kind, sq);
    }

    #[inline(always)]
    fn remove(&mut self, sq: Square) {
        let p = self.board[sq.idx()];
        let (Some(kind), Some(color)) = (p.kind(), p.color()) else { return };
        self.by_type[kind.idx()] ^= sq.bb();
        self.by_color[color.idx()] ^= sq.bb();
        self.board[sq.idx()] = Piece::NONE;
        self.toggle_key(p, kind, sq);
    }

    #[inline(always)]
    fn toggle_key(&mut self, p: Piece, kind: PieceType, sq: Square) {
        let k = zobrist::piece(p, sq);
        self.key ^= k;
        if kind == PieceType::Pawn {
            self.pawn_key ^= k;
        }
    }

    /// Clés recalculées de zéro : (position, pions).
    pub fn compute_keys(&self) -> (u64, u64) {
        let (mut key, mut pawns) = (0, 0);
        for sq in self.occupied() {
            let p = self.piece_on(sq);
            key ^= zobrist::piece(p, sq);
            if p.kind() == Some(PieceType::Pawn) {
                pawns ^= zobrist::piece(p, sq);
            }
        }
        key ^= zobrist::castling(self.castling)
            ^ zobrist::en_passant(self.en_passant)
            ^ zobrist::side(self.side);
        (key, pawns)
    }

    /// Joue un coup supposé légal et renvoie la nouvelle position.
    #[must_use]
    pub fn make(&self, mv: Move) -> Position {
        let mut p = *self;
        let us = self.side;
        let (from, to) = (mv.from(), mv.to());
        let mover = self.piece_on(from);
        debug_assert!(mover.color() == Some(us), "coup {mv} illégal dans {}", self.to_fen());

        p.key ^= zobrist::en_passant(p.en_passant) ^ zobrist::castling(p.castling);
        p.en_passant = None;
        p.halfmove += 1;
        p.since_null += 1;

        if mv.is_en_passant() {
            p.remove(to.forward(!us));
        } else if mv.is_capture() {
            p.remove(to);
        }
        p.remove(from);
        if mv.is_castle() {
            // Les deux pièces quittent l'échiquier d'abord : l'une peut arriver où était l'autre.
            let (king_to, rook, rook_to) =
                self.castling_squares(us, mv.flag() == Move::CASTLE_QUEEN);
            p.remove(rook);
            p.put(mover, king_to);
            p.put(Piece::new(us, PieceType::Rook), rook_to);
        } else {
            p.put(mv.promotion().map_or(mover, |k| Piece::new(us, k)), to);
        }

        if mv.is_capture() || mover.kind() == Some(PieceType::Pawn) {
            p.halfmove = 0;
        }
        if p.castling != 0 {
            if mover.kind() == Some(PieceType::King) {
                p.castling &= !(3 << (2 * us.idx()));
            }
            // La tour part, ou elle est prise.
            for (right, rook) in self.castling_rooks.into_iter().enumerate() {
                p.castling &= !(u8::from(rook == from || rook == to) << right);
            }
        }
        p.fullmove += (us == Color::Black) as u16;
        p.side = !us;
        p.checkers = p.attackers_to(p.king(p.side), p.occupied()) & p.them();
        if mv.flag() == Move::DOUBLE_PUSH {
            let sq = from.forward(us);
            if p.en_passant_is_legal(sq) {
                p.en_passant = Some(sq);
            }
        }
        p.key ^= zobrist::castling(p.castling)
            ^ zobrist::en_passant(p.en_passant)
            ^ zobrist::side(Color::Black);
        p
    }

    /// Le coup donne-t-il échec ? Évite de jouer les coups que la recherche va élaguer.
    pub fn gives_check(&self, mv: Move) -> bool {
        if mv.is_castle() || mv.is_en_passant() {
            return self.make(mv).in_check();
        }
        let (us, from, to) = (self.side, mv.from(), mv.to());
        let king = self.king(!us);
        let occ = (self.occupied() ^ from.bb()) | to.bb();
        let Some(mover) = self.piece_on(from).kind() else { return false };
        if attacks::piece(mv.promotion().unwrap_or(mover), us, to, occ).has(king) {
            return true;
        }
        // Échec à la découverte : la pièce quitte une ligne qui mène au roi.
        if attacks::line(king, from).is_empty() {
            return false;
        }
        let queens = self.kind(PieceType::Queen);
        let sliders = (attacks::rook(king, occ) & (self.kind(PieceType::Rook) | queens))
            | (attacks::bishop(king, occ) & (self.kind(PieceType::Bishop) | queens));
        (sliders & self.us() & !from.bb()).not_empty()
    }

    /// Passe le trait. Interdit si le camp au trait est en échec.
    #[must_use]
    pub fn make_null(&self) -> Position {
        debug_assert!(!self.in_check());
        let mut p = *self;
        p.key ^= zobrist::en_passant(p.en_passant) ^ zobrist::side(Color::Black);
        p.en_passant = None;
        p.halfmove += 1;
        p.since_null = 0;
        p.fullmove += (self.side == Color::Black) as u16;
        p.side = !self.side;
        p
    }

    /// Ni l'un ni l'autre camp ne peut mater : roi seul, une pièce mineure, ou fous de même couleur.
    pub fn insufficient_material(&self) -> bool {
        let heavy =
            self.kind(PieceType::Pawn) | self.kind(PieceType::Rook) | self.kind(PieceType::Queen);
        if heavy.not_empty() {
            return false;
        }
        let bishops = self.kind(PieceType::Bishop);
        let minors = bishops | self.kind(PieceType::Knight);
        if minors.count() <= 1 {
            return true;
        }
        const DARK: Bitboard = Bitboard(0xAA55_AA55_AA55_AA55);
        minors == bishops && ((bishops & DARK).is_empty() || (bishops & !DARK).is_empty())
    }
}

impl Bitboard {
    /// Au moins une case en commun.
    #[inline(always)]
    pub fn intersects(self, other: Bitboard) -> bool {
        (self & other).not_empty()
    }
}

impl fmt::Display for Position {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        for rank in (0..8).rev() {
            write!(f, "{} ", rank + 1)?;
            for file in 0..8 {
                write!(f, " {}", self.piece_on(Square::new(file, rank)).to_char())?;
            }
            writeln!(f)?;
        }
        writeln!(f, "\n   a b c d e f g h\n\nFEN : {}", self.to_fen())?;
        write!(f, "Clé : {:016x}", self.key)
    }
}
