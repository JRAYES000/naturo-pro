/**
 * Dates, heures, durées et prix : une seule écriture pour l'écran, les pages rendues par le
 * serveur et les e-mails.
 */

/** Un rendez-vous a lieu au cabinet, en France : tout s'affiche à cette heure-là, quel que soit le poste. */
export const CABINET_TZ = "Europe/Paris";

type Instant = Date | string | number;
const NBSP = "\u00a0";

/** Le premier du mois s'écrit « 1er janvier » ; le navigateur rend « 1 janvier ». */
export const premierDuMois = (date: string): string =>
  date.replace(/(^|\s)1(\s)(?=\D)/, (_m, before: string, after: string) => `${before}1er${after}`);

/** « 09:00 » */
export function formatHeureCabinet(d: Instant, tz = CABINET_TZ): string {
  return new Date(d).toLocaleTimeString("fr-FR", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

/** « lundi 3 août 2026 » */
export function formatJourCabinet(d: Instant, tz = CABINET_TZ): string {
  return premierDuMois(new Date(d).toLocaleDateString("fr-FR", { timeZone: tz, weekday: "long", day: "numeric", month: "long", year: "numeric" }));
}

/** « 3 août 2026 » */
export function formatDateCabinet(d: Instant, tz = CABINET_TZ): string {
  return premierDuMois(new Date(d).toLocaleDateString("fr-FR", { timeZone: tz, day: "numeric", month: "long", year: "numeric" }));
}

/** « 3 août 2026 », « 24 déc. 2026 » : listes et colonnes étroites. */
export function formatDateCourteCabinet(d: Instant, tz = CABINET_TZ): string {
  return premierDuMois(new Date(d).toLocaleDateString("fr-FR", { timeZone: tz, day: "numeric", month: "short", year: "numeric" }));
}

/** « lundi 3 août 2026 à 09:00 », sans coupure entre « à » et l'heure */
export function formatDateHeureCabinet(d: Instant, tz = CABINET_TZ): string {
  return `${formatJourCabinet(d, tz)} à${NBSP}${formatHeureCabinet(d, tz)}`;
}

/** « 45 min », « 1 h », « 1 h 30 » */
export function durationLabel(min: number): string {
  if (min < 60) return `${min}${NBSP}min`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h}${NBSP}h${NBSP}${String(m).padStart(2, "0")}` : `${h}${NBSP}h`;
}

/** Montant comptable, centimes toujours écrits : « 80,00 € ». Factures, règlements, statistiques. */
export function formatPrice(cents: number): string {
  return (cents / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" });
}

/** Tarif annoncé, centimes seulement s'il y en a : « 80 € », « 62,50 € ». Prestations, forfaits, offre. */
export function formatTarif(cents: number): string {
  return (cents / 100).toLocaleString("fr-FR", {
    style: "currency", currency: "EUR", minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2,
  });
}
