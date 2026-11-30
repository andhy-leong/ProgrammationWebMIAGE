import { Component, inject } from '@angular/core';
import { PlayerService } from '../../shared/services/player.service';
import { IconComponent } from '../icon/icon';
import { QueuePanelComponent } from '../queue-panel/queue-panel';

/**
 * Mini-lecteur fixé en bas de l'écran, visible sur toutes les pages
 * dès qu'un morceau est lancé.
 */
@Component({
  selector: 'app-mini-player',
  imports: [IconComponent, QueuePanelComponent],
  templateUrl: './mini-player.html',
  styleUrl: './mini-player.css',
  host: {
    // Touche Espace n'importe où dans l'app : pause / lecture
    '(document:keydown.space)': 'onSpaceKey($event)',
  },
})
export class MiniPlayerComponent {
  readonly player = inject(PlayerService);

  /** Appelée quand on bouge la barre de progression. */
  onSeek(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.player.seek(Number(input.value));
  }

  /** Appelée quand on bouge le curseur de volume. */
  onVolume(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.player.setVolume(Number(input.value));
  }

  onSpaceKey(event: Event): void {
    const target = event.target as HTMLElement;
    // Dans un champ de saisie, Espace doit écrire un espace normalement
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable) {
      return;
    }
    if (!this.player.currentTrack()) {
      return; // aucune musique lancée
    }
    // Empêche le défilement de la page et le « clic » sur le dernier bouton cliqué
    event.preventDefault();
    this.player.togglePlay();
  }
}
