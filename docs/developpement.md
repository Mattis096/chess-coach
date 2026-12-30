# Développement

## Prérequis

- Rust 1.101 ou plus récent (édition 2024) et la cible WebAssembly : `rustup target add wasm32-unknown-unknown` ;
- [wasm-pack](https://github.com/wasm-bindgen/wasm-pack) 0.15 ;
- Node 22 et Python 3 ;
- Chromium pour les tests : `npm install`, puis `npx playwright install chromium`.

## Construire et tester

```bash
npm run build          # moteur WASM → extension/moteur/
npm test               # Rust, Node, puis l'extension dans Chromium
npm run paquet         # chess-coach.zip, l'archive proposée au téléchargement
```

`extension/moteur/` n'est pas dans le dépôt : sans `npm run build`, l'extension n'a pas de moteur.

Les tests de bout en bout se jouent sur une fausse page locale, qui imite l'échiquier de chess.com. Le vrai
site bloque les navigateurs automatisés, et le projet ne contourne pas ce blocage : ce qui dépend du vrai site
se vérifie à la main, avec [verifications.md](verifications.md).

## Le moteur en ligne de commande

```bash
cargo build --release
target/release/chess-coach perft-suite     # règles, positions de référence
target/release/chess-coach bench           # signature de nœuds et vitesse
target/release/chess-coach                 # mode UCI
node outils/mesurer-durees.mjs             # durées du curseur dans Chromium, après npm run build
```

Le binaire natif est compilé pour la machine qui le construit (`.cargo/config.toml`) : il peut ne pas démarrer
sur un processeur plus ancien.

## Charger la version de développement

Dans `chrome://extensions`, active **Mode développeur**, clique sur **Charger l'extension non empaquetée** et
choisis le dossier `extension/`. Après chaque reconstruction, clique sur ↻ puis recharge l'onglet chess.com.

Depuis Windows avec WSL, `npm run windows` copie d'abord l'extension construite dans
`C:\Users\<toi>\chess-coach-extension` : charge ce dossier-là, et relance la commande après chaque
reconstruction.

## Publier une version

1. Mettre le même numéro dans `extension/manifest.json` et `Cargo.toml`, puis valider.
2. Pousser le tag correspondant :

   ```bash
   git tag v0.2.0
   git push origin v0.2.0
   ```

GitHub Actions refait tous les tests, construit `chess-coach.zip` et crée la version téléchargeable. Un tag qui
ne correspond pas au manifeste est refusé.
