# Projet - Guitar Practice Cloud

## Démo vidéo

[![Démo vidéo de Guitar Practice Cloud (10 min)](docs/demo-thumbnail.jpg)](https://youtu.be/frnGcOejhXE)

Vidéo YouTube présentant le site et toutes les fonctionnalités en 10 minutes (la partie d'Andhy puis la mienne) :
https://youtu.be/frnGcOejhXE

### Participants :
- Leong Andhy
- Fouilloud Valentin

### Objectifs

Le projet part du prototype *Guitar Practice Cloud* donné en TP : une application web où on peut se créer un compte, importer ses backing tracks (des musiques pour s'entraîner à la guitare) et les écouter. Les trois TP nous ont fait construire la base (Angular côté front, Express + MongoDB côté back, les uploads, l'authentification, les tests) en travaillant avec un assistant IA, et ensuite on avait un mini-projet libre pour aller plus loin.

On voulait que ce soit un vrai site de musique qu'on aurait envie d'utiliser, pas juste une liste de fichiers. Du coup Andhy s'est occupé de tout ce qui est bibliothèque et lecteur, et moi je suis parti sur le côté créatif : un piano qui pilote un visualiseur, des créations qu'on enregistre, qu'on mixe et qu'on partage avec ses amis.

## Fonctionnalités

### La bibliothèque de backing tracks
- On importe un morceau en lui donnant un titre, on choisit le fichier audio (MP3, WAV, OGG, jusqu'à 25 Mo) et on peut ajouter une pochette. Une barre de progression montre où en est l'envoi.
- On peut aussi glisser-déposer plusieurs fichiers d'un coup dans la zone d'import.
- Chaque piste a son menu : lire ensuite, ajouter à la file d'attente, renommer, changer ou retirer la pochette, supprimer.
- Une barre de recherche, des filtres, le tri et une pagination pour ne pas se perdre quand on a beaucoup de morceaux.
- Les favoris pour garder ses pistes préférées sous la main.

### Le lecteur
- Le mini-lecteur reste en bas de l'écran sur toutes les pages, et la barre espace met en pause.
- La file d'attente : le morceau en cours et ceux qui vont suivre, qu'on peut réorganiser.
- Le lecteur en grand avec la pochette en fond, la lecture en boucle, l'aléatoire, la lecture d'un album entier.
- La vitesse de lecture de 0,25 à 2 fois plus vite, c'est le truc le plus utile pour travailler un passage à la guitare.
- L'enchaînement automatique avec un fondu enchaîné réglable entre deux morceaux.
- La page « Récents » qui garde l'historique de ce qu'on a écouté (et qu'on peut effacer).

### Le piano et le visualiseur
- Un visualiseur Butterchurn (c'est le portage web du visualiseur Milkdrop de Winamp, les effets sont des shaders qui tournent sur la carte graphique), on choisit l'effet dans une liste ou on en tire un au hasard.
- Un piano jouable à la souris ou au clavier de l'ordi. Chaque note fait réagir le visualiseur et peut changer d'effet, et quand on joue le visualiseur peut passer en plein écran.
- On enregistre ce qu'on joue et ça devient une « création », rangée dans un des 8 pads (comme un sampler), avec une miniature. Un clic sur le pad la rejoue.

### Le mixeur de créations
- On prend deux créations et soit on les superpose (elles jouent en même temps, avec un décalage réglable), soit on les met à la suite : par exemple Pirates des Caraïbes en deux parties, P1 puis P2, et on obtient le morceau entier.
- Le bouton « Garder le mix » l'enregistre comme une nouvelle création.

### Le mixeur de musiques
- On choisit deux pistes de la bibliothèque, la A et la B. Pour chacune il y a un égaliseur (basses, médiums, aigus), un bouton pour couper les basses, un filtre, le volume, la vitesse, le point de départ et les fondus.
- Un crossfader pour doser le mélange entre les deux, comme sur une table de DJ.
- Le mix s'enregistre dans la bibliothèque comme n'importe quelle autre musique.

### Le hub et les amis
- Chaque création peut être privée, visible par les amis ou publique.
- Le hub public montre les créations récemment ajoutées, avec une recherche, et on peut remixer celle de quelqu'un d'autre pour en faire sa propre version.
- On envoie une invitation par e-mail, on accepte ou on refuse celles qu'on reçoit, et on voit l'activité de ses amis. Repasser une création en privée arrête le partage.

### Le compte
- Inscription et connexion (le site prévient si le mot de passe fait moins de 8 caractères ou si les deux ne correspondent pas).
- Sur le profil on modifie ses infos et son mot de passe, et il y a une zone pour supprimer son compte.

## Descriptif du repository

Le projet est séparé en deux dossiers, `backend/` et `frontend-starter/`.

Côté backend (`backend/src/`) :
- app.js c'est le coeur de l'API, il contient les routes de base (comptes, pistes, upload des fichiers audio et des pochettes avec Multer) et branche toutes les autres routes.
- server.js lance le serveur, se connecte à MongoDB et crée le compte de démo.
- models/ contient les schémas Mongoose : User, Track, Creation, Friendship et PlayHistory.
- routes/ ce sont les routes ajoutées pour le mini-projet : creations.js, hub.js, friends.js et history.js.
- validation/ vérifie ce qui arrive dans les requêtes avant de toucher à la base.

Côté frontend (`frontend-starter/src/app/`) :
- components/ contient toutes les pages et les morceaux d'interface : tracks-page (la bibliothèque), now-playing (le lecteur en grand), mini-player, queue-panel (la file d'attente), history-page, profile-page, login-page et register-page, piano, butterchurn-visualizer, creation-pads, creation-mixer, track-mixer-page (le mixeur de musiques), hub-page et friends-panel.
- shared/services/ c'est là qu'il y a toute la logique : player.service.ts pour la lecture, recorder.service.ts qui enregistre ce qu'on joue au piano, performance-player.service.ts qui rejoue une création, track-mixer.service.ts pour le mixeur de musiques avec la Web Audio API, et un service par ressource de l'API (pistes, créations, amis, historique, authentification).
- shared/utils/ ce sont des fonctions pures et testées : mix-performances.ts pour mélanger ou enchaîner deux créations, track-mix.ts pour les calculs du mixeur (égaliseur, crossfader, fondus, export WAV).

Nota Bene : une création n'est pas une vidéo mais un petit fichier JSON avec l'effet de départ et la liste des notes jouées avec leur temps. Ça pèse quelques Ko au lieu de plusieurs Mo, et comme Butterchurn la rejoue en direct, on peut la mixer avec une autre.

### Rapport de conception

On a d'abord fait les trois TP ensemble, qui nous ont donné la base : la liste des pistes avec des signals, l'upload avec la progression, la pagination, la gestion des erreurs, puis les tests unitaires front et back. Pour le mini-projet on avait le choix du sujet, et on a voulu se répartir deux parties qui se complètent au lieu de toucher aux mêmes fichiers.

Andhy est resté sur la partie « écoute » et l'a poussée beaucoup plus loin que le TP (file d'attente, lecteur en grand, fondu enchaîné, historique...). Moi je voulais quelque chose de plus visuel, donc je suis parti sur le visualiseur Butterchurn piloté par un piano. Je l'ai découpé en étapes :
1. Le visualiseur, le piano, l'enregistrement et les 8 pads.
2. Le mix de deux créations.
3. Le hub public avec la recherche et le remix.
4. Les amis et le partage.
5. Les finitions : tests de bout en bout, pagination, accessibilité.

Le mixeur de musiques et le mode « à la suite » du mixeur de créations sont arrivés après, en bonus.

Tout le détail de la partie mini-projet est dans [REPORT.md](REPORT.md).

### Spécificités Techniques

Outils :
- Angular 22 (composants standalone, signals) pour le front
- Node.js 22, Express 5 et Mongoose 9 pour le back
- MongoDB Atlas pour la base de données
- Butterchurn pour le visualiseur et la Web Audio API pour le son
- Vitest pour les tests du front, node --test et mongodb-memory-server pour ceux du back
- VS Code et Git
- OBS pour enregistrer la vidéo de démo

Sites :
- https://angular.dev/ (pour la doc d'Angular)
- https://expressjs.com/ et https://mongoosejs.com/ (pour le back)
- https://github.com/jberg/butterchurn (pour le visualiseur et ses presets)
- https://developer.mozilla.org/fr/docs/Web/API/Web_Audio_API (pour tout ce qui est son)

### Aide de l'IA

Le cours portait justement sur le travail avec un assistant IA, donc on l'a utilisé tout le long : pour comprendre les consignes des TP, écrire et corriger le code, écrire les tests et trouver des bugs. Pour le mini-projet j'ai travaillé avec Claude Code : on discutait d'abord de ce qu'on voulait faire (les fonctionnalités, le format d'une création, le découpage en étapes) et ensuite on avançait étape par étape en vérifiant à chaque fois avec les tests. Les fichiers `backend/AGENTS.md`, `CLAUDE.md` et `GEMINI.md` donnent les règles à suivre aux assistants pour le backend.

## Partie Personnelle

### Répartition du travail dans le groupe

Andhy :
- Les TP : la liste des pistes, l'upload avec la progression, les pochettes, la recherche, les filtres, la pagination, la déconnexion, les tests unitaires
- La bibliothèque et le lecteur : renommer, favoris, boucle, aléatoire, lecture d'un album, vitesse, pause à la barre espace, file d'attente, lecteur en grand avec la pochette, fondu enchaîné, historique, import en glisser-déposer
- Une bonne partie du CSS pour avoir un site plus minimaliste

Valentin :
- Le visualiseur Butterchurn, le piano, l'enregistrement des créations et les pads
- Le mixeur de créations (superposition et à la suite)
- Le hub public, le remix et les amis
- Le mixeur de musiques
- Les tests de bout en bout et le montage de la vidéo

### Répartition en pourcentage de travail
Répartition égale, on a chacun fait une moitié du site et les deux parties sont trop différentes pour les comparer.

### Difficultés rencontrées
Le bug qui nous a fait perdre le plus de temps c'est un 404 sur les fichiers audio : l'upload marchait, mais impossible de relire la musique. En fait le chemin du dossier du projet sur l'ordi contenait des points (`.....MASTER`) et Express refuse par défaut d'envoyer un fichier dont le chemin contient un dossier qui commence par un point. On a corrigé ça en donnant le dossier des uploads comme racine à `res.sendFile`, et on a ajouté un test pour que ça ne revienne pas.

L'autre difficulté c'était de travailler à deux en même temps sur le même site. On a chacun travaillé sur notre branche puis on a fusionné, et c'est pour ça qu'on s'est réparti des parties bien séparées dès le début.

### Pourquoi ce projet et pas un autre ?
Parce qu'on aime la musique, tout simplement. Un site pour s'entraîner sur des backing tracks c'est déjà utile, mais pouvoir jouer du piano, voir ce qu'on joue s'afficher en visuel, enregistrer des morceaux, les mixer et les envoyer à ses potes, c'est ce qui le rend fun. On a voulu faire le site qu'on aurait envie d'utiliser nous-mêmes.

## Comment lancer le projet ?

### Cloner le projet
~~~
git clone https://github.com/andhy-leong/ProgrammationWebMIAGE.git
~~~

### Prérequis
- Node.js 22 ou plus récent
- Un compte MongoDB Atlas (voir [ATLAS_SETUP.md](ATLAS_SETUP.md) pour créer la base)

### Lancer le backend
Créer un fichier `.env` dans le dossier `backend` (attention, le nom commence bien par un point) et mettre dedans votre URI MongoDB Atlas et un secret JWT :
~~~
MONGODB_URI=mongodb+srv://...
JWT_SECRET=une-longue-phrase-secrete
~~~

Ne jamais publier ce fichier. Ensuite :

~~~
cd backend
npm install
npm start
~~~

Le backend tourne sur http://localhost:3000.

### Lancer le frontend
Dans un autre terminal :
~~~
cd frontend-starter
npm install
npm start
~~~

Ouvrir http://localhost:4200. Le compte de démo c'est `demo@example.com` / `Demo1234!`.

### Lancer les tests
~~~
cd backend
npm test
~~~

~~~
cd frontend-starter
npm test
~~~

## Documents du cours
- [SUJET_ETUDIANT_TP1.md](SUJET_ETUDIANT_TP1.md), [SUJET_ETUDIANT_TP2.md](SUJET_ETUDIANT_TP2.md) et [SUJET_ETUDIANT_TP3.md](SUJET_ETUDIANT_TP3.md) : les sujets des trois TP
- [API_CONTRACT.md](API_CONTRACT.md) : toutes les routes de l'API et les formats échangés
- [REPORT.md](REPORT.md) : le rapport du mini-projet
- [RAPPORT_IA_MODELE.md](RAPPORT_IA_MODELE.md) et [CONSEILS_POUR_UTIISER_ASSISTANT_AI.md](CONSEILS_POUR_UTIISER_ASSISTANT_AI.md) : le modèle de compte rendu et les conseils pour bien utiliser un assistant IA
