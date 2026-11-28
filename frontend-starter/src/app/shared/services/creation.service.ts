import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { Creation, CreationVisibility, HubCreation, NewCreation } from '../models/creation.model';

/** Opérations HTTP sur les créations Butterchurn (voir API_CONTRACT.md, section « Créations »). */
@Injectable({ providedIn: 'root' })
export class CreationService {
  private readonly http = inject(HttpClient);

  /** Mes créations, des plus récentes aux plus anciennes. */
  list(): Observable<Creation[]> {
    return this.http.get<Creation[]>('/api/creations');
  }

  create(creation: NewCreation): Observable<Creation> {
    return this.http.post<Creation>('/api/creations', creation);
  }

  rename(id: string, title: string): Observable<Creation> {
    return this.http.put<Creation>(`/api/creations/${id}`, { title });
  }

  /** Range la création dans un pad (0 à 7) ou la retire de son pad (null). */
  setSlot(id: string, slot: number | null): Observable<Creation> {
    return this.http.put<Creation>(`/api/creations/${id}/slot`, { slot });
  }

  /** Publie (public) ou dépublie (private) une création. */
  setVisibility(id: string, visibility: CreationVisibility): Observable<Creation> {
    return this.http.put<Creation>(`/api/creations/${id}/visibility`, { visibility });
  }

  delete(id: string): Observable<void> {
    return this.http.delete<void>(`/api/creations/${id}`);
  }

  /**
   * Hub : créations publiques récentes, filtrées par titre si `q` est renseigné.
   * `before` (pagination) : date de création de la dernière création déjà affichée.
   */
  hub(q = '', before?: string): Observable<HubCreation[]> {
    let params = new HttpParams();
    const query = q.trim();
    if (query) {
      params = params.set('q', query);
    }
    if (before) {
      params = params.set('before', before);
    }
    return this.http.get<HubCreation[]>('/api/hub/creations', { params });
  }
}
