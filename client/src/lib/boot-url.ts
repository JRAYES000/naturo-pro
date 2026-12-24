/**
 * Adresse sous laquelle l'application doit démarrer.
 *
 * L'espace privé vit derrière le hash (/#/app/agenda). Le routeur prend tout ce qui suit le
 * « # » pour le chemin, « ?… » compris : un paramètre resté là (parrainage, publicité, retour
 * de paiement) donne une page introuvable. Les paramètres passent donc devant le « # », où
 * les pages les lisent avec `location.search`.
 */

/** Pages publiques servies à leur vraie adresse : accueil, page d'une praticienne, réservation. */
const PUBLIC_PATHS = /^\/(p\/[^/]+(\/book(\/\d+)?)?\/?|book(\/\d+)?\/?)?$/;

function mergeSearch(first: string, second: string): string {
  const merged = new URLSearchParams(first);
  new URLSearchParams(second).forEach((value, key) => merged.set(key, value));
  const text = merged.toString();
  return text ? `?${text}` : "";
}

/** L'adresse à mettre à la place de l'actuelle, ou `null` si elle convient déjà. */
export function bootUrl({ pathname, search, hash }: { pathname: string; search: string; hash: string }): string | null {
  // Une ancre (/#tarifs) n'est pas une adresse de l'espace privé.
  if (!hash.startsWith("#/")) {
    return PUBLIC_PATHS.test(pathname) ? null : `/${search}#${pathname}`;
  }
  const mark = hash.indexOf("?");
  if (mark === -1) return null;
  return `${pathname}${mergeSearch(search, hash.slice(mark))}${hash.slice(0, mark)}`;
}
