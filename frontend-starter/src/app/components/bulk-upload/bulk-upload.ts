import { HttpErrorResponse, HttpEventType } from '@angular/common/http';
import { Component, computed, inject, output, signal } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Track } from '../../shared/models/track.model';
import { FileSizePipe } from '../../shared/pipes/file-size.pipe';
import { TrackService } from '../../shared/services/track.service';
import { IconComponent } from '../icon/icon';

/** Mêmes règles que le backend (voir API_CONTRACT.md) : MP3, WAV, OGG, M4A, 25 Mo maximum. */
const ALLOWED_EXTENSIONS = ['mp3', 'wav', 'ogg', 'm4a'];
const MAX_FILE_SIZE = 25 * 1024 * 1024;

/** État d'un fichier dans la liste d'envoi. */
type UploadStatus = 'waiting' | 'uploading' | 'done' | 'error';

interface UploadItem {
  /** Numéro unique, pour que @for suive chaque ligne. */
  id: number;
  file: File;
  title: string;
  status: UploadStatus;
  /** Avancement de l'envoi, de 0 à 100. */
  progress: number;
  error?: string;
}

/**
 * Import de plusieurs morceaux d'un coup, par glisser-déposer :
 * - sur la zone prévue dans la carte « Importer »,
 * - ou n'importe où sur la page (un grand voile apparaît pendant le glissement).
 * Les fichiers sont envoyés l'un après l'autre, chacun avec sa barre de progression.
 */
@Component({
  selector: 'app-bulk-upload',
  imports: [FileSizePipe, IconComponent],
  templateUrl: './bulk-upload.html',
  styleUrl: './bulk-upload.css',
  host: {
    // On écoute toute la page pour savoir quand des fichiers sont glissés dessus
    '(document:dragenter)': 'onDragEnter($event)',
    '(document:dragover)': 'onDragOver($event)',
    '(document:dragleave)': 'onDragLeave($event)',
    '(document:drop)': 'onDrop($event)',
  },
})
export class BulkUploadComponent {
  private readonly tracks = inject(TrackService);
  private readonly snackBar = inject(MatSnackBar);

  /** Prévient la page à chaque morceau importé (pour recharger la liste). */
  readonly uploaded = output<Track>();

  readonly items = signal<UploadItem[]>([]);
  /** true pendant qu'on glisse des fichiers au-dessus de la page. */
  readonly dragging = signal(false);

  readonly hasFinished = computed(() => this.items().some((item) => item.status === 'done' || item.status === 'error'));
  readonly busy = computed(() => this.items().some((item) => item.status === 'waiting' || item.status === 'uploading'));

  /**
   * Le navigateur envoie « dragenter » / « dragleave » à chaque élément survolé.
   * On compte les entrées et les sorties : à 0, la souris a vraiment quitté la page.
   */
  private dragDepth = 0;
  private nextId = 1;
  /** Bilan de la série d'envois en cours (affiché à la fin). */
  private batch = { done: 0, failed: 0 };

  // ---------- Glisser-déposer ----------

  onDragEnter(event: DragEvent): void {
    if (!this.containsFiles(event)) {
      return; // on glisse du texte ou un élément de la page : pas notre affaire
    }
    event.preventDefault();
    this.dragDepth++;
    this.dragging.set(true);
  }

  onDragOver(event: DragEvent): void {
    if (!this.containsFiles(event)) {
      return;
    }
    // Obligatoire : sans preventDefault, le navigateur refuse le dépôt
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
  }

  onDragLeave(event: DragEvent): void {
    if (!this.containsFiles(event)) {
      return;
    }
    this.dragDepth = Math.max(0, this.dragDepth - 1);
    if (this.dragDepth === 0) {
      this.dragging.set(false);
    }
  }

  onDrop(event: DragEvent): void {
    if (!this.containsFiles(event)) {
      return;
    }
    // Sans preventDefault, le navigateur ouvrirait le fichier à la place de la page
    event.preventDefault();
    this.dragDepth = 0;
    this.dragging.set(false);
    this.addFiles(Array.from(event.dataTransfer?.files ?? []));
  }

  /** Bouton « choisir des fichiers » (plusieurs à la fois). */
  onFilesChosen(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.addFiles(Array.from(input.files ?? []));
    input.value = ''; // permet de rechoisir les mêmes fichiers plus tard
  }

  // ---------- Liste d'envoi ----------

