# Vérifications sur le vrai chess.com

Les tests automatiques se jouent sur une fausse page. Les points ci-dessous ne se vérifient que sur le vrai
site, à la main, dans une partie **contre un bot**. Tout est en lecture seule.

## 1. Installer le relevé

Dans la console (F12), une fois par chargement de page :

```js
window.releves = [];
window.relever = (note) => {
  const e = document.querySelector('wc-chess-board');
  const g = e?.game;
  const lire = (nom) => { try { return g?.[nom]?.() ?? null; } catch (x) { return 'erreur ' + x.message; } };
  const r = e?.getBoundingClientRect();
  const roi = e?.querySelector('.piece.wk');
  const k = roi?.getBoundingClientRect();
  const liste = document.querySelector('wc-simple-move-list, wc-move-list');
  const releve = {
    note,
    url: location.pathname,
    fen: lire('getFEN'),
    trait: lire('getTurn'),
    monCamp: lire('getPlayingAs'),
    classes: e?.className ?? null,
    pieces: e?.querySelectorAll('.piece').length ?? 0,
    roiBlanc: roi && { classe: roi.className, colonne: Math.floor((k.x + k.width / 2 - r.x) / r.width * 8), ligne: Math.floor((k.y + k.height / 2 - r.y) / r.height * 8) },
    liste: liste?.tagName.toLowerCase() ?? null,
    premiersCoups: [...(liste?.querySelectorAll('.node') ?? [])].slice(0, 4).map((n) => n.outerHTML.slice(0, 300)),
  };
  window.releves.push(releve);
  return releve;
};
```

## 2. Relever aux bons moments

| Quand | Commande |
|---|---|
| Avec les blancs, après 1. e4 et la réponse | `relever('blancs, 1 coup')` |
| Juste après ton roque | `relever('après roque')` |
| Juste après une poussée de deux cases | `relever('poussée double')` |
| En reculant de 2 coups avec la flèche gauche | `relever('historique')` |
| De retour au dernier coup | `relever('retour')` |
| Échiquier retourné à la main | `relever('retourné')` |
| Nouvelle partie avec les noirs, à ton tour | `relever('noirs')` |
| Partie finie | `relever('fin')` |

Puis `copy(JSON.stringify(releves, null, 1))` copie le tout, à joindre à une *issue* si un point diffère.

## 3. Ce que chaque relevé tranche

- **`url`** : `/play/computer/<bot>` est constatée et autorisée. Si elle change encore en cours de partie,
  l'extension s'éteint. C'est voulu, mais il faudra ajouter le bon chemin dans `extension/whitelist.js` **et**
  sa copie `whitelist.page.js`.
- **`trait`, `monCamp`** : `2` = noirs est supposé. Si c'est faux, l'extension affiche « Trait
  incohérent » ou « Camp inconnu » et ne conseille rien.
- **`roiBlanc`** : donne le sens réel. L'extension le déduit déjà de la place des pièces, pas de la
  classe `flipped`.
- **`historique`** : si `getFEN()` suit l'affichage, le conseil porte sur la position affichée.
  Sinon, l'extension voit un désaccord et ne conseille rien.
- **`fin`** : tranché le 30 décembre 2026. Une partie finie passe à `/game/computer/<numéro>`, réservé aux
  parties contre l'ordinateur : cette adresse est autorisée. Les autres pages sous `/game/` restent refusées.
- **`premiersCoups`** : confirme le format lu par le repli (`.node`, `data-figurine`). Le bilan s'en
  sert aussi pour retrouver les coups joués avant l'ouverture du panneau.

## 4. À regarder à l'œil

| Quoi | Attendu |
|---|---|
| Panneau ouvert, à ton tour, sans rien demander | Aucun indice, aucune flèche, aucun score. |
| Indice 3 sur un coup de cavalier | Flèche en L, deux cases d'abord. |
| Jouer avant la fin du calcul | La flèche disparaît dès que la pièce est posée, sans jamais viser l'ancienne position. |
| Promotion, menu de choix ouvert | La flèche disparaît, et la pièce à choisir est encadrée dans le menu. |
| Faire défiler, redimensionner, passer en mode théâtre, retourner l'échiquier | La flèche reste calée. |
| `Alt+Maj+C`, puis `Alt+Maj+I` depuis la page | Panneau ouvert, puis premier indice. |
| Recharger la page en pleine partie | Les coups déjà joués et leur qualité reviennent. |
| Nouvelle partie après une autre | Deux lignes dans l'historique, pas une. |
| Abandon, nulle par accord ou répétition | La partie reste « inachevée » : seuls le mat et le pat se lisent dans la position. |

## 5. Chess960 et position choisie

Relevé le 30 décembre 2026 contre un bot : `getFEN()` écrit les roques `HEhe` en Chess960, et
`getHeaders().FEN` donne le départ dans les deux modes. Reste à regarder :

| Quoi | Attendu |
|---|---|
| Roque conseillé en Chess960 | Flèche du roi vers sa tour. Vérifier que chess.com accepte ce geste. |
| Juste après ce roque | Le conseil suivant arrive, sans « Position illisible ». |
| Page rechargée en cours de partie, puis bilan | Tous les coups depuis le vrai départ. |
| Partie classique | `getHeaders()` : le départ y est absent, ou écrit comme d'habitude. |

## 6. Autres modes

`/practice` et les finales restent **refusés**. Pour en ajouter un, ouvre-le, lance
`relever('nom du mode')` et vérifie qu'aucun humain ne peut se trouver en face à cette adresse.
