/** Semaine type de la page Disponibilités : comparaison avec l'enregistré, erreurs de saisie. */
export type DraftSlot = { dayOfWeek: number; startTime: string; endTime: string };

export const DAYS = [
  { dow: 1, label: "Lundi" },
  { dow: 2, label: "Mardi" },
  { dow: 3, label: "Mercredi" },
  { dow: 4, label: "Jeudi" },
  { dow: 5, label: "Vendredi" },
  { dow: 6, label: "Samedi" },
  { dow: 0, label: "Dimanche" },
];

export const STANDARD_WEEK: DraftSlot[] = [1, 2, 3, 4, 5].flatMap((dayOfWeek) => [
  { dayOfWeek, startTime: "09:00", endTime: "12:00" },
  { dayOfWeek, startTime: "14:00", endTime: "18:00" },
]);

/** Deux semaines identiques, quel que soit l'ordre de saisie des plages. */
export function sameWeek(a: DraftSlot[], b: DraftSlot[]): boolean {
  const key = (week: DraftSlot[]) => week.map((s) => `${s.dayOfWeek} ${s.startTime} ${s.endTime}`).sort().join("|");
  return key(a) === key(b);
}

/** Erreurs par indice de plage. */
export function weekErrors(week: DraftSlot[]): Map<number, string> {
  const errors = new Map<number, string>();
  week.forEach((s, i) => {
    if (!s.startTime || !s.endTime) errors.set(i, "Indiquez une heure de début et une heure de fin.");
    else if (s.endTime <= s.startTime) errors.set(i, "L'heure de fin doit être après l'heure de début.");
  });
  week.forEach((a, i) => {
    if (errors.has(i)) return;
    const overlaps = week.some((b, j) =>
      j !== i && !errors.get(j)?.startsWith("Indiquez") && b.dayOfWeek === a.dayOfWeek && a.startTime < b.endTime && b.startTime < a.endTime);
    if (overlaps) errors.set(i, "Cette plage en chevauche une autre du même jour.");
  });
  return errors;
}

/** Plus longue plage de la semaine, en minutes : au-delà, une prestation n'a aucun créneau. */
export function longestSlotMinutes(week: DraftSlot[]): number {
  const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  return week.reduce((max, s) => Math.max(max, minutes(s.endTime) - minutes(s.startTime)), 0);
}
