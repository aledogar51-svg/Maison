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
4. Après une minute, l'appli est disponible à l'adresse `https://aledogar51-svg.github.io/maison/`.

À ce stade, l'appli fonctionne en **mode local** : chaque appareil garde ses propres données. C'est parfait pour essayer.

## 2. Partager les données via Google Drive

Cette étape permet à ton PC, ton téléphone et celui de ta femme de voir les mêmes données.

### a. Créer l'identifiant Google (une seule fois)

1. Ouvre <https://console.cloud.google.com/> avec ton compte Google et crée un projet (par exemple « Ma maison »).
2. **API et services › Bibliothèque** : cherche **Google Drive API** et clique sur **Activer**.
3. **API et services › Écran de consentement OAuth** :
   - type d'utilisateur **Externe** ;
   - nom de l'appli : « Ma maison », ton adresse e-mail comme contact ;
   - dans **Utilisateurs test**, ajoute ton adresse Gmail **et celle de ta femme**.
   - Laisse l'appli en mode **Test** : pas besoin de validation Google pour un usage à deux.
4. **API et services › Identifiants › Créer des identifiants › ID client OAuth** :
   - type **Application Web** ;
   - dans **Origines JavaScript autorisées**, ajoute `https://aledogar51-svg.github.io` ;
   - crée, puis copie l'**ID client** (il finit par `.apps.googleusercontent.com`).
5. Dans le dépôt GitHub, ouvre `js/config.js`, colle l'ID client entre les guillemets de `CLIENT_ID`, puis enregistre (commit).

L'ID client n'est pas un secret : il peut rester dans un dépôt public.

### b. Première connexion

1. Ouvre l'appli et touche **Se connecter**.
2. Google affiche « Google n'a pas validé cette application » (normal en mode test) : touche **Continuer**, puis autorise l'accès à Drive.
3. L'appli crée dans ton Drive un dossier **Suivi maison** avec le fichier `suivi-maison-donnees.json`, en y reprenant ce que tu avais déjà saisi sur cet appareil.

### c. Donner accès à ta femme

1. Dans Google Drive, fais un clic droit sur le dossier **Suivi maison › Partager**, ajoute son adresse en **Éditeur**.
2. Sur son téléphone, elle ouvre l'appli, touche **Se connecter** avec son compte : elle retrouve les mêmes données.

L'appli vérifie les changements toutes les minutes et à chaque retour dans l'appli. Si vous modifiez la même chose en même temps, elle demande quelle version garder.

## 3. Installer l'appli sur les téléphones et le PC

- **Android (Chrome)** : ouvre l'adresse de l'appli, menu **⋮ › Ajouter à l'écran d'accueil** (ou **Installer l'application**).
- **iPhone (Safari)** : bouton **Partager › Sur l'écran d'accueil**.
- **PC (Chrome ou Edge)** : icône d'installation à droite de la barre d'adresse.

L'appli s'ouvre alors comme une vraie appli, et fonctionne même sans réseau (les changements sont envoyés au retour de la connexion).

## 4. Mettre à jour le code

Quand tu modifies un fichier du dépôt, change aussi la valeur `VERSION` en haut de `sw.js` (par exemple `maison-v2`). Sinon, les appareils peuvent garder l'ancienne version en mémoire.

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
| `js/config.js` | Identifiant Google et nom du fichier de données |
| `sw.js`, `manifest.webmanifest`, `icons/` | Installation et fonctionnement hors ligne |

## Sécurité

- Le dépôt GitHub ne contient aucune donnée personnelle.
- Le fichier de données (y compris les mots de passe Wi-Fi et les codes que tu y notes) reste dans ton Google Drive, visible seulement par les comptes avec qui tu partages le dossier.
- L'appli demande l'accès à Google Drive pour pouvoir lire le fichier partagé depuis le compte de ta femme. Elle ne lit et n'écrit que son propre fichier.
