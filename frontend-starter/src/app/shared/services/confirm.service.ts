import { Dialog } from '@angular/cdk/dialog';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ConfirmDialogComponent, ConfirmDialogData } from '../../components/confirm-dialog/confirm-dialog';

/**
 * Remplace window.confirm par une fenêtre dans le style de l'application.
 *
 * Utilisation :
 *   if (await this.confirmService.ask({ title: 'Supprimer ?', message: '…', confirmText: 'Supprimer', destructive: true })) { … }
 */
@Injectable({ providedIn: 'root' })
export class ConfirmService {
  private readonly dialog = inject(Dialog);

  /** Ouvre la fenêtre et attend la réponse : true si l'utilisateur valide, false sinon. */
  async ask(data: ConfirmDialogData): Promise<boolean> {
    const ref = this.dialog.open<boolean, ConfirmDialogData>(ConfirmDialogComponent, {
      data,
      // Pour les lecteurs d'écran : c'est une alerte, avec ce titre et ce message
      role: 'alertdialog',
      ariaLabelledBy: 'confirm-title',
      ariaDescribedBy: 'confirm-message',
      // Fond sombre et flouté derrière la fenêtre (classe définie dans styles.css)
      backdropClass: 'am-dialog-backdrop',
      // Le CDK gère pour nous : Échap pour fermer, clic à côté pour fermer, focus piégé dans la fenêtre
    });
    const answer = await firstValueFrom(ref.closed);
    return answer === true;
  }
}
