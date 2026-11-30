import { describe, expect, it } from 'vitest';
import {
  bandGain,
  chainAfter,
  crossfadeGains,
  DECK_DEFAULTS,
  deckTimeline,
  encodeWav,
  exportPlan,
  fadeEnvelope,
  filterSettings,
  KILL_DB,
  MAX_UPLOAD_BYTES,
  mixDuration,
  wavSize,
} from './track-mix';

const deck = (patch: Partial<typeof DECK_DEFAULTS> = {}) => ({ ...DECK_DEFAULTS, ...patch });

describe('track-mix', () => {
  it('bandGain : « kill » coupe la bande, sinon le gain est borné', () => {
    expect(bandGain(6, true)).toBe(KILL_DB);
    expect(bandGain(6, false)).toBe(6);
    expect(bandGain(50, false)).toBe(12);
    expect(bandGain(-99, false)).toBe(-24);
    expect(bandGain(Number.NaN, false)).toBe(0);
  });

  it('crossfadeGains : A seule, B seule, puissance constante au centre', () => {
    expect(crossfadeGains(-1)).toEqual({ a: 1, b: 0 });
    expect(crossfadeGains(1)).toEqual({ a: 0, b: 1 });
    const center = crossfadeGains(0);
    expect(center.a).toBeCloseTo(Math.SQRT1_2, 3);
    expect(center.a ** 2 + center.b ** 2).toBeCloseTo(1, 3);
    expect(crossfadeGains(5)).toEqual({ a: 0, b: 1 }); // borné
  });

  it('filterSettings : 0 = rien, gauche = passe-bas, droite = passe-haut', () => {
    expect(filterSettings(0)).toEqual({ type: 'lowpass', frequency: 20000 });
    expect(filterSettings(-100)).toEqual({ type: 'lowpass', frequency: 200 });
    expect(filterSettings(100)).toEqual({ type: 'highpass', frequency: 5000 });
    const half = filterSettings(-50).frequency;
    expect(half).toBeGreaterThan(200);
    expect(half).toBeLessThan(20000);
  });

  it('deckTimeline : tient compte du départ dans la piste, de l’entrée et de la vitesse', () => {
    expect(deckTimeline(60, deck())).toEqual({ start: 0, end: 60 });
    expect(deckTimeline(60, deck({ trimStart: 20, delay: 10 }))).toEqual({ start: 10, end: 50 });
    expect(deckTimeline(60, deck({ speed: 2 }))).toEqual({ start: 0, end: 30 });
    expect(deckTimeline(60, deck({ trimStart: 90 }))).toEqual({ start: 0, end: 0 });
  });

  it('mixDuration : jusqu’à la fin de la dernière piste', () => {
    expect(mixDuration([])).toBe(0);
    expect(
      mixDuration([
        { duration: 60, settings: deck() },
        { duration: 30, settings: deck({ delay: 45 }) },
      ]),
    ).toBe(75);
  });

  it('fadeEnvelope : sans fondu, volume plein ; fondus réduits s’ils dépassent la piste', () => {
    expect(fadeEnvelope(0, 10, 0, 0)).toEqual([{ t: 0, value: 1 }]);
    expect(fadeEnvelope(5, 15, 2, 3)).toEqual([
      { t: 5, value: 0 },
      { t: 7, value: 1 },
      { t: 12, value: 1 },
      { t: 15, value: 0 },
    ]);
    // 6 s + 6 s de fondus sur 4 s de piste : 2 s chacun
    expect(fadeEnvelope(0, 4, 6, 6)).toEqual([
      { t: 0, value: 0 },
      { t: 2, value: 1 },
      { t: 2, value: 1 },
      { t: 4, value: 0 },
    ]);
  });

  it('chainAfter : B entre avant la fin de A, avec un fondu enchaîné', () => {
    const result = chainAfter({ duration: 60, settings: deck({ speed: 2 }) }, deck(), 5);
    expect(result.a.fadeOut).toBe(5);
    expect(result.b).toMatchObject({ delay: 25, fadeIn: 5 });
    // A plus courte que le fondu demandé
    expect(chainAfter({ duration: 2, settings: deck() }, deck(), 5).b).toMatchObject({ delay: 0, fadeIn: 2 });
  });

  it('exportPlan : meilleure qualité qui tient sous la limite, sinon mix coupé', () => {
    expect(exportPlan(60)).toEqual({ sampleRate: 44100, duration: 60, truncated: false });
    expect(exportPlan(170).sampleRate).toBe(32000);
    expect(exportPlan(250).sampleRate).toBe(22050);
    const long = exportPlan(600);
    expect(long.truncated).toBe(true);
    expect(wavSize(long.duration, long.sampleRate)).toBeLessThanOrEqual(MAX_UPLOAD_BYTES);
  });

  it('encodeWav : en-tête PCM 16 bits et échantillons entrelacés, écrêtés', () => {
    const left = new Float32Array([0, 1, -1]);
    const right = new Float32Array([0.5, 2, -2]);
    const view = new DataView(encodeWav([left, right], 8000));
    const text = (offset: number) => String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(offset + i)));

    expect(view.byteLength).toBe(44 + 3 * 2 * 2);
    expect([text(0), text(8), text(12), text(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data']);
    expect(view.getUint16(22, true)).toBe(2); // stéréo
    expect(view.getUint32(24, true)).toBe(8000);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(12);

    const samples = Array.from({ length: 6 }, (_, i) => view.getInt16(44 + i * 2, true));
    expect(samples).toEqual([0, 16383, 32767, 32767, -32768, -32768]);
  });
});
