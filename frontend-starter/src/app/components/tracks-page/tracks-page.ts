import { DatePipe } from '@angular/common';
import { HttpErrorResponse, HttpEventType } from '@angular/common/http';
import { Component, computed, effect, inject, OnDestroy, signal, untracked } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { Track } from '../../shared/models/track.model';
import { FileSizePipe } from '../../shared/pipes/file-size.pipe';
import { HistoryService } from '../../shared/services/history.service';
import { PlayerService } from '../../shared/services/player.service';
import { QueueActionsService } from '../../shared/services/queue-actions.service';
import { TrackService } from '../../shared/services/track.service';
import { BulkUploadComponent } from '../bulk-upload/bulk-upload';
import { ButterchurnVisualizerComponent } from '../butterchurn-visualizer/butterchurn-visualizer';
import { CreationPadsComponent } from '../creation-pads/creation-pads';
import { IconComponent } from '../icon/icon';
import { PianoComponent } from '../piano/piano';

@Component({
  imports: [
    ReactiveFormsModule,
    MatPaginatorModule,
    MatSnackBarModule,
    DatePipe,
    FileSizePipe,
    ButterchurnVisualizerComponent,
    PianoComponent,
    CreationPadsComponent,
    IconComponent,
    BulkUploadComponent,
  ],
  templateUrl: './tracks-page.html',
  styleUrl: './tracks-page.css',
})
export class TracksPageComponent implements OnDestroy {
  private readonly service = inject(TrackService);
  private readonly snackBar = inject(MatSnackBar);
  /**
   * Lecteur partagé par toute l'app : la lecture, la file d'attente, l'aléatoire,
   * la répétition et la touche Espace sont gérés dans PlayerService.
   */
  readonly player = inject(PlayerService);
  private readonly queueActions = inject(QueueActionsService);
  private readonly history = inject(HistoryService);


  readonly tracks = signal<Track[]>([]);
  readonly page = signal(1);
  readonly pages = signal(1);
  readonly total = signal(0);
  readonly limit = signal(5);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly uploading = signal(false);
  readonly uploadProgress = signal(0);
  readonly uploadSuccess = signal<string | null>(null);
  readonly uploadError = signal<string | null>(null);
  readonly deletingTrackId = signal<string | null>(null);
  // Identifiant de la piste en cours de renommage (pour afficher ⏳ sur son bouton)
  readonly renamingTrackId = signal<string | null>(null);

  // Liste des pistes mises en favoris (affichée dans la section « Mes favoris »)
  readonly favorites = signal<Track[]>([]);
  readonly title = new FormControl('', { nonNullable: true });

  coverFile?: File;
  readonly coverPreviewUrl = signal<string | null>(null);


  // Signaux de filtrage et tri
  readonly searchFilter = signal('');
  readonly sortBy = signal<
    'date-desc' | 'date-asc' | 'title-asc' | 'title-desc' | 'size-asc' | 'size-desc' | 'plays-desc'
  >('date-desc');
  readonly sizeFilter = signal<'all' | 'small' | 'medium' | 'large'>('all');

  /** Nombre d'écoutes de chaque piste (calculé par le serveur à partir de l'historique). */
  readonly playCounts = signal<Record<string, number>>({});

  readonly hasActiveFilters = computed(() => {
    return this.searchFilter().trim().length > 0 || this.sortBy() !== 'date-desc' || this.sizeFilter() !== 'all';
  });

