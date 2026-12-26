# Ma maison

Appli de suivi de la maison, utilisable sur PC et sur téléphone :

- **Accueil** : ce qu'il y a à faire (bac à sortir, entretien en retard), état de la déchetterie, tendance des consommations.
- **Consos** : électricité et eau en barres, mois par mois, comparées à l'année précédente. On saisit l'index du compteur, l'appli calcule le reste.
- **Réseaux** : schémas modifiables du réseau internet, du tableau électrique et de la nourrice d'eau.
- **Calendrier** : collectes des déchets, horaires de la déchetterie, entretiens réguliers.
- **Infos** : contacts, garanties et notices, codes, notes.

Ce dépôt ne contient **que l'appli** (la « coquille »). Les données sont stockées soit dans le navigateur (mode local), soit dans un fichier sur Google Drive partagé entre vous deux.

---

## 1. Mettre l'appli en ligne avec GitHub Pages

1. Sur GitHub, crée un dépôt (par exemple `maison`). Il peut être public : aucune donnée personnelle n'y est stockée.
2. Envoie tous les fichiers de ce dossier dans le dépôt (bouton **Add file › Upload files**, puis glisse le contenu du dossier).
3. Va dans **Settings › Pages**, choisis **Deploy from a branch**, branche `main`, dossier `/ (root)`, puis **Save**.
4. Après une minute, l'appli est disponible à l'adresse affichée dans **Settings › Pages** (pour ton dépôt : `https://aledogar51-svg.github.io/Maison/`).

Sans connexion Google, l'appli fonctionne quand même : les données restent alors sur l'appareil.

## 2. Partager les données via Google Drive

L'appli utilise **le même projet Google Cloud que l'appli mariage** : l'identifiant client, la clé API et le numéro de projet sont déjà dans `js/config.js`, et l'adresse `https://aledogar51-svg.github.io` y est déjà autorisée. Il n'y a rien à créer chez Google.

Si un jour la connexion est refusée, vérifie dans <https://console.cloud.google.com/> (projet de l'appli mariage) :
- **API et services › Identifiants › ID client OAuth** : `https://aledogar51-svg.github.io` figure dans les **Origines JavaScript autorisées** ;
- **Écran de consentement OAuth › Utilisateurs test** : ton adresse et celle de ta femme y sont ;
- **Bibliothèque** : **Google Drive API** et **Google Picker API** sont activées.

### a. Première connexion (toi)

1. Ouvre l'appli et touche **Se connecter** dans le bandeau jaune.
2. Google peut afficher « Google n'a pas validé cette application » (normal en mode test) : touche **Continuer**, puis autorise l'accès.
3. Touche **Créer le fichier** : l'appli crée `suivi-maison-donnees.json` dans ton Drive, avec ce que tu avais déjà saisi sur cet appareil.

### b. Donner accès à ta femme

1. Dans Google Drive, partage le fichier `suivi-maison-donnees.json` avec son adresse, en **Éditeur**.
2. Sur son téléphone, elle ouvre l'appli, touche **Se connecter** avec son compte, puis **Choisir le fichier partagé** et sélectionne `suivi-maison-donnees.json`. C'est à faire une seule fois par appareil : ensuite l'appli s'en souvient.

L'appli n'a accès qu'à ce fichier-là (accès « drive.file », comme l'appli mariage), pas au reste de vos Drive. Elle vérifie les changements toutes les minutes et à chaque retour dans l'appli. Si vous modifiez la même chose en même temps, elle demande quelle version garder.

## 3. Installer l'appli sur les téléphones et le PC

