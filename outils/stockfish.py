#!/usr/bin/env python3
"""Mesure notre niveau contre Stockfish bridé, puis fait relire nos défaites par Stockfish.

    outils/stockfish.py match --elo 2800 --parties 300      match, PGN dans outils/sprt/
    outils/stockfish.py fautes outils/sprt/sf-2800.pgn      nos fautes, classées

Stockfish est un programme séparé, hors du dépôt (`--stockfish` ou la variable STOCKFISH). Son
`UCI_Elo` est étalonné à 120 s + 1 s : à une autre cadence, il donne un ordre de grandeur, pas un Elo.
"""
import argparse, collections, concurrent.futures, json, math, os, pathlib, re, shutil, subprocess, sys, threading, time

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "outils" / "sprt"
DEFAULT = pathlib.Path.home() / "moteurs-externes/stockfish-19/stockfish/stockfish-linux-x86-64-universal"
VALUES = {"p": 1, "n": 3, "b": 3, "r": 5, "q": 9, "k": 0}
SCALE = 217  # score de Stockfish vers chances de gain, mesuré par `entrainement separer`
FAULT, BLUNDER = 0.15, 0.25  # mêmes seuils que engine/src/judge.rs
LOST = 0.03  # partie déjà perdue : la suite n'apprend plus rien
KINDS = ["tactique", "sécurité du roi", "ouverture", "finale", "position"]


