/** Une demande de rendez-vous à valider retient le créneau 48 h, puis expire (server/routes/cron.ts). */
export const PENDING_BOOKING_TTL_MS = 48 * 3600000;

/** Moment où la demande cesse d'être validable : au bout de 48 h, ou à l'heure du rendez-vous. */
export const pendingExpiresAt = (a: { createdAt: number; startAt: number }): number =>
  Math.min(a.createdAt + PENDING_BOOKING_TTL_MS, a.startAt);
