//! Réseau NNUE `(768 → 128) x 2 → 1`, en arithmétique entière.
//!
//! Entrées : une par (camp, type de pièce, case), vues par chaque camp. La première couche est
//! tenue à jour coup par coup : un coup ne change que deux à quatre entrées sur 768.
//!
//! Le réseau est entraîné par `entrainement/`, sur des parties du moteur contre lui-même.

use super::Evaluator;
use crate::position::Position;
use crate::types::{Color, Move, Piece, PieceType, Square};

pub const INPUTS: usize = 768;
pub const HIDDEN: usize = 128;
/// Quantification : première couche en 1/255, couche de sortie en 1/64.
pub const QA: i32 = 255;
pub const QB: i32 = 64;

const MAGIC: &[u8; 4] = b"CCN1";
/// Magie, échelle, première couche et ses biais, sortie et son biais.
pub const FILE_SIZE: usize = 4 + 4 + 2 * (INPUTS * HIDDEN + HIDDEN + 2 * HIDDEN) + 4;

#[derive(Clone)]
#[repr(C, align(64))]
struct Row([i16; HIDDEN]);

const ZERO: Row = Row([0; HIDDEN]);

pub struct Network {
    features: Vec<Row>,
    bias: Row,
    output: [Row; 2],
    /// À l'échelle `QA * QB`.
    output_bias: i32,
    /// Centipions pour une sortie de 1.
    scale: i32,
}

impl Network {
    /// Lit un réseau. `None` si le fichier n'a pas le bon format.
    pub fn parse(bytes: &[u8]) -> Option<Network> {
        if bytes.len() != FILE_SIZE || &bytes[..4] != MAGIC {
            return None;
        }
        let int = |at: usize| i32::from_le_bytes([0, 1, 2, 3].map(|i| bytes[at + i]));
        let mut weights =
            bytes[8..FILE_SIZE - 4].as_chunks::<2>().0.iter().map(|&b| i16::from_le_bytes(b));
        let mut row = || {
            let mut r = ZERO;
            for (v, w) in r.0.iter_mut().zip(&mut weights) {
                *v = w;
            }
            r
        };
        Some(Network {
            scale: int(4),
            features: (0..INPUTS).map(|_| row()).collect(),
            bias: row(),
            output: [row(), row()],
            output_bias: int(FILE_SIZE - 4),
        })
    }

    /// Score à partir des entrées actives, sans accumulateur : contrôle de l'entraînement.
    pub fn evaluate_inputs(&self, ours: &[u16], theirs: &[u16]) -> i32 {
        let view = |inputs: &[u16]| {
            let mut row = self.bias.clone();
            for &i in inputs {
                for (v, w) in row.0.iter_mut().zip(&self.features[i as usize].0) {
                    *v += w;
                }
            }
            row
        };
        self.output_of(&view(ours), &view(theirs))
    }

    /// Couche de sortie, en centipions, pour le camp dont la vue vient en premier.
    #[inline(always)]
    fn output_of(&self, ours: &Row, theirs: &Row) -> i32 {
        let sum = activated(ours, &self.output[0]) + activated(theirs, &self.output[1]);
        let value = i64::from(sum / QA + self.output_bias);
        (value * i64::from(self.scale) / i64::from(QA * QB)) as i32
    }

    /// Écrit un réseau quantifié. `weights` : première couche, biais, puis sortie.
    pub fn serialize(scale: i32, weights: &[i16], output_bias: i32) -> Vec<u8> {
        let mut out = Vec::with_capacity(FILE_SIZE);
        out.extend_from_slice(MAGIC);
        out.extend_from_slice(&scale.to_le_bytes());
        out.extend(weights.iter().flat_map(|w| w.to_le_bytes()));
        out.extend_from_slice(&output_bias.to_le_bytes());
        assert_eq!(out.len(), FILE_SIZE);
        out
    }
}

/// Numéro d'entrée d'une pièce, vue par un camp : ses pièces d'abord, sa première rangée en bas.
#[inline(always)]
fn input(view: Color, piece: Piece, sq: Square) -> usize {
    let own = piece.idx() % 6 + if piece.color() == Some(view) { 0 } else { 6 };
    own * 64 + sq.relative(view).idx()
}

