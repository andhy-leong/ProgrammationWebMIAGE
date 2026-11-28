# Contrat HTTP - TP1

Base : `/api`. Sauf inscription et connexion, envoyer `Authorization: Bearer <token>`.

Le contrat HTTP ne dépend pas du choix de persistance : le backend fourni utilise Mongoose et MongoDB. MongoDB conserve les utilisateurs et métadonnées ; les octets des fichiers audio restent sur le disque du serveur.

| Méthode | Route | Requête | Réponse principale |
|---|---|---|---|
| GET | `/health` | - | `{ "status": "ok" }` |
| POST | `/auth/register` | `{name,email,password}` | `201 {token,user}` |
| POST | `/auth/login` | `{email,password}` | `200 {token,user}` |
| GET | `/users/me` | JWT | `200 User` |
| PUT | `/users/me` | `{name}` + JWT | `200 User` |
| PUT | `/users/me/password` | `{currentPassword,newPassword}` + JWT | `200 {message}` |
| DELETE | `/users/me` | JWT | `200 {message}` |
| GET | `/tracks?page=1&limit=5` | JWT | `Page<Track>` |
| POST | `/tracks` | multipart : `audio`, `title` | `201 Track` |
| GET | `/tracks/:id/audio` | JWT | flux audio |
| PUT | `/tracks/:id` | `{title}` + JWT | `200 Track` |
| GET | `/tracks/favorites` | JWT | `200 Track[]` |
| PUT | `/tracks/:id/favorite` | `{isFavorite}` + JWT | `200 Track` |
| DELETE | `/tracks/:id` | JWT | `204` (bonus) |
| GET | `/creations` | JWT | `200 Creation[]` |
| POST | `/creations` | `{title,durationMs,initialPreset,events,thumbnail?,slot?,remixOf?}` + JWT | `201 Creation` |
| GET | `/creations/:id` | JWT | `200 Creation` |
| PUT | `/creations/:id` | `{title}` + JWT | `200 Creation` |
| PUT | `/creations/:id/slot` | `{slot}` + JWT | `200 Creation` |
| PUT | `/creations/:id/visibility` | `{visibility}` + JWT | `200 Creation` |
| DELETE | `/creations/:id` | JWT | `204` |
| GET | `/hub/creations?q=&limit=24` | JWT | `200 HubCreation[]` |
| GET | `/hub/creations/:id` | JWT | `200 HubCreation` |

### `PUT /tracks/:id` - renommer une piste

- **Authentification** : JWT obligatoire (`Authorization: Bearer <token>`). Seul le propriétaire de la piste peut la renommer.
- **Paramètre d'URL** : `id`, l'identifiant de la piste.
- **Corps JSON** : `{ "title": "Nouveau titre" }`. Les espaces au début et à la fin sont supprimés.
- **Réponse** : `200 Track` (la piste avec son nouveau titre).
- **Erreurs** : `400` si `title` est absent ou vide, `401` si le token est absent ou invalide, `404` si la piste n'existe pas ou appartient à un autre utilisateur.

### `GET /tracks/favorites` - lister les favoris

- **Authentification** : JWT obligatoire.
- **Paramètres** : aucun (pas de pagination).
- **Réponse** : `200 Track[]`, toutes les pistes de l'utilisateur dont `isFavorite` vaut `true`, des plus récentes aux plus anciennes.
- **Erreurs** : `401` si le token est absent ou invalide.

### `PUT /tracks/:id/favorite` - ajouter ou retirer des favoris

- **Authentification** : JWT obligatoire. Seul le propriétaire de la piste peut la modifier.
- **Paramètre d'URL** : `id`, l'identifiant de la piste.
- **Corps JSON** : `{ "isFavorite": true }` pour ajouter, `{ "isFavorite": false }` pour retirer.
- **Réponse** : `200 Track` (la piste mise à jour).
- **Erreurs** : `400` si `isFavorite` n'est pas un booléen, `401` si le token est absent ou invalide, `404` si la piste n'existe pas ou appartient à un autre utilisateur.

