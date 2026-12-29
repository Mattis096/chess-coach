//! Table de transposition : alvéoles de 4 entrées de 16 octets (une ligne de cache).

use crate::types::Move;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u8)]
pub enum Bound {
    None = 0,
    /// Score réel ≤ score stocké.
    Upper = 1,
    /// Score réel ≥ score stocké.
    Lower = 2,
    Exact = 3,
}

#[derive(Clone, Copy)]
#[repr(C)]
struct Entry {
    key: u64,
    mv: Move,
    score: i16,
    eval: i16,
    depth: u8,
    /// Génération (6 bits) puis borne (2 bits).
    meta: u8,
}

const EMPTY: Entry = Entry { key: 0, mv: Move::NONE, score: 0, eval: 0, depth: 0, meta: 0 };

#[derive(Clone, Copy)]
#[repr(C, align(64))]
struct Bucket([Entry; 4]);

/// Contenu d'une entrée trouvée. Les scores de mat sont relatifs au nœud, voir `search`.
#[derive(Clone, Copy, Debug)]
pub struct Hit {
    pub mv: Move,
    pub score: i32,
    pub eval: i32,
    pub depth: i32,
    pub bound: Bound,
}

pub struct TranspositionTable {
    buckets: Vec<Bucket>,
    generation: u8,
}

impl TranspositionTable {
    /// Taille arrondie à la puissance de deux inférieure, 1 Mo au minimum.
    pub fn new(megabytes: usize) -> TranspositionTable {
        let wanted = (megabytes.max(1) << 20) / size_of::<Bucket>();
        let count = 1 << wanted.ilog2();
        TranspositionTable { buckets: vec![Bucket([EMPTY; 4]); count], generation: 0 }
    }

    pub fn clear(&mut self) {
        self.buckets.fill(Bucket([EMPTY; 4]));
        self.generation = 0;
    }

    pub fn new_search(&mut self) {
        self.generation = (self.generation + 1) & 63;
    }

    #[inline(always)]
    fn index(&self, key: u64) -> usize {
        key as usize & (self.buckets.len() - 1)
    }

    #[inline]
    pub fn probe(&self, key: u64) -> Option<Hit> {
        let bucket = &self.buckets[self.index(key)];
        bucket.0.iter().find(|e| e.key == key && e.meta & 3 != 0).map(|e| Hit {
            mv: e.mv,
            score: e.score.into(),
            eval: e.eval.into(),
            depth: e.depth.into(),
            bound: match e.meta & 3 {
                1 => Bound::Upper,
                2 => Bound::Lower,
                _ => Bound::Exact,
            },
        })
    }

    #[inline]
    pub fn store(&mut self, key: u64, mv: Move, score: i32, eval: i32, depth: i32, bound: Bound) {
        let generation = self.generation;
        let index = self.index(key);
        let bucket = &mut self.buckets[index].0;
        // La même position d'abord, sinon l'entrée la moins profonde et la plus ancienne.
        let slot = match bucket.iter().position(|e| e.key == key) {
            Some(i) => i,
            None => {
                let worth = |e: &Entry| {
                    let age = (generation.wrapping_sub(e.meta >> 2) & 63) as i32;
                    if e.meta & 3 == 0 { i32::MIN } else { e.depth as i32 - 4 * age }
                };
                (0..4).min_by_key(|&i| worth(&bucket[i])).unwrap_or(0)
            }
        };
        let old = &mut bucket[slot];
        let same = old.key == key;
        // Garde un résultat nettement plus profond de la même recherche.
        if same
            && bound != Bound::Exact
            && old.meta >> 2 == generation
            && depth + 3 < old.depth as i32
        {
            return;
        }
        // Sans meilleur coup connu, conserve l'ancien : il sert encore au tri.
        let mv = if mv.is_none() && same { old.mv } else { mv };
        *old = Entry {
            key,
            mv,
            score: score as i16,
            eval: eval as i16,
            depth: depth.clamp(0, 255) as u8,
            meta: generation << 2 | bound as u8,
        };
    }

    /// Remplissage en pour mille, sur un échantillon.
    pub fn hashfull(&self) -> usize {
        let used = |b: &Bucket| {
            b.0.iter().filter(|e| e.meta & 3 != 0 && e.meta >> 2 == self.generation).count()
        };
        let sample = &self.buckets[..self.buckets.len().min(250)];
        sample.iter().map(used).sum::<usize>() * 250 / sample.len()
    }
}
