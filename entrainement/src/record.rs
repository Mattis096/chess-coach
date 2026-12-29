//! Position d'entraînement sur 32 octets, vue par le camp au trait.
//!
//! occupation (8) · pièces, 4 bits chacune (16) · score (2) · résultat (1) · réserve (5)

use engine::{Bitboard, Color, Position};

pub const SIZE: usize = 32;
/// 32 pièces au plus, soit autant d'entrées actives.
pub const MAX_PIECES: usize = 32;

#[derive(Clone, Copy)]
#[repr(C, align(8))]
pub struct Record(pub [u8; SIZE]);

impl Record {
    /// `result` : 0 défaite, 1 nulle, 2 victoire, pour le camp au trait.
    pub fn new(pos: &Position, score: i32, result: u8) -> Record {
        let us = pos.side();
        let mut bytes = [0u8; SIZE];
        let mut occupied = Bitboard::EMPTY;
        for sq in pos.occupied() {
            occupied |= sq.relative(us).bb();
        }
        for (i, sq) in occupied.enumerate() {
            let piece = pos.piece_on(sq.relative(us));
            let own = piece.color() == Some(us);
            let code = (piece.idx() % 6) as u8 + if own { 0 } else { 6 };
            bytes[8 + i / 2] |= code << (4 * (i % 2));
        }
        bytes[..8].copy_from_slice(&occupied.0.to_le_bytes());
        let score = score.clamp(-32_000, 32_000) as i16;
        bytes[24..26].copy_from_slice(&score.to_le_bytes());
        bytes[26] = result;
        Record(bytes)
    }

    pub fn score(&self) -> i16 {
        i16::from_le_bytes([self.0[24], self.0[25]])
    }

    pub fn result(&self) -> u8 {
        self.0[26]
    }

    /// Entrées actives vues par le camp au trait, puis par l'autre. Renvoie leur nombre.
    #[inline(always)]
    pub fn inputs(&self, ours: &mut [u16; MAX_PIECES], theirs: &mut [u16; MAX_PIECES]) -> usize {
        let occupied = Bitboard(u64::from_le_bytes(self.0[..8].try_into().expect("8 octets")));
        let mut n = 0;
        for sq in occupied {
            let code = u16::from(self.0[8 + n / 2] >> (4 * (n % 2)) & 15);
            ours[n] = code * 64 + u16::from(sq.0);
            theirs[n] = (code + 6) % 12 * 64 + u16::from(sq.0 ^ 56);
            n += 1;
        }
        n
    }
}

/// Lit des fichiers de positions, bout à bout.
pub fn load(paths: &[String]) -> std::io::Result<Vec<Record>> {
    use std::io::Read;
    let mut out = Vec::new();
    for path in paths {
        let mut file = std::fs::File::open(path)?;
        let count = file.metadata()?.len() as usize / SIZE;
        let start = out.len();
        out.resize(start + count, Record([0; SIZE]));
        // Lecture directe dans le tableau : pas de deuxième copie en mémoire.
        for chunk in out[start..].chunks_mut(1 << 16) {
            let mut buffer = vec![0u8; chunk.len() * SIZE];
            file.read_exact(&mut buffer)?;
            for (r, b) in chunk.iter_mut().zip(buffer.as_chunks::<SIZE>().0) {
                r.0 = *b;
            }
        }
    }
    Ok(out)
}

/// Point de vue du camp au trait : vrai pour les blancs si le trait est aux blancs.
pub fn result_for(side: Color, white_result: u8) -> u8 {
    if side == Color::White { white_result } else { 2 - white_result }
}