Chaque `Track` contient maintenant le champ `isFavorite` (booléen, `false` par défaut).

`Page<Track>` contient `items`, `page`, `limit`, `total` et `pages`. Formats acceptés : MP3, WAV, OGG et M4A, 25 Mo maximum.

Erreurs courantes : `400` validation, `401` authentification, `404` ressource, `409` email déjà utilisé.

## Créations Butterchurn (mini-projet, étapes 1 à 3)

Une **création** est une performance enregistrée sur la page des pistes : l'effet Butterchurn de départ, puis la liste horodatée des notes jouées au piano et des changements d'effet. Le navigateur la rejoue en direct ; aucun fichier n'est stocké. Toutes les routes exigent `Authorization: Bearer <token>` et ne donnent accès qu'aux créations de l'utilisateur connecté (une création d'un autre utilisateur répond `404`).

`Creation` :

```json
{
  "id": "665f…",
  "ownerId": "665a…",
  "title": "Ma perf",
  "visibility": "private",
  "slot": 2,
  "durationMs": 4000,
  "initialPreset": "Flexi - mindblob",
  "events": [
    { "t": 200, "type": "note", "note": "La4", "frequency": 440, "durationMs": 300 },
    { "t": 1500, "type": "preset", "preset": "Geiss - Reaction Diffusion 2" }
  ],
  "thumbnail": "data:image/jpeg;base64,…",
  "remixOf": [],
  "createdAt": "2026-11-28T10:00:00.000Z",
  "updatedAt": "2026-11-28T10:00:00.000Z"
}
```

- `t` : instant de l'événement en millisecondes depuis le début (0 ≤ t ≤ `durationMs`).
- `slot` : emplacement (pad) de 0 à 7, ou `null`. Un pad contient au plus une création : en ranger une autre dans le même pad libère l'ancienne (elle reste dans la liste, avec `slot: null`).
- `visibility` : `"private"` à la création, puis modifiable avec `PUT /creations/:id/visibility`. `public` = visible par tous les utilisateurs connectés dans le hub ; `friends` est réservé au partage entre amis (étape 4) et, d'ici là, se comporte comme `private`.
- `thumbnail` : capture JPEG du visualiseur en data URL, ou `null`.
- `remixOf` : pour un **mix** (superposition de deux créations, calculée dans le navigateur), identifiants des créations d'origine ; `[]` pour une création enregistrée au piano. Supprimer une création d'origine ne supprime pas le mix.

### `GET /creations` - lister mes créations

- **Authentification** : JWT obligatoire.
- **Paramètres** : aucun. Au plus 100 créations, des plus récentes aux plus anciennes.
- **Réponse** : `200 Creation[]`.
- **Erreurs** : `401` si le token est absent ou invalide.

### `POST /creations` - enregistrer une création

- **Authentification** : JWT obligatoire. Le propriétaire est toujours l'utilisateur du token (un `ownerId` envoyé est ignoré).
- **Corps JSON** : `{ "title", "durationMs", "initialPreset", "events", "thumbnail"?, "slot"?, "remixOf"? }`.
  - `title` : obligatoire, 80 caractères maximum (espaces de début et de fin supprimés).
  - `durationMs` : nombre, 0 < durée ≤ 600000 (10 minutes).
  - `initialPreset` : nom d'effet Butterchurn, obligatoire (200 caractères maximum).
  - `events` : liste de 5000 événements maximum ; `note` exige `note`, `frequency` (20 à 20000 Hz) et `durationMs` ; `preset` exige `preset`. Les événements sont stockés triés par `t`.
  - `thumbnail` : `null` ou data URL `data:image/jpeg;base64,…` de 80 000 caractères maximum.
  - `slot` : `null` (par défaut) ou entier de 0 à 7.
  - `remixOf` : `[]` (par défaut) ou liste d'au plus 2 identifiants de créations **de l'utilisateur connecté ou publiques** (doublons supprimés).
