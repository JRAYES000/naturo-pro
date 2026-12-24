/** Rubriques du compte-rendu de consultation, dans l'ordre de l'écran et du document. */
export const NOTE_FIELDS = ["motif", "anamnese", "bilan", "conseilsAlimentaires", "hygieneDeVie", "suivi", "notesLibres"] as const;
export type NoteField = (typeof NOTE_FIELDS)[number];

/** La note porte-t-elle un texte ? Une note ouverte puis laissée vide ne retient pas son rendez-vous. */
export const noteHasContent = (note: Partial<Record<NoteField, string | null>> | undefined | null): boolean =>
  !!note && NOTE_FIELDS.some((f) => !!note[f]?.trim());
