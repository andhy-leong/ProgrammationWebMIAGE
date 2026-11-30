import { Track } from './track.model';

/** Une écoute de l'historique, renvoyée par GET /api/history. */
export interface HistoryEntry {
  id: string;
  /** Date de l'écoute (texte ISO, ex : « 2026-11-30T14:32:00.000Z »). */
  playedAt: string;
  track: Track;
}
