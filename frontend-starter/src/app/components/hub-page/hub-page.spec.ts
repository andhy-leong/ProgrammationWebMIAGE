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
import { HUB_PAGE_SIZE, HubPageComponent, SEARCH_DEBOUNCE_MS } from './hub-page';

function hubCreation(id: string, title: string, ownerId = 'u2', createdAt = '2026-11-28T10:00:00.000Z'): HubCreation {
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
    createdAt,
    updatedAt: '2026-11-28T10:00:00.000Z',
  };
}

describe('HubPageComponent', () => {
  /** Une réponse HTTP par appel, que le test émet quand il veut. */
  let hubCalls: { q: string; before?: string; response: Subject<HubCreation[]> }[];
  const api = {
    hub: vi.fn((q: string, before?: string) => {
      const response = new Subject<HubCreation[]>();
      hubCalls.push({ q, before, response });
      return response;
    }),
    list: vi.fn(),
    create: vi.fn(),
  };
  const snackBar = { open: vi.fn() };
  let activityResponse: Subject<HubCreation[]>;
  const friendsApi = { activity: vi.fn((_before?: string) => (activityResponse = new Subject<HubCreation[]>())) };

  /** Une page pleine : `count` créations, de plus en plus anciennes. */
  const page = (prefix: string, count: number) =>
    Array.from({ length: count }, (_, i) =>
      hubCreation(
        `${prefix}${i}`,
        `${prefix} ${i}`,
        'u2',
        new Date(Date.UTC(2026, 10, 28, 10, 0, 0) - i * 1000).toISOString(),
      ),
    );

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

  it('« Voir plus » : demande la page suivante avant la dernière création et l’ajoute', () => {
    const hub = setup();
    const first = page('a', HUB_PAGE_SIZE);
    hubCalls[0].response.next(first);
    expect(hub.canLoadMore()).toBe(true);

    hub.loadMore();
    hub.loadMore(); // ignoré : une page est déjà en cours
    expect(hubCalls).toHaveLength(2);
    expect(hubCalls[1]).toMatchObject({ q: '', before: first[first.length - 1].createdAt });
    expect(hub.loadingMore()).toBe(true);

    hubCalls[1].response.next([hubCreation('b0', 'Dernière', 'u2', '2026-11-27T10:00:00.000Z')]);
    expect(hub.creations()).toHaveLength(HUB_PAGE_SIZE + 1);
    expect(hub.loadingMore()).toBe(false);
    expect(hub.canLoadMore()).toBe(false); // page incomplète : c'était la fin
  });

  it('« Voir plus » : une page arrivée après une nouvelle recherche est ignorée', () => {
    const hub = setup();
    hubCalls[0].response.next(page('a', HUB_PAGE_SIZE));
    hub.loadMore();
    hub.search.setValue('lune');
    vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
    hubCalls[2].response.next([hubCreation('l1', 'Lune')]);
    hubCalls[1].response.next(page('old', 3));
    expect(hub.creations().map((c) => c.title)).toEqual(['Lune']);
    expect(hub.loadingMore()).toBe(false);
  });

  it('« Voir plus » : pas de bouton si la première page est incomplète, et erreur signalée', () => {
    const hub = setup();
    hubCalls[0].response.next([hubCreation('c1', 'Seule')]);
    expect(hub.canLoadMore()).toBe(false);

    hub.selectTab('friends');
    activityResponse.next(page('f', HUB_PAGE_SIZE));
    expect(hub.canLoadMore()).toBe(true);
    hub.loadMore();
    expect(friendsApi.activity).toHaveBeenLastCalledWith(hub.displayed()[HUB_PAGE_SIZE - 1].createdAt);
    activityResponse.error({ error: { message: 'Hors ligne' } });
    expect(hub.loadingMore()).toBe(false);
    expect(hub.activity()).toHaveLength(HUB_PAGE_SIZE);
    expect(snackBar.open).toHaveBeenCalledWith('Hors ligne', 'Fermer', expect.anything());
  });

  it('onglet Amis : « Voir plus » ajoute la suite de l’activité', () => {
    const hub = setup();
    hub.selectTab('friends');
    activityResponse.next(page('f', HUB_PAGE_SIZE));
    hub.loadMore();
    activityResponse.next(page('g', 2));
    expect(hub.displayed()).toHaveLength(HUB_PAGE_SIZE + 2);
    expect(hub.canLoadMore()).toBe(false);
  });

  it('onglets au clavier : flèches, Début et Fin changent d’onglet et déplacent le focus', () => {
    const hub = setup();
    const tablist = document.createElement('div');
    tablist.innerHTML = '<button id="tab-recent"></button><button id="tab-friends"></button>';
    document.body.appendChild(tablist);
    const press = (key: string) => {
      const event = new KeyboardEvent('keydown', { key, cancelable: true });
      Object.defineProperty(event, 'currentTarget', { value: tablist });
      hub.onTabKeydown(event);
      return event;
    };

    expect(press('ArrowRight').defaultPrevented).toBe(true);
    expect(hub.tab()).toBe('friends');
    expect(document.activeElement?.id).toBe('tab-friends');
    press('ArrowRight'); // on boucle
    expect(hub.tab()).toBe('recent');
    press('End');
    expect(hub.tab()).toBe('friends');
    press('Home');
    expect(hub.tab()).toBe('recent');
    press('ArrowLeft');
    expect(hub.tab()).toBe('friends');
    expect(press('a').defaultPrevented).toBe(false);
    tablist.remove();
  });
});
