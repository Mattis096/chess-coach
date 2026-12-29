//! Recherche : approfondissement itératif, PVS alpha-bêta, quiescence, élagages sélectifs.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use crate::eval::Evaluator;
use crate::game::Game;
use crate::movegen::{MAX_MOVES, MoveList, legal_moves, tactical_moves};
use crate::position::Position;
use crate::see::{self, see_ge};
use crate::tt::{Bound, TranspositionTable};
use crate::types::{Color, Move, PieceType};

pub const MAX_PLY: usize = 128;
pub const INFINITE: i32 = 32_500;
/// Score d'un mat immédiat ; un mat dans n demi-coups vaut `MATE - n`.
pub const MATE: i32 = 32_000;
/// Au-delà (en valeur absolue), le score annonce un mat.
pub const MATE_BOUND: i32 = MATE - MAX_PLY as i32;
/// Évaluation absente (camp en échec).
const NO_EVAL: i32 = -INFINITE;

/// Horloge monotone en millisecondes. Injectée : `Instant` n'existe pas en WebAssembly.
pub type Clock = fn() -> f64;

/// Techniques activables séparément, pour valider chacune au SPRT.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Features {
    pub null_move: bool,
    pub reverse_futility: bool,
    pub lmr: bool,
    pub futility: bool,
    pub late_move_pruning: bool,
    pub see_pruning: bool,
    pub iir: bool,
    pub continuation_history: bool,
}

impl Features {
    pub const NONE: Features = Features {
        null_move: false,
        reverse_futility: false,
        lmr: false,
        futility: false,
        late_move_pruning: false,
        see_pruning: false,
        iir: false,
        continuation_history: false,
    };
    pub const ALL: Features = Features {
        null_move: true,
        reverse_futility: true,
        lmr: true,
        futility: true,
        late_move_pruning: true,
        see_pruning: true,
        iir: true,
        continuation_history: true,
    };
}

/// Seulement ce qui a gagné son SPRT. Les deux autres restent disponibles pour un nouvel essai.
impl Default for Features {
    fn default() -> Self {
        Features { iir: false, continuation_history: false, ..Features::ALL }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Limits {
    pub depth: i32,
    pub nodes: u64,
    /// Au-delà de ce nombre de nœuds, aucune nouvelle itération ne commence.
    pub soft_nodes: u64,
    /// Après ce temps, aucune nouvelle itération ne commence (ms).
    pub soft_ms: f64,
    /// Arrêt en pleine recherche (ms).
    pub hard_ms: f64,
    pub multi_pv: usize,
}

impl Default for Limits {
    fn default() -> Self {
        Limits {
            depth: MAX_PLY as i32 - 1,
            nodes: u64::MAX,
            soft_nodes: u64::MAX,
            soft_ms: f64::INFINITY,
            hard_ms: f64::INFINITY,
            multi_pv: 1,
        }
    }
}

impl Limits {
    pub fn depth(depth: i32) -> Limits {
        Limits { depth, ..Limits::default() }
    }

    pub fn move_time(ms: f64) -> Limits {
        Limits { soft_ms: ms, hard_ms: ms, ..Limits::default() }
    }

    /// Répartit la pendule : une part du temps restant, plus l'essentiel de l'incrément.
    pub fn clock(
        remaining: f64,
        increment: f64,
        moves_to_go: Option<u32>,
        overhead: f64,
    ) -> Limits {
        let available = (remaining - overhead).max(1.0);
        let moves = moves_to_go.map_or(24.0, |m| f64::from(m.clamp(1, 40)) + 1.0);
        let ideal = available / moves + increment * 0.75;
        let hard = (ideal * 3.5).min(available * 0.5).max(1.0);
        Limits { soft_ms: (ideal * 0.7).min(hard), hard_ms: hard, ..Limits::default() }
    }
}

/// Une variante calculée : meilleur coup, suite prévue et score pour le camp au trait.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Line {
    pub score: i32,
    pub depth: i32,
    pub pv: Vec<Move>,
}

pub struct Info<'a> {
    pub line: &'a Line,
    pub rank: usize,
    pub seldepth: usize,
    pub nodes: u64,
    pub elapsed_ms: f64,
    pub hashfull: usize,
}

#[derive(Clone, Debug, Default)]
pub struct SearchResult {
    /// Meilleure variante en premier. Vide si la partie est finie.
    pub lines: Vec<Line>,
    pub nodes: u64,
    pub elapsed_ms: f64,
}

