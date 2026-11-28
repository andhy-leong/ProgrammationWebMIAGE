import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Creation, NewCreation } from '../models/creation.model';
import { CreationService } from './creation.service';

describe('CreationService', () => {
  let service: CreationService;
  let httpMock: HttpTestingController;

  const creation: Creation = {
    id: 'c1',
    ownerId: 'u1',
    title: 'Perf',
    visibility: 'private',
    slot: 0,
    durationMs: 1000,
    initialPreset: 'Départ',
    events: [],
    thumbnail: null,
    remixOf: [],
    createdAt: '2026-11-28T10:00:00.000Z',
    updatedAt: '2026-11-28T10:00:00.000Z',
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(CreationService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('list() appelle GET /api/creations', () => {
    service.list().subscribe((list) => expect(list).toEqual([creation]));
    const req = httpMock.expectOne('/api/creations');
    expect(req.request.method).toBe('GET');
    req.flush([creation]);
  });

  it('create() envoie la performance en POST', () => {
    const body: NewCreation = {
      title: 'Perf',
      durationMs: 1000,
      initialPreset: 'Départ',
      events: [{ t: 0, type: 'preset', preset: 'X' }],
      thumbnail: null,
      slot: 0,
    };
    service.create(body).subscribe((created) => expect(created.id).toBe('c1'));
    const req = httpMock.expectOne('/api/creations');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual(body);
    req.flush(creation);
  });

  it('setSlot() envoie { slot } en PUT, y compris null pour vider le pad', () => {
    service.setSlot('c1', 3).subscribe();
    const put = httpMock.expectOne('/api/creations/c1/slot');
    expect(put.request.method).toBe('PUT');
    expect(put.request.body).toEqual({ slot: 3 });
    put.flush({ ...creation, slot: 3 });

    service.setSlot('c1', null).subscribe();
    const clear = httpMock.expectOne('/api/creations/c1/slot');
    expect(clear.request.body).toEqual({ slot: null });
    clear.flush({ ...creation, slot: null });
  });

  it('rename() et delete() utilisent les bonnes routes', () => {
    service.rename('c1', 'Nouveau').subscribe();
    const rename = httpMock.expectOne('/api/creations/c1');
    expect(rename.request.method).toBe('PUT');
    expect(rename.request.body).toEqual({ title: 'Nouveau' });
    rename.flush(creation);

    service.delete('c1').subscribe();
    const del = httpMock.expectOne('/api/creations/c1');
    expect(del.request.method).toBe('DELETE');
    del.flush(null, { status: 204, statusText: 'No Content' });
  });

  it('setVisibility() envoie { visibility } en PUT', () => {
    service.setVisibility('c1', 'public').subscribe((updated) => expect(updated.visibility).toBe('public'));
    const req = httpMock.expectOne('/api/creations/c1/visibility');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ visibility: 'public' });
    req.flush({ ...creation, visibility: 'public' });
  });

  it('hub() liste les créations publiques, avec la recherche dans ?q=', () => {
    service.hub().subscribe();
    const recent = httpMock.expectOne('/api/hub/creations');
    expect(recent.request.method).toBe('GET');
    expect(recent.request.params.has('q')).toBe(false);
    recent.flush([]);

    service.hub('  lune ').subscribe();
    const search = httpMock.expectOne((req) => req.url === '/api/hub/creations');
    expect(search.request.params.get('q')).toBe('lune');
    search.flush([]);

    service.hub('lune', '2026-11-28T10:00:00.000Z').subscribe();
    const next = httpMock.expectOne((req) => req.url === '/api/hub/creations');
    expect(next.request.params.get('before')).toBe('2026-11-28T10:00:00.000Z');
    next.flush([]);
  });
});