  /** Ajoute des fichiers à la liste : les fichiers refusés apparaissent directement en erreur. */
  addFiles(files: File[]): void {
    if (files.length === 0) {
      return;
    }
    const newItems = files.map((file) => {
      const error = this.checkFile(file);
      const item: UploadItem = {
        id: this.nextId++,
        file,
        title: this.titleFromFileName(file.name),
        status: error ? 'error' : 'waiting',
        progress: 0,
        error: error ?? undefined,
      };
      return item;
    });
    if (!this.busy()) {
      this.batch = { done: 0, failed: 0 }; // nouvelle série
    }
    this.batch.failed += newItems.filter((item) => item.status === 'error').length;
    this.items.update((list) => [...list, ...newItems]);
    this.uploadNext();
  }

  /** Retire un fichier en attente (ou une ligne terminée) de la liste. */
  remove(id: number): void {
    this.items.update((list) => list.filter((item) => item.id !== id || item.status === 'uploading'));
  }

  /** Enlève les lignes terminées (réussies ou en erreur). */
  clearFinished(): void {
    this.items.update((list) => list.filter((item) => item.status === 'waiting' || item.status === 'uploading'));
  }

  /** Envoie le prochain fichier en attente (un seul à la fois, pour ne pas surcharger le serveur). */
  private uploadNext(): void {
    if (this.items().some((item) => item.status === 'uploading')) {
      return; // un envoi est déjà en cours : il appellera uploadNext() en finissant
    }
    const next = this.items().find((item) => item.status === 'waiting');
    if (!next) {
      this.showSummary();
      return;
    }

    this.update(next.id, { status: 'uploading', progress: 0 });
    this.tracks.upload(next.file, next.title).subscribe({
      next: (event) => {
        if (event.type === HttpEventType.UploadProgress && event.total) {
          this.update(next.id, { progress: Math.round((100 * event.loaded) / event.total) });
        } else if (event.type === HttpEventType.Response && event.body) {
          this.update(next.id, { status: 'done', progress: 100 });
          this.batch.done++;
          this.uploaded.emit(event.body);
          this.uploadNext();
        }
      },
      error: (error: HttpErrorResponse) => {
        console.error('[BulkUpload] Envoi impossible', next.file.name, error);
        const message =
          error.status === 0 ? 'Serveur inaccessible' : (error.error?.message ?? "Erreur lors de l'envoi");
        this.update(next.id, { status: 'error', error: message });
        this.batch.failed++;
        this.uploadNext();
      },
    });
  }

  /** Bilan à la fin d'une série : « 3 morceaux importés, 1 refusé ». */
  private showSummary(): void {
    const { done, failed } = this.batch;
    if (done === 0 && failed === 0) {
      return;
    }
    let message = done === 1 ? '1 morceau importé' : `${done} morceaux importés`;
    if (failed > 0) {
      message += failed === 1 ? ', 1 refusé' : `, ${failed} refusés`;
    }
    this.snackBar.open(message, 'OK', {
      duration: 3500,
      verticalPosition: 'top',
      horizontalPosition: 'end',
      panelClass: [failed > 0 && done === 0 ? 'snackbar-error' : 'snackbar-success'],
    });
    this.batch = { done: 0, failed: 0 };
  }

  private update(id: number, changes: Partial<UploadItem>): void {
    this.items.update((list) => list.map((item) => (item.id === id ? { ...item, ...changes } : item)));
  }

  /** Vérifie le format et la taille AVANT l'envoi. Renvoie le message d'erreur, ou null si tout va bien. */
  private checkFile(file: File): string | null {
    const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
    if (!ALLOWED_EXTENSIONS.includes(extension)) {
      return 'Format non accepté (MP3, WAV, OGG ou M4A)';
    }
    if (file.size > MAX_FILE_SIZE) {
      return 'Fichier trop lourd (25 Mo maximum)';
    }
    return null;
  }

  /** « mon_super-morceau.mp3 » → « mon super-morceau ». */
  private titleFromFileName(name: string): string {
    const withoutExtension = name.replace(/\.[^.]+$/, '');
    return withoutExtension.replace(/_+/g, ' ').trim() || name;
  }

  /** true si ce qu'on glisse contient des fichiers (et pas du texte, un lien…). */
  private containsFiles(event: DragEvent): boolean {
    return Array.from(event.dataTransfer?.types ?? []).includes('Files');
  }
}
