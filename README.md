# chess-coach

Extension Chrome personnelle : des indices graduels contre l'ordinateur sur chess.com, calculés en
local par un moteur d'échecs écrit de zéro en Rust et compilé en WebAssembly.

- **Indices** : la pièce, puis le coup, puis la raison.
- **Alerte gaffe** : après ton coup, s'il coûte cher, avec la réponse à craindre. Elle ne donne pas le
  bon coup.
- **Ouvertures** : nom, idée des deux camps et coups de théorie, dans une section fermée par défaut.
- **Bilan** : l'ouverture et l'endroit où la partie a quitté la théorie, puis tes trois plus grosses
  erreurs, le meilleur coup et pourquoi, sur un petit échiquier.

Tout s'affiche dans le panneau latéral de Chrome, ouvert par l'icône de l'extension ou par l'onglet
orange au bord de la page. Panneau fermé, rien n'est calculé. Le curseur « Voir à l'avance » règle la
profondeur, de 1 à 10 coups de chaque camp.

Elle ne s'active que sur `https://www.chess.com/play/computer` et la page d'un bot
(`/play/computer/<bot>`). Ailleurs, elle compare l'URL et ne
fait rien d'autre. Elle ne joue jamais de coup et n'envoie aucune requête réseau.

## Commandes

```bash
npm install            # Playwright, pour les tests
npm run build          # moteur WASM → extension/moteur/
npm test               # Rust, Node, puis l'extension dans Chromium

cargo build --release
target/release/chess-coach perft-suite     # règles, positions de référence
target/release/chess-coach bench           # signature de nœuds et vitesse
target/release/chess-coach                 # mode UCI
```

## Charger l'extension depuis Windows

1. `npm run build`, puis `npm run windows` : copie l'extension dans
   `C:\Users\<toi>\chess-coach-extension`.
2. Dans Chrome, ouvre `chrome://extensions` et active **Mode développeur**.
3. **Charger l'extension non empaquetée**, puis choisis ce dossier.
4. Après chaque reconstruction : relance `npm run windows`, clique sur ↻ dans
   `chrome://extensions`, puis recharge l'onglet chess.com.

Charger directement `\\wsl.localhost\<distribution>\home\...\extension` évite la copie, mais Chrome
lit alors les fichiers à travers WSL, qui doit rester démarré. Je n’ai pas testé cette variante.

## Organisation

| Dossier | Rôle |
|---|---|
node outils/mesurer-durees.mjs             # durées du curseur dans Chromium, après npm run build
| `engine/` | Règles, recherche, évaluation, explications, jugement des coups, livre d'ouvertures. Aucune dépendance. |
| `cli/` | UCI, perft, bench, ouvertures de test. |
| `wasm/` | Bindings, échanges en JSON. |
| `entrainement/` | Parties contre soi-même et entraînement du réseau, sur processeur. |
| `extension/` | Manifest V3, JavaScript sans étape de compilation. |
| `tests/` | Tests Node et bout en bout, avec une fausse page locale. |
| `outils/` | Génération des magiques, SPRT, génération sur le homelab, copie vers Windows. |

Trajet d'une analyse : `page.js` (monde MAIN, lit le FEN) → `content.js` → `background.js` →
`offscreen.js` → `worker.js` (WASM), puis retour. L'URL est contrôlée dans les trois premiers.

## Comment un coup est jugé

`engine/src/judge.rs` cherche le meilleur coup, puis la meilleure réponse au coup joué, et compare les
**chances de gain**, pas les centipions : perdre un pion ne pèse pas pareil à égalité et avec une dame
de plus. La courbe score → chances vient des résultats du moteur contre lui-même.

| Chances perdues | Classe | Alerte |
|---|---|---|
| 25 points ou plus | gaffe | oui |
| 15 à 25 | erreur | oui |
| 8 à 15 | imprécision | non, sauf mat manqué |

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

Chaque faute reçoit une cause, lue dans les variantes calculées et jamais devinée : mat laissé, mat
manqué, pièce en prise, tactique subie, gain manqué, ou perte de position faute de mieux. L'historique
compte ces causes.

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

## Le réseau NNUE

`(768 → 128) x 2 → 1`, entraîné uniquement sur des parties du moteur contre lui-même. Le réseau livré
est `engine/reseaux/reseau.nnue`, inclus dans le binaire. Fichier vide : évaluation classique seule.
L'évaluation classique reste utilisée quand un camp n'a plus que son roi, ou à quatre pièces sans
pion.

Résultats mesurés le 29 décembre 2026 (tc 1+0.01, SPRT nElo [0, 10]) :

| Réseau | Positions | Contre | Elo | Parties |
|---|---|---|---|---|
| `inter` | 5,66 M | évaluation classique | +82,89 ± 28,79 | 410 |
| `h1` | 12,0 M | évaluation classique | +160,17 ± 40,01 | 246 |
| `h1` | 12,0 M | `inter` | +110,67 ± 33,90 | 318 |

`h1` est entraîné avec `--lot 16384 --pas 0.002`. `inter` reste dans `entrainement/reseaux/`, comme
adversaire de référence.

Refaire un réseau :

```bash
cargo build --release -p entrainement
target/release/entrainement generer entrainement/donnees/g2 --positions 12000000 --noeuds 1000 --graine 300
target/release/entrainement bilan entrainement/donnees/g2-*.bin
target/release/entrainement entrainer g2.nnue entrainement/donnees/g2-*.bin
outils/sprt.py --reseau g2.nnue --contre engine/reseaux/reseau.nnue
```

Change de graine à chaque génération, sinon les mêmes parties reviennent. Un réseau ne remplace le
précédent qu'une fois accepté au SPRT.

### Générer sur le homelab

Le binaire doit viser son processeur (i3-8100T), pas celui du PC :

```bash
RUSTFLAGS="-C target-cpu=skylake" cargo build --release -p entrainement --target-dir target/homelab
scp target/homelab/release/entrainement homelab:chess-coach-donnees/generateur-2
scp outils/homelab-generer.sh homelab:chess-coach-donnees/
ssh homelab 'cd chess-coach-donnees && GENERATEUR=./generateur-2 setsid nohup \
  ./homelab-generer.sh h2 12000000 400 --noeuds 1000 > h2.log 2>&1 < /dev/null &'
```

Trois fils sur quatre en priorité minimale, pause à 70 °C, arrêt à 22 h (`FILS`, `CHAUD`,
`HEURE_FIN` pour changer). Les parties terminées sont toujours gardées.
