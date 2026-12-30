//! Explique un coup à partir de la recherche et de motifs géométriques vérifiables.
//!
//! Règle : rien n'est affirmé sans preuve. Un gain de matériel doit apparaître dans la variante
//! calculée, une menace doit ressortir d'un null move. Sinon, l'explication dit qu'elle n'a
//! rien trouvé.

use crate::attacks;
use crate::eval::Evaluator;
use crate::game::Game;
use crate::movegen::legal_moves;
use crate::position::Position;
use crate::san::{Language, line_to_san, to_san};
use crate::search::{Limits, Searcher, mate_in};
use crate::see::{see, value};
use crate::types::{Bitboard, Color, Move, Piece, PieceType, Square};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Mate,
    OnlyMove,
    Evasion,
    Parry,
    Rescue,
    Capture,
    Exchange,
    Sacrifice,
    Promotion,
    Fork,
    Pin,
    Threat,
    MaterialGain,
    Check,
}

impl Kind {
    /// Identifiant stable, pour l'interface.
    pub fn code(self) -> &'static str {
        match self {
            Kind::Mate => "mat",
            Kind::OnlyMove => "seul-coup",
            Kind::Evasion => "sortie-echec",
            Kind::Parry => "parade",
            Kind::Rescue => "sauvetage",
            Kind::Capture => "prise",
            Kind::Exchange => "echange",
            Kind::Sacrifice => "sacrifice",
            Kind::Promotion => "promotion",
            Kind::Fork => "fourchette",
            Kind::Pin => "clouage",
            Kind::Threat => "menace",
            Kind::MaterialGain => "gain",
            Kind::Check => "echec",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Reason {
    pub kind: Kind,
    pub text: String,
}

#[derive(Clone, Debug)]
pub struct Explanation {
    /// Raisons prouvées, la plus importante d'abord. Vide : rien de fiable trouvé.
    pub reasons: Vec<Reason>,
    /// Score du coup expliqué, pour le camp au trait.
    pub score: i32,
    pub depth: i32,
    /// Variante prévue, en notation française.
    pub line: Vec<String>,
    /// Deuxième meilleur coup et son score.
    pub alternative: Option<(String, i32)>,
}

/// Une recherche annexe : score et variante du point de vue du camp au trait de `pos`.
struct Probe {
    score: i32,
    depth: i32,
    pv: Vec<Move>,
    /// Gain de matériel du camp au trait à la fin de la variante, en centipions.
    gain: i32,
}

impl Probe {
    fn mates(&self) -> Option<i32> {
        mate_in(self.score).filter(|&n| n > 0)
    }
    /// La variante gagne au moins un pion, ou mate.
    fn wins_material(&self) -> bool {
        self.gain >= 90 || self.mates().is_some()
    }
}

fn material(pos: &Position, color: Color) -> i32 {
    PieceType::ALL[..5]
        .iter()
        .map(|&k| {
            value(k) * (pos.pieces(color, k).count() as i32 - pos.pieces(!color, k).count() as i32)
        })
        .sum()
}

/// Matériel gagné par le camp au trait à la fin d'une variante, en centipions.
pub(crate) fn gain_along(pos: &Position, line: &[Move]) -> i32 {
    let us = pos.side();
    let mut last = *pos;
    for &mv in line {
        last = last.make(mv);
    }
    material(&last, us) - material(pos, us)
}

fn probe<E: Evaluator>(searcher: &mut Searcher<E>, game: &Game, ms: f64) -> Option<Probe> {
    let result = searcher.search(game, Limits::move_time(ms), &mut |_| {});
    let line = result.lines.into_iter().next()?;
    let gain = gain_along(&game.pos, &line.pv);
    Some(Probe { score: line.score, depth: line.depth, pv: line.pv, gain })
}

/// Position où le camp au trait a passé son tour. `None` s'il est en échec.
fn pass(game: &Game) -> Option<Game> {
    (!game.pos.in_check()).then(|| Game::new(game.pos.make_null()))
}

// --- Accords ---

fn name(kind: PieceType) -> &'static str {
    match kind {
        PieceType::Pawn => "pion",
        PieceType::Knight => "cavalier",
        PieceType::Bishop => "fou",
        PieceType::Rook => "tour",
        PieceType::Queen => "dame",
        PieceType::King => "roi",
    }
}

fn feminine(kind: PieceType) -> bool {
    matches!(kind, PieceType::Rook | PieceType::Queen)
}

fn the(kind: PieceType) -> String {
    format!("{} {}", if feminine(kind) { "la" } else { "le" }, name(kind))
}

fn a(kind: PieceType) -> String {
    format!("{} {}", if feminine(kind) { "une" } else { "un" }, name(kind))
}

fn of(kind: PieceType) -> String {
    if feminine(kind) { format!("de la {}", name(kind)) } else { format!("du {}", name(kind)) }
}

fn the_at(kind: PieceType, sq: Square) -> String {
    format!("{} en {sq}", the(kind))
}

fn agree(kind: PieceType, word: &str) -> String {
    format!("{word}{}", if feminine(kind) { "e" } else { "" })
}

/// Prises légales du camp au trait sur une case, la plus rentable d'abord.
fn best_capture_on(pos: &Position, sq: Square) -> Option<(Move, i32)> {
    legal_moves(pos)
        .iter()
        .filter(|m| m.is_capture() && m.to() == sq)
        .map(|&m| (m, see(pos, m)))
        .max_by_key(|&(_, s)| s)
}

/// Explique `mv`. Renvoie `None` si le coup est illégal.
pub fn explain<E: Evaluator>(
    searcher: &mut Searcher<E>,
    game: &Game,
    mv: Move,
    budget_ms: f64,
) -> Option<Explanation> {
    let pos = &game.pos;
    let moves = legal_moves(pos);
    if !moves.contains(&mv) {
        return None;
    }
    let mover = pos.piece_on(mv.from()).kind()?;
    let mut next = game.clone();
    next.play(mv);
    let after = next.pos;
    let in_check = pos.in_check();

    // 1. Le coup lui-même : la réponse adverse, vue depuis notre camp.
    let main = match probe(searcher, &next, budget_ms * 0.35) {
        Some(reply) => {
            let mut pv = vec![mv];
            pv.extend_from_slice(&reply.pv);
            let gain = gain_along(pos, &pv);
            // Un mat annoncé après le coup est un demi-coup plus loin vu d'ici.
            let score = match mate_in(reply.score) {
                Some(_) => -reply.score + reply.score.signum(),
                None => -reply.score,
            };
            Probe { score, depth: reply.depth + 1, pv, gain }
        }
        // Plus aucun coup adverse : mat ou pat.
        None => {
            let score = if after.in_check() { crate::search::MATE - 1 } else { 0 };
            Probe { score, depth: 1, pv: vec![mv], gain: gain_along(pos, &[mv]) }
        }
    };

    // 2. Le meilleur autre coup.
    searcher.avoid = Some(mv);
    let second = if moves.len() > 1 { probe(searcher, game, budget_ms * 0.25) } else { None };
    searcher.avoid = None;

    // 3. Ce que l'adversaire ferait si on passait notre tour.
    let danger = pass(game).and_then(|g| probe(searcher, &g, budget_ms * 0.2).map(|p| (g.pos, p)));
    // 4. Ce qu'on ferait si l'adversaire passait le sien.
    let promise =
        pass(&next).and_then(|g| probe(searcher, &g, budget_ms * 0.2).map(|p| (g.pos, p)));

    let ctx = Context { pos, after: &after, mv, to: pos.landing(mv), mover, main: &main };
    let mut reasons = Vec::new();
    let mates_now = main.mates() == Some(1);

    if moves.len() == 1 {
        reasons.push(Reason { kind: Kind::OnlyMove, text: "C'est le seul coup légal.".into() });
    }
    ctx.mate(&mut reasons);
    // Un mat immédiat se passe d'autre justification.
    if mates_now {
        reasons.retain(|r| r.kind == Kind::Mate);
    } else {
        ctx.motifs(in_check, danger.as_ref(), promise.as_ref(), &mut reasons);
    }
    reasons.truncate(4);

    let alternative = second.and_then(|p| {
        let first = *p.pv.first()?;
        Some((to_san(pos, first, Language::French), p.score))
    });
    Some(Explanation {
        reasons,
        score: main.score,
        depth: main.depth,
        line: line_to_san(pos, &main.pv, Language::French),
        alternative,
    })
}

struct Context<'a> {
    pos: &'a Position,
    after: &'a Position,
    mv: Move,
    /// Case où arrive la pièce jouée.
    to: Square,
    mover: PieceType,
    main: &'a Probe,
}

