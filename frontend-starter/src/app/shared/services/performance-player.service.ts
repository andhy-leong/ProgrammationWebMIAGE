import { inject, Injectable, signal } from '@angular/core';
import { Performance } from '../models/creation.model';
import { VisualizerService } from './visualizer.service';

/** Fondu (en secondes) vers l'effet de départ d'une création. */
const START_BLEND_SECONDS = 1;
/** Fondu (en secondes) lors d'un changement d'effet pendant la lecture. */
const EVENT_BLEND_SECONDS = 0.5;

/**
 * Rejoue une performance enregistrée : chaque événement est programmé avec
 * setTimeout à son instant `t`, puis envoyé au VisualizerService (son + image).
 * Si un enregistrement est en cours, ce qui est rejoué est aussi enregistré :
 * on peut donc superposer un pad à une nouvelle performance.
 */
@Injectable({ providedIn: 'root' })
export class PerformancePlayerService {
  private readonly visualizer = inject(VisualizerService);

  /** Identifiant de la création en cours de lecture (null si rien ne joue). */
  readonly playingId = signal<string | null>(null);

  private timers: ReturnType<typeof setTimeout>[] = [];
  private readonly activeNoteIds = new Set<string>();
  private noteCounter = 0;

  play(id: string, performance: Performance): void {
    this.stop();
    this.playingId.set(id);
    this.visualizer.selectPreset(performance.initialPreset, START_BLEND_SECONDS);

    for (const event of performance.events) {
      if (event.type === 'preset') {
        this.schedule(event.t, () => this.visualizer.selectPreset(event.preset, EVENT_BLEND_SECONDS));
      } else {
        this.schedule(event.t, () => {
          const noteId = `play-${++this.noteCounter}`;
          this.activeNoteIds.add(noteId);
          this.visualizer.noteOn(noteId, event.note, event.frequency);
          this.schedule(event.durationMs, () => this.releaseNote(noteId));
        });
      }
    }

    this.schedule(performance.durationMs, () => this.stop());
    console.debug('[Player] Lecture de', id, performance.events.length, 'événements');
  }

  /** Arrête la lecture : annule les événements programmés et coupe les notes en cours. */
  stop(): void {
    this.timers.forEach((timer) => clearTimeout(timer));
    this.timers = [];
    this.activeNoteIds.forEach((noteId) => this.visualizer.noteOff(noteId));
    this.activeNoteIds.clear();
    this.playingId.set(null);
  }

  private releaseNote(noteId: string): void {
    this.activeNoteIds.delete(noteId);
    this.visualizer.noteOff(noteId);
  }

  private schedule(delayMs: number, action: () => void): void {
    this.timers.push(setTimeout(action, delayMs));
  }
}