impl SearchResult {
    pub fn best_move(&self) -> Option<Move> {
        self.lines.first()?.pv.first().copied()
    }
    pub fn score(&self) -> Option<i32> {
        self.lines.first().map(|l| l.score)
    }
}

/// Nombre de coups avant le mat (positif : on mate ; négatif : on se fait mater).
pub fn mate_in(score: i32) -> Option<i32> {
    if score >= MATE_BOUND {
        Some((MATE - score + 1) / 2)
    } else if score <= -MATE_BOUND {
        Some(-(MATE + score) / 2)
    } else {
        None
    }
}

const HISTORY_MAX: i32 = 16_384;
const PIECE_TO: usize = 12 * 64;

struct Heuristics {
    /// [camp][départ][arrivée]
    quiet: Vec<i16>,
    /// [pièce et case du coup précédent][pièce et case du coup]
    continuation: Vec<i16>,
    /// [pièce][arrivée][type capturé]
    capture: Vec<i16>,
    killers: [[Move; 2]; MAX_PLY + 2],
    counters: Vec<Move>,
}

impl Heuristics {
    fn new() -> Heuristics {
        Heuristics {
            quiet: vec![0; 2 * 64 * 64],
            continuation: vec![0; PIECE_TO * PIECE_TO],
            capture: vec![0; PIECE_TO * 6],
            killers: [[Move::NONE; 2]; MAX_PLY + 2],
            counters: vec![Move::NONE; PIECE_TO],
        }
    }

    fn clear(&mut self) {
        self.quiet.fill(0);
        self.continuation.fill(0);
        self.capture.fill(0);
        self.counters.fill(Move::NONE);
        self.killers = [[Move::NONE; 2]; MAX_PLY + 2];
    }
}

#[inline(always)]
fn quiet_index(side: Color, mv: Move) -> usize {
    side.idx() << 12 | (mv.0 & 0xFFF) as usize
}

/// Rapproche l'entrée du bonus sans jamais dépasser `HISTORY_MAX`.
#[inline(always)]
fn gravity(entry: &mut i16, bonus: i32) {
    let v = i32::from(*entry);
    *entry = (v + bonus - v * bonus.abs() / HISTORY_MAX) as i16;
}

/// Contexte d'un nœud, indexé par demi-coup.
#[derive(Clone, Copy)]
struct Frame {
    eval: i32,
    /// Index pièce-case du coup qui mène au nœud suivant. `NO_MOVE` pour un null move.
    played: usize,
}

const NO_MOVE: usize = usize::MAX;

pub struct Searcher<E: Evaluator> {
    pub evaluator: E,
    pub features: Features,
    tt: TranspositionTable,
    heuristics: Box<Heuristics>,
    keys: Vec<u64>,
    frames: Vec<Frame>,
    pv: Vec<[Move; MAX_PLY + 1]>,
    pv_len: [usize; MAX_PLY + 1],
    /// Réductions LMR par [profondeur][rang du coup], en 1/1024 de demi-coup.
    reductions: Vec<[i32; 64]>,
    clock: Clock,
    stop: Arc<AtomicBool>,
    /// Autre source d'arrêt, consultée en même temps que l'horloge. En WebAssembly, le drapeau
    /// vit côté JavaScript.
    pub interrupt: Option<fn() -> bool>,
    stopped: bool,
    limits: Limits,
    started: f64,
    nodes: u64,
    seldepth: usize,
    root_depth: i32,
    /// Null move interdit avant ce demi-coup : une vérification est en cours.
    null_move_from: usize,
    /// Score du dernier meilleur coup confirmé à la racine.
    root_score: i32,
    /// Coups déjà retenus par les variantes précédentes (MultiPV).
    excluded: Vec<Move>,
    /// Coup interdit à la racine : sert à chercher la meilleure alternative.
    pub avoid: Option<Move>,
}

impl<E: Evaluator> Searcher<E> {
    pub fn new(evaluator: E, hash_mb: usize, clock: Clock) -> Searcher<E> {
        let mut reductions = vec![[0; 64]; 64];
        for (d, row) in reductions.iter_mut().enumerate().skip(1) {
            for (m, r) in row.iter_mut().enumerate().skip(1) {
                let value = 0.7 + (d as f64).ln() * (m as f64).ln() / 2.3;
                *r = (value * 1024.0) as i32;
            }
        }
        Searcher {
            evaluator,
            features: Features::default(),
            tt: TranspositionTable::new(hash_mb),
            heuristics: Box::new(Heuristics::new()),
            keys: Vec::with_capacity(512),
            frames: vec![Frame { eval: NO_EVAL, played: NO_MOVE }; MAX_PLY + 4],
            pv: vec![[Move::NONE; MAX_PLY + 1]; MAX_PLY + 1],
            pv_len: [0; MAX_PLY + 1],
            reductions,
            clock,
            stop: Arc::new(AtomicBool::new(false)),
            interrupt: None,
            stopped: false,
            limits: Limits::default(),
            started: 0.0,
            nodes: 0,
            seldepth: 0,
            root_depth: 0,
            null_move_from: 0,
            root_score: 0,
            excluded: Vec::new(),
            avoid: None,
        }
    }

