# Contribuer

Les signalements de bugs et les propositions sont les bienvenus dans les *issues*. Pour construire et tester
le projet, voir [docs/developpement.md](docs/developpement.md). Le code, les commentaires et les commits sont
en français.

## Règles du projet

Elles ne se négocient pas : une modification qui en enfreint une n'est pas acceptée.

- **Jamais d'aide contre un humain.** L'extension est inactive par défaut et ne s'active que sur une liste
  blanche d'adresses. Au moindre doute, elle ne lit, ne calcule et n'affiche rien. Parties en direct,
  quotidiennes, tournois et problèmes classés sont exclus. chess.com change de page sans recharger : l'adresse
  est revérifiée à chaque navigation, analyse et affichage.
- **Elle ne joue jamais un coup**, et rien ne sert à la masquer ou à éviter une détection.
- **Aucune requête réseau.** Permissions minimales, limitées à `https://www.chess.com/*`. Les données de la page
  passent par `textContent`, jamais par `innerHTML`.
- **Un moteur écrit de zéro.** Ni code, ni réseau, ni binaire d'un autre moteur dans le dépôt, et pas de
  bibliothèque de génération de coups. Stockfish ne sert que de programme séparé, pour les tests et les essais
  d'entraînement.
- **Des explications jamais inventées** : chaque raison affichée est lue dans les variantes calculées.
- **Aucun gain de force annoncé sans mesure.** Tout changement de force passe par un SPRT, voir
  [docs/moteur.md](docs/moteur.md).

## Avant de proposer une modification

```bash
cargo fmt --check
cargo clippy --workspace --all-targets -- -D warnings
npm run build && npm test
```

`extension/whitelist.js` et `extension/whitelist.page.js` doivent rester identiques : un test le vérifie.
