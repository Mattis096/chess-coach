//! Évaluation classique « tapered » : chaque terme a une valeur de milieu de partie et une
//! valeur de finale, mélangées selon le matériel restant.
//!
//! Les tables de cases sont produites par des formules simples (centralité, rangée), pas
//! recopiées d'un autre moteur.

use std::ops::{Add, AddAssign, Mul, Neg, Sub, SubAssign};

use super::Evaluator;
use crate::attacks;
use crate::position::Position;
use crate::types::{Bitboard, Color, PieceType, Square};

/// Paire (milieu de partie, finale).
#[derive(Clone, Copy, Default, PartialEq, Eq, Debug)]
struct S(i32, i32);

impl Add for S {
    type Output = S;
    #[inline(always)]
    fn add(self, o: S) -> S {
        S(self.0 + o.0, self.1 + o.1)
    }
}
impl Sub for S {
    type Output = S;
    #[inline(always)]
    fn sub(self, o: S) -> S {
        S(self.0 - o.0, self.1 - o.1)
    }
}
impl Neg for S {
    type Output = S;
    #[inline(always)]
    fn neg(self) -> S {
        S(-self.0, -self.1)
    }
}
impl Mul<i32> for S {
    type Output = S;
    #[inline(always)]
    fn mul(self, k: i32) -> S {
        S(self.0 * k, self.1 * k)
    }
}
impl AddAssign for S {
    #[inline(always)]
    fn add_assign(&mut self, o: S) {
        *self = *self + o;
    }
}
impl SubAssign for S {
    #[inline(always)]
    fn sub_assign(&mut self, o: S) {
        *self = *self - o;
    }
}

const MATERIAL: [S; 6] = [S(88, 112), S(325, 305), S(340, 325), S(480, 545), S(980, 980), S(0, 0)];

const BISHOP_PAIR: S = S(28, 46);
const TEMPO: i32 = 14;

const DOUBLED: S = S(-8, -18);
const ISOLATED: S = S(-12, -14);
const BACKWARD: S = S(-9, -11);
/// Pion défendu ou côte à côte avec un autre, par rangée relative.
const CONNECTED: [S; 8] =
    [S(0, 0), S(3, 1), S(8, 5), S(12, 9), S(22, 20), S(42, 45), S(70, 80), S(0, 0)];
const PASSED: [S; 8] =
    [S(0, 0), S(0, 8), S(2, 14), S(10, 32), S(28, 60), S(58, 105), S(95, 160), S(0, 0)];
/// Pion passé dont la case d'avance est libre.
const PASSED_FREE: [i32; 8] = [0, 0, 2, 8, 16, 30, 48, 0];

const ROOK_OPEN: S = S(28, 10);
const ROOK_HALF_OPEN: S = S(12, 8);

/// Bouclier de pions devant le roi, selon la distance du pion le plus proche sur la colonne.
const SHIELD: [i32; 8] = [0, 0, -10, -20, -24, -26, -28, -28];
const KING_FILE_OPEN: i32 = -16;
/// Poids d'une case de la zone du roi attaquée, par type de pièce.
const KING_ATTACK: [i32; 6] = [0, 3, 2, 3, 4, 0];

/// Mobilité : (valeur par case, nombre de cases considéré comme neutre).
const MOBILITY: [(S, i32); 6] =
    [(S(0, 0), 0), (S(5, 5), 4), (S(5, 5), 6), (S(3, 5), 7), (S(2, 4), 13), (S(0, 0), 0)];

/// Pièce attaquée par un pion adverse.
const THREAT_BY_PAWN: S = S(-48, -40);
/// Tour ou dame attaquée par une pièce mineure adverse.
const THREAT_BY_MINOR: S = S(-32, -30);
/// Pièce attaquée et non défendue.
const HANGING: S = S(-26, -22);

const PHASE: [i32; 6] = [0, 1, 1, 2, 4, 0];
const PHASE_MAX: i32 = 24;

const fn min(a: i32, b: i32) -> i32 {
    if a < b { a } else { b }
}

