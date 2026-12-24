/** Une demande de rendez-vous à valider retient le créneau 48 h, puis expire (server/routes/cron.ts). */
export const PENDING_BOOKING_TTL_MS = 48 * 3600000;

/** Jours ouverts à la réservation en ligne quand la praticienne n'a pas fixé de limite. */
export const DEFAULT_HORIZON_DAYS = 365;

/**
 * Moment où la demande cesse d'être validable : au bout de 48 h, ou à l'heure du rendez-vous. Un report
 * à valider repart pour 48 h (`pendingSince`), sans toucher à la date de création.
 */
export const pendingExpiresAt = (a: { createdAt: number; pendingSince?: number | null; startAt: number }): number =>
  Math.min((a.pendingSince ?? a.createdAt) + PENDING_BOOKING_TTL_MS, a.startAt);

/**
 * Un changement d'horaire ou une annulation concerne-t-il une cliente ? Pas un blocage, un import
 * Google, un rendez-vous passé, ni une demande : elle a ses propres e-mails.
 */
export const noticePossible = (a: { status?: string | null; source?: string | null; startAt: number }, now = Date.now()): boolean =>
  a.status !== "blocked" && a.status !== "pending" && a.source !== "google" && a.startAt > now;
