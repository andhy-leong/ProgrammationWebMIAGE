import { inject, Injectable, signal } from '@angular/core';
import type { ButterchurnPreset, ButterchurnVisualizer } from 'butterchurn';
import { RecorderService } from './recorder.service';

/** Durée du fondu (en secondes) quand on choisit un preset dans la liste. */
const MENU_BLEND_SECONDS = 2;
/** Durée du fondu (en secondes) quand une touche du piano change d'effet. */
const KEY_BLEND_SECONDS = 0.5;
/** Limite la résolution sur les écrans haute densité pour préserver le GPU. */
const MAX_PIXEL_RATIO = 2;
/** Taille de la miniature enregistrée avec une création (16/9). */
const THUMBNAIL_WIDTH = 192;
const THUMBNAIL_HEIGHT = 108;

interface ActiveNote {
  oscillator: OscillatorNode;
  envelope: GainNode;
}

/**
 * Service unique qui gère :
 * - le graphe Web Audio (musique du lecteur + notes du piano),
 * - le visualiseur Butterchurn (shaders WebGL exécutés sur le GPU).
 *
 * Toutes les sources sonores passent par un seul nœud d'entrée (`inputNode`)
 * qui est à la fois envoyé aux haut-parleurs et analysé par Butterchurn.
 */
@Injectable({ providedIn: 'root' })
export class VisualizerService {
  private readonly recorder = inject(RecorderService);
  private audioContext: AudioContext | null = null;
  /** Demandes de miniature en attente : servies juste après le prochain rendu. */
  private thumbnailRequests: ((dataUrl: string | null) => void)[] = [];
  private inputNode: GainNode | null = null;
  private visualizer: ButterchurnVisualizer | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private presets: Record<string, ButterchurnPreset> = {};
  private frameId = 0;
  /** Incrémenté à chaque attach/detach pour ignorer un chargement devenu obsolète. */
  private attachToken = 0;
  /** Un <audio> ne peut être relié qu'une seule fois à Web Audio. */
  private readonly connectedMedia = new WeakSet<HTMLMediaElement>();
  private readonly activeNotes = new Map<string, ActiveNote>();

  readonly ready = signal(false);
  readonly error = signal<string | null>(null);
  readonly presetNames = signal<string[]>([]);
  readonly currentPreset = signal('');

  /** Crée le visualiseur sur le canvas fourni (chargement paresseux de Butterchurn). */
  async attach(canvas: HTMLCanvasElement): Promise<void> {
    const token = ++this.attachToken;
    this.error.set(null);

    if (!this.isWebGl2Supported()) {
      this.error.set('Votre navigateur ne supporte pas WebGL 2 : le visualiseur est indisponible.');
      return;
    }

    try {
      // Import dynamique : les ~1 Mo de Butterchurn et des presets ne sont chargés que sur cette page
      const [{ default: butterchurnModule }, { default: presetPack }] = await Promise.all([
        import('butterchurn'),
        import('butterchurn-presets'),
      ]);
      // Interop CommonJS : l'API peut être enveloppée dans un second `default`
      const butterchurn = butterchurnModule.default ?? butterchurnModule;
      if (typeof butterchurn.createVisualizer !== 'function') {
        throw new Error('API Butterchurn introuvable dans le module chargé');
      }

      // Le composant a été détruit pendant le chargement : on abandonne
      if (token !== this.attachToken) {
        return;
      }

      const { context, input } = this.ensureAudioGraph();
      const { width, height, pixelRatio } = this.measure(canvas);

      this.canvas = canvas;
      this.visualizer = butterchurn.createVisualizer(context, canvas, { width, height, pixelRatio });
      this.visualizer.connectAudio(input);

      this.presets = presetPack.getPresets();
      const names = Object.keys(this.presets).sort((a, b) => a.localeCompare(b));
      this.presetNames.set(names);

      const initial = this.presets[this.currentPreset()] ? this.currentPreset() : names[0];
      this.selectPreset(initial, 0);

      this.ready.set(true);
      this.renderFrame();
      console.debug('[Visualizer] Butterchurn prêt', names.length, 'presets');
    } catch (error) {
      console.error('[Visualizer] Initialisation impossible', error);
      this.error.set('Impossible de démarrer le visualiseur Butterchurn.');
    }
  }

  /** Arrête le rendu et libère le visualiseur (le graphe audio reste actif pour la musique). */
  detach(): void {
    this.attachToken++;
    cancelAnimationFrame(this.frameId);
    if (this.visualizer && this.inputNode) {
      this.visualizer.disconnectAudio(this.inputNode);
    }
    this.visualizer = null;
    this.canvas = null;
    this.ready.set(false);
    this.thumbnailRequests.forEach((resolve) => resolve(null));
    this.thumbnailRequests = [];
  }

  /** Adapte la résolution de rendu à la taille affichée du canvas. */
  resize(): void {
    if (!this.visualizer || !this.canvas) {
      return;
    }
    const { width, height, pixelRatio } = this.measure(this.canvas);
    this.visualizer.setRendererSize(width, height, { pixelRatio });
  }

  /** Charge un preset par son nom, avec un fondu en secondes. */
  selectPreset(name: string, blendSeconds = MENU_BLEND_SECONDS): void {
    const preset = this.presets[name];
    if (!preset || !this.visualizer) {
      return;
    }
    this.visualizer.loadPreset(preset, blendSeconds);
    this.currentPreset.set(name);
    this.recorder.preset(name);
  }