/// Valeur d'une pièce blanche selon sa case, matériel compris.
const fn square_value(kind: usize, sq: i32) -> S {
    let (f, r) = (sq % 8, sq / 8);
    // Centralité de 0 (bord) à 3 (centre), par colonne et par rangée.
    let (cf, cr) = (min(f, 7 - f), min(r, 7 - r));
    let c = cf + cr;
    let (mg, eg) = match kind {
        0 => {
            let base = [0, 0, 1, 6, 14, 28, 46, 0][r as usize];
            let center = match (cf, r) {
                (3, 1) => -14,
                (3, 2) => 6,
                (3, 3) => 22,
                (3, 4) => 18,
                (2, 3) => 10,
                (2, 2) => 2,
                (0, _) => -6,
                _ => 0,
            };
            (base + center, [0, 2, 4, 10, 24, 52, 84, 0][r as usize] - 2 * cf)
        }
        1 => {
            let outpost = if r >= 3 && r <= 5 { 8 } else { 0 };
            let back = if r == 0 { -8 } else { 0 };
            (8 * c - 28 + outpost + back, 6 * c - 20)
        }
        2 => {
            let long_diagonal = if f == r || f + r == 7 { 7 } else { 0 };
            let back = if r == 0 { -9 } else { 0 };
            (4 * c - 12 + long_diagonal + back, 3 * c - 9)
        }
        3 => {
            let seventh = if r == 6 { 16 } else { 0 };
            let home = if r == 0 { 3 * cf } else { -2 };
            (seventh + home - 3, if r >= 6 { 10 } else { 0 })
        }
        4 => (2 * c - 6 - if r >= 3 && r <= 5 { 3 } else { 0 }, 5 * c - 14),
        _ => {
            let mg = match r {
                0 => [16, 28, 10, -10, -2, -10, 28, 18][f as usize],
                1 => -14 - 6 * cf,
                _ => -34 - 10 * min(r, 5),
            };
            (mg, 10 * c - 32)
        }
    };
    S(MATERIAL[kind].0 + mg, MATERIAL[kind].1 + eg)
}

static SQUARE_VALUES: [[S; 64]; 6] = {
    let mut t = [[S(0, 0); 64]; 6];
    let mut k = 0;
    while k < 6 {
        let mut sq = 0;
        while sq < 64 {
            t[k][sq] = square_value(k, sq as i32);
            sq += 1;
        }
        k += 1;
    }
    t
};

const fn adjacent_files(f: u8) -> Bitboard {
    let file = Bitboard::file(f);
    Bitboard(file.east().0 | file.west().0)
}

/// Rangées strictement devant la case, pour chaque camp.
#[inline(always)]
fn ranks_ahead(color: Color, sq: Square) -> Bitboard {
    let r = sq.rank();
    match color {
        Color::White if r == 7 => Bitboard::EMPTY,
        Color::White => Bitboard(!0 << (8 * (r + 1))),
        Color::Black => Bitboard((1u64 << (8 * r)) - 1),
    }
}

#[derive(Clone, Copy)]
struct PawnEntry {
    key: u64,
    score: S,
    passed: Bitboard,
}

const PAWN_TABLE_SIZE: usize = 1 << 13;

/// Termes activables séparément, pour les mesurer au SPRT.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Terms {
    pub mobility: bool,
    pub threats: bool,
}

impl Default for Terms {
    fn default() -> Self {
        Terms { mobility: true, threats: true }
    }
}

pub struct Classical {
    pawns: Vec<PawnEntry>,
    pub terms: Terms,
}

impl Default for Classical {
    fn default() -> Self {
        Self::new()
    }
}

impl Classical {
    pub fn new() -> Classical {
        // Une clé de pions nulle est celle d'une position sans pion : score nul, donc exact.
        let empty = PawnEntry { key: 0, score: S(0, 0), passed: Bitboard::EMPTY };
        Classical { pawns: vec![empty; PAWN_TABLE_SIZE], terms: Terms::default() }
    }

    fn pawn_structure(&mut self, pos: &Position) -> (S, Bitboard) {
        let key = pos.pawn_key();
        let slot = key as usize & (PAWN_TABLE_SIZE - 1);
        let entry = self.pawns[slot];
        if entry.key == key {
            return (entry.score, entry.passed);
        }
        let mut score = S(0, 0);
        let mut passed = Bitboard::EMPTY;
        for us in [Color::White, Color::Black] {
            let (mine, side_passed) = pawns_of(pos, us);
            passed |= side_passed;
            if us == Color::White { score += mine } else { score -= mine }
        }
        self.pawns[slot] = PawnEntry { key, score, passed };
        (score, passed)
    }
}

