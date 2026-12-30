//! Juge un coup déjà joué : combien coûte-t-il par rapport au meilleur ?
//!
//! Sert à l'alerte gaffe et au bilan de partie. Le coût se mesure en chances de gain et non en
//! centipions : perdre un pion ne pèse pas pareil à égalité et avec une dame de plus.

use crate::eval::Evaluator;
use crate::explain::gain_along;
use crate::game::Game;
use crate::movegen::legal_moves;
use crate::position::Position;
use crate::search::{Limits, MATE, Searcher, mate_in};
use crate::see::see;
use crate::types::Move;

/// Centipions par unité de la courbe logistique, ajustés sur les parties du moteur contre
/// lui-même (`entrainement bilan`).
const WIN_SCALE: f64 = 158.0;

/// Chances de gain (de 0 à 1) estimées à partir d'un score, nulle comptée pour moitié.
pub fn win_chance(score: i32) -> f64 {
    1.0 / (1.0 + (-f64::from(score) / WIN_SCALE).exp())
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub enum Class {
    Good,
    Inaccuracy,
    Mistake,
    Blunder,
}

impl Class {
    pub fn of(loss: f64) -> Class {
        match loss {
            l if l >= 0.25 => Class::Blunder,
            l if l >= 0.15 => Class::Mistake,
            l if l >= 0.08 => Class::Inaccuracy,
            _ => Class::Good,
        }
    }

    /// Identifiant stable, pour l'interface.
    pub fn code(self) -> &'static str {
        match self {
            Class::Good => "bon",
            Class::Inaccuracy => "imprecision",
            Class::Mistake => "erreur",
            Class::Blunder => "gaffe",
        }
    }
}

/// Ce qui a coûté cher, lu dans les variantes calculées : sert aux statistiques de fautes.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Theme {
    /// Le coup joué laisse un mat à l'adversaire.
    MateAllowed,
    MateMissed,
    /// La meilleure réponse prend du matériel tout de suite.
    Hanging,
    /// La suite calculée perd du matériel, plusieurs coups plus loin.
    Tactic,
    /// Le meilleur coup gagnait du matériel.
    GainMissed,
    /// Rien de matériel dans les variantes.
    Positional,
}

impl Theme {
    /// Identifiant stable, pour l'interface.
    pub fn code(self) -> &'static str {
        match self {
            Theme::MateAllowed => "mat-permis",
            Theme::MateMissed => "mat-manque",
            Theme::Hanging => "en-prise",
            Theme::Tactic => "tactique",
            Theme::GainMissed => "gain-manque",
            Theme::Positional => "position",
        }
    }
}

/// Un pion ou plus, en centipions.
const MATERIAL: i32 = 90;

/// `next` : position après le coup joué.
fn theme(pos: &Position, next: &Position, v: &Verdict) -> Theme {
    let mated = |score| mate_in(score).is_some_and(|n| n <= 0);
    if mated(v.after) && !mated(v.before) {
        return Theme::MateAllowed;
    }
    if v.missed_mate.is_some() {
        return Theme::MateMissed;
    }
    if let Some(&reply) = v.reply_line.first()
        && reply.is_capture()
        && see(next, reply) >= MATERIAL
    {
        return Theme::Hanging;
    }
    if settled_gain(next, &v.reply_line) >= MATERIAL {
        return Theme::Tactic;
    }
    if settled_gain(pos, &v.best_line) >= MATERIAL { Theme::GainMissed } else { Theme::Positional }
}

/// Gain de la variante, échanges terminés : elle peut s'arrêter juste avant une reprise.
fn settled_gain(pos: &Position, line: &[Move]) -> i32 {
    let end = line.iter().fold(*pos, |at, &mv| at.make(mv));
    let captures = legal_moves(&end).iter().filter(|m| m.is_capture()).map(|&m| see(&end, m)).max();
    let pending = captures.unwrap_or(0).max(0);
    gain_along(pos, line) + if end.side() == pos.side() { pending } else { -pending }
}

#[derive(Clone, Debug)]
pub struct Verdict {
    pub class: Class,
    /// Chances de gain perdues, de 0 à 1.
    pub loss: f64,
    pub best: Move,
    /// Variante du meilleur coup, puis suite après le coup joué (réponse adverse en premier).
    pub best_line: Vec<Move>,
    pub reply_line: Vec<Move>,
    /// Scores pour le joueur : avec le meilleur coup, et après le coup joué.
    pub before: i32,
    pub after: i32,
    /// Un mat forcé était disponible et ne l'est plus.
    pub missed_mate: Option<i32>,
    /// Absent pour un bon coup.
    pub theme: Option<Theme>,
    pub depth: i32,
}

/// Coups qui mènent d'une position à l'autre, en deux demi-coups au plus. `None` si aucun, ou
/// si plusieurs chemins existent.
pub fn path(from: &Position, to: &Position) -> Option<Vec<Move>> {
    // Une position lue à l'écran n'a pas la même clé si les compteurs diffèrent : la clé ne
    // couvre que les pièces, le trait, les roques et la prise en passant.
    let mut found = None;
    for &first in legal_moves(from).iter() {
        let middle = from.make(first);
        if middle.key() == to.key() {
            return Some(vec![first]);
        }
        if from.side() != to.side() {
            continue;
        }
        for &second in legal_moves(&middle).iter() {
            if middle.make(second).key() == to.key() {
                if found.is_some() {
                    return None;
                }
                found = Some(vec![first, second]);
            }
        }
    }
    found
}

/// Juge `played` depuis la position de `game`. `None` si le coup est illégal.
pub fn judge<E: Evaluator>(
    searcher: &mut Searcher<E>,
    game: &Game,
    played: Move,
    budget_ms: f64,
) -> Option<Verdict> {
    let moves = legal_moves(&game.pos);
    if !moves.contains(&played) {
        return None;
    }
    let half = Limits::move_time(budget_ms / 2.0);
    let best = searcher.search(game, half, &mut |_| {}).lines.into_iter().next()?;

    let mut next = game.clone();
    next.play(played);
    // La table garde l'arbre précédent : les deux scores viennent de recherches comparables.
    let reply = searcher.search(&next, half, &mut |_| {}).lines.into_iter().next();
    let (after, reply_line) = match reply {
        Some(line) => {
            let shift = mate_in(line.score).map_or(0, |_| line.score.signum());
            (-(line.score - shift), line.pv)
        }
        // Plus de réponse possible : mat donné, ou pat.
        None if next.pos.in_check() => (MATE - 1, Vec::new()),
        None => (0, Vec::new()),
    };

    let same = best.pv[0] == played;
    // Le coup joué peut se révéler meilleur que prévu : le « meilleur » vaut au moins autant.
    let before = best.score.max(after);
    let loss = if same || moves.len() == 1 { 0.0 } else { win_chance(before) - win_chance(after) };
    let mating = |score| mate_in(score).filter(|&n| n > 0);
    let missed_mate = mating(best.score).filter(|_| !same && mating(after).is_none());
    let mut class = Class::of(loss);
    if missed_mate.is_some() {
        class = class.max(Class::Inaccuracy);
    }
    let mut verdict = Verdict {
        class,
        loss,
        best: best.pv[0],
        best_line: best.pv,
        reply_line,
        before,
        after,
        missed_mate,
        theme: None,
        depth: best.depth,
    };
    if class != Class::Good {
        verdict.theme = Some(theme(&game.pos, &next.pos, &verdict));
    }
    Some(verdict)
}
