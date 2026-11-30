import { HttpErrorResponse, HttpEventType } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, OnDestroy, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatSnackBar } from '@angular/material/snack-bar';
import { map, startWith } from 'rxjs';
import { Track } from '../../shared/models/track.model';
import { MixDeck, TrackMixerService } from '../../shared/services/track-mixer.service';
import { TrackService } from '../../shared/services/track.service';
import {
  chainAfter,
  DECK_DEFAULTS,
  DeckSettings,
  EQ_MAX_DB,
  EQ_MIN_DB,
  exportPlan,
  filterSettings,
  mixDuration,
} from '../../shared/utils/track-mix';
import { ButterchurnVisualizerComponent } from '../butterchurn-visualizer/butterchurn-visualizer';

/** Durée du fondu enchaîné proposé par « Enchaîner B après A » (s). */
export const CHAIN_OVERLAP_SECONDS = 5;
/** Nombre de pistes demandées par page (maximum de l'API). */
const TRACKS_PAGE_SIZE = 20;
export const MIX_TITLE_MAX_LENGTH = 100;

export type DeckIndex = 0 | 1;
type KillKey = 'killBass' | 'killMid' | 'killTreble';

/** État d'une platine : piste choisie et son décodé. */
interface DeckState {
  trackId: string | null;
  buffer: AudioBuffer | null;
  loading: boolean;
  error: string | null;
}

const EMPTY_DECK: DeckState = { trackId: null, buffer: null, loading: false, error: null };

/**
 * Mixeur de deux musiques : chaque platine a son égaliseur 3 bandes (avec
 * « kill » pour retirer les basses, les médiums ou les aigus), un filtre, la
 * vitesse, le point de départ dans la piste, l'entrée dans le mix et des fondus.
 * Un crossfader dose A et B. Le mix s'écoute en direct (réglages appliqués
 * pendant la lecture) puis s'enregistre comme une nouvelle musique (WAV).
 */
@Component({
  selector: 'app-track-mixer-page',
  imports: [ReactiveFormsModule, ButterchurnVisualizerComponent],
  templateUrl: './track-mixer-page.html',
  styleUrl: './track-mixer-page.css',
})
export class TrackMixerPageComponent implements OnDestroy {
  private readonly tracksApi = inject(TrackService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);
  readonly mixer = inject(TrackMixerService);

  readonly eqMin = EQ_MIN_DB;
  readonly eqMax = EQ_MAX_DB;
  readonly deckIndexes: DeckIndex[] = [0, 1];
  readonly deckNames = ['A', 'B'];
  readonly titleMaxLength = MIX_TITLE_MAX_LENGTH;
  readonly bands: { key: 'bass' | 'mid' | 'treble'; kill: KillKey; label: string; name: string }[] = [
    { key: 'bass', kill: 'killBass', label: 'Basses', name: 'basses' },
    { key: 'mid', kill: 'killMid', label: 'Médiums', name: 'médiums' },
    { key: 'treble', kill: 'killTreble', label: 'Aigus', name: 'aigus' },
  ];

  readonly tracks = signal<Track[]>([]);
  readonly tracksLoading = signal(true);
  readonly tracksError = signal<string | null>(null);
  readonly decks = signal<DeckState[]>([EMPTY_DECK, EMPTY_DECK]);
  readonly saving = signal(false);
  readonly uploadProgress = signal(0);

