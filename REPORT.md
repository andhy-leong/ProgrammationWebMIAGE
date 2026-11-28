# REPORT — Mini-projet : hub de créations visuelles Butterchurn

Branche de travail : `val_dev` (créée depuis `main`).

## 1. Idée du projet

Application orientée musique : à partir du prototype *Guitar Practice Cloud* (comptes utilisateurs, upload et lecture de pistes), on ajoute un **visualiseur Butterchurn** (portage WebGL du visualiseur Milkdrop : les effets sont des *shaders* exécutés sur le **GPU**) piloté par un **piano**. L'utilisateur peut **enregistrer ses performances** (notes + effets), les ranger dans **8 emplacements (pads)**, les rejouer, puis, aux étapes suivantes, les **mixer** et les **partager dans un hub**.

## 2. Discussion préalable avec l'assistant IA

### Fonctionnalités retenues

- Une **création** = une performance enregistrée : l'effet de départ et la liste horodatée des notes jouées et des changements d'effet.
- **Pads** : 8 emplacements, comme un sampler ; un clic rejoue la création.
- **Mix** par **superposition** : les deux timelines sont jouées ensemble (étape 2).
- **Hub** : visibilité privée / amis / publique, « récemment ajoutées », recherche, amis (invitation, suppression, activité, arrêt d'un partage) (étapes 3 et 4).
- **Pleine page au toucher** : en jouant du piano, le visualiseur recouvre toute la page (interrupteur on/off).

### Choix d'interface

- Sur la page *Backing tracks* : une carte « Visualiseur & piano » regroupant le visualiseur (avec la liste des effets, un bouton « effet au hasard » et l'interrupteur pleine page), le piano, puis la barre d'enregistrement et la grille des 8 pads (avec miniature).
- Plus tard : une page `/hub` chargée à la demande (onglets Récents / Recherche / Amis) et un panneau « Mixer A + B ».

### Choix techniques (validés avec l'utilisateur)

| Question | Choix | Raison |
|---|---|---|
| Format d'enregistrement | **Performance JSON** (pas de vidéo) | Quelques Ko au lieu de plusieurs Mo, rejoué en direct par Butterchurn, donc mixable. |
| Mix | **Superposition** des timelines | Simple à calculer (fusion de deux listes triées) et fidèle à l'idée de « mixer des créations ». |
| Backend de test | `.env` local (non versionné) | Base MongoDB Atlas du projet + compte de démonstration fourni par `server.js`. |

### Découpage en étapes

1. **Visualiseur + piano + enregistrement + 8 pads + sauvegarde privée** — *réalisée*.
2. Mix de deux créations (superposition) et remix.
3. Hub public : visibilité, créations récentes, recherche.
4. Amis : invitations, partage, arrêt du partage, activité des amis.
5. Finitions, tests de bout en bout, rapport final.

## 3. Travail réalisé

### Frontend (Angular 22)

| Élément | Rôle |
|---|---|
| `shared/services/visualizer.service.ts` | Graphe Web Audio (musique + piano → un seul nœud d'entrée → haut-parleurs et Butterchurn), cycle de vie du visualiseur, presets, capture de miniature, chargement paresseux de Butterchurn. |
| `shared/services/recorder.service.ts` | Horodate les notes (avec leur durée) et les changements d'effet, produit la `Performance`. |
| `shared/services/performance-player.service.ts` | Rejoue une performance (programmation des événements avec `setTimeout`). |
| `shared/services/creation.service.ts` | Appels HTTP `/api/creations`. |
| `shared/services/immersive-mode.service.ts` | Mode « pleine page au toucher » : activation, délai d'inactivité (3 s), interrupteur mémorisé dans `localStorage`. |
| `shared/models/creation.model.ts`, `piano-key.model.ts` | Types partagés. |
| `shared/types/butterchurn.d.ts` | Types minimaux pour les bibliothèques Butterchurn (non typées). |
| `components/butterchurn-visualizer/` | Canvas WebGL, liste d'effets, interrupteur pleine page, touche Échap. |
| `components/piano/` | 17 touches (Do4 → Mi5), souris/tactile/clavier (`Q S D F G H J K L M` + `Z E T Y U O P`), chaque touche joue une note, change d'effet et déclenche la pleine page. |
| `components/creation-pads/` | Bouton ⏺/⏹ avec chronomètre, formulaire de sauvegarde (Reactive Forms), 8 pads, bibliothèque des créations sans pad. |

Bonnes pratiques suivies (`best-practices.md`, `AGENTS.md`) : composants standalone, `inject()`, Signals et `computed()`, `@if`/`@for`, Reactive Forms, services `providedIn: 'root'` dans `src/app/shared`, un composant par dossier avec ses fichiers TS/HTML/CSS, `subscribe({ next, error })` avec logs aux frontières HTTP, accessibilité (libellés ARIA, `role="switch"`, focus visible, `prefers-reduced-motion`).

Points notables :

- **Un seul contexte WebGL** : le passage en pleine page ne fait que changer le CSS du conteneur (`position: fixed`) ; un `ResizeObserver` adapte la résolution de rendu. `pointer-events: none` laisse les clics atteindre la page.
- **Miniature** : capturée juste après un rendu (sinon le canvas WebGL est vide), réduite à 192 × 108 en JPEG.
- **Superposition dès l'étape 1** : rejouer un pad pendant un enregistrement enregistre aussi ce qui est rejoué.
- **Interop CommonJS** : Butterchurn est un bundle UMD ; selon l'outil, son API arrive dans `default` ou `default.default`. Le service gère les deux cas (bug trouvé lors du test dans le navigateur).

### Backend (Express + Mongoose)

- Modèle `models/Creation.js` (propriétaire, titre, visibilité, pad, durée, effet de départ, événements, miniature).
- Validation dans une fonction pure `validation/creation.js` : seuls les champs connus sont recopiés (pas d'`ownerId` ni d'opérateur MongoDB venant du navigateur), limites sur la durée (10 min), le nombre d'événements (5000) et la miniature (JPEG, 80 Ko).
- Routes dans `routes/creations.js` (flux route → `auth` → validation → handler → Mongoose → MongoDB), branchées dans `app.js` :
  `GET/POST /api/creations`, `GET/PUT/DELETE /api/creations/:id`, `PUT /api/creations/:id/slot`.
  Un pad ne contient qu'une création : en ranger une autre libère l'ancienne.
- Limite du corps JSON relevée à 1 Mo.
- **`API_CONTRACT.md`** mis à jour (méthode, URL, authentification, paramètres, corps, réponses, erreurs).

## 4. Tests

### Backend — `npm test` (dans `backend/`) : **20 / 20**

7 tests existants + 13 nouveaux (`test/creations.test.js`) : validation (nettoyage, tri, champs ignorés, titre/durée/effet obligatoires, événements invalides, limite d'événements, miniature, pads), schéma Mongoose (valeurs par défaut, relation `User`, énumérations), HTTP sans base (401 sur les 6 routes, 400 sur corps invalide, 404 sur identifiant invalide, 400 sur pad/titre invalides).

### Frontend — `npm test` (dans `frontend-starter/`) : **23 / 23**

4 tests existants + 19 nouveaux :

- `recorder.service.spec.ts` (6) : rien n'est enregistré avant `start()`, horodatage et durée des notes, fermeture des notes encore enfoncées, tri chronologique, limite de 10 min, durée minimale de 1 ms.
- `performance-player.service.spec.ts` (4) : effet de départ, événements rejoués à leur instant, `stop()`, une nouvelle lecture remplace la précédente.
- `creation.service.spec.ts` (4) : routes, méthodes et corps HTTP.
- `immersive-mode.service.spec.ts` (5) : activé par défaut, retour après inactivité, délai relancé à chaque touche, Échap, interrupteur OFF mémorisé.

### Build et vérification manuelle

- `npm run build` : réussi ; Butterchurn (≈ 35 Ko compressés) et ses presets (≈ 77 Ko compressés) sont dans des *chunks* chargés à la demande.
- Navigateur (compte de démonstration, backend sur MongoDB Atlas) :
  - visualiseur prêt avec 100 effets ;
  - enregistrement de 3 notes → 6 événements, miniature capturée ;
  - `POST /api/creations` → **201**, pad 1 rempli ;
  - relecture du pad (effets enchaînés, retour à l'état normal à la fin) ;
  - rechargement de la page : création et miniature toujours présentes ;
  - pleine page : une touche → le shader couvre toute la fenêtre (rendu redimensionné), retour après 3 s, Échap, interrupteur OFF respecté et mémorisé.

## 5. Environnement et points d'attention

- Angular 22 exige **Node.js ≥ 22.22.3** : Node a été mis à jour en 22.23.5.
- `backend/.env` a été créé localement (ignoré par Git).
- ⚠️ `backend/atlas-credentials.env` contient le mot de passe Atlas et **est versionné dans Git** alors qu'il ne devrait pas l'être : il faut changer ce mot de passe dans Atlas et retirer le fichier du dépôt (`git rm --cached`).
- `npm install` signale des vulnérabilités dans les dépendances existantes (non traitées dans cette étape).

## 6. Prochaine étape

Étape 2 : **mixer deux créations par superposition** — fonction pure de fusion de timelines (testée), panneau « Mixer A + B » avec aperçu en direct, sauvegarde du mix avec un lien `remixOf` vers les créations d'origine.