  readonly filteredTracks = computed(() => {
    const query = this.searchFilter().trim().toLowerCase();
    const sort = this.sortBy();
    const size = this.sizeFilter();
    const counts = this.playCounts();

    let result = [...this.tracks()];

    // 1. Filtrage textuel (titre et nom original du fichier)
    if (query) {
      result = result.filter(
        (t) =>
          t.title.toLowerCase().includes(query) ||
          t.originalName.toLowerCase().includes(query)
      );
    }

    // 2. Filtrage par tranche de taille
    if (size === 'small') {
      result = result.filter((t) => t.size < 1024 * 1024);
    } else if (size === 'medium') {
      result = result.filter((t) => t.size >= 1024 * 1024 && t.size <= 5 * 1024 * 1024);
    } else if (size === 'large') {
      result = result.filter((t) => t.size > 5 * 1024 * 1024);
    }

    // 3. Tri
    result.sort((a, b) => {
      switch (sort) {
        case 'title-asc':
          return a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' });
        case 'title-desc':
          return b.title.localeCompare(a.title, 'fr', { sensitivity: 'base' });
        case 'size-asc':
          return a.size - b.size;
        case 'size-desc':
          return b.size - a.size;
        case 'plays-desc': {
          // Le plus écouté en premier ; à égalité, le plus récent d'abord
          const difference = (counts[b.id] ?? 0) - (counts[a.id] ?? 0);
          return difference !== 0 ? difference : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        }
        case 'date-asc':
          return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        case 'date-desc':
        default:
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
    });

    return result;
  });

  file?: File;

  constructor() {
    this.load();
    this.loadFavorites();

    // Compteurs d'écoute : chargés au début, puis à chaque nouvelle écoute enregistrée
    effect(() => {
      this.history.version();
      untracked(() => this.loadPlayCounts());
    });
  }

  loadPlayCounts(): void {
    this.history.counts().subscribe({
      next: (counts) => this.playCounts.set(counts),
      error: (error) => console.error("[TracksPage] Compteurs d'écoute indisponibles", error),
    });
  }

  /** Texte « 3 écoutes » affiché sous le titre (vide si la piste n'a jamais été écoutée). */
  playCountLabel(track: Track): string {
    const count = this.playCounts()[track.id] ?? 0;
    if (count === 0) {
      return '';
    }
    return count === 1 ? '1 écoute' : `${count} écoutes`;
  }

  // Charge la liste des favoris depuis le serveur
  loadFavorites(): void {
    this.service.favorites().subscribe({
      next: (list) => this.favorites.set(list),
      error: (error) => console.error('[TracksPage] Chargement des favoris impossible', error),
    });
  }

  // Appelée quand l'utilisateur clique sur l'étoile ☆ / ★
  toggleFavorite(track: Track): void {
    // Si la piste est déjà en favoris, on la retire. Sinon, on l'ajoute.
    const newValue = !track.isFavorite;

    this.service.setFavorite(track.id, newValue).subscribe({
      next: () => {
        // On met à jour l'étoile dans la liste « Mes pistes »
        this.tracks.update((list) =>
          list.map((t) => (t.id === track.id ? { ...t, isFavorite: newValue } : t))
        );
        // On recharge la section « Mes favoris »
        this.loadFavorites();
      },
      error: (error: HttpErrorResponse) => {
        console.error('[TracksPage] Favori impossible', error);
        const message = error.error?.message ?? 'Impossible de modifier les favoris.';
        this.snackBar.open(message, 'Fermer', { duration: 4000 });
      },
    });
  }

  setSearch(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.searchFilter.set(input.value);
  }

  setSort(event: Event): void {
    const select = event.target as HTMLSelectElement;
    this.sortBy.set(select.value as any);
  }

  setSizeFilter(event: Event): void {
    const select = event.target as HTMLSelectElement;
    this.sizeFilter.set(select.value as any);
  }

  resetFilters(): void {
    this.searchFilter.set('');
    this.sortBy.set('date-desc');
    this.sizeFilter.set('all');
  }


  choose(event: Event): void {
    this.file = (event.target as HTMLInputElement).files?.[0];
    this.uploadSuccess.set(null);
    this.uploadError.set(null);
    this.uploadProgress.set(0);
    console.debug('[TracksPage] Fichier sélectionné', this.file?.name);
  }

  chooseCover(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.coverFile = input.files?.[0];
    const oldUrl = this.coverPreviewUrl();
    if (oldUrl) URL.revokeObjectURL(oldUrl);
    if (this.coverFile) {
      this.coverPreviewUrl.set(URL.createObjectURL(this.coverFile));
    } else {
      this.coverPreviewUrl.set(null);
    }
    console.debug('[TracksPage] Image de couverture sélectionnée', this.coverFile?.name);
  }

  readonly coverMessage = signal<string | null>(null);
  readonly coverError = signal<string | null>(null);
  readonly updatingCoverTrackId = signal<string | null>(null);

  // L'adresse de la pochette est calculée par le lecteur partagé,
  // pour que la même image s'affiche dans la liste, le mini-lecteur et la file d'attente
  getTrackCoverUrl(track: Track): string {
    return this.player.coverUrl(track);
  }

  // « Tout lire » et ▶ : on confie la liste au lecteur partagé
  playAll(list: Track[]): void {
    this.player.playAll(list);
  }

  playOne(track: Track, list: Track[]): void {
    this.player.playOne(track, list);
  }

  // Un morceau vient d'être importé par glisser-déposer : on affiche la 1re page (les plus récents)
  onBulkUploaded(): void {
    this.page.set(1);
    this.load();
  }

  // Bouton « Lire ensuite » : le morceau passe juste après celui en cours (+ notification)
  queueNext(track: Track): void {
    this.queueActions.playNext(track);
  }

  // Bouton « Ajouter à la file » : le morceau passe à la fin de la file (+ notification)
  queueLast(track: Track): void {
    this.queueActions.addToQueue(track);
  }

  onCoverChangeForTrack(event: Event, track: Track): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      this.coverError.set('Veuillez sélectionner un fichier image valide (PNG, JPEG, WebP).');
      input.value = '';
      return;
    }

