import mongoose from "mongoose";

/** Nombre d'écoutes renvoyées par défaut, et maximum autorisé. */
export const HISTORY_DEFAULT_LIMIT = 50;
export const HISTORY_MAX_LIMIT = 100;

/**
 * Lit le paramètre ?limit= de GET /api/history.
 * Une valeur absente, invalide ou hors bornes est ramenée dans [1, 100].
 */
export function parseHistoryLimit(query) {
  const limit = Number(query?.limit);
  if (!Number.isInteger(limit) || limit < 1) {
    return HISTORY_DEFAULT_LIMIT;
  }
  return Math.min(limit, HISTORY_MAX_LIMIT);
}

/**
 * Vérifie le corps de POST /api/history : { "trackId": "<ObjectId>" }.
 * Renvoie { value } si tout va bien, sinon { error } avec le message à afficher.
 */
export function validateHistoryInput(body) {
  const trackId = body?.trackId;
  // typeof : on refuse les objets du type { "$gt": "" } (injection NoSQL)
  if (typeof trackId !== "string" || !mongoose.isValidObjectId(trackId)) {
    return { error: "trackId doit être l'identifiant d'une piste" };
  }
  return { value: trackId };
}
