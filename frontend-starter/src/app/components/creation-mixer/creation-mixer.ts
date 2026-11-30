import { Component, computed, effect, inject, input, OnDestroy, output } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Creation, MAX_CREATION_DURATION_MS, Performance } from '../../shared/models/creation.model';
import { PerformancePlayerService } from '../../shared/services/performance-player.service';
import { chainPerformances, mixPerformances } from '../../shared/utils/mix-performances';

/** Identifiant de lecture de l'aperçu (distinct de celui des créations). */
export const MIX_PREVIEW_ID = 'mix-preview';

/** Ce dont le mix a besoin : une création personnelle ou une création publique du hub. */
export type MixSource = Pick<Creation, 'id' | 'title' | 'durationMs' | 'initialPreset' | 'events'>;

/**
 * Façon de combiner A et B :
 * - `overlay` : superposition, B démarre `offsetSeconds` après le début de A ;
 * - `chain` : addition, B démarre à la fin de A (après `gapSeconds` de pause).
 */
export type MixMode = 'overlay' | 'chain';

/** Mix prêt à être nommé et sauvegardé par le composant parent. */
export interface MixResult {
  performance: Performance;
  remixOf: string[];
  title: string;
}

/**
 * Panneau « Mixer A + B » : superpose deux créations (B peut démarrer plus tard)
 * ou les met à la suite (A puis B), permet d'écouter le résultat, puis le
 * transmet au parent pour la sauvegarde.
 */
@Component({
  selector: 'app-creation-mixer',
  imports: [ReactiveFormsModule],
  templateUrl: './creation-mixer.html',
  styleUrl: './creation-mixer.css',
})
export class CreationMixerComponent implements OnDestroy {
  readonly player = inject(PerformancePlayerService);

  readonly creations = input.required<readonly MixSource[]>();
  /** Désactive la sauvegarde (une autre création attend déjà d'être enregistrée). */
  readonly disabled = input(false);
  /** Création choisie d'office comme A (ex. : « Remixer » depuis le hub). */
  readonly initialA = input<string | null>(null);
  /** Affiche le panneau déplié. */
  readonly open = input(false);
  readonly mixReady = output<MixResult>();

  readonly maxOffsetSeconds = MAX_CREATION_DURATION_MS / 1000;

  readonly form = new FormGroup({
    a: new FormControl<string | null>(null, Validators.required),
    b: new FormControl<string | null>(null, Validators.required),
    mode: new FormControl<MixMode>('overlay', { nonNullable: true }),
    offsetSeconds: new FormControl(0, {
      nonNullable: true,
      validators: [Validators.required, Validators.min(0), Validators.max(this.maxOffsetSeconds)],
    }),
    /** Pause entre la fin de A et le début de B (mode addition). */
    gapSeconds: new FormControl(0, {
      nonNullable: true,
      validators: [Validators.required, Validators.min(0), Validators.max(this.maxOffsetSeconds)],
    }),
  });

  private readonly formValue = toSignal(this.form.valueChanges, {
    initialValue: this.form.getRawValue(),
  });

  private readonly sources = computed(() => {
    const { a, b } = this.formValue();
    const list = this.creations();
    return {
      a: list.find((c) => c.id === a) ?? null,
      b: list.find((c) => c.id === b) ?? null,
    };
  });

  readonly mode = computed<MixMode>(() => this.formValue().mode ?? 'overlay');

  /** Le mix calculé en direct (null tant que A et B ne sont pas choisies ou que le décalage est invalide). */
  readonly mix = computed<Performance | null>(() => {
    const { a, b } = this.sources();
    const value = this.formValue();
    const chain = this.mode() === 'chain';
    const seconds = Number(chain ? value.gapSeconds : value.offsetSeconds);
    if (!a || !b || !Number.isFinite(seconds) || seconds < 0 || seconds > this.maxOffsetSeconds) {
      return null;
    }
    return chain ? chainPerformances(a, b, seconds * 1000) : mixPerformances(a, b, seconds * 1000);
  });

  constructor() {
    effect(() => {
      const id = this.initialA();
      if (id) {
        this.form.controls.a.setValue(id);
      }
    });
  }

  readonly previewing = computed(() => this.player.playingId() === MIX_PREVIEW_ID);

  togglePreview(): void {
    const mix = this.mix();
    if (this.previewing()) {
      this.player.stop();
    } else if (mix) {
      this.player.play(MIX_PREVIEW_ID, mix);
    }
  }

  save(): void {
    const mix = this.mix();
    const { a, b } = this.sources();
    if (!mix || !a || !b || this.disabled()) {
      this.form.markAllAsTouched();
      return;
    }
    if (this.previewing()) {
      this.player.stop();
    }
    const chain = this.mode() === 'chain';
    console.debug('[CreationMixer] Mix prêt', {
      mode: this.mode(),
      a: a.id,
      b: b.id,
      events: mix.events.length,
    });
    this.mixReady.emit({
      performance: mix,
      remixOf: [a.id, b.id],
      // Addition : « P1 + P2 » ; superposition : « Mix P1 + P2 »
      title: `${chain ? '' : 'Mix '}${a.title} + ${b.title}`.slice(0, 80),
    });
  }

  formatDuration(ms: number): string {
    const totalSeconds = Math.floor(ms / 1000);
    return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
  }

  ngOnDestroy(): void {
    if (this.previewing()) {
      this.player.stop();
    }
  }
}
