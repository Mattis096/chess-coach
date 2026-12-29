# Note de reprise (29 décembre 2026)

À lire en premier sur le nouveau PC. L'ancienne conversation et la mémoire de Claude Code n'ont pas
suivi : tout ce qui compte est ici, dans `README.md` et dans `docs/verifications.md`.

## Où on en est

Fait et testé (46 tests Rust, 25 Node, 38 dans Chromium, tous verts au moment du commit) :

- moteur, indices graduels, alerte gaffe, bilan des trois erreurs, 210 ouvertures ;
- extension active sur `/play/computer/<bot>` (elle disparaissait dès le choix d'un bot) ;
- interface dans le panneau latéral de Chrome, à droite, sur toute la hauteur ;
- curseur « Voir à l'avance » (1 à 10 coups, soit une profondeur de 2 à 20) à la place du temps de
  réflexion. Garde-fou : arrêt à 30 s, et la profondeur atteinte est alors affichée.

En cours :

- **Réseau NNUE.** `engine/reseaux/reseau.nnue` est vide, donc le moteur livré utilise encore
  l'évaluation classique. `entrainement/reseaux/inter.nnue`, entraîné sur 5,66 M positions, la bat déjà
  (+82,89 ± 28,79 Elo, 410 parties, tc 1+0.01). Il plafonne dès l'époque 4 : ce sont les données qui
  manquent.
- **Positions.** Le homelab en génère 12 M seul, sans dépendre d'un PC (7,7 M à 16 h 30, fin prévue vers
  17 h, arrêt forcé à 22 h). Fichiers : `~/chess-coach-donnees/h1-*.bin`, journal `h1.log`.
- **`Iir`.** Rejeté (−9,45 ± 11,94), mais avec 130 pertes au temps causées par des tests lancés en
  parallèle. Revanche interrompue par le changement de PC, sans résultat. Désactivé en attendant.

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

1. Récupérer les positions, quand `h1.log` se termine par « fini » :

   ```bash
   mkdir -p entrainement/donnees
   scp 'homelab:chess-coach-donnees/h1-*.bin' entrainement/donnees/
   ssh homelab 'cd chess-coach-donnees && sha256sum h1-*.bin'   # comparer avec la copie
   ```

2. Entraîner, puis comparer à l'évaluation classique et à `inter.nnue` :

   ```bash
   cargo build --release
   target/release/entrainement bilan entrainement/donnees/h1-*.bin
   target/release/entrainement entrainer h1.nnue entrainement/donnees/h1-*.bin --lot 16384 --pas 0.002
   outils/sprt.py --reseau h1.nnue
   outils/sprt.py --reseau h1.nnue --contre entrainement/reseaux/inter.nnue
   ```

3. Copier le gagnant dans `engine/reseaux/reseau.nnue`, reconstruire natif et WASM, relancer tous les
   tests. Revoir l'échelle score → chances de gain dans `engine/src/judge.rs` et compléter `README.md`.
4. Rejouer `outils/sprt.py Iir --sans ContinuationHistory`, sans rien lancer à côté.
5. Seconde génération avec le réseau et une autre graine. Cible du cahier des charges : environ 100 M.
6. Bilan final : résultats mesurés, et ce qui n'a pas été testé.

## Pas vérifié

- Le panneau latéral et le curseur sur le vrai chess.com : seulement sur la fausse page locale.
- L'adresse en fin de partie. Si elle quitte `/play/computer`, le bilan disparaît avec le panneau.
- Les durées affichées sous le curseur : nœuds mesurés jusqu'à 9 coups, convertis en supposant 500 000
  nœuds/s en WASM. La valeur pour 10 coups est extrapolée. À mesurer dans le navigateur.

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
- Homelab dans une chambre : pas de calcul lourd la nuit. Pas de carte graphique, l'entraînement se fait
  sur processeur.
