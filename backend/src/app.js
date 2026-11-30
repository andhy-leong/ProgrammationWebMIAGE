import express from "express";
import cors from "cors";
import multer from "multer";
import jwt from "jsonwebtoken";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { User } from "./models/User.js";
import { Track } from "./models/Track.js";
import { Creation } from "./models/Creation.js";
import { Friendship } from "./models/Friendship.js";
import { PlayHistory } from "./models/PlayHistory.js";
import { registerCreationRoutes } from "./routes/creations.js";
import { registerHubRoutes } from "./routes/hub.js";
import { registerFriendRoutes } from "./routes/friends.js";
import { registerHistoryRoutes } from "./routes/history.js";
import { fixFileNameEncoding } from "./utils/file-name.js";

// Les fichiers audio restent sur le disque du serveur dans ce TP.
// MongoDB ne conserve que leurs métadonnées : titre, nom, taille, etc.
const UPLOADS = path.resolve("data/uploads");

try {
  // mkdirSync est utilisé au démarrage : l'application doit disposer de ce
  // dossier avant de pouvoir accepter le premier upload.
  fs.mkdirSync(UPLOADS, { recursive: true });
  console.log(`[startup] Dossier des uploads prêt : ${UPLOADS}`);
} catch (error) {
  console.error("[startup] Impossible de créer le dossier des uploads", error);
  throw error;
}

// Ce secret reste côté serveur. Il ne doit jamais être copié dans Angular.
const SECRET = process.env.JWT_SECRET || "tp1-development-secret";

// La taille maximale d'un fichier audio est de 25 Mo. Les fichiers plus gros
// sont refusés par Multer avant d'être écrits sur le disque.
const MAX_FILE_SIZE = 25 * 1024 * 1024;

// Les types MIME autorisés correspondent aux formats demandés dans le sujet.
const allowed = new Set([
  "audio/mpeg",
  "audio/wav",
  "audio/x-wav",
  "audio/ogg",
  "audio/mp4",
  "audio/x-m4a",
]);

// Types MIME acceptés pour les images de couverture
const allowedImages = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

/**
 * Crée un jeton JWT contenant uniquement l'identité nécessaire à l'API.
 * Le mot de passe n'est jamais placé dans le token. `sub` signifie subject
 * et contient l'identifiant MongoDB de l'utilisateur.
 */
function token(user) {
  console.log(`[auth] Création d'un token pour l'utilisateur ${user.id}`);
  return jwt.sign({ sub: user.id, email: user.email }, SECRET, {
    expiresIn: "2h",
  });
}

/** Middleware Express qui protège les routes privées. */
function auth(req, res, next) {
  const raw = req.headers.authorization;
  const tokenStr = raw?.startsWith("Bearer ") ? raw.slice(7) : req.query.token;

  // Le token est transmis dans l'en-tête Authorization ou en paramètre de requête ?token= (ex: balises img)
  if (!tokenStr) {
    console.warn(`[auth] Authorization absente pour ${req.method} ${req.path}`);
    return res.status(401).json({ message: "Authentification requise" });
  }

  try {
    // jwt.verify vérifie la signature et la date d'expiration du token.
    // On ne logue jamais sa valeur, car un JWT permettrait une usurpation.
    req.auth = jwt.verify(tokenStr, SECRET);
    console.log(`[auth] Token accepté pour ${req.auth.sub}`);
    next();
  } catch (error) {
    console.error("[auth] Token invalide ou expiré", error);
    return res.status(401).json({ message: "Jeton invalide ou expiré" });
  }
}


/*
 * Multer transforme une requête HTTP multipart/form-data en données exploitables
 * par Express et traite les fichiers envoyés par un formulaire HTML.
 * Documentation officielle : https://github.com/expressjs/multer
 *
 * diskStorage indique que Multer écrit directement le fichier sur disque.
 * Chaque callback doit appeler cb(error, value) : null signifie qu'il n'y a
 * pas d'erreur. Le nom aléatoire évite les collisions entre utilisateurs.
 */
const storage = multer.diskStorage({
  destination: (_request, _file, callback) => {
    console.debug(`[multer] Destination sélectionnée : ${UPLOADS}`);
    callback(null, UPLOADS);
  },
  filename: (_request, file, callback) => {
    const filename =
      crypto.randomUUID() + path.extname(file.originalname).toLowerCase();
    console.log(`[multer] Nom de stockage généré pour ${file.originalname}`);
    callback(null, filename);
  },
});

