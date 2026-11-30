import { HttpEventType, HttpResponse } from '@angular/common/http';
import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ReactiveFormsModule } from '@angular/forms';
import { MatSnackBar } from '@angular/material/snack-bar';
import { of, Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Track } from '../../shared/models/track.model';
import { TrackMixerService } from '../../shared/services/track-mixer.service';
import { TrackService } from '../../shared/services/track.service';
import { CHAIN_OVERLAP_SECONDS, TrackMixerPageComponent } from './track-mixer-page';

function track(id: string, title: string): Track {
  return {
    id,
    title,
    originalName: `${id}.mp3`,
    mimeType: 'audio/mpeg',
    size: 1,
    createdAt: '2026-11-30T10:00:00.000Z',
  };
}

/** Faux son décodé : seule la durée est utilisée par la page. */
const buffer = (duration: number) => ({ duration }) as AudioBuffer;

/** Promesse résolue à la demande, pour simuler un décodage lent. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('TrackMixerPageComponent', () => {
  let loads: Map<string, ReturnType<typeof deferred<AudioBuffer>>>;
  const mixer = {
    playing: signal(false),
    elapsed: signal(0),
    load: vi.fn((id: string) => {
      const pending = deferred<AudioBuffer>();
      loads.set(id, pending);
      return pending.promise;
    }),
    play: vi.fn(),
    stop: vi.fn(),
    updateDeck: vi.fn(),
    setCrossfader: vi.fn(),
    render: vi.fn(),
  };
  const tracksApi = { list: vi.fn(), upload: vi.fn() };
  const snackBar = { open: vi.fn() };

  const setup = () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: TrackMixerService, useValue: mixer },
        { provide: TrackService, useValue: tracksApi },
        { provide: MatSnackBar, useValue: snackBar },
      ],
    });
    // Le visualiseur (WebGL) est remplacé par une balise vide
    TestBed.overrideComponent(TrackMixerPageComponent, {
      set: { imports: [ReactiveFormsModule], schemas: [CUSTOM_ELEMENTS_SCHEMA] },
    });
    return TestBed.createComponent(TrackMixerPageComponent).componentInstance;
  };

  /** Choisit une piste sur une platine et termine son décodage. */
  const pick = async (page: TrackMixerPageComponent, index: 0 | 1, id: string, duration: number) => {
    page.trackControls[index].setValue(id);
    loads.get(id)!.resolve(buffer(duration));
    await vi.waitFor(() => expect(page.decks()[index].buffer).not.toBeNull());
  };

  beforeEach(() => {
    vi.clearAllMocks();
    loads = new Map();
    tracksApi.list.mockReturnValue(
      of({ items: [track('t1', 'Lune'), track('t2', 'Soleil')], page: 1, limit: 20, total: 2, pages: 1 }),
    );
  });

  afterEach(() => TestBed.resetTestingModule());

  it('charge toutes les pages de musiques', () => {
    tracksApi.list.mockImplementation((page: number) =>
      of({ items: [track(`p${page}`, `Piste ${page}`)], page, limit: 20, total: 2, pages: 2 }),
    );
    const page = setup();
    expect(tracksApi.list).toHaveBeenCalledTimes(2);
    expect(page.tracks().map((t) => t.id)).toEqual(['p1', 'p2']);
    expect(page.tracksLoading()).toBe(false);
  });

  it('décode les deux pistes, calcule la durée et propose un titre', async () => {
    const page = setup();
    await pick(page, 0, 't1', 60);
    expect(page.ready()).toBe(false);
    expect(page.anyLoaded()).toBe(true);
    await pick(page, 1, 't2', 30);

    expect(page.ready()).toBe(true);
    expect(page.duration()).toBe(60);
    expect(page.title.value).toBe('Mix Lune + Soleil');
    page.deckForms[1].patchValue({ delay: 50 });
    expect(page.duration()).toBe(80);
  });

  it('ignore une piste dont le décodage se termine après un autre choix', async () => {
    const page = setup();
    page.trackControls[0].setValue('t1');
    page.trackControls[0].setValue('t2');
    loads.get('t2')!.resolve(buffer(20));
    loads.get('t1')!.resolve(buffer(99));
    await vi.waitFor(() => expect(page.decks()[0].buffer?.duration).toBe(20));
    await Promise.resolve();
    expect(page.decks()[0]).toMatchObject({ trackId: 't2', loading: false });
    expect(page.decks()[0].buffer?.duration).toBe(20);
  });

  it('affiche une erreur si la musique ne peut pas être décodée', async () => {
    const page = setup();
    page.trackControls[1].setValue('t1');
    loads.get('t1')!.reject(new Error('format inconnu'));
    await vi.waitFor(() => expect(page.decks()[1].error).toBe('Impossible de lire cette musique.'));
    expect(page.decks()[1].loading).toBe(false);
  });

  it('retirer les basses et le crossfader s’appliquent en direct', () => {
    const page = setup();
    page.toggleKill(0, 'killBass');
    expect(mixer.updateDeck).toHaveBeenLastCalledWith(0, expect.objectContaining({ killBass: true }));
    expect(page.deckSettings[0]().killBass).toBe(true);
    page.toggleKill(0, 'killBass');
    expect(page.deckSettings[0]().killBass).toBe(false);

    page.crossfader.setValue(50);
    expect(mixer.setCrossfader).toHaveBeenLastCalledWith(0.5);

    page.deckForms[1].patchValue({ volume: 0.4, speed: 7, delay: null as unknown as number });
    expect(page.deckSettings[1]()).toMatchObject({ volume: 0.4, speed: 2, delay: 0 }); // bornes et champ vidé
    page.resetDeck(1);
    expect(page.deckSettings[1]().volume).toBe(1);
  });

  it('enchaîner : B entre à la fin de A avec un fondu enchaîné ; superposer remet tout à 0', async () => {
    const page = setup();
    await pick(page, 0, 't1', 60);
    await pick(page, 1, 't2', 30);

    page.chain();
    expect(page.deckSettings[0]().fadeOut).toBe(CHAIN_OVERLAP_SECONDS);
    expect(page.deckSettings[1]()).toMatchObject({
      delay: 60 - CHAIN_OVERLAP_SECONDS,
      fadeIn: CHAIN_OVERLAP_SECONDS,
    });
    expect(page.duration()).toBe(85);

    page.superpose();
    expect(page.deckSettings[1]()).toMatchObject({ delay: 0, fadeIn: 0 });
    expect(page.duration()).toBe(60);
  });

  it('écouter puis arrêter', async () => {
    const page = setup();
    await pick(page, 0, 't1', 60);
    page.togglePlay();
    expect(mixer.play).toHaveBeenCalledWith([expect.objectContaining({ buffer: expect.anything() }), null], 0);
    mixer.playing.set(true);
    page.togglePlay();
    expect(mixer.stop).toHaveBeenCalled();
    mixer.playing.set(false);
  });

  it('enregistre le mix en WAV dans les musiques', async () => {
    const page = setup();
    await pick(page, 0, 't1', 60);
    await pick(page, 1, 't2', 30);
    mixer.render.mockResolvedValue({
      blob: new Blob(['RIFF'], { type: 'audio/wav' }),
      duration: 60,
      sampleRate: 44100,
      truncated: false,
    });
    const upload = new Subject<unknown>();
    tracksApi.upload.mockReturnValue(upload);

    await page.save();
    expect(mixer.render).toHaveBeenCalledWith([expect.anything(), expect.anything()], 0);
    const [file, title] = tracksApi.upload.mock.calls[0];
    expect(title).toBe('Mix Lune + Soleil');
    expect((file as File).name).toBe('Mix Lune  Soleil.wav');
    expect((file as File).type).toBe('audio/wav');
    expect(page.saving()).toBe(true);

    upload.next({ type: HttpEventType.UploadProgress, loaded: 1, total: 2 });
    expect(page.uploadProgress()).toBe(50);
    upload.next(new HttpResponse({ body: track('mix', 'Mix Lune + Soleil') }));
    expect(page.saving()).toBe(false);
    expect(page.tracks()[0].id).toBe('mix');
    expect(snackBar.open).toHaveBeenCalledWith(expect.stringContaining('ajouté'), 'OK', expect.anything());
  });

  it('n’enregistre pas sans les deux pistes ni sans titre, et signale une erreur', async () => {
    const page = setup();
    await page.save();
    expect(mixer.render).not.toHaveBeenCalled();

    await pick(page, 0, 't1', 60);
    await pick(page, 1, 't2', 30);
    page.title.setValue('');
    await page.save();
    expect(mixer.render).not.toHaveBeenCalled();

    page.title.setValue('Mon mix');
    mixer.render.mockRejectedValue(new Error('mémoire'));
    await page.save();
    expect(page.saving()).toBe(false);
    expect(snackBar.open).toHaveBeenCalledWith('Calcul du mix impossible.', 'Fermer', expect.anything());
  });
});