/// Pièces ajoutées et retirées par un coup : deux de chaque au plus (roque).
#[derive(Clone, Copy)]
struct Changes {
    added: [(Piece, Square); 2],
    removed: [(Piece, Square); 2],
    added_len: u8,
    removed_len: u8,
}

const NOTHING: (Piece, Square) = (Piece::NONE, Square(0));
const NO_CHANGE: Changes =
    Changes { added: [NOTHING; 2], removed: [NOTHING; 2], added_len: 0, removed_len: 0 };

impl Changes {
    fn add(&mut self, piece: Piece, sq: Square) {
        self.added[self.added_len as usize] = (piece, sq);
        self.added_len += 1;
    }
    fn remove(&mut self, piece: Piece, sq: Square) {
        self.removed[self.removed_len as usize] = (piece, sq);
        self.removed_len += 1;
    }

    fn of(pos: &Position, mv: Move) -> Changes {
        let mut c = NO_CHANGE;
        let us = pos.side();
        let (from, to) = (mv.from(), mv.to());
        let mover = pos.piece_on(from);
        c.remove(mover, from);
        c.add(mv.promotion().map_or(mover, |p| Piece::new(us, p)), pos.landing(mv));
        if mv.is_en_passant() {
            c.remove(Piece::new(!us, PieceType::Pawn), to.forward(!us));
        } else if mv.is_capture() {
            c.remove(pos.piece_on(to), to);
        } else if mv.is_castle() {
            let rook = Piece::new(us, PieceType::Rook);
            let (_, start, end) = pos.castling_squares(us, mv.flag() == Move::CASTLE_QUEEN);
            c.remove(rook, start);
            c.add(rook, end);
        }
        c
    }
}

#[derive(Clone)]
struct Accumulator {
    /// Première couche vue par les blancs, puis par les noirs.
    views: [Row; 2],
    /// Faux tant que `changes` n'a pas été appliqué à l'accumulateur précédent.
    ready: bool,
    changes: Changes,
}

pub struct Nnue {
    network: Network,
    stack: Vec<Accumulator>,
    top: usize,
}

impl Nnue {
    pub fn new(network: Network) -> Nnue {
        let blank = Accumulator { views: [ZERO, ZERO], ready: false, changes: NO_CHANGE };
        Nnue { network, stack: vec![blank; crate::search::MAX_PLY + 4], top: 0 }
    }

    fn refresh(&mut self, pos: &Position) {
        let slot = &mut self.stack[self.top];
        for (view, row) in [Color::White, Color::Black].into_iter().zip(&mut slot.views) {
            row.0 = self.network.bias.0;
            for sq in pos.occupied() {
                let weights = &self.network.features[input(view, pos.piece_on(sq), sq)];
                for (v, w) in row.0.iter_mut().zip(&weights.0) {
                    *v += w;
                }
            }
        }
        slot.ready = true;
    }

    /// Calcule les accumulateurs en attente. Paresseux : beaucoup de nœuds sont coupés par la
    /// table avant toute évaluation.
    fn catch_up(&mut self) {
        let mut base = self.top;
        while !self.stack[base].ready {
            base -= 1;
        }
        for i in base + 1..=self.top {
            let (before, after) = self.stack.split_at_mut(i);
            let (parent, slot) = (&before[i - 1], &mut after[0]);
            let c = slot.changes;
            for view in [Color::White, Color::Black] {
                let row = |(piece, sq)| &self.network.features[input(view, piece, sq)].0;
                let from = &parent.views[view.idx()].0;
                let to = &mut slot.views[view.idx()].0;
                let (a, r) = (row(c.added[0]), row(c.removed[0]));
                match (c.added_len, c.removed_len) {
                    (1, 1) => {
                        for k in 0..HIDDEN {
                            to[k] = from[k] + a[k] - r[k];
                        }
                    }
                    (1, _) => {
                        let r2 = row(c.removed[1]);
                        for k in 0..HIDDEN {
                            to[k] = from[k] + a[k] - r[k] - r2[k];
                        }
                    }
                    _ => {
                        let (a2, r2) = (row(c.added[1]), row(c.removed[1]));
                        for k in 0..HIDDEN {
                            to[k] = from[k] + a[k] + a2[k] - r[k] - r2[k];
                        }
                    }
                }
            }
            slot.ready = true;
        }
    }
}