/*
 * limits.fileSize protège le serveur contre les fichiers trop volumineux.
 * fileFilter est appelé avant l'enregistrement : accepter le fichier appelle
 * callback(null, true), le refuser transmet une vraie Error à Express.
 */
const upload = multer({
  storage,
  limits: { fileSize: MAX_FILE_SIZE },
  /*
   * Les navigateurs envoient le nom du fichier en UTF-8. Par défaut, Multer le
   * lit en latin1, ce qui casse les accents (« Sébastien » → « SÃ©bastien »).
   */
  defParamCharset: "utf8",
  fileFilter: (_request, file, callback) => {
    if (file.fieldname === "audio") {
      if (allowed.has(file.mimetype)) {
        console.log(`[multer] Type audio accepté : ${file.mimetype}`);
        return callback(null, true);
      }
      const error = new Error("Format audio non accepté");
      console.error(`[multer] Type audio refusé : ${file.mimetype}`, error);
      return callback(error);
    }

    if (file.fieldname === "cover") {
      if (allowedImages.has(file.mimetype)) {
        console.log(`[multer] Type image accepté : ${file.mimetype}`);
        return callback(null, true);
      }
      const error = new Error("Format d'image non accepté (JPEG, PNG ou WebP requis)");
      console.error(`[multer] Type image refusé : ${file.mimetype}`, error);
      return callback(error);
    }

    callback(null, true);
  },
});

/**
 * Construit l'application Express sans ouvrir de port.
 * Cette séparation permet au serveur réel et aux tests de créer la même
 * application. Le port est ouvert uniquement dans server.js.
 */
