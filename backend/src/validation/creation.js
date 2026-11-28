import mongoose from "mongoose";
import {
  MAX_DURATION_MS,
  MAX_EVENTS,
  MAX_REMIX_SOURCES,
  MAX_THUMBNAIL_LENGTH,
  SLOT_COUNT,
  VISIBILITIES,
} from "../models/Creation.js";

/** Nombre de créations renvoyées par le hub : 24 par défaut, 50 au maximum. */
export const HUB_DEFAULT_LIMIT = 24;
export const HUB_MAX_LIMIT = 50;
const HUB_MAX_QUERY_LENGTH = 100;

const THUMBNAIL_PREFIX = "data:image/jpeg;base64,";

const isFiniteNumber = (value) => typeof value === "number" && Number.isFinite(value);
const isShortString = (value, max) =>
  typeof value === "string" && value.trim().length > 0 && value.length <= max;

/**
 * Vérifie un numéro d'emplacement : entier entre 0 et SLOT_COUNT - 1, ou null.
 * Renvoie true si la valeur est acceptable.
 */
export function isValidSlot(slot) {
  return slot === null || (Number.isInteger(slot) && slot >= 0 && slot < SLOT_COUNT);
}

/** Vérifie une visibilité : "private", "friends" ou "public". */
export function isValidVisibility(visibility) {
  return VISIBILITIES.includes(visibility);
}

/** Échappe les caractères spéciaux pour chercher le texte tel quel dans une RegExp. */
export function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Valide les paramètres de GET /api/hub/creations (?q=…&limit=…).
 * @returns {{ value: { q: string, limit: number } } | { error: string }}
 */
export function parseHubQuery(query) {
  const rawQ = query?.q ?? "";
  if (typeof rawQ !== "string" || rawQ.length > HUB_MAX_QUERY_LENGTH) {
    return { error: `q doit être un texte de ${HUB_MAX_QUERY_LENGTH} caractères maximum` };
  }

  const rawLimit = query?.limit;
  const limit = rawLimit === undefined ? HUB_DEFAULT_LIMIT : Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > HUB_MAX_LIMIT) {
    return { error: `limit doit être un entier de 1 à ${HUB_MAX_LIMIT}` };
  }

  // Pagination : `before` = date de création de la dernière création déjà reçue
  const rawBefore = query?.before;
  let before = null;
  if (rawBefore !== undefined) {
    before = typeof rawBefore === "string" ? new Date(rawBefore) : null;
    if (!before || Number.isNaN(before.getTime())) {
      return { error: "before doit être une date ISO 8601" };
    }
  }

  return { value: { q: rawQ.trim(), limit, before } };
}

/** Ajoute à un filtre MongoDB la condition de pagination `before` (créations plus anciennes). */
export function withBefore(filter, before) {
  return before ? { ...filter, createdAt: { $lt: before } } : filter;
}

/** Valide un événement et renvoie une copie ne contenant que les champs autorisés. */
function validateEvent(raw, durationMs) {
  if (!raw || typeof raw !== "object") {
    return { error: "Événement invalide" };
  }
  if (!isFiniteNumber(raw.t) || raw.t < 0 || raw.t > durationMs) {
    return { error: "Instant d'événement invalide (t doit être compris dans la durée)" };
  }

  if (raw.type === "note") {
    if (!isShortString(raw.note, 10)) {
      return { error: "Nom de note invalide" };
    }
    if (!isFiniteNumber(raw.frequency) || raw.frequency < 20 || raw.frequency > 20000) {
      return { error: "Fréquence de note invalide" };
    }
    if (!isFiniteNumber(raw.durationMs) || raw.durationMs < 0 || raw.durationMs > MAX_DURATION_MS) {
      return { error: "Durée de note invalide" };
    }
    return {
      value: { t: raw.t, type: "note", note: raw.note, frequency: raw.frequency, durationMs: raw.durationMs },
    };
  }

  if (raw.type === "preset") {
    if (!isShortString(raw.preset, 200)) {
      return { error: "Nom d'effet invalide" };
    }
    return { value: { t: raw.t, type: "preset", preset: raw.preset } };
  }

  return { error: "Type d'événement inconnu (note ou preset attendu)" };
}

/**
 * Valide le corps de POST /api/creations.
 * Ne fait jamais confiance au navigateur : seuls les champs connus sont recopiés,
 * ce qui empêche d'injecter ownerId, visibility ou des opérateurs MongoDB.
 *
 * @returns {{ value: object } | { error: string }}
 */
export function validateCreationInput(body) {
  if (!body || typeof body !== "object") {
    return { error: "Corps JSON attendu" };
  }

  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (!title || title.length > 80) {
    return { error: "Le titre est obligatoire (80 caractères maximum)" };
  }

  const { durationMs } = body;
  if (!isFiniteNumber(durationMs) || durationMs <= 0 || durationMs > MAX_DURATION_MS) {
    return { error: "Durée invalide (entre 0 et 10 minutes)" };
  }

  if (!isShortString(body.initialPreset, 200)) {
    return { error: "L'effet de départ est obligatoire" };
  }

  if (!Array.isArray(body.events) || body.events.length > MAX_EVENTS) {
    return { error: `events doit être une liste de ${MAX_EVENTS} événements maximum` };
  }

  const events = [];
  for (const raw of body.events) {
    const result = validateEvent(raw, durationMs);
    if (result.error) {
      return { error: result.error };
    }
    events.push(result.value);
  }
  // On stocke les événements dans l'ordre chronologique pour simplifier la lecture
  events.sort((a, b) => a.t - b.t);

  const thumbnail = body.thumbnail ?? null;
  if (
    thumbnail !== null &&
    (typeof thumbnail !== "string" ||
      !thumbnail.startsWith(THUMBNAIL_PREFIX) ||
      thumbnail.length > MAX_THUMBNAIL_LENGTH)
  ) {
    return { error: "Miniature invalide (image JPEG de 80 Ko maximum)" };
  }

  const slot = body.slot ?? null;
  if (!isValidSlot(slot)) {
    return { error: `Emplacement invalide (0 à ${SLOT_COUNT - 1} ou null)` };
  }

  const remixOf = body.remixOf ?? [];
  if (
    !Array.isArray(remixOf) ||
    remixOf.length > MAX_REMIX_SOURCES ||
    !remixOf.every((id) => typeof id === "string" && mongoose.isValidObjectId(id))
  ) {
    return { error: `remixOf doit être une liste d'au plus ${MAX_REMIX_SOURCES} identifiants de créations` };
  }

  return {
    value: {
      title,
      durationMs,
      initialPreset: body.initialPreset,
      events,
      thumbnail,
      slot,
      // Mixer une création avec elle-même ne garde qu'une seule source
      remixOf: [...new Set(remixOf)],
    },
  };
}
