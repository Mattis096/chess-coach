# Note de reprise (30 décembre 2026)

À lire en premier sur le nouveau PC. L'ancienne conversation et la mémoire de Claude Code n'ont pas
suivi : tout ce qui compte est ici, dans `README.md` et dans `docs/verifications.md`.

## Où on en est

Fait et testé (66 tests Rust, 66 Node, 70 dans Chromium) :

- moteur avec le réseau `h3`, accepté au SPRT contre `h2` ;
- quatre indices (idée, pièce, coup, raison), préparés d'avance dès que c'est au joueur ;
- alerte gaffe, bilan complet avec courbe, exercices, historique local, export PGN, 210 ouvertures ;
- un coup dont le jugement est contredit par la suite de la partie est rejugé, une seule fois ;
- trois coups proposés, menaces adverses en rouge, et cinq interrupteurs d'aides dans le panneau ;
- panneau et bilan à l'image de chess.com : bulle du coach, précision, coups par qualité, phases ;
- Chess960 et positions choisies : roque, départ réel de la partie, bilan et export PGN ;
- révision espacée des fautes, « Et si ? », ouvertures, 12 finales, points faibles, import PGN, sauvegarde ;
- panneau latéral : réglages, thème, notation, raccourcis clavier ;
- flèches de cavalier en L, comme sur chess.com.

Le cahier des charges ne limite plus les fonctions : tout ce qui améliore l'extension est bienvenu. Les
règles de sécurité en bas de cette note, elles, ne bougent pas.

`Iir` a été rejoué au calme : −1,65 ± 8,12 Elo sur 4 000 parties. Il reste désactivé.

**Seconde génération terminée** : `h2`, entraîné sur 85,0 M de positions (`h1-*`, `h2-*`, `h2b-*`, `h2pc-*`,
`h2pcb-*`), est accepté au SPRT contre `h1` : +249,53 ± 50,02 Elo sur 190 parties, 0 perte au temps.

**Troisième génération terminée** : `h3`, entraîné sur 151,2 M de positions (`h2-*`, `h2b-*`, `h3-*`, `h3b-*`),
est accepté au SPRT contre `h2` : +94,88 ± 31,39 Elo sur 364 parties, 0 perte au temps. Il est livré.
`h2pc-*`, `h2pcb-*` et `h3pc-*` sont restés sur l'autre PC et n'ont pas servi.

**Stockfish comme professeur** : l'essai sur 6,5 M de positions est concluant à données égales, voir
`README.md`. Vitesse mesurée à 1 000 nœuds : 1 981 positions/s sur le PC, environ 2 100 sur le homelab.

**En cours sur le homelab** depuis le 30 décembre à 14 h, dans `~/chess-coach-essai`, PC éteint ou non :

1. `noter.sh` : 37,4 M de positions de `h3b-*` (une sur trois) notées par Stockfish, fin prévue vers 19 h.
   Pause à 70 °C, arrêt à 22 h ; le relancer reprend où il en était.
2. `suite.sh` : entraîne `sf1` sur ces positions et celles de l'essai, puis SPRT contre `h3`. Arrêt à 22 h.

```bash
ssh homelab 'cd chess-coach-essai; tail -2 noter.log; tail -5 suite.log; tail -1 outils/sprt/resultats.tsv'
ssh homelab 'cd chess-coach-essai; ./arreter-suite.sh; ./arreter-noter.sh'   # tout arrêter
```

Graines déjà prises : 400 à 1000, de cent en cent.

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

1. Lire le résultat de `sf1` contre `h3`. Accepté : le récupérer (`donnees/sf1.nnue`) et l'adopter.
2. Avec l'accord du joueur, faire noter le reste des positions (environ 107 M), entraîner, puis SPRT.
   Point faible à viser : le jugement en milieu de partie, voir « Notre niveau » dans `README.md`.
3. Passer `docs/verifications.md` en revue sur le vrai chess.com.

Un réseau accepté : le copier dans `engine/reseaux/reseau.nnue`, reconstruire natif et WASM, relancer tous
les tests et la relecture du livre, mesurer les durées (`outils/mesurer-durees.mjs`), reporter l'échelle
du `bilan` dans `WIN_SCALE` (`engine/src/judge.rs`), compléter `README.md`.

## Pas vérifié

- Tout ce qui dépend du vrai chess.com : panneau, flèche, reprise après rechargement. Les tests passent
  sur la fausse page locale seulement. Liste dans `docs/verifications.md`.
- Le panneau après la fin d'une partie. L'adresse devient `/game/computer/<numéro>` (constaté le
  30 décembre 2026) et elle est maintenant autorisée ; reste à le voir fonctionner sur le vrai site.
- Les raccourcis `Alt+Maj+C` et `Alt+Maj+I`, qui passent par Chrome lui-même.
- Les durées affichées sous le curseur viennent d'un Core Ultra 5 125U : ailleurs, elles changent.

## Règles du projet

- **Jamais d'aide contre un humain.** Liste blanche d'URL, inactif par défaut. Au moindre doute,
  l'extension ne lit, ne calcule et n'affiche rien. Exclus : direct, quotidiennes, tournois, problèmes
  classés. chess.com est une SPA : revérifier l'URL à chaque navigation, analyse et affichage.
- L'extension ne joue jamais un coup, et rien ne sert à la masquer ou à éviter une détection.
- Stockfish est autorisé comme professeur pour l'entraînement et comme adversaire de test, sur le PC du
  joueur et sur le homelab (décidé le 30 décembre 2026). Rien de Stockfish n'entre dans le dépôt, donc
  ni dans l'extension : ni son code, ni son réseau, ni son binaire. Pas d'autre moteur, ni de bibliothèque de génération de
  coups, dans le code comme dans les données d'entraînement.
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
