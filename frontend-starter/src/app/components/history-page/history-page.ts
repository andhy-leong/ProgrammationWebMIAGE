import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { HistoryEntry } from '../../shared/models/history.model';
import { Track } from '../../shared/models/track.model';
import { ConfirmService } from '../../shared/services/confirm.service';
import { HistoryService } from '../../shared/services/history.service';
import { PlayerService } from '../../shared/services/player.service';
import { QueueActionsService } from '../../shared/services/queue-actions.service';
import { IconComponent } from '../icon/icon';

/** Un groupe d'écoutes du même jour (« Aujourd'hui », « Hier », « Lundi 28 novembre »…). */
interface HistoryGroup {
  label: string;
  entries: HistoryEntry[];
}

/** Page « Écoutés récemment » : l'historique d'écoute, regroupé par jour. */
@Component({
  imports: [IconComponent],
  templateUrl: './history-page.html',
  styleUrl: './history-page.css',
})
export class HistoryPageComponent {
  private readonly history = inject(HistoryService);
  readonly player = inject(PlayerService);
  readonly queueActions = inject(QueueActionsService);
  private readonly confirmService = inject(ConfirmService);

  readonly entries = signal<HistoryEntry[]>([]);
  /** true seulement pendant le tout premier chargement. */
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly clearing = signal(false);

  /** Les écoutes regroupées par jour (elles arrivent déjà triées de la plus récente à la plus ancienne). */
  readonly groups = computed(() => {
    const groups: HistoryGroup[] = [];
    for (const entry of this.entries()) {
      const label = this.dayLabel(entry.playedAt);
      const last = groups.at(-1);
      if (last && last.label === label) {
        last.entries.push(entry);
      } else {
        groups.push({ label, entries: [entry] });
      }
    }
    return groups;
  });

  /** Chaque morceau une seule fois (pour « Tout lire » : pas de doublons dans la file). */
  readonly uniqueTracks = computed(() => {
    const seen = new Set<string>();
    const tracks: Track[] = [];
    for (const entry of this.entries()) {
      if (!seen.has(entry.track.id)) {
        seen.add(entry.track.id);
        tracks.push(entry.track);
      }
    }
    return tracks;
  });

  constructor() {
    // Recharge la liste au début, puis à chaque nouvelle écoute enregistrée par le lecteur
    effect(() => {
      this.history.version();
      untracked(() => this.load());
    });
  }

  load(): void {
    this.error.set(null);
    this.history.list(50).subscribe({
      next: (entries) => {
        this.entries.set(entries);
        this.loading.set(false);
      },
      error: (error: HttpErrorResponse) => {
        console.error('[HistoryPage] Chargement impossible', error);
        this.error.set(error.error?.message ?? "Impossible de charger l'historique.");
        this.loading.set(false);
      },
    });
  }

  playAll(): void {
    this.player.playAll(this.uniqueTracks());
  }

  /** Lit ce morceau, puis enchaîne sur les autres morceaux de l'historique. */
  play(track: Track): void {
    this.player.playOne(track, this.uniqueTracks());
  }

  async clear(): Promise<void> {
    const confirmed = await this.confirmService.ask({
      title: "Effacer l'historique ?",
      message: "Toutes tes écoutes seront effacées et les compteurs remis à zéro. Tes morceaux ne seront pas supprimés.",
      confirmText: 'Effacer',
      destructive: true,
    });
    if (!confirmed) {
      return;
    }
    this.clearing.set(true);
    this.history.clear().subscribe({
      next: () => this.clearing.set(false), // la liste se recharge toute seule (version a changé)
      error: (error: HttpErrorResponse) => {
        console.error('[HistoryPage] Effacement impossible', error);
        this.error.set(error.error?.message ?? "Impossible d'effacer l'historique.");
        this.clearing.set(false);
      },
    });
  }

  /** Heure de l'écoute, ex : « 14:32 ». */
  time(playedAt: string): string {
    return new Date(playedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  }

  /** « Aujourd'hui », « Hier », ou la date en toutes lettres (« Lundi 28 novembre »). */
  private dayLabel(playedAt: string): string {
    const date = new Date(playedAt);
    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);

    if (date.toDateString() === today.toDateString()) {
      return "Aujourd'hui";
    }
    if (date.toDateString() === yesterday.toDateString()) {
      return 'Hier';
    }
    const text = date.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
    return text.charAt(0).toUpperCase() + text.slice(1); // majuscule au début
  }
}
