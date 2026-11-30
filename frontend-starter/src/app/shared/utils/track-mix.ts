/**
 * Calculs purs du mixeur de musiques (aucun accès à Web Audio ici, donc testables) :
 * réglages d'une platine, crossfader, filtre, fondus, durée du mix et encodage WAV.
 */

/** Réglages d'une platine (A ou B). */
export interface DeckSettings {
  /** Volume, de 0 à 1,5 (1 = volume d'origine). */
  volume: number;
  /** Égaliseur en décibels (−24 à +12). */
  bass: number;
  mid: number;
  treble: number;
  /** « Kill » : coupe complètement la bande (ex. retirer les basses). */
  killBass: boolean;
  killMid: boolean;
  killTreble: boolean;
  /** Filtre de DJ, de −100 (passe-bas : son étouffé) à +100 (passe-haut : son fin) ; 0 = aucun. */
  filter: number;
  /** Vitesse de lecture (0,5 à 2) ; change aussi la hauteur du son. */
  speed: number;
  /** Endroit de la piste où commencer (secondes). */
  trimStart: number;
  /** Moment où la piste entre dans le mix (secondes). */
  delay: number;
  /** Fondus d'entrée et de sortie (secondes). */
  fadeIn: number;
  fadeOut: number;
}

export const DECK_DEFAULTS: Readonly<DeckSettings> = {
  volume: 1,
  bass: 0,
  mid: 0,
  treble: 0,
  killBass: false,
  killMid: false,
  killTreble: false,
  filter: 0,
  speed: 1,
  trimStart: 0,
  delay: 0,
  fadeIn: 0,
  fadeOut: 0,
};

/** Atténuation d'une bande coupée : −40 dB, inaudible dans un mix. */
export const KILL_DB = -40;
export const EQ_MIN_DB = -24;
export const EQ_MAX_DB = 12;
/** Fréquences de l'égaliseur 3 bandes (Hz). */
export const EQ_FREQUENCIES = { bass: 250, mid: 1000, treble: 4000 } as const;

/** Taille maximale d'un fichier audio acceptée par l'API (25 Mo), avec une marge pour l'en-tête multipart. */
export const MAX_UPLOAD_BYTES = 24 * 1024 * 1024;
/** Fréquences d'échantillonnage essayées pour l'export, de la meilleure à la plus légère. */
export const EXPORT_SAMPLE_RATES = [44100, 32000, 22050] as const;
const EXPORT_CHANNELS = 2;
const BYTES_PER_SAMPLE = 2; // WAV 16 bits
const WAV_HEADER_BYTES = 44;

/** Gain réel d'une bande de l'égaliseur, en tenant compte du « kill ». */
export function bandGain(db: number, killed: boolean): number {
  return killed ? KILL_DB : clamp(db, EQ_MIN_DB, EQ_MAX_DB);
}

/**
 * Crossfader « à puissance constante » : position −1 = A seule, +1 = B seule.
 * Au centre, les deux pistes sont à ~0,707 : le volume perçu ne baisse pas.
 */
export function crossfadeGains(position: number): { a: number; b: number } {
  const angle = ((clamp(position, -1, 1) + 1) / 2) * (Math.PI / 2);
  return { a: round(Math.cos(angle)), b: round(Math.sin(angle)) };
}

/**
 * Filtre de DJ : un seul bouton. En dessous de 0, passe-bas de 20 kHz à 200 Hz ;
 * au-dessus de 0, passe-haut de 20 Hz à 5 kHz. L'échelle est logarithmique,
 * comme l'oreille.
 */
export function filterSettings(value: number): { type: 'lowpass' | 'highpass'; frequency: number } {
  const amount = clamp(value, -100, 100) / 100;
  if (amount <= 0) {
    return { type: 'lowpass', frequency: Math.round(logScale(20000, 200, -amount)) };
  }
  return { type: 'highpass', frequency: Math.round(logScale(20, 5000, amount)) };
}

/** Début et fin (secondes) d'une platine dans le mix. */
export function deckTimeline(bufferDuration: number, settings: DeckSettings): { start: number; end: number } {
  const playable = Math.max(0, bufferDuration - Math.max(0, settings.trimStart));
  const start = Math.max(0, settings.delay);
  return { start, end: start + playable / settings.speed };
}

