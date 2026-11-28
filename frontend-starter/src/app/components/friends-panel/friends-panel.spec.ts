import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Friend, FriendList } from '../../shared/models/friend.model';
import { FriendService } from '../../shared/services/friend.service';
import { FriendsPanelComponent } from './friends-panel';

function friend(id: string, name: string, status: Friend['status'], direction: Friend['direction']): Friend {
  return { id, status, direction, user: { id: `u-${id}`, name }, createdAt: '', updatedAt: '' };
}

describe('FriendsPanelComponent', () => {
  let list: FriendList;
  const api = {
    list: vi.fn(() => of(list)),
    invite: vi.fn(),
    accept: vi.fn(),
    remove: vi.fn(() => of(undefined)),
  };
  const snackBar = { open: vi.fn() };

  const setup = () => {
    TestBed.configureTestingModule({
      imports: [FriendsPanelComponent],
      providers: [
        { provide: FriendService, useValue: api },
        { provide: MatSnackBar, useValue: snackBar },
      ],
    });
    const fixture = TestBed.createComponent(FriendsPanelComponent);
    const panel = fixture.componentInstance;
    const changes: number[] = [];
    panel.friendsChanged.subscribe(() => changes.push(1));
    return { panel, changes };
  };

  beforeEach(() => {
    vi.clearAllMocks();
    list = {
      friends: [friend('f1', 'Zoé', 'accepted', 'outgoing')],
      incoming: [friend('f2', 'Bob', 'pending', 'incoming')],
      outgoing: [friend('f3', 'Eve', 'pending', 'outgoing')],
    };
  });

  afterEach(() => vi.restoreAllMocks());

  it('charge les amis et les invitations', () => {
    const { panel } = setup();
    expect(panel.list().friends.map((f) => f.user.name)).toEqual(['Zoé']);
    expect(panel.list().incoming).toHaveLength(1);
    expect(panel.list().outgoing).toHaveLength(1);
  });

  it('n’envoie pas une adresse invalide', () => {
    const { panel } = setup();
    panel.email.setValue('pas-un-email');
    panel.invite();
    expect(api.invite).not.toHaveBeenCalled();
    expect(panel.email.touched).toBe(true);
  });

  it('invitation croisée acceptée tout de suite : l’activité est rechargée', () => {
    api.invite.mockReturnValue(of(friend('f9', 'Ada', 'accepted', 'outgoing')));
    const { panel, changes } = setup();
    panel.email.setValue('ada@example.com');
    panel.invite();
    expect(api.invite).toHaveBeenCalledWith('ada@example.com');
    expect(changes).toHaveLength(1);
    expect(panel.email.value).toBe('');
  });

  it('accepter une invitation la range parmi les amis, triés par nom', () => {
    api.accept.mockReturnValue(of(friend('f2', 'Bob', 'accepted', 'incoming')));
    const { panel, changes } = setup();
    panel.accept(panel.list().incoming[0]);
    expect(panel.list().incoming).toEqual([]);
    expect(panel.list().friends.map((f) => f.user.name)).toEqual(['Bob', 'Zoé']);
    expect(changes).toHaveLength(1);
  });

  it('refuser ou annuler une invitation ne demande pas de confirmation', () => {
    const confirm = vi.spyOn(window, 'confirm');
    const { panel, changes } = setup();
    panel.remove(panel.list().incoming[0]);
    panel.remove(panel.list().outgoing[0]);
    expect(confirm).not.toHaveBeenCalled();
    expect(api.remove).toHaveBeenCalledTimes(2);
    expect(panel.list().incoming).toEqual([]);
    expect(panel.list().outgoing).toEqual([]);
    expect(changes).toHaveLength(0);
  });

  it('retirer un ami demande confirmation, puis recharge l’activité', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const { panel, changes } = setup();
    const zoe = panel.list().friends[0];

    panel.remove(zoe);
    expect(api.remove).not.toHaveBeenCalled();

    panel.remove(zoe);
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(api.remove).toHaveBeenCalledWith('f1');
    expect(panel.list().friends).toEqual([]);
    expect(changes).toHaveLength(1);
  });

  it('affiche le message de l’API en cas d’erreur d’invitation', () => {
    api.invite.mockReturnValue(throwError(() => ({ error: { message: 'Vous êtes déjà amis' } })));
    const { panel } = setup();
    panel.email.setValue('zoe@example.com');
    panel.invite();
    expect(snackBar.open).toHaveBeenCalledWith('Vous êtes déjà amis', 'Fermer', expect.anything());
    expect(panel.inviting()).toBe(false);
  });
});