export function createApp() {
  const app = express();

  // Journaliser la fin de chaque requête permet de suivre méthode, URL,
  // statut et durée sans exposer les corps contenant des mots de passe.
  app.use((req, res, next) => {
    const startedAt = Date.now();
    res.on("finish", () => {
      console.log(
        `[http] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${Date.now() - startedAt} ms)`,
      );
    });
    next();
  });

  // CORS est nécessaire pour que le frontend Angular puisse appeler l'API.
  // C'est-à-dire que le navigateur autorise les requêtes cross-origin depuis localhost:4200.
  // Dans un vrai projet, il est recommandé de limiter les origines autorisées.
  app.use(cors());

  // Express ne gère pas nativement le JSON : ce middleware transforme le corps JSON en objet JavaScript 
  // accessible via req.body.
  // Il est placé avant les routes pour que toutes les requêtes JSON soient traitées.
  // Limite relevée à 1 Mo : une création Butterchurn contient une miniature et jusqu'à 5000 événements.
  app.use(express.json({ limit: "1mb" }));

  /** Endpoint public utilisé pour vérifier que l'API répond. */
  app.get("/api/health", (_req, res) => {
    console.log("[health] Vérification de l'API");
    res.json({ status: "ok" });
  });

  /** Requête POST pour "insertion" de donnée.
   * Inscrit un utilisateur et renvoie un token avec ses données publiques. 
   * @param {Object} req - La requête HTTP.
   * @param {Object} res - La réponse HTTP.
   * @param {Function} next - La fonction de middleware suivante.
   */
  app.post("/api/auth/register", async (req, res, next) => {
    try {
      const { name, email, password } = req.body || {};
      console.log(`[auth] Tentative d'inscription pour ${email || "email absent"}`);

      if (!name || !email || !password || password.length < 8) {
        console.warn("[auth] Inscription refusée : données invalides ou incomplètes");
        return res.status(400).json({
          message: "Nom, email et mot de passe de 8 caractères requis",
        });
      }

      // Vérifie si l'email est déjà utilisé avant de créer un nouvel utilisateur.
      if (await User.exists({ email: String(email).toLowerCase() })) {
        console.warn(`[auth] Email déjà utilisé : ${email}`);
        return res.status(409).json({ message: "Email déjà utilisé" });
      }

      // Crée l'utilisateur et le stocke dans MongoDB. Le mot de passe est haché
      // par le hook pre('validate') défini dans le schéma Mongoose.
      const user = await User.create({ name, email, password });
      console.log(`[auth] Utilisateur créé : ${user.id}`);
      res.status(201).json({ token: token(user), user: user.toPublic() });
    } catch (error) {
      console.error("[auth] Erreur pendant l'inscription", error);
      next(error);
    }
  });

  /** Vérifie les identifiants et ouvre une session JWT. Les identifiants sont envoyés dans le corps de la 
   * requête par un HTTP POST. */
  app.post("/api/auth/login", async (req, res, next) => {
    try {
        // req.body est déjà un objet JavaScript grâce au middleware express.json() placé plus haut.
        // il contient les champs email et password envoyés par le frontend Angular.
      const email = String(req.body?.email || "").toLowerCase();
      console.log(`[auth] Tentative de connexion pour ${email || "email absent"}`);

      // Sélectionne le mot de passe haché pour vérifier les identifiants.
      // User est un modèle Mongoose qui correspond au schéma défini dans models/User.js.
      // on envoie les requête à MongoDB via cet objet. Le mot de passe haché est stocké dans 
      // passwordHash, mais il n'est pas renvoyé par défaut dans les requêtes pour 
      // des raisons de sécurité.
      const user = await User.findOne({ email }).select("+passwordHash");

      if (!user || !(await user.verifyPassword(req.body?.password || ""))) {
        console.warn(`[auth] Identifiants incorrects pour ${email}`);
        return res.status(401).json({ message: "Identifiants incorrects" });
      }

      console.log(`[auth] Connexion réussie : ${user.id}`);
      res.json({ token: token(user), user: user.toPublic() });
    } catch (error) {
      console.error("[auth] Erreur pendant la connexion", error);
      next(error);
    }
  });

  /** Retourne le profil public de l'utilisateur identifié par le JWT. 
   * Les paramètres sont :
   * @param auth - Le middleware qui vérifie le JWT et ajoute req.auth. 
   * @param {Object} req - La requête HTTP.
   * @param {Object} res - La réponse HTTP.
   * @param {Function} next - La fonction de middleware suivante.
  */
  app.get("/api/users/me", auth, async (req, res, next) => {
    try {
        // req.auth.sub contient l'identifiant MongoDB de l'utilisateur 
        // extrait du JWT par le middleware auth. ici req.auth est un objet ajouté par le middleware 
        // auth à la requête, et sub est la propriété qui contient l'identifiant de l'utilisateur.
      const user = await User.findById(req.auth.sub);
      if (!user) {
        console.warn(`[user] Profil introuvable : ${req.auth.sub}`);
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }

      console.log(`[user] Profil envoyé : ${user.id}`);
      res.json(user.toPublic());
    } catch (error) {
      console.error("[user] Erreur de lecture du profil", error);
      next(error);
    }
  });

  /** Modifie uniquement le nom de l'utilisateur connecté. */
  app.put("/api/users/me", auth, async (req, res, next) => {
    try {
      const user = await User.findByIdAndUpdate(
        req.auth.sub,
        { $set: { name: req.body?.name } },
        { new: true, runValidators: true },
      );

      if (!user) {
        console.warn(`[user] Mise à jour impossible : ${req.auth.sub}`);
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }

      console.log(`[user] Nom mis à jour : ${user.id}`);
      res.json(user.toPublic());
    } catch (error) {
      console.error("[user] Erreur de mise à jour du profil", error);
      next(error);
    }
  });

  /** Modifie le mot de passe de l'utilisateur connecté. */
  app.put("/api/users/me/password", auth, async (req, res, next) => {
    try {
      const { currentPassword, newPassword } = req.body || {};

      if (!currentPassword || !newPassword) {
        return res.status(400).json({
          message: "Mot de passe actuel et nouveau mot de passe requis",
        });
      }

      if (typeof newPassword !== "string" || newPassword.length < 8) {
        return res.status(400).json({
          message: "Le nouveau mot de passe doit comporter au moins 8 caractères",
        });
      }

      const user = await User.findById(req.auth.sub).select("+passwordHash");
      if (!user) {
        console.warn(`[user] Utilisateur introuvable : ${req.auth.sub}`);
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }

      const isValid = await user.verifyPassword(currentPassword);
      if (!isValid) {
        console.warn(`[user] Mot de passe actuel incorrect pour : ${user.email}`);
        return res.status(400).json({ message: "Le mot de passe actuel est incorrect" });
      }

      user.passwordHash = await bcrypt.hash(newPassword, 10);
      await user.save();

      console.log(`[user] Mot de passe mis à jour pour ${user.id}`);
      res.json({ message: "Mot de passe modifié avec succès" });
    } catch (error) {
      console.error("[user] Erreur de mise à jour du mot de passe", error);
      next(error);
    }
  });

  /** Supprime le compte de l'utilisateur connecté et toutes ses données associées. */
  app.delete("/api/users/me", auth, async (req, res, next) => {
    try {
      const userId = req.auth.sub;
      console.log(`[user] Demande de suppression du compte : ${userId}`);

      const user = await User.findById(userId);
      if (!user) {
        console.warn(`[user] Utilisateur introuvable : ${userId}`);
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }

      // Recherche et suppression des fichiers audio liés aux pistes de l'utilisateur
      const userTracks = await Track.find({ ownerId: userId }).select("+storedName");
      for (const track of userTracks) {
        if (track.storedName) {
          const audioPath = path.join(UPLOADS, track.storedName);
          try {
            await fsPromises.unlink(audioPath);
            console.log(`[user] Fichier audio supprimé : ${audioPath}`);
          } catch (fileError) {
            console.warn(`[user] Impossible de supprimer le fichier audio : ${audioPath}`, fileError);
          }
        }
      }

      // Suppression de toutes les pistes de l'utilisateur
      await Track.deleteMany({ ownerId: userId });

      // Suppression de ses créations Butterchurn et de ses relations d'amitié
      // (sinon ses anciens amis verraient un « utilisateur inconnu »)
      const creations = await Creation.deleteMany({ ownerId: userId });
      const friendships = await Friendship.deleteMany({ $or: [{ requester: userId }, { recipient: userId }] });
      console.log(
        `[user] ${creations.deletedCount} création(s) et ${friendships.deletedCount} relation(s) d'amitié supprimées pour ${userId}`,
      );

      // Suppression de son historique d'écoute (données personnelles)
      const history = await PlayHistory.deleteMany({ userId });
      console.log(`[user] ${history.deletedCount} écoute(s) d'historique supprimée(s) pour ${userId}`);

      // Suppression de l'utilisateur
      await User.findByIdAndDelete(userId);

      console.log(`[user] Compte utilisateur supprimé avec succès : ${userId}`);
      res.json({ message: "Compte supprimé avec succès" });
    } catch (error) {
      console.error("[user] Erreur lors de la suppression du compte", error);
      next(error);
    }
  });

  /** Retourne une page des pistes appartenant exclusivement à l'utilisateur. */
  app.get("/api/tracks", auth, async (req, res, next) => {
    try {
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 5));
      const filter = { ownerId: req.auth.sub };

      console.log(`[tracks] Lecture page=${page}, limit=${limit}, user=${req.auth.sub}`);

      // La lecture des pistes et le comptage total sont parallélisés pour réduire la latence.
      // on utilise Promise.all pour exécuter les deux opérations en parallèle. 
      // Track.find() récupère les pistes de l'utilisateur avec pagination, 
      // tandis que Track.countDocuments() compte le nombre total de pistes pour cet utilisateur.
      // Promise.all attend que les deux opérations soient terminées avant de continuer et les résultats
        // sont stockés dans les variables items et total.
      const [items, total] = await Promise.all([
        Track.find(filter)
          .sort({ createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .select("-storedName")
          .lean(),
        Track.countDocuments(filter),
      ]);

      // items.map(track) crée un nouveau tableau publicItems en transformant chaque piste pour inclure 
      // uniquement les champs nécessaires à l'API.
      // L'identifiant MongoDB (_id) est converti en chaîne de caractères (id) pour être plus lisible 
      // côté frontend.
      // Le champ _id (généré par MongoDB) est supprimé pour éviter de l'exposer dans la réponse JSON.
      const publicItems = items.map((track) => ({
        ...track,
        id: String(track._id),
        _id: undefined,
        // .lean() ne passe pas par toPublic() : on répare ici aussi les accents
        // cassés des pistes envoyées avant la correction de Multer
        title: fixFileNameEncoding(track.title),
        originalName: fixFileNameEncoding(track.originalName),
      }));

      console.log(`[tracks] ${publicItems.length} piste(s) envoyée(s) sur ${total}`);

      // envoi de la réponse JSON avec les pistes publiques, la page actuelle, la limite par page, 
      // le nombre total de pistes et le nombre total de pages.
      res.json({
        items: publicItems,
        page,
        limit,
        total,
        pages: Math.max(1, Math.ceil(total / limit)),
      });
    } catch (error) {
      console.error("[tracks] Erreur de pagination", error);
      next(error);
    }
  });

  /**
   * Reçoit le champ multipart audio et le champ texte title.
   * upload.single("audio") traite un seul fichier et le place dans req.file,
   * tandis que req.body.title contient le champ texte associé.
   * C'est ici qu'est fait l'upload de fichiers sur le serveur. 
   * Le middleware auth vérifie le JWT avant d'accepter l'upload.
   * Le middleware upload.single("audio") traite le fichier audio envoyé dans le champ "audio" du formulaire
   * ou de l'appel depuis le frontend avec un objet FormData.
   * Si le fichier est accepté, il est stocké sur le disque et ses métadonnées sont enregistrées 
   * dans MongoDB.
   */
  app.post(
    "/api/tracks",
    auth,
    upload.fields([
      { name: "audio", maxCount: 1 },
      { name: "cover", maxCount: 1 },
    ]),
    async (req, res, next) => {
      const audioFile = req.files?.["audio"]?.[0];
      const coverFile = req.files?.["cover"]?.[0];

      try {
        if (!audioFile) {
          console.warn(`[tracks] Upload sans fichier audio par ${req.auth.sub}`);
          return res.status(400).json({ message: "Fichier audio requis" });
        }

        const trackData = {
          ownerId: req.auth.sub,
          title: req.body.title || audioFile.originalname,
          originalName: audioFile.originalname,
          storedName: audioFile.filename,
          mimeType: audioFile.mimetype,
          size: audioFile.size,
        };

        if (coverFile) {
          trackData.coverStoredName = coverFile.filename;
          trackData.hasCover = true;
        }

        const track = await Track.create(trackData);

        console.log(`[tracks] Upload enregistré : ${track.id} (avec image: ${Boolean(coverFile)})`);
        res.status(201).json(track.toPublic());
      } catch (error) {
        console.error("[tracks] Erreur après l'enregistrement du fichier", error);

        // Nettoyage des fichiers temporaires en cas d'échec
        const filesToClean = [audioFile, coverFile].filter(Boolean);
        for (const file of filesToClean) {
          const uploadedPath = path.join(UPLOADS, file.filename);
          try {
            await fsPromises.unlink(uploadedPath);
            console.log(`[tracks] Fichier temporaire supprimé : ${uploadedPath}`);
          } catch (cleanupError) {
            console.error(
              `[tracks] Impossible de supprimer le fichier temporaire ${uploadedPath}`,
              cleanupError,
            );
          }
        }
        next(error);
      }
    },
  );

  /** Envoie le contenu binaire d'une piste après vérification de sa propriété. */
  app.get("/api/tracks/:id/audio", auth, async (req, res, next) => {
    try {
      const track = await Track.findOne({
        _id: req.params.id,
        ownerId: req.auth.sub,
      }).select("+storedName");

      if (!track) {
        console.warn(`[tracks] Audio introuvable ou interdit : ${req.params.id}`);
        return res.status(404).json({ message: "Piste inconnue" });
      }

      res.type(track.mimeType);
      // `root` : seul le nom du fichier est contrôlé, pas tout le chemin. Sans lui,
      // un dossier parent commençant par un point (ex. ".....MASTER") est pris pour
      // un fichier caché et l'envoi échoue en 404.
      // Ce callback permet de loguer le succès ou l'erreur du transfert.
      res.sendFile(track.storedName, { root: UPLOADS }, (error) => {
        if (error) {
          console.error(`[tracks] Erreur d'envoi audio ${track.id}`, error);
          if (!res.headersSent) next(error);
          return;
        }
        console.log(`[tracks] Audio envoyé : ${track.id}`);
      });
    } catch (error) {
      console.error("[tracks] Erreur de préparation du flux audio", error);
      next(error);
    }
  });

  /** Envoie l'image de couverture d'une piste. */
  app.get("/api/tracks/:id/cover", auth, async (req, res, next) => {
    try {
      const track = await Track.findOne({
        _id: req.params.id,
        ownerId: req.auth.sub,
      }).select("+coverStoredName");

      if (!track || !track.coverStoredName) {
        return res.status(404).json({ message: "Couverture introuvable" });
      }

      // Même raison que pour l'audio : `root` évite le faux « fichier caché »
      res.sendFile(track.coverStoredName, { root: UPLOADS }, (error) => {
        if (error) {
          console.error(`[tracks] Erreur d'envoi de la couverture ${track.id}`, error);
          if (!res.headersSent) next(error);
        }
      });
    } catch (error) {
      console.error("[tracks] Erreur de préparation de la couverture", error);
      next(error);
    }
  });

  /** Met à jour ou ajoute une image de couverture à un morceau existant. */
  app.put(
    "/api/tracks/:id/cover",
    auth,
    upload.single("cover"),
    async (req, res, next) => {
      try {
        if (!req.file) {
          return res.status(400).json({ message: "Fichier image de couverture requis" });
        }

        const track = await Track.findOne({
          _id: req.params.id,
          ownerId: req.auth.sub,
        }).select("+coverStoredName");

        if (!track) {
          const uploadedPath = path.join(UPLOADS, req.file.filename);
          await fsPromises.unlink(uploadedPath).catch(() => {});
          return res.status(404).json({ message: "Piste inconnue" });
        }

        // Si une ancienne couverture existait, la supprimer du disque
        if (track.coverStoredName) {
          const oldPath = path.join(UPLOADS, track.coverStoredName);
          await fsPromises.unlink(oldPath).catch(() => {});
        }

        track.coverStoredName = req.file.filename;
        track.hasCover = true;
        await track.save();

        console.log(`[tracks] Couverture mise à jour pour la piste ${track.id}`);
        res.json(track.toPublic());
      } catch (error) {
        console.error("[tracks] Erreur de mise à jour de la couverture", error);
        if (req.file) {
          const uploadedPath = path.join(UPLOADS, req.file.filename);
          await fsPromises.unlink(uploadedPath).catch(() => {});
        }
        next(error);
      }
    },
  );

  /** Supprime la couverture d'un morceau pour revenir à la couverture par défaut. */
  app.delete("/api/tracks/:id/cover", auth, async (req, res, next) => {
    try {
      const track = await Track.findOne({
        _id: req.params.id,
        ownerId: req.auth.sub,
      }).select("+coverStoredName");

      if (!track) {
        return res.status(404).json({ message: "Piste inconnue" });
      }

      if (track.coverStoredName) {
        const coverPath = path.join(UPLOADS, track.coverStoredName);
        await fsPromises.unlink(coverPath).catch(() => {});
        track.coverStoredName = undefined;
      }

      track.hasCover = false;
      await track.save();

      console.log(`[tracks] Couverture supprimée pour la piste ${track.id}`);
      res.json(track.toPublic());
    } catch (error) {
      console.error("[tracks] Erreur de suppression de couverture", error);
      next(error);
    }
  });

  /** Retourne toutes les pistes favorites de l'utilisateur (sans pagination). */
  app.get("/api/tracks/favorites", auth, async (req, res, next) => {
    try {
      const tracks = await Track.find({
        ownerId: req.auth.sub,
        isFavorite: true,
      }).sort({ createdAt: -1 });

      console.log(`[tracks] ${tracks.length} favori(s) envoyé(s) pour ${req.auth.sub}`);
      res.json(tracks.map((track) => track.toPublic()));
    } catch (error) {
      console.error("[tracks] Erreur de lecture des favoris", error);
      next(error);
    }
  });

  /** Ajoute ou retire une piste des favoris. */
  app.put("/api/tracks/:id/favorite", auth, async (req, res, next) => {
    try {
      const isFavorite = req.body?.isFavorite;

      if (typeof isFavorite !== "boolean") {
        console.warn(`[tracks] Favori refusé (isFavorite invalide) : ${req.params.id}`);
        return res.status(400).json({ message: "isFavorite doit valoir true ou false" });
      }

      const track = await Track.findOne({
        _id: req.params.id,
        ownerId: req.auth.sub,
      });

      if (!track) {
        console.warn(`[tracks] Favori impossible, piste inconnue : ${req.params.id}`);
        return res.status(404).json({ message: "Piste inconnue" });
      }

      track.isFavorite = isFavorite;
      await track.save();

      console.log(`[tracks] Piste ${track.id} favori=${isFavorite}`);
      res.json(track.toPublic());
    } catch (error) {
      console.error("[tracks] Erreur de mise à jour du favori", error);
      next(error);
    }
  });

  /** Renomme une piste : change uniquement son titre. */
  app.put("/api/tracks/:id", auth, async (req, res, next) => {
    try {
      // On enlève les espaces au début et à la fin du titre reçu
      const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";

      if (!title) {
        console.warn(`[tracks] Renommage refusé (titre vide) : ${req.params.id}`);
        return res.status(400).json({ message: "Le titre est obligatoire" });
      }

      // On cherche la piste seulement parmi celles de l'utilisateur connecté
      const track = await Track.findOne({
        _id: req.params.id,
        ownerId: req.auth.sub,
      });

      if (!track) {
        console.warn(`[tracks] Renommage impossible, piste inconnue : ${req.params.id}`);
        return res.status(404).json({ message: "Piste inconnue" });
      }

      track.title = title;
      await track.save();

      console.log(`[tracks] Piste renommée : ${track.id} -> "${title}"`);
      res.json(track.toPublic());
    } catch (error) {
      console.error("[tracks] Erreur de renommage", error);
      next(error);
    }
  });

  /** Supprime la métadonnée et les fichiers physiques correspondants (audio et couverture). */
  app.delete("/api/tracks/:id", auth, async (req, res, next) => {
    try {
      const track = await Track.findOneAndDelete({
        _id: req.params.id,
        ownerId: req.auth.sub,
      }).select("+storedName +coverStoredName");

      if (!track) {
        console.warn(`[tracks] Suppression impossible : ${req.params.id}`);
        return res.status(404).json({ message: "Piste inconnue" });
      }

      const audioPath = path.join(UPLOADS, track.storedName);
      try {
        await fsPromises.unlink(audioPath);
        console.log(`[tracks] Fichier supprimé : ${audioPath}`);
      } catch (error) {
        console.error(`[tracks] Fichier audio non supprimé : ${audioPath}`, error);
        return res.status(500).json({
          message: "Métadonnée supprimée, mais fichier audio non supprimé",
        });
      }

      // Nettoyage de la couverture si elle existait
      if (track.coverStoredName) {
        const coverPath = path.join(UPLOADS, track.coverStoredName);
        try {
          await fsPromises.unlink(coverPath);
          console.log(`[tracks] Fichier de couverture supprimé : ${coverPath}`);
        } catch (error) {
          console.error(`[tracks] Fichier couverture non supprimé : ${coverPath}`, error);
        }
      }

      res.status(204).end();
    } catch (error) {
      console.error("[tracks] Erreur de suppression", error);
      next(error);
    }
  });

  // Créations Butterchurn enregistrées (performances piano + effets) : voir routes/creations.js
  registerCreationRoutes(app, auth);
  // Hub : créations publiées par tous les utilisateurs, voir routes/hub.js
  registerHubRoutes(app, auth);
  // Amis : invitations, partage « amis » et activité, voir routes/friends.js
  registerFriendRoutes(app, auth);
  // Historique d'écoute (« Écoutés récemment »), voir routes/history.js
  registerHistoryRoutes(app, auth);

  /** Gestionnaire central des erreurs connues de l'application. */
  app.use((error, _req, res, next) => {
    console.error("[error] Erreur reçue par le gestionnaire central", error);

    if (
      error instanceof multer.MulterError ||
      error?.message === "Format audio non accepté"
    ) {
      return res.status(400).json({ message: error.message });
    }
    if (error?.name === "ValidationError") {
      return res.status(400).json({ message: error.message });
    }
    if (error?.name === "CastError") {
      return res.status(404).json({ message: "Ressource inconnue" });
    }

    next(error);
  });

  return app;
}
