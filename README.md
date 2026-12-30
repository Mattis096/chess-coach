# chess-coach

Extension Chrome personnelle : des indices graduels contre l'ordinateur sur chess.com, calculés en
local par un moteur d'échecs écrit de zéro en Rust et compilé en WebAssembly.

- **Indices** : l'idée (« il y a une tactique à trouver »), puis la pièce, le coup, et la raison.
  Avec le coup viennent jusqu'à deux autres bons coups, en pointillés plus fins ; ceux qui coûteraient
  autant qu'une erreur ne sont pas proposés. Tant que le calcul continue, la flèche principale est aussi
  en pointillés : le coup peut encore changer. Pour une
  promotion, la pièce à choisir est encadrée dans le menu de chess.com.
- **Aides**, cinq interrupteurs : barre d'évaluation ; flèches de menaces, en rouge, pour les prises et
  les mats en un coup de l'adversaire (plus pâles pour un simple échange, absentes si la prise lui coûte) ;
  flèches de suggestions, sans avoir à demander l'indice ; commentaires sur tes coups ; et le calcul de
  l'ordinateur, avec le score et la suite de trois coups. Seuls les commentaires sont actifs au départ.
- **Alerte gaffe** : après ton coup, s'il coûte cher, avec la réponse à craindre. Elle ne donne pas le
  bon coup.
- **Ouvertures** : nom, idée des deux camps et coups de théorie, dans une section fermée par défaut.
- **Bilan** : la précision des deux camps, le nombre de coups brillants, meilleurs, excellents… jusqu'aux
  gaffes, et une note par phase. La précision suit la formule publiée par Lichess : celle de chess.com est
  secrète, les deux nombres diffèrent. Puis la courbe de tes chances de gain, tous les coups avec leur qualité, et pour chaque faute
  sa cause, le meilleur coup et pourquoi. Si la suite de la partie contredit un jugement, le coup est
  rejugé. Export au format PGN.
- **Et si ?** : depuis un coup du bilan, essaie autre chose sur le petit échiquier ; le moteur répond.
- **Exercices** : tes erreurs à rejouer, avant de voir la réponse. Chacune revient après 1, 3, 7, 16 puis
  35 jours ; ratée ou trouvée avec un indice, elle repart du début.
- **Entraînement** : les 304 lignes du livre d'ouvertures, avec les blancs ou les noirs ; 12 finales de base
  contre le moteur ; tes points faibles, avec les exercices qui vont avec ; et l'import d'une partie
  **terminée** au format PGN, pour en faire le bilan.
- **Historique** : tes parties, tes fautes les plus fréquentes et ta progression. « Sauvegarder » écrit
  parties et révisions dans un fichier, « Restaurer » les relit sans toucher à ce qui est déjà là. À faire
  avant de retirer l'extension : Chrome efface alors tout son stockage.
- **Chess960 et positions choisies**, contre un bot : mêmes aides. En Chess960, la flèche d'un roque va
  du roi vers sa tour. Le réseau n'a appris que sur des parties classiques : il peut être un peu moins
  précis ailleurs. Une position impossible dans une vraie partie (9 dames et 8 pions) reste refusée.
- **En option** : thème sombre ou clair, notation française,
  anglaise ou figurines.

Tout s'affiche dans le panneau latéral de Chrome, ouvert par l'icône de l'extension ou par l'onglet
rouge au bord de la page. Panneau fermé, rien n'est calculé. Panneau ouvert, l'indice se prépare dès
que c'est ton tour, sans rien montrer avant que tu le demandes. Les réglages choisissent entre une
analyse rapide, équilibrée ou profonde, ou au coup près, de 1 à 10 coups de chaque camp.

| Touche | Dans le panneau |
|---|---|
| `I`, `S` | indice suivant, arrêter le calcul |
| `B`, `T`, `H`, `R` | bilan, entraînement, historique, réglages |
| `←` `→`, `F` | dans le bilan : coup voisin, faute suivante |
| `Échap` | retour |

