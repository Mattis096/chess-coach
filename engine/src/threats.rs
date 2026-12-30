//! Ce que l'adversaire menace tout de suite : prises et mats en un coup.
//!
//! Aucune recherche : les coups légaux et le bilan des échanges suffisent, donc c'est instantané.

use crate::movegen::legal_moves;
use crate::position::Position;
use crate::see::{see, value};
use crate::types::{Color, Square};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    /// Mat en un coup.
    Mate,
    /// Pièce qui donne échec en ce moment.
    Check,
    /// La prise gagne du matériel.
    Gain,
    /// Échange à valeur égale.
    Trade,
}

impl Kind {
    /// Identifiant stable, pour l'interface.
    pub fn code(self) -> &'static str {
        match self {
            Kind::Mate => "mat",
            Kind::Check => "echec",
            Kind::Gain => "gain",
            Kind::Trade => "echange",
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Threat {
    pub from: Square,
    pub to: Square,
    pub kind: Kind,
    /// Matériel gagné, en centipions.
    pub gain: i32,
}

/// Menaces contre `victim`, de la plus grave à la plus légère, une seule par case visée. Une prise
/// qui coûterait du matériel à l'adversaire n'en est pas une.
pub fn threats(pos: &Position, victim: Color) -> Vec<Threat> {
    if pos.side() == victim && pos.in_check() {
        // Passer le trait serait illégal, et rien d'autre ne presse.
        let mut checkers = pos.checkers();
        let mut found = Vec::new();
        while checkers.not_empty() {
            let from = checkers.first();
            checkers ^= from.bb();
            found.push(Threat { from, to: pos.king(victim), kind: Kind::Check, gain: 0 });
        }
        return found;
    }
    let pos = if pos.side() == victim { pos.make_null() } else { *pos };
    let cost = |t: &Threat| pos.piece_on(t.from).kind().map_or(0, value);
    let mut found: Vec<Threat> = Vec::new();
    for &mv in legal_moves(&pos).iter() {
        let mate = pos.gives_check(mv) && legal_moves(&pos.make(mv)).is_empty();
        let gain = if mv.is_capture() { see(&pos, mv) } else { -1 };
        let kind = match gain {
            _ if mate => Kind::Mate,
            1.. => Kind::Gain,
            0 => Kind::Trade,
            _ => continue,
        };
        found.push(Threat { from: mv.from(), to: mv.to(), kind, gain });
    }
    found.sort_by_key(|t| (t.kind != Kind::Mate, -t.gain, cost(t)));
    let mut seen = Vec::new();
    found.retain(|t| {
        let fresh = !seen.contains(&t.to);
        seen.push(t.to);
        fresh
    });
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list(fen: &str, victim: Color) -> Vec<String> {
        threats(&Position::from_fen(fen).unwrap(), victim)
            .iter()
            .map(|t| format!("{}{} {}", t.from, t.to, t.kind.code()))
            .collect()
    }

    #[test]
    fn prises_qui_gagnent_ou_echangent() {
        // La tour noire peut prendre le cavalier en l'air ; le pion a2 est hors d'atteinte.
        assert_eq!(list("3r2k1/8/8/8/3N4/8/P7/6K1 w - - 0 1", Color::White), ["d8d4 gain"]);
        // Défendu par un pion : la tour y perdrait, ce n'est pas une menace.
        assert!(list("3r2k1/8/8/8/3N4/4P3/8/6K1 w - - 0 1", Color::White).is_empty());
        // Tour contre tour défendue : simple échange.
        assert_eq!(list("3r2k1/8/8/8/3R4/4P3/8/6K1 w - - 0 1", Color::White), ["d8d4 echange"]);
    }

    #[test]
    fn meme_reponse_quel_que_soit_le_trait() {
        for side in ["w", "b"] {
            let fen = format!("3r2k1/8/8/8/3N4/8/P7/6K1 {side} - - 0 1");
            assert_eq!(list(&fen, Color::White), ["d8d4 gain"]);
        }
    }

    #[test]
    fn une_seule_fleche_par_piece_visee_la_moins_chere() {
        // La dame et le pion attaquent la tour : le pion suffit.
        assert_eq!(list("6k1/8/8/4p3/3R4/8/3q4/6K1 w - - 0 1", Color::White)[0], "e5d4 gain");
        assert_eq!(list("6k1/8/8/4p3/3R4/8/3q4/6K1 w - - 0 1", Color::White).len(), 1);
    }

    #[test]
    fn mat_en_un_et_echec() {
        // Mat du berger en vue : Dxf7#.
        let fen = "r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3";
        assert_eq!(list(fen, Color::Black)[0], "h5f7 mat");
        assert_eq!(list("4k3/8/8/8/8/8/4r3/4K3 w - - 0 1", Color::White), ["e2e1 echec"]);
    }
}