  readonly trackControls = [new FormControl<string | null>(null), new FormControl<string | null>(null)];
  readonly deckForms = [this.createDeckForm(), this.createDeckForm()];
  /** Crossfader de −100 (A seule) à +100 (B seule). */
  readonly crossfader = new FormControl(0, { nonNullable: true });
  readonly title = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.maxLength(MIX_TITLE_MAX_LENGTH)],
  });
  /** Formulaire d'enregistrement (un <form> sans FormGroup rechargerait la page). */
  readonly saveForm = new FormGroup({ title: this.title });

  /** Réglages courants des deux platines, sous forme de signals. */
  readonly deckSettings = this.deckForms.map((form) =>
    toSignal(
      form.valueChanges.pipe(
        startWith(null),
        map(() => this.readSettings(form)),
      ),
      {
        initialValue: { ...DECK_DEFAULTS },
      },
    ),
  );

  readonly ready = computed(() => this.decks().every((deck) => deck.buffer !== null));
  readonly anyLoaded = computed(() => this.decks().some((deck) => deck.buffer !== null));
  readonly duration = computed(() =>
    mixDuration(
      this.decks().flatMap((deck, index) =>
        deck.buffer ? [{ duration: deck.buffer.duration, settings: this.deckSettings[index]() }] : [],
      ),
    ),
  );
  readonly plan = computed(() => exportPlan(this.duration()));

  constructor() {
    this.loadTracks();

    this.trackControls.forEach((control, index) =>
      control.valueChanges
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe((id) => void this.loadDeck(index as DeckIndex, id)),
    );
    // Réglages appliqués en direct pendant l'écoute
    this.deckForms.forEach((form, index) =>
      form.valueChanges
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(() => this.mixer.updateDeck(index, this.readSettings(form))),
    );
    this.crossfader.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((value) => this.mixer.setCrossfader(value / 100));
  }

  ngOnDestroy(): void {
    this.mixer.stop();
  }

  /** Charge toutes les musiques de l'utilisateur (page par page). */
  loadTracks(page = 1, collected: Track[] = []): void {
    this.tracksError.set(null);
    this.tracksApi.list(page, TRACKS_PAGE_SIZE).subscribe({
      next: (result) => {
        const all = [...collected, ...result.items];
        if (page < result.pages) {
          this.loadTracks(page + 1, all);
          return;
        }
        console.debug('[TrackMixer] Musiques disponibles', all.length);
        this.tracks.set(all);
        this.tracksLoading.set(false);
      },
      error: (error: HttpErrorResponse) => {
        console.error('[TrackMixer] Liste des musiques impossible à charger', error);
        this.tracksLoading.set(false);
        this.tracksError.set(error.error?.message ?? 'Impossible de charger tes musiques.');
      },
    });
  }

  /** Choix d'une piste sur une platine : téléchargement puis décodage. */
  async loadDeck(index: DeckIndex, trackId: string | null): Promise<void> {
    this.mixer.stop();
    this.patchDeck(index, { trackId, buffer: null, loading: !!trackId, error: null });
    if (!trackId) {
      return;
    }
    try {
      const buffer = await this.mixer.load(trackId);
      // L'utilisateur a choisi une autre piste entre-temps : on ignore celle-ci
      if (this.decks()[index].trackId === trackId) {
        this.patchDeck(index, { buffer, loading: false });
        this.suggestTitle();
      }
    } catch (error) {
      console.error('[TrackMixer] Piste illisible', trackId, error);
      if (this.decks()[index].trackId === trackId) {
        this.patchDeck(index, { loading: false, error: 'Impossible de lire cette musique.' });
      }
    }
  }

  togglePlay(): void {
    if (this.mixer.playing()) {
      this.mixer.stop();
      return;
    }
    this.mixer.play(this.mixDecks(), this.crossfader.value / 100);
  }

  /** Bascule une bande coupée (« kill »), par exemple retirer les basses. */
  toggleKill(index: DeckIndex, key: KillKey): void {
    const control = this.deckForms[index].controls[key];
    control.setValue(!control.value);
  }

  resetDeck(index: DeckIndex): void {
    this.deckForms[index].setValue({ ...DECK_DEFAULTS });
  }

  /** A et B en même temps, depuis le début. */
  superpose(): void {
    for (const form of this.deckForms) {
      form.patchValue({ delay: 0, fadeIn: 0, fadeOut: 0 });
    }
    this.crossfader.setValue(0);
  }

  /** B démarre à la fin de A, avec un fondu enchaîné. */
  chain(): void {
    const a = this.decks()[0].buffer;
    if (!a) {
      return;
    }
    const result = chainAfter(
      { duration: a.duration, settings: this.readSettings(this.deckForms[0]) },
      this.readSettings(this.deckForms[1]),
      CHAIN_OVERLAP_SECONDS,
    );
    this.deckForms[0].patchValue({ fadeOut: result.a.fadeOut });
    this.deckForms[1].patchValue({ delay: result.b.delay, fadeIn: result.b.fadeIn });
    this.crossfader.setValue(0);
  }

  /** Calcule le mix et l'enregistre comme une nouvelle musique. */
  async save(): Promise<void> {
    this.title.markAsTouched();
    if (!this.ready() || this.title.invalid || this.saving()) {
      return;
    }
    this.mixer.stop();
    this.saving.set(true);
    this.uploadProgress.set(0);

    try {
      const rendered = await this.mixer.render(this.mixDecks() as MixDeck[], this.crossfader.value / 100);
      const title = this.title.value.trim();
      const file = new File([rendered.blob], `${safeFileName(title)}.wav`, { type: 'audio/wav' });
      console.debug('[TrackMixer] Mix calculé', file.size, 'octets');

      this.tracksApi.upload(file, title).subscribe({
        next: (event) => {
          if (event.type === HttpEventType.UploadProgress && event.total) {
            this.uploadProgress.set(Math.round((100 * event.loaded) / event.total));
          } else if (event.type === HttpEventType.Response && event.body) {
            const track = event.body;
            this.saving.set(false);
            this.tracks.update((list) => [track, ...list]);
            const note = rendered.truncated ? ' (coupé à la taille maximale)' : '';
            this.snackBar.open(`Mix « ${track.title} » ajouté à tes musiques${note}.`, 'OK', { duration: 4000 });
          }
        },
        error: (error: HttpErrorResponse) => this.saveFailed(error.error?.message ?? 'Envoi du mix impossible.', error),
      });
    } catch (error) {
      this.saveFailed('Calcul du mix impossible.', error);
    }
  }

  filterLabel(index: DeckIndex): string {
    const value = this.deckSettings[index]().filter;
    if (value === 0) {
      return 'aucun';
    }
    const { type, frequency } = filterSettings(value);
    return `${type === 'lowpass' ? 'étouffé' : 'aminci'} (${frequency} Hz)`;
  }

  trackTitle(index: DeckIndex): string {
    const id = this.decks()[index].trackId;
    return this.tracks().find((track) => track.id === id)?.title ?? '';
  }

  formatTime(seconds: number): string {
    const total = Math.max(0, Math.round(seconds));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  }

  private mixDecks(): (MixDeck | null)[] {
    return this.decks().map((deck, index) =>
      deck.buffer ? { buffer: deck.buffer, settings: this.readSettings(this.deckForms[index]) } : null,
    );
  }

  private suggestTitle(): void {
    if (this.title.dirty || !this.ready()) {
      return;
    }
    this.title.setValue(`Mix ${this.trackTitle(0)} + ${this.trackTitle(1)}`.slice(0, MIX_TITLE_MAX_LENGTH));
  }

  private saveFailed(message: string, error: unknown): void {
    console.error('[TrackMixer] Enregistrement du mix impossible', error);
    this.saving.set(false);
    this.snackBar.open(message, 'Fermer', { duration: 5000 });
  }

  private patchDeck(index: DeckIndex, patch: Partial<DeckState>): void {
    this.decks.update((decks) => decks.map((deck, i) => (i === index ? { ...deck, ...patch } : deck)));
  }

  private createDeckForm() {
    return this.fb.group({ ...DECK_DEFAULTS });
  }

  /** Valeurs du formulaire, avec 0 pour un champ numérique vidé. */
  private readSettings(form: FormGroup): DeckSettings {
    const raw = form.getRawValue() as Record<keyof DeckSettings, number | boolean | null>;
    const positive = (key: keyof DeckSettings) => Math.max(0, Number(raw[key]) || 0);
    return {
      volume: positive('volume'),
      bass: Number(raw.bass) || 0,
      mid: Number(raw.mid) || 0,
      treble: Number(raw.treble) || 0,
      killBass: !!raw.killBass,
      killMid: !!raw.killMid,
      killTreble: !!raw.killTreble,
      filter: Number(raw.filter) || 0,
      speed: Math.min(2, Math.max(0.5, Number(raw.speed) || 1)),
      trimStart: positive('trimStart'),
      delay: positive('delay'),
      fadeIn: positive('fadeIn'),
      fadeOut: positive('fadeOut'),
    };
  }
}

/** Nom de fichier sans caractères gênants. */
function safeFileName(title: string): string {
  return (
    title
      .replace(/[^\p{L}\p{N} _-]+/gu, '')
      .trim()
      .slice(0, 60) || 'mix'
  );
}
