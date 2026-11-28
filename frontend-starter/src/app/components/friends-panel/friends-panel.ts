import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, output, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Friend, FriendList } from '../../shared/models/friend.model';
import { FriendService } from '../../shared/services/friend.service';

const EMPTY_LIST: FriendList = { friends: [], incoming: [], outgoing: [] };

/**
 * Gestion des amis : inviter par e-mail, accepter ou refuser une invitation,
 * annuler une invitation envoyée, retirer un ami.
 */
@Component({
  selector: 'app-friends-panel',
  imports: [ReactiveFormsModule],
  templateUrl: './friends-panel.html',
  styleUrl: './friends-panel.css',
})
export class FriendsPanelComponent {
  private readonly api = inject(FriendService);
  private readonly snackBar = inject(MatSnackBar);

  /** Émis quand la liste d'amis change (le fil d'activité doit être rechargé). */
  readonly friendsChanged = output<void>();

  readonly list = signal<FriendList>(EMPTY_LIST);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly inviting = signal(false);
  /** Relation en cours de modification (pour désactiver ses boutons). */
  readonly busyId = signal<string | null>(null);

  readonly email = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.email, Validators.maxLength(254)],
  });
  /** Le formulaire relie la soumission à ngSubmit (sans lui, le navigateur rechargerait la page). */
  readonly inviteForm = new FormGroup({ email: this.email });

  constructor() {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.api.list().subscribe({
      next: (list) => {
        console.debug('[FriendsPanel] Amis chargés', list.friends.length, list.incoming.length, list.outgoing.length);
        this.list.set(list);
        this.loading.set(false);
      },
      error: (error: HttpErrorResponse) => {
        console.error('[FriendsPanel] Chargement des amis impossible', error);
        this.error.set(error.error?.message ?? 'Impossible de charger tes amis.');
        this.loading.set(false);
      },
    });
  }

  invite(): void {
    if (this.email.invalid || this.inviting()) {
      this.email.markAsTouched();
      return;
    }
    this.inviting.set(true);
    this.api.invite(this.email.value).subscribe({
      next: (friend) => {
        this.inviting.set(false);
        this.email.reset();
        if (friend.status === 'accepted') {
          // Cette personne m'avait déjà invité : nous sommes amis tout de suite
          this.snackBar.open(`${friend.user.name} et toi êtes maintenant amis.`, 'Fermer', { duration: 3000 });
          this.friendsChanged.emit();
        } else {
          this.snackBar.open(`Invitation envoyée à ${friend.user.name}.`, 'Fermer', { duration: 3000 });
        }
        this.load();
      },
      error: (error: HttpErrorResponse) => {
        console.error('[FriendsPanel] Invitation impossible', error);
        this.inviting.set(false);
        this.snackBar.open(error.error?.message ?? "Impossible d'envoyer l'invitation.", 'Fermer', { duration: 4000 });
      },
    });
  }

  accept(friend: Friend): void {
    this.busyId.set(friend.id);
    this.api.accept(friend.id).subscribe({
      next: (accepted) => {
        this.busyId.set(null);
        this.list.update((list) => ({
          ...list,
          incoming: list.incoming.filter((f) => f.id !== friend.id),
          friends: [...list.friends, accepted].sort((a, b) => a.user.name.localeCompare(b.user.name, 'fr')),
        }));
        this.snackBar.open(`${accepted.user.name} et toi êtes maintenant amis.`, 'Fermer', { duration: 3000 });
        this.friendsChanged.emit();
      },
      error: (error: HttpErrorResponse) => {
        console.error('[FriendsPanel] Acceptation impossible', error);
        this.busyId.set(null);
        this.snackBar.open(error.error?.message ?? "Impossible d'accepter l'invitation.", 'Fermer', { duration: 4000 });
      },
    });
  }

  /** Refuse une invitation reçue, annule une invitation envoyée ou retire un ami. */
  remove(friend: Friend): void {
    const isFriend = friend.status === 'accepted';
    if (isFriend && !window.confirm(`Retirer ${friend.user.name} de tes amis ? Cette personne ne verra plus tes créations partagées.`)) {
      return;
    }
    this.busyId.set(friend.id);
    this.api.remove(friend.id).subscribe({
      next: () => {
        this.busyId.set(null);
        this.list.update((list) => ({
          friends: list.friends.filter((f) => f.id !== friend.id),
          incoming: list.incoming.filter((f) => f.id !== friend.id),
          outgoing: list.outgoing.filter((f) => f.id !== friend.id),
        }));
        if (isFriend) {
          this.friendsChanged.emit();
        }
      },
      error: (error: HttpErrorResponse) => {
        console.error('[FriendsPanel] Suppression impossible', error);
        this.busyId.set(null);
        this.snackBar.open(error.error?.message ?? 'Action impossible.', 'Fermer', { duration: 4000 });
      },
    });
  }
}
