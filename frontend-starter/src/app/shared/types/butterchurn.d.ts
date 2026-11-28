// Déclarations de types minimales pour les bibliothèques butterchurn et butterchurn-presets,
// qui ne fournissent pas leurs propres types TypeScript.
// Seules les fonctions utilisées par l'application sont décrites.

declare module 'butterchurn' {
  /** Un preset Milkdrop (shaders + équations). Son contenu est opaque pour l'application. */
  export type ButterchurnPreset = Record<string, unknown>;

  export interface ButterchurnOptions {
    width: number;
    height: number;
    pixelRatio?: number;
    textureRatio?: number;
  }

  export interface ButterchurnVisualizer {
    connectAudio(audioNode: AudioNode): void;
    disconnectAudio(audioNode: AudioNode): void;
    loadPreset(preset: ButterchurnPreset, blendTimeSeconds?: number): void;
    setRendererSize(width: number, height: number, options?: Partial<ButterchurnOptions>): void;
    render(): void;
  }

  export interface ButterchurnApi {
    createVisualizer(
      context: AudioContext,
      canvas: HTMLCanvasElement,
      options: ButterchurnOptions,
    ): ButterchurnVisualizer;
  }

  // Le paquet est un bundle CommonJS qui exporte { default: Butterchurn } :
  // selon l'outil de build, l'API est soit ici, soit dans `.default`.
  const butterchurn: Partial<ButterchurnApi> & { default?: ButterchurnApi };

  export default butterchurn;
}

declare module 'butterchurn-presets' {
  import type { ButterchurnPreset } from 'butterchurn';

  const butterchurnPresets: {
    getPresets(): Record<string, ButterchurnPreset>;
  };

  export default butterchurnPresets;
}
