# Note de reprise (29 décembre 2026)

À lire en premier sur le nouveau PC. L'ancienne conversation et la mémoire de Claude Code n'ont pas
suivi : tout ce qui compte est ici, dans `README.md` et dans `docs/verifications.md`.

## Où on en est

Fait et testé (54 tests Rust, 41 Node, 52 dans Chromium, tous verts au moment du commit) :

- moteur avec le réseau `h2`, accepté au SPRT contre `h1` ;
- quatre indices (idée, pièce, coup, raison), préparés d'avance dès que c'est au joueur ;
- alerte gaffe, bilan complet avec courbe, exercices, historique local, export PGN, 210 ouvertures ;
- panneau latéral : réglages, thème, notation, barre d'évaluation, raccourcis clavier ;
- flèches de cavalier en L, comme sur chess.com.

Le cahier des charges ne limite plus les fonctions : tout ce qui améliore l'extension est bienvenu. Les
règles de sécurité en bas de cette note, elles, ne bougent pas.

`Iir` a été rejoué au calme : −1,65 ± 8,12 Elo sur 4 000 parties. Il reste désactivé.

**Seconde génération terminée** : `h2`, entraîné sur 85,0 M de positions (`h1-*`, `h2-*`, `h2b-*`, `h2pc-*`,
`h2pcb-*`), est accepté au SPRT contre `h1` : +249,53 ± 50,02 Elo sur 190 parties, 0 perte au temps.

**Troisième génération commencée** le 29 décembre au soir avec `h2`, 1 000 nœuds par coup :

| Où | Fichiers | Graine | Fin |
|---|---|---|---|
| homelab | `~/chess-coach-donnees/h3-*.bin`, journal `h3.log` | 900 | 22 h 30, puis à relancer avec une autre graine |
| PC | `entrainement/donnees/h3pc-*.bin`, journal `h3pc.log` | 800 | 22 h 29, puis à relancer avec une autre graine |

Graines déjà prises : 400 à 900, de cent en cent.

## Installer sur ce PC

Demander avant d'installer quoi que ce soit. Il faut :

1. Rust par rustup (1.101 utilisé, édition 2024), puis `rustup target add wasm32-unknown-unknown` ;
2. `wasm-pack` (0.15.2 utilisé) et Node 22 ;
3. `npm install`, puis `npx playwright install chromium` ;
4. l'accès `ssh homelab` : Tailscale, la clé et l'entrée de `~/.ssh/config` ne sont pas dans le dépôt ;
5. pour les matchs seulement : fastchess, voir « Mesurer un changement de force » dans `README.md`.

Ensuite `npm run build`, `npm test`, puis `npm run windows` et le chargement dans Chrome (`README.md`).
`extension/moteur/` n'est pas dans le dépôt : sans `npm run build`, l'extension n'a pas de moteur.

## Suite, dans l'ordre

1. Compléter la troisième génération, avec l'accord du joueur, puis récupérer les positions :

   ```bash
   scp 'homelab:chess-coach-donnees/h3*.bin' entrainement/donnees/
   ssh homelab 'cd chess-coach-donnees && sha256sum h3*.bin'   # comparer avec la copie
   ```

2. Entraîner, puis comparer au réseau livré, sans rien lancer à côté :

   ```bash
   target/release/entrainement bilan entrainement/donnees/h3*.bin
   target/release/entrainement entrainer h3.nnue entrainement/donnees/h[23]*.bin --lot 16384 --pas 0.002
   outils/sprt.py --reseau h3.nnue --contre engine/reseaux/reseau.nnue
   ```

3. Accepté : copier dans `engine/reseaux/reseau.nnue`, reconstruire natif et WASM, relancer tous les
   tests et la relecture du livre, mesurer les durées (`outils/mesurer-durees.mjs`), compléter
   `README.md`. Le `bilan` donne aussi l'échelle score → chances de gain : `WIN_SCALE` dans
   `engine/src/judge.rs`.
4. Passer `docs/verifications.md` en revue sur le vrai chess.com.

## Pas vérifié

- Tout ce qui dépend du vrai chess.com : panneau, flèche, reprise après rechargement. Les tests passent
  sur la fausse page locale seulement. Liste dans `docs/verifications.md`.
- L'adresse en fin de partie. Si elle quitte `/play/computer`, le bilan disparaît avec le panneau, mais
  la partie reste dans l'historique.
- Les raccourcis `Alt+Maj+C` et `Alt+Maj+I`, qui passent par Chrome lui-même.
- Les durées affichées sous le curseur viennent d'un Core Ultra 5 125U : ailleurs, elles changent.

## Règles du projet

- **Jamais d'aide contre un humain.** Liste blanche d'URL, inactif par défaut. Au moindre doute,
  l'extension ne lit, ne calcule et n'affiche rien. Exclus : direct, quotidiennes, tournois, problèmes
  classés. chess.com est une SPA : revérifier l'URL à chaque navigation, analyse et affichage.
- L'extension ne joue jamais un coup, et rien ne sert à la masquer ou à éviter une détection.
- Ni Stockfish, ni autre moteur, ni bibliothèque de génération de coups, dans le code comme dans les
  données d'entraînement.
- Aucune requête réseau. Permissions minimales, limitées à `https://www.chess.com/*`. Données de la page
  par `textContent`, jamais `innerHTML`.
- chess.com bloque les navigateurs automatisés : ne pas contourner. Passer par des scripts de console en
  lecture seule, et par la fausse page locale pour les tests.
- Flèche permanente désactivée par défaut, conseil seulement à mon tour, explications jamais inventées.
- Tout changement de force passe par un SPRT. Aucun Elo ni nœuds/s annoncé sans mesure.
- Dépôt GitHub privé, rien sur le Chrome Web Store. Commits en français, sans attribution.
- Réponses et commentaires en français. Enchaîner les étapes, tester en route, bilan à la fin.
- Aucun calcul lourd sur le PC (génération, entraînement, SPRT) pendant que le joueur l'utilise, même en
  priorité minimale : demander avant.
- Homelab dans une chambre : pas de calcul lourd la nuit. Pas de carte graphique, l'entraînement se fait
  sur processeur.
