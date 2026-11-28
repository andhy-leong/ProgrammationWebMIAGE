import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FriendService } from './friend.service';

describe('FriendService', () => {
  let service: FriendService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(FriendService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('list() et activity() utilisent GET', () => {
    service.list().subscribe((list) => expect(list.friends).toEqual([]));
    const list = httpMock.expectOne('/api/friends');
    expect(list.request.method).toBe('GET');
    list.flush({ friends: [], incoming: [], outgoing: [] });

    service.activity().subscribe();
    const activity = httpMock.expectOne('/api/friends/activity');
    expect(activity.request.method).toBe('GET');
    expect(activity.request.params.has('before')).toBe(false);
    activity.flush([]);

    service.activity('2026-11-28T10:00:00.000Z').subscribe();
    const next = httpMock.expectOne((req) => req.url === '/api/friends/activity');
    expect(next.request.params.get('before')).toBe('2026-11-28T10:00:00.000Z');
    next.flush([]);
  });

  it('invite() envoie l’e-mail sans espaces autour', () => {
    service.invite('  ada@example.com ').subscribe();
    const req = httpMock.expectOne('/api/friends/requests');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ email: 'ada@example.com' });
    req.flush({});
  });

  it('accept() et remove() visent la bonne relation', () => {
    service.accept('f1').subscribe();
    const accept = httpMock.expectOne('/api/friends/requests/f1/accept');
    expect(accept.request.method).toBe('PUT');
    accept.flush({});

    service.remove('f1').subscribe();
    const remove = httpMock.expectOne('/api/friends/f1');
    expect(remove.request.method).toBe('DELETE');
    remove.flush(null, { status: 204, statusText: 'No Content' });
  });
});
