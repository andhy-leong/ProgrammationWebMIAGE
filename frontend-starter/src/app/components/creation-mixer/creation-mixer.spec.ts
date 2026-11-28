import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Creation } from '../../shared/models/creation.model';
import { PerformancePlayerService } from '../../shared/services/performance-player.service';
import { CreationMixerComponent, MIX_PREVIEW_ID, MixResult } from './creation-mixer';

function creation(id: string, title: string, durationMs: number): Creation {
  return {
    id,
    ownerId: 'u1',
    title,
    visibility: 'private',
    slot: null,
    durationMs,
    initialPreset: `Effet ${id}`,
    events: [{ t: 100, type: 'note', note: 'La4', frequency: 440, durationMs: 200 }],
    thumbnail: null,
    remixOf: [],
    createdAt: '2026-11-28T10:00:00.000Z',
    updatedAt: '2026-11-28T10:00:00.000Z',
  };
}

describe('CreationMixerComponent', () => {
  const playingId = signal<string | null>(null);
  const player = {
    playingId,
    play: vi.fn((id: string) => playingId.set(id)),
    stop: vi.fn(() => playingId.set(null)),
  };

  const setup = () => {
    TestBed.configureTestingModule({
      imports: [CreationMixerComponent],
      providers: [{ provide: PerformancePlayerService, useValue: player }],
    });
    const fixture = TestBed.createComponent(CreationMixerComponent);
    fixture.componentRef.setInput('creations', [creation('a', 'Intro', 2000), creation('b', 'Refrain', 3000)]);
    fixture.detectChanges();
    return fixture.componentInstance;
  };

  beforeEach(() => {
    playingId.set(null);
    vi.clearAllMocks();
  });

  it('aucun mix tant que A et B ne sont pas choisies', () => {
    const mixer = setup();
    mixer.form.patchValue({ a: 'a' });
    expect(mixer.mix()).toBeNull();
  });

  it('calcule la superposition avec le décalage choisi', () => {
    const mixer = setup();
    mixer.form.patchValue({ a: 'a', b: 'b', offsetSeconds: 1 });
    const mix = mixer.mix();
    expect(mix?.durationMs).toBe(4000); // B (3 s) démarre à 1 s
    expect(mix?.initialPreset).toBe('Effet a');
    expect(mix?.events.map((e) => e.t)).toEqual([100, 1000, 1100]);
  });

  it('refuse un décalage négatif', () => {
    const mixer = setup();
    mixer.form.patchValue({ a: 'a', b: 'b', offsetSeconds: -2 });
    expect(mixer.mix()).toBeNull();
  });

  it('écoute puis arrête l’aperçu du mix', () => {
    const mixer = setup();
    mixer.form.patchValue({ a: 'a', b: 'b' });
    mixer.togglePreview();
    expect(player.play).toHaveBeenCalledWith(MIX_PREVIEW_ID, mixer.mix());
    expect(mixer.previewing()).toBe(true);
    mixer.togglePreview();
    expect(player.stop).toHaveBeenCalled();
  });

  it('transmet le mix avec ses créations d’origine et un titre', () => {
    const mixer = setup();
    const emitted: MixResult[] = [];
    mixer.mixReady.subscribe((result) => emitted.push(result));
    mixer.form.patchValue({ a: 'a', b: 'b' });
    mixer.save();
    expect(emitted).toHaveLength(1);
    expect(emitted[0].remixOf).toEqual(['a', 'b']);
    expect(emitted[0].title).toBe('Mix Intro + Refrain');
  });

  it('présélectionne la création A demandée (remix depuis le hub)', () => {
    TestBed.configureTestingModule({
      imports: [CreationMixerComponent],
      providers: [{ provide: PerformancePlayerService, useValue: player }],
    });
    const fixture = TestBed.createComponent(CreationMixerComponent);
    fixture.componentRef.setInput('creations', [creation('a', 'Intro', 2000), creation('b', 'Refrain', 3000)]);
    fixture.componentRef.setInput('initialA', 'b');
    fixture.detectChanges();
    expect(fixture.componentInstance.form.controls.a.value).toBe('b');
  });
});
