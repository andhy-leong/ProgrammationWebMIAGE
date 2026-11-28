import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, OnDestroy, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Creation, Performance, SLOT_COUNT } from '../../shared/models/creation.model';
import { CreationService } from '../../shared/services/creation.service';
import { PerformancePlayerService } from '../../shared/services/performance-player.service';
import { MAX_RECORDING_MS, RecorderService } from '../../shared/services/recorder.service';
import { VisualizerService } from '../../shared/services/visualizer.service';
import { nextVisibility, VISIBILITY_INFO } from '../../shared/utils/visibility';
import { CreationMixerComponent, MixResult } from '../creation-mixer/creation-mixer';

/** Fréquence de rafraîchissement du chronomètre d'enregistrement. */
const TIMER_INTERVAL_MS = 250;

interface Pad {
  slot: number;
  creation: Creation | null;
}

/** Une performance tout juste enregistrée, en attente d'être nommée et sauvegardée. */
interface PendingCreation {
  performance: Performance;
  thumbnail: string | null;
  /** Rempli pour un mix : les deux créations d'origine. */
  remixOf: string[];
}

/**
 * Barre d'enregistrement + 8 emplacements (pads) pour ranger et rejouer
 * ses créations Butterchurn.
 */
@Component({
  selector: 'app-creation-pads',
  imports: [ReactiveFormsModule, CreationMixerComponent],
  templateUrl: './creation-pads.html',
  styleUrl: './creation-pads.css',
})
export class CreationPadsComponent implements OnDestroy {
  private readonly api = inject(CreationService);
  private readonly visualizer = inject(VisualizerService);
  private readonly snackBar = inject(MatSnackBar);
  readonly recorder = inject(RecorderService);
  readonly player = inject(PerformancePlayerService);

  readonly creations = signal<Creation[]>([]);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly elapsed = signal(0);
  readonly pending = signal<PendingCreation | null>(null);
  readonly saving = signal(false);
  /** Création en cours de modification (pour désactiver ses boutons). */
  readonly busyId = signal<string | null>(null);

  readonly canRecord = computed(() => this.visualizer.ready() && !this.pending());

  readonly pads = computed<Pad[]>(() =>
    Array.from({ length: SLOT_COUNT }, (_, slot) => ({
      slot,
      creation: this.creations().find((c) => c.slot === slot) ?? null,
    })),
  );

  /** Créations qui ne sont rangées dans aucun pad. */
  readonly library = computed(() => this.creations().filter((c) => c.slot === null));

