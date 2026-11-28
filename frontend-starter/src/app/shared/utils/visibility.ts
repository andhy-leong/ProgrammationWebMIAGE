import { CreationVisibility } from '../models/creation.model';

/** Icône et libellé de chaque visibilité, pour les boutons des pads. */
export const VISIBILITY_INFO: Record<CreationVisibility, { icon: string; label: string }> = {
  private: { icon: '🔒', label: 'Privée' },
  friends: { icon: '👥', label: 'Partagée avec mes amis' },
  public: { icon: '🌍', label: 'Publique (hub)' },
};

/** Ordre du bouton : privée → amis → publique → privée (repasser en privée arrête le partage). */
const CYCLE: CreationVisibility[] = ['private', 'friends', 'public'];

export function nextVisibility(current: CreationVisibility): CreationVisibility {
  const index = CYCLE.indexOf(current);
  return CYCLE[(index + 1) % CYCLE.length];
}
