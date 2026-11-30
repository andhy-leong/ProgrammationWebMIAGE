import { inject, Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  bandGain,
  crossfadeGains,
  deckTimeline,
  DeckSettings,
  encodeWav,
  EQ_FREQUENCIES,
  exportPlan,
  fadeEnvelope,
  filterSettings,
  mixDuration,
} from '../utils/track-mix';
import { TrackService } from './track.service';
import { VisualizerService } from './visualizer.service';

/** Une platine prête à jouer : le son décodé et ses réglages. */
export interface MixDeck {
  buffer: AudioBuffer;
  settings: DeckSettings;
}

/** Résultat de l'export : un fichier WAV prêt à être envoyé à l'API. */
export interface RenderedMix {
  blob: Blob;
  duration: number;
  sampleRate: number;
  truncated: boolean;
}

/** Les nœuds Web Audio d'une platine, gardés pour modifier les réglages en direct. */
interface DeckNodes {
  source: AudioBufferSourceNode;
  bass: BiquadFilterNode;
  mid: BiquadFilterNode;
  treble: BiquadFilterNode;
  filter: BiquadFilterNode;
  volume: GainNode;
  cross: GainNode;
}

/** Temps de lissage (s) des changements en direct, pour éviter les « clics ». */
const SMOOTHING = 0.03;

/**
 * Mixeur de deux musiques avec Web Audio. Chaque platine suit la chaîne :
 * source (vitesse) → basses → médiums → aigus → filtre → fondus → volume → crossfader → sortie.
 * Le même graphe sert à l'écoute en direct (branchée sur le visualiseur) et à
 * l'export dans un OfflineAudioContext, plus rapide que le temps réel.
 */
@Injectable({ providedIn: 'root' })
export class TrackMixerService {
  private readonly visualizer = inject(VisualizerService);
  private readonly tracks = inject(TrackService);

  readonly playing = signal(false);
  /** Position de lecture (s) pendant l'écoute. */
  readonly elapsed = signal(0);

  private live: { context: AudioContext; nodes: (DeckNodes | null)[]; ticker: number } | null = null;

  /** Télécharge une musique et la décode en échantillons audio. */
  async load(trackId: string): Promise<AudioBuffer> {
    const blob = await firstValueFrom(this.tracks.audio(trackId));
    const { context } = this.visualizer.audioOutput();
    const buffer = await context.decodeAudioData(await blob.arrayBuffer());
    console.debug('[TrackMixer] Piste décodée', trackId, `${buffer.duration.toFixed(1)} s`);
    return buffer;
  }

  /** Écoute le mix depuis le début (remplace une écoute en cours). */
  play(decks: (MixDeck | null)[], crossfader: number): void {
    this.stop();
    const { context, input } = this.visualizer.audioOutput();
    const when = context.currentTime + 0.05;
    const gains = crossfadeGains(crossfader);

    let remaining = 0;
    const nodes: (DeckNodes | null)[] = [];
    decks.forEach((deck, index) => {
      if (!deck) {
        nodes.push(null);
        return;
      }
      remaining++;
      const deckNodes = this.buildDeck(context, deck, index === 0 ? gains.a : gains.b, input, when);
      deckNodes.source.onended = () => {
        remaining--;
        if (remaining === 0 && this.live?.nodes === nodes) {
          console.debug('[TrackMixer] Fin du mix');
          this.stop();
        }
      };
      nodes.push(deckNodes);
    });

    const ticker = window.setInterval(() => this.elapsed.set(Math.max(0, context.currentTime - when)), 200);
    this.live = { context, nodes, ticker };
    this.elapsed.set(0);
    this.playing.set(true);
    console.debug('[TrackMixer] Écoute du mix');
  }

  stop(): void {
    if (!this.live) {
      return;
    }
    const { nodes, ticker } = this.live;
    this.live = null;
    window.clearInterval(ticker);
    for (const deck of nodes) {
      if (deck) {
        deck.source.onended = null;
        try {
          deck.source.stop();
        } catch {
          // Source déjà arrêtée : rien à faire
        }
        deck.cross.disconnect();
      }
    }
    this.playing.set(false);
    this.elapsed.set(0);
  }