Depuis la page : `Alt+Maj+C` ouvre le panneau, `Alt+Maj+I` demande un indice. Ces deux-là se changent
dans `chrome://extensions/shortcuts`.

Les parties sont gardées dans le stockage local de l'extension, sur cet ordinateur seulement : les 200
dernières, à partir de l'ouverture du panneau. L'historique permet d'en effacer une, ou toutes.

Elle ne s'active que sur `https://www.chess.com/play/computer` et la page d'un bot
(`/play/computer/<bot>`), puis sur la même partie une fois finie (`/game/computer/<numéro>`). Ailleurs, elle compare l'URL et ne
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
node outils/mesurer-durees.mjs             # durées du curseur dans Chromium, après npm run build
```

## Charger l'extension

Sous Linux ou macOS : `npm run build`, puis `chrome://extensions`, **Mode développeur**, **Charger
l'extension non empaquetée**, et choisis le dossier `extension/`. Après chaque reconstruction, clique
sur ↻ puis recharge l'onglet chess.com.

Depuis Windows avec WSL :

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
| `engine/` | Règles, recherche, évaluation, explications, jugement des coups, livre d'ouvertures. Aucune dépendance. |
| `cli/` | UCI, perft, bench, ouvertures de test. |
| `wasm/` | Bindings, échanges en JSON. |
| `entrainement/` | Parties contre soi-même et entraînement du réseau, sur processeur. |
| `extension/` | Manifest V3, JavaScript sans étape de compilation. |
| `tests/` | Tests Node et bout en bout, avec une fausse page locale. |
| `outils/` | Génération des magiques, SPRT, génération sur le homelab, copie vers Windows. |

Trajet d'une analyse : `page.js` (monde MAIN, lit le FEN) → `content.js` → `background.js` →
`offscreen.js` → `worker.js` (WASM), puis retour. L'URL est contrôlée dans les trois premiers.

Une seule recherche tourne à la fois. `content.js` choisit la suivante, dans l'ordre : le bilan,
l'indice demandé, le dernier coup joué, l'indice préparé d'avance, puis les coups plus anciens. Pour
l'interrompre, `offscreen.js` lève un drapeau en mémoire partagée, que le moteur consulte toutes les
1 024 positions : ni le moteur ni sa table ne sont perdus.

| Fichiers de `extension/` | Rôle |
|---|---|
| `content.js`, `journal.js`, `position.js` | Partie en cours, calculs à lancer, lecture de l'échiquier. |
| `review.js`, `games.js`, `store.js` | Bilan, exercices, statistiques, PGN, stockage local. |
| `trainer.js`, `revision.js`, `endgames.js`, `pawns.js` | Entraînement, dates de révision, finales et leur arbitre exact. |
| `backup.js`, `pgn.js` | Fichier de sauvegarde vérifié champ par champ, lecture d'un PGN. |
| `panel.js`, `overlay.js`, `draw.js` | État envoyé au panneau, flèche sur l'échiquier, petit échiquier. |
| `sidepanel.*`, `pages.js`, `lessons.js`, `charts.js` | Le panneau : jeu et réglages, pages, courbes. |
| `texts.js`, `notation.js` | Phrases et notation des coups. |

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

## Le réseau NNUE

`(768 → 128) x 2 → 1`. Jusqu'à `h3`, chaque réseau est entraîné uniquement sur des parties du moteur
contre lui-même, avec ses propres notes. Depuis le 30 décembre 2026, Stockfish peut aussi servir de
professeur (il note nos positions) et d'adversaire de test, sur le PC et le homelab. Rien de lui n'entre
dans le dépôt, donc ni dans l'extension : ni son code, ni son réseau, ni son binaire.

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

### Stockfish comme professeur : premier essai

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

Change de graine à chaque génération, sinon les mêmes parties reviennent. Un réseau ne remplace le
précédent qu'une fois accepté au SPRT.

### Notre niveau et nos faiblesses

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
outils/stockfish.py match --elo 3100 --parties 240
outils/stockfish.py fautes outils/sprt/sf-3100.pgn
```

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
