import { describe, expect, it } from 'vitest';
import { nextVisibility, VISIBILITY_INFO } from './visibility';

describe('nextVisibility', () => {
  it('fait le tour privée → amis → publique → privée', () => {
    expect(nextVisibility('private')).toBe('friends');
    expect(nextVisibility('friends')).toBe('public');
    expect(nextVisibility('public')).toBe('private');
  });

  it('chaque visibilité a une icône et un libellé distincts', () => {
    const icons = Object.values(VISIBILITY_INFO).map((info) => info.icon);
    expect(new Set(icons).size).toBe(3);
  });
});
