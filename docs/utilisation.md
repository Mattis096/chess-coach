# Guide d'utilisation

Le [README](../README.md) présente les fonctions. Cette page précise ce qui s'affiche, et quand.

## Le panneau

Tout s'affiche dans le panneau latéral de Chrome, ouvert par l'icône de l'extension ou par l'onglet rouge au bord
de la page. Panneau fermé, rien n'est calculé. Panneau ouvert, l'indice se prépare dès que c'est ton tour, sans
rien montrer avant que tu le demandes.

Les réglages choisissent entre une analyse rapide, équilibrée ou profonde, ou au coup près, de 1 à 10 coups de
chaque camp.

## Les flèches

- **Suggestions** : le meilleur coup, et jusqu'à deux autres bons coups en pointillés plus fins. Ceux qui coûteraient
  autant qu'une erreur ne sont pas proposés. Tant que le calcul continue, la flèche principale est aussi en
  pointillés : le coup peut encore changer.
- **Menaces**, en rouge : les prises et les mats en un coup de l'adversaire. Plus pâles pour un simple échange,
  absentes si la prise lui coûte.
- **Promotion** : la pièce à choisir est encadrée dans le menu de chess.com.
- **Roque en Chess960** : la flèche va du roi vers sa tour.

L'aide « Ordinateur » affiche en plus le score et la suite de trois coups.

## Le bilan

Il compte les coups de chaque camp, des brillants aux gaffes, et donne une note par phase, la courbe de tes chances
de gain et tous les coups avec leur qualité. Si la suite de la partie contredit un jugement, le coup est rejugé.
Les seuils et les causes de faute sont décrits dans [moteur.md](moteur.md).

Une partie finie par abandon, par accord ou par répétition reste « inachevée » : seuls le mat et le pat se lisent dans
la position.

## Historique et sauvegarde

Les 200 dernières parties sont gardées, à partir de l'ouverture du panneau. « Sauvegarder » écrit parties et
révisions dans un fichier ; « Restaurer » les relit sans toucher à ce qui est déjà là.

## Positions acceptées

Partie classique, Chess960 et position choisie, contre un bot. Une position impossible dans une vraie partie, comme
9 dames et 8 pions du même camp, est refusée.
