# Note de reprise (29 décembre 2026)

À lire en premier sur le nouveau PC. L'ancienne conversation et la mémoire de Claude Code n'ont pas
suivi : tout ce qui compte est ici, dans `README.md` et dans `docs/verifications.md`.

## Où on en est

Fait et testé (64 tests Rust, 66 Node, 70 dans Chromium) :

- moteur avec le réseau `h2`, accepté au SPRT contre `h1` ;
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

**Troisième génération en cours** avec `h2`, 1 000 nœuds par coup :

| Où | Fichiers | Graine | Quand |
|---|---|---|---|
| PC | `entrainement/donnees/h3pc-*.bin`, journal `h3pc.log` | 800 | terminé le 29 décembre à 22 h 29 |
| homelab | `~/chess-coach-donnees/h3-*.bin`, journal `h3.log` | 900 | terminé le 29 décembre à 22 h 30 |
| homelab | `~/chess-coach-donnees/h3b-*.bin`, journal `h3b.log` | 1000 | **30 décembre, de 2 h à midi** |

Le départ de 2 h est programmé sur le homelab lui-même : le PC peut être éteint. Quatre fils, pause à
70 °C, accord du joueur pour cette nuit-là seulement. C'est un processus détaché qui attend, donc un
redémarrage du homelab avant 2 h l'annulerait. Pour vérifier, puis pour tout arrêter :

```bash
ssh homelab 'cat chess-coach-donnees/h3b.log; pgrep -af "[h]omelab-generer.sh h3b"'
ssh homelab 'pkill -f "[h]omelab-generer.sh h3b"'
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

**Demander au joueur avant de commencer** : l'entraînement et le match occupent tout le PC, jusqu'à une
heure en tout. Avec environ 200 M de positions, l'entraînement prend aussi plus de 7 Go de mémoire.

1. Le 30 décembre après midi, quand `h3b.log` se termine par « fini », récupérer les positions :

   ```bash
   scp 'homelab:chess-coach-donnees/h3*.bin' entrainement/donnees/
   ssh homelab 'cd chess-coach-donnees && sha256sum h3*.bin'   # comparer avec la copie
   ```

2. Entraîner `h3`, puis le faire jouer contre `h2`, le réseau livré, sans rien lancer à côté :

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
