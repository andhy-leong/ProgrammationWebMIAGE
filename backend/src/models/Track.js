import mongoose from "mongoose";
import { fixFileNameEncoding } from "../utils/file-name.js";

/*
 * Ce schéma conserve les métadonnées d'une piste. Le fichier audio lui-même
 * reste sur le disque ; storedName contient le nom technique utilisé côté
 * serveur et n'est jamais exposé par toPublic().
 */
const schema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    title: { type: String, required: true, trim: true },
    originalName: { type: String, required: true },
    storedName: { type: String, required: true, select: false },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true, min: 0 },
    coverStoredName: { type: String, select: false },
    hasCover: { type: Boolean, default: false },
    // true si l'utilisateur a mis la piste en favoris
    isFavorite: { type: Boolean, default: false },
  },
  { timestamps: true },
);

// Cet index accélère la liste des pistes d'un utilisateur triées par date.
schema.index({ ownerId: 1, createdAt: -1 });

/**
 * Convertit un document Mongoose en objet sûr pour le frontend.
 * L'identifiant MongoDB devient la propriété simple `id` attendue par Angular.
 */
schema.methods.toPublic = function () {
  console.debug(`[track-model] Préparation de la piste publique ${this.id}`);
  return {
    id: this.id,
    ownerId: String(this.ownerId),
    // Les pistes envoyées avant la correction de Multer ont des accents cassés
    // (« SÃ©bastien ») : on les répare au moment de les envoyer au frontend.
    // Le titre aussi, car par défaut il reprend le nom du fichier.
    title: fixFileNameEncoding(this.title),
    originalName: fixFileNameEncoding(this.originalName),
    mimeType: this.mimeType,
    size: this.size,
    hasCover: Boolean(this.hasCover || this.coverStoredName),
    isFavorite: Boolean(this.isFavorite),
    createdAt: this.createdAt,
  };
};

export const Track = mongoose.model("Track", schema);

