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
- Sous les pads : un panneau repliable « 🎚 Mixer deux créations » (A + B, décalage de B en secondes, écoute, « Garder ce mix »).
- Sur chaque pad et dans la bibliothèque : un bouton de visibilité qui fait le tour 🔒 privée → 👥 amis → 🌍 publique → 🔒 (repasser en privée arrête le partage).
- Une page **`/hub`** (lien « Hub » dans le menu, chargée à la demande) : visualiseur, puis deux onglets.
  - **🌍 Public** : champ de recherche, grille « Récemment ajoutées » (miniature, titre, auteur, durée, date), bouton ▶ pour écouter et 🔀 Remixer.
  - **👥 Amis** : invitation par e-mail, invitations reçues (Accepter / Refuser), mes amis (Retirer), invitations envoyées (Annuler), puis « Activité de mes amis » avec les mêmes cartes.

### Choix techniques (validés avec l'utilisateur)

| Question | Choix | Raison |
|---|---|---|
| Format d'enregistrement | **Performance JSON** (pas de vidéo) | Quelques Ko au lieu de plusieurs Mo, rejoué en direct par Butterchurn, donc mixable. |
| Mix | **Superposition** des timelines | Simple à calculer (fusion de deux listes triées) et fidèle à l'idée de « mixer des créations ». |
| Backend de test | `.env` local (non versionné) | Base MongoDB Atlas du projet + compte de démonstration fourni par `server.js`. |

### Découpage en étapes

1. **Visualiseur + piano + enregistrement + 8 pads + sauvegarde privée** — *réalisée*.
2. **Mix de deux créations (superposition) et remix** — *réalisée*.
3. **Hub public : visibilité, créations récentes, recherche** — *réalisée*.
4. **Amis : invitations, partage, arrêt du partage, activité des amis** — *réalisée*.
5. **Finitions : tests de bout en bout, pagination, accessibilité, rapport final** — *réalisée*.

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
| `components/creation-pads/` | Bouton ⏺/⏹ avec chronomètre, formulaire de sauvegarde (Reactive Forms), 8 pads, bibliothèque des créations sans pad. Les mix sont marqués 🔀. |
| `shared/utils/mix-performances.ts` | *(étape 2)* Fonction pure `mixPerformances(a, b, décalage)` : superposition des deux timelines. |
| `components/creation-mixer/` | *(étape 2)* Panneau « Mixer A + B » : choix des créations et du décalage (Reactive Forms), mix recalculé en direct (`computed`), écoute de l'aperçu, envoi du mix au formulaire de sauvegarde. |

Bonnes pratiques suivies (`best-practices.md`, `AGENTS.md`) : composants standalone, `inject()`, Signals et `computed()`, `@if`/`@for`, Reactive Forms, services `providedIn: 'root'` dans `src/app/shared`, un composant par dossier avec ses fichiers TS/HTML/CSS, `subscribe({ next, error })` avec logs aux frontières HTTP, accessibilité (libellés ARIA, `role="switch"`, focus visible, `prefers-reduced-motion`).

Points notables :

- **Un seul contexte WebGL** : le passage en pleine page ne fait que changer le CSS du conteneur (`position: fixed`) ; un `ResizeObserver` adapte la résolution de rendu. `pointer-events: none` laisse les clics atteindre la page.
- **Miniature** : capturée juste après un rendu (sinon le canvas WebGL est vide), réduite à 192 × 108 en JPEG.
- **Superposition dès l'étape 1** : rejouer un pad pendant un enregistrement enregistre aussi ce qui est rejoué.
- **Interop CommonJS** : Butterchurn est un bundle UMD ; selon l'outil, son API arrive dans `default` ou `default.default`. Le service gère les deux cas (bug trouvé lors du test dans le navigateur).

### Étape 2 : mix par superposition

