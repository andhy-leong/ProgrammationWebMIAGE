import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { map, Observable, tap } from 'rxjs';
import { HistoryEntry } from '../models/history.model';

/** Appels HTTP de l'historique d'écoute (voir API_CONTRACT.md, section « Historique d'écoute »). */
@Injectable({ providedIn: 'root' })
export class HistoryService {
  private readonly http = inject(HttpClient);

  /**
   * Augmente de 1 à chaque nouvelle écoute enregistrée.
   * La page « Récents » l'observe pour se mettre à jour toute seule.
   */
  readonly version = signal(0);

  list(limit = 50): Observable<HistoryEntry[]> {
    return this.http.get<HistoryEntry[]>('/api/history', { params: { limit } });
  }

  /** Nombre d'écoutes de chaque piste : { "<trackId>": 3, … } (une piste absente = 0 écoute). */
  counts(): Observable<Record<string, number>> {
    return this.http
      .get<{ counts: Record<string, number> }>('/api/history/counts')
      .pipe(map((response) => response.counts));
  }

  record(trackId: string): Observable<HistoryEntry> {
    return this.http
      .post<HistoryEntry>('/api/history', { trackId })
      .pipe(tap(() => this.version.update((n) => n + 1)));
  }

  clear(): Observable<void> {
    return this.http.delete<void>('/api/history').pipe(tap(() => this.version.update((n) => n + 1)));
  }
}
