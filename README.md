<div align="center">

<img src="extension/icones/logo.svg" width="96" alt="">

# chess-coach

**Un coach d'échecs dans Chrome, pour progresser en jouant contre l'ordinateur de chess.com.**<br>
Des indices graduels, un bilan qui explique tes fautes et des exercices tirés de tes parties.

[![Vérifications](https://github.com/Mattis096/chess-coach/actions/workflows/ci.yml/badge.svg)](https://github.com/Mattis096/chess-coach/actions/workflows/ci.yml)
[![Version](https://img.shields.io/github/v/release/Mattis096/chess-coach?label=version&color=c5243f)](https://github.com/Mattis096/chess-coach/releases/latest)
[![Licence MIT](https://img.shields.io/badge/licence-MIT-c5243f)](LICENSE)

### [⬇ Télécharger l'extension](https://github.com/Mattis096/chess-coach/releases/latest/download/chess-coach.zip)

[Installation](#installation) · [Fonctions](#fonctions) · [Vie privée](#vie-privée) · [Le moteur](#le-moteur) · [Développement](#développement)

</div>

| Indices | Bilan | Fautes expliquées | Exercices |
|:---:|:---:|:---:|:---:|
| <img src="docs/images/indices.png" width="200" alt="Panneau d'indices : coup conseillé Ce7+, fourchette du cavalier"> | <img src="docs/images/bilan.png" width="200" alt="Bilan de la partie : précision des deux camps et coups par qualité"> | <img src="docs/images/faute.png" width="200" alt="Une gaffe expliquée, avec le meilleur coup sur l'échiquier"> | <img src="docs/images/exercice.png" width="200" alt="Exercice : rejouer la position d'une erreur"> |

Tout est calculé sur ton ordinateur, par un moteur d'échecs écrit de zéro en Rust et compilé en WebAssembly.

## Seulement contre l'ordinateur

L'extension aide à s'entraîner, pas à tricher. Elle ne s'active que dans les parties contre un bot
(`chess.com/play/computer`) et sur ces mêmes parties une fois finies. Partout ailleurs, elle compare l'adresse et
ne fait rien d'autre. **Elle ne joue jamais de coup à ta place.**

## Installation

Il faut Chrome 116 ou plus récent, sur ordinateur. L'extension n'est pas sur le Chrome Web Store : elle se
charge à la main, une seule fois.

1. [Télécharge `chess-coach.zip`](https://github.com/Mattis096/chess-coach/releases/latest/download/chess-coach.zip)
   et décompresse-le dans un endroit où il restera, par exemple tes documents.
2. Ouvre `chrome://extensions` et active **Mode développeur**, en haut à droite.
3. Clique sur **Charger l'extension non empaquetée** et choisis le dossier `chess-coach` décompressé, celui qui
   contient `manifest.json`.
4. Lance une partie [contre l'ordinateur](https://www.chess.com/play/computer), puis ouvre le panneau avec l'icône
   de l'extension ou l'onglet rouge au bord de la page.

**Mettre à jour** : remplace le contenu du même dossier par celui de la nouvelle archive, clique sur ↻ dans
`chrome://extensions`, puis recharge l'onglet chess.com. Garde le même emplacement : pour Chrome, un autre dossier
est une autre extension, avec un historique vide.

**Avant de retirer l'extension**, sers-toi de **Sauvegarder** dans l'historique : Chrome efface tout son stockage.

## Fonctions

### Pendant la partie

- **Indices en quatre temps** : l'idée (« il y a une tactique à trouver »), la pièce, le coup, puis la raison. Avec
  le coup viennent jusqu'à deux autres bons coups, s'ils ne coûtent pas autant qu'une erreur.
- **Alerte gaffe** : après un coup qui coûte cher, la réponse à craindre, sans donner le bon coup.
- **Cinq aides à activer ou non** : barre d'évaluation, flèches de menaces, flèches de suggestions, commentaires sur
  tes coups, et calcul de l'ordinateur. Seuls les commentaires sont actifs au départ.
- **Ouvertures** : nom, idée des deux camps et coups de théorie, pour 210 ouvertures.
- **Chess960 et positions choisies** : mêmes aides, contre un bot. Le réseau n'a appris que sur des parties
  classiques : il peut être un peu moins précis ici.

### Après la partie

- **Bilan** : précision des deux camps, coups classés de « brillant » à « gaffe », note par phase et courbe de tes
  chances de gain. Pour chaque faute : sa cause, le meilleur coup et pourquoi. Export au format PGN.
- **Et si ?** : depuis un coup du bilan, essaie autre chose sur le petit échiquier ; le moteur répond.
- **Historique** : tes 200 dernières parties, tes fautes les plus fréquentes et ta progression, à sauvegarder dans un
  fichier.

La précision suit la formule publiée par Lichess. Celle de chess.com est secrète : les deux nombres diffèrent.

### Pour s'entraîner

- **Tes erreurs à rejouer**, avant de voir la réponse. Chacune revient après 1, 3, 7, 16 puis 35 jours ; ratée ou
  trouvée avec un indice, elle repart du début.
- **Ouvertures** : 304 lignes à apprendre, avec les blancs ou les noirs.
- **12 finales de base** à jouer contre le moteur.
- **Tes points faibles**, avec les exercices qui vont avec.
- **Import** d'une partie terminée au format PGN, pour en faire le bilan.

### Réglages et raccourcis

Thème sombre ou clair, notation française, anglaise ou figurines, et profondeur d'analyse : rapide, équilibrée,
profonde, ou au coup près. Panneau fermé, rien n'est calculé. Détails dans le
[guide d'utilisation](docs/utilisation.md).

| Touche | Action |
|---|---|
| `Alt+Maj+C`, `Alt+Maj+I` | depuis la page : ouvrir le panneau, demander un indice |
| `I`, `S` | indice suivant, arrêter le calcul |
| `B`, `T`, `H`, `R` | bilan, entraînement, historique, réglages |
| `←` `→`, `F` | dans le bilan : coup voisin, faute suivante |
| `Échap` | retour |

Les deux premiers raccourcis se changent dans `chrome://extensions/shortcuts`.

## Vie privée

L'extension n'envoie **aucune requête réseau** : ni compte, ni serveur, ni statistiques d'usage. Les parties restent
dans le stockage local de Chrome, et l'historique permet d'en effacer une ou toutes.

| Autorisation | Pourquoi |
|---|---|
| Accès à `www.chess.com` | lire la position et dessiner les flèches |
| `sidePanel` | afficher le panneau latéral |
| `storage` | garder tes parties et tes réglages |
| `offscreen` | faire tourner le moteur en arrière-plan |

## Le moteur

Règles, recherche, évaluation et explications sont écrites de zéro, sans bibliothèque d'échecs. L'évaluation vient
d'un petit réseau de neurones (NNUE), entraîné uniquement sur des parties du moteur contre lui-même. Chaque
génération a battu la précédente dans un match arrêté par un test statistique (SPRT) :

| Réseau | Positions d'entraînement | Contre | Écart Elo |
|---|---|---|---|
| `h1` | 12,0 M | évaluation classique | +160 ± 40 |
| `h2` | 85,0 M | `h1` | +250 ± 50 |
| `h3`, livré | 151,2 M | `h2` | +95 ± 31 |

Ces écarts comparent nos versions entre elles : ils ne s'additionnent pas et ne donnent pas un classement.
Méthode, tableaux complets et faiblesses connues : [docs/reseau.md](docs/reseau.md).

## Développement

```bash
npm install && npx playwright install chromium
npm run build          # moteur WASM → extension/moteur/
npm test               # Rust, Node, puis l'extension dans Chromium
```

| Page | Contenu |
|---|---|
| [Développement](docs/developpement.md) | prérequis, commandes, chargement depuis les sources, publication |
| [Architecture](docs/architecture.md) | dossiers, trajet d'une analyse, fichiers de l'extension |
| [Moteur](docs/moteur.md) | jugement des coups, livre d'ouvertures, mesures de force |
| [Réseau](docs/reseau.md) | entraînement du NNUE, résultats, comparaison avec Stockfish |
| [Vérifications](docs/verifications.md) | ce qui se contrôle à la main sur le vrai site |
| [Contribuer](CONTRIBUTING.md) | règles du projet |

**Limite connue** : les tests automatiques se jouent sur une page qui imite chess.com, pas sur le vrai site. Si
chess.com change son échiquier, l'extension peut cesser d'afficher des conseils ; signale-le dans une
[*issue*](https://github.com/Mattis096/chess-coach/issues).

## Licence

[MIT](LICENSE). Projet indépendant, sans lien avec Chess.com ni Lichess.