    /// Drapeau partagé : le lever interrompt la recherche en cours.
    pub fn stop_flag(&self) -> Arc<AtomicBool> {
        self.stop.clone()
    }

    pub fn resize_hash(&mut self, megabytes: usize) {
        self.tt = TranspositionTable::new(megabytes);
    }

    /// Oublie tout ce qui vient d'une partie précédente.
    pub fn new_game(&mut self) {
        self.tt.clear();
        self.heuristics.clear();
    }

    fn elapsed(&self) -> f64 {
        (self.clock)() - self.started
    }

    /// Cherche le meilleur coup. `on_info` est appelé après chaque variante terminée.
    pub fn search(
        &mut self,
        game: &Game,
        limits: Limits,
        on_info: &mut dyn FnMut(&Info),
    ) -> SearchResult {
        self.started = (self.clock)();
        self.limits = limits;
        self.stopped = false;
        self.nodes = 0;
        self.tt.new_search();
        self.heuristics.killers = [[Move::NONE; 2]; MAX_PLY + 2];
        self.keys.clear();
        self.keys.extend_from_slice(&game.keys);
        self.evaluator.reset(&game.pos);

        let root_moves = legal_moves(&game.pos).iter().filter(|&&m| Some(m) != self.avoid).count();
        let wanted = limits.multi_pv.clamp(1, root_moves.max(1));
        let mut lines: Vec<Line> = Vec::new();
        if root_moves == 0 {
            return SearchResult::default();
        }

        for depth in 1..=limits.depth.clamp(1, MAX_PLY as i32 - 1) {
            let mut found: Vec<Line> = Vec::with_capacity(wanted);
            self.excluded.clear();
            self.excluded.extend(self.avoid);
            self.seldepth = 0;
            for rank in 0..wanted {
                let previous = lines.get(rank).map(|l| l.score);
                let line = self.aspiration(&game.pos, depth, previous);
                // Itération coupée avant qu'un seul coup soit confirmé.
                let Some(line) = line else { break };
                self.excluded.push(line.pv[0]);
                if !self.stopped {
                    on_info(&self.info(&line, rank));
                }
                found.push(line);
                if self.stopped {
                    break;
                }
            }
            if self.stopped {
                // Résultat partiel : fiable seulement pour la première variante, car l'ancien
                // meilleur coup y a été cherché en premier. Si le coup n'a pas changé, la
                // variante de l'itération précédente est plus complète : elle reste.
                let changed = |l: &Line| lines.first().is_none_or(|old| old.pv[0] != l.pv[0]);
                if let Some(best) = found.into_iter().next().filter(changed) {
                    on_info(&self.info(&best, 0));
                    lines.retain(|l| l.pv[0] != best.pv[0]);
                    lines.insert(0, best);
                    lines.truncate(wanted);
                }
                break;
            }
            found.sort_by_key(|l| -l.score);
            lines = found;

            if self.elapsed() >= limits.soft_ms || self.nodes >= limits.soft_nodes {
                break;
            }
            // Mat trouvé : approfondir davantage ne le raccourcira plus.
            if let Some(n) = mate_in(lines[0].score)
                && depth > 2 * n.abs() + 4
                && limits.soft_ms.is_finite()
            {
                break;
            }
        }
        SearchResult { lines, nodes: self.nodes, elapsed_ms: self.elapsed() }
    }

