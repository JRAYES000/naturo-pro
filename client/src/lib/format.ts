import { CABINET_TZ, formatTarif, premierDuMois } from "@shared/format";

// Heure du cabinet, durées, prix : écrits une seule fois, pour l'écran, le serveur et les e-mails.
export {
  CABINET_TZ, durationLabel, formatDateCabinet, formatDateCourteCabinet, formatDateHeureCabinet, formatHeureCabinet,
  formatJourCabinet, formatPrice, formatTarif, premierDuMois,
} from "@shared/format";

/** Tarif d'une prestation vu par une cliente. Jamais pour un total de facture. */
export const publicPrice = (cents: number): string => (cents > 0 ? formatTarif(cents) : "Gratuit");

/** La visiteuse lit-elle une autre heure que le cabinet ? Bruxelles non, la Réunion oui. */
export function fuseauDifferentDuCabinet(at: Date = new Date()): boolean {
  const horloge = (timeZone?: string) => at.toLocaleString("fr-FR", { timeZone, dateStyle: "short", timeStyle: "short" });
  try {
    return horloge() !== horloge(CABINET_TZ);
  } catch {
    return false;
  }
}

// Espace de la praticienne : l'heure du cabinet, comme l'agenda, jamais celle du poste.
/** « 3 août 2026 à 09:00 » */
export const formatDate = (d: Date | string | number): string =>
  premierDuMois(new Date(d).toLocaleString("fr-FR", { timeZone: CABINET_TZ, dateStyle: "long", timeStyle: "short" }));
/** « 3 août » */
export const formatDateShort = (d: Date | string | number): string =>
  premierDuMois(new Date(d).toLocaleDateString("fr-FR", { timeZone: CABINET_TZ, day: "numeric", month: "long" }));
/** « 03/08/2026 » */
export const formatDateNum = (d: Date | string | number): string =>
  new Date(d).toLocaleDateString("fr-FR", { timeZone: CABINET_TZ });

/** « 1 fiche », « 2 fiches » ; `many` pour un pluriel qui n'est pas en « s ». */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n > 1 ? many : one}`;

/** Lien d'appel, sans les espaces et les points du numéro saisi. */
export const telHref = (phone: string): string => `tel:${phone.replace(/[^\d+]/g, "")}`;
