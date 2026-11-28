import mongoose from "mongoose";

/** Nombre d'emplacements (pads) disponibles pour chaque utilisateur. */
export const SLOT_COUNT = 8;
/** Durée maximale d'une création : 10 minutes. */
export const MAX_DURATION_MS = 10 * 60 * 1000;
/** Nombre maximal d'événements dans une création. */
export const MAX_EVENTS = 5000;
/** Taille maximale de la miniature (data URL JPEG) en caractères. */
export const MAX_THUMBNAIL_LENGTH = 80_000;
/** Un mix superpose deux créations. */
export const MAX_REMIX_SOURCES = 2;
export const VISIBILITIES =["private", "friends", "public"];

/*
 * Un événement de la performance :
 * - "note"   : une note du piano jouée à l'instant t pendant durationMs ;
 * - "preset" : un changement d'effet Butterchurn à l'instant t.
 * `_id: false` évite de créer un identifiant MongoDB pour chaque événement.
 */
const eventSchema = new mongoose.Schema(
  {
    t: { type: Number, required: true, min: 0, max: MAX_DURATION_MS },
    type: { type: String, required: true, enum: ["note", "preset"] },
    note: { type: String, maxlength: 10 },
    frequency: { type: Number, min: 20, max: 20000 },
    durationMs: { type: Number, min: 0, max: MAX_DURATION_MS },
    preset: { type: String, maxlength: 200 },
  },
  { _id: false },
);

/*
 * Une création = une performance enregistrée (effets Butterchurn + notes du
 * piano), rejouée en direct dans le navigateur. Aucun fichier n'est stocké :
 * seule la « partition » JSON est conservée dans MongoDB.
 */
const schema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    title: { type: String, required: true, trim: true, maxlength: 80 },
    // Préparé pour le hub (étapes suivantes) : privé par défaut
    visibility: { type: String, enum: VISIBILITIES, default: "private" },
    // Emplacement (pad) 0 à 7, ou null si la création n'est rangée dans aucun pad
    slot: { type: Number, min: 0, max: SLOT_COUNT - 1, default: null },
    durationMs: { type: Number, required: true, min: 0, max: MAX_DURATION_MS },
    initialPreset: { type: String, required: true, maxlength: 200 },
    events: {
      type: [eventSchema],
      validate: {
        validator: (events) => events.length <= MAX_EVENTS,
        message: `Une création contient au plus ${MAX_EVENTS} événements`,
      },
    },
    thumbnail: { type: String, maxlength: MAX_THUMBNAIL_LENGTH },
    // Pour un mix : les créations d'origine (vide pour une création enregistrée au piano)
    remixOf: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: "Creation" }],
      default: [],
      validate: {
        validator: (ids) => ids.length <= MAX_REMIX_SOURCES,
        message: `Un mix provient d'au plus ${MAX_REMIX_SOURCES} créations`,
      },
    },
  },
  { timestamps: true },
);

// Liste des créations d'un utilisateur, des plus récentes aux plus anciennes
schema.index({ ownerId: 1, createdAt: -1 });
// Hub : créations publiques, des plus récentes aux plus anciennes
schema.index({ visibility: 1, createdAt: -1 });

/** Convertit le document en objet sûr pour le frontend (id simple, pas de champs internes). */
schema.methods.toPublic = function () {
  return {
    id: this.id,
    ownerId: String(this.ownerId?._id ?? this.ownerId),
    title: this.title,
    visibility: this.visibility,
    slot: this.slot ?? null,
    durationMs: this.durationMs,
    initialPreset: this.initialPreset,
    events: this.events.map((event) => event.toObject()),
    thumbnail: this.thumbnail ?? null,
    remixOf: (this.remixOf ?? []).map(String),
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

/**
 * Forme publiée dans le hub : pas d'emplacement (il est propre au propriétaire)
 * et seul le nom du propriétaire est exposé (jamais son e-mail).
 * `ownerId` doit avoir été peuplé avec `populate("ownerId", "name")`.
 */
schema.methods.toHub = function () {
  const { slot: _slot, ...rest } = this.toPublic();
  return { ...rest, ownerName: this.ownerId?.name ?? "Utilisateur inconnu" };
};

export const Creation = mongoose.model("Creation", schema);
