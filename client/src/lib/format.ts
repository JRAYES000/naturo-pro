import { CABINET_TZ, formatTarif } from "@shared/format";

// Heure du cabinet, durées, prix : écrits une seule fois, pour l'écran, le serveur et les e-mails.
export {
  CABINET_TZ, durationLabel, formatDateCabinet, formatDateHeureCabinet, formatHeureCabinet, formatJourCabinet,
  formatPrice, formatTarif,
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

// Espace de la praticienne : heure de son poste.
export function formatDate(d: Date | string | number) {
  return new Date(d).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" });
}
export function formatDateShort(d: Date | string | number) {
  return new Date(d).toLocaleDateString("fr-FR", { day: "numeric", month: "long" });
}
export function formatTime(d: Date | string | number) {
  return new Date(d).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
}
export function formatDay(d: Date | string | number) {
  return new Date(d).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}
