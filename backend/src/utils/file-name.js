/*
 * Réparation des noms de fichiers mal encodés.
 *
 * Le problème : le navigateur envoie le nom du fichier en UTF-8, où « é » est
 * codé sur 2 octets (C3 A9). Avant la correction, Multer lisait ce nom en
 * latin1, où chaque octet devient une lettre : C3 → « Ã » et A9 → « © ».
 * Résultat : « Sébastien » était enregistré « SÃ©bastien ».
 *
 * La réparation fait le chemin inverse : on remet le texte en octets (latin1),
 * puis on relit ces octets correctement (UTF-8).
 */

/**
 * Répare un texte du type « SÃ©bastien » en « Sébastien ».
 * Un texte déjà correct est renvoyé tel quel : on peut donc appeler cette
 * fonction plusieurs fois sans risque.
 *
 * @param {string} text
 * @returns {string}
 */
export function fixFileNameEncoding(text) {
  if (typeof text !== "string") {
    return text;
  }

  // Aucun caractère entre 0x80 et 0xFF : rien de suspect (ex : texte en ASCII pur)
  if (!/[\u0080-ÿ]/.test(text)) {
    return text;
  }

  // Un caractère au-delà de 0xFF (ex : emoji, « € ») prouve que le texte a déjà
  // été lu en UTF-8 : il ne faut pas y toucher
  if (/[^\u0000-ÿ]/.test(text)) {
    return text;
  }

  const repaired = Buffer.from(text, "latin1").toString("utf8");

  // Si les octets ne forment pas de l'UTF-8 valide, Node met le caractère « � » :
  // cela veut dire que le texte d'origine était correct (ex : « é » seul)
  if (repaired.includes("�")) {
    return text;
  }

  return repaired;
}
