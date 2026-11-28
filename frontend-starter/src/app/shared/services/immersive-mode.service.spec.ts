import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IMMERSIVE_IDLE_MS, IMMERSIVE_STORAGE_KEY, ImmersiveModeService } from './immersive-mode.service';

describe('ImmersiveModeService', () => {
  const create = () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    return TestBed.inject(ImmersiveModeService);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
  });

  afterEach(() => vi.useRealTimers());

  it('est activé par défaut', () => {
    expect(create().enabled()).toBe(true);
  });

  it('pulse() passe en pleine page puis revient après le délai d’inactivité', () => {
    const immersive = create();
    immersive.pulse();
    expect(immersive.active()).toBe(true);

    vi.advanceTimersByTime(IMMERSIVE_IDLE_MS - 1);
    expect(immersive.active()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(immersive.active()).toBe(false);
  });

  it('chaque touche jouée relance le délai', () => {
    const immersive = create();
    immersive.pulse();
    vi.advanceTimersByTime(IMMERSIVE_IDLE_MS - 500);
    immersive.pulse();
    vi.advanceTimersByTime(IMMERSIVE_IDLE_MS - 500);
    expect(immersive.active()).toBe(true);
  });

  it('exit() revient immédiatement à l’affichage normal (touche Échap)', () => {
    const immersive = create();
    immersive.pulse();
    immersive.exit();
    expect(immersive.active()).toBe(false);
  });

  it('interrupteur OFF : aucune pleine page, et le choix est mémorisé', () => {
    const immersive = create();
    immersive.pulse();
    immersive.setEnabled(false);
    expect(immersive.active()).toBe(false); // désactiver quitte aussi la pleine page

    immersive.pulse();
    expect(immersive.active()).toBe(false);
    expect(localStorage.getItem(IMMERSIVE_STORAGE_KEY)).toBe('off');

    // Nouvelle visite : la préférence est relue
    expect(create().enabled()).toBe(false);
  });
});
