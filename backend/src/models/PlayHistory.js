import mongoose from "mongoose";

/*
 * Une entrée d'historique = « l'utilisateur X a écouté la piste Y à telle heure ».
 * On ne copie pas les informations de la piste : on garde seulement son identifiant,
 * et Mongoose va chercher la piste (populate) au moment de lire l'historique.
 * Si la piste est supprimée, son entrée disparaît simplement de la lecture.
 */
const schema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
  },
  track: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Track",
    required: true,
  },
  playedAt: { type: Date, default: Date.now },
});

// Cet index correspond à la seule recherche faite : « mes écoutes, des plus récentes aux plus anciennes ».
schema.index({ userId: 1, playedAt: -1 });

/** Convertit une entrée (avec sa piste déjà chargée) en objet sûr pour le frontend. */
schema.methods.toPublic = function () {
  return {
    id: this.id,
    playedAt: this.playedAt,
    track: this.track.toPublic(),
  };
};

export const PlayHistory = mongoose.model("PlayHistory", schema);
