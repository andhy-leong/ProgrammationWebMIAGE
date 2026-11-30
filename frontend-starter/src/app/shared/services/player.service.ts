import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { Track } from '../models/track.model';
import { AuthService } from './auth.service';
import { HistoryService } from './history.service';
import { TrackService } from './track.service';
import { VisualizerService } from './visualizer.service';

/** Modes de répétition : aucune, toute la file, ou le morceau en cours. */
export type RepeatMode = 'none' | 'all' | 'one';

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

  /** Une seule balise <audio>, créée en code, gardée pendant toute la vie de l'app. */
  private readonly audio = new Audio();
  /** Adresse temporaire (blob:) du fichier audio en cours, à libérer après usage. */
  private audioUrl = '';
  /** Numéro de la demande en cours : évite qu'un vieux téléchargement remplace un plus récent. */
  private requestId = 0;
  /** Liste dans l'ordre d'origine (sert à revenir à l'ordre normal après l'aléatoire). */
  private originalList: Track[] = [];
  /** true quand l'écoute du morceau en cours est déjà enregistrée dans l'historique. */
  private historyRecorded = false;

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

  constructor() {
    // On écoute les événements de la balise <audio> pour mettre à jour les signaux
    this.audio.addEventListener('play', () => {
      this.isPlaying.set(true);
      // Le son passe dans le visualiseur Butterchurn (une seule fois suffit)
      this.visualizer.connectMediaElement(this.audio);
    });
    this.audio.addEventListener('pause', () => this.isPlaying.set(false));
    this.audio.addEventListener('timeupdate', () => {
      this.currentTime.set(this.audio.currentTime);
      this.recordInHistoryIfListened();
    });
    this.audio.addEventListener('loadedmetadata', () => {
      this.duration.set(this.audio.duration);
      // Le navigateur remet la vitesse à x1 à chaque nouveau fichier : on remet la nôtre
      this.audio.playbackRate = this.speed();
    });
    this.audio.addEventListener('ended', () => this.onEnded());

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

  /** Joue le morceau qui se trouve à la position `index` de la file. */
  playAt(index: number): void {
    const track = this.queue()[index];
    if (!track) {
      return;
    }
    this.currentIndex.set(index);
    this.loading.set(true);
    this.currentTime.set(0);
    this.duration.set(0);
    this.historyRecorded = false; // nouveau morceau : nouvelle écoute à enregistrer

    const myRequest = ++this.requestId;
    // Le fichier est protégé par le token : on le télécharge, puis on le donne à <audio>
    this.trackService.audio(track.id).subscribe({
      next: (blob) => {
        if (myRequest !== this.requestId) {
          return; // l'utilisateur a déjà demandé un autre morceau entre-temps
        }
        this.releaseAudioUrl();
        this.audioUrl = URL.createObjectURL(blob);
        this.audio.src = this.audioUrl;
        this.loading.set(false);
        void this.audio.play().catch((error) => console.warn('[Player] Lecture bloquée par le navigateur', error));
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
    this.audio.volume = value;
    this.volume.set(value);
    this.setMuted(value === 0);
  }

  toggleMute(): void {
    this.setMuted(!this.muted());
  }

  private setMuted(muted: boolean): void {
    this.audio.muted = muted;
    this.muted.set(muted);
  }

  setSpeed(speed: number): void {
    this.speed.set(speed);
    this.audio.playbackRate = speed;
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
    this.audio.loop = mode === 'one';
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
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    this.releaseAudioUrl();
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

  /** Appelée quand un morceau se termine (jamais en mode « one » : le navigateur boucle tout seul). */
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

  private releaseAudioUrl(): void {
    if (this.audioUrl) {
      URL.revokeObjectURL(this.audioUrl);
      this.audioUrl = '';
    }
  }
}