def play(args):
    OUT.mkdir(exist_ok=True)
    name = args.nom or f"sf-{args.elo}"
    binary = OUT / f"moteur-{int(time.time())}"
    shutil.copy2(ROOT / "target" / "release" / "chess-coach", binary)
    pgn = OUT / f"{name}.pgn"
    pgn.unlink(missing_ok=True)
    network = [f"option.EvalFile={pathlib.Path(args.reseau).resolve()}"] if args.reseau else []
    command = [
        str(ROOT / "outils/fastchess/fastchess"),
        "-engine", f"cmd={binary}", "name=nous", *network,
        "-engine", f"cmd={args.stockfish}", "name=stockfish",
        "option.UCI_LimitStrength=true", f"option.UCI_Elo={args.elo}",
        "-each", f"tc={args.tc}", "option.Hash=16", "proto=uci", "timemargin=30",
        "-openings", f"file={OUT / 'ouvertures.epd'}", "format=epd", "order=random", "-srand", "7",
        "-rounds", str(args.parties // 2), "-games", "2", "-repeat", "-concurrency", str(args.jobs),
        "-ratinginterval", "10", "-pgnout", f"file={pgn}", "notation=uci",
        "-log", f"file={OUT / 'fastchess.log'}", "level=warn"]
    start = time.time()
    run = subprocess.run(command, cwd=OUT, capture_output=True, text=True)
    (OUT / f"{name}.txt").write_text(run.stdout + run.stderr)
    games = read(pgn)
    points = [g["points"] for g in games]
    n, mean = len(points), sum(points) / max(len(points), 1)
    # Deux parties par ouverture, couleurs échangées : l'incertitude se calcule par paire.
    rounds = collections.defaultdict(list)
    for g in games:
        rounds[g["round"]].append(g["points"])
    pairs = [sum(r) / 2 for r in rounds.values() if len(r) == 2]
    spread = 1.96 * math.sqrt(sum((p - mean) ** 2 for p in pairs) / max(len(pairs) - 1, 1) / max(len(pairs), 1))
    elo = lambda s: -400 * math.log10(1 / min(max(s, 0.001), 0.999) - 1)
    print(f"{name} : {n} parties, {points.count(1)} gagnées, {points.count(.5)} nulles, "
          f"{points.count(0)} perdues, {100 * mean:.1f} % ± {100 * spread:.1f} ; "
          f"écart {elo(mean):+.0f} [{elo(mean - spread):+.0f}, {elo(mean + spread):+.0f}] ; tc {args.tc} ; "
          f"{time.time() - start:.0f} s ; "
          f"{sum(g['late'] for g in games)} perte(s) au temps", flush=True)


def read(path):
    """Parties d'un PGN de fastchess, coups en notation UCI."""
    games = []
    for block in re.split(r"\n(?=\[Event )", path.read_text()):
        tags = dict(re.findall(r'^\[(\w+) "(.*)"\]$', block, re.M))
        if tags.get("Result") not in ("1-0", "0-1", "1/2-1/2"):
            continue
        body = block.split("\n\n", 1)[1]
        moves = re.findall(r"\b[a-h][1-8][a-h][1-8][qrbn]?\b", re.sub(r"\{[^}]*\}", " ", body))
        white = tags["White"] == "nous"
        points = {"1-0": 1, "0-1": 0, "1/2-1/2": .5}[tags["Result"]]
        games.append({"round": tags["Round"].split(".")[0], "white": white, "fen": tags["FEN"], "moves": moves,
                      "points": points if white else 1 - points, "late": "on time" in block})
    return games


class Board:
    """Suit les pièces, sans générer de coups : ceux du PGN et de Stockfish sont légaux."""

    def __init__(self, fen):
        rows, side = fen.split()[:2]
        self.white, self.cells = side == "w", {}
        for y, row in zip(range(8, 0, -1), rows.split("/")):
            x = 0
            for c in row:
                if c.isdigit():
                    x += int(c)
                else:
                    self.cells["abcdefgh"[x] + str(y)] = c
                    x += 1

    def play(self, move):
        a, b = move[:2], move[2:4]
        piece = self.cells.pop(a)
        if piece in "Pp" and a[0] != b[0] and b not in self.cells:
            self.cells.pop(b[0] + a[1])  # prise en passant
        if piece in "Kk" and a[0] == "e" and b[0] in "gc":
            rook, to = ("h", "f") if b[0] == "g" else ("a", "d")
            self.cells[to + a[1]] = self.cells.pop(rook + a[1])
        if len(move) == 5:
            piece = move[4].upper() if self.white else move[4]
        self.cells[b] = piece
        self.white = not self.white

    def balance(self):
        return sum(VALUES[p.lower()] * (1 if p.isupper() else -1) for p in self.cells.values())

    def pieces(self):
        return sum(VALUES[p.lower()] for p in self.cells.values() if p not in "Pp")


class Engine:
    def __init__(self, path):
        self.process = subprocess.Popen([path], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1)
        self.send("setoption name Hash value 64")
        self.send("isready")
        while self.line() != "readyok":
            pass

    def send(self, text):
        self.process.stdin.write(text + "\n")

    def line(self):
        line = self.process.stdout.readline()
        if not line:
            raise RuntimeError("Stockfish s'est arrêté")
        return line.strip()

    def search(self, fen, moves, nodes):
        """Score pour le camp au trait, mat éventuel et variante."""
        self.send(f"position fen {fen} moves {' '.join(moves)}")
        self.send(f"go nodes {nodes}")
        found = None
        while not (line := self.line()).startswith("bestmove"):
            m = re.search(r" score (cp|mate) (-?\d+)( \w+bound)? .*? pv (.+)", line)
            if m and (found is None or not m[3]):
                value = int(m[2])
                score = value if m[1] == "cp" else (30000 if value > 0 else -30000)
                found = {"score": score, "mate": value if m[1] == "mate" else None, "pv": m[4].split()}
        if found is None:  # mat ou pat sur l'échiquier
            self.send("d")
            self.send("isready")
            checked = False
            while (line := self.line()) != "readyok":
                checked |= line.startswith("Checkers: ") and len(line) > 10
            found = {"score": -30000 if checked else 0, "mate": 0 if checked else None, "pv": []}
        return found


def chances(score):
    return 1 / (1 + math.exp(-max(-9000, min(9000, score)) / SCALE))


def settled(board, line):
    """Bilan matériel pour les blancs au bout de la variante, arrêtée hors d'un échange."""
    b = Board.__new__(Board)
    b.white, b.cells = board.white, dict(board.cells)
    values = [b.balance()]
    for move in line[:10]:
        b.play(move)
        values.append(b.balance())
    # Dernier moment où le bilan tient deux demi-coups : pas de prise en suspens.
    for i in range(len(values) - 1, 1, -1):
        if values[i] == values[i - 1] == values[i - 2]:
            return values[i]
    return values[-1]


def classify(board, before, move, after, ply):
    """Nature d'une faute, lue dans les deux variantes de Stockfish."""
    sign = 1 if board.white else -1
    best, played = sign * settled(board, before["pv"]), sign * settled(board, [move] + after["pv"])
    lost_mate = after["mate"] is not None and after["mate"] >= 0
    won_mate = before["mate"] is not None and before["mate"] > 0
    heavy = board.pieces()
    phase = "finale" if heavy <= 26 else ("ouverture" if ply < 24 else "milieu")
    if best - played >= 2 or won_mate:
        kind = "tactique"
    elif lost_mate or king_attacked(board, [move] + after["pv"]):
        kind = "sécurité du roi" if phase != "finale" else "finale"
    else:
        kind = {"finale": "finale", "ouverture": "ouverture"}.get(phase, "position")
    return kind, phase, best - played


def in_check(cells, white):
    """Le roi de ce camp est-il attaqué ?"""
    grid = {(ord(s[0]) - 97, int(s[1]) - 1): p for s, p in cells.items()}
    x, y = next(s for s, p in grid.items() if p == ("K" if white else "k"))
    enemy = lambda p, kinds: p is not None and p.isupper() != white and p.lower() in kinds
    if any(enemy(grid.get((x + a, y + b)), "n") for a in (-2, -1, 1, 2) for b in (-2, -1, 1, 2) if abs(a) != abs(b)):
        return True
    if any(enemy(grid.get((x + a, y + (1 if white else -1))), "p") for a in (-1, 1)):
        return True
    for a, b in [(a, b) for a in (-1, 0, 1) for b in (-1, 0, 1) if a or b]:
        u, v = x + a, y + b
        while 0 <= u < 8 and 0 <= v < 8:
            if (u, v) in grid:
                if enemy(grid[u, v], "qb" if a and b else "qr"):
                    return True
                break
            u, v = u + a, v + b
    return False


def king_attacked(board, line):
    """Dame adverse présente, et dans la variante : deux échecs, ou deux pièces dont la dame près du roi."""
    b = Board.__new__(Board)
    b.white, b.cells = board.white, dict(board.cells)
    us, near, checks = board.white, {}, 0
    if ("q" if us else "Q") not in b.cells.values():
        return False
    for i, move in enumerate(line[:12]):
        piece = b.cells[move[:2]]
        b.play(move)
        if i % 2 == 0:
            continue
        checks += in_check(b.cells, us)
        king = next(s for s, p in b.cells.items() if p == ("K" if us else "k"))
        distance = max(abs(ord(king[0]) - ord(move[2])), abs(int(king[1]) - int(move[3])))
        near.pop(move[:2], None)
        if distance <= 2 and piece not in "PpKk":
            near[move[2:4]] = piece.lower()
    return checks >= 2 or (len(near) >= 2 and "q" in near.values())


def review(engine, game, nodes):
    """Relit une défaite. Chaque faute repérée est confirmée avec dix fois plus de nœuds."""
    start = Board(game["fen"])
    first = 0 if start.white == game["white"] else 1
    offset = 2 * (int(game["fen"].split()[5]) - 1) + (0 if start.white else 1)
    faults, board, checked = [], start, 0
    moves = game["moves"]
    for i, move in enumerate(moves):
        if i % 2 == first:
            before = engine.search(game["fen"], moves[:i], nodes)
            if chances(before["score"]) < LOST:
                break
            checked += 1
            if before["pv"] and before["pv"][0] != move:
                after = engine.search(game["fen"], moves[:i + 1], nodes)
                if chances(before["score"]) - chances(-after["score"]) >= FAULT * 0.7:
                    before = engine.search(game["fen"], moves[:i], nodes * 10)
                    after = engine.search(game["fen"], moves[:i + 1], nodes * 10)
                    loss = chances(before["score"]) - chances(-after["score"])
                    if loss >= FAULT and before["pv"][0] != move:
                        kind, phase, material = classify(board, before, move, after, offset + i)
                        faults.append({"coup": (offset + i) // 2 + 1, "joue": move, "mieux": before["pv"][0],
                                       "avant": before["score"], "apres": -after["score"], "perdu": round(loss, 3),
                                       "genre": kind, "phase": phase, "materiel": material,
                                       "variante": after["pv"][:12], "fen": game["fen"], "coups": moves[:i]})
        board.play(move)
    return faults, checked


def faults(args):
    games = read(pathlib.Path(args.pgn))
    lost = [g for g in games if g["points"] == 0][:args.max]
    print(f"{len(lost)} défaites à relire, {args.noeuds} nœuds par position, {args.jobs} fils", flush=True)
    local, start, results = threading.local(), time.time(), []

    def one(game):
        if not hasattr(local, "engine"):
            local.engine = Engine(args.stockfish)
        return review(local.engine, game, args.noeuds)

    with concurrent.futures.ThreadPoolExecutor(args.jobs) as pool:
        for i, r in enumerate(pool.map(one, lost), 1):
            results.append(r)
            if i % 20 == 0 or i == len(lost):
                print(f"  {i}/{len(lost)}, {time.time() - start:.0f} s", flush=True)
    everything = [f for r, _ in results for f in r]
    decisive = [max(r, key=lambda f: f["perdu"]) for r, _ in results if r]
    print(f"{sum(n for _, n in results)} de nos coups relus, {len(everything)} fautes confirmées, dont "
          f"{sum(f['perdu'] >= BLUNDER for f in everything)} gaffes ; "
          f"{sum(not r for r, _ in results)} défaites sans faute nette (perdues petit à petit)")
    print(f"{'genre':<16} {'fautes':>7} {'gaffes':>7} {'plus grosse de la partie':>25}")
    for kind in KINDS:
        of = [f for f in everything if f["genre"] == kind]
        print(f"{kind:<16} {len(of):>7} {sum(f['perdu'] >= BLUNDER for f in of):>7} "
              f"{sum(f['genre'] == kind for f in decisive):>25}")
    print("tactiques par phase :", dict(collections.Counter(f["phase"] for f in everything if f["genre"] == "tactique")))
    target = pathlib.Path(args.pgn).with_suffix(".fautes.json")
    target.write_text(json.dumps([{"fautes": r, "relus": n} for r, n in results], ensure_ascii=False, indent=1))
    print(f"détail dans {target} ; {time.time() - start:.0f} s")
    sys.stdout.flush()
    os._exit(0)  # les Stockfish encore ouverts s'arrêtent avec leur entrée


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    p.add_argument("--stockfish", default=os.environ.get("STOCKFISH", str(DEFAULT)))
    sub = p.add_subparsers(dest="action", required=True)
    m = sub.add_parser("match")
    m.add_argument("--elo", type=int, required=True)
    m.add_argument("--parties", type=int, default=300)
    m.add_argument("--tc", default="10+0.1")
    m.add_argument("--reseau", help="défaut : celui inclus dans le binaire")
    m.add_argument("--nom")
    m.add_argument("--jobs", type=int, default=6)
    f = sub.add_parser("fautes")
    f.add_argument("pgn")
    f.add_argument("--noeuds", type=int, default=200_000)
    f.add_argument("--max", type=int, default=10**6)
    f.add_argument("--jobs", type=int, default=8)
    args = p.parse_args()
    play(args) if args.action == "match" else faults(args)


if __name__ == "__main__":
    main()
