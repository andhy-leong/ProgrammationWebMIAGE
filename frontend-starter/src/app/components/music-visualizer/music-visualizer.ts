import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { PlayerService } from '../../shared/services/player.service';
import { VisualizerService } from '../../shared/services/visualizer.service';
import { IconComponent } from '../icon/icon';

/** Temps (ms) sans bouger la souris avant de cacher les commandes. */
const HIDE_CONTROLS_AFTER = 3000;

/**
 * Visualiseur Butterchurn en plein écran, qui suit la musique du lecteur :
 * - chaque morceau a son propre effet,
 * - en mode Auto, l'effet change sur les temps forts (plus souvent si le morceau est énergique),
 * - un halo « bat » au rythme de la musique autour de la pochette.
 */
@Component({
  selector: 'app-music-visualizer',
  imports: [IconComponent],
  templateUrl: './music-visualizer.html',
  styleUrl: './music-visualizer.css',
  host: {
    '(document:keydown.escape)': 'close()',
    // Le navigateur quitte son plein écran (touche Échap, F11…) : on ferme aussi le visualiseur
    '(document:fullscreenchange)': 'onFullscreenChange()',
    // Bouger la souris ou cliquer fait réapparaître les commandes
    '(mousemove)': 'showControls()',
    '(click)': 'showControls()',
    '[class.idle]': '!controlsVisible()',
  },
})
export class MusicVisualizerComponent {
  readonly player = inject(PlayerService);
  readonly visualizer = inject(VisualizerService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');

  /** false = commandes cachées (seul le visualiseur reste visible). */
  readonly controlsVisible = signal(true);
  private hideTimer: ReturnType<typeof setTimeout> | undefined;

  /** Les 5 barres de l'indicateur d'énergie (true = barre allumée). */
  readonly energyBars = computed(() => {
    const energy = this.visualizer.energy();
    return [0.15, 0.3, 0.45, 0.6, 0.75].map((threshold) => energy >= threshold);
  });

  readonly energyLabel = computed(() => {
    const energy = this.visualizer.energy();
    return energy > 0.55 ? 'Énergique' : energy > 0.35 ? 'Rythmée' : 'Calme';
  });

  constructor() {
    const destroyRef = inject(DestroyRef);

    // Le canvas n'existe qu'après le premier affichage
    afterNextRender(() => {
      const canvas = this.canvas().nativeElement;
      this.visualizer.openOverlay(canvas);

      // Recalcule la résolution quand la taille change (passage en plein écran…)
      const observer = new ResizeObserver(() => this.visualizer.resize());
      observer.observe(canvas);

      // Vrai plein écran du navigateur. S'il refuse, on reste en « pleine fenêtre ».
      this.host.nativeElement
        .requestFullscreen?.()
        .catch((error) => console.warn('[MusicVisualizer] Plein écran refusé par le navigateur', error));

      destroyRef.onDestroy(() => {
        observer.disconnect();
        clearTimeout(this.hideTimer);
        // Le visualiseur de la page récupère le rendu
        this.visualizer.closeOverlay();
        if (document.fullscreenElement) {
          document
            .exitFullscreen()
            .catch((error) => console.warn('[MusicVisualizer] Sortie du plein écran impossible', error));
        }
      });
    });

    this.showControls();

    // À chaque nouveau morceau (et quand les effets sont prêts) : on applique l'effet du morceau
    effect(() => {
      const track = this.player.currentTrack();
      const ready = this.visualizer.ready();
      if (!track) {
        untracked(() => this.close()); // plus de musique : on ferme
        return;
      }
      if (ready && untracked(() => this.visualizer.autoMode())) {
        untracked(() => this.visualizer.selectPreset(this.visualizer.presetForTrack(track.id), 2.5, false));
      }
    });
  }

  close(): void {
    this.player.visualizerOpen.set(false);
  }

  onFullscreenChange(): void {
    if (!document.fullscreenElement) {
      this.close();
    }
  }

  /** Affiche les commandes, puis les cache après quelques secondes sans bouger. */
  showControls(): void {
    this.controlsVisible.set(true);
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => this.controlsVisible.set(false), HIDE_CONTROLS_AFTER);
  }

  toggleAuto(): void {
    this.visualizer.autoMode.update((value) => !value);
  }

  onSeek(event: Event): void {
    this.player.seek(Number((event.target as HTMLInputElement).value));
  }
}