fn pawns_of(pos: &Position, us: Color) -> (S, Bitboard) {
    let own = pos.pieces(us, PieceType::Pawn);
    let enemy = pos.pieces(!us, PieceType::Pawn);
    let enemy_attacks = attacks::pawns(!us, enemy);
    let mut score = S(0, 0);
    let mut passed = Bitboard::EMPTY;
    for sq in own {
        let rank = sq.relative(us).rank() as usize;
        let file = Bitboard::file(sq.file());
        let neighbours = adjacent_files(sq.file());
        let ahead = ranks_ahead(us, sq);

        let doubled = own.intersects(file & ahead);
        if doubled {
            score += DOUBLED;
        }
        let supported = own.intersects(attacks::pawn(!us, sq));
        let phalanx = own.intersects(sq.bb().east() | sq.bb().west());
        if supported || phalanx {
            score += CONNECTED[rank];
        } else if !own.intersects(neighbours) {
            score += ISOLATED;
        } else if !own.intersects(neighbours & !ahead) && enemy_attacks.has(sq.forward(us)) {
            score += BACKWARD;
        }
        if !doubled && !enemy.intersects((file | neighbours) & ahead) {
            passed |= sq.bb();
            score += PASSED[rank];
        }
    }
    (score, passed)
}

/// Pions passés : le roi qui escorte, le roi qui bloque, la case d'avance libre.
fn passed_pawns(pos: &Position, us: Color, passed: Bitboard) -> S {
    let mut score = S(0, 0);
    for sq in passed & pos.color(us) {
        let rank = sq.relative(us).rank() as usize;
        let stop = sq.forward(us);
        if rank >= 3 {
            let weight = rank as i32 - 2;
            let theirs = pos.king(!us).distance(stop).min(5) as i32;
            let ours = pos.king(us).distance(stop).min(5) as i32;
            score.1 += weight * (5 * theirs - 3 * ours);
        }
        if pos.piece_on(stop).is_none() {
            score += S(PASSED_FREE[rank] / 2, PASSED_FREE[rank]);
        }
    }
    score
}

fn king_shelter(pos: &Position, us: Color) -> i32 {
    let king = pos.king(us);
    if king.relative(us).rank() > 1 {
        return -30;
    }
    let own = pos.pieces(us, PieceType::Pawn);
    let enemy = pos.pieces(!us, PieceType::Pawn);
    let center = king.file().clamp(1, 6);
    let mut score = 0;
    for f in center - 1..=center + 1 {
        let ahead = Bitboard::file(f) & ranks_ahead(us, king);
        let nearest = (own & ahead).map(|s| s.relative(us).rank()).min();
        score += SHIELD[nearest.unwrap_or(7) as usize];
        if !own.intersects(Bitboard::file(f)) && !enemy.intersects(Bitboard::file(f)) {
            score += KING_FILE_OPEN;
        }
    }
    score
}

/// Facteur sur 64 appliqué à la finale quand l'avantage est difficile à convertir.
fn endgame_scale(pos: &Position, strong: Color) -> i32 {
    let npm = |c: Color| {
        3 * (pos.pieces(c, PieceType::Knight) | pos.pieces(c, PieceType::Bishop)).count() as i32
            + 5 * pos.pieces(c, PieceType::Rook).count() as i32
            + 10 * pos.pieces(c, PieceType::Queen).count() as i32
    };
    let (ours, theirs) = (npm(strong), npm(!strong));
    // Sans pion, une pièce mineure d'avance ne suffit pas à gagner.
    if pos.pieces(strong, PieceType::Pawn).is_empty() && ours - theirs <= 3 {
        return if ours < 5 { 0 } else { 10 };
    }
    // Deux cavaliers seuls ne forcent pas le mat.
    if pos.pieces(strong, PieceType::Pawn).is_empty()
        && ours == 6
        && pos.pieces(strong, PieceType::Knight).count() == 2
    {
        return 2;
    }
    let bishops = pos.kind(PieceType::Bishop);
    let white = bishops & pos.color(Color::White);
    let black = bishops & pos.color(Color::Black);
    if ours == 3 && theirs == 3 && white.count() == 1 && black.count() == 1 {
        let shade = |b: Bitboard| (b.first().file() + b.first().rank()) & 1;
        if shade(white) != shade(black) {
            return 32;
        }
    }
    64
}

