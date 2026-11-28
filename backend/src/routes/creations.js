import mongoose from "mongoose";
import { Creation } from "../models/Creation.js";
import { sharedWith } from "../models/Friendship.js";
import { isValidSlot, isValidVisibility, validateCreationInput } from "../validation/creation.js";

/** Nombre maximal de créations renvoyées par GET /api/creations. */
const LIST_LIMIT = 100;

/**
 * Middleware : refuse tout de suite un identifiant qui n'est pas un ObjectId
 * (évite une requête MongoDB inutile et une CastError).
 */
function validId(req, res, next) {
  if (!mongoose.isValidObjectId(req.params.id)) {
    console.warn(`[creations] Identifiant invalide : ${req.params.id}`);
    return res.status(404).json({ message: "Création inconnue" });
  }
  next();
}

/**
 * Libère l'emplacement `slot` chez l'utilisateur (un seul pad = une seule création).
 * La création qui l'occupait reste dans la bibliothèque, simplement sans pad.
 */
async function freeSlot(ownerId, slot, exceptId) {
  if (slot === null) {
    return;
  }
  const filter = { ownerId, slot };
  if (exceptId) {
    filter._id = { $ne: exceptId };
  }
  const result = await Creation.updateMany(filter, { $set: { slot: null } });
  if (result.modifiedCount > 0) {
    console.log(`[creations] Emplacement ${slot} libéré pour ${ownerId}`);
  }
}

/**
 * Déclare les routes /api/creations (performances Butterchurn enregistrées).
 * Flux : route -> auth -> validation -> handler -> Mongoose -> MongoDB.
 */