/** Durée totale : jusqu'à la fin de la dernière piste. */
export function mixDuration(decks: { duration: number; settings: DeckSettings }[]): number {
  return decks.reduce((max, deck) => Math.max(max, deckTimeline(deck.duration, deck.settings).end), 0);
}

/**
 * Enveloppe de volume (fondus) d'une platine : liste de points { t, value } à
 * relier par des rampes linéaires. Si les fondus sont plus longs que la piste,
 * ils sont réduits pour tenir dedans.
 */
export function fadeEnvelope(
  start: number,
  end: number,
  fadeIn: number,
  fadeOut: number,
): { t: number; value: number }[] {
  const length = Math.max(0, end - start);
  let inSec = Math.max(0, fadeIn);
  let outSec = Math.max(0, fadeOut);
  if (inSec + outSec > length && inSec + outSec > 0) {
    const ratio = length / (inSec + outSec);
    inSec *= ratio;
    outSec *= ratio;
  }

  const points = [{ t: start, value: inSec > 0 ? 0 : 1 }];
  if (inSec > 0) {
    points.push({ t: start + inSec, value: 1 });
  }
  if (outSec > 0) {
    points.push({ t: end - outSec, value: 1 }, { t: end, value: 0 });
  }
  return points.map((point) => ({ t: round(point.t), value: point.value }));
}

/**
 * Réglages pour enchaîner B juste après A, avec un fondu enchaîné de `overlap`
 * secondes (A baisse pendant que B monte).
 */
export function chainAfter(
  a: { duration: number; settings: DeckSettings },
  b: DeckSettings,
  overlap: number,
): { a: DeckSettings; b: DeckSettings } {
  const aEnd = deckTimeline(a.duration, a.settings).end;
  const fade = Math.max(0, Math.min(overlap, aEnd));
  return {
    a: { ...a.settings, fadeOut: fade },
    b: { ...b, delay: round(aEnd - fade), fadeIn: fade },
  };
}

/**
 * Qualité de l'export : la meilleure fréquence d'échantillonnage dont le fichier
 * WAV tient dans la limite d'upload ; si le mix est trop long même en qualité
 * réduite, il est coupé.
 */
export function exportPlan(duration: number): { sampleRate: number; duration: number; truncated: boolean } {
  for (const sampleRate of EXPORT_SAMPLE_RATES) {
    if (wavSize(duration, sampleRate) <= MAX_UPLOAD_BYTES) {
      return { sampleRate, duration, truncated: false };
    }
  }
  const sampleRate = EXPORT_SAMPLE_RATES[EXPORT_SAMPLE_RATES.length - 1];
  const maxDuration = Math.floor(
    (MAX_UPLOAD_BYTES - WAV_HEADER_BYTES) / (sampleRate * EXPORT_CHANNELS * BYTES_PER_SAMPLE),
  );
  return { sampleRate, duration: maxDuration, truncated: true };
}

/** Taille en octets d'un WAV 16 bits stéréo. */
export function wavSize(duration: number, sampleRate: number): number {
  return WAV_HEADER_BYTES + Math.ceil(duration * sampleRate) * EXPORT_CHANNELS * BYTES_PER_SAMPLE;
}

/**
 * Encode des canaux audio (valeurs de −1 à 1) en fichier WAV PCM 16 bits.
 * Les échantillons sont entrelacés (G, D, G, D…) et écrêtés à ±1.
 */
export function encodeWav(channels: Float32Array[], sampleRate: number): ArrayBuffer {
  const channelCount = channels.length;
  const frames = channels[0]?.length ?? 0;
  const dataBytes = frames * channelCount * BYTES_PER_SAMPLE;
  const buffer = new ArrayBuffer(WAV_HEADER_BYTES + dataBytes);
  const view = new DataView(buffer);

  writeText(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeText(view, 8, 'WAVE');
  writeText(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // taille du bloc fmt
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channelCount * BYTES_PER_SAMPLE, true); // octets par seconde
  view.setUint16(32, channelCount * BYTES_PER_SAMPLE, true); // octets par trame
  view.setUint16(34, 8 * BYTES_PER_SAMPLE, true); // bits par échantillon
  writeText(view, 36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = WAV_HEADER_BYTES;
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < channelCount; channel++) {
      const sample = clamp(channels[channel][frame], -1, 1);
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += BYTES_PER_SAMPLE;
    }
  }
  return buffer;
}

function writeText(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

function logScale(from: number, to: number, amount: number): number {
  return from * Math.pow(to / from, amount);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : 0));
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