- **Android (Chrome)** : ouvre l'adresse de l'appli, menu **⋮ › Ajouter à l'écran d'accueil** (ou **Installer l'application**).
- **iPhone (Safari)** : bouton **Partager › Sur l'écran d'accueil**.
- **PC (Chrome ou Edge)** : icône d'installation à droite de la barre d'adresse.

L'appli s'ouvre alors comme une vraie appli, et fonctionne même sans réseau (les changements sont envoyés au retour de la connexion).

## 4. Versions

L'appli reste en **v1** et le deuxième chiffre monte à chaque mise à jour : 1.1, 1.2, 1.3… Le numéro s'affiche à côté de « Ma maison » et dans **Réglages**, ce qui permet de vérifier qu'un appareil a bien la dernière version.

À chaque mise à jour du code, monte le numéro à deux endroits : `js/version.js` (avec la liste des nouveautés) et `VERSION` en haut de `sw.js`. Sinon, les appareils peuvent garder l'ancienne version en mémoire.

## Linky automatique (électricité)

Conso API (conso.boris.sh) refuse les appels faits directement depuis une page web. L'appli passe donc par un petit **script Google** qui transmet la demande. Le script ne contient aucun secret : le token est collé dans l'appli et rangé avec tes données.

1. Ouvre <https://script.google.com> (sur téléphone : menu Chrome › **Version pour ordinateur**), puis **Nouveau projet**.
2. Efface le contenu de `Code.gs` et colle tout le fichier [`outils/linky-script.gs`](https://raw.githubusercontent.com/aledogar51-svg/Maison/main/outils/linky-script.gs). Enregistre (icône disquette).
3. **Déployer › Nouveau déploiement** › roue dentée › **Application Web** :
   - Exécuter en tant que : **Moi** ;
   - Qui peut accéder : **Tout le monde**.
   Clique sur **Déployer**, puis **Autoriser l'accès** (choisis ton compte › Paramètres avancés › Accéder au projet › Autoriser).
4. Copie l'**URL de l'application Web** (elle finit par `/exec`).
5. Dans l'appli : **Réglages › Linky automatique**, colle l'adresse et ton token Conso API, puis **Enregistrer et récupérer**.

Si tu modifies le script plus tard : **Déployer › Gérer les déploiements** › crayon › Version : **Nouvelle version**, pour garder la même adresse.

## Organisation des fichiers

| Fichier | Rôle |
| --- | --- |
| `index.html` | Page de l'appli et navigation |
| `css/style.css` | Apparence (clair et sombre, PC et téléphone) |
| `js/app.js` | Onglets, calculs des consos, calendrier, infos, réglages |
| `js/editor.js` | Éditeur des schémas (internet, électricité, eau) |
| `js/icons.js` | Dessins des appareils pour chaque réseau |
| `js/data.js` | Données de départ (ton réseau internet + exemples électricité et eau) |
| `js/store.js` | Enregistrement local et sur Google Drive |
| `js/linky.js` | Récupération quotidienne du Linky via le script Google |
| `js/version.js` | Numéro de version et nouveautés |
| `outils/linky-script.gs` | Script Google « relais Linky » à copier sur script.google.com |
| `js/config.js` | Identifiants Google (ceux de l'appli mariage) et nom du fichier de données |
| `sw.js`, `manifest.webmanifest`, `icons/` | Installation et fonctionnement hors ligne |

## Sécurité

- Le dépôt GitHub ne contient aucune donnée personnelle.
- Le fichier de données (y compris les mots de passe Wi-Fi et les codes que tu y notes) reste dans ton Google Drive, visible seulement par les comptes avec qui tu partages le dossier.
- L'appli ne peut lire et écrire que son propre fichier de données, pas le reste de vos Drive.


## Eau automatique (Veolia, compteur télérelevé)

Le pare-feu de Veolia refuse les connexions venant des serveurs Google. Donc :

1. Dans l'appli : **Réglages › Eau automatique (Veolia)**, tape l'e-mail et le mot de passe de ton compte **eau.veolia.fr**, puis **Se connecter à Veolia**. La connexion se fait depuis ton téléphone, comme sur le site. Le mot de passe n'est enregistré nulle part ; seule une clé de reconnexion reste sur cet appareil (pas dans le Drive).
2. Chaque jour, l'appli obtient un jeton Veolia valable 1 h et l'envoie au script Google (`outils/linky-script.gs`), qui lit les consommations et les renvoie.

La première demande enregistre l'empreinte de ton token Conso API dans la propriété `EMPREINTE_APPLI` du script : seule ton appli peut ensuite demander l'eau. Si tu changes de token, supprime cette propriété.


## Station météo (WS6262, Tuya)

1. Projet cloud « Ma maison » sur platform.tuya.com (centre de données Europe centrale), compte de l'appli Tuya relié, station liée au projet.
2. Dans le script Google : Paramètres du projet › Propriétés du script › `TUYA_ID` et `TUYA_SECRET` (onglet Overview du projet Tuya). Ne les mets jamais dans le code ni sur GitHub.
3. Dans l'éditeur du script : choisis la fonction `installer`, puis Exécuter (une autorisation Google est demandée la première fois). Elle crée un relevé toutes les 30 minutes.
4. L'accès gratuit Tuya (IoT Core) est à prolonger environ tous les 1 à 6 mois : Cloud › Cloud Services › IoT Core › View Details › Extend. L'appli te le rappelle 10 jours avant la date indiquée dans Réglages › Station météo.
