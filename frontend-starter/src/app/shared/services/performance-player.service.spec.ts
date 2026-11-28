import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Performance } from '../models/creation.model';
import { PerformancePlayerService } from './performance-player.service';
import { VisualizerService } from './visualizer.service';

describe('PerformancePlayerService', () => {
  let player: PerformancePlayerService;
  // Faux visualiseur : on vérifie seulement les appels, sans WebGL ni Web Audio
  const visualizer = {
    selectPreset: vi.fn(),
    noteOn: vi.fn(),
    noteOff: vi.fn(),
  };

  const performance: Performance = {
    durationMs: 1000,
    initialPreset: 'Départ',
    events: [
      { t: 100, type: 'note', note: 'La4', frequency: 440, durationMs: 200 },
      { t: 500, type: 'preset', preset: 'Effet B' },
    ],
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      providers: [{ provide: VisualizerService, useValue: visualizer }],
    });
    player = TestBed.inject(PerformancePlayerService);
  });

  afterEach(() => vi.useRealTimers());

  it("charge l'effet de départ immédiatement", () => {
    player.play('c1', performance);
    expect(player.playingId()).toBe('c1');
    expect(visualizer.selectPreset).toHaveBeenCalledWith('Départ', 1);
    expect(visualizer.noteOn).not.toHaveBeenCalled();
  });

  it('rejoue chaque événement à son instant', () => {
    player.play('c1', performance);

    vi.advanceTimersByTime(100);
    expect(visualizer.noteOn).toHaveBeenCalledWith(expect.stringMatching(/^play-/), 'La4', 440);
    const noteId = visualizer.noteOn.mock.calls[0][0];

    vi.advanceTimersByTime(200); // fin de la note (t = 300)
    expect(visualizer.noteOff).toHaveBeenCalledWith(noteId);

    vi.advanceTimersByTime(200); // t = 500
    expect(visualizer.selectPreset).toHaveBeenLastCalledWith('Effet B', 0.5);

    vi.advanceTimersByTime(500); // t = 1000 : fin de la création
    expect(player.playingId()).toBeNull();
  });

  it('stop() annule la suite et coupe les notes en cours', () => {
    player.play('c1', performance);
    vi.advanceTimersByTime(150); // la note est en train de jouer
    const noteId = visualizer.noteOn.mock.calls[0][0];

    player.stop();
    expect(visualizer.noteOff).toHaveBeenCalledWith(noteId);
    expect(player.playingId()).toBeNull();

    vi.advanceTimersByTime(2000);
    expect(visualizer.selectPreset).toHaveBeenCalledTimes(1); // seulement l'effet de départ
  });

  it("lancer une autre création arrête la précédente", () => {
    player.play('c1', performance);
    player.play('c2', { durationMs: 50, initialPreset: 'Autre', events: [] });
    expect(player.playingId()).toBe('c2');

    vi.advanceTimersByTime(1000);
    expect(visualizer.noteOn).not.toHaveBeenCalled();
  });
});
