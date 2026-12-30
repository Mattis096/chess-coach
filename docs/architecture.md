# Architecture

Trois couches : un moteur d'échecs en Rust sans dépendance, sa version WebAssembly, et une extension
Manifest V3 qui lit l'échiquier et affiche les conseils.

## Dossiers

| Dossier | Rôle |
|---|---|
| `engine/` | Règles, recherche, évaluation, explications, jugement des coups, livre d'ouvertures. Aucune dépendance. |
| `cli/` | UCI, perft, bench, ouvertures de test. |
| `wasm/` | Bindings, échanges en JSON. |
| `entrainement/` | Parties contre soi-même et entraînement du réseau, sur processeur. |
| `extension/` | Manifest V3, JavaScript sans étape de compilation. |
| `tests/` | Tests Node et bout en bout, avec une fausse page locale. |
| `outils/` | Archive à télécharger, SPRT, matchs contre Stockfish, génération des magiques et des données. |

## Trajet d'une analyse

`page.js` (monde MAIN, lit le FEN) → `content.js` → `background.js` →
`offscreen.js` → `worker.js` (WASM), puis retour. L'URL est contrôlée dans les trois premiers.

Une seule recherche tourne à la fois. `content.js` choisit la suivante, dans l'ordre : le bilan,
l'indice demandé, le dernier coup joué, l'indice préparé d'avance, puis les coups plus anciens. Pour
l'interrompre, `offscreen.js` lève un drapeau en mémoire partagée, que le moteur consulte toutes les
1 024 positions : ni le moteur ni sa table ne sont perdus.

## Fichiers de l'extension

| Fichiers de `extension/` | Rôle |
|---|---|
| `content.js`, `journal.js`, `position.js` | Partie en cours, calculs à lancer, lecture de l'échiquier. |
| `review.js`, `games.js`, `store.js` | Bilan, exercices, statistiques, PGN, stockage local. |
| `trainer.js`, `revision.js`, `endgames.js`, `pawns.js` | Entraînement, dates de révision, finales et leur arbitre exact. |
| `backup.js`, `pgn.js` | Fichier de sauvegarde vérifié champ par champ, lecture d'un PGN. |
| `panel.js`, `overlay.js`, `draw.js` | État envoyé au panneau, flèche sur l'échiquier, petit échiquier. |
| `sidepanel.*`, `pages.js`, `lessons.js`, `charts.js` | Le panneau : jeu et réglages, pages, courbes. |
| `texts.js`, `notation.js` | Phrases et notation des coups. |
