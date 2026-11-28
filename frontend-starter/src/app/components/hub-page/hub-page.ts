import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, OnDestroy, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatSnackBar } from '@angular/material/snack-bar';
import { debounceTime, distinctUntilChanged } from 'rxjs';
import { Creation, HubCreation } from '../../shared/models/creation.model';
import { AuthService } from '../../shared/services/auth.service';
import { CreationService } from '../../shared/services/creation.service';
import { FriendService } from '../../shared/services/friend.service';
import { PerformancePlayerService } from '../../shared/services/performance-player.service';
import { VisualizerService } from '../../shared/services/visualizer.service';
import { ButterchurnVisualizerComponent } from '../butterchurn-visualizer/butterchurn-visualizer';
import { CreationMixerComponent, MixResult, MixSource } from '../creation-mixer/creation-mixer';
import { FriendsPanelComponent } from '../friends-panel/friends-panel';

/** Délai avant de lancer la recherche pendant la frappe. */
export const SEARCH_DEBOUNCE_MS = 300;
/** Même limite que l'API (paramètre q). */
export const HUB_QUERY_MAX_LENGTH = 100;
/** Taille d'une page renvoyée par l'API (hub et activité). */
export const HUB_PAGE_SIZE = 24;

export type HubTab = 'recent' | 'friends';

/**
 * Hub : créations publiées par tous les utilisateurs (les plus récentes
 * d'abord) avec recherche par titre, et onglet « Amis » (gestion des amis et
 * activité de leurs créations partagées). Chaque création peut être écoutée
 * dans le visualiseur et remixée avec ses propres créations.
 */
@Component({
  selector: 'app-hub-page',
  imports: [ReactiveFormsModule, ButterchurnVisualizerComponent, CreationMixerComponent, FriendsPanelComponent],
  templateUrl: './hub-page.html',
  styleUrl: './hub-page.css',
})
export class HubPageComponent implements OnDestroy {
  private readonly api = inject(CreationService);
  private readonly friendsApi = inject(FriendService);
  private readonly auth = inject(AuthService);
  private readonly visualizer = inject(VisualizerService);
  private readonly snackBar = inject(MatSnackBar);
  readonly player = inject(PerformancePlayerService);

  readonly search = new FormControl('', {
    nonNullable: true,
    validators: [Validators.maxLength(HUB_QUERY_MAX_LENGTH)],
  });
  readonly maxQueryLength = HUB_QUERY_MAX_LENGTH;

  readonly creations = signal<HubCreation[]>([]);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  /** Texte de la dernière recherche affichée ('' = créations récentes). */
  readonly query = signal('');
  /** Une page complète a été reçue : il peut y en avoir d'autres. */
  readonly hasMore = signal(false);
  readonly loadingMore = signal(false);

  readonly tab = signal<HubTab>('recent');
  /** Activité des amis (chargée à la première ouverture de l'onglet). */
  readonly activity = signal<HubCreation[] | null>(null);
  readonly activityError = signal<string | null>(null);
  readonly activityHasMore = signal(false);

  /** Les créations affichées dans la grille selon l'onglet. */
  readonly displayed = computed(() => (this.tab() === 'friends' ? (this.activity() ?? []) : this.creations()));
  /** Bouton « Voir plus » de l'onglet affiché. */
  readonly canLoadMore = computed(() => (this.tab() === 'friends' ? this.activityHasMore() : this.hasMore()));

  /** Création publique choisie pour un remix, et mes créations pour la mixer avec. */
  readonly remixTarget = signal<HubCreation | null>(null);
  readonly myCreations = signal<Creation[]>([]);
  readonly savingMix = signal(false);

  readonly mixChoices = computed<MixSource[]>(() => {
    const target = this.remixTarget();
    return target ? [target, ...this.myCreations().filter((c) => c.id !== target.id)] : [];
  });

  private readonly currentUserId = computed(() => this.auth.currentUser()?.id ?? null);

  /** Numéro de la dernière requête : une réponse plus ancienne arrivée en retard est ignorée. */
  private requestId = 0;
  private activityRequestId = 0;

  constructor() {
    this.load('');
    this.search.valueChanges
      .pipe(debounceTime(SEARCH_DEBOUNCE_MS), distinctUntilChanged(), takeUntilDestroyed(inject(DestroyRef)))
      .subscribe((q) => {
        if (this.search.valid) {
          this.load(q);
        }
      });
  }

  load(q: string): void {
    const requestId = ++this.requestId;
    const query = q.trim();
    this.loading.set(true);
    this.error.set(null);
    this.api.hub(query).subscribe({
      next: (list) => {
        if (requestId !== this.requestId) {
          return;
        }
        console.debug('[HubPage] Créations publiques chargées', list.length, query);
        this.creations.set(list);
        this.query.set(query);
        this.hasMore.set(list.length >= HUB_PAGE_SIZE);
        this.loading.set(false);
      },
      error: (error: HttpErrorResponse) => {
        if (requestId !== this.requestId) {
          return;
        }
        console.error('[HubPage] Chargement du hub impossible', error);
        this.error.set(error.error?.message ?? 'Impossible de charger le hub.');
        this.loading.set(false);
      },
    });
  }

