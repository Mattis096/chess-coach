// Finales à savoir jouer. Le joueur a toujours le trait au départ, et le moteur joue en face.
//
// `goal` : 'gain' ou 'nulle'. `until`, pour un gain : ce qui suffit à réussir, « mat » par défaut.
// L'objectif de chacune a été vérifié en faisant jouer le moteur contre lui-même.
(() => {
  const LIST = [
    {
      id: 'deux-tours', name: 'Mat avec deux tours', goal: 'gain', fen: '8/8/8/4k3/8/8/8/R3K2R w - - 0 1',
      tip: 'Une tour interdit une rangée, l’autre donne échec sur la suivante. Si le roi attaque une tour, éloigne-la sur la même rangée.',
    },
    {
      id: 'dame', name: 'Mat avec la dame', goal: 'gain', fen: '8/8/8/4k3/8/8/8/3QK3 w - - 0 1',
      tip: 'Enferme le roi avec la dame, sans échecs inutiles, puis amène ton roi. Au bord, laisse-lui toujours une case tant qu’il n’est pas mat : gare au pat.',
    },
    {
      id: 'tour', name: 'Mat avec une tour', goal: 'gain', fen: '8/8/8/4k3/8/8/8/R3K3 w - - 0 1',
      tip: 'La tour coupe l’échiquier, le roi avance. Quand les rois se font face, un échec de la tour fait reculer l’adversaire d’une rangée.',
    },
    {
      id: 'deux-fous', name: 'Mat avec deux fous', goal: 'gain', fen: '8/8/8/4k3/8/8/8/2B1KB2 w - - 0 1',
      tip: 'Côte à côte, les fous forment un mur. Avance avec ton roi, et pousse l’autre dans un coin.',
    },
    {
      id: 'carre', name: 'La règle du carré', goal: 'gain', until: 'promotion', fen: '8/8/8/1P3k2/8/8/8/K7 w - - 0 1',
      tip: 'Trace un carré du pion à la dernière rangée. Si le roi adverse ne peut pas y entrer, le pion passe tout seul.',
    },
    {
      id: 'roi-devant', name: 'Roi en sixième, devant son pion', goal: 'gain', until: 'promotion', fen: '4k3/8/4K3/4P3/8/8/8/8 w - - 0 1',
      tip: 'Roi en sixième rangée devant son pion : c’est toujours gagné. Va d’un côté, et le pion passe.',
    },
    {
      id: 'cases-cles', name: 'Les cases clés', goal: 'gain', until: 'promotion', fen: '8/4k3/8/8/4K3/8/4P3/8 w - - 0 1',
      tip: 'Le roi passe devant, le pion reste derrière. Garde le pion en réserve : un coup de pion, au bon moment, te rend l’opposition.',
    },
    {
      id: 'opposition', name: 'Tenir grâce à l’opposition', goal: 'nulle', fen: '8/8/8/8/3kp3/8/4K3/8 w - - 0 1',
      tip: 'Reste devant le pion. S’il faut reculer, recule tout droit, pour te retrouver face au roi quand il avance.',
    },
    {
      id: 'pion-tour', name: 'Pion de la bande : le coin', goal: 'nulle', fen: '8/8/8/8/pk6/8/8/2K5 w - - 0 1',
      tip: 'Contre un pion de la colonne a ou h, il suffit de rejoindre le coin : l’adversaire ne peut pas t’en déloger sans te mettre pat.',
    },
    {
      id: 'lucena', name: 'Tours : le pont de Lucena', goal: 'gain', until: 'promotion', fen: '1K6/1P1k4/8/8/8/8/r7/2R5 w - - 0 1',
      tip: 'Éloigne d’abord le roi adverse par un échec. Place ensuite ta tour en quatrième rangée : elle arrêtera les échecs quand ton roi sortira.',
    },
    {
      id: 'philidor', name: 'Tours : la défense de Philidor', goal: 'nulle', fen: '4k3/7R/r7/3KP3/8/8/8/8 b - - 0 1',
      tip: 'Garde ta tour sur la sixième rangée : le roi ne passe pas. Dès que le pion y avance, descends-la et donne des échecs par derrière.',
    },
    {
      id: 'dame-pion', name: 'Dame contre pion en septième', goal: 'gain', until: 'pion', fen: '7K/4Q3/8/8/8/8/1pk5/8 w - - 0 1',
      tip: 'Approche la dame par des échecs, jusqu’à forcer le roi à se mettre devant son pion. Ce temps gagné sert à avancer ton roi.',
    },
  ];
  globalThis.ChessCoachEndgames = Object.freeze(LIST);
})();
