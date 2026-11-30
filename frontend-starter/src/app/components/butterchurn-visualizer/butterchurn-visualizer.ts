import { afterNextRender, Component, DestroyRef, ElementRef, inject, input, viewChild } from '@angular/core';
import { ImmersiveModeService } from '../../shared/services/immersive-mode.service';
import { VisualizerService } from '../../shared/services/visualizer.service';

/** Affiche le visualiseur Butterchurn (shaders WebGL), le choix des presets et le mode pleine page. */
@Component({
  selector: 'app-butterchurn-visualizer',
  templateUrl: './butterchurn-visualizer.html',
  styleUrl: './butterchurn-visualizer.css',
  host: {
    // Échap : le visualiseur reprend sa place dans la page
    '(document:keydown.escape)': 'immersive.exit()',
  },
})
export class ButterchurnVisualizerComponent {
  readonly visualizer = inject(VisualizerService);
  readonly immersive = inject(ImmersiveModeService);
  /** Masque l'interrupteur « pleine page » sur les pages sans piano (hub). */
  readonly showImmersiveSwitch = input(true);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');

  constructor() {
    const destroyRef = inject(DestroyRef);

    // Le canvas n'existe dans le DOM qu'après le premier rendu
    afterNextRender(() => {
      const canvas = this.canvas().nativeElement;
      this.visualizer.attach(canvas);

      // Recalcule la résolution quand la taille du canvas change
      // (fenêtre redimensionnée, passage en pleine page…)
      const observer = new ResizeObserver(() => this.visualizer.resize());
      observer.observe(canvas);

      destroyRef.onDestroy(() => {
        observer.disconnect();
        this.immersive.exit();
        this.visualizer.detach(canvas);
      });
    });
  }

  changePreset(event: Event): void {
    const select = event.target as HTMLSelectElement;
    this.visualizer.selectPreset(select.value);
  }

  toggleImmersive(event: Event): void {
    this.immersive.setEnabled((event.target as HTMLInputElement).checked);
  }
}