  /** Applique en direct les réglages d'une platine (volume, égaliseur, filtre, vitesse). */
  updateDeck(index: number, settings: DeckSettings): void {
    const deck = this.live?.nodes[index];
    if (deck && this.live) {
      this.applySettings(deck, settings, this.live.context.currentTime, SMOOTHING);
    }
  }

  setCrossfader(position: number): void {
    if (!this.live) {
      return;
    }
    const gains = crossfadeGains(position);
    const now = this.live.context.currentTime;
    this.live.nodes[0]?.cross.gain.setTargetAtTime(gains.a, now, SMOOTHING);
    this.live.nodes[1]?.cross.gain.setTargetAtTime(gains.b, now, SMOOTHING);
  }

  /** Calcule le mix complet hors temps réel et l'encode en WAV. */
  async render(decks: MixDeck[], crossfader: number): Promise<RenderedMix> {
    const total = mixDuration(decks.map((deck) => ({ duration: deck.buffer.duration, settings: deck.settings })));
    const plan = exportPlan(total);
    const context = new OfflineAudioContext(
      2,
      Math.max(1, Math.ceil(plan.duration * plan.sampleRate)),
      plan.sampleRate,
    );
    const gains = crossfadeGains(crossfader);
    decks.forEach((deck, index) =>
      this.buildDeck(context, deck, index === 0 ? gains.a : gains.b, context.destination, 0),
    );

    console.debug('[TrackMixer] Export', `${plan.duration.toFixed(1)} s à ${plan.sampleRate} Hz`);
    const rendered = await context.startRendering();
    const channels = [rendered.getChannelData(0), rendered.getChannelData(rendered.numberOfChannels > 1 ? 1 : 0)];
    const wav = encodeWav(channels, plan.sampleRate);
    return { blob: new Blob([wav], { type: 'audio/wav' }), ...plan };
  }

  private buildDeck(
    context: BaseAudioContext,
    deck: MixDeck,
    crossGain: number,
    destination: AudioNode,
    when: number,
  ): DeckNodes {
    const { settings } = deck;
    const source = context.createBufferSource();
    source.buffer = deck.buffer;

    const bass = context.createBiquadFilter();
    bass.type = 'lowshelf';
    bass.frequency.value = EQ_FREQUENCIES.bass;
    const mid = context.createBiquadFilter();
    mid.type = 'peaking';
    mid.frequency.value = EQ_FREQUENCIES.mid;
    mid.Q.value = 0.9;
    const treble = context.createBiquadFilter();
    treble.type = 'highshelf';
    treble.frequency.value = EQ_FREQUENCIES.treble;
    const filter = context.createBiquadFilter();
    const fade = context.createGain();
    const volume = context.createGain();
    const cross = context.createGain();
    cross.gain.value = crossGain;

    const nodes: DeckNodes = { source, bass, mid, treble, filter, volume, cross };
    this.applySettings(nodes, settings, 0, 0);

    // Fondus d'entrée et de sortie, programmés sur la ligne de temps du mix
    const { start, end } = deckTimeline(deck.buffer.duration, settings);
    const envelope = fadeEnvelope(start, end, settings.fadeIn, settings.fadeOut);
    fade.gain.setValueAtTime(envelope[0].value, when + envelope[0].t);
    for (const point of envelope.slice(1)) {
      fade.gain.linearRampToValueAtTime(point.value, when + point.t);
    }

    source.connect(bass).connect(mid).connect(treble).connect(filter).connect(fade).connect(volume).connect(cross);
    cross.connect(destination);
    source.start(when + start, Math.min(Math.max(0, settings.trimStart), deck.buffer.duration));
    return nodes;
  }

  private applySettings(nodes: DeckNodes, settings: DeckSettings, now: number, smoothing: number): void {
    const set = (param: AudioParam, value: number) => {
      if (smoothing > 0) {
        param.setTargetAtTime(value, now, smoothing);
      } else {
        param.value = value;
      }
    };

    set(nodes.bass.gain, bandGain(settings.bass, settings.killBass));
    set(nodes.mid.gain, bandGain(settings.mid, settings.killMid));
    set(nodes.treble.gain, bandGain(settings.treble, settings.killTreble));
    set(nodes.volume.gain, settings.volume);
    set(nodes.source.playbackRate, settings.speed);

    const filter = filterSettings(settings.filter);
    nodes.filter.type = filter.type;
    set(nodes.filter.frequency, filter.frequency);
  }
}
