//! Notation algébrique : écriture (française ou anglaise) et lecture (anglaise).

use crate::movegen::{has_legal_move, legal_moves};
use crate::position::Position;
use crate::types::{Move, PieceType, Square};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Language {
    French,
    English,
}

fn letter(kind: PieceType, language: Language) -> &'static str {
    match (kind, language) {
        (PieceType::Pawn, _) => "",
        (PieceType::Knight, Language::French) => "C",
        (PieceType::Bishop, Language::French) => "F",
        (PieceType::Rook, Language::French) => "T",
        (PieceType::Queen, Language::French) => "D",
        (PieceType::King, Language::French) => "R",
        (PieceType::Knight, Language::English) => "N",
        (PieceType::Bishop, Language::English) => "B",
        (PieceType::Rook, Language::English) => "R",
        (PieceType::Queen, Language::English) => "Q",
        (PieceType::King, Language::English) => "K",
    }
}

pub fn to_san(pos: &Position, mv: Move, language: Language) -> String {
    let after = pos.make(mv);
    let suffix = match (after.in_check(), has_legal_move(&after)) {
        (true, false) => "#",
        (true, true) => "+",
        _ => "",
    };
    match mv.flag() {
        Move::CASTLE_KING => return format!("O-O{suffix}"),
        Move::CASTLE_QUEEN => return format!("O-O-O{suffix}"),
        _ => {}
    }
    let kind = pos.piece_on(mv.from()).kind().unwrap_or(PieceType::Pawn);
    let from = mv.from().to_string();
    let mut out = String::from(letter(kind, language));
    if kind == PieceType::Pawn {
        if mv.is_capture() {
            out.push_str(&from[..1]);
        }
    } else {
        let rivals: Vec<Square> = legal_moves(pos)
            .iter()
            .filter(|m| m.to() == mv.to() && m.from() != mv.from())
            .map(|m| m.from())
            .filter(|&s| pos.piece_on(s).kind() == Some(kind))
            .collect();
        if !rivals.is_empty() {
            let same_file = rivals.iter().any(|s| s.file() == mv.from().file());
            let same_rank = rivals.iter().any(|s| s.rank() == mv.from().rank());
            match (same_file, same_rank) {
                (false, _) => out.push_str(&from[..1]),
                (true, false) => out.push_str(&from[1..]),
                (true, true) => out.push_str(&from),
            }
        }
    }
    if mv.is_capture() {
        out.push('x');
    }
    out.push_str(&mv.to().to_string());
    if let Some(p) = mv.promotion() {
        out.push('=');
        out.push_str(letter(p, language));
    }
    out + suffix
}

/// Suite de coups à partir d'une position. S'arrête au premier coup illégal.
pub fn line_to_san(pos: &Position, line: &[Move], language: Language) -> Vec<String> {
    let mut pos = *pos;
    let mut out = Vec::with_capacity(line.len());
    for &mv in line {
        if !legal_moves(&pos).contains(&mv) {
            break;
        }
        out.push(to_san(&pos, mv, language));
        pos = pos.make(mv);
    }
    out
}

/// Lit un coup en notation anglaise. `None` s'il est illégal ou ambigu.
pub fn parse_san(pos: &Position, text: &str) -> Option<Move> {
    let clean: String = text
        .trim()
        .chars()
        .filter(|c| !matches!(c, '+' | '#' | '!' | '?' | '=' | 'x' | '-'))
        .collect();
    let moves = legal_moves(pos);
    if matches!(clean.as_str(), "OO" | "00" | "OOO" | "000") {
        let flag = if clean.len() == 2 { Move::CASTLE_KING } else { Move::CASTLE_QUEEN };
        return moves.iter().copied().find(|m| m.flag() == flag);
    }
    if !clean.is_ascii() {
        return None;
    }
    let mut rest = clean.as_str();
    let kind = match rest.chars().next()? {
        c if c.is_ascii_uppercase() => {
            rest = &rest[1..];
            PieceType::from_char(c)?
        }
        _ => PieceType::Pawn,
    };
    let promotion = match rest.chars().last()? {
        c if c.is_ascii_uppercase() => {
            rest = &rest[..rest.len() - 1];
            Some(PieceType::from_char(c)?)
        }
        _ => None,
    };
    if rest.len() < 2 {
        return None;
    }
    let (hint, target) = rest.split_at(rest.len() - 2);
    let target = Square::parse(target)?;
    let hint_ok = |from: Square| hint.chars().all(|c| from.to_string().contains(c));

    let mut matching = moves.iter().copied().filter(|m| {
        !m.is_castle()
            && m.to() == target
            && m.promotion() == promotion
            && pos.piece_on(m.from()).kind() == Some(kind)
            && hint_ok(m.from())
    });
    let found = matching.next()?;
    matching.next().is_none().then_some(found)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::Color;

    fn san(fen: &str, uci: &str) -> String {
        let pos = Position::from_fen(fen).unwrap();
        let mv = *legal_moves(&pos).iter().find(|m| m.to_string() == uci).unwrap();
        to_san(&pos, mv, Language::French)
    }

    #[test]
    fn notation_francaise() {
        assert_eq!(san(crate::START_FEN, "g1f3"), "Cf3");
        assert_eq!(san("4k3/P7/8/8/8/8/8/4K3 w - - 0 1", "a7a8q"), "a8=D+");
        assert_eq!(san("6k1/5ppp/8/8/8/8/8/K2R4 w - - 0 1", "d1d8"), "Td8#");
        assert_eq!(san("r3k3/8/8/8/8/8/8/4K2R w K - 0 1", "e1g1"), "O-O");
        // Chess960 : le roque est joué vers la tour, mais s'écrit pareil.
        assert_eq!(san("4k3/8/8/8/8/8/8/1R3K2 w B - 0 1", "f1b1"), "O-O-O");
        // Ambiguïtés : colonne, puis rangée.
        assert_eq!(san("4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1", "a1d1"), "Td1");
        assert_eq!(san("4k3/8/8/8/8/4K3/8/R6R w - - 0 1", "a1d1"), "Tad1");
        assert_eq!(san("4k3/8/8/R7/8/8/8/R3K3 w - - 0 1", "a1a3"), "T1a3");
    }

    /// Lire ce qu'on écrit redonne le même coup, sur des parties aléatoires.
    #[test]
    fn aller_retour() {
        let mut seed = 77u64;
        for game in 0..90 {
            let mut pos = match game % 3 {
                0 => Position::from_fen("1r3kr1/pppppppp/8/8/8/8/PPPPPPPP/1R3KR1 w GBgb - 0 1")
                    .unwrap(),
                _ => Position::startpos(),
            };
            for _ in 0..120 {
                let moves = legal_moves(&pos);
                if moves.is_empty() {
                    break;
                }
                for &mv in moves.iter() {
                    let text = to_san(&pos, mv, Language::English);
                    assert_eq!(parse_san(&pos, &text), Some(mv), "{text} : {}", pos.to_fen());
                }
                seed ^= seed << 13;
                seed ^= seed >> 7;
                seed ^= seed << 17;
                pos = pos.make(moves[seed as usize % moves.len()]);
            }
        }
    }

    #[test]
    fn lecture_refusee() {
        let pos = Position::startpos();
        for text in ["", "e5", "Nd2", "Zf3", "e4e4e4", "é4", "O-O", "N", "xx"] {
            assert_eq!(parse_san(&pos, text), None, "{text}");
        }
        assert_eq!(pos.side(), Color::White);
    }
}
