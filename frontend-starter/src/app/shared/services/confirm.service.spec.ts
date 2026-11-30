import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConfirmService } from './confirm.service';

describe('ConfirmService', () => {
  let service: ConfirmService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(ConfirmService);
  });

  // La fenêtre est ajoutée dans <body> par le CDK : on nettoie entre deux tests
  afterEach(() => {
    document.querySelector('.cdk-overlay-container')?.remove();
  });

  /** Ouvre la fenêtre, attend son affichage et renvoie ses deux boutons. */
  async function open(destructive: boolean) {
    const answer = service.ask({ title: 'Supprimer « Blues » ?', message: 'Irréversible.', confirmText: 'Supprimer', destructive });
    TestBed.tick(); // laisse Angular afficher la fenêtre
    await Promise.resolve();
    const cancel = document.querySelector<HTMLButtonElement>('.btn-cancel');
    const confirm = document.querySelector<HTMLButtonElement>('.btn-confirm');
    return { answer, cancel, confirm };
  }

  it('affiche le titre, le message et un bouton rouge pour une action dangereuse', async () => {
    const { confirm } = await open(true);
    expect(document.body.textContent).toContain('Supprimer « Blues » ?');
    expect(document.body.textContent).toContain('Irréversible.');
    expect(confirm?.textContent?.trim()).toBe('Supprimer');
    expect(confirm?.classList.contains('destructive')).toBe(true);
    confirm?.click();
  });

  it('répond true quand on valide', async () => {
    const { answer, confirm } = await open(true);
    confirm?.click();
    await expect(answer).resolves.toBe(true);
  });

  it('répond false quand on annule', async () => {
    const { answer, cancel } = await open(false);
    cancel?.click();
    await expect(answer).resolves.toBe(false);
  });
});