  /** Page suivante de l'onglet affiché, à partir de la dernière création reçue. */
  loadMore(): void {
    const list = this.displayed();
    const last = list[list.length - 1];
    if (!last || this.loadingMore()) {
      return;
    }
    this.loadingMore.set(true);

    if (this.tab() === 'friends') {
      const requestId = this.activityRequestId;
      this.friendsApi.activity(last.createdAt).subscribe({
        next: (page) => {
          this.loadingMore.set(false);
          if (requestId === this.activityRequestId) {
            this.activity.update((current) => [...(current ?? []), ...page]);
            this.activityHasMore.set(page.length >= HUB_PAGE_SIZE);
          }
        },
        error: (error: HttpErrorResponse) => this.loadMoreFailed(error),
      });
      return;
    }

    // Une nouvelle recherche lancée entre-temps rend cette page inutile
    const requestId = this.requestId;
    this.api.hub(this.query(), last.createdAt).subscribe({
      next: (page) => {
        this.loadingMore.set(false);
        if (requestId === this.requestId) {
          console.debug('[HubPage] Page suivante chargée', page.length);
          this.creations.update((current) => [...current, ...page]);
          this.hasMore.set(page.length >= HUB_PAGE_SIZE);
        }
      },
      error: (error: HttpErrorResponse) => this.loadMoreFailed(error),
    });
  }

  /** Onglets au clavier (motif WAI-ARIA) : flèches gauche/droite, Début et Fin. */
  onTabKeydown(event: KeyboardEvent): void {
    const tabs: HubTab[] = ['recent', 'friends'];
    const index = tabs.indexOf(this.tab());
    const targets: Record<string, HubTab> = {
      ArrowRight: tabs[(index + 1) % tabs.length],
      ArrowLeft: tabs[(index - 1 + tabs.length) % tabs.length],
      Home: tabs[0],
      End: tabs[tabs.length - 1],
    };
    const target = targets[event.key];
    if (!target) {
      return;
    }
    event.preventDefault();
    this.selectTab(target);
    (event.currentTarget as HTMLElement).querySelector<HTMLElement>(`#tab-${target}`)?.focus();
  }

  selectTab(tab: HubTab): void {
    this.tab.set(tab);
    if (tab === 'friends' && this.activity() === null) {
      this.loadActivity();
    }
  }

  loadActivity(): void {
    const requestId = ++this.activityRequestId;
    this.activityError.set(null);
    this.friendsApi.activity().subscribe({
      next: (list) => {
        if (requestId !== this.activityRequestId) {
          return;
        }
        console.debug('[HubPage] Activité des amis chargée', list.length);
        this.activity.set(list);
        this.activityHasMore.set(list.length >= HUB_PAGE_SIZE);
      },
      error: (error: HttpErrorResponse) => {
        if (requestId !== this.activityRequestId) {
          return;
        }
        console.error("[HubPage] Chargement de l'activité impossible", error);
        this.activityError.set(error.error?.message ?? "Impossible de charger l'activité de tes amis.");
        this.activity.set([]);
      },
    });
  }

  private loadMoreFailed(error: HttpErrorResponse): void {
    console.error('[HubPage] Page suivante impossible à charger', error);
    this.loadingMore.set(false);
    this.snackBar.open(error.error?.message ?? 'Impossible de charger la suite.', 'Fermer', { duration: 4000 });
  }

  clearSearch(): void {
    this.search.setValue('');
  }

  togglePlay(creation: HubCreation): void {
    if (this.player.playingId() === creation.id) {
      this.player.stop();
    } else {
      this.player.play(creation.id, creation);
    }
  }

  /** Ouvre le panneau de mix avec cette création en A ; charge mes créations pour choisir B. */
  openRemix(creation: HubCreation): void {
    this.remixTarget.set(creation);
    this.api.list().subscribe({
      next: (list) => this.myCreations.set(list),
      error: (error: HttpErrorResponse) => {
        console.error('[HubPage] Chargement de mes créations impossible', error);
        this.snackBar.open('Impossible de charger tes créations.', 'Fermer', { duration: 4000 });
      },
    });
  }

  closeRemix(): void {
    this.remixTarget.set(null);
  }

  /** Enregistre le mix dans mes créations (bibliothèque, sans pad). */
  async saveMix(mix: MixResult): Promise<void> {
    if (this.savingMix()) {
      return;
    }
    this.savingMix.set(true);
    const thumbnail = await this.visualizer.captureThumbnail();
    this.api.create({ ...mix.performance, title: mix.title, thumbnail, slot: null, remixOf: mix.remixOf }).subscribe({
      next: (created) => {
        console.debug('[HubPage] Remix enregistré', created.id);
        this.savingMix.set(false);
        this.remixTarget.set(null);
        this.snackBar.open(`« ${created.title} » ajouté à tes créations (page Backing tracks).`, 'Fermer', {
          duration: 4000,
        });
      },
      error: (error: HttpErrorResponse) => {
        console.error('[HubPage] Enregistrement du remix impossible', error);
        this.savingMix.set(false);
        this.snackBar.open(error.error?.message ?? "Impossible d'enregistrer le remix.", 'Fermer', {
          duration: 4000,
        });
      },
    });
  }

  isMine(creation: HubCreation): boolean {
    return creation.ownerId === this.currentUserId();
  }

  formatDuration(ms: number): string {
    const totalSeconds = Math.floor(ms / 1000);
    return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
  }

  formatDate(iso: string): string {
    return new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  }

  ngOnDestroy(): void {
    this.player.stop();
  }
}
