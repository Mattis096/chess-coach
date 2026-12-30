# Le réseau NNUE

`(768 → 128) x 2 → 1`. Jusqu'à `h3`, chaque réseau est entraîné uniquement sur des parties du moteur
contre lui-même, avec ses propres notes. Stockfish sert d'adversaire de test et, dans un essai décrit plus
bas, de professeur qui note nos positions. Rien de lui n'entre dans le dépôt, donc ni dans l'extension :
ni son code, ni son réseau, ni son binaire.

Le réseau livré est `engine/reseaux/reseau.nnue`, inclus dans le binaire. Fichier vide : évaluation
classique seule.
L'évaluation classique reste utilisée quand un camp n'a plus que son roi, ou à quatre pièces sans
pion.

Résultats mesurés les 29 et 30 décembre 2026 (tc 1+0.01, SPRT nElo [0, 10]) :

| Réseau | Positions | Contre | Elo | Parties |
|---|---|---|---|---|
| `inter` | 5,66 M | évaluation classique | +82,89 ± 28,79 | 410 |
| `h1` | 12,0 M | évaluation classique | +160,17 ± 40,01 | 246 |
| `h1` | 12,0 M | `inter` | +110,67 ± 33,90 | 318 |
| `h2` | 85,0 M | `h1` | +249,53 ± 50,02 | 190 |
| `h3` | 151,2 M | `h2` | +94,88 ± 31,39 | 364 |

Le réseau livré est `h3`, 100 % maison : 32,3 M de positions jouées par le moteur avec `h1` et 118,9 M
avec `h2`.
Un match arrêté tôt par le SPRT surestime souvent l'écart : le gain est démontré, sa taille l'est moins.

`h1`, `h2` et `h3` sont entraînés avec `--lot 16384 --pas 0.002`. `inter`, `h1`, `h2` et `h3` restent dans
`entrainement/reseaux/`, comme adversaires de référence.

## Stockfish comme professeur : premier essai

6,5 M de positions de `h3-*`, notées par Stockfish 19 à 1 000 nœuds, puis deux réseaux entraînés sur les
mêmes positions, dans le même ordre. Ses scores sont multipliés par 0,729 pour retrouver notre échelle
(222 chez lui, 162 chez nous). Mesuré le 30 décembre 2026, mêmes réglages de match :

| Réseau | Contre | Elo | Parties | Décision |
|---|---|---|---|---|
| notes de Stockfish | nos notes, mêmes positions | +48,60 ± 21,54 | 662 | accepté |
| notes de Stockfish | `h2` | −174,68 ± 44,14 | 224 | rejeté |
| notes de Stockfish | `h3` | −263,68 ± 51,91 | 178 | rejeté |

À données égales, ses notes sont meilleures ; 6,5 M de positions ne suffisent pas face à `h3`.

```bash
target/release/entrainement noter notes.bin entrainement/donnees/h3-*.bin --stockfish <binaire> --noeuds 1000
target/release/entrainement separer essai notes.bin   # essai-nous.bin et essai-sf.bin
```

Refaire un réseau :

```bash
cargo build --release -p entrainement
target/release/entrainement generer entrainement/donnees/g2 --positions 12000000 --noeuds 1000 --graine 300
target/release/entrainement bilan entrainement/donnees/g2-*.bin
target/release/entrainement entrainer g2.nnue entrainement/donnees/g2-*.bin
outils/sprt.py --reseau g2.nnue --contre engine/reseaux/reseau.nnue
```

Change de graine à chaque génération, sinon les mêmes parties reviennent.

Un réseau ne remplace le précédent qu'une fois accepté au SPRT. Il faut alors :

1. le copier dans `engine/reseaux/reseau.nnue`, puis reconstruire le binaire natif et le WASM ;
2. relancer tous les tests et la relecture du livre d'ouvertures ;
3. mesurer les durées avec `outils/mesurer-durees.mjs` ;
4. reporter l'échelle donnée par `bilan` dans `WIN_SCALE` (`engine/src/judge.rs`) ;
5. compléter les tableaux de cette page.

## Notre niveau et nos faiblesses

`h3` contre Stockfish 19 bridé (`UCI_Elo`), 10 s + 0,1 s, le 30 décembre 2026. Ce réglage est étalonné à
120 s + 1 s : il sert à comparer nos réseaux entre eux, pas à donner un Elo.

| Réglage | Points marqués | Parties |
|---|---|---|
| 3000 | 56,2 % ± 11,9 | 48 |
| 3100 | 49,0 % ± 5,7 | 240 |
| 3190, son maximum | 33,3 % ± 13,1 | 36 |

Les 96 défaites contre 3100, relues par Stockfish à pleine force, contiennent 97 fautes confirmées
(15 points de chances de gain ou plus), dont 38 gaffes (25 ou plus) :

| Genre | Fautes | Gaffes |
|---|---|---|
| Position (tout ce qui n'entre pas ailleurs) | 60 | 22 |
| Tactique | 19 | 10 |
| Sécurité du roi | 10 | 3 |
| Ouverture | 4 | 0 |
| Finale | 4 | 3 |

87 fautes tombent en milieu de partie, et 33 défaites n'ont aucune faute nette.

```bash
export STOCKFISH=<binaire>
outils/stockfish.py match --elo 3100 --parties 240
outils/stockfish.py fautes outils/sprt/sf-3100.pgn
```

## Générer sur une autre machine

`outils/generer-serveur.sh` fait tourner le générateur sur un petit serveur Linux sans gêner ses services :
trois fils en priorité minimale, pause à 70 °C, arrêt à 22 h (`FILS`, `CHAUD`, `HEURE_FIN` pour changer).
Les parties terminées sont toujours gardées.

Le binaire doit viser le processeur du serveur, pas celui du PC. Exemple pour un processeur Skylake :

```bash
RUSTFLAGS="-C target-cpu=skylake" cargo build --release -p entrainement --target-dir target/serveur
scp target/serveur/release/entrainement outils/generer-serveur.sh <serveur>:donnees/
ssh <serveur> 'cd donnees && GENERATEUR=./entrainement setsid nohup \
  ./generer-serveur.sh h2 12000000 400 --noeuds 1000 > h2.log 2>&1 < /dev/null &'
```
