import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { Track } from '../models/track.model';
import { AuthService } from './auth.service';
import { HistoryService } from './history.service';
import { TrackService } from './track.service';
import { VisualizerService } from './visualizer.service';

/** Modes de répétition : aucune, toute la file, ou le morceau en cours. */
export type RepeatMode = 'none' | 'all' | 'one';

/** Durée du fondu enchaîné : de 1 à 12 secondes (comme dans Apple Music). */
export const CROSSFADE_MIN_SECONDS = 1;
export const CROSSFADE_MAX_SECONDS = 12;
/** Clé du navigateur (localStorage) qui mémorise les réglages du fondu. */
const CROSSFADE_STORAGE_KEY = 'gpc.crossfade';
/** On commence à télécharger le morceau suivant quelques secondes avant le début du fondu. */
const PRELOAD_MARGIN_SECONDS = 8;

/**
 * Un « deck » (comme sur une table de mixage de DJ) : une balise <audio>,
 * son réglage de volume Web Audio, et l'adresse du fichier qu'elle lit.
 * Il y en a deux : pendant un fondu enchaîné, l'un baisse pendant que l'autre monte.
 */
interface Deck {
  audio: HTMLAudioElement;
  /** Réglage de volume (créé au premier lancement, car il faut un geste de l'utilisateur). */
  gain: GainNode | null;
  /** Adresse temporaire (blob:) du fichier lu, à libérer quand on n'en a plus besoin. */
  url: string;
}

/** Morceau suivant déjà téléchargé, prêt pour le fondu enchaîné. */
interface PreparedTrack {
  index: number;
  trackId: string;
  /** Vide tant que le téléchargement n'est pas fini. */
  url: string;
}

/**
 * Lecteur de musique partagé par toute l'application.
 *
 * Comme le service est créé une seule fois (providedIn: 'root'), la musique
 * continue quand on change de page. Le mini-lecteur, la vue « En cours de
 * lecture » et la page Backing tracks utilisent tous ce même service.
 *
 * La « file d'attente » est la liste `queue` : le morceau en cours est à la
 * position `currentIndex`, les morceaux « À suivre » sont ceux d'après.
 */
@Injectable({ providedIn: 'root' })
export class PlayerService {
  private readonly trackService = inject(TrackService);
  private readonly auth = inject(AuthService);
  private readonly visualizer = inject(VisualizerService);
  private readonly history = inject(HistoryService);

  /** Les deux decks. `activeDeck` (0 ou 1) indique celui du morceau en cours. */
  private readonly decks: [Deck, Deck] = [
    { audio: new Audio(), gain: null, url: '' },
    { audio: new Audio(), gain: null, url: '' },
  ];
  private activeDeck = 0;

  /** Numéro de la demande en cours : évite qu'un vieux téléchargement remplace un plus récent. */
  private requestId = 0;
  /** Liste dans l'ordre d'origine (sert à revenir à l'ordre normal après l'aléatoire). */
  private originalList: Track[] = [];
  /** true quand l'écoute du morceau en cours est déjà enregistrée dans l'historique. */
  private historyRecorded = false;
  /** Morceau suivant préparé pour le fondu (ou null). */
  private prepared: PreparedTrack | null = null;
  /** Fondu en cours : le deck qui s'éteint, et le minuteur qui l'arrêtera à la fin. */
  private fading: { deck: Deck; timer: ReturnType<typeof setTimeout> } | null = null;

  // ---------- État lisible par les composants ----------
  readonly queue = signal<Track[]>([]);
  readonly currentIndex = signal(-1);
  readonly isPlaying = signal(false);
  readonly loading = signal(false);
  readonly currentTime = signal(0);
  readonly duration = signal(0);
  readonly volume = signal(1);
  readonly muted = signal(false);
  readonly speed = signal(1);
  readonly shuffle = signal(false);
  readonly repeatMode = signal<RepeatMode>('none');
  /** À la fin d'un morceau, on passe automatiquement au suivant. */
  readonly autoNext = signal(true);

  /** Fondu enchaîné activé ou non, et sa durée en secondes (mémorisés dans le navigateur). */
  readonly crossfadeEnabled = signal(false);
  readonly crossfadeSeconds = signal(6);
  /** true pendant un fondu enchaîné (les deux morceaux jouent en même temps). */
  readonly crossfading = signal(false);

