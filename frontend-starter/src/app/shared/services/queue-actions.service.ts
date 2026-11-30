import { inject, Injectable } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Track } from '../models/track.model';
import { PlayerService } from './player.service';

/**
 * Boutons « Lire ensuite » et « Ajouter à la file », utilisés sur plusieurs pages.
 * Ils ajoutent le morceau à la file d'attente ET affichent une petite notification.
 */
@Injectable({ providedIn: 'root' })
export class QueueActionsService {
  private readonly player = inject(PlayerService);
  private readonly snackBar = inject(MatSnackBar);

  /** Le morceau passera juste après celui en cours. */
  playNext(track: Track): void {
    const wasPlaying = this.player.currentTrack() !== null;
    this.player.playNext(track);
    this.notify(wasPlaying ? `« ${track.title} » sera lu ensuite` : `Lecture de « ${track.title} »`, wasPlaying);
  }

  /** Le morceau passera à la fin de la file. */
  addToQueue(track: Track): void {
    const wasPlaying = this.player.currentTrack() !== null;
    this.player.addToQueue(track);
    this.notify(
      wasPlaying ? `« ${track.title} » ajouté à la file d'attente` : `Lecture de « ${track.title} »`,
      wasPlaying,
    );
  }

  // Notification en haut à droite (en bas, elle cacherait le mini-lecteur).
  // Si rien ne jouait, le morceau démarre directement : pas besoin du bouton « Voir la file ».
  private notify(message: string, withQueueButton: boolean): void {
    const snack = this.snackBar.open(message, withQueueButton ? 'Voir la file' : undefined, {
      duration: 2500,
      verticalPosition: 'top',
      horizontalPosition: 'end',
      panelClass: ['snackbar-queue'],
    });
    // Clic sur « Voir la file » : on ouvre le panneau de la file d'attente
    snack.onAction().subscribe(() => this.player.queueOpen.set(true));
  }
}
