import { zonedParts, zonedTimeToUtc } from "./zoned-time";

export type Recurrence = "weekly" | "biweekly" | "monthly";

/**
 * Débuts d'une série, à la même heure au cabinet.
 *
 * Le calcul se fait en jours de calendrier : ajouter 7 × 24 h décalait d'une heure toutes les
 * séances après un changement d'heure. En mensuel, le 31 devient le dernier jour des mois courts
 * au lieu de déborder sur le mois suivant.
 */
export function occurrenceStarts(startAt: number, recurrence: Recurrence, count: number): number[] {
  const { year, month, day, hour, minute } = zonedParts(startAt);
  return Array.from({ length: count }, (_, i) => {
    if (i === 0) return startAt;
    if (recurrence !== "monthly") {
      return zonedTimeToUtc(year, month, day + i * (recurrence === "weekly" ? 7 : 14), hour, minute);
    }
    const lastDay = new Date(Date.UTC(year, month - 1 + i + 1, 0)).getUTCDate();
    return zonedTimeToUtc(year, month + i, Math.min(day, lastDay), hour, minute);
  });
}
