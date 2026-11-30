import { afterNextRender, Component, ElementRef, inject, viewChild } from '@angular/core';
import { PlayerService } from '../../shared/services/player.service';
import { IconComponent } from '../icon/icon';
import { QueuePanelComponent } from '../queue-panel/queue-panel';

/**
 * Vue « En cours de lecture » en plein écran, comme sur Apple Music :
 * grande pochette, fond flouté aux couleurs de la pochette, commandes et file d'attente.
 */
@Component({
  selector: 'app-now-playing',
  imports: [IconComponent, QueuePanelComponent],
  templateUrl: './now-playing.html',
  styleUrl: './now-playing.css',
  host: {
    // Échap ferme la vue
    '(document:keydown.escape)': 'onEscape()',
  },
})
export class NowPlayingComponent {
  readonly player = inject(PlayerService);

  /** Bouton « fermer » : reçoit le focus à l'ouverture (pratique au clavier). */
  private readonly closeButton = viewChild<ElementRef<HTMLButtonElement>>('closeButton');

  constructor() {
    // afterNextRender attend que la vue soit affichée (sinon le bouton n'existe pas encore)
    afterNextRender(() => this.closeButton()?.nativeElement.focus());
  }

  close(): void {
    this.player.expanded.set(false);
  }

  onEscape(): void {
    // Si le visualiseur plein écran est par-dessus, c'est lui seul qui se ferme
    if (!this.player.visualizerOpen()) {
      this.close();
    }
  }

  onSeek(event: Event): void {
    this.player.seek(Number((event.target as HTMLInputElement).value));
  }

  onVolume(event: Event): void {
    this.player.setVolume(Number((event.target as HTMLInputElement).value));
  }

  onSpeed(event: Event): void {
    this.player.setSpeed(Number((event.target as HTMLSelectElement).value));
  }

  onAutoNext(event: Event): void {
    this.player.autoNext.set((event.target as HTMLInputElement).checked);
  }
}