impl Context<'_> {
    /// Motifs par ordre d'importance décroissante.
    fn motifs(
        &self,
        in_check: bool,
        danger: Option<&(Position, Probe)>,
        promise: Option<&(Position, Probe)>,
        out: &mut Vec<Reason>,
    ) {
        if in_check {
            self.evasion(out);
        }
        if let Some((passed, danger)) = danger {
            self.parry(passed, danger, out);
        }
        self.capture(out);
        self.promotion(out);
        self.fork(out);
        self.pin(out);
        if let Some((passed, promise)) = promise {
            self.threat(passed, promise, out);
        }
        self.material_gain(out);
        self.check(out);
    }

    fn has(&self, reasons: &[Reason], kinds: &[Kind]) -> bool {
        reasons.iter().any(|r| kinds.contains(&r.kind))
    }

    fn mate(&self, out: &mut Vec<Reason>) {
        let text = match mate_in(self.main.score) {
            Some(1) => "Donne échec et mat.".into(),
            Some(n) if n > 0 => format!("Force le mat en {n} coups."),
            Some(n) => format!("Le mat est inévitable ({} coups) : ce coup le retarde.", -n),
            None => return,
        };
        out.push(Reason { kind: Kind::Mate, text });
    }

    fn evasion(&self, out: &mut Vec<Reason>) {
        let checkers = self.pos.checkers();
        let from = checkers.first();
        let checker = self.pos.piece_on(from).kind().unwrap_or(PieceType::Pawn);
        let text = if checkers.has(self.to) || self.mv.is_en_passant() {
            format!("Pare l'échec en capturant {}.", the_at(checker, from))
        } else if self.mover == PieceType::King {
            "Sort le roi de l'échec.".into()
        } else {
            format!("Pare l'échec {} en s'interposant.", of(checker))
        };
        out.push(Reason { kind: Kind::Evasion, text });
    }

    /// Le null move montre une perte que le coup évite.
    fn parry(&self, passed: &Position, danger: &Probe, out: &mut Vec<Reason>) {
        let Some(&threat) = danger.pv.first() else { return };
        // `danger.score` est vu par l'adversaire : passer nous donnerait `-danger.score`.
        let saved = self.main.score + danger.score;
        let still_lost = self.main.gain <= -danger.gain + 80 && danger.mates().is_none();
        if saved < 120 || !danger.wins_material() || still_lost {
            return;
        }
        let threat_san = to_san(passed, threat, Language::French);
        if let Some(n) = danger.mates() {
            let what = if n == 1 { "mat".into() } else { format!("mat en {n} coups") };
            let text = format!("Pare une menace de {what} : sinon {threat_san}.");
            return out.push(Reason { kind: Kind::Parry, text });
        }
        // La pièce jouée était elle-même la cible, et elle ne l'est plus.
        if threat.is_capture() && threat.to() == self.mv.from() && see(passed, threat) > 0 {
            let exposed = best_capture_on(self.after, self.to).is_some_and(|(_, s)| s > 0);
            if !exposed && !self.mv.is_capture() {
                let attacker = passed.piece_on(threat.from()).kind().unwrap_or(PieceType::Pawn);
                let text = format!(
                    "Met à l'abri {}, {} par {}.",
                    the_at(self.mover, self.mv.from()),
                    agree(self.mover, "attaqué"),
                    the_at(attacker, threat.from()),
                );
                return out.push(Reason { kind: Kind::Rescue, text });
            }
        }
        let text = match passed.captured(threat) {
            Some(victim) if threat.is_capture() => format!(
                "Pare une menace : {threat_san} prendrait {} avec gain de matériel.",
                the_at(victim, threat.to())
            ),
            _ => format!("Pare une menace : {threat_san} gagnerait du matériel."),
        };
        out.push(Reason { kind: Kind::Parry, text });
    }

    fn capture(&self, out: &mut Vec<Reason>) {
        let Some(victim) = self.pos.captured(self.mv).filter(|_| self.mv.is_capture()) else {
            return;
        };
        let target = the_at(victim, self.to);
        let balance = see(self.pos, self.mv);
        let recapture = best_capture_on(self.after, self.to).is_some();
        // Preuve : le gain tient dans la variante, une fois l'échange immédiat terminé.
        let settled = gain_along(self.pos, &self.main.pv[..self.main.pv.len().min(4)]);
        let expected = balance.min(value(victim)) - 60;
        let confirmed = self.main.gain.max(settled) >= expected || self.main.mates().is_some();

        let (kind, text) = if !recapture && confirmed {
            // Une case peut être défendue par une pièce clouée, ou par un roi qui n'y a pas accès.
            let occ = self.after.occupied();
            let guarded = self.after.attackers_to(self.to, occ).intersects(self.after.us());
            let text = if guarded {
                format!("Prend {target}, sans reprise possible.")
            } else {
                format!("Prend {target}, {}.", undefended(victim))
            };
            (Kind::Capture, text)
        } else if balance >= 90 && confirmed {
            let text = if value(victim) > value(self.mover) + 90 {
                format!("Gagne du matériel : {} contre {}.", a(victim), a(self.mover))
            } else {
                format!("Prend {target} et sort gagnant de l'échange sur cette case.")
            };
            (Kind::Capture, text)
        } else if balance.abs() <= 30 && recapture && self.main.gain.abs() <= 60 {
            (Kind::Exchange, format!("Échange {} contre {}, à égalité.", a(self.mover), a(victim)))
        } else if balance <= -90 && (self.main.gain >= 90 || self.main.mates().is_some()) {
            let text = format!("Sacrifie {} : la suite rapporte davantage.", a(self.mover));
            (Kind::Sacrifice, text)
        } else {
            return;
        };
        out.push(Reason { kind, text });
    }

    fn promotion(&self, out: &mut Vec<Reason>) {
        if let Some(p) = self.mv.promotion() {
            let why = if p == PieceType::Queen { "" } else { " plutôt qu'en dame" };
            let text = format!("Promeut le pion en {}{why}.", name(p));
            out.push(Reason { kind: Kind::Promotion, text });
        }
    }

    /// La pièce jouée attaque deux cibles rentables et ne peut pas être prise avec profit.
    fn fork(&self, out: &mut Vec<Reason>) {
        let us = self.pos.side();
        let piece = self.mv.promotion().unwrap_or(self.mover);
        let hits =
            attacks::piece(piece, us, self.to, self.after.occupied()) & self.after.color(!us);
        let mut targets: Vec<(PieceType, Square)> = Vec::new();
        for sq in hits {
            let Some(kind) = self.after.piece_on(sq).kind() else { continue };
            let defended = self
                .after
                .attackers_to(sq, self.after.occupied())
                .intersects(self.after.color(!us));
            let worth = kind == PieceType::King
                || value(kind) > value(piece) + 90
                || (!defended && kind != PieceType::Pawn);
            if worth {
                targets.push((kind, sq));
            }
        }
        let safe = best_capture_on(self.after, self.to).is_none_or(|(_, s)| s <= 0);
        if targets.len() < 2 || !safe || !self.main.wins_material() {
            return;
        }
        // Preuve : dans la variante, une des cibles tombe au coup suivant.
        let falls = self.main.pv.get(2).is_some_and(|m| {
            m.is_capture() && targets.iter().any(|&(k, sq)| k != PieceType::King && m.to() == sq)
        });
        if !falls {
            return;
        }
        targets.sort_by_key(|&(k, _)| std::cmp::Reverse(value(k)));
        let list: Vec<String> = targets.iter().take(3).map(|&(k, sq)| the_at(k, sq)).collect();
        let (last, first) = list.split_last().expect("au moins deux cibles");
        let text = format!("Fourchette {} : attaque {} et {last}.", of(piece), first.join(", "));
        out.push(Reason { kind: Kind::Fork, text });
    }

    /// Nouveau clouage, sur le roi (absolu) ou devant une pièce plus chère (relatif).
    fn pin(&self, out: &mut Vec<Reason>) {
        let us = self.pos.side();
        let pawns = self.pos.kind(PieceType::Pawn);
        let fresh = self.after.pinned(!us) & !self.pos.pinned(!us) & !pawns;
        let king = self.after.king(!us);
        for sq in fresh {
            let Some(kind) = self.after.piece_on(sq).kind() else { continue };
            // La pièce qui cloue doit être celle qui vient de bouger, et tenir sa case.
            let by_mover =
                attacks::line(king, sq).has(self.to) && attacks::between(king, self.to).has(sq);
            let safe = best_capture_on(self.after, self.to).is_none_or(|(_, s)| s <= 0);
            if by_mover && safe {
                let text = format!("Cloue {} sur son roi.", the_at(kind, sq));
                return out.push(Reason { kind: Kind::Pin, text });
            }
        }
        let piece = self.mv.promotion().unwrap_or(self.mover);
        if !matches!(piece, PieceType::Bishop | PieceType::Rook | PieceType::Queen) {
            return;
        }
        let from = self.to;
        let occ = self.after.occupied();
        let enemy = self.after.color(!us) & !pawns;
        let direct = attacks::piece(piece, us, from, occ);
        for sq in direct & enemy {
            let behind = attacks::piece(piece, us, from, occ ^ sq.bb()) & !direct & enemy;
            let (Some(front), Some(back_sq)) =
                (self.after.piece_on(sq).kind(), one(behind & attacks::line(from, sq)))
            else {
                continue;
            };
            let Some(back) = self.after.piece_on(back_sq).kind() else { continue };
            let safe = best_capture_on(self.after, from).is_none_or(|(_, s)| s <= 0);
            if back != PieceType::King
                && front != PieceType::King
                && value(back) > value(front) + 90
                && value(back) > value(piece) + 90
                && safe
            {
                let text = format!("Cloue {} devant {}.", the_at(front, sq), the_at(back, back_sq));
                return out.push(Reason { kind: Kind::Pin, text });
            }
        }
    }

    /// Si l'adversaire ne réagit pas, le coup suivant gagne nettement plus.
    fn threat(&self, passed: &Position, promise: &Probe, out: &mut Vec<Reason>) {
        let Some(&next) = promise.pv.first() else { return };
        if self.main.mates().is_some() || promise.score - self.main.score < 150 {
            return;
        }
        let san = to_san(passed, next, Language::French);
        // Une menace déjà présente avant le coup n'est pas son mérite.
        let already = legal_moves(self.pos).contains(&next)
            && self.pos.piece_on(next.from()) != Piece::NONE
            && next.is_capture()
            && see(self.pos, next) >= see(passed, next);
        let text = match promise.mates() {
            Some(1) => format!("Menace mat au coup suivant par {san}."),
            Some(n) => format!("Menace un mat en {n} coups, en commençant par {san}."),
            None if promise.gain >= self.main.gain + 90 && next.is_capture() && !already => {
                let victim = passed.captured(next).unwrap_or(PieceType::Pawn);
                if see(passed, next) < 90 {
                    return;
                }
                format!("Menace {} par {san}.", the_at(victim, next.to()))
            }
            None => return,
        };
        if self.has(out, &[Kind::Fork]) {
            return;
        }
        out.push(Reason { kind: Kind::Threat, text });
    }

    /// Gain visible dans la variante, sans motif identifié.
    fn material_gain(&self, out: &mut Vec<Reason>) {
        let known = [Kind::Mate, Kind::Capture, Kind::Fork, Kind::Promotion, Kind::Sacrifice];
        if self.main.gain < 90 || self.has(out, &known) {
            return;
        }
        let pv = &self.main.pv;
        let line = line_to_san(self.pos, pv, Language::French);
        let show = |plies: usize| line.iter().take(plies).cloned().collect::<Vec<_>>().join(" ");
        // Nos coups sont aux rangs pairs de la variante.
        let promotion = pv.iter().step_by(2).position(|m| m.promotion().is_some());
        let text = if let Some(n) = promotion {
            format!("Mène à une promotion en {} coups : {}.", n + 1, show(2 * n + 1))
        } else {
            // Premier moment à partir duquel le gain est acquis jusqu'au bout.
            let mut plies = pv.len();
            while plies > 1 && gain_along(self.pos, &pv[..plies - 1]) >= 90 {
                plies -= 1;
            }
            let gain = points(self.main.gain);
            format!("La variante calculée gagne environ {gain} : {}.", show(plies))
        };
        out.push(Reason { kind: Kind::MaterialGain, text });
    }

    fn check(&self, out: &mut Vec<Reason>) {
        if !self.after.in_check() || self.has(out, &[Kind::Mate, Kind::Fork]) {
            return;
        }
        let checkers = self.after.checkers();
        let text = if checkers.more_than_one() {
            "Donne un échec double : le roi doit bouger."
        } else if !checkers.has(self.to) {
            "Donne un échec à la découverte."
        } else if out.is_empty() {
            // Un échec simple n'est pas une raison en soi.
            return;
        } else {
            "Donne échec."
        };
        out.push(Reason { kind: Kind::Check, text: text.into() });
    }
}

fn undefended(kind: PieceType) -> String {
    format!("non {}", agree(kind, "défendu"))
}

fn one(b: Bitboard) -> Option<Square> {
    (b.not_empty() && !b.more_than_one()).then(|| b.first())
}

fn points(centipawns: i32) -> String {
    let n = (centipawns + 50) / 100;
    if n <= 1 { "un pion".into() } else { format!("{n} points") }
}