  readonly saveForm = new FormGroup({
    title: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(80)],
    }),
    slot: new FormControl<number | null>(null),
  });

  private timerId: ReturnType<typeof setInterval> | undefined;

  constructor() {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.api.list().subscribe({
      next: (list) => {
        console.debug('[CreationPads] Créations chargées', list.length);
        this.creations.set(list);
        this.loading.set(false);
      },
      error: (error: HttpErrorResponse) => {
        console.error('[CreationPads] Chargement impossible', error);
        this.error.set(error.error?.message ?? 'Impossible de charger vos créations.');
        this.loading.set(false);
      },
    });
  }

  startRecording(): void {
    if (!this.canRecord()) {
      return;
    }
    this.recorder.start(this.visualizer.currentPreset());
    this.elapsed.set(0);
    this.timerId = setInterval(() => {
      this.elapsed.set(this.recorder.elapsed());
      if (this.recorder.elapsed() >= MAX_RECORDING_MS) {
        void this.stopRecording();
      }
    }, TIMER_INTERVAL_MS);
  }

  async stopRecording(): Promise<void> {
    clearInterval(this.timerId);
    const performance = this.recorder.stop();
    if (!performance) {
      return;
    }
    const thumbnail = await this.visualizer.captureThumbnail();
    this.openSaveForm(
      { performance, thumbnail, remixOf: [] },
      `Création du ${new Date().toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}`,
    );
  }

  /** Le panneau de mix a produit une superposition : on propose de la sauvegarder comme une création. */
  async keepMix(mix: MixResult): Promise<void> {
    if (this.pending() || this.recorder.recording()) {
      return;
    }
    const thumbnail = await this.visualizer.captureThumbnail();
    this.openSaveForm({ performance: mix.performance, thumbnail, remixOf: mix.remixOf }, mix.title);
  }

  /** Titre d'une création d'origine d'un mix (ou un libellé neutre si elle a été supprimée). */
  sourceTitle(id: string): string {
    return this.creations().find((c) => c.id === id)?.title ?? 'création supprimée';
  }

  save(): void {
    const pending = this.pending();
    if (!pending || this.saveForm.invalid || this.saving()) {
      this.saveForm.markAllAsTouched();
      return;
    }
    const { title, slot } = this.saveForm.getRawValue();
    this.saving.set(true);

    this.api
      .create({
        ...pending.performance,
        title: title.trim(),
        thumbnail: pending.thumbnail,
        slot,
        remixOf: pending.remixOf,
      })
      .subscribe({
        next: (created) => {
          console.debug('[CreationPads] Création enregistrée', created.id);
          this.creations.update((list) => [
            created,
            ...list.map((c) => (slot !== null && c.slot === slot ? { ...c, slot: null } : c)),
          ]);
          this.pending.set(null);
          this.saving.set(false);
          this.snackBar.open(`« ${created.title} » enregistrée.`, 'Fermer', {
            duration: 3000,
          });
        },
        error: (error: HttpErrorResponse) => {
          console.error('[CreationPads] Enregistrement impossible', error);
          this.saving.set(false);
          this.snackBar.open(error.error?.message ?? "Impossible d'enregistrer la création.", 'Fermer', {
            duration: 4000,
          });
        },
      });
  }

  discard(): void {
    this.pending.set(null);
  }

  togglePlay(creation: Creation): void {
    if (this.player.playingId() === creation.id) {
      this.player.stop();
    } else {
      this.player.play(creation.id, creation);
    }
  }

  /** Range une création dans le pad choisi dans la liste déroulante. */
  assignSlot(creation: Creation, event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    this.updateSlot(creation, value === '' ? null : Number(value));
  }

  removeFromPad(creation: Creation): void {
    this.updateSlot(creation, null);
  }

  readonly visibilityInfo = VISIBILITY_INFO;

  /** Libellé du bouton de visibilité : l'état actuel et ce que fait un clic. */
  visibilityLabel(creation: Creation): string {
    const next = VISIBILITY_INFO[nextVisibility(creation.visibility)].label.toLowerCase();
    return `${creation.title} : ${VISIBILITY_INFO[creation.visibility].label.toLowerCase()}. Passer en « ${next} »`;
  }

  /** Change la visibilité : privée → amis → publique → privée (repasser en privée arrête le partage). */
  cycleVisibility(creation: Creation): void {
    const visibility = nextVisibility(creation.visibility);
    this.busyId.set(creation.id);
    this.api.setVisibility(creation.id, visibility).subscribe({
      next: (updated) => {
        console.debug('[CreationPads] Visibilité changée', updated.id, updated.visibility);
        this.creations.update((list) => list.map((c) => (c.id === updated.id ? updated : c)));
        this.busyId.set(null);
        const messages = {
          private: `« ${updated.title} » est de nouveau privée : plus aucun partage.`,
          friends: `« ${updated.title} » est partagée avec tes amis.`,
          public: `« ${updated.title} » est publiée dans le hub.`,
        };
        this.snackBar.open(messages[updated.visibility], 'Fermer', { duration: 3000 });
      },
      error: (error: HttpErrorResponse) => {
        console.error('[CreationPads] Changement de visibilité impossible', error);
        this.busyId.set(null);
        this.snackBar.open(error.error?.message ?? 'Impossible de changer la visibilité.', 'Fermer', {
          duration: 4000,
        });
      },
    });
  }

  deleteCreation(creation: Creation): void {
    if (!window.confirm(`Supprimer définitivement la création « ${creation.title} » ?`)) {
      return;
    }
    if (this.player.playingId() === creation.id) {
      this.player.stop();
    }
    this.busyId.set(creation.id);
    this.api.delete(creation.id).subscribe({
      next: () => {
        this.creations.update((list) => list.filter((c) => c.id !== creation.id));
        this.busyId.set(null);
      },
      error: (error: HttpErrorResponse) => {
        console.error('[CreationPads] Suppression impossible', error);
        this.busyId.set(null);
        this.snackBar.open(error.error?.message ?? 'Impossible de supprimer la création.', 'Fermer', {
          duration: 4000,
        });
      },
    });
  }

  formatDuration(ms: number): string {
    const totalSeconds = Math.floor(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = String(totalSeconds % 60).padStart(2, '0');
    return `${minutes}:${seconds}`;
  }

  ngOnDestroy(): void {
    clearInterval(this.timerId);
    this.recorder.stop();
    this.player.stop();
  }

  private openSaveForm(pending: PendingCreation, title: string): void {
    this.pending.set(pending);
    const freePad = this.pads().find((pad) => !pad.creation);
    this.saveForm.reset({
      title: title.slice(0, 80),
      slot: freePad?.slot ?? null,
    });
  }

  private updateSlot(creation: Creation, slot: number | null): void {
    this.busyId.set(creation.id);
    this.api.setSlot(creation.id, slot).subscribe({
      next: (updated) => {
        // Le pad ne contient qu'une création : l'ancienne occupante est libérée
        this.creations.update((list) =>
          list.map((c) => {
            if (c.id === updated.id) {
              return updated;
            }
            return slot !== null && c.slot === slot ? { ...c, slot: null } : c;
          }),
        );
        this.busyId.set(null);
      },
      error: (error: HttpErrorResponse) => {
        console.error('[CreationPads] Changement de pad impossible', error);
        this.busyId.set(null);
        this.snackBar.open(error.error?.message ?? 'Impossible de ranger la création.', 'Fermer', { duration: 4000 });
      },
    });
  }
}
