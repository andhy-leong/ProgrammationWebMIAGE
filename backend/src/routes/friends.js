import mongoose from "mongoose";
import { Creation } from "../models/Creation.js";
import { findFriendIds, Friendship } from "../models/Friendship.js";
import { User } from "../models/User.js";
import { parseHubQuery, withBefore } from "../validation/creation.js";
import { splitFriendships, toFriendView, validateInviteInput } from "../validation/friend.js";

/** Middleware : un identifiant qui n'est pas un ObjectId ne peut pas exister (404). */
function validId(req, res, next) {
  if (!mongoose.isValidObjectId(req.params.id)) {
    console.warn(`[friends] Identifiant invalide : ${req.params.id}`);
    return res.status(404).json({ message: "Relation inconnue" });
  }
  next();
}

/** Peuple les deux utilisateurs d'une relation avec leur nom uniquement (jamais l'e-mail). */
const withNames = (query) => query.populate("requester", "name").populate("recipient", "name");

/**
 * Déclare les routes /api/friends : invitations, liste d'amis et activité des amis.
 * Flux : route -> auth -> validation -> handler -> Mongoose -> MongoDB.
 */
export function registerFriendRoutes(app, auth) {
  /** Mes amis, les invitations reçues et les invitations envoyées. */
  app.get("/api/friends", auth, async (req, res, next) => {
    try {
      const friendships = await withNames(
        Friendship.find({ $or: [{ requester: req.auth.sub }, { recipient: req.auth.sub }] }).sort({ createdAt: -1, _id: -1 }),
      );
      const result = splitFriendships(friendships, req.auth.sub);
      console.log(
        `[friends] ${result.friends.length} ami(s), ${result.incoming.length} reçue(s), ${result.outgoing.length} envoyée(s) pour ${req.auth.sub}`,
      );
      res.json(result);
    } catch (error) {
      console.error("[friends] Erreur de lecture des amis", error);
      next(error);
    }
  });

  /**
   * Invite un utilisateur par son e-mail. Si cette personne m'avait déjà invité,
   * l'invitation est acceptée directement.
   */
  app.post("/api/friends/requests", auth, async (req, res, next) => {
    const { value: email, error } = validateInviteInput(req.body);
    if (error) {
      console.warn(`[friends] Invitation refusée : ${error}`);
      return res.status(400).json({ message: error });
    }

    try {
      const other = await User.findOne({ email }).select("_id");
      if (!other) {
        console.warn(`[friends] Invitation : aucun utilisateur pour l'adresse demandée (${req.auth.sub})`);
        return res.status(404).json({ message: "Aucun utilisateur avec cette adresse e-mail" });
      }
      if (other.id === req.auth.sub) {
        console.warn(`[friends] Invitation de soi-même refusée : ${req.auth.sub}`);
        return res.status(400).json({ message: "Tu ne peux pas t'inviter toi-même" });
      }

      const existing = await Friendship.findOne({
        $or: [
          { requester: req.auth.sub, recipient: other._id },
          { requester: other._id, recipient: req.auth.sub },
        ],
      });

      if (existing?.status === "accepted") {
        console.warn(`[friends] Déjà amis : ${existing.id}`);
        return res.status(409).json({ message: "Vous êtes déjà amis" });
      }
      if (existing && String(existing.requester) === req.auth.sub) {
        console.warn(`[friends] Invitation déjà envoyée : ${existing.id}`);
        return res.status(409).json({ message: "Invitation déjà envoyée" });
      }
      if (existing) {
        // L'autre personne m'avait déjà invité : on devient amis
        existing.status = "accepted";
        await existing.save();
        console.log(`[friends] Invitations croisées, relation ${existing.id} acceptée`);
        const accepted = await withNames(Friendship.findById(existing._id));
        return res.json(toFriendView(accepted, req.auth.sub));
      }

      const created = await Friendship.create({ requester: req.auth.sub, recipient: other._id });
      console.log(`[friends] Invitation ${created.id} envoyée par ${req.auth.sub}`);
      const friendship = await withNames(Friendship.findById(created._id));
      res.status(201).json(toFriendView(friendship, req.auth.sub));
    } catch (err) {
      console.error("[friends] Erreur d'invitation", err);
      next(err);
    }
  });

  /** Accepte une invitation reçue. */
  app.put("/api/friends/requests/:id/accept", auth, validId, async (req, res, next) => {
    try {
      const friendship = await withNames(
        Friendship.findOneAndUpdate(
          { _id: req.params.id, recipient: req.auth.sub, status: "pending" },
          { $set: { status: "accepted" } },
          { new: true },
        ),
      );
      if (!friendship) {
        console.warn(`[friends] Invitation introuvable pour ${req.auth.sub} : ${req.params.id}`);
        return res.status(404).json({ message: "Invitation inconnue" });
      }
      console.log(`[friends] Invitation ${friendship.id} acceptée`);
      res.json(toFriendView(friendship, req.auth.sub));
    } catch (error) {
      console.error("[friends] Erreur d'acceptation", error);
      next(error);
    }
  });

  /**
   * Supprime une relation : refuser ou annuler une invitation, ou retirer un ami.
   * Les créations partagées « amis » ne lui sont alors plus visibles.
   */
  app.delete("/api/friends/:id", auth, validId, async (req, res, next) => {
    try {
      const friendship = await Friendship.findOneAndDelete({
        _id: req.params.id,
        $or: [{ requester: req.auth.sub }, { recipient: req.auth.sub }],
      });
      if (!friendship) {
        console.warn(`[friends] Suppression impossible pour ${req.auth.sub} : ${req.params.id}`);
        return res.status(404).json({ message: "Relation inconnue" });
      }
      console.log(`[friends] Relation ${req.params.id} (${friendship.status}) supprimée par ${req.auth.sub}`);
      res.status(204).end();
    } catch (error) {
      console.error("[friends] Erreur de suppression", error);
      next(error);
    }
  });

  /** Activité des amis : leurs dernières créations partagées (amis ou publiques), paginée avec ?before=. */
  app.get("/api/friends/activity", auth, async (req, res, next) => {
    const { value, error } = parseHubQuery({ limit: req.query.limit, before: req.query.before });
    if (error) {
      console.warn(`[friends] Activité refusée : ${error}`);
      return res.status(400).json({ message: error });
    }

    try {
      const friendIds = await findFriendIds(req.auth.sub);
      const creations =
        friendIds.length === 0
          ? []
          : await Creation.find(
              withBefore({ ownerId: { $in: friendIds }, visibility: { $in: ["friends", "public"] } }, value.before),
            )
              .sort({ createdAt: -1, _id: -1 })
              .limit(value.limit)
              .populate("ownerId", "name");
      console.log(`[friends] Activité : ${creations.length} création(s) de ${friendIds.length} ami(s)`);
      res.json(creations.map((creation) => creation.toHub()));
    } catch (error) {
      console.error("[friends] Erreur de lecture de l'activité", error);
      next(error);
    }
  });
}