    this.coverMessage.set(null);
    this.coverError.set(null);
    this.updatingCoverTrackId.set(track.id);

    this.service.updateCover(track.id, file).subscribe({
      next: (updatedTrack) => {
        // Mise à jour immédiate et réactive du signal de la liste
        this.tracks.update((list) =>
          list.map((t) => (t.id === track.id ? { ...t, hasCover: true } : t))
        );
        // Force le rechargement immédiat de l'image partout (liste, lecteur, file d'attente)
        this.player.updateTrack(track.id, { hasCover: true });
        this.player.refreshCover(track.id);

        this.loadFavorites(); // la nouvelle pochette s'affiche aussi dans « Mes favoris »
        this.coverMessage.set(`L'image de couverture du morceau « ${track.title} » a été mise à jour.`);
        this.updatingCoverTrackId.set(null);
        input.value = '';
      },
      error: (err: HttpErrorResponse) => {
        console.error('[TracksPage] Erreur de mise à jour de pochette', err);
        this.coverError.set(err.error?.message ?? 'Impossible de mettre à jour l\'image de couverture.');
        this.updatingCoverTrackId.set(null);
        input.value = '';
      },
    });
  }

  removeCoverForTrack(track: Track, event?: Event): void {
    event?.stopPropagation();
    if (!track.hasCover) return;
    if (!window.confirm(`Supprimer l'image de couverture personnalisée du morceau « ${track.title} » ? L'image par défaut sera rétablie.`)) {
      return;
    }

    this.coverMessage.set(null);
    this.coverError.set(null);
    this.updatingCoverTrackId.set(track.id);

    this.service.deleteCover(track.id).subscribe({
      next: () => {
        // Rétablir immédiatement l'indicateur hasCover: false
        this.tracks.update((list) =>
          list.map((t) => (t.id === track.id ? { ...t, hasCover: false } : t))
        );
        // Le lecteur affiche aussi l'image par défaut
        this.player.updateTrack(track.id, { hasCover: false });
        this.player.refreshCover(track.id);

        this.loadFavorites(); // l'image par défaut s'affiche aussi dans « Mes favoris »
        this.coverMessage.set(`L'image personnalisée de « ${track.title} » a été supprimée (image par défaut rétablie).`);
        this.updatingCoverTrackId.set(null);
      },
      error: (err: HttpErrorResponse) => {
        console.error('[TracksPage] Erreur de suppression de pochette', err);
        this.coverError.set(err.error?.message ?? 'Impossible de supprimer l\'image de couverture.');
        this.updatingCoverTrackId.set(null);
      },
    });
  }


  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.service.list(this.page(), this.limit()).subscribe({
      next: (response) => {
        console.debug('[TracksPage] Pistes chargées', response.items.length);
        this.tracks.set(response.items);
        this.pages.set(response.pages);
        this.total.set(response.total);
        this.loading.set(false);
      },
      error: (error: HttpErrorResponse) => {
        console.error('[TracksPage] Chargement impossible', error);
        const message =
          error.status === 0
            ? 'Serveur inaccessible. Vérifiez votre connexion ou l’état du backend.'
            : (error.error?.message ?? 'Impossible de charger les pistes depuis le serveur.');
        this.error.set(message);
        this.loading.set(false);
      },
    });
  }

  onPageChange(event: PageEvent): void {
    this.limit.set(event.pageSize);
    this.page.set(event.pageIndex + 1);
    this.load();
  }

  go(page: number): void {
    if (page < 1 || (this.pages() > 0 && page > this.pages())) {
      return;
    }
    this.page.set(page);
    this.load();
  }

  upload(fileInput?: HTMLInputElement, coverInput?: HTMLInputElement): void {
    if (!this.file || this.uploading()) return;

    this.uploading.set(true);
    this.uploadProgress.set(0);
    this.uploadSuccess.set(null);
    this.uploadError.set(null);
    this.title.disable();

    const uploadedFileName = this.file.name;
    const trackTitle = this.title.value || uploadedFileName;

    this.service.upload(this.file, trackTitle, this.coverFile).subscribe({
      next: (event) => {
        if (event.type === HttpEventType.UploadProgress && event.total) {
          const progress = Math.round((100 * event.loaded) / event.total);
          this.uploadProgress.set(progress);
        } else if (event.type === HttpEventType.Response) {
          const track = event.body;
          console.debug('[TracksPage] Piste envoyée', track?.id);
          this.uploadProgress.set(100);
          this.uploading.set(false);
          this.title.enable();
          this.uploadSuccess.set(`Piste « ${track?.title ?? trackTitle} » importée avec succès.`);
          this.title.setValue('');
          this.file = undefined;
          this.coverFile = undefined;
          const oldPreview = this.coverPreviewUrl();
          if (oldPreview) URL.revokeObjectURL(oldPreview);
          this.coverPreviewUrl.set(null);
          if (fileInput) fileInput.value = '';
          if (coverInput) coverInput.value = '';
          this.page.set(1);
          this.load();
        }
      },
      error: (error: HttpErrorResponse) => {
        console.error('[TracksPage] Envoi impossible', error);
        this.uploading.set(false);
        this.uploadProgress.set(0);
        this.title.enable();
        const message =
          error.status === 0
            ? 'Serveur inaccessible lors du téléversement.'
            : (error.error?.message ?? "Erreur lors de l'envoi de la piste.");
        this.uploadError.set(message);
      },
    });
  }

  renameTrack(track: Track): void {
    // On ouvre une petite fenêtre qui propose l'ancien titre
    const newTitle = window.prompt('Nouveau titre :', track.title);

    // L'utilisateur a cliqué sur « Annuler »
    if (newTitle === null) {
      return;
    }

    // On enlève les espaces au début et à la fin
    const title = newTitle.trim();

    if (title === '') {
      this.snackBar.open('Le titre ne peut pas être vide.', 'Fermer', { duration: 3500 });
      return;
    }

    // Rien n'a changé : inutile d'appeler le serveur
    if (title === track.title) {
      return;
    }

    this.renamingTrackId.set(track.id);

    this.service.rename(track.id, title).subscribe({
      next: () => {
        // On met à jour le titre dans la liste affichée
        this.tracks.update((list) =>
          list.map((t) => (t.id === track.id ? { ...t, title: title } : t))
        );

        // Le nouveau titre s'affiche aussi dans le lecteur et la file d'attente
        this.player.updateTrack(track.id, { title: title });

        this.renamingTrackId.set(null);
        this.loadFavorites(); // le titre change aussi dans « Mes favoris »
        this.snackBar.open(`Piste renommée en « ${title} ».`, 'Fermer', { duration: 3500 });
      },
      error: (error: HttpErrorResponse) => {
        console.error('[TracksPage] Renommage impossible', error);
        this.renamingTrackId.set(null);
        const message = error.error?.message ?? 'Impossible de renommer la piste.';
        this.snackBar.open(message, 'Fermer', { duration: 4000 });
      },
    });
  }

  deleteTrack(track: Track): void {
    const confirmed = window.confirm(`Voulez-vous vraiment supprimer le morceau « ${track.title} » ?`);
    if (!confirmed) return;

    this.deletingTrackId.set(track.id);

    this.service.delete(track.id).subscribe({
      next: () => {
        this.deletingTrackId.set(null);
        this.snackBar.open(`Le morceau « ${track.title} » a été supprimé avec succès.`, 'Fermer', {
          duration: 3500,
          panelClass: ['snackbar-success'],
        });

        // On retire la piste de la file d'attente (le lecteur s'arrête si elle jouait)
        this.player.removeTrack(track.id);

        // Limite de pagination : si la dernière piste d'une page > 1 est supprimée, revenir à la page précédente
        if (this.tracks().length === 1 && this.page() > 1) {
          this.page.update((p) => p - 1);
        }
        this.load();
        this.loadFavorites(); // la piste supprimée disparaît aussi de « Mes favoris »
      },
      error: (error: HttpErrorResponse) => {
        console.error('[TracksPage] Suppression impossible', error);
        this.deletingTrackId.set(null);

        if (error.status === 404) {
          // La piste n'existe plus : on la retire aussi de la file d'attente
          this.player.removeTrack(track.id);
          this.snackBar.open(
            `Cette piste n'existe plus ou a déjà été supprimée (par exemple dans un autre onglet).`,
            'Fermer',
            {
              duration: 5000,
              panelClass: ['snackbar-error'],
            }
          );
          // Rafraîchir la liste pour synchroniser l'affichage
          this.load();
        } else {
          const message =
            error.status === 0
              ? 'Serveur inaccessible lors de la suppression.'
              : (error.error?.message ?? 'Impossible de supprimer la piste.');
          this.snackBar.open(message, 'Fermer', {
            duration: 4000,
            panelClass: ['snackbar-error'],
          });
        }
      },
    });
  }

  ngOnDestroy(): void {
    // La musique, elle, continue : elle est gérée par le PlayerService
    const coverUrl = this.coverPreviewUrl();
    if (coverUrl) {
      URL.revokeObjectURL(coverUrl);
      this.coverPreviewUrl.set(null);
    }
  }
}


