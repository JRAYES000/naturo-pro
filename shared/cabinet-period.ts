/**
 * Mois et années du cabinet. Le tableau de bord (navigateur), les statistiques et les exports
 * comptables (serveur) doivent couper la période au même instant : minuit, heure du cabinet.
 */
import { zonedDateKey, zonedParts, zonedTimeToUtc } from "./zoned-time";

export type Period = { from: number; to: number };

/** Minuit au cabinet. `month` va de 1 à 12 et déborde comme avec Date.UTC. */
const midnight = (year: number, month: number, day: number): number => zonedTimeToUtc(year, month, day, 0, 0);

export const yearOf = (ms: number): number => zonedParts(ms).year;

/** « 2026-12 » */
export const monthKey = (ms: number): string => zonedDateKey(ms).slice(0, 7);

/** « 2026-12-24 » */
export const dayKey = (ms: number): string => zonedDateKey(ms);

/** Mois du cabinet contenant `now`, décalé de `shift` mois. */
export function monthRange(shift = 0, now = Date.now()): Period {
  const { year, month } = zonedParts(now);
  return { from: midnight(year, month + shift, 1), to: midnight(year, month + shift + 1, 1) - 1 };
}

export function yearRange(year: number): Period {
  return { from: midnight(year, 1, 1), to: midnight(year + 1, 1, 1) - 1 };
}

/** Du 1er du mois précédent au même jour du mois : la part comparable à un mois en cours. */
export function previousMonthToDate(now = Date.now()): Period & { days: number } {
  const { year, month, day } = zonedParts(now);
  const lastDay = new Date(Date.UTC(year, month - 1, 0)).getUTCDate();
  const days = Math.min(day, lastDay);
  return { from: midnight(year, month - 1, 1), to: midnight(year, month - 1, days + 1) - 1, days };
}

/** Jours de calendrier entre deux instants, au cabinet. */
export const daysBetween = (from: number, to: number): number =>
  Math.round((Date.parse(dayKey(to)) - Date.parse(dayKey(from))) / 86_400_000);