/// Aide au mat : pousse le roi seul vers le bord et rapproche le roi fort.
fn mop_up(pos: &Position, strong: Color) -> i32 {
    let weak = !strong;
    let minors = pos.pieces(strong, PieceType::Bishop) | pos.pieces(strong, PieceType::Knight);
    let majors = pos.pieces(strong, PieceType::Rook) | pos.pieces(strong, PieceType::Queen);
    let bare_king = pos.color(weak).count() == 1;
    if !bare_king || (majors.is_empty() && minors.count() < 2) {
        return 0;
    }
    let k = pos.king(weak);
    let edge = |x: u8| 3 - x.min(7 - x) as i32;
    let to_edge = edge(k.file()) + edge(k.rank());
    let kings = 7 - pos.king(strong).distance(k) as i32;
    let mut bonus = 12 * to_edge + 9 * kings;
    // Fou et cavalier : le mat ne se donne que dans un coin de la couleur du fou.
    let (b, n) = (pos.pieces(strong, PieceType::Bishop), pos.pieces(strong, PieceType::Knight));
    if b.count() == 1 && n.count() == 1 && (pos.color(strong)).count() == 3 {
        let dark = (b.first().file() + b.first().rank()) % 2 == 0;
        let corners = if dark { [Square(0), Square(63)] } else { [Square(7), Square(56)] };
        let d = corners.iter().map(|c| c.distance(k) as i32).min().unwrap_or(0);
        bonus += 22 * (7 - d);
    }
    bonus
}

impl Classical {
    /// Score du point de vue des blancs, avant le bonus de trait.
    fn white_score(&mut self, pos: &Position) -> i32 {
        let occ = pos.occupied();
        let mut total = S(0, 0);
        let mut phase = 0;
        let (pawn_score, passed) = self.pawn_structure(pos);
        total += pawn_score;

        // Attaques cumulées par camp : tout, et par les pièces mineures.
        let mut attacked = [Bitboard::EMPTY; 2];
        let mut by_minor = [Bitboard::EMPTY; 2];
        let mut sides = [S(0, 0); 2];

        for us in [Color::White, Color::Black] {
            let them = !us;
            let own_pawns = pos.pieces(us, PieceType::Pawn);
            let enemy_pawns = pos.pieces(them, PieceType::Pawn);
            let enemy_pawn_attacks = attacks::pawns(them, enemy_pawns);
            let area = !(enemy_pawn_attacks | own_pawns | pos.pieces(us, PieceType::King));
            let enemy_king = pos.king(them);
            let zone = attacks::king(enemy_king)
                | enemy_king.bb()
                | attacks::king(enemy_king).forward(them);

            let mut s = S(0, 0);
            let mut attackers = 0;
            let mut units = 0;
            attacked[us.idx()] = attacks::pawns(us, own_pawns) | attacks::king(pos.king(us));

            for sq in own_pawns {
                s += SQUARE_VALUES[0][sq.relative(us).idx()];
            }
            s += SQUARE_VALUES[5][pos.king(us).relative(us).idx()];

            for kind in [PieceType::Knight, PieceType::Bishop, PieceType::Rook, PieceType::Queen] {
                for sq in pos.pieces(us, kind) {
                    s += SQUARE_VALUES[kind.idx()][sq.relative(us).idx()];
                    phase += PHASE[kind.idx()];
                    let att = attacks::piece(kind, us, sq, occ);
                    attacked[us.idx()] |= att;
                    if kind <= PieceType::Bishop {
                        by_minor[us.idx()] |= att;
                    }
                    if self.terms.mobility {
                        let (per_square, neutral) = MOBILITY[kind.idx()];
                        s += per_square * ((att & area).count() as i32 - neutral);
                    }
                    let hits = (att & zone & !enemy_pawn_attacks).count() as i32;
                    if hits > 0 {
                        attackers += 1;
                        units += hits * KING_ATTACK[kind.idx()];
                    }
                    if kind == PieceType::Rook {
                        let file = Bitboard::file(sq.file());
                        if !own_pawns.intersects(file) {
                            s += if enemy_pawns.intersects(file) {
                                ROOK_HALF_OPEN
                            } else {
                                ROOK_OPEN
                            };
                        }
                    }
                }
            }
            if pos.pieces(us, PieceType::Bishop).count() >= 2 {
                s += BISHOP_PAIR;
            }
            // Une attaque isolée n'est pas un danger ; plusieurs se renforcent (quadratique).
            if attackers >= 2 {
                let danger = (units * units / 6).min(420);
                s += S(danger, units);
            }
            s.0 += king_shelter(pos, us);
            s += passed_pawns(pos, us, passed);
            sides[us.idx()] = s;
        }

        if self.terms.threats {
            for us in [Color::White, Color::Black] {
                let them = !us;
                let pieces =
                    pos.color(us) & !pos.kind(PieceType::Pawn) & !pos.kind(PieceType::King);
                let heavy = pieces & (pos.kind(PieceType::Rook) | pos.kind(PieceType::Queen));
                let pawn_hits = pieces & attacks::pawns(them, pos.pieces(them, PieceType::Pawn));
                let minor_hits = heavy & by_minor[them.idx()];
                let hanging =
                    pieces & attacked[them.idx()] & !attacked[us.idx()] & !pawn_hits & !minor_hits;
                sides[us.idx()] += THREAT_BY_PAWN * pawn_hits.count() as i32
                    + THREAT_BY_MINOR * minor_hits.count() as i32
                    + HANGING * hanging.count() as i32;
            }
        }

        total += sides[0] - sides[1];
        let strong = if total.1 >= 0 { Color::White } else { Color::Black };
        let sign = if strong == Color::White { 1 } else { -1 };
        let eg = total.1 * endgame_scale(pos, strong) / 64 + sign * mop_up(pos, strong);

        let phase = phase.min(PHASE_MAX);
        (total.0 * phase + eg * (PHASE_MAX - phase)) / PHASE_MAX
    }
}

