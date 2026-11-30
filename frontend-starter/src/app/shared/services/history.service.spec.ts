import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HistoryService } from './history.service';

describe('HistoryService', () => {
  let service: HistoryService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(HistoryService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('list() fait un GET avec la limite demandée', () => {
    service.list(20).subscribe((entries) => expect(entries).toEqual([]));
    const req = httpMock.expectOne((r) => r.url === '/api/history');
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('limit')).toBe('20');
    req.flush([]);
  });

  it("record() envoie l'identifiant de la piste et prévient la page (version + 1)", () => {
    const before = service.version();
    service.record('665f00000000000000000001').subscribe();
    const req = httpMock.expectOne('/api/history');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ trackId: '665f00000000000000000001' });
    req.flush({ id: 'h1', playedAt: '2026-11-30T14:32:00.000Z', track: {} });
    expect(service.version()).toBe(before + 1);
  });

  it("counts() renvoie directement le dictionnaire { trackId: nombre d'écoutes }", () => {
    service.counts().subscribe((counts) => expect(counts).toEqual({ a1: 3, b2: 1 }));
    const req = httpMock.expectOne('/api/history/counts');
    expect(req.request.method).toBe('GET');
    req.flush({ counts: { a1: 3, b2: 1 } });
  });

  it("clear() fait un DELETE et prévient la page", () => {
    const before = service.version();
    service.clear().subscribe();
    const req = httpMock.expectOne('/api/history');
    expect(req.request.method).toBe('DELETE');
    req.flush(null, { status: 204, statusText: 'No Content' });
    expect(service.version()).toBe(before + 1);
  });
});
