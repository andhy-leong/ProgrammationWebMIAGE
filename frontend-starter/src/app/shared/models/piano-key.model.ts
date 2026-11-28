/** Une touche du piano virtuel. */
export interface PianoKey {
  /** Nom de la note, ex : « Do4 », « Do#4 ». */
  note: string;
  /** Fréquence de la note en hertz. */
  frequency: number;
  /** Code physique de la touche du clavier (KeyboardEvent.code), indépendant de la disposition. */
  code: string;
  /** Lettre affichée sur la touche (disposition AZERTY). */
  label: string;
  /** true pour une touche noire (dièse). */
  black: boolean;
}
