import { Injectable, signal } from '@angular/core';
import { CreationEvent, MAX_CREATION_DURATION_MS, Performance } from '../models/creation.model';

/** Durée maximale d'un enregistrement (identique à la limite de l'API) : 10 minutes. */
export const MAX_RECORDING_MS = MAX_CREATION_DURATION_MS;

interface OpenNote {
  t: number;
  note: string;
  frequency: number;
}

/**
 * Enregistre une performance : chaque note du piano et chaque changement d'effet
 * est horodaté (en ms depuis le début de l'enregistrement).
 * Le VisualizerService prévient ce service à chaque note et à chaque effet.
 */
@Injectable({ providedIn: 'root' })
export class RecorderService {
  readonly recording = signal(false);
  readonly eventCount = signal(0);

  private startedAt = 0;
  private initialPreset = '';
  private events: CreationEvent[] = [];
  /** Notes enfoncées dont on attend le relâchement pour connaître la durée. */
  private readonly openNotes = new Map<string, OpenNote>();

  /** Démarre un enregistrement à partir de l'effet affiché actuellement. */
  start(initialPreset: string): void {
    this.startedAt = performance.now();
    this.initialPreset = initialPreset;
    this.events = [];
    this.openNotes.clear();
    this.eventCount.set(0);
    this.recording.set(true);
    console.debug('[Recorder] Enregistrement démarré', initialPreset);
  }

  /** Millisecondes écoulées depuis le début (bornées à la durée maximale). */
  elapsed(): number {
    return Math.min(Math.round(performance.now() - this.startedAt), MAX_RECORDING_MS);
  }

  noteOn(id: string, note: string, frequency: number): void {
    if (!this.recording()) {
      return;
    }
    this.openNotes.set(id, { t: this.elapsed(), note, frequency });
  }

  noteOff(id: string): void {
    const open = this.openNotes.get(id);
    if (!open || !this.recording()) {
      return;
    }
    this.openNotes.delete(id);
    this.push({ ...open, type: 'note', durationMs: this.elapsed() - open.t });
  }

  preset(name: string): void {
    if (!this.recording()) {
      return;
    }
    this.push({ t: this.elapsed(), type: 'preset', preset: name });
  }

  /**
   * Termine l'enregistrement et renvoie la performance (null si rien n'était en cours).
   * Les notes encore enfoncées sont fermées à la fin de l'enregistrement.
   */
  stop(): Performance | null {
    if (!this.recording()) {
      return null;
    }
    const end = Math.max(this.elapsed(), 1);
    for (const open of this.openNotes.values()) {
      this.push({ ...open, type: 'note', durationMs: end - open.t });
    }

    const result: Performance = {
      durationMs: end,
      initialPreset: this.initialPreset,
      events: [...this.events].sort((a, b) => a.t - b.t),
    };

    this.recording.set(false);
    this.openNotes.clear();
    this.events = [];
    console.debug('[Recorder] Enregistrement terminé', result.events.length, 'événements');
    return result;
  }

  private push(event: CreationEvent): void {
    this.events.push(event);
    this.eventCount.set(this.events.length);
  }
}
