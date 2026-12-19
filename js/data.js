/* Données de départ : ton réseau internet tel qu'on l'a dessiné,
   et des exemples de tableau électrique et de nourrice à remplacer par les tiens. */
const N = (id, t, name, x, y, o = {}) => ({ id, t, name, x, y, qty: 1, ...o });
const L = (id, a, b, k, o = {}) => ({ id, a, b, k, ...o });

export function seed() {
  return {
    v: 1,
    nets: {
      internet: {
        nodes: [
          N('n1', 'internet', 'Internet (fibre)', 455, 30), N('n2', 'box', 'Livebox 7', 460, 190), N('n3', 'tv', 'Décodeur TV', 140, 200), N('n4', 'router', 'TP-Link Archer AX18', 1330, 205),
          N('n5', 'phone', 'Galaxy S24 Ultra', 100, 470, { qty: 2 }), N('n6', 'phone', 'Galaxy S23 Ultra', 290, 470), N('n7', 'tablet', 'Galaxy Tab S6 Lite', 480, 475), N('n8', 'pc', 'PC PW0C60SX', 700, 465),
          N('n9', 'plug', 'Prises Tuya', 900, 480, { qty: 9 }), N('n10', 'esp', 'Module ESP', 1090, 480), N('n11', 'clim', 'Clim Daikin', 1275, 475), N('n12', 'echoshow', 'Amazon Echo Show 11', 1460, 470),
          N('n13', 'cam', 'Caméras Imou', 1690, 480, { qty: 4 }), N('n14', 'unknown', 'À identifier', 1870, 480, { qty: 4 }),
        ],
        links: [
          L('l1', 'n1', 'n2', 'cable'), L('l2', 'n2', 'n3', 'cable'), L('l3', 'n2', 'n4', 'cable'),
          L('l4', 'n2', 'n5', 'wifi'), L('l5', 'n2', 'n6', 'wifi'), L('l6', 'n2', 'n7', 'wifi'), L('l7', 'n2', 'n8', 'wifi'),
          L('l8', 'n4', 'n9', 'wifi'), L('l9', 'n4', 'n10', 'wifi'), L('l10', 'n4', 'n11', 'wifi'), L('l11', 'n4', 'n12', 'wifi'), L('l12', 'n4', 'n13', 'wifi'), L('l13', 'n4', 'n14', 'wifi', { col: 'check' }),
        ],
      },
      elec: {
        nodes: [
          N('n1', 'linky', 'Compteur Linky', 380, 20), N('n2', 'disjgen', 'Disjoncteur général', 380, 180, { note: 'Exemple à remplacer par ton tableau' }),
          N('n3', 'diff', 'Différentiel type A', 160, 360, { calibre: '40', repere: '30 mA' }), N('n4', 'diff', 'Différentiel type AC', 640, 360, { calibre: '40', repere: '30 mA' }),
          N('n5', 'disj', 'Cuisine', 40, 560, { calibre: '20', section: '2,5' }), N('n6', 'disj', 'Four', 190, 560, { calibre: '32', section: '6' }), N('n7', 'disj', 'Lave-linge', 340, 560, { calibre: '20', section: '2,5' }),
          N('n8', 'disj', 'Prises salon', 540, 560, { calibre: '16', section: '1,5' }), N('n9', 'disj', 'Éclairage', 690, 560, { calibre: '10', section: '1,5' }), N('n10', 'disj', 'Radiateurs', 840, 560, { calibre: '20', section: '2,5' }),
        ],
        links: [L('l1', 'n1', 'n2', 'cable'), L('l2', 'n2', 'n3', 'cable'), L('l3', 'n2', 'n4', 'cable'), L('l4', 'n3', 'n5', 'cable'), L('l5', 'n3', 'n6', 'cable'), L('l6', 'n3', 'n7', 'cable'), L('l7', 'n4', 'n8', 'cable'), L('l8', 'n4', 'n9', 'cable'), L('l9', 'n4', 'n10', 'cable')],
      },
      eau: {
        nodes: [
          N('n1', 'compteur', 'Compteur', 40, 40), N('n2', 'vanne', 'Vanne générale', 250, 50), N('n3', 'reducteur', 'Réducteur 3 bar', 450, 45), N('n4', 'filtre', 'Filtre', 660, 40, { note: 'Exemple à remplacer par ta nourrice' }),
          N('n5', 'nourrice_ef', 'Nourrice eau froide', 300, 240),
          N('n6', 'robinet', 'Cuisine', 40, 400), N('n7', 'douche', 'Salle de bain', 220, 400), N('n8', 'wc', 'WC', 400, 400), N('n9', 'exterieur', 'Extérieur', 560, 400, { note: 'À fermer et purger avant les gelées' }), N('n10', 'chauffeeau', 'Chauffe-eau', 760, 390),
          N('n11', 'nourrice_ec', 'Nourrice eau chaude', 300, 620), N('n12', 'robinet', 'Cuisine (chaude)', 200, 760), N('n13', 'douche', 'Salle de bain (chaude)', 450, 760),
        ],
        links: [L('l1', 'n1', 'n2', 'ef'), L('l2', 'n2', 'n3', 'ef'), L('l3', 'n3', 'n4', 'ef'), L('l4', 'n4', 'n5', 'ef'), L('l5', 'n5', 'n6', 'ef'), L('l6', 'n5', 'n7', 'ef'), L('l7', 'n5', 'n8', 'ef'), L('l8', 'n5', 'n9', 'ef'), L('l9', 'n5', 'n10', 'ef'), L('l10', 'n10', 'n11', 'ec'), L('l11', 'n11', 'n12', 'ec'), L('l12', 'n11', 'n13', 'ec')],
      },
    },
    conso: { elec: [], eau: [] },
    tarifs: { elec: '', eau: '' },
    collectes: [],
    /* Déchetteries de la Grande Vallée de la Marne (dépliant « Mieux trier »). Jours : 1 = lundi … 6 = samedi. */
    decheteries: [
      { id: 'd1', nom: 'Tours-sur-Marne', adresse: '',
        hiver: { 1: '', 2: '8h-12h, 14h-18h', 3: '14h-18h', 4: '8h-12h', 5: '14h-18h', 6: '8h-12h, 14h-17h' },
        ete: { 1: '', 2: '7h-13h', 3: '7h-13h', 4: '', 5: '7h-13h', 6: '7h-13h' } },
      { id: 'd2', nom: 'Mareuil-sur-Ay', adresse: '',
        hiver: { 1: '8h-12h, 14h-18h', 2: '', 3: '8h-12h, 14h-18h', 4: '8h-12h, 14h-18h', 5: '8h-12h, 14h-17h', 6: '8h-12h' },
        ete: { 1: '7h-13h', 2: '', 3: '7h-13h', 4: '7h-13h', 5: '7h-13h', 6: '' } },
      { id: 'd3', nom: 'Dizy', adresse: '',
        hiver: { 1: '', 2: '8h-12h, 14h-17h', 3: '8h-12h', 4: '14h-17h', 5: '', 6: '14h-17h' },
        ete: { 1: '', 2: '7h-13h', 3: '', 4: '7h-13h', 5: '', 6: '7h-13h' } },
    ],
    /* Saisons : été du 21 juin au 21 septembre, hiver le reste de l'année. Dernier accès 15 min avant la fermeture. */
    decheteriesInfo: { eteDebut: '06-21', eteFin: '09-21', dernierAcces: 15, note: "Carte d'accès obligatoire. Fermées les dimanches et jours fériés. Accès interdit aux véhicules de plus de 3,5 t." },
    entretien: [
      { id: 'e1', nom: 'Filtres de VMC à nettoyer', mois: 6, dernier: '' },
      { id: 'e2', nom: 'Groupe de sécurité du chauffe-eau à manœuvrer', mois: 1, dernier: '' },
      { id: 'e3', nom: 'Détecteurs de fumée à tester', mois: 12, dernier: '' },
      { id: 'e4', nom: 'Robinet extérieur : fermer et purger', mois: 12, dernier: '' },
    ],
    infos: [],
  };
}