  /** true quand la vue « En cours de lecture » plein écran est ouverte. */
  readonly expanded = signal(false);
  /** true quand le panneau « File d'attente » est ouvert. */
  readonly queueOpen = signal(false);
  /** true quand le visualiseur plein écran est ouvert. */
  readonly visualizerOpen = signal(false);
  /** Augmente de 1 à chaque ajout dans la file : sert à faire « rebondir » le compteur du mini-lecteur. */
  readonly queueBump = signal(0);

  /** Numéro de version de chaque pochette : change quand on la modifie, pour forcer son rechargement. */
  private readonly coverVersion = signal<Record<string, number>>({});

  /** Vitesses proposées (x1 = normale). */
  readonly speeds = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5];

  // ---------- Valeurs calculées ----------
  /** Morceau en cours (ou null si rien ne joue). */
  readonly currentTrack = computed<Track | null>(() => this.queue()[this.currentIndex()] ?? null);
  /** Morceaux qui passeront après le morceau en cours. */
  readonly upNext = computed(() => this.queue().slice(this.currentIndex() + 1));
  /** Avancement en pourcentage (0 à 100) pour la barre de progression. */
  readonly progress = computed(() => (this.duration() > 0 ? (this.currentTime() / this.duration()) * 100 : 0));

  /** La balise <audio> du morceau en cours. */
  private get audio(): HTMLAudioElement {
    return this.decks[this.activeDeck].audio;
  }

  constructor() {
    this.loadCrossfadeSettings();

    // On écoute les événements des deux balises <audio>.
    // Seuls ceux du deck ACTIF comptent : pendant un fondu, l'ancien morceau
    // continue de jouer en fond, mais ce n'est plus « le morceau en cours ».
    this.decks.forEach((deck, index) => {
      const isActive = () => index === this.activeDeck;

      deck.audio.addEventListener('play', () => {
        if (isActive()) {
          this.isPlaying.set(true);
        }
      });
      deck.audio.addEventListener('pause', () => {
        if (isActive()) {
          this.isPlaying.set(false);
        }
      });
      deck.audio.addEventListener('timeupdate', () => {
        if (isActive()) {
          this.currentTime.set(deck.audio.currentTime);
          this.recordInHistoryIfListened();
          this.checkCrossfade();
        }
      });
      deck.audio.addEventListener('loadedmetadata', () => {
        if (isActive()) {
          this.duration.set(deck.audio.duration);
        }
        // Le navigateur remet la vitesse à x1 à chaque nouveau fichier : on remet la nôtre
        deck.audio.playbackRate = this.speed();
      });
      deck.audio.addEventListener('ended', () => {
        if (isActive()) {
          this.onEnded();
        }
      });
    });

    // Déconnexion (bouton, page Profil, session expirée…) : on coupe la musique.
    // effect() se relance tout seul à chaque changement du token.
    effect(() => {
      if (!this.auth.token()) {
        untracked(() => this.stop()); // untracked : stop() ne doit pas relancer l'effet
      }
    });
  }

  // =====================================================================
  //  Lancer la lecture
  // =====================================================================

  /** Lit un morceau, en gardant la liste d'où il vient comme file d'attente. */
  playOne(track: Track, list: Track[]): void {
    this.originalList = [...list];
    const ordered = this.buildOrder(list, track);
    this.queue.set(ordered);
    this.playAt(ordered.findIndex((t) => t.id === track.id));
  }

  /** Bouton « Tout lire » : lit toute la liste depuis le début. */
  playAll(list: Track[]): void {
    if (list.length === 0) {
      return;
    }
    this.originalList = [...list];
    this.queue.set(this.buildOrder(list, null));
    this.playAt(0);
  }

  /** Joue (sans fondu) le morceau qui se trouve à la position `index` de la file. */
  playAt(index: number): void {
    const track = this.queue()[index];
    if (!track) {
      return;
    }
    // Un changement de morceau « à la main » coupe un éventuel fondu en cours
    this.finishCrossfade();

    this.currentIndex.set(index);
    this.loading.set(true);
    this.currentTime.set(0);
    this.duration.set(0);
    this.historyRecorded = false; // nouveau morceau : nouvelle écoute à enregistrer
    const myRequest = ++this.requestId;

    // Le morceau a déjà été téléchargé pour le fondu : on s'en sert directement
    const prepared = this.prepared;
    if (prepared && prepared.url && prepared.trackId === track.id) {
      this.prepared = null;
      this.startOnActiveDeck(prepared.url);
      return;
    }
    this.dropPrepared();

    // Le fichier est protégé par le token : on le télécharge, puis on le donne à <audio>
    this.trackService.audio(track.id).subscribe({
      next: (blob) => {
        if (myRequest !== this.requestId) {
          return; // l'utilisateur a déjà demandé un autre morceau entre-temps
        }
        this.startOnActiveDeck(URL.createObjectURL(blob));
      },
      error: (error) => {
        console.error('[Player] Lecture impossible', error);
        this.loading.set(false);
      },
    });
  }

  // =====================================================================
  //  Commandes du lecteur
  // =====================================================================

  togglePlay(): void {
    if (!this.currentTrack()) {
      return;
    }
    this.finishCrossfade(); // pause pendant un fondu : on coupe aussi l'ancien morceau
    if (this.audio.paused) {
      void this.audio.play();
    } else {
      this.audio.pause();
    }
  }

  next(): void {
    const length = this.queue().length;
    if (length === 0) {
      return;
    }
    // Après le dernier morceau, on revient au premier
    this.playAt((this.currentIndex() + 1) % length);
  }

  previous(): void {
    // Comme sur Apple Music : après 3 secondes, « précédent » revient au début du morceau
    if (this.audio.currentTime > 3) {
      this.seek(0);
      return;
    }
    const length = this.queue().length;
    if (length === 0) {
      return;
    }
    this.playAt((this.currentIndex() - 1 + length) % length);
  }

  /** Se place à `seconds` secondes dans le morceau. */
  seek(seconds: number): void {
    this.audio.currentTime = seconds;
    this.currentTime.set(seconds);
  }

  /** Volume entre 0 et 1. */
  setVolume(value: number): void {
    this.volume.set(value);
    this.muted.set(value === 0);
    this.applyLevel(this.decks[this.activeDeck], this.outputLevel());
  }

  toggleMute(): void {
    this.muted.update((value) => !value);
    this.applyLevel(this.decks[this.activeDeck], this.outputLevel());
  }

  setSpeed(speed: number): void {
    this.speed.set(speed);
    this.decks.forEach((deck) => (deck.audio.playbackRate = speed));
  }

  /** Bouton répétition : aucune → toute la file → ce morceau → aucune… (comme Apple Music). */
  cycleRepeat(): void {
    const order: RepeatMode[] = ['none', 'all', 'one'];
    const nextMode = order[(order.indexOf(this.repeatMode()) + 1) % order.length];
    this.setRepeatMode(nextMode);
  }

  setRepeatMode(mode: RepeatMode): void {
    this.repeatMode.set(mode);
    // En mode « one », le navigateur relance tout seul le même morceau
    this.decks.forEach((deck) => (deck.audio.loop = mode === 'one'));
  }

  /** Active / désactive l'aléatoire. Le morceau en cours reste en tête de file. */
  toggleShuffle(): void {
    this.shuffle.update((value) => !value);
    const current = this.currentTrack();
    if (!current) {
      return;
    }
    const ordered = this.buildOrder(this.originalList, current);
    this.queue.set(ordered);
    this.currentIndex.set(ordered.findIndex((t) => t.id === current.id));
  }

  /** Arrête tout et ferme le lecteur. */
  stop(): void {
    this.requestId++; // annule un éventuel téléchargement en cours
    this.finishCrossfade();
    this.dropPrepared();
    this.decks.forEach((deck) => this.emptyDeck(deck));
    this.queue.set([]);
    this.originalList = [];
    this.currentIndex.set(-1);
    this.currentTime.set(0);
    this.duration.set(0);
    this.loading.set(false);
    this.expanded.set(false);
    this.queueOpen.set(false);
    this.visualizerOpen.set(false);
  }

  // =====================================================================
  //  Fondu enchaîné
  // =====================================================================

  /** Active ou désactive le fondu enchaîné, et choisit sa durée (en secondes). */
  setCrossfade(enabled: boolean, seconds = this.crossfadeSeconds()): void {
    const clamped = Math.min(CROSSFADE_MAX_SECONDS, Math.max(CROSSFADE_MIN_SECONDS, Math.round(seconds)));
    this.crossfadeEnabled.set(enabled);
    this.crossfadeSeconds.set(clamped);
    if (!enabled) {
      this.dropPrepared();
    }
    try {
      localStorage.setItem(CROSSFADE_STORAGE_KEY, JSON.stringify({ enabled, seconds: clamped }));
    } catch (error) {
      console.warn('[Player] Réglage du fondu non mémorisé', error);
    }
  }

  /**
   * Appelée plusieurs fois par seconde pendant la lecture :
   * 1. un peu avant la fin, on télécharge le morceau suivant ;
   * 2. quand il reste « durée du fondu » secondes, on lance le fondu.
   */
  private checkCrossfade(): void {
    const audio = this.audio;
    if (!this.crossfadeEnabled() || this.fading || this.loading() || audio.paused) {
      return;
    }
    const nextIndex = this.autoNextIndex();
    const duration = audio.duration;
    if (nextIndex === null || !Number.isFinite(duration) || duration <= 0) {
      return;
    }
    // Morceau très court : le fondu ne dure pas plus d'un tiers du morceau
    const seconds = Math.min(this.crossfadeSeconds(), duration / 3);
    const remaining = duration - audio.currentTime;

    if (remaining <= seconds + PRELOAD_MARGIN_SECONDS) {
      this.prepare(nextIndex);
    }
    if (remaining <= seconds && this.prepared?.url) {
      // Si le téléchargement a pris du retard, le fondu dure seulement le temps qu'il reste
      this.startCrossfade(Math.max(0.5, Math.min(seconds, remaining)));
    }
  }

  /** Télécharge à l'avance le morceau n° `index` de la file. */
  private prepare(index: number): void {
    const track = this.queue()[index];
    if (!track || (this.prepared?.index === index && this.prepared.trackId === track.id)) {
      return; // déjà en préparation
    }
    this.dropPrepared();
    const prepared: PreparedTrack = { index, trackId: track.id, url: '' };
    this.prepared = prepared;

    this.trackService.audio(track.id).subscribe({
      next: (blob) => {
        if (this.prepared !== prepared) {
          return; // la préparation a été annulée entre-temps
        }
        prepared.url = URL.createObjectURL(blob);
      },
      error: (error) => console.error('[Player] Préparation du morceau suivant impossible', error),
    });
  }

  /** Lance le fondu : le morceau en cours baisse, le suivant monte, pendant `seconds` secondes. */
  private startCrossfade(seconds: number): void {
    const prepared = this.prepared;
    // La file a pu changer depuis la préparation (morceau retiré ou déplacé)
    if (!prepared || this.queue()[prepared.index]?.id !== prepared.trackId) {
      this.dropPrepared();
      return;
    }
    this.prepared = null;

    // L'ancien deck devient « celui qui s'éteint », l'autre devient le deck actif
    const oldDeck = this.decks[this.activeDeck];
    this.activeDeck = this.activeDeck === 0 ? 1 : 0;
    const newDeck = this.decks[this.activeDeck];

    this.currentIndex.set(prepared.index);
    this.currentTime.set(0);
    this.duration.set(0);
    this.historyRecorded = false;
    this.isPlaying.set(true);

    this.loadDeck(newDeck, prepared.url);
    this.applyLevel(newDeck, 0); // le nouveau morceau démarre en silence…
    void newDeck.audio.play().catch((error) => console.warn('[Player] Lecture bloquée par le navigateur', error));
    this.applyLevel(newDeck, this.outputLevel(), seconds); // …et monte progressivement
    this.applyLevel(oldDeck, 0, seconds); // pendant que l'ancien descend

    this.crossfading.set(true);
    this.fading = { deck: oldDeck, timer: setTimeout(() => this.finishCrossfade(), seconds * 1000) };
  }

  /** Termine le fondu tout de suite : l'ancien morceau s'arrête. */
  private finishCrossfade(): void {
    if (!this.fading) {
      return;
    }
    clearTimeout(this.fading.timer);
    this.emptyDeck(this.fading.deck);
    this.fading = null;
    this.crossfading.set(false);
    // Si le fondu est coupé avant la fin, le nouveau morceau passe directement à plein volume
    this.applyLevel(this.decks[this.activeDeck], this.outputLevel());
  }

  /** Abandonne le morceau préparé (et libère son fichier). */
  private dropPrepared(): void {
    if (this.prepared?.url) {
      URL.revokeObjectURL(this.prepared.url);
    }
    this.prepared = null;
  }

  /** Position du morceau qui passera automatiquement après celui-ci (ou null s'il n'y en a pas). */
  private autoNextIndex(): number | null {
    if (this.repeatMode() === 'one') {
      return null; // le même morceau boucle
    }
    if (!this.autoNext() && this.repeatMode() !== 'all') {
      return null; // on s'arrête après ce morceau
    }
    const next = this.currentIndex() + 1;
    if (next < this.queue().length) {
      return next;
    }
    return this.repeatMode() === 'all' && this.queue().length > 0 ? 0 : null;
  }

  private loadCrossfadeSettings(): void {
    try {
      const saved = JSON.parse(localStorage.getItem(CROSSFADE_STORAGE_KEY) ?? 'null');
      if (saved && typeof saved.enabled === 'boolean' && typeof saved.seconds === 'number') {
        this.crossfadeEnabled.set(saved.enabled);
        this.crossfadeSeconds.set(Math.min(CROSSFADE_MAX_SECONDS, Math.max(CROSSFADE_MIN_SECONDS, saved.seconds)));
      }
    } catch (error) {
      console.warn('[Player] Réglage du fondu illisible, valeurs par défaut utilisées', error);
    }
  }

  // =====================================================================
  //  File d'attente
  // =====================================================================

  /** « Lire ensuite » : le morceau passera juste après celui en cours. */
  playNext(track: Track): void {
    if (!this.currentTrack()) {
      this.playOne(track, [track]);
      return;
    }
    this.insertInQueue(track, this.currentIndex() + 1);
  }

  /** « Ajouter à la file » : le morceau passera à la fin de la file. */
  addToQueue(track: Track): void {
    if (!this.currentTrack()) {
      this.playOne(track, [track]);
      return;
    }
    this.insertInQueue(track, this.queue().length);
  }

  /** Retire un morceau de la partie « À suivre » (upNextIndex = position dans upNext). */
  removeFromUpNext(upNextIndex: number): void {
    const realIndex = this.currentIndex() + 1 + upNextIndex;
    this.queue.update((list) => list.filter((_, i) => i !== realIndex));
  }

  /** Déplace un morceau dans « À suivre » (utilisé par le glisser-déposer). */
  moveInUpNext(from: number, to: number): void {
    const start = this.currentIndex() + 1;
    this.queue.update((list) => {
      const copy = [...list];
      const [moved] = copy.splice(start + from, 1);
      copy.splice(start + to, 0, moved);
      return copy;
    });
  }

  /** Vide « À suivre » (le morceau en cours continue). */
  clearUpNext(): void {
    this.queue.update((list) => list.slice(0, this.currentIndex() + 1));
  }

  /** Saute directement à un morceau de « À suivre ». */
  jumpToUpNext(upNextIndex: number): void {
    this.playAt(this.currentIndex() + 1 + upNextIndex);
  }

  // =====================================================================
  //  Synchronisation avec la page Backing tracks
  // =====================================================================

  /** Un morceau a changé (titre, pochette…) : on met à jour la file. */
  updateTrack(id: string, changes: Partial<Track>): void {
    this.queue.update((list) => list.map((t) => (t.id === id ? { ...t, ...changes } : t)));
    this.originalList = this.originalList.map((t) => (t.id === id ? { ...t, ...changes } : t));
  }

  /** Un morceau a été supprimé : on le retire de la file (et on arrête s'il jouait). */
  removeTrack(id: string): void {
    if (this.currentTrack()?.id === id) {
      this.stop();
      return;
    }
    const current = this.currentTrack();
    this.queue.update((list) => list.filter((t) => t.id !== id));
    this.originalList = this.originalList.filter((t) => t.id !== id);
    if (current) {
      this.currentIndex.set(this.queue().findIndex((t) => t.id === current.id));
    }
  }

  /** Adresse de la pochette d'un morceau (ou l'image par défaut). */
  coverUrl(track: Track | null): string {
    if (!track?.hasCover) {
      return '/default-cover.svg';
    }
    const url = this.trackService.coverUrl(track.id, this.auth.token());
    const version = this.coverVersion()[track.id];
    return version ? `${url}&v=${version}` : url;
  }

  /** À appeler après un changement de pochette, pour que l'image se recharge partout. */
  refreshCover(id: string): void {
    this.coverVersion.update((versions) => ({ ...versions, [id]: Date.now() }));
  }

  /** Transforme des secondes en texte « m:ss » (ex : 75 → « 1:15 »). */
  formatTime(seconds: number): string {
    if (!Number.isFinite(seconds) || seconds < 0) {
      return '0:00';
    }
    const minutes = Math.floor(seconds / 60);
    const rest = Math.floor(seconds % 60);
    return `${minutes}:${rest.toString().padStart(2, '0')}`;
  }

  // =====================================================================
  //  Fonctions internes
  // =====================================================================

  /** Met un fichier dans le deck actif et le lance à plein volume. */
  private startOnActiveDeck(url: string): void {
    const deck = this.decks[this.activeDeck];
    this.loadDeck(deck, url);
    this.applyLevel(deck, this.outputLevel());
    this.loading.set(false);
    void deck.audio.play().catch((error) => console.warn('[Player] Lecture bloquée par le navigateur', error));
  }

  /** Donne un nouveau fichier à un deck (et libère l'ancien). */
  private loadDeck(deck: Deck, url: string): void {
    if (deck.url) {
      URL.revokeObjectURL(deck.url);
    }
    deck.url = url;
    deck.audio.src = url;
    deck.audio.loop = this.repeatMode() === 'one';
    // Le son du deck passe par Web Audio : volume, fondus et visualiseur
    deck.gain ??= this.visualizer.connectMediaElement(deck.audio);
  }

  /** Arrête un deck et libère son fichier. */
  private emptyDeck(deck: Deck): void {
    deck.audio.pause();
    deck.audio.removeAttribute('src');
    deck.audio.load();
    if (deck.url) {
      URL.revokeObjectURL(deck.url);
      deck.url = '';
    }
  }

  /** Volume réellement envoyé aux haut-parleurs (0 si le son est coupé). */
  private outputLevel(): number {
    return this.muted() ? 0 : this.volume();
  }

  /**
   * Règle le volume d'un deck. Avec `rampSeconds`, le volume change progressivement
   * (c'est Web Audio qui fait la transition, de façon parfaitement régulière).
   */
  private applyLevel(deck: Deck, level: number, rampSeconds = 0): void {
    const gain = deck.gain;
    if (!gain) {
      return;
    }
    const now = gain.context.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(gain.gain.value, now); // on part du volume actuel
    if (rampSeconds > 0) {
      gain.gain.linearRampToValueAtTime(level, now + rampSeconds);
    } else {
      gain.gain.setValueAtTime(level, now);
    }
  }

  /**
   * Enregistre l'écoute dans l'historique une seule fois par morceau, après 10 secondes
   * (ou la moitié du morceau s'il est très court) : un morceau zappé tout de suite ne compte pas.
   */
  private recordInHistoryIfListened(): void {
    const track = this.currentTrack();
    const duration = this.audio.duration;
    if (this.historyRecorded || !track || !Number.isFinite(duration) || duration <= 0) {
      return;
    }
    if (this.audio.currentTime < Math.min(10, duration / 2)) {
      return;
    }
    this.historyRecorded = true;
    this.history.record(track.id).subscribe({
      error: (error) => console.error("[Player] Impossible d'enregistrer l'écoute dans l'historique", error),
    });
  }

  /** Appelée quand un morceau se termine (sans fondu, ou si le fondu n'a pas pu se préparer à temps). */
  private onEnded(): void {
    const isLast = this.currentIndex() >= this.queue().length - 1;

    if (!this.autoNext() && this.repeatMode() !== 'all') {
      return; // on s'arrête après ce morceau
    }
    if (isLast) {
      if (this.repeatMode() !== 'all') {
        return; // fin de la file
      }
      // « Répéter » : on recommence ; en aléatoire, on remélange pour varier
      if (this.shuffle()) {
        this.queue.set(this.shuffleList(this.originalList));
      }
      this.playAt(0);
      return;
    }
    this.playAt(this.currentIndex() + 1);
  }

  /** Ajoute un morceau à la position `index` de la file (en enlevant un éventuel doublon à venir). */
  private insertInQueue(track: Track, index: number): void {
    const current = this.currentIndex();
    this.queue.update((list) => {
      // On enlève l'ancien exemplaire s'il était déjà « À suivre »
      const copy = list.filter((t, i) => i <= current || t.id !== track.id);
      copy.splice(Math.min(index, copy.length), 0, track);
      return copy;
    });
    this.queueBump.update((n) => n + 1);
  }

  /** Ordre de lecture : normal, ou mélangé avec `first` en tête si l'aléatoire est activé. */
  private buildOrder(list: Track[], first: Track | null): Track[] {
    if (!this.shuffle()) {
      return [...list];
    }
    const mixed = this.shuffleList(list);
    if (first) {
      const index = mixed.findIndex((t) => t.id === first.id);
      if (index !== -1) {
        mixed.splice(index, 1);
        mixed.unshift(first);
      }
    }
    return mixed;
  }

  /** Renvoie une copie mélangée de la liste (méthode de « Fisher-Yates »). */
  private shuffleList(list: Track[]): Track[] {
    const copy = [...list];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }
}
