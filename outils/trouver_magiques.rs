//! Cherche les nombres magiques et écrit `engine/src/magic_numbers.rs` sur la sortie standard.
//!
//! Programme autonome : la crate `engine` vérifie ses magiques à la compilation, elle ne peut
//! donc pas servir à les générer.
//!
//! rustc -O outils/trouver_magiques.rs -o /tmp/magiques && /tmp/magiques > engine/src/magic_numbers.rs

const ROOK_DIRS: [(i32, i32); 4] = [(1, 0), (-1, 0), (0, 1), (0, -1)];
const BISHOP_DIRS: [(i32, i32); 4] = [(1, 1), (1, -1), (-1, 1), (-1, -1)];

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    /// Peu de bits à 1 : les bons candidats sont clairsemés.
    fn sparse(&mut self) -> u64 {
        self.next() & self.next() & self.next()
    }
}

fn rays(sq: i32, occ: u64, dirs: &[(i32, i32); 4], mask_only: bool) -> u64 {
    let mut out = 0;
    for &(df, dr) in dirs {
        let (mut f, mut r) = (sq % 8 + df, sq / 8 + dr);
        while (0..8).contains(&f) && (0..8).contains(&r) {
            let next_ok = (0..8).contains(&(f + df)) && (0..8).contains(&(r + dr));
            // Le masque exclut la dernière case du rayon : son occupation ne change rien.
            if mask_only && !next_ok {
                break;
            }
            let bit = 1u64 << (r * 8 + f);
            out |= bit;
            if occ & bit != 0 {
                break;
            }
            f += df;
            r += dr;
        }
    }
    out
}

fn find(sq: i32, dirs: &[(i32, i32); 4], rng: &mut Rng) -> u64 {
    let mask = rays(sq, 0, dirs, true);
    let bits = mask.count_ones();
    let mut occs = Vec::new();
    let mut atts = Vec::new();
    let mut sub = 0u64;
    loop {
        occs.push(sub);
        atts.push(rays(sq, sub, dirs, false));
        sub = sub.wrapping_sub(mask) & mask;
        if sub == 0 {
            break;
        }
    }
    let mut table = vec![(0u32, 0u64); 1 << bits];
    let mut epoch = 0;
    loop {
        let magic = rng.sparse();
        if (mask.wrapping_mul(magic) >> 56).count_ones() < 6 {
            continue;
        }
        epoch += 1;
        let ok = occs.iter().zip(&atts).all(|(&o, &a)| {
            let slot = &mut table[(o.wrapping_mul(magic) >> (64 - bits)) as usize];
            if slot.0 != epoch {
                *slot = (epoch, a);
                true
            } else {
                slot.1 == a
            }
        });
        if ok {
            return magic;
        }
    }
}

fn main() {
    let mut rng = Rng(0xC0AC_2026);
    println!("//! Généré par `outils/trouver_magiques.rs`. Ne pas modifier à la main.\n");
    for (name, dirs) in [("ROOK_MAGICS", &ROOK_DIRS), ("BISHOP_MAGICS", &BISHOP_DIRS)] {
        println!("#[rustfmt::skip]\npub const {name}: [u64; 64] = [");
        for row in 0..16 {
            let line: Vec<String> =
                (0..4).map(|i| format!("0x{:016x}", find(row * 4 + i, dirs, &mut rng))).collect();
            println!("    {},", line.join(", "));
        }
        println!("];\n");
    }
}