    fn info<'a>(&self, line: &'a Line, rank: usize) -> Info<'a> {
        Info {
            line,
            rank,
            seldepth: self.seldepth,
            nodes: self.nodes,
            elapsed_ms: self.elapsed(),
            hashfull: self.tt.hashfull(),
        }
    }

    /// Fenêtre étroite autour du score précédent, élargie en cas d'échec.
    fn aspiration(&mut self, pos: &Position, depth: i32, previous: Option<i32>) -> Option<Line> {
        self.root_depth = depth;
        self.null_move_from = 0;
        let mut delta = 18;
        let (mut alpha, mut beta) = match previous {
            Some(s) if depth >= 5 && s.abs() < MATE_BOUND => (s - delta, s + delta),
            _ => (-INFINITE, INFINITE),
        };
        let mut best: Option<Line> = None;
        loop {
            self.pv_len[0] = 0;
            let score = self.negamax::<true>(pos, depth, alpha, beta, 0, false);
            if self.pv_len[0] > 0 {
                let pv = self.pv[0][..self.pv_len[0]].to_vec();
                best = Some(Line { score, depth, pv });
            }
            if self.stopped {
                // Une recherche coupée renvoie 0 : seul le score du coup confirmé compte.
                return best.map(|l| Line { score: self.root_score, ..l });
            }
            if score <= alpha && alpha > -INFINITE {
                beta = (alpha + beta) / 2;
                alpha = (score - delta).max(-INFINITE);
            } else if score >= beta && beta < INFINITE {
                beta = (score + delta).min(INFINITE);
            } else {
                return best;
            }
            delta *= 2;
            if delta > 600 {
                (alpha, beta) = (-INFINITE, INFINITE);
            }
        }
    }

    #[inline(always)]
    fn should_stop(&mut self) -> bool {
        if self.stopped {
            return true;
        }
        if self.nodes >= self.limits.nodes
            || (self.nodes & 1023 == 0
                && (self.stop.load(Ordering::Relaxed)
                    || self.interrupt.is_some_and(|asked| asked())
                    || self.elapsed() >= self.limits.hard_ms))
        {
            self.stopped = true;
        }
        self.stopped
    }

    /// Nulle par répétition, 50 coups ou matériel insuffisant.
    fn is_draw(&self, pos: &Position, ply: usize) -> bool {
        if pos.insufficient_material() {
            return true;
        }
        if pos.halfmove() >= 100 && (!pos.in_check() || !legal_moves(pos).is_empty()) {
            return true;
        }
        let reach = pos.halfmove().min(pos.since_null()) as usize;
        let last = self.keys.len() - 1;
        let mut seen = 0;
        let mut back = 4;
        while back <= reach.min(last) {
            if self.keys[last - back] == pos.key() {
                // Une seule reprise suffit dans l'arbre ; il en faut deux dans la partie jouée.
                seen += 1;
                if back <= ply || seen == 2 {
                    return true;
                }
            }
            back += 2;
        }
        false
    }

    #[inline(always)]
    fn descend(&mut self, before: &Position, mv: Move, after: &Position, ply: usize) {
        self.frames[ply].played = before.piece_on(mv.from()).idx() * 64 + mv.to().idx();
        self.keys.push(after.key());
        self.evaluator.push(before, mv, after);
    }

    #[inline(always)]
    fn ascend(&mut self) {
        self.keys.pop();
        self.evaluator.pop();
    }

    #[inline(always)]
    fn update_pv(&mut self, ply: usize, mv: Move) {
        let len = self.pv_len[ply + 1];
        let (head, tail) = self.pv.split_at_mut(ply + 1);
        head[ply][0] = mv;
        head[ply][1..=len].copy_from_slice(&tail[0][..len]);
        self.pv_len[ply] = len + 1;
    }

    fn negamax<const PV: bool>(
        &mut self,
        pos: &Position,
        mut depth: i32,
        mut alpha: i32,
        mut beta: i32,
        ply: usize,
        cut_node: bool,
    ) -> i32 {
        if depth <= 0 {
            return self.quiescence::<PV>(pos, alpha, beta, ply);
        }
        self.pv_len[ply] = 0;
        self.nodes += 1;
        self.seldepth = self.seldepth.max(ply);
        let root = ply == 0;
        // La première profondeur se termine toujours : il y a donc toujours un coup à donner.
        if !(root && depth == 1) && self.should_stop() {
            return 0;
        }
        let in_check = pos.in_check();
        if !root {
            if self.is_draw(pos, ply) {
                return 0;
            }
            if ply >= MAX_PLY - 1 {
                return if in_check { 0 } else { self.evaluator.evaluate(pos) };
            }
            // Un mat plus court est déjà connu : inutile de continuer.
            alpha = alpha.max(-MATE + ply as i32);
            beta = beta.min(MATE - ply as i32 - 1);
            if alpha >= beta {
                return alpha;
            }
        }
        let alpha_start = alpha;
        let f = self.features;

        let hit = self.tt.probe(pos.key());
        let mut tt_move = Move::NONE;
        let mut tt_score = None;
        if let Some(h) = hit {
            tt_move = h.mv;
            let score = from_tt(h.score, ply);
            tt_score = Some((score, h.bound));
            if !PV
                && h.depth >= depth
                && pos.halfmove() < 90
                && bound_cuts(h.bound, score, alpha, beta)
            {
                return score;
            }
        }

        // `static_eval` sert à comparer dans le temps, `estimate` est affinée par la table.
        let static_eval = match hit {
            _ if in_check => NO_EVAL,
            Some(h) if h.eval != NO_EVAL => h.eval,
            _ => self.evaluator.evaluate(pos),
        };
        self.frames[ply].eval = static_eval;
        let improving = !in_check
            && ply >= 2
            && (self.frames[ply - 2].eval == NO_EVAL || static_eval > self.frames[ply - 2].eval);
        let estimate = match tt_score {
            Some((s, Bound::Exact)) if !in_check => s,
            Some((s, Bound::Lower)) if !in_check && s > static_eval => s,
            Some((s, Bound::Upper)) if !in_check && s < static_eval => s,
            _ => static_eval,
        };

        if !PV && !in_check && beta.abs() < MATE_BOUND && estimate.abs() < MATE_BOUND {
            // Reverse futility : très au-dessus de bêta près des feuilles, l'adversaire
            // n'aurait pas laissé venir cette position.
            if f.reverse_futility
                && depth <= 7
                && estimate - 85 * (depth - i32::from(improving)) >= beta
            {
                return estimate;
            }
            // Null move : si passer son tour suffit à dépasser bêta, jouer suffira aussi.
            // Interdit sans pièce : en finale de pions, le zugzwang rend le raisonnement faux.
            if f.null_move
                && depth >= 3
                && estimate >= beta
                && static_eval >= beta - 20 * depth
                && ply > 0
                && ply >= self.null_move_from
                && self.frames[ply - 1].played != NO_MOVE
                && pos.has_non_pawn(pos.side())
            {
                let r = 3 + depth / 4 + ((estimate - beta) / 200).min(3);
                let after = pos.make_null();
                self.frames[ply].played = NO_MOVE;
                self.keys.push(after.key());
                let score =
                    -self.negamax::<false>(&after, depth - r, -beta, -beta + 1, ply + 1, !cut_node);
                self.keys.pop();
                if self.stopped {
                    return 0;
                }
                if score >= beta {
                    // Un mat trouvé après un null move n'est pas prouvé.
                    let score = if score >= MATE_BOUND { beta } else { score };
                    if depth < 10 || self.null_move_from > 0 {
                        return score;
                    }
                    // Loin des feuilles, confirme sans null move : un zugzwang se verra ici.
                    self.null_move_from = ply + 3 * (depth - r) as usize / 4;
                    let check = self.negamax::<false>(pos, depth - r, beta - 1, beta, ply, false);
                    self.null_move_from = 0;
                    if self.stopped {
                        return 0;
                    }
                    if check >= beta {
                        return score;
                    }
                }
            }
        }

        // Sans coup de table, la suite est mal triée : moins cher à revoir plus tard.
        if f.iir && depth >= 4 && tt_move.is_none() && (PV || cut_node) {
            depth -= 1;
        }

        let moves = legal_moves(pos);
        if moves.is_empty() {
            return if in_check { -MATE + ply as i32 } else { 0 };
        }
        let mut scores = self.score_moves(pos, &moves, tt_move, ply);
        let mut order: MoveOrder = MoveOrder::new(&moves);
        let us = pos.side();
        let can_prune = !root && pos.has_non_pawn(us);

        let mut best = -INFINITE;
        let mut best_move = Move::NONE;
        let mut searched = 0;
        let mut quiets: [Move; 64] = [Move::NONE; 64];
        let mut quiet_count = 0;
        let mut captures: [Move; 32] = [Move::NONE; 32];
        let mut capture_count = 0;
        let mut skip_quiets = false;

        while let Some((mv, order_score)) = order.next(&mut scores) {
            if root && self.excluded.contains(&mv) {
                continue;
            }
            let quiet = mv.is_quiet();
            let gives_check = pos.gives_check(mv);
            if quiet && skip_quiets && !gives_check {
                continue;
            }
            let history = if quiet { self.quiet_history(pos, mv, ply) } else { 0 };
            let reduction = if searched > 0 {
                self.reductions[depth.min(63) as usize][searched.min(63)] / 1024
            } else {
                0
            };

            if can_prune && best > -MATE_BOUND {
                // Un échec peut mater : ni l'éval statique ni le rang du coup ne le condamnent.
                if quiet && !gives_check {
                    if f.late_move_pruning && !PV && !in_check && depth <= 7 {
                        let limit = (4 + depth * depth) / if improving { 1 } else { 2 };
                        if quiet_count as i32 >= limit {
                            skip_quiets = true;
                            continue;
                        }
                    }
                    let reduced = (depth - reduction).max(0);
                    if f.futility
                        && !PV
                        && !in_check
                        && reduced <= 6
                        && static_eval + 110 + 90 * reduced <= alpha
                        && alpha.abs() < MATE_BOUND
                    {
                        skip_quiets = true;
                        continue;
                    }
                    if f.see_pruning && depth <= 7 && !see_ge(pos, mv, -45 * depth) {
                        continue;
                    }
                } else if f.see_pruning && depth <= 6 && !see_ge(pos, mv, -110 * depth) {
                    continue;
                }
            }

            let after = pos.make(mv);
            debug_assert_eq!(gives_check, after.in_check(), "{mv} dans {}", pos.to_fen());
            // Échec non perdant : prolonge pour ne pas s'arrêter en pleine séquence forcée.
            let extension =
                i32::from(gives_check && (ply as i32) < 2 * self.root_depth && see_ge(pos, mv, 0));
            let new_depth = depth - 1 + extension;

            self.descend(pos, mv, &after, ply);
            let mut score = 0;
            let mut full_window = PV && searched == 0;
            if !full_window {
                let mut r = 0;
                if f.lmr && depth >= 3 && searched > 2 * usize::from(PV) {
                    // Captures gagnantes et promotions gardent toute leur profondeur.
                    if quiet || order_score < 0 {
                        r = reduction;
                        r += i32::from(!improving) + i32::from(cut_node);
                        r -= i32::from(PV) + i32::from(gives_check) + i32::from(in_check);
                        r -= history / 8192;
                        r = r.clamp(0, (new_depth - 1).max(0));
                    }
                }
                score = -self.negamax::<false>(
                    &after,
                    new_depth - r,
                    -alpha - 1,
                    -alpha,
                    ply + 1,
                    r > 0 || !cut_node,
                );
                if r > 0 && score > alpha && !self.stopped {
                    score = -self.negamax::<false>(
                        &after,
                        new_depth,
                        -alpha - 1,
                        -alpha,
                        ply + 1,
                        !cut_node,
                    );
                }
                full_window = PV && score > alpha && (root || score < beta);
            }
            if full_window && !self.stopped {
                score = -self.negamax::<PV>(&after, new_depth, -beta, -alpha, ply + 1, false);
            }
            self.ascend();
            // À la profondeur 1, l'arrêt ne peut venir que des nœuds enfants.
            if self.stopped {
                if root && depth == 1 && best_move.is_none() {
                    self.pv_len[1] = 0;
                    self.update_pv(0, mv);
                    self.root_score = 0;
                }
                return 0;
            }
            searched += 1;

            if score > best {
                best = score;
                if score > alpha {
                    alpha = score;
                    best_move = mv;
                    if PV {
                        self.update_pv(ply, mv);
                    }
                    if root {
                        self.root_score = score;
                    }
                }
                if alpha >= beta {
                    self.reward(
                        pos,
                        mv,
                        depth,
                        ply,
                        &quiets[..quiet_count],
                        &captures[..capture_count],
                    );
                    break;
                }
            }
            if quiet && quiet_count < quiets.len() {
                quiets[quiet_count] = mv;
                quiet_count += 1;
            } else if !quiet && capture_count < captures.len() {
                captures[capture_count] = mv;
                capture_count += 1;
            }
        }

        // Tous les coups de la racine sont exclus : ne devrait pas arriver (voir `wanted`).
        if searched == 0 && best == -INFINITE {
            return alpha;
        }
        let bound = if best >= beta {
            Bound::Lower
        } else if best > alpha_start {
            Bound::Exact
        } else {
            Bound::Upper
        };
        // Une racine privée de ses meilleurs coups ne représente plus la position.
        if !(root && !self.excluded.is_empty()) {
            self.tt.store(pos.key(), best_move, to_tt(best, ply), static_eval, depth, bound);
        }
        best
    }

    fn quiescence<const PV: bool>(
        &mut self,
        pos: &Position,
        mut alpha: i32,
        beta: i32,
        ply: usize,
    ) -> i32 {
        self.pv_len[ply] = 0;
        self.nodes += 1;
        self.seldepth = self.seldepth.max(ply);
        if self.should_stop() {
            return 0;
        }
        if ply > 0 && self.is_draw(pos, ply) {
            return 0;
        }
        let in_check = pos.in_check();
        if ply >= MAX_PLY - 1 {
            return if in_check { 0 } else { self.evaluator.evaluate(pos) };
        }
        let hit = self.tt.probe(pos.key());
        let mut tt_move = Move::NONE;
        if let Some(h) = hit {
            tt_move = h.mv;
            let score = from_tt(h.score, ply);
            if !PV && pos.halfmove() < 90 && bound_cuts(h.bound, score, alpha, beta) {
                return score;
            }
        }

        let alpha_start = alpha;
        let mut best;
        let static_eval;
        let moves;
        if in_check {
            // En échec, « ne rien faire » n'est pas une option : toutes les parades comptent.
            best = -MATE + ply as i32;
            static_eval = NO_EVAL;
            moves = legal_moves(pos);
        } else {
            static_eval = match hit {
                Some(h) if h.eval != NO_EVAL => h.eval,
                _ => self.evaluator.evaluate(pos),
            };
            best = static_eval;
            if best >= beta {
                return best;
            }
            alpha = alpha.max(best);
            moves = tactical_moves(pos);
        }

        let mut scores = self.score_moves(pos, &moves, tt_move, ply);
        let mut order = MoveOrder::new(&moves);
        let mut best_move = Move::NONE;
        while let Some((mv, _)) = order.next(&mut scores) {
            if best > -MATE_BOUND && !mv.is_quiet() {
                if !in_check && mv.promotion().is_none() {
                    // Même la pièce gagnée sans compensation ne ramène pas à alpha.
                    let gain = pos.captured(mv).map_or(0, see::value);
                    if static_eval + gain + 180 <= alpha {
                        best = best.max(static_eval + gain + 180);
                        continue;
                    }
                }
                if !see_ge(pos, mv, 0) {
                    continue;
                }
            }
            let after = pos.make(mv);
            self.descend(pos, mv, &after, ply);
            let score = -self.quiescence::<PV>(&after, -beta, -alpha, ply + 1);
            self.ascend();
            if self.stopped {
                return 0;
            }
            if score > best {
                best = score;
                if score > alpha {
                    alpha = score;
                    best_move = mv;
                    if PV {
                        self.update_pv(ply, mv);
                    }
                    if alpha >= beta {
                        break;
                    }
                }
            }
        }
        let bound = if best >= beta {
            Bound::Lower
        } else if best > alpha_start && PV {
            Bound::Exact
        } else {
            Bound::Upper
        };
        self.tt.store(pos.key(), best_move, to_tt(best, ply), static_eval, 0, bound);
        best
    }

    /// Index pièce-case du coup joué `back` demi-coups plus tôt.
    #[inline(always)]
    fn previous(&self, ply: usize, back: usize) -> Option<usize> {
        let played = self.frames[ply.checked_sub(back)?].played;
        (played != NO_MOVE).then_some(played)
    }

    fn quiet_history(&self, pos: &Position, mv: Move, ply: usize) -> i32 {
        let mut h = i32::from(self.heuristics.quiet[quiet_index(pos.side(), mv)]);
        if self.features.continuation_history {
            let current = pos.piece_on(mv.from()).idx() * 64 + mv.to().idx();
            for back in [1, 2] {
                if let Some(p) = self.previous(ply, back) {
                    h += i32::from(self.heuristics.continuation[p * PIECE_TO + current]);
                }
            }
        }
        h
    }

    /// Ordre : table, captures gagnantes (MVV-LVA), killers, réfutation, historique,
    /// captures perdantes (score négatif).
    fn score_moves(&self, pos: &Position, moves: &MoveList, tt_move: Move, ply: usize) -> Scores {
        let mut scores = [0; MAX_MOVES];
        let killers = self.heuristics.killers[ply];
        let counter = self.previous(ply, 1).map_or(Move::NONE, |p| self.heuristics.counters[p]);
        for (&mv, score) in moves.iter().zip(&mut scores) {
            *score = if mv == tt_move {
                i32::MAX
            } else if let Some(promotion) = mv.promotion() {
                match promotion {
                    PieceType::Queen => 9_000_000 + pos.captured(mv).map_or(0, see::value),
                    _ => -9_000_000,
                }
            } else if mv.is_capture() {
                let mover = pos.piece_on(mv.from());
                let victim = pos.captured(mv).unwrap_or(PieceType::Pawn);
                let slot = (mover.idx() * 64 + mv.to().idx()) * 6 + victim.idx();
                let mvv = see::value(victim) * 64 - mover.idx() as i32 % 6
                    + i32::from(self.heuristics.capture[slot]);
                if see_ge(pos, mv, 0) { 8_000_000 + mvv } else { -5_000_000 + mvv }
            } else if mv == killers[0] {
                4_000_002
            } else if mv == killers[1] {
                4_000_001
            } else if mv == counter {
                4_000_000
            } else {
                // Décalé pour rester positif : un score négatif signale une mauvaise capture.
                1_000_000 + self.quiet_history(pos, mv, ply)
            };
        }
        scores
    }

    /// Coupure bêta : récompense le coup, pénalise ceux essayés avant lui.
    fn reward(
        &mut self,
        pos: &Position,
        mv: Move,
        depth: i32,
        ply: usize,
        quiets: &[Move],
        captures: &[Move],
    ) {
        let bonus = (150 * depth - 50).min(1600);
        let slot = |m: Move| {
            let victim = pos.captured(m).unwrap_or(PieceType::Pawn);
            (pos.piece_on(m.from()).idx() * 64 + m.to().idx()) * 6 + victim.idx()
        };
        if mv.is_quiet() {
            let killers = &mut self.heuristics.killers[ply];
            if killers[0] != mv {
                *killers = [mv, killers[0]];
            }
            if let Some(p) = self.previous(ply, 1) {
                self.heuristics.counters[p] = mv;
            }
            self.adjust_quiet(pos, mv, ply, bonus);
            for &q in quiets {
                self.adjust_quiet(pos, q, ply, -bonus);
            }
        } else {
            gravity(&mut self.heuristics.capture[slot(mv)], bonus);
        }
        for &c in captures {
            gravity(&mut self.heuristics.capture[slot(c)], -bonus);
        }
    }

    fn adjust_quiet(&mut self, pos: &Position, mv: Move, ply: usize, bonus: i32) {
        gravity(&mut self.heuristics.quiet[quiet_index(pos.side(), mv)], bonus);
        if self.features.continuation_history {
            let current = pos.piece_on(mv.from()).idx() * 64 + mv.to().idx();
            for back in [1, 2] {
                if let Some(p) = self.previous(ply, back) {
                    gravity(&mut self.heuristics.continuation[p * PIECE_TO + current], bonus);
                }
            }
        }
    }
}

