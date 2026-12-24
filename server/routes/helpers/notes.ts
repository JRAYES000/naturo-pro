import type { ConsultationNote } from "@shared/schema";
import { NOTE_FIELDS } from "../../notes-import";

/** La note porte-t-elle un texte ? Une note ouverte puis laissée vide ne retient pas son rendez-vous. */
export const noteHasContent = (note: ConsultationNote | undefined | null): boolean =>
  !!note && NOTE_FIELDS.some((f) => !!note[f]?.trim());
