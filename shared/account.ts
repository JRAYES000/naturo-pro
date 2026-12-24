/**
 * shared/account.ts — règles et valeurs de départ d'un compte, lues par le serveur et l'écran.
 */

/** Longueur exigée à la création et au changement. Jamais à la connexion : d'anciens mots de passe sont plus courts. */
export const MIN_PASSWORD_LENGTH = 8;
/** bcrypt ne lit que 72 octets : la limite évite seulement un envoi démesuré. */
export const MAX_PASSWORD_LENGTH = 200;

/** Prestations et horaires posés à l'inscription : sans eux, la page en ligne ne proposerait aucun créneau. */
export const EXAMPLE_SERVICES = [
  { name: "Première consultation", color: "#186749" },
  { name: "Séance de suivi", color: "#17EC9B" },
  { name: "Bilan vitalité", color: "#1b4332" },
].map((s) => ({ ...s, durationMinutes: 60, priceCents: 5000 }));

export const EXAMPLE_HOURS = [1, 2, 3, 4, 5].flatMap((dayOfWeek) => [
  { dayOfWeek, startTime: "09:00", endTime: "12:00" },
  { dayOfWeek, startTime: "14:00", endTime: "18:00" },
]);

type Service = { name: string; durationMinutes: number; priceCents: number; description?: string | null };
type Slot = { dayOfWeek: number; startTime: string; endTime: string };

/** Prestation d'exemple que la praticienne n'a pas encore touchée. */
export const isExampleService = (s: Service): boolean =>
  !s.description && EXAMPLE_SERVICES.some((e) =>
    e.name === s.name && e.durationMinutes === s.durationMinutes && e.priceCents === s.priceCents);

/** Les trois prestations de départ, intactes. */
export const isExampleCatalog = (services: Service[]): boolean =>
  services.length === EXAMPLE_SERVICES.length && services.every(isExampleService);

/** Les horaires de départ, intacts. */
export const isExampleHours = (slots: Slot[]): boolean => {
  const key = (s: Slot) => `${s.dayOfWeek} ${s.startTime} ${s.endTime}`;
  const expected = new Set(EXAMPLE_HOURS.map(key));
  return slots.length === expected.size && slots.every((s) => expected.has(key(s)));
};
