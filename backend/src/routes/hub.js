import mongoose from "mongoose";
import { Creation } from "../models/Creation.js";
import { sharedWith } from "../models/Friendship.js";
import { escapeRegex, parseHubQuery, withBefore } from "../validation/creation.js";

/**
 * Déclare les routes du hub : les créations publiées par tous les utilisateurs.
 * Flux : route -> auth -> validation -> handler -> Mongoose -> MongoDB.
 */
export function registerHubRoutes(app, auth) {
  /** Créations publiques, des plus récentes aux plus anciennes, avec recherche optionnelle dans le titre. */
  app.get("/api/hub/creations", auth, async (req, res, next) => {
    const { value, error } = parseHubQuery(req.query);
    if (error) {
      console.warn(`[hub] Recherche refusée : ${error}`);
      return res.status(400).json({ message: error });
    }

    const filter = { visibility: "public" };
    if (value.q) {
      // Le texte est échappé : aucune expression régulière ne vient du navigateur
      filter.title = { $regex: escapeRegex(value.q), $options: "i" };
    }

    try {
      const creations = await Creation.find(withBefore(filter, value.before))
        .sort({ createdAt: -1, _id: -1 })
        .limit(value.limit)
        .populate("ownerId", "name");
      console.log(`[hub] ${creations.length} création(s) publique(s) envoyée(s) (q="${value.q}")`);
      res.json(creations.map((creation) => creation.toHub()));
    } catch (err) {
      console.error("[hub] Erreur de lecture des créations publiques", err);
      next(err);
    }
  });

  /** Une création publique, ou partagée avec moi par un ami (pour la rejouer ou la remixer). */
  app.get("/api/hub/creations/:id", auth, async (req, res, next) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
      console.warn(`[hub] Identifiant invalide : ${req.params.id}`);
      return res.status(404).json({ message: "Création publique inconnue" });
    }

    try {
      const creation = await Creation.findOne({ _id: req.params.id, ...(await sharedWith(req.auth.sub)) }).populate(
        "ownerId",
        "name",
      );
      if (!creation) {
        console.warn(`[hub] Création publique inconnue : ${req.params.id}`);
        return res.status(404).json({ message: "Création publique inconnue" });
      }
      res.json(creation.toHub());
    } catch (err) {
      console.error("[hub] Erreur de lecture d'une création publique", err);
      next(err);
    }
  });
}
