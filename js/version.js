/* Version de l'appli : on reste en v1 et on monte le deuxième chiffre à chaque mise à jour (1.1, 1.2, 1.3…).
   Penser à mettre le même numéro dans sw.js (VERSION). */
export const VERSION = '1.18';
export const DATE = '21/12/2026';
export const NOTES = [
  'Prix du kWh et du m³ : en haut des Réglages, et lien « modifier » directement depuis Consos',
  'Accueil : électricité et eau sur les 7 derniers jours glissants, encart « Saisir un relevé » retiré',
  'Eau : reconnexion automatique à Veolia grâce au gestionnaire de mots de passe de Chrome',
  'Linky : la raison exacte du refus de Conso API est affichée',
  'Météo : nouvel onglet avec toutes les mesures (humidité, vent, pluie, pression et tendance, UV, lumière, ressenti, rosée, piles) ; touche une tuile pour voir sa courbe sur 24 h, 7 jours ou le mois',
  'Météo : onglet à part dans la barre du bas',
  'Météo : ta station WS6262 sur l\'Accueil (dehors, dedans, vent, pluie, alertes gel et humidité) et un onglet Consos › Météo (perte de chaleur la nuit, humidité)',
  'Eau : message clair quand Veolia bloque temporairement la demande',
  'Eau : détail de la dernière réponse de Veolia dans Réglages (jours envoyés, période)',
  'Eau : historique Veolia récupéré par paquets (plus de mois perdus), période récupérée affichée dans Réglages',
  'Eau : connexion à Veolia directement depuis l\'appli (le pare-feu de Veolia bloquait le script Google)',
  'Eau : la raison exacte est affichée quand Veolia refuse la connexion',
  'Eau automatique : ta conso de chaque jour récupérée chez Veolia (compteur télérelevé), avec le même écran que l\'électricité',
  'Consos eau en bleu, comme l\'électricité',
  'Consos électricité : ce que t\'a coûté hier, les 14 derniers jours comparés à ton habitude, ta journée type heure par heure (veille, pic du soir, heures creuses), tout en bleu',
  'Réglages : heures creuses à indiquer pour les voir sur la courbe',
  'Poubelles : boutons « C\'est fait » et « Pas besoin » sur l\'accueil, visibles par vous deux',
  'Rappels dans Google Agenda (la veille à 19h) depuis l\'onglet Calendrier',
  'Mises à jour plus sûres (plus de mélange entre deux versions) et bouton « Réparer et recharger » si l\'appli ne démarre pas',
  'Linky : le script Google ne contient plus aucun secret, le token se colle dans l\'appli',
  'Linky : passage par un script Google (Conso API refuse les appels directs depuis une page web)',
  'Plus de proposition « enregistrer le mot de passe » sur les champs masqués',
  'Numéro de version affiché dans l\'appli',
  'Reconnexion à Google automatique, sans bouton à chaque ouverture',
  'Linky automatique via Conso API',
  'Recherche « Que veux-tu couper ? » dans les schémas',
  'Tableau électrique et nourrice d\'eau réels',
  'Déchetteries de la Grande Vallée (horaires été/hiver)',
];