/// Somme de `clamp(x, 0, QA)² * poids`. `x * poids` tient sur 16 bits car |poids| ≤ 127.
#[inline(always)]
fn activated(row: &Row, weights: &Row) -> i32 {
    let mut sum = 0i32;
    for (&x, &w) in row.0.iter().zip(&weights.0) {
        let x = x.clamp(0, QA as i16);
        sum += i32::from(x.wrapping_mul(w)) * i32::from(x);
    }
    sum
}

impl Evaluator for Nnue {
    fn evaluate(&mut self, pos: &Position) -> i32 {
        self.catch_up();
        let views = &self.stack[self.top].views;
        let us = pos.side().idx();
        self.network.output_of(&views[us], &views[us ^ 1])
    }

    fn reset(&mut self, root: &Position) {
        self.top = 0;
        self.refresh(root);
    }

    fn push(&mut self, before: &Position, mv: Move, _after: &Position) {
        self.top += 1;
        let slot = &mut self.stack[self.top];
        slot.ready = false;
        slot.changes = Changes::of(before, mv);
    }

    fn pop(&mut self) {
        self.top -= 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::movegen::legal_moves;

    /// Réseau aux poids pseudo-aléatoires, dans les bornes de la quantification.
    fn random_network() -> Network {
        let mut seed = 0x1234_5678u64;
        let mut next = |limit: i64| {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            ((seed >> 20) as i64 % (2 * limit + 1) - limit) as i16
        };
        let mut weights: Vec<i16> = (0..(INPUTS + 1) * HIDDEN).map(|_| next(60)).collect();
        weights.extend((0..2 * HIDDEN).map(|_| next(127)));
        let bytes = Network::serialize(400, &weights, -321);
        Network::parse(&bytes).unwrap()
    }

    /// L'accumulateur tenu à jour donne toujours le même score qu'un calcul complet.
    #[test]
    fn incremental_identique_au_complet() {
        let mut lazy = Nnue::new(random_network());
        let mut fresh = Nnue::new(random_network());
        let mut seed = 99u64;
        for fen in [
            crate::START_FEN,
            "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
            "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1",
            "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1",
            // Chess960 : roques où les deux pièces se croisent.
            "1r3kr1/pppppppp/8/8/8/8/PPPPPPPP/1R3KR1 w GBgb - 0 1",
        ] {
            for _ in 0..60 {
                let mut line = vec![Position::from_fen(fen).unwrap()];
                lazy.reset(&line[0]);
                for _ in 0..90 {
                    let pos = *line.last().unwrap();
                    let moves = legal_moves(&pos);
                    seed ^= seed << 13;
                    seed ^= seed >> 7;
                    seed ^= seed << 17;
                    // Parfois on recule, comme la recherche.
                    if moves.is_empty() || (line.len() > 1 && seed % 5 == 0) {
                        if line.len() == 1 {
                            break;
                        }
                        line.pop();
                        lazy.pop();
                    } else {
                        let mv = moves[(seed >> 9) as usize % moves.len()];
                        let after = pos.make(mv);
                        lazy.push(&pos, mv, &after);
                        line.push(after);
                    }
                    // Pas à chaque coup : les mises à jour en attente s'accumulent.
                    if seed % 3 == 0 {
                        let pos = line.last().unwrap();
                        fresh.reset(pos);
                        assert_eq!(lazy.evaluate(pos), fresh.evaluate(pos), "{}", pos.to_fen());
                    }
                }
            }
        }
    }

    /// Échanger les couleurs et retourner l'échiquier ne change pas le score du camp au trait.
    #[test]
    fn symetrie_des_points_de_vue() {
        let mut net = Nnue::new(random_network());
        let mut eval = |fen: &str| {
            let pos = Position::from_fen(fen).unwrap();
            net.reset(&pos);
            net.evaluate(&pos)
        };
        assert_eq!(
            eval("r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4"),
            eval("rnbqk2r/pppp1ppp/5n2/2b1p3/4P3/2N2N2/PPPP1PPP/R1BQKB1R b KQkq - 4 4"),
        );
    }

    #[test]
    fn fichier_invalide_refuse() {
        assert!(Network::parse(&[]).is_none());
        assert!(Network::parse(&[0; FILE_SIZE]).is_none());
        assert!(Network::parse(&[0; FILE_SIZE - 1]).is_none());
    }
}