impl Evaluator for Classical {
    fn evaluate(&mut self, pos: &Position) -> i32 {
        let white = self.white_score(pos);
        let score = if pos.side() == Color::White { white } else { -white };
        // Sans progrès, la partie glisse vers la règle des 50 coups.
        let score = score * (220 - pos.halfmove().min(100) as i32) / 220;
        (score + TEMPO).clamp(-20_000, 20_000)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn eval(fen: &str) -> i32 {
        Classical::new().evaluate(&Position::from_fen(fen).unwrap())
    }

    /// Miroir vertical avec échange des couleurs.
    fn mirror(fen: &str) -> String {
        let f: Vec<&str> = fen.split(' ').collect();
        let swap = |s: &str| -> String {
            let flip = |c: char| match c.is_ascii_uppercase() {
                true => c.to_ascii_lowercase(),
                false => c.to_ascii_uppercase(),
            };
            s.chars().map(flip).collect()
        };
        let board: Vec<String> = f[0].split('/').rev().map(swap).collect();
        let side = if f[1] == "w" { "b" } else { "w" };
        format!("{} {side} {} - {} {}", board.join("/"), swap(f[2]), f[4], f[5])
    }

    #[test]
    fn symetrie_des_couleurs() {
        for fen in [
            crate::START_FEN,
            "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
            "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1",
            "r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10",
            "8/8/4k3/3p4/3P1K2/8/2B5/5b2 w - - 12 60",
            "4k3/8/8/8/8/8/8/2BNK3 w - - 0 1",
        ] {
            assert_eq!(eval(fen), eval(&mirror(fen)), "{fen}");
        }
    }

    #[test]
    fn ordres_de_grandeur() {
        assert_eq!(eval(crate::START_FEN), TEMPO);
        // Dame en plus : largement gagnant ; cavalier seul : nulle.
        assert!(eval("4k3/8/8/8/8/8/8/3QK3 w - - 0 1") > 800);
        assert!(eval("4k3/8/8/8/8/8/8/3NK3 w - - 0 1").abs() < 120);
        // Un pion passé avancé vaut plus qu'un pion à la maison.
        assert!(
            eval("4k3/8/P7/8/8/8/8/4K3 w - - 0 1") > eval("4k3/8/8/8/8/8/P7/4K3 w - - 0 1") + 60
        );
    }
}