- **Règles du mix** (`mixPerformances`) : B démarre `décalage` ms après A ; l'effet de départ est celui de A et celui de B devient un changement d'effet au moment où B commence ; la durée est celle de la plus longue des deux ; les événements sont fusionnés par ordre chronologique (à instant égal, A passe avant B). Le résultat est coupé aux limites de l'API (10 min, 5000 événements). A et B ne sont jamais modifiées.
- **Calcul côté navigateur** : le mix est une création comme les autres (même format, même lecteur, même rangement en pad). Le backend ne fait que le valider et le stocker, avec un lien `remixOf` vers les deux créations d'origine.
- **Sauvegarde** : « Garder ce mix » réutilise le formulaire de l'étape 1 (titre proposé « Mix A + B », pad, miniature capturée à ce moment).
- On peut mixer un mix : les superpositions se cumulent.
- **Mode « À la suite » (addition)** *(ajouté après l'étape 5)* : un choix « 🔀 Superposer / ➕ À la suite » dans le panneau de mix. À la suite, B démarre quand A se termine, après une pause facultative : par exemple la première moitié d'un morceau en P1 et la seconde en P2 donnent le morceau entier. L'écoute joue P1 puis P2, et le bouton devient « ➕ Garder le mix en addition » (titre proposé « P1 + P2 »). Fonction pure `chainPerformances(a, b, pause)` : une superposition dont le décalage vaut la durée de A (+ la pause), donc mêmes règles d'effet de départ, d'ordre et de limites (10 min, 5000 événements). Disponible aussi pour le remix depuis le hub.

### Étape 3 : hub public

- **Visibilité** : une création reste privée tant que son auteur ne la publie pas (bouton de visibilité des pads).
- **Page `/hub`** (`components/hub-page/`) : chargée à la demande (`loadComponent`, *chunk* séparé de 3,4 Ko compressés), protégée par `authGuard`.
  - « Récemment ajoutées » : les 24 dernières créations publiques, tous utilisateurs confondus. Les siennes sont marquées « par toi ».
  - Recherche par titre : lancée 300 ms après la dernière frappe (`debounceTime`), sans tenir compte des majuscules. Si une réponse ancienne arrive après une plus récente, elle est ignorée.
  - Écoute : la création est rejouée dans le visualiseur de la page.
  - **Remix** : « 🔀 Remixer » ouvre le panneau de mix de l'étape 2 avec la création publique en A, et ses propres créations au choix pour B. Le mix est enregistré dans ses créations, sans pad, avec `remixOf`.
- **Ce que le hub expose** : le nom de l'auteur, jamais son e-mail ; pas de numéro de pad (il est personnel).

### Étape 4 : amis

- **Relation d'amitié** (`models/Friendship.js`) : `requester`, `recipient`, `status` (`pending` puis `accepted`), un index unique sur la paire. L'amitié est symétrique une fois acceptée. Refuser, annuler ou retirer un ami **supprime** la relation (pas d'état « refusé » à gérer).
- **Invitation par e-mail** : l'adresse est normalisée comme à l'inscription. On ne peut pas s'inviter soi-même ni inviter deux fois (409). Si la personne m'avait déjà invité, mon invitation vaut acceptation.
- **Partage privé** : la visibilité `friends` rend une création visible par mes amis seulement. Le partage s'arrête de deux façons : repasser la création en privée, ou retirer l'ami. Le contrôle est fait côté serveur à chaque requête (`sharedWith(userId)` : publiques + `friends` de mes amis), pour le fil d'activité, la lecture d'une création et la vérification des sources d'un mix.
- **Activité des amis** : `GET /api/friends/activity` renvoie les 24 dernières créations `friends` ou `public` de mes amis.
- **Ce que voit un ami** : son nom uniquement, jamais son e-mail (même après une invitation par e-mail).
- **Suppression de compte** : `DELETE /api/users/me` supprime désormais aussi les créations et les relations d'amitié de l'utilisateur (sinon ses anciens amis verraient un « utilisateur inconnu »).

### Étape 5 : finitions

- **Tests de bout en bout sur une base dédiée** : `backend/test/integration.test.js` lance une vraie base MongoDB **en mémoire** (`mongodb-memory-server`, dépendance de développement uniquement), démarre l'API sur un port libre et fait dialoguer plusieurs comptes par HTTP. Rien n'est écrit dans Atlas et la base disparaît à la fin. Les comptes de test ont un mot de passe aléatoire, jamais affiché. C'est ce qui manquait à l'étape 4 : le parcours entre deux comptes est maintenant vérifié de bout en bout.
- **Pagination** du hub et de l'activité des amis, par **curseur** : `?before=<createdAt de la dernière création reçue>` renvoie les créations plus anciennes. Contrairement à `?page=2`, une création publiée entre deux pages ne décale pas la liste (pas de doublon ni de trou). Tri `{ createdAt: -1, _id: -1 }` pour un ordre stable. `before` invalide → 400.
  - Côté page `/hub` : bouton **« Voir plus »** affiché quand la dernière page reçue était pleine (24) ; il ajoute la suite à la liste. Une page qui arrive après une nouvelle recherche est ignorée ; une erreur affiche un message sans perdre la liste déjà chargée.
- **Revue d'accessibilité** :
  - onglets Public / Amis au **clavier** selon le motif WAI-ARIA (`←` `→` `Début` `Fin`, un seul onglet dans l'ordre de tabulation, le focus suit l'onglet choisi) ;
  - `aria-busy` sur la liste pendant un chargement ;
  - l'interrupteur « pleine page quand je joue » est masqué sur le hub, où il n'y a pas de piano (nouvelle entrée `showImmersiveSwitch` du visualiseur).
- Les tests d'intégration n'ont pas révélé de nouveau bug. Ils confirment la suppression en cascade ajoutée à l'étape 4 : les créations et les relations disparaissent avec le compte.

### Bonus : mixeur de deux musiques (page `/mix`)

Demande : mixer deux musiques avec beaucoup d'options, dont retirer les basses. C'était faisable sans changer l'API, avec l'API **Web Audio** du navigateur ; le mix enregistré devient une nouvelle musique via la route d'upload existante (`POST /api/tracks`).

- **Deux platines A et B** ; chacune suit la chaîne : source (vitesse) → basses (250 Hz) → médiums (1 kHz) → aigus (4 kHz) → filtre → fondus → volume → crossfader → sortie.
  - Égaliseur 3 bandes de −24 à +12 dB, avec un bouton **« Retirer »** par bande (*kill* à −40 dB) : retirer les basses, les médiums ou les aigus.
  - Filtre de DJ à un seul curseur : à gauche passe-bas (son étouffé, 20 kHz → 200 Hz), à droite passe-haut (son aminci, 20 Hz → 5 kHz), échelle logarithmique.
  - Volume (0 à 150 %), vitesse (×0,5 à ×2, qui change aussi la hauteur), point de départ dans la piste, moment d'entrée dans le mix, fondus d'entrée et de sortie.
- **Crossfader** A ↔ B « à puissance constante » (au centre, chaque piste à 0,707 : le volume perçu ne baisse pas).
- Raccourcis : **« Superposer A et B »** (les deux en même temps) et **« Enchaîner B après A »** (B entre 5 s avant la fin de A, avec un fondu enchaîné).
- **Écoute en direct** branchée sur le visualiseur Butterchurn ; volume, égaliseur, filtre, vitesse et crossfader changent pendant la lecture (lissés pour éviter les « clics »), les autres réglages à l'écoute suivante.
- **Enregistrement** : le mix est recalculé dans un `OfflineAudioContext` (plus rapide que le temps réel), encodé en **WAV 16 bits stéréo**, puis envoyé avec son titre (« Mix A + B » proposé). L'API limite les fichiers à 25 Mo : la qualité baisse si besoin (44,1 → 32 → 22,05 kHz) et, au-delà d'environ 4 min 45, le mix est coupé (la page le signale avant).
- Fichiers : calculs purs dans `shared/utils/track-mix.ts` (gain des bandes, crossfader, filtre, ligne de temps, fondus, enchaînement, qualité d'export, encodeur WAV) ; graphe audio dans `shared/services/track-mixer.service.ts` ; page `components/track-mixer-page/` (Reactive Forms, signals, chargée à la demande, 7,5 Ko compressés) ; `VisualizerService.audioOutput()` partage le contexte audio.
- **Bug trouvé et corrigé** (existait avant) : `GET /api/tracks/:id/audio` et `/cover` répondaient **404** sur cette machine. Le dossier du projet s'appelle `.....................MASTER` : il commence par un point, et `res.sendFile` le prenait pour un fichier caché. Correction : `res.sendFile(nom, { root: UPLOADS })`, qui ne contrôle que le nom du fichier (et bloque toujours `../`). Aucune musique ne pouvait être relue avant ce correctif, ni dans le lecteur ni dans le mixeur.

### Backend (Express + Mongoose)

- Modèle `models/Creation.js` (propriétaire, titre, visibilité, pad, durée, effet de départ, événements, miniature).
- Validation dans une fonction pure `validation/creation.js` : seuls les champs connus sont recopiés (pas d'`ownerId` ni d'opérateur MongoDB venant du navigateur), limites sur la durée (10 min), le nombre d'événements (5000) et la miniature (JPEG, 80 Ko).
- Routes dans `routes/creations.js` (flux route → `auth` → validation → handler → Mongoose → MongoDB), branchées dans `app.js` :
  `GET/POST /api/creations`, `GET/PUT/DELETE /api/creations/:id`, `PUT /api/creations/:id/slot`, `PUT /api/creations/:id/visibility` *(étape 3)*.
- *(étape 4)* Routes des amis dans `routes/friends.js` : `GET /api/friends`, `POST /api/friends/requests`, `PUT /api/friends/requests/:id/accept`, `DELETE /api/friends/:id`, `GET /api/friends/activity`. Validation et présentation (`toFriendView`, `splitFriendships`) dans la fonction pure `validation/friend.js`.
  Un pad ne contient qu'une création : en ranger une autre libère l'ancienne.
- *(étape 2)* Champ `remixOf` (au plus 2 identifiants de `Creation`) : la validation refuse tout ce qui n'est pas un ObjectId (dont les opérateurs MongoDB) et retire les doublons ; `POST` vérifie que les créations d'origine appartiennent à l'utilisateur connecté (sinon `400`).
- *(étape 3)* Routes du hub dans `routes/hub.js` : `GET /api/hub/creations?q=&limit=` (créations publiques, plus récentes d'abord, `populate` du seul nom de l'auteur) et `GET /api/hub/creations/:id` (404 si la création n'est pas publique). Le texte cherché est **échappé** avant d'être utilisé dans `$regex` : impossible d'envoyer une expression régulière coûteuse ou un opérateur MongoDB (`?q[$ne]=` est refusé avec 400). Index `{ visibility, createdAt }` pour la liste du hub. Un mix peut désormais citer une création publique d'un autre utilisateur.
- *(étape 5)* Paramètre `before` sur `GET /api/hub/creations` et `GET /api/friends/activity` (validé par `parseHubQuery`, appliqué par `withBefore`).
- Limite du corps JSON relevée à 1 Mo.
- **`API_CONTRACT.md`** mis à jour (méthode, URL, authentification, paramètres, corps, réponses, erreurs).

## 4. Tests

### Backend — `npm test` (dans `backend/`) : **43 / 43**

7 tests existants + 21 nouveaux (`test/creations.test.js`, dont 2 pour l'étape 2 : validation de `remixOf` et schéma ; 6 pour l'étape 3 : visibilités, paramètres de recherche dont `q` objet ou tableau, échappement de la recherche, forme publiée dans le hub sans pad ni e-mail, 400 sur visibilité ou `limit` invalides, 404 sur identifiant invalide ; les 3 nouvelles routes exigent un JWT).

*(étape 4)* `test/friends.test.js` (8) : e-mail d'invitation normalisé, e-mails absents/invalides/injectés refusés, vue d'une relation (sens, pas d'e-mail), tri amis / reçues / envoyées, schéma (statut par défaut et contrôlé, `otherUserId`, index unique), 401 sur les 5 routes, 400 sur e-mail invalide, 404 sur identifiant invalide. : validation (nettoyage, tri, champs ignorés, titre/durée/effet obligatoires, événements invalides, limite d'événements, miniature, pads), schéma Mongoose (valeurs par défaut, relation `User`, énumérations), HTTP sans base (401 sur les 6 routes, 400 sur corps invalide, 404 sur identifiant invalide, 400 sur pad/titre invalides).

*(étape 5)* `test/integration.test.js` (6), sur la base MongoDB en mémoire :

- pads : un pad ne contient qu'une création ; un autre compte ne voit, ne supprime ni ne publie les créations d'autrui (404) ;
- hub : seules les créations publiques, recherche, plus récentes d'abord, pas de pad ni d'e-mail, pagination avec `before` ;
- amis, parcours complet entre deux comptes : rien de visible avant l'amitié (ni activité, ni lecture, ni remix), invitation avec un e-mail en majuscules, doublon (409) et auto-invitation (400) refusés, seul le destinataire accepte, création « amis » visible et remixable mais pas la privée, **arrêt du partage** en repassant en privée, partage rétabli puis **retrait de l'ami** ;
- invitations croisées acceptées d'office, refus, annulation, relation d'un tiers non supprimable, adresse inconnue (404) ;
- activité paginée, publiques et « amis » seulement, `before` invalide (400) ;
- suppression de compte : créations et relations supprimées, plus rien chez l'ancien ami.

*(mixeur)* + 1 test : un WAV envoyé se relit à l'identique (200, mêmes octets) puis se supprime. Il échoue sans le correctif `sendFile` (vérifié) et passe avec.

### Frontend — `npm test` (dans `frontend-starter/`) : **84 / 84**

4 tests existants + 80 nouveaux :

- `recorder.service.spec.ts` (6) : rien n'est enregistré avant `start()`, horodatage et durée des notes, fermeture des notes encore enfoncées, tri chronologique, limite de 10 min, durée minimale de 1 ms.
- `performance-player.service.spec.ts` (4) : effet de départ, événements rejoués à leur instant, `stop()`, une nouvelle lecture remplace la précédente.
- `creation.service.spec.ts` (6) : routes, méthodes et corps HTTP, dont *(étape 3)* `setVisibility()` et `hub()` avec `?q=`.
- `immersive-mode.service.spec.ts` (5) : activé par défaut, retour après inactivité, délai relancé à chaque touche, Échap, interrupteur OFF mémorisé.
- *(étape 2)* `mix-performances.spec.ts` (6) : ordre chronologique, décalage de B et ajout de son effet de départ, priorité de A à instant égal, A et B non modifiées, décalage négatif ramené à 0, limites de l'API ; *(addition, 9 au total)* B à la suite de A (durées additionnées, effet de B à la fin de A), pause entre les deux, A et B intactes et durée maximale respectée.
- *(étape 2)* `creation-mixer.spec.ts` (6) : pas de mix sans A et B, calcul avec décalage, décalage négatif refusé, écoute/arrêt de l'aperçu, envoi du mix avec `remixOf` et titre, présélection de A (étape 3) ; *(addition, 8 au total)* mode « À la suite » avec pause, écoute de l'addition et bouton « Garder le mix en addition » (titre « P1 + P2 »).
- *(étape 3)* `hub-page.spec.ts` (7) : liste récente au chargement, recherche après la pause de frappe (une seule requête), réponse en retard ignorée, « par toi », remix enregistré sans pad avec `remixOf` ; *(étape 4)* onglet Amis chargé une seule fois et affiché à la place du public, erreur d'activité ; *(étape 5, 12 au total)* « Voir plus » (requête avec `before`, ajout, double clic ignoré, fin de liste), page ignorée après une nouvelle recherche, erreur sans perte de la liste, « Voir plus » de l'activité, onglets au clavier (flèches, Début, Fin, focus).
- *(étape 4)* `friend.service.spec.ts` (3) : routes et méthodes HTTP des amis, dont *(étape 5)* `activity(before)`.
- *(étape 4)* `friends-panel.spec.ts` (7) : chargement, e-mail invalide non envoyé, invitation croisée acceptée, acceptation triée par nom, refus/annulation sans confirmation, retrait d'un ami avec confirmation, message d'erreur de l'API.
- *(étape 4)* `visibility.spec.ts` (2) : cycle privée → amis → publique → privée, icônes distinctes.
- *(mixeur)* `track-mix.spec.ts` (9) : bande coupée et gains bornés, crossfader (extrémités, puissance constante au centre), filtre (passe-bas/passe-haut), ligne de temps (départ, entrée, vitesse), durée du mix, fondus (réduits s'ils dépassent la piste), enchaînement, choix de la qualité d'export sous 24 Mo, encodeur WAV (en-tête, entrelacement, écrêtage).
- *(mixeur)* `track-mixer-page.spec.ts` (9) : toutes les pages de musiques chargées, décodage des deux pistes avec durée et titre proposé, décodage obsolète ignoré, musique illisible, « retirer les basses » et crossfader appliqués en direct, bornes des réglages, enchaîner/superposer, écoute/arrêt, enregistrement en WAV avec progression, refus sans pistes ou sans titre, erreur de calcul.

### Build et vérification manuelle

- `npm run build` : réussi ; Butterchurn (≈ 35 Ko compressés) et ses presets (≈ 77 Ko compressés) sont dans des *chunks* chargés à la demande.
- Navigateur (compte de démonstration, backend sur MongoDB Atlas) :
  - visualiseur prêt avec 100 effets ;
  - enregistrement de 3 notes → 6 événements, miniature capturée ;
  - `POST /api/creations` → **201**, pad 1 rempli ;
  - relecture du pad (effets enchaînés, retour à l'état normal à la fin) ;
  - rechargement de la page : création et miniature toujours présentes ;
  - pleine page : une touche → le shader couvre toute la fenêtre (rendu redimensionné), retour après 3 s, Échap, interrupteur OFF respecté et mémorisé.
  - *(étape 2)* mix de deux créations avec B décalé d'1 s → 15 événements ; l'écoute enchaîne les effets des deux ; « Garder ce mix » → titre « Mix … + … », miniature, `POST` → **201** avec `remixOf` de 2 identifiants, pad 3 marqué 🔀 ;
  - `POST` avec une création d'origine inconnue → **400** « Création d'origine du mix inconnue » ;
  - affichage mobile : le panneau ne déborde pas ;
  - *(étape 3)* bouton 🔒 → 🌍 : la création apparaît dans `/hub` (« Récemment ajoutées », « par toi ») ; recherche `mont` et `MONTÉE` → 1 résultat, `.*` → 0 (texte cherché tel quel) ; ▶ rejoue la création dans le visualiseur du hub ; « Remixer » → A présélectionnée, mix enregistré (pas de pad, `remixOf` de 2, miniature) ;
  - API du hub : création privée → **404**, création publique → **200** sans `slot` ni e-mail ;
  - *(étape 4)* onglet Amis : panneau et fil d'activité vides affichés ; e-mail invalide → message sous le champ ; s'inviter soi-même → « Tu ne peux pas t'inviter toi-même » ; adresse inconnue → « Aucun utilisateur avec cette adresse e-mail » ;
  - *(étape 4)* bouton de visibilité : 🔒 → 👥 (`friends`, absente du hub public) → 🌍 (`public`, présente) → 🔒 (`private`, absente), avec le message correspondant ;
  - *(étape 4)* bug trouvé et corrigé : le formulaire d'invitation n'était pas relié à un `FormGroup`, et l'envoi rechargeait la page.
  - Le parcours complet entre deux comptes n'a pas été fait à la main (il aurait fallu créer un second compte dans la base Atlas partagée) : il est couvert par les tests d'intégration de l'étape 5, sur une base en mémoire.
  - *(mixeur)* le compte de démonstration n'ayant pas de musique, deux sons de test de 4 s ont été générés et envoyés (A : basse 60 Hz + aigu 2 kHz ; B : La 440 Hz), **puis supprimés avec le mix** à la fin (fichiers compris). Choix des deux pistes → décodage, « Durée : 0:04 », titre « Mix … + … » ; « Retirer les basses » sur A ; B entrée à 2 s → « Durée du mix : 0:06 » ; écoute : compteur qui avance, crossfader en direct, arrêt automatique à la fin ; « Enregistrer » → message de succès. **Analyse du fichier enregistré** (relu depuis l'API) : WAV 44,1 kHz de 6 s ; de 0 à 2 s, 60 Hz à 0,001 (basses retirées : −40 dB) et 2 kHz à 0,091 (= 0,3 × 0,31, crossfader vers B) ; de 4 à 6 s, 440 Hz à 0,285 (= 0,3 × 0,95). Le mix correspond exactement aux réglages.
  - *(étape 5)* `/hub` : `→` sur l'onglet Public sélectionne Amis et y place le focus (`tabindex` 0/-1 échangés) ; interrupteur pleine page absent du hub, toujours présent sur la page des musiques ; `aria-busy="false"` une fois chargé. « Voir plus » n'apparaît pas avec les quelques créations de démonstration (moins de 24) : son fonctionnement est vérifié par les tests.

## 5. Environnement et points d'attention

- Angular 22 exige **Node.js ≥ 22.22.3** : Node a été mis à jour en 22.23.5.
- `backend/.env` a été créé localement (ignoré par Git).
- ⚠️ `backend/atlas-credentials.env` contient le mot de passe Atlas et **est versionné dans Git** alors qu'il ne devrait pas l'être : il faut changer ce mot de passe dans Atlas et retirer le fichier du dépôt (`git rm --cached`).
- `npm audit` (backend) signale des vulnérabilités dans des dépendances **déjà présentes avant ce projet** (`body-parser`, `mongoose`, `multer`, `proxy-addr`, `qs`), pas dans `mongodb-memory-server` ajouté à l'étape 5. Non corrigées ici : `npm audit fix` peut changer des versions et doit être testé à part.
- `mongodb-memory-server` télécharge une fois un binaire MongoDB (mis en cache) au premier `npm test`.

## 6. Bilan

Les 5 étapes prévues sont réalisées : performances enregistrables dans 8 pads, mix par superposition, hub public avec recherche et remix, amis avec partage et arrêt du partage, pagination et accessibilité. En bonus, un mixeur de deux musiques (égaliseur avec retrait des basses, filtre, vitesse, fondus, crossfader, enregistrement en WAV). Backend **43 / 43**, frontend **84 / 84**, build réussi.

Pistes possibles : likes ou commentaires sur le hub, notifications d'invitation, recherche par auteur, mise à jour des dépendances signalées par `npm audit`, et retrait de `atlas-credentials.env` du dépôt.
