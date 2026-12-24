/**
 * Heures de l'agenda : toujours celles du cabinet, comme dans les e-mails et la réservation.
 *
 * react-big-calendar ne lit que l'heure du navigateur. On lui donne donc des dates dont l'heure
 * locale est celle de Paris, et on fait le chemin inverse sur ce qu'il rend. Depuis La Réunion,
 * un rendez-vous saisi à 10:00 partait à 7:00 dans l'e-mail de la cliente.
 */
import { minutesOf, zonedDateKey, zonedParts, zonedTimeKey, zonedTimeToUtc } from "@shared/zoned-time";

export { zonedDateKey as dateKey, zonedTimeKey as timeKey };

const MINUTE = 60000;
const DAY = 24 * 60 * MINUTE;

/** Instant → date du calendrier. */
export function toCalendar(ms: number): Date {
  const p = zonedParts(ms);
  return new Date(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

/** Date du calendrier → instant. */
export const fromCalendar = (d: Date): number =>
  zonedTimeToUtc(d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes());

/** « 2027-01-14 » et « 09:30 » → instant ; `null` si l'un des deux manque ou n'est pas complet. */
export function parseSlot(date: string, time: string): number | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{2}):(\d{2})/.exec(time);
  return d && t ? zonedTimeToUtc(+d[1], +d[2], +d[3], +t[1], +t[2]) : null;
}

/** Quart d'heure suivant : 13:47 propose 14:00. */
export const nextQuarter = (ms: number): number => Math.ceil(ms / (15 * MINUTE)) * 15 * MINUTE;

/** Journée entière venue de Google : de minuit à minuit, sans heure à afficher. */
export const isAllDay = (a: { source?: string | null; startAt: number; endAt: number }): boolean =>
  a.source === "google" && a.endAt > a.startAt && zonedTimeKey(a.startAt) === "00:00" && zonedTimeKey(a.endAt) === "00:00";

type Slot = { dayOfWeek: number; startTime: string; endTime: string };

/** Première ouverture d'un jour (« 09:00 »), vide si le cabinet est fermé. */
export const firstOpening = (day: number, slots: Slot[]): string =>
  slots.filter((s) => s.dayOfWeek === day).map((s) => s.startTime).sort()[0] ?? "";

/**
 * Heures affichées : 7 h à 21 h, élargies aux disponibilités et aux rendez-vous. Hors de ces bornes,
 * le calendrier écrasait le rendez-vous contre le bord.
 */
export function dayBounds(slots: Slot[], appts: { status?: string | null; source?: string | null; startAt: number; endAt: number }[]): { min: Date; max: Date } {
  let min = 7 * 60, max = 21 * 60;
  const include = (start: string, end: string) => {
    const from = minutesOf(start), to = minutesOf(end);
    min = Math.min(min, from);
    // Une séance qui passe minuit va jusqu'au bas de la journée.
    max = Math.max(max, to <= from ? DAY / MINUTE : to);
  };
  for (const s of slots) include(s.startTime, s.endTime);
  for (const a of appts) if (a.status !== "blocked" && a.endAt - a.startAt < DAY) include(zonedTimeKey(a.startAt), zonedTimeKey(a.endAt));
  const at = (m: number) => (m >= DAY / MINUTE ? new Date(2000, 0, 1, 23, 59) : new Date(2000, 0, 1, Math.floor(m / 60), m % 60));
  return { min: at(Math.floor(min / 60) * 60), max: at(Math.ceil(max / 60) * 60) };
}

/**
 * Heure en haut de la grille : aujourd'hui, une heure avant maintenant ; sinon la première ouverture ou
 * le premier rendez-vous. La semaine part toujours du matin : le soir, elle cachait ceux des jours suivants.
 * Jamais avant `min`, d'où part la grille.
 */
export function scrollStart({ from, to, now, min, slots, events }: {
  from: Date; to: Date; now: Date; min: Date; slots: Slot[]; events: { start: Date; allDay: boolean }[];
}): Date {
  const minutes = (d: Date) => d.getHours() * 60 + d.getMinutes();
  const within = (d: Date) => d >= from && d <= to;
  const oneDay = from.toDateString() === to.toDateString();
  const starts = [
    ...slots.filter((s) => !oneDay || s.dayOfWeek === from.getDay()).map((s) => minutesOf(s.startTime)),
    ...events.filter((e) => !e.allDay && within(e.start)).map((e) => minutes(e.start)),
  ];
  const at = oneDay && within(now) ? minutes(now) - 60 : Math.min(...starts);
  return new Date(from.getFullYear(), from.getMonth(), from.getDate(), 0, Math.max(minutes(min), Number.isFinite(at) ? at : 0));
}

/** Période lue au serveur : le mois affiché, un avant et deux après, pour passer d'une vue à l'autre sans attendre. */
export function rangeAround(d: Date): { from: number; to: number } {
  return {
    from: zonedTimeToUtc(d.getFullYear(), d.getMonth(), 1, 0, 0),
    to: zonedTimeToUtc(d.getFullYear(), d.getMonth() + 4, 1, 0, 0) - 1,
  };
}
