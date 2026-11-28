import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ReactiveFormsModule } from '@angular/forms';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Creation, HubCreation } from '../../shared/models/creation.model';
import { AuthService } from '../../shared/services/auth.service';
import { CreationService } from '../../shared/services/creation.service';
import { FriendService } from '../../shared/services/friend.service';
import { PerformancePlayerService } from '../../shared/services/performance-player.service';
import { VisualizerService } from '../../shared/services/visualizer.service';
import { HubPageComponent, SEARCH_DEBOUNCE_MS } from './hub-page';

function hubCreation(id: string, title: string, ownerId = 'u2'): HubCreation {
  return {
    id,
    ownerId,
    ownerName: 'Ada',
    title,
    visibility: 'public',
    durationMs: 2000,
    initialPreset: 'X',
    events: [],
    thumbnail: null,
    remixOf: [],
    createdAt: '2026-11-28T10:00:00.000Z',
    updatedAt: '2026-11-28T10:00:00.000Z',
  };
}

describe('HubPageComponent', () => {
  /** Une réponse HTTP par appel, que le test émet quand il veut. */
  let hubCalls: { q: string; response: Subject<HubCreation[]> }[];
  const api = {
    hub: vi.fn((q: string) => {
      const response = new Subject<HubCreation[]>();
      hubCalls.push({ q, response });
      return response;
    }),
    list: vi.fn(),
    create: vi.fn(),
  };
  const snackBar = { open: vi.fn() };
  let activityResponse: Subject<HubCreation[]>;
  const friendsApi = { activity: vi.fn(() => (activityResponse = new Subject<HubCreation[]>())) };

  const setup = () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: CreationService, useValue: api },
        { provide: AuthService, useValue: { currentUser: signal({ id: 'me', name: 'Moi' }) } },
        { provide: VisualizerService, useValue: { captureThumbnail: vi.fn().mockResolvedValue(null) } },
        { provide: PerformancePlayerService, useValue: { playingId: signal(null), play: vi.fn(), stop: vi.fn() } },
        { provide: MatSnackBar, useValue: snackBar },
        { provide: FriendService, useValue: friendsApi },
      ],
    });
    // Le visualiseur (WebGL) et le panneau de mix sont remplacés par des balises vides
    TestBed.overrideComponent(HubPageComponent, {
      set: { imports: [ReactiveFormsModule], schemas: [CUSTOM_ELEMENTS_SCHEMA] },
    });
    return TestBed.createComponent(HubPageComponent).componentInstance;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    hubCalls = [];
  });

  afterEach(() => vi.useRealTimers());

  it('affiche d’abord les créations récentes', () => {
    const hub = setup();
    expect(hubCalls.map((c) => c.q)).toEqual(['']);
    hubCalls[0].response.next([hubCreation('c1', 'Lune')]);
    expect(hub.creations().map((c) => c.title)).toEqual(['Lune']);
    expect(hub.query()).toBe('');
    expect(hub.loading()).toBe(false);
  });

  it('cherche après une pause dans la frappe (une seule requête)', () => {
    const hub = setup();
    hub.search.setValue('lu');
    hub.search.setValue('lune');
    vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 1);
    expect(hubCalls).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(hubCalls.map((c) => c.q)).toEqual(['', 'lune']);
  });

  it('ignore une réponse arrivée après une recherche plus récente', () => {
    const hub = setup();
    hub.search.setValue('lune');
    vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
    // La réponse de la liste initiale arrive en retard : elle ne doit rien écraser
    hubCalls[1].response.next([hubCreation('c2', 'Lune bleue')]);
    hubCalls[0].response.next([hubCreation('c1', 'Ancienne liste')]);
    expect(hub.creations().map((c) => c.title)).toEqual(['Lune bleue']);
    expect(hub.query()).toBe('lune');
  });

  it('reconnaît mes propres créations', () => {
    const hub = setup();
    expect(hub.isMine(hubCreation('c1', 'A moi', 'me'))).toBe(true);
    expect(hub.isMine(hubCreation('c2', 'Pas à moi'))).toBe(false);
  });

  it('remix : propose la création publique + mes créations, puis enregistre le mix sans pad', async () => {
    const mine: Creation = { ...hubCreation('m1', 'Ma perf', 'me'), slot: 2 };
    const listResponse = new Subject<Creation[]>();
    api.list.mockReturnValue(listResponse);
    const createResponse = new Subject<Creation>();
    api.create.mockReturnValue(createResponse);

    const hub = setup();
    const target = hubCreation('c1', 'Lune');
    hub.openRemix(target);
    listResponse.next([mine]);
    expect(hub.mixChoices().map((c) => c.id)).toEqual(['c1', 'm1']);

    await hub.saveMix({
      performance: { durationMs: 2000, initialPreset: 'X', events: [] },
      remixOf: ['c1', 'm1'],
      title: 'Mix Lune + Ma perf',
    });
    expect(api.create).toHaveBeenCalledWith(
      expect.objectContaining({ slot: null, remixOf: ['c1', 'm1'], title: 'Mix Lune + Ma perf' }),
    );

    createResponse.next({ ...mine, id: 'new', title: 'Mix Lune + Ma perf', slot: null });
    expect(hub.remixTarget()).toBeNull();
    expect(snackBar.open).toHaveBeenCalled();
  });

  it('onglet Amis : charge l’activité une seule fois et l’affiche à la place du public', () => {
    const hub = setup();
    hubCalls[0].response.next([hubCreation('c1', 'Publique')]);
    expect(friendsApi.activity).not.toHaveBeenCalled();

    hub.selectTab('friends');
    expect(hub.activity()).toBeNull(); // en cours de chargement
    activityResponse.next([{ ...hubCreation('c2', 'Entre amis'), visibility: 'friends' }]);
    expect(hub.displayed().map((c) => c.title)).toEqual(['Entre amis']);

    hub.selectTab('recent');
    expect(hub.displayed().map((c) => c.title)).toEqual(['Publique']);
    hub.selectTab('friends');
    expect(friendsApi.activity).toHaveBeenCalledTimes(1);
  });

  it('onglet Amis : une erreur laisse une liste vide et un message', () => {
    const hub = setup();
    hub.selectTab('friends');
    activityResponse.error({ error: { message: 'Erreur serveur' } });
    expect(hub.activity()).toEqual([]);
    expect(hub.activityError()).toBe('Erreur serveur');
  });
});
