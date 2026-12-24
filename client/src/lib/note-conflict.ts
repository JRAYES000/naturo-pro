/**
 * Une même note modifiée sur deux appareils : l'enregistrement est refusé par le serveur, et l'écran
 * réunit les deux textes au lieu d'en perdre un.
 */

/** Les deux versions d'une rubrique, l'une sous l'autre ; une seule quand elle contient déjà l'autre. */
export function mergeTexts(other: string, mine: string): string {
  if (mine.includes(other.trim())) return mine;
  if (other.includes(mine.trim())) return other;
  return `${other.trim()}\n\n— Écrit aussi sur cet appareil —\n\n${mine.trim()}`;
}

/**
 * Rubriques en attente, prêtes à repartir sur la note du serveur. `base` : ce que cet appareil avait lu.
 * Une rubrique que l'autre appareil n'a pas touchée garde simplement la saisie d'ici.
 */
export function mergePending<T extends Record<string, string>>(server: T, pending: Partial<T>, base: T): Partial<T> {
  return Object.fromEntries(Object.entries(pending).map(([k, mine]) =>
    [k, server[k] === base[k] ? mine : mergeTexts(server[k], mine as string)])) as Partial<T>;
}