  /**
   * Effet associé à une touche du piano : la touche n° `index` sur `count`
   * choisit un preset réparti sur toute la liste (même touche = même effet).
   */
  triggerKeyEffect(index: number, count: number): void {
    const names = this.presetNames();
    if (names.length === 0 || count <= 0) {
      return;
    }
    const presetIndex = Math.floor((index * names.length) / count) % names.length;
    this.selectPreset(names[presetIndex], KEY_BLEND_SECONDS);
  }

  /**
   * Capture l'image actuelle du visualiseur en petite miniature JPEG (data URL).
   * La capture a lieu juste après un rendu, sinon le canvas WebGL serait vide.
   */
  captureThumbnail(): Promise<string | null> {
    if (!this.visualizer) {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => this.thumbnailRequests.push(resolve));
  }

  /** Choisit un preset au hasard. */
  randomPreset(): void {
    const names = this.presetNames();
    if (names.length === 0) {
      return;
    }
    this.selectPreset(names[Math.floor(Math.random() * names.length)]);
  }

  /**
   * Fait passer le son d'un <audio> par le visualiseur.
   * À appeler sur l'événement (play) : il faut un geste utilisateur pour activer l'audio.
   */
  connectMediaElement(media: HTMLMediaElement): void {
    const { context, input } = this.ensureAudioGraph();
    void context.resume();
    if (this.connectedMedia.has(media)) {
      return;
    }
    context.createMediaElementSource(media).connect(input);
    this.connectedMedia.add(media);
    console.debug('[Visualizer] Lecteur audio relié au visualiseur');
  }

  /**
   * Contexte audio partagé et nœud d'entrée : ce qui y est branché sort sur les
   * haut-parleurs et anime le visualiseur (utilisé par le mixeur de musiques).
   */
  audioOutput(): { context: AudioContext; input: GainNode } {
    const graph = this.ensureAudioGraph();
    void graph.context.resume();
    return graph;
  }

  /** Joue une note (son du piano), analysée par Butterchurn et transmise à l'enregistreur. */
  noteOn(id: string, note: string, frequency: number): void {
    const { context, input } = this.ensureAudioGraph();
    void context.resume();
    this.noteOff(id);

    const now = context.currentTime;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();

    oscillator.type = 'triangle';
    oscillator.frequency.value = frequency;
    // Enveloppe : attaque rapide puis légère décroissance tant que la touche est tenue
    envelope.gain.setValueAtTime(0, now);
    envelope.gain.linearRampToValueAtTime(0.5, now + 0.01);
    envelope.gain.exponentialRampToValueAtTime(0.25, now + 0.6);

    oscillator.connect(envelope).connect(input);
    oscillator.start(now);
    this.activeNotes.set(id, { oscillator, envelope });
    this.recorder.noteOn(id, note, frequency);
  }

  /** Relâche une note (fondu de sortie court pour éviter les « clics »). */
  noteOff(id: string): void {
    this.recorder.noteOff(id);
    const note = this.activeNotes.get(id);
    if (!note || !this.audioContext) {
      return;
    }
    const now = this.audioContext.currentTime;
    note.envelope.gain.cancelScheduledValues(now);
    note.envelope.gain.setValueAtTime(Math.max(note.envelope.gain.value, 0.0001), now);
    note.envelope.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
    note.oscillator.stop(now + 0.32);
    note.oscillator.onended = () => note.envelope.disconnect();
    this.activeNotes.delete(id);
  }

  private renderFrame = (): void => {
    this.visualizer?.render();
    if (this.thumbnailRequests.length > 0) {
      this.serveThumbnailRequests();
    }
    this.frameId = requestAnimationFrame(this.renderFrame);
  };

  private serveThumbnailRequests(): void {
    let dataUrl: string | null = null;
    try {
      const thumbnail = document.createElement('canvas');
      thumbnail.width = THUMBNAIL_WIDTH;
      thumbnail.height = THUMBNAIL_HEIGHT;
      const context = thumbnail.getContext('2d');
      if (context && this.canvas) {
        context.drawImage(this.canvas, 0, 0, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT);
        dataUrl = thumbnail.toDataURL('image/jpeg', 0.7);
      }
    } catch (error) {
      console.error('[Visualizer] Miniature impossible', error);
    }
    this.thumbnailRequests.forEach((resolve) => resolve(dataUrl));
    this.thumbnailRequests = [];
  }

  private ensureAudioGraph(): { context: AudioContext; input: GainNode } {
    if (!this.audioContext || !this.inputNode) {
      this.audioContext = new AudioContext();
      this.inputNode = this.audioContext.createGain();
      this.inputNode.connect(this.audioContext.destination);
    }
    return { context: this.audioContext, input: this.inputNode };
  }

  private measure(canvas: HTMLCanvasElement): { width: number; height: number; pixelRatio: number } {
    const pixelRatio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
    const width = Math.max(1, Math.round(canvas.clientWidth));
    const height = Math.max(1, Math.round(canvas.clientHeight));
    // La taille interne du canvas = taille affichée × densité de l'écran (image nette)
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    // Butterchurn dessine l'image finale sur `width × height` pixels réels du canvas.
    // On lui donne donc directement la taille interne, avec pixelRatio = 1 :
    // sinon, sur un écran zoomé (125 %, 150 %…), l'image ne remplit qu'un coin du canvas.
    return { width: canvas.width, height: canvas.height, pixelRatio: 1 };
  }

  private isWebGl2Supported(): boolean {
    return !!document.createElement('canvas').getContext('webgl2');
  }
}
