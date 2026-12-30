# Le moteur

Écrit de zéro en Rust, sans bibliothèque d'échecs ni dépendance. L'évaluation par réseau de neurones a
sa propre page : [reseau.md](reseau.md).

## Comment un coup est jugé

`engine/src/judge.rs` cherche le meilleur coup, puis la meilleure réponse au coup joué, et compare les
**chances de gain**, pas les centipions : perdre un pion ne pèse pas pareil à égalité et avec une dame
de plus. La courbe score → chances vient des résultats du moteur contre lui-même.

| Chances perdues | Classe | Alerte |
|---|---|---|
| 25 points ou plus | gaffe | oui |
| 15 à 25 | erreur | oui |
| 8 à 15 | imprécision | non, sauf mat manqué |

Chaque faute reçoit une cause, lue dans les variantes calculées et jamais devinée : mat laissé, mat
manqué, pièce en prise, tactique subie, gain manqué, ou perte de position faute de mieux. L'historique
compte ces causes.

Un indice demandé passe toujours avant un jugement, qui reprend ensuite.

## Le livre d'ouvertures

`engine/livre/ouvertures.txt` : 210 ouvertures écrites à la main, une par ligne.

```
code | nom | coups jusqu'au nom / suite ; autre suite | idée
```

Un `?` après le code marque une ouverture douteuse : elle est nommée, jamais conseillée. Une idée vide
reprend celle de l'ouverture parente. La reconnaissance se fait par position, donc une transposition
retrouve son nom. Un coup du livre n'est jamais compté comme une faute.

Après une modification :

```bash
cargo test -p engine --test openings                # coups légaux, format, noms
cargo test -p engine --test openings -- --ignored   # le moteur relit chaque coup, 2 minutes
```

Les codes ont été comparés à la liste publique `lichess-org/chess-openings` (CC0). Les noms, idées et
suites n'en viennent pas.

## Mesurer un changement de force

`outils/sprt.py` compare deux réglages du même binaire avec fastchess. À compiler une fois :

```bash
git clone --depth 1 https://github.com/Disservin/fastchess outils/fastchess
make -C outils/fastchess -j
outils/sprt.py            # toute la chaîne
outils/sprt.py Lmr        # une technique, le reste étant actif
```

Une nouvelle technique se branche avec un interrupteur dans `Features` (recherche) ou `Terms`
(évaluation), puis son nom dans `toggles` (`cli/src/uci.rs`) et `CHAIN` (`outils/sprt.py`).

Résultats mesurés le 29 décembre 2026, contre le même moteur sans la technique (tc 1+0.01, SPRT nElo
[0, 10]) :

| Technique | Elo | Parties | Décision |
|---|---|---|---|
| NullMove | +90,18 ± 30,51 | 386 | gardée |
| Lmr | +202,06 ± 44,86 | 210 | gardée |
| ReverseFutility | +33,73 ± 17,57 | 992 | gardée |
| Futility | +70,27 ± 25,58 | 436 | gardée |
| LateMovePruning | +118,51 ± 34,82 | 274 | gardée |
| SeePruning | +36,62 ± 18,29 | 876 | gardée |
| Mobility | +106,31 ± 32,56 | 310 | gardée |
| Threats | +46,47 ± 20,79 | 692 | gardée |
| ContinuationHistory | −46,33 ± 23,30 | 596 | désactivée |
| Iir | −1,65 ± 8,12 | 4 000 | désactivée : aucun gain démontré |

Ces écarts ne s'additionnent pas et ne donnent pas un classement.