- **Réponse** : `201 Creation`.
- **Erreurs** : `400` si un champ est invalide (message explicite) ou si une création de `remixOf` est inconnue, ou appartient à un autre utilisateur sans être publique, `401` si le token est absent ou invalide, `413` si le corps dépasse 1 Mo.

### `GET /creations/:id` - lire une création

- **Authentification** : JWT obligatoire.
- **Paramètre d'URL** : `id`, identifiant de la création.
- **Réponse** : `200 Creation`.
- **Erreurs** : `401`, `404` si l'identifiant est invalide, inconnu ou appartient à un autre utilisateur.

### `PUT /creations/:id` - renommer une création

- **Authentification** : JWT obligatoire, propriétaire uniquement.
- **Corps JSON** : `{ "title": "Nouveau titre" }` (obligatoire, 80 caractères maximum).
- **Réponse** : `200 Creation`.
- **Erreurs** : `400` titre invalide, `401`, `404`.

### `PUT /creations/:id/slot` - ranger une création dans un pad

- **Authentification** : JWT obligatoire, propriétaire uniquement.
- **Corps JSON** : `{ "slot": 3 }` pour ranger dans le pad 3, `{ "slot": null }` pour retirer du pad.
- **Réponse** : `200 Creation`. La création qui occupait déjà ce pad passe à `slot: null`.
- **Erreurs** : `400` si `slot` est absent ou n'est ni un entier de 0 à 7 ni `null`, `401`, `404`.

### `PUT /creations/:id/visibility` - publier ou dépublier une création

- **Authentification** : JWT obligatoire, propriétaire uniquement.
- **Corps JSON** : `{ "visibility": "public" }` (valeurs : `private`, `friends`, `public`).
- **Réponse** : `200 Creation`.
- **Erreurs** : `400` si `visibility` n'est pas une des trois valeurs, `401`, `404`.

### `DELETE /creations/:id` - supprimer une création

- **Authentification** : JWT obligatoire, propriétaire uniquement.
- **Réponse** : `204` sans corps.
- **Erreurs** : `401`, `404`.

## Hub public (mini-projet, étape 3)

Le hub montre les créations dont `visibility` vaut `public`, quel que soit leur propriétaire. Il est réservé aux utilisateurs connectés.

`HubCreation` : un `Creation` **sans** `slot` (le rangement en pad est personnel), avec le nom du propriétaire. L'e-mail du propriétaire n'est jamais renvoyé.

```json
{
  "id": "665f…",
  "ownerId": "665a…",
  "ownerName": "Demo",
  "title": "Ma perf",
  "visibility": "public",
  "durationMs": 4000,
  "initialPreset": "Flexi - mindblob",
  "events": [],
  "thumbnail": "data:image/jpeg;base64,…",
  "remixOf": [],
  "createdAt": "2026-11-28T10:00:00.000Z",
  "updatedAt": "2026-11-28T10:00:00.000Z"
}
```

### `GET /hub/creations` - créations publiques récentes et recherche

- **Authentification** : JWT obligatoire.
- **Paramètres de requête** :
  - `q` (optionnel) : texte cherché dans le titre, sans tenir compte des majuscules, 100 caractères maximum. Le texte est cherché tel quel (les caractères spéciaux n'ont pas de sens particulier).
  - `limit` (optionnel) : entier de 1 à 50, 24 par défaut.
- **Réponse** : `200 HubCreation[]`, des plus récentes aux plus anciennes.
- **Erreurs** : `400` si `q` ou `limit` est invalide, `401`.

### `GET /hub/creations/:id` - lire une création publique

- **Authentification** : JWT obligatoire.
- **Paramètre d'URL** : `id`, identifiant de la création.
- **Réponse** : `200 HubCreation`.
- **Erreurs** : `401`, `404` « Création publique inconnue » si l'identifiant est invalide, inconnu ou si la création n'est pas publique.
