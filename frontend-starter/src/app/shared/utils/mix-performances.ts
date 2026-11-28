import { CreationEvent, MAX_CREATION_DURATION_MS, MAX_CREATION_EVENTS, Performance } from '../models/creation.model';

/**
 * Mixe deux performances par **superposition** : les deux timelines sont jouées
 * ensemble, B démarrant `offsetMs` millisecondes après A.
 *
 * - L'effet de départ est celui de A ; celui de B devient un changement d'effet
 *   au moment où B commence (sauf si B démarre en même temps que A).
 * - La durée est celle de la plus longue des deux (en tenant compte du décalage).
 * - Le résultat respecte les limites de l'API (10 min, 5000 événements) :
 *   ce qui dépasse est coupé.
 *
 * Fonction pure : ni A ni B ne sont modifiées.
 */
export function mixPerformances(a: Performance, b: Performance, offsetMs = 0): Performance {
  const offset = Math.min(Math.max(Math.round(offsetMs), 0), MAX_CREATION_DURATION_MS);
  const durationMs = Math.min(Math.max(a.durationMs, offset + b.durationMs), MAX_CREATION_DURATION_MS);

  const shiftedB: CreationEvent[] = b.events.map((event) => ({ ...event, t: event.t + offset }));
  if (offset > 0) {
    shiftedB.unshift({ t: offset, type: 'preset', preset: b.initialPreset });
  }

  const events = [...a.events.map((event) => ({ ...event })), ...shiftedB]
    .filter((event) => event.t <= durationMs)
    // Tri stable : à instant égal, les événements de A restent avant ceux de B
    .sort((x, y) => x.t - y.t)
    .slice(0, MAX_CREATION_EVENTS);

  return { durationMs, initialPreset: a.initialPreset, events };
}