export function registerCreationRoutes(app, auth) {
  /** Liste les créations de l'utilisateur connecté, des plus récentes aux plus anciennes. */
  app.get("/api/creations", auth, async (req, res, next) => {
    try {
      const creations = await Creation.find({ ownerId: req.auth.sub })
        .sort({ createdAt: -1, _id: -1 })
        .limit(LIST_LIMIT);
      console.log(`[creations] ${creations.length} création(s) envoyée(s) pour ${req.auth.sub}`);
      res.json(creations.map((creation) => creation.toPublic()));
    } catch (error) {
      console.error("[creations] Erreur de lecture de la liste", error);
      next(error);
    }
  });

  /** Enregistre une nouvelle création (et la range éventuellement dans un pad). */
  app.post("/api/creations", auth, async (req, res, next) => {
    const { value, error } = validateCreationInput(req.body);
    if (error) {
      console.warn(`[creations] Création refusée : ${error}`);
      return res.status(400).json({ message: error });
    }

    try {
      // Un mix ne peut provenir que de mes créations, de créations publiques
      // ou de créations que mes amis partagent avec moi
      if (value.remixOf.length > 0) {
        const sources = await Creation.countDocuments({
          _id: { $in: value.remixOf },
          $or: [{ ownerId: req.auth.sub }, ...(await sharedWith(req.auth.sub)).$or],
        });
        if (sources !== value.remixOf.length) {
          console.warn(`[creations] Mix refusé : création d'origine inconnue pour ${req.auth.sub}`);
          return res.status(400).json({ message: "Création d'origine du mix inconnue" });
        }
      }

      await freeSlot(req.auth.sub, value.slot);
      const creation = await Creation.create({ ...value, ownerId: req.auth.sub });
      console.log(
        `[creations] Création ${creation.id} enregistrée (${creation.events.length} événements, pad ${creation.slot})`,
      );
      res.status(201).json(creation.toPublic());
    } catch (err) {
      console.error("[creations] Erreur d'enregistrement", err);
      next(err);
    }
  });

  /** Renvoie une création de l'utilisateur connecté. */
  app.get("/api/creations/:id", auth, validId, async (req, res, next) => {
    try {
      const creation = await Creation.findOne({ _id: req.params.id, ownerId: req.auth.sub });
      if (!creation) {
        console.warn(`[creations] Création inconnue : ${req.params.id}`);
        return res.status(404).json({ message: "Création inconnue" });
      }
      res.json(creation.toPublic());
    } catch (error) {
      console.error("[creations] Erreur de lecture", error);
      next(error);
    }
  });

  /** Range une création dans un pad (0 à 7) ou la retire de son pad (null). */
  app.put("/api/creations/:id/slot", auth, validId, async (req, res, next) => {
    const slot = req.body?.slot;
    if (slot === undefined || !isValidSlot(slot)) {
      console.warn(`[creations] Emplacement refusé : ${JSON.stringify(slot)}`);
      return res.status(400).json({ message: "slot doit être un entier de 0 à 7, ou null" });
    }

    try {
      const creation = await Creation.findOne({ _id: req.params.id, ownerId: req.auth.sub });
      if (!creation) {
        console.warn(`[creations] Emplacement impossible, création inconnue : ${req.params.id}`);
        return res.status(404).json({ message: "Création inconnue" });
      }

      await freeSlot(req.auth.sub, slot, creation._id);
      creation.slot = slot;
      await creation.save();
      console.log(`[creations] Création ${creation.id} -> pad ${slot}`);
      res.json(creation.toPublic());
    } catch (error) {
      console.error("[creations] Erreur de changement d'emplacement", error);
      next(error);
    }
  });

  /** Change la visibilité d'une création (publique = visible dans le hub). */
  app.put("/api/creations/:id/visibility", auth, validId, async (req, res, next) => {
    const visibility = req.body?.visibility;
    if (!isValidVisibility(visibility)) {
      console.warn(`[creations] Visibilité refusée : ${JSON.stringify(visibility)}`);
      return res.status(400).json({ message: "visibility doit valoir private, friends ou public" });
    }

    try {
      const creation = await Creation.findOneAndUpdate(
        { _id: req.params.id, ownerId: req.auth.sub },
        { $set: { visibility } },
        { new: true, runValidators: true },
      );
      if (!creation) {
        console.warn(`[creations] Visibilité impossible, création inconnue : ${req.params.id}`);
        return res.status(404).json({ message: "Création inconnue" });
      }
      console.log(`[creations] Création ${creation.id} -> ${visibility}`);
      res.json(creation.toPublic());
    } catch (error) {
      console.error("[creations] Erreur de changement de visibilité", error);
      next(error);
    }
  });

  /** Renomme une création. */
  app.put("/api/creations/:id", auth, validId, async (req, res, next) => {
    const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
    if (!title || title.length > 80) {
      console.warn(`[creations] Renommage refusé (titre invalide) : ${req.params.id}`);
      return res.status(400).json({ message: "Le titre est obligatoire (80 caractères maximum)" });
    }

    try {
      const creation = await Creation.findOneAndUpdate(
        { _id: req.params.id, ownerId: req.auth.sub },
        { $set: { title } },
        { new: true, runValidators: true },
      );
      if (!creation) {
        console.warn(`[creations] Renommage impossible, création inconnue : ${req.params.id}`);
        return res.status(404).json({ message: "Création inconnue" });
      }
      console.log(`[creations] Création ${creation.id} renommée`);
      res.json(creation.toPublic());
    } catch (error) {
      console.error("[creations] Erreur de renommage", error);
      next(error);
    }
  });

  /** Supprime une création de l'utilisateur connecté. */
  app.delete("/api/creations/:id", auth, validId, async (req, res, next) => {
    try {
      const creation = await Creation.findOneAndDelete({ _id: req.params.id, ownerId: req.auth.sub });
      if (!creation) {
        console.warn(`[creations] Suppression impossible : ${req.params.id}`);
        return res.status(404).json({ message: "Création inconnue" });
      }
      console.log(`[creations] Création ${req.params.id} supprimée`);
      res.status(204).end();
    } catch (error) {
      console.error("[creations] Erreur de suppression", error);
      next(error);
    }
  });
}
