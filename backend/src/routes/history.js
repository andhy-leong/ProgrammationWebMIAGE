import mongoose from "mongoose";
import { PlayHistory } from "../models/PlayHistory.js";
import { Track } from "../models/Track.js";
import { parseHistoryLimit, validateHistoryInput } from "../validation/history.js";

/**
 * Déclare les routes /api/history : l'historique d'écoute de l'utilisateur connecté.
 * Flux : route -> auth -> validation -> handler -> Mongoose -> MongoDB.
 */
export function registerHistoryRoutes(app, auth) {
  /** Mes dernières écoutes, des plus récentes aux plus anciennes. */
  app.get("/api/history", auth, async (req, res, next) => {
    const limit = parseHistoryLimit(req.query);

    try {
      const entries = await PlayHistory.find({ userId: req.auth.sub })
        .sort({ playedAt: -1, _id: -1 })
        .limit(limit)
        .populate("track");

      // On écarte les pistes supprimées depuis (populate renvoie null)
      // et, par sécurité, toute piste qui n'appartiendrait pas à l'utilisateur.
      const visible = entries.filter((entry) => entry.track && String(entry.track.ownerId) === req.auth.sub);

      console.log(`[history] ${visible.length} écoute(s) envoyée(s) à ${req.auth.sub}`);
      res.json(visible.map((entry) => entry.toPublic()));
    } catch (error) {
      console.error("[history] Erreur de lecture de l'historique", error);
      next(error);
    }
  });

  /** Nombre d'écoutes de chacune de mes pistes : { "counts": { "<trackId>": 3, … } }. */
  app.get("/api/history/counts", auth, async (req, res, next) => {
    try {
      // aggregate ne convertit pas tout seul le texte en ObjectId : on le fait nous-mêmes
      const userId = new mongoose.Types.ObjectId(req.auth.sub);
      // $group regroupe les écoutes par piste et compte combien il y en a dans chaque groupe
      const groups = await PlayHistory.aggregate([
        { $match: { userId } },
        { $group: { _id: "$track", count: { $sum: 1 } } },
      ]);

      const counts = {};
      for (const group of groups) {
        counts[String(group._id)] = group.count;
      }
      console.log(`[history] Compteurs d'écoute de ${groups.length} piste(s) envoyés à ${req.auth.sub}`);
      res.json({ counts });
    } catch (error) {
      console.error("[history] Erreur de calcul des compteurs d'écoute", error);
      next(error);
    }
  });

  /** Ajoute une écoute (appelé par le lecteur après quelques secondes de lecture). */
  app.post("/api/history", auth, async (req, res, next) => {
    const { value: trackId, error } = validateHistoryInput(req.body);
    if (error) {
      console.warn(`[history] Écoute refusée : ${error}`);
      return res.status(400).json({ message: error });
    }

    try {
      // On n'enregistre que les pistes de l'utilisateur connecté
      const track = await Track.findOne({ _id: trackId, ownerId: req.auth.sub });
      if (!track) {
        console.warn(`[history] Piste ${trackId} introuvable pour ${req.auth.sub}`);
        return res.status(404).json({ message: "Piste introuvable" });
      }

      const entry = await PlayHistory.create({ userId: req.auth.sub, track: track._id });
      entry.track = track; // la piste est déjà chargée : pas besoin de populate
      console.log(`[history] Écoute de ${trackId} ajoutée pour ${req.auth.sub}`);
      res.status(201).json(entry.toPublic());
    } catch (error) {
      console.error("[history] Erreur d'enregistrement d'une écoute", error);
      next(error);
    }
  });

  /** Efface tout mon historique. */
  app.delete("/api/history", auth, async (req, res, next) => {
    try {
      const result = await PlayHistory.deleteMany({ userId: req.auth.sub });
      console.log(`[history] ${result.deletedCount} écoute(s) effacée(s) pour ${req.auth.sub}`);
      res.status(204).end();
    } catch (error) {
      console.error("[history] Erreur d'effacement de l'historique", error);
      next(error);
    }
  });
}
