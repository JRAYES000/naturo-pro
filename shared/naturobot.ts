/** Naturobot : ce que l'écran et le serveur doivent dire de la même façon. */
import { ageFromBirthDate } from "./solutions";

/** Longueur maximale d'une question. */
export const CHAT_MAX_CHARS = 4000;
/** Fin d'une régénération que l'IA n'a pas menée au bout : l'ancienne réponse reste. */
export const REGENERATION_FAILED = "\n@@INTERROMPUE@@";
export const CHAT_TOO_LONG_MESSAGE = "Trop long : 4 000 caractères au maximum. Coupez votre question en deux messages.";

/** Titre d'une discussion tant que l'IA n'en a pas proposé un. */
export const DISCUSSION_DEFAULT_TITLE = "Nouvelle discussion";

interface ClientHealth {
  firstName: string;
  dateOfBirth?: string | null;
  allergies?: string | null;
  antecedents?: string | null;
  lifestyleNotes?: string | null;
  currentTreatments?: string | null;
}

/**
 * Lignes de la fiche transmises à l'IA. Le panneau « Informations transmises à l'IA » affiche la même
 * liste. Le pense-bête, annoncé comme privé, n'en fait pas partie. Un champ de sécurité vide est dit
 * vide : l'IA ne doit pas en déduire qu'il n'y a ni traitement ni allergie.
 */
export function clientContextLines(c: ClientHealth, now?: Date): string[] {
  const age = ageFromBirthDate(c.dateOfBirth, now);
  const lines = [
    `Prénom : ${c.firstName}`,
    age ? `Âge : ${age} ans` : "",
    `Traitements en cours : ${c.currentTreatments?.trim() || "non renseignés dans la fiche"}`,
    `Allergies : ${c.allergies?.trim() || "non renseignées dans la fiche"}`,
    `Antécédents : ${c.antecedents?.trim() || "non renseignés dans la fiche"}`,
    c.lifestyleNotes?.trim() ? `Hygiène de vie : ${c.lifestyleNotes.trim()}` : "",
  ];
  return lines.filter(Boolean);
}
