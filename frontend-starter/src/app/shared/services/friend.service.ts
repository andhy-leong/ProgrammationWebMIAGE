import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { HubCreation } from '../models/creation.model';
import { Friend, FriendList } from '../models/friend.model';

/** Opérations HTTP sur les amis (voir API_CONTRACT.md, section « Amis »). */
@Injectable({ providedIn: 'root' })
export class FriendService {
  private readonly http = inject(HttpClient);

  /** Mes amis, les invitations reçues et envoyées. */
  list(): Observable<FriendList> {
    return this.http.get<FriendList>('/api/friends');
  }

  /** Invite un utilisateur par son e-mail (acceptée directement s'il m'avait déjà invité). */
  invite(email: string): Observable<Friend> {
    return this.http.post<Friend>('/api/friends/requests', { email: email.trim() });
  }

  accept(id: string): Observable<Friend> {
    return this.http.put<Friend>(`/api/friends/requests/${id}/accept`, {});
  }

  /** Refuse ou annule une invitation, ou retire un ami. */
  remove(id: string): Observable<void> {
    return this.http.delete<void>(`/api/friends/${id}`);
  }

  /** Dernières créations partagées par mes amis ; `before` pour la page suivante. */
  activity(before?: string): Observable<HubCreation[]> {
    const params = before ? new HttpParams().set('before', before) : undefined;
    return this.http.get<HubCreation[]>('/api/friends/activity', { params });
  }
}
