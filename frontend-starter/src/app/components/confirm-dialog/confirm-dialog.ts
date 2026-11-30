import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { afterNextRender, Component, ElementRef, inject, viewChild } from '@angular/core';

/** Ce que l'on peut personnaliser dans la fenêtre de confirmation. */
export interface ConfirmDialogData {
  title: string;
  message: string;
  /** Texte du bouton de validation (ex : « Supprimer »). */
  confirmText: string;
  /** true = action dangereuse : le bouton de validation est rouge. */
  destructive?: boolean;
}

/**
 * Fenêtre de confirmation dans le style Apple (remplace window.confirm).
 * Elle se ferme avec `true` (validé) ou `false` / rien (annulé, Échap, clic à côté).
 */
@Component({
  selector: 'app-confirm-dialog',
  templateUrl: './confirm-dialog.html',
  styleUrl: './confirm-dialog.css',
})
export class ConfirmDialogComponent {
  readonly data = inject<ConfirmDialogData>(DIALOG_DATA);
  private readonly dialogRef = inject<DialogRef<boolean>>(DialogRef);
  private readonly cancelButton = viewChild<ElementRef<HTMLButtonElement>>('cancelButton');

  constructor() {
    // Par sécurité, c'est « Annuler » qui a le focus : appuyer sur Entrée par réflexe ne supprime rien
    afterNextRender(() => this.cancelButton()?.nativeElement.focus());
  }

  confirm(): void {
    this.dialogRef.close(true);
  }

  cancel(): void {
    this.dialogRef.close(false);
  }
}
