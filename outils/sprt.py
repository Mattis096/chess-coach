#!/usr/bin/env python3
"""Valide les réglages du moteur au SPRT, avec fastchess.

Chaque technique est ajoutée à la configuration déjà acceptée, puis jouée contre elle :
    outils/sprt.py                      toute la chaîne
    outils/sprt.py Lmr Futility         seulement ces techniques, le reste étant actif
    outils/sprt.py --acquis NullMove Lmr    reprend la chaîne après ces techniques
    outils/sprt.py Iir --sans Lmr       le reste étant actif, sauf Lmr des deux côtés
    outils/sprt.py --reseau a.nnue          un réseau contre l'évaluation classique
    outils/sprt.py --reseau b.nnue --contre a.nnue    un réseau contre un autre

Laisser la machine au calme : une compilation pendant un match provoque des pertes au temps.
Elles sont comptées dans chaque résultat. Les bornes du SPRT sont en Elo normalisé (nElo).

Les résultats s'ajoutent à outils/sprt/resultats.tsv. Le binaire est copié au départ : on peut
recompiler pendant les matchs.
"""
import argparse, pathlib, re, shutil, subprocess, sys, time

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "outils" / "sprt"
FASTCHESS = ROOT / "outils" / "fastchess" / "fastchess"
CHAIN = ["NullMove", "Lmr", "ReverseFutility", "Futility", "LateMovePruning", "SeePruning",
         "Mobility", "Threats", "ContinuationHistory", "Iir"]


def options(active):
    return [f"option.{name}={'true' if name in active else 'false'}" for name in CHAIN]


def match(binary, book, name, new, base, args):
    command = [
        str(FASTCHESS),
        "-engine", f"cmd={binary}", f"name=avec-{name}", *new,
        "-engine", f"cmd={binary}", f"name=sans-{name}", *base,
        "-each", f"tc={args.tc}", "option.Hash=16", "proto=uci", "timemargin=30",
        "-openings", f"file={book}", "format=epd", "order=random", "-srand", "42",
        "-rounds", str(args.rounds), "-games", "2", "-repeat", "-concurrency", str(args.jobs),
        "-sprt", f"elo0={args.elo0}", f"elo1={args.elo1}", "alpha=0.05", "beta=0.05",
        "-ratinginterval", "50", "-pgnout", f"file={OUT / (name + '.pgn')}",
        "-log", f"file={OUT / 'fastchess.log'}", "level=warn",
    ]
    run = subprocess.run(command, cwd=OUT, capture_output=True, text=True)
    text = run.stdout + run.stderr
    (OUT / f"{name}.txt").write_text(text)
    return text


def evaluation(network):
    """Options d'évaluation : un réseau, ou l'évaluation classique."""
    if network is None:
        return ["option.Nnue=false"]
    return [f"option.EvalFile={pathlib.Path(network).resolve()}"]


def last(pattern, text, default="?"):
    found = re.findall(pattern, text)
    return found[-1] if found else default


def play(binary, book, name, new, base, args):
    """Joue un match, l'ajoute aux résultats. Renvoie `True` si la nouveauté est acceptée."""
    start = time.time()
    pgn = OUT / f"{name}.pgn"
    pgn.unlink(missing_ok=True)
    text = match(binary, book, name, new, base, args)
    verdict = "accepté" if "H1 was accepted" in text else (
        "rejeté" if "H0 was accepted" in text else "sans conclusion")
    late = pgn.read_text().count("loses on time") if pgn.exists() else 0
    line = "\t".join([
        name, verdict,
        "Elo " + last(r"(?<!n)Elo: ([^,\n]+)", text), "LLR " + last(r"LLR: ([^\n]+)", text),
        last(r"Games: (\d+, Wins: \d+, Losses: \d+, Draws: \d+)", text) + " parties",
        f"tc {args.tc}", f"{time.time() - start:.0f} s", f"{late} perte(s) au temps"])
    print(line, flush=True)
    with open(OUT / "resultats.tsv", "a") as f:
        f.write(line + "\n")
    return verdict == "accepté"


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    p.add_argument("techniques", nargs="*", help="techniques à tester isolément")
    p.add_argument("--acquis", nargs="+", default=[], help="techniques déjà acceptées")
    p.add_argument("--sans", nargs="+", default=[], help="techniques coupées des deux côtés")
    p.add_argument("--reseau", help="réseau à tester, avec les réglages par défaut du moteur")
    p.add_argument("--contre", help="réseau de référence (défaut : évaluation classique)")
    p.add_argument("--tc", default="1+0.01")
    p.add_argument("--jobs", type=int, default=6)
    p.add_argument("--rounds", type=int, default=2000)
    p.add_argument("--elo0", type=float, default=0)
    p.add_argument("--elo1", type=float, default=10)
    args = p.parse_args()
    unknown = set(args.techniques + args.acquis + args.sans) - set(CHAIN)
    if unknown:
        sys.exit(f"techniques inconnues : {', '.join(sorted(unknown))}")

    OUT.mkdir(exist_ok=True)
    binary = OUT / f"moteur-{int(time.time())}"
    shutil.copy2(ROOT / "target" / "release" / "chess-coach", binary)
    book = OUT / "ouvertures.epd"
    if not book.exists():
        book.write_text(subprocess.run([str(binary), "ouvertures", "3000"], check=True,
                                       capture_output=True, text=True).stdout)

    if args.reseau:
        name = pathlib.Path(args.reseau).stem
        play(binary, book, name, evaluation(args.reseau), evaluation(args.contre), args)
        return
    if args.techniques:
        todo = args.techniques
        accepted = [c for c in CHAIN if c not in todo + args.sans]
    else:
        todo = [c for c in CHAIN if c not in args.acquis]
        accepted = list(args.acquis)
    for name in todo:
        if play(binary, book, name, options(accepted + [name]), options(accepted), args):
            accepted.append(name)
    print("configuration retenue :", ", ".join(accepted), flush=True)


if __name__ == "__main__":
    main()