type Scores = [i32; MAX_MOVES];

/// Tri paresseux : le meilleur coup restant est cherché à la demande.
struct MoveOrder {
    moves: [Move; MAX_MOVES],
    len: usize,
    next: usize,
}

impl MoveOrder {
    #[inline(always)]
    fn new(list: &MoveList) -> MoveOrder {
        let mut moves = [Move::NONE; MAX_MOVES];
        moves[..list.len()].copy_from_slice(list);
        MoveOrder { moves, len: list.len(), next: 0 }
    }

    #[inline(always)]
    fn next(&mut self, scores: &mut Scores) -> Option<(Move, i32)> {
        if self.next >= self.len {
            return None;
        }
        let mut best = self.next;
        for i in self.next + 1..self.len {
            if scores[i] > scores[best] {
                best = i;
            }
        }
        self.moves.swap(self.next, best);
        scores.swap(self.next, best);
        self.next += 1;
        Some((self.moves[self.next - 1], scores[self.next - 1]))
    }
}

#[inline(always)]
fn bound_cuts(bound: Bound, score: i32, alpha: i32, beta: i32) -> bool {
    match bound {
        Bound::Exact => true,
        Bound::Lower => score >= beta,
        Bound::Upper => score <= alpha,
        Bound::None => false,
    }
}

/// Dans la table, un mat se compte depuis le nœud et non depuis la racine.
#[inline(always)]
fn to_tt(score: i32, ply: usize) -> i32 {
    match score {
        s if s >= MATE_BOUND => s + ply as i32,
        s if s <= -MATE_BOUND => s - ply as i32,
        s => s,
    }
}

#[inline(always)]
fn from_tt(score: i32, ply: usize) -> i32 {
    match score {
        s if s >= MATE_BOUND => s - ply as i32,
        s if s <= -MATE_BOUND => s + ply as i32,
        s => s,
    }
}
