/** Nombre d'emplacements (pads) pour ranger ses créations. */
export const SLOT_COUNT = 8;
/** Limites imposées par l'API (voir API_CONTRACT.md). */
export const MAX_CREATION_DURATION_MS = 10 * 60 * 1000;
export const MAX_CREATION_EVENTS = 5000;

/** Une note du piano jouée à l'instant `t` (ms depuis le début) pendant `durationMs`. */
export interface NoteEvent {
  t: number;
  type: 'note';
  note: string;
  frequency: number;
  durationMs: number;
}

/** Un changement d'effet Butterchurn à l'instant `t` (ms depuis le début). */
export interface PresetEvent {
  t: number;
  type: 'preset';
  preset: string;
}

export type CreationEvent = NoteEvent | PresetEvent;

export type CreationVisibility = 'private' | 'friends' | 'public';

/** La « partition » d'une performance, sans les métadonnées. */
export interface Performance {
  durationMs: number;
  initialPreset: string;
  events: CreationEvent[];
}

/** Une création telle que renvoyée par l'API (voir API_CONTRACT.md). */
export interface Creation extends Performance {
  id: string;
  ownerId: string;
  title: string;
  visibility: CreationVisibility;
  slot: number | null;
  thumbnail: string | null;
  /** Identifiants des créations d'origine si c'est un mix (vide sinon). */
  remixOf: string[];
  createdAt: string;
  updatedAt: string;
}

/** Corps de POST /api/creations. */
export interface NewCreation extends Performance {
  title: string;
  thumbnail: string | null;
  slot: number | null;
  /** Pour un mix : les deux créations d'origine. */
  remixOf?: string[];
}

/** Une création publiée dans le hub : sans pad (personnel), avec le nom de son auteur. */
export interface HubCreation extends Omit<Creation, 'slot'> {
  ownerName: string;
}
