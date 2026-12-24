/**
 * Mois et années du cabinet. Le tableau de bord (navigateur), les statistiques et les exports
 * comptables (serveur) doivent couper la période au même instant : minuit, heure du cabinet.
 */
import { CABINET_TZ } from "./format";

export type Period = { from: number; to: number };

const parts = new Intl.DateTimeFormat("en-US", {
  timeZone: CABINET_TZ, hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
});

/** Heure lue au mur du cabinet, écrite comme si elle était en UTC. */
function wallClock(ms: number): number {
  const p: Record<string, number> = {};
  for (const { type, value } of parts.formatToParts(new Date(ms))) p[type] = Number(value);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

/** Minuit au cabinet. `month` commence à 0 et déborde comme avec Date.UTC. */
function midnight(year: number, month: number, day: number): number {
  const naive = Date.UTC(year, month, day);
  const guess = naive - (wallClock(naive) - naive);
  return naive - (wallClock(guess) - guess);
}

export const yearOf = (ms: number): number => new Date(wallClock(ms)).getUTCFullYear();

/** « 2026-12 » */
export const monthKey = (ms: number): string => new Date(wallClock(ms)).toISOString().slice(0, 7);

/** « 2026-12-24 » */
export const dayKey = (ms: number): string => new Date(wallClock(ms)).toISOString().slice(0, 10);

/** Mois du cabinet contenant `now`, décalé de `shift` mois. */
export function monthRange(shift = 0, now = Date.now()): Period {
  const d = new Date(wallClock(now));
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + shift;
  return { from: midnight(y, m, 1), to: midnight(y, m + 1, 1) - 1 };
}

export function yearRange(year: number): Period {
  return { from: midnight(year, 0, 1), to: midnight(year + 1, 0, 1) - 1 };
}

/** Du 1er du mois précédent au même jour du mois : la part comparable à un mois en cours. */
export function previousMonthToDate(now = Date.now()): Period & { days: number } {
  const d = new Date(wallClock(now));
  const y = d.getUTCFullYear(), m = d.getUTCMonth();
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const days = Math.min(d.getUTCDate(), lastDay);
  return { from: midnight(y, m - 1, 1), to: midnight(y, m - 1, days + 1) - 1, days };
}

/** Jours de calendrier entre deux instants, au cabinet. */
export const daysBetween = (from: number, to: number): number =>
  Math.round((Date.parse(dayKey(to)) - Date.parse(dayKey(from))) / 86_400_000);
