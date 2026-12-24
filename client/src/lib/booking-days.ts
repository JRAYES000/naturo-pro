import { CABINET_TZ, premierDuMois } from "@shared/format";

/** Jours proposés à une cliente, « 2026-12-24 » : la date du cabinet, jamais celle du poste. */
export const civilDate = (day: string): Date => new Date(`${day}T12:00:00Z`);

const write = (day: string, options: Intl.DateTimeFormatOptions): string =>
  civilDate(day).toLocaleDateString("fr-FR", { timeZone: CABINET_TZ, ...options });

export const weekdayName = (day: string): string => write(day, { weekday: "long" });
export const monthName = (day: string): string => write(day, { month: "long" });
export const dayNumber = (day: string): number => Number(day.slice(8));

export const addDays = (day: string, n: number): string =>
  new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);

/** « Du 24 au 30 décembre 2026 », « Du 28 décembre au 3 janvier 2027 » : le mois du départ, seulement s'il change. */
export function weekLabel(from: string, to: string): string {
  const start = from.slice(0, 7) === to.slice(0, 7) ? dayNumber(from) : write(from, { day: "numeric", month: "long" });
  return premierDuMois(`Du ${start} au ${write(to, { day: "numeric", month: "long", year: "numeric" })}`);
}
