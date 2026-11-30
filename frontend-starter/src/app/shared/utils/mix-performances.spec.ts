import { describe, expect, it } from 'vitest';
import { MAX_CREATION_DURATION_MS, MAX_CREATION_EVENTS, Performance } from '../models/creation.model';
import { chainPerformances, mixPerformances } from './mix-performances';

const a: Performance = {
  durationMs: 3000,
  initialPreset: 'Effet A',
  events: [
    { t: 0, type: 'note', note: 'Do4', frequency: 261.63, durationMs: 200 },
    { t: 1000, type: 'preset', preset: 'Effet A2' },
  ],
};

const b: Performance = {
  durationMs: 2000,
  initialPreset: 'Effet B',
  events: [
    { t: 500, type: 'note', note: 'Mi4', frequency: 329.63, durationMs: 300 },
    { t: 1500, type: 'preset', preset: 'Effet B2' },
  ],
};

describe('mixPerformances', () => {
  it('superpose les deux timelines dans l’ordre chronologique', () => {
    const mix = mixPerformances(a, b);
    expect(mix.initialPreset).toBe('Effet A');
    expect(mix.durationMs).toBe(3000);
    expect(mix.events.map((e) => e.t)).toEqual([0, 500, 1000, 1500]);
  });

  it('décale B et ajoute son effet de départ au moment où il commence', () => {
    const mix = mixPerformances(a, b, 2000);
    expect(mix.durationMs).toBe(4000); // B finit à 2000 + 2000
    expect(mix.events).toEqual([
      a.events[0],
      a.events[1],
      { t: 2000, type: 'preset', preset: 'Effet B' },
      { ...b.events[0], t: 2500 },
      { ...b.events[1], t: 3500 },
    ]);
  });

  it('à instant égal, les événements de A passent avant ceux de B', () => {
    const mix = mixPerformances(a, b, 500);
    const atThousand = mix.events.filter((e) => e.t === 1000);
    expect(atThousand.map((e) => e.type)).toEqual(['preset', 'note']);
    expect(atThousand[0]).toEqual(a.events[1]);
  });

  it('ne modifie pas les performances d’origine', () => {
    const before = JSON.stringify([a, b]);
    const mix = mixPerformances(a, b, 1000);
    mix.events[0].t = 999;
    expect(JSON.stringify([a, b])).toBe(before);
  });

  it('ramène un décalage négatif à 0', () => {
    expect(mixPerformances(a, b, -500)).toEqual(mixPerformances(a, b, 0));
  });

  it('respecte les limites de l’API (10 min, 5000 événements)', () => {
    const long: Performance = {
      durationMs: MAX_CREATION_DURATION_MS,
      initialPreset: 'Long',
      events: Array.from({ length: MAX_CREATION_EVENTS }, (_, i) => ({ t: i, type: 'preset' as const, preset: 'X' })),
    };
    const mix = mixPerformances(long, b, MAX_CREATION_DURATION_MS - 1000);
    expect(mix.durationMs).toBe(MAX_CREATION_DURATION_MS);
    expect(mix.events.length).toBe(MAX_CREATION_EVENTS);
    expect(mix.events.every((e) => e.t <= MAX_CREATION_DURATION_MS)).toBe(true);
  });
});

describe('chainPerformances', () => {
  it('met B à la suite de A : la durée s’additionne et l’effet de B démarre à la fin de A', () => {
    const suite = chainPerformances(a, b);
    expect(suite.durationMs).toBe(5000); // 3 s + 2 s
    expect(suite.initialPreset).toBe('Effet A');
    expect(suite.events.map((e) => [e.t, e.type])).toEqual([
      [0, 'note'],
      [1000, 'preset'],
      [3000, 'preset'], // effet de départ de B
      [3500, 'note'],
      [4500, 'preset'],
    ]);
    expect(suite.events[2]).toMatchObject({ preset: 'Effet B' });
  });

  it('ajoute la pause demandée entre A et B (une pause négative compte pour 0)', () => {
    expect(chainPerformances(a, b, 1000).durationMs).toBe(6000);
    expect(chainPerformances(a, b, 1000).events[2].t).toBe(4000);
    expect(chainPerformances(a, b, -500).durationMs).toBe(5000);
  });

  it('ne modifie ni A ni B et respecte la durée maximale', () => {
    const before = JSON.stringify([a, b]);
    chainPerformances(a, b);
    expect(JSON.stringify([a, b])).toBe(before);

    const long: Performance = { ...a, durationMs: MAX_CREATION_DURATION_MS - 1000 };
    const suite = chainPerformances(long, b);
    expect(suite.durationMs).toBe(MAX_CREATION_DURATION_MS);
    expect(suite.events.every((e) => e.t <= MAX_CREATION_DURATION_MS)).toBe(true);
  });
});
