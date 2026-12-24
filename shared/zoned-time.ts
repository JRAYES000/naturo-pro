/**
 * Heure du cabinet ↔ instant, sans dépendre du fuseau du serveur ni du navigateur.
 * Historique et choix du fuseau unique : server/timezone.ts.
 */
import { CABINET_TZ } from "./format";

// Intl.DateTimeFormat est coûteux à construire : un formateur par fuseau, réutilisé.
const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
    formatters.set(tz, f);
  }
  return f;
}

export interface ZonedParts {
  year: number; month: number; day: number;
  hour: number; minute: number; second: number;
}

/** Décompose un instant en composantes de date/heure LOCALES au fuseau. */
export function zonedParts(ms: number, tz: string = CABINET_TZ): ZonedParts {
  const p: Record<string, string> = {};
  for (const { type, value } of formatter(tz).formatToParts(new Date(ms))) p[type] = value;
  return {
    year: Number(p.year), month: Number(p.month), day: Number(p.day),
    hour: Number(p.hour), minute: Number(p.minute), second: Number(p.second),
  };
}

/** Décalage du fuseau à cet instant, en ms à ajouter à l'UTC pour obtenir l'heure locale. */
function offsetAt(ms: number, tz: string): number {
  const p = zonedParts(ms, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  // formatToParts s'arrête à la seconde : on tronque des deux côtés pour comparer.
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/**
 * Instant UTC correspondant à `year-month-day hour:minute` DANS le fuseau `tz`.
 *
 * Deux passes : la première estime le décalage à partir de la date naïve, la
 * seconde le recalcule à l'instant trouvé — ce qui corrige les bascules heure
 * d'été / heure d'hiver (le décalage change au milieu de la journée visée).
 */
export function zonedTimeToUtc(
  year: number, month: number, day: number,
  hour: number, minute: number, tz: string = CABINET_TZ,
): number {
  const naive = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const firstPass = naive - offsetAt(naive, tz);
  return naive - offsetAt(firstPass, tz);
}

/** Clé de jour "YYYY-MM-DD" LOCALE (et non UTC, qui décalait les créneaux du soir). */
export function zonedDateKey(ms: number, tz: string = CABINET_TZ): string {
  const p = zonedParts(ms, tz);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** « 09:30 » → 570, en minutes depuis minuit. */
export function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + (m || 0);
}

/** Heure locale "HH:MM" (remplace les new Date(x).getHours(), qui suivaient le fuseau du process). */
export function zonedTimeKey(ms: number, tz: string = CABINET_TZ): string {
  const p = zonedParts(ms, tz);
  return `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
}
