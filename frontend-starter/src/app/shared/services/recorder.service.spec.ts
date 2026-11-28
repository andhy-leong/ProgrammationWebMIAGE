import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_RECORDING_MS, RecorderService } from './recorder.service';

describe('RecorderService', () => {
  let recorder: RecorderService;
  let now = 0;

  /** Avance l'horloge simulée de `ms` millisecondes. */
  const advance = (ms: number) => (now += ms);

  beforeEach(() => {
    now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    TestBed.configureTestingModule({});
    recorder = TestBed.inject(RecorderService);
  });

  afterEach(() => vi.restoreAllMocks());

  it("n'enregistre rien tant que start() n'a pas été appelé", () => {
    recorder.noteOn('a', 'La4', 440);
    recorder.noteOff('a');
    recorder.preset('X');
    expect(recorder.eventCount()).toBe(0);
    expect(recorder.stop()).toBeNull();
  });

  it('horodate les notes (avec leur durée) et les changements d’effet', () => {
    recorder.start('Départ');
    expect(recorder.recording()).toBe(true);

    advance(100);
    recorder.noteOn('k1', 'Do4', 261.63);
    advance(250);
    recorder.noteOff('k1');
    advance(50);
    recorder.preset('Effet B');
    advance(600);

    const result = recorder.stop();
    expect(recorder.recording()).toBe(false);
    expect(result).toEqual({
      durationMs: 1000,
      initialPreset: 'Départ',
      events: [
        { t: 100, type: 'note', note: 'Do4', frequency: 261.63, durationMs: 250 },
        { t: 400, type: 'preset', preset: 'Effet B' },
      ],
    });
  });

  it('ferme les notes encore enfoncées à la fin de l’enregistrement', () => {
    recorder.start('Départ');
    advance(200);
    recorder.noteOn('k1', 'Mi4', 329.63);
    advance(300);

    const result = recorder.stop();
    expect(result?.events).toEqual([{ t: 200, type: 'note', note: 'Mi4', frequency: 329.63, durationMs: 300 }]);
  });

  it('trie les événements par instant, même si une note longue se termine après un effet', () => {
    recorder.start('Départ');
    recorder.noteOn('k1', 'Do4', 261.63); // t = 0
    advance(100);
    recorder.preset('Effet'); // t = 100, enregistré avant la note
    advance(100);
    recorder.noteOff('k1'); // note enregistrée à t = 0

    const result = recorder.stop();
    expect(result?.events.map((e) => e.t)).toEqual([0, 100]);
  });

  it('borne la durée à 10 minutes', () => {
    recorder.start('Départ');
    advance(MAX_RECORDING_MS + 5000);
    expect(recorder.elapsed()).toBe(MAX_RECORDING_MS);
    expect(recorder.stop()?.durationMs).toBe(MAX_RECORDING_MS);
  });

  it('une durée nulle devient 1 ms (l’API exige une durée positive)', () => {
    recorder.start('Départ');
    expect(recorder.stop()?.durationMs).toBe(1);
  });
});
