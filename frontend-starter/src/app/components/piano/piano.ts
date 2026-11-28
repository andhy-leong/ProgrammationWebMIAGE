import { Component, inject, OnDestroy, signal } from '@angular/core';
import { PianoKey } from '../../shared/models/piano-key.model';
import { ImmersiveModeService } from '../../shared/services/immersive-mode.service';
import { VisualizerService } from '../../shared/services/visualizer.service';

/** Durée d'une note déclenchée au clavier sur une touche ayant le focus (Entrée). */
const TAP_NOTE_MS = 300;

/**
 * Notes du piano : de Do4 à Mi5.
 * `code` = position physique de la touche (fonctionne quelle que soit la disposition),
 * `label` = lettre affichée pour un clavier AZERTY.
 */
const NOTES: ReadonlyArray<Omit<PianoKey, 'frequency'> & { midi: number }> = [
  { note: 'Do4', midi: 60, code: 'KeyA', label: 'Q', black: false },
  { note: 'Do#4', midi: 61, code: 'KeyW', label: 'Z', black: true },
  { note: 'Ré4', midi: 62, code: 'KeyS', label: 'S', black: false },
  { note: 'Ré#4', midi: 63, code: 'KeyE', label: 'E', black: true },
  { note: 'Mi4', midi: 64, code: 'KeyD', label: 'D', black: false },
  { note: 'Fa4', midi: 65, code: 'KeyF', label: 'F', black: false },
  { note: 'Fa#4', midi: 66, code: 'KeyT', label: 'T', black: true },
  { note: 'Sol4', midi: 67, code: 'KeyG', label: 'G', black: false },
  { note: 'Sol#4', midi: 68, code: 'KeyY', label: 'Y', black: true },
  { note: 'La4', midi: 69, code: 'KeyH', label: 'H', black: false },
  { note: 'La#4', midi: 70, code: 'KeyU', label: 'U', black: true },
  { note: 'Si4', midi: 71, code: 'KeyJ', label: 'J', black: false },
  { note: 'Do5', midi: 72, code: 'KeyK', label: 'K', black: false },
  { note: 'Do#5', midi: 73, code: 'KeyO', label: 'O', black: true },
  { note: 'Ré5', midi: 74, code: 'KeyL', label: 'L', black: false },
  { note: 'Ré#5', midi: 75, code: 'KeyP', label: 'P', black: true },
  { note: 'Mi5', midi: 76, code: 'Semicolon', label: 'M', black: false },
];

/** Une touche blanche, avec la touche noire placée juste à sa droite (s'il y en a une). */
interface WhiteKeySlot {
  key: PianoKey;
  sharp: PianoKey | null;
}

@Component({
  selector: 'app-piano',
  templateUrl: './piano.html',
  styleUrl: './piano.css',
  host: {
    '(document:keydown)': 'onKeyDown($event)',
    '(document:keyup)': 'onKeyUp($event)',
    '(window:blur)': 'releaseAll()',
  },
})
export class PianoComponent implements OnDestroy {
  private readonly visualizer = inject(VisualizerService);
  private readonly immersive = inject(ImmersiveModeService);

  readonly keys: readonly PianoKey[] = NOTES.map(({ midi, ...key }) => ({
    ...key,
    // Formule standard : La4 (midi 69) = 440 Hz, chaque demi-ton multiplie par 2^(1/12)
    frequency: 440 * Math.pow(2, (midi - 69) / 12),
  }));

  readonly whiteKeys: readonly WhiteKeySlot[] = this.buildWhiteKeys();

  /** Notes actuellement enfoncées (pour l'affichage). */
  readonly pressed = signal<ReadonlySet<string>>(new Set());

  press(key: PianoKey): void {
    if (this.pressed().has(key.note)) {
      return;
    }
    this.pressed.update((set) => new Set(set).add(key.note));
    this.visualizer.noteOn(key.note, key.note, key.frequency);
    this.visualizer.triggerKeyEffect(this.keys.indexOf(key), this.keys.length);
    this.immersive.pulse();
  }

  release(key: PianoKey): void {
    if (!this.pressed().has(key.note)) {
      return;
    }
    this.pressed.update((set) => {
      const next = new Set(set);
      next.delete(key.note);
      return next;
    });
    this.visualizer.noteOff(key.note);
  }

  releaseAll(): void {
    this.keys.forEach((key) => this.release(key));
  }

  /** Souris / tactile : la note dure tant que le doigt ou le bouton reste appuyé. */
  onPointerDown(event: PointerEvent, key: PianoKey): void {
    event.preventDefault();
    this.press(key);
  }

  /** Activation au clavier d'une touche ayant le focus (Entrée) : note courte. */
  onClick(event: MouseEvent, key: PianoKey): void {
    if (event.detail !== 0) {
      return; // vrai clic souris : déjà géré par pointerdown
    }
    this.press(key);
    setTimeout(() => this.release(key), TAP_NOTE_MS);
  }

  onKeyDown(event: KeyboardEvent): void {
    const key = this.findKey(event);
    if (!key) {
      return;
    }
    event.preventDefault();
    if (!event.repeat) {
      this.press(key);
    }
  }

  onKeyUp(event: KeyboardEvent): void {
    const key = this.keys.find((k) => k.code === event.code);
    if (key) {
      this.release(key);
    }
  }

  ngOnDestroy(): void {
    this.releaseAll();
  }

  /** Retrouve la touche du piano correspondant à l'événement clavier, si elle doit jouer. */
  private findKey(event: KeyboardEvent): PianoKey | undefined {
    // On ne joue pas pendant la saisie dans un champ, ni avec un raccourci (Ctrl+…)
    const target = event.target as HTMLElement;
    const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable;
    if (typing || event.ctrlKey || event.metaKey || event.altKey) {
      return undefined;
    }
    return this.keys.find((k) => k.code === event.code);
  }

  private buildWhiteKeys(): WhiteKeySlot[] {
    return this.keys
      .map((key, index) => ({ key, next: this.keys[index + 1] }))
      .filter(({ key }) => !key.black)
      .map(({ key, next }) => ({ key, sharp: next?.black ? next : null }));
  }
}
