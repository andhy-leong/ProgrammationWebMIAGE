import mongoose from "mongoose";

export const FRIENDSHIP_STATUSES = ["pending", "accepted"];

/*
 * Une relation d'amitié entre deux utilisateurs :
 * - "pending"  : `requester` a invité `recipient`, qui n'a pas encore répondu ;
 * - "accepted" : les deux sont amis (la relation est alors symétrique).
 * Refuser une invitation, l'annuler ou retirer un ami supprime le document.
 */
const schema = new mongoose.Schema(
  {
    requester: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    recipient: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    status: { type: String, enum: FRIENDSHIP_STATUSES, default: "pending" },
  },
  { timestamps: true },
);

// Une seule relation par paire dans ce sens (le sens inverse est vérifié par les routes)
schema.index({ requester: 1, recipient: 1 }, { unique: true });
schema.index({ recipient: 1, status: 1 });

/** Identifiant de l'autre utilisateur de la relation, vu depuis `userId`. */
schema.methods.otherUserId = function (userId) {
  const requesterId = String(this.requester?._id ?? this.requester);
  const recipientId = String(this.recipient?._id ?? this.recipient);
  return requesterId === String(userId) ? recipientId : requesterId;
};

export const Friendship = mongoose.model("Friendship", schema);

/**
 * Identifiants des amis (relations acceptées) d'un utilisateur.
 * @returns {Promise<string[]>}
 */
export async function findFriendIds(userId) {
  const friendships = await Friendship.find({
    status: "accepted",
    $or: [{ requester: userId }, { recipient: userId }],
  }).select("requester recipient");
  return friendships.map((friendship) => friendship.otherUserId(userId));
}

/**
 * Filtre MongoDB des créations qu'un utilisateur a le droit de voir sans en être
 * le propriétaire : les créations publiques et celles que ses amis partagent avec leurs amis.
 */
export async function sharedWith(userId) {
  const friendIds = await findFriendIds(userId);
  return {
    $or: [{ visibility: "public" }, { visibility: "friends", ownerId: { $in: friendIds } }],
  };
}
