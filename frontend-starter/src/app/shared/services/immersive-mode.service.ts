import { Injectable, signal } from '@angular/core';

/** Clé localStorage qui mémorise l'interrupteur (« on » / « off »). */
export const IMMERSIVE_STORAGE_KEY = 'gpc.immersive';
/** Délai sans jouer avant que le visualiseur reprenne sa place dans la page. */
export const IMMERSIVE_IDLE_MS = 3000;

/**
 * Mode « plein écran au toucher » : quand on joue du piano, le visualiseur
 * Butterchurn recouvre toute la page, puis revient à sa place après un temps
 * d'inactivité (ou avec Échap). Un interrupteur permet de le désactiver.
 */
@Injectable({ providedIn: 'root' })
export class ImmersiveModeService {
  /** Interrupteur on/off choisi par l'utilisateur (mémorisé dans le navigateur). */
  readonly enabled = signal(this.readPreference());
  /** true quand le visualiseur recouvre actuellement toute la page. */
  readonly active = signal(false);

  private idleTimer: ReturnType<typeof setTimeout> | undefined;

  setEnabled(enabled: boolean): void {
    this.enabled.set(enabled);
    this.savePreference(enabled);
    if (!enabled) {
      this.exit();
    }
  }

  /** Appelé à chaque touche jouée : passe en pleine page et relance le délai d'inactivité. */
  pulse(): void {
    if (!this.enabled()) {
      return;
    }
    this.active.set(true);
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.exit(), IMMERSIVE_IDLE_MS);
  }

  /** Revient immédiatement à l'affichage normal. */
  exit(): void {
    clearTimeout(this.idleTimer);
    this.active.set(false);
  }

  private readPreference(): boolean {
    try {
      return localStorage.getItem(IMMERSIVE_STORAGE_KEY) !== 'off';
    } catch {
      return true; // stockage indisponible (navigation privée stricte) : activé par défaut
    }
  }

  private savePreference(enabled: boolean): void {
    try {
      localStorage.setItem(IMMERSIVE_STORAGE_KEY, enabled ? 'on' : 'off');
    } catch (error) {
      console.warn('[Immersive] Préférence non mémorisée', error);
    }
  }
}
