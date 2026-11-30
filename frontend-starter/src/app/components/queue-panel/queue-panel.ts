import { CdkDrag, CdkDragDrop, CdkDragHandle, CdkDropList } from '@angular/cdk/drag-drop';
import { Component, inject } from '@angular/core';
import { PlayerService } from '../../shared/services/player.service';
import { IconComponent } from '../icon/icon';

/**
 * Panneau « File d'attente » : le morceau en cours, puis la liste « À suivre ».
 * On peut réordonner les morceaux en les glissant, les retirer, ou sauter directement à l'un d'eux.
 */
@Component({
  selector: 'app-queue-panel',
  imports: [CdkDropList, CdkDrag, CdkDragHandle, IconComponent],
  templateUrl: './queue-panel.html',
  styleUrl: './queue-panel.css',
})
export class QueuePanelComponent {
  readonly player = inject(PlayerService);

  /** Appelée quand on lâche un morceau après l'avoir glissé. */
  drop(event: CdkDragDrop<unknown>): void {
    if (event.previousIndex !== event.currentIndex) {
      this.player.moveInUpNext(event.previousIndex, event.currentIndex);
    }
  }
}
